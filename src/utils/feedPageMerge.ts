import { splitPostCaption } from './postText';

type FeedInteractionState = {
  id: string;
  disliked: boolean;
  liked: boolean;
  saved: boolean;
  saves: number;
  taggedPeople: unknown[];
  videoAspectRatios?: Array<number | undefined>;
  images?: string[];
  mediaThumbnails?: string[];
};

type LiveFeedPost = {
  id: string; caption: string; title: string; comments: number; dislikes: number;
  likes: number; saves: number; shares: number; views: string; visibility?: string;
};

export function mergeLiveFeedPost<T extends LiveFeedPost>(current: T[], row: {
  $id: string; caption?: string; commentCount?: number; dislikeCount?: number;
  likeCount?: number; saveCount?: number; shareCount?: number; viewCount?: number; visibility?: string;
}): T[] {
  let changed = false;
  const next = current.map(post => {
    if (post.id !== row.$id) return post;
    const text = typeof row.caption !== 'string' ? { body: post.caption, title: post.title } : splitPostCaption(row.caption);
    const values = {
      caption: text.body, title: text.title, comments: row.commentCount ?? post.comments,
      dislikes: row.dislikeCount ?? post.dislikes, likes: row.likeCount ?? post.likes,
      saves: row.saveCount ?? post.saves, shares: row.shareCount ?? post.shares,
      views: row.viewCount === undefined ? post.views : String(row.viewCount),
      visibility: row.visibility ?? post.visibility,
    };
    if (Object.entries(values).every(([key, value]) => post[key as keyof LiveFeedPost] === value)) return post;
    changed = true;
    return { ...post, ...values };
  });
  return changed ? next : current;
}

function retainSignedMuxUrls(previous?: string[], incoming?: string[]): string[] | undefined {
  if (!previous || !incoming || previous.length !== incoming.length) return incoming;
  let retained = false;
  const result = incoming.map((url, index) => {
    const oldUrl = previous[index];
    if (oldUrl && /^https:\/\/(?:stream|image)\.mux\.com\//i.test(url) &&
        /[?&]token=/.test(oldUrl) && !/[?&]token=/.test(url) &&
        oldUrl.split('?')[0] === url.split('?')[0]) {
      retained = true;
      return oldUrl;
    }
    return url;
  });
  return retained ? result : incoming;
}

export function mergeFeedProfile<T extends { authorId: string; avatarUrl: string; username: string }>(
  current: T[], profile: { $id: string; avatarUrl?: string | null; username?: string | null; name?: string | null },
): T[] {
  let changed = false;
  const next = current.map(post => {
    if (post.authorId !== profile.$id) return post;
    const avatarUrl = profile.avatarUrl ?? post.avatarUrl;
    const username = profile.username || profile.name || post.username;
    if (avatarUrl === post.avatarUrl && username === post.username) return post;
    changed = true;
    return { ...post, avatarUrl, username };
  });
  return changed ? next : current;
}

/** Keep unchanged cards referentially stable when media authorization returns. */
export function mergeFeedPlayback<T extends { id: string; images: string[]; mediaThumbnails?: string[] }>(
  current: T[], playbackById: Map<string, { images: string[]; mediaThumbnails?: string[] }>,
): T[] {
  const same = (a: string[] = [], b: string[] = []) =>
    a.length === b.length && a.every((value, index) => value === b[index]);
  let changed = false;
  const next = current.map(post => {
    const playback = playbackById.get(post.id);
    if (!playback) return post;
    const images = retainSignedMuxUrls(post.images, playback.images) ?? playback.images;
    const mediaThumbnails = retainSignedMuxUrls(post.mediaThumbnails, playback.mediaThumbnails);
    if (same(post.images, images) && same(post.mediaThumbnails, mediaThumbnails)) return post;
    changed = true;
    return { ...post, images, mediaThumbnails };
  });
  return changed ? next : current;
}

/** A failed thumbnail lookup must not discard previously measured dimensions. */
export function mergeVideoAspectRatios(
  existing?: Array<number | undefined>,
  incoming?: Array<number | undefined>,
): Array<number | undefined> | undefined {
  if (!incoming?.some(ratio => ratio !== undefined && Number.isFinite(ratio) && ratio > 0)) return existing;
  return incoming.map((ratio, index) =>
    ratio !== undefined && Number.isFinite(ratio) && ratio > 0 ? ratio : existing?.[index]);
}

/** Keep local interactions while a bounded feed page is refreshed or appended. */
export function mergeFeedPage<T extends FeedInteractionState>(
  current: T[],
  page: T[],
  mode: 'append' | 'preserve' | 'replace',
  publishedPostId?: string,
): T[] {
  const currentById = new Map(current.map(post => [post.id, post]));
  const updatedPage = page.map(post => {
    const existing = currentById.get(post.id);
    return existing ? {
      ...post,
      disliked: existing.disliked,
      liked: existing.liked,
      saved: existing.saved,
      saves: existing.saves,
      taggedPeople: existing.taggedPeople,
      videoAspectRatios: mergeVideoAspectRatios(existing.videoAspectRatios, post.videoAspectRatios),
      ...(post.images ? { images: retainSignedMuxUrls(existing.images, post.images) } : {}),
      ...(post.mediaThumbnails ? { mediaThumbnails: retainSignedMuxUrls(existing.mediaThumbnails, post.mediaThumbnails) } : {}),
    } : post;
  });
  if (mode === 'append') return [...current, ...updatedPage.filter(post => !currentById.has(post.id))];
  if (mode === 'preserve') {
    const updates = new Map(updatedPage.map(post => [post.id, post]));
    const previousIds = new Set(current.map(post => post.id));
    const merged = [...current.map(post => updates.get(post.id) ?? post), ...updatedPage.filter(post => !previousIds.has(post.id))];
    const published = publishedPostId ? merged.find(post => post.id === publishedPostId) : undefined;
    return published ? [published, ...merged.filter(post => post.id !== publishedPostId)] : merged;
  }
  return updatedPage;
}
