import { DeviceEventEmitter } from 'react-native';
import { AppwriteRequestError, appwriteRequest, createAppwriteId, executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser } from './appwriteAuth';
import { acknowledgeMessageDelivery } from './messageDelivery';
import { appConfig } from '../config/environment';
import { getProfileSummary, listFollowerIds, ProfileSummaryUnavailableError } from './appwriteSocial';
import { rankForYouPosts } from '../utils/forYouRanking';
import { listRecommendedPosts, RecommendationsNotDeployedError } from './recommendations';
import { filterVisiblePosts } from './contentSafety';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;

export type AppwriteRow = { $id: string; $createdAt?: string; $updatedAt?: string };
export type PostRow = AppwriteRow & {
  authorId: string;
  caption?: string;
  commentCount?: number;
  dislikeCount?: number;
  latitude?: number;
  locationName?: string;
  longitude?: number;
  mediaUrl: string;
  mediaUrls?: string[];
  mediaType: string;
  mediaTypes?: string[];
  likeCount?: number;
  playbackRate?: number;
  playbackThumbnailUrl?: string;
  playbackThumbnailUrls?: string[];
  playbackUrls?: string[];
  saveCount?: number;
  thumbnailUrl?: string;
  videoMuted?: boolean;
  videoOverlayText?: string;
  viewCount?: number;
  shareCount?: number;
  visibility: string;
  interactionSettings?: string;
  pinnedCommentId?: string;
  pinnedCommentIds?: string[];
};

export type PostInteractionSettings = {
  comments: boolean;
  nowFeed: boolean;
  dislikeCount: boolean;
  likeCount: boolean;
  saveCount: boolean;
  shareCount: boolean;
  viewCount: boolean;
};

export const DEFAULT_POST_INTERACTION_SETTINGS: PostInteractionSettings = {
  comments: true,
  nowFeed: true,
  dislikeCount: true,
  likeCount: true,
  saveCount: true,
  shareCount: true,
  viewCount: true,
};

export function getPostInteractionSettings(post: Pick<PostRow, 'interactionSettings'>): PostInteractionSettings {
  try {
    const parsed = JSON.parse(post.interactionSettings || '{}') as Partial<PostInteractionSettings>;
    return Object.fromEntries(Object.entries(DEFAULT_POST_INTERACTION_SETTINGS).map(([key, fallback]) => [
      key,
      typeof parsed[key as keyof PostInteractionSettings] === 'boolean'
        ? parsed[key as keyof PostInteractionSettings]
        : fallback,
    ])) as PostInteractionSettings;
  } catch {
    return { ...DEFAULT_POST_INTERACTION_SETTINGS };
  }
}

export type PostTagRow = AppwriteRow & {
  postId: string;
  userId: string;
};

// `thumbnailUrl` is an existing optional post field. Image posts do not need a
// thumbnail URL, so this lightweight marker persists the author's composer
// framing choice without requiring a schema migration.
export const IMAGE_FIT_COVER_MARKER = '__roundup_fit_cover__';
export const getPostMediaFit = (post: PostRow): 'contain' | 'cover' =>
  post.thumbnailUrl === IMAGE_FIT_COVER_MARKER ? 'cover' : 'contain';
export const getPostMediaUrls = (post: PostRow) =>
  post.playbackUrls?.filter(Boolean).length
    ? post.playbackUrls.filter(Boolean)
    : post.mediaUrls?.filter(Boolean).length
      ? post.mediaUrls.filter(Boolean)
      : (post.mediaUrl ? [post.mediaUrl] : []);

export const postContainsVideo = (
  post: Pick<PostRow, 'mediaType' | 'mediaTypes'>,
) => post.mediaType === 'video' ||
  post.mediaType === 'video_landscape' ||
  post.mediaTypes?.some(type => type === 'video' || type === 'video_landscape') === true;

// A mixed or multi-video carousel remains one carousel post, not a Vid.
export const isStandaloneVideoPost = (post: PostRow) =>
  postContainsVideo(post) && getPostMediaUrls(post).length === 1;

// Legacy Appwrite Storage videos may have been deleted while their post row
// remains. New videos are Mux HLS streams, so never render a broken legacy
// video URL in Feed or Vids.
export const isRenderablePost = (post: PostRow) => {
  if (!postContainsVideo(post)) return true;
  const mediaUrls = getPostMediaUrls(post);
  const hasPerItemTypes = post.mediaTypes?.length === mediaUrls.length;
  return mediaUrls.some((url, index) => {
    const itemIsVideo = hasPerItemTypes
      ? post.mediaTypes?.[index] === 'video' || post.mediaTypes?.[index] === 'video_landscape'
      : post.mediaType === 'video' || post.mediaType === 'video_landscape';
    return itemIsVideo && /^https:\/\/stream\.mux\.com\/.+\.m3u8(?:\?|$)/.test(url);
  });
};

export function countRenderableProfileSections(posts: PostRow[]) {
  return posts.reduce((counts, post) => {
    if (!isRenderablePost(post)) return counts;
    if (!getPostMediaUrls(post).length) {
      if (post.caption?.trim()) counts.text += 1;
    } else if (isStandaloneVideoPost(post)) {
      counts.videos += 1;
    } else {
      counts.media += 1;
    }
    return counts;
  }, { media: 0, text: 0, videos: 0 });
}

export function getPostThumbnailUrl(post: PostRow) {
  if (post.playbackThumbnailUrl) return post.playbackThumbnailUrl;
  if (post.thumbnailUrl === IMAGE_FIT_COVER_MARKER) {
    const playbackId = post.mediaUrl.match(/^https:\/\/stream\.mux\.com\/([^/?]+)\.m3u8(?:\?|$)/)?.[1];
    return playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg` : post.mediaUrl;
  }
  if (post.thumbnailUrl) return post.thumbnailUrl;
  const playbackId = post.mediaType === 'video' || post.mediaType === 'video_landscape'
    ? post.mediaUrl.match(/^https:\/\/stream\.mux\.com\/([^/?]+)\.m3u8(?:\?|$)/)?.[1]
    : undefined;
  return playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg` : post.mediaUrl;
}

export function getPostMediaThumbnailUrls(post: PostRow) {
  const mediaUrls = getPostMediaUrls(post);
  const firstVideoIndex = mediaUrls.findIndex((_, index) =>
    post.mediaTypes?.length === mediaUrls.length
      ? post.mediaTypes[index] === 'video' || post.mediaTypes[index] === 'video_landscape'
      : post.mediaType === 'video' || post.mediaType === 'video_landscape',
  );
  return mediaUrls.map((url, index) => {
    const isVideo = post.mediaTypes?.length === mediaUrls.length
      ? post.mediaTypes[index] === 'video' || post.mediaTypes[index] === 'video_landscape'
      : post.mediaType === 'video' || post.mediaType === 'video_landscape';
    if (!isVideo) return url;
    const authorizedThumbnail = post.playbackThumbnailUrls?.length === mediaUrls.length
      ? post.playbackThumbnailUrls[index]
      : undefined;
    if (authorizedThumbnail) return authorizedThumbnail;
    const firstVideoThumbnail = post.playbackThumbnailUrl ||
      (post.thumbnailUrl !== IMAGE_FIT_COVER_MARKER ? post.thumbnailUrl : undefined);
    if (index === firstVideoIndex && firstVideoThumbnail) return firstVideoThumbnail;
    const playbackId = url.match(/^https:\/\/stream\.mux\.com\/([^/?]+)\.m3u8(?:\?|$)/i)?.[1];
    return playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg` : url;
  });
}

export function getPostPrimaryVideo(post: PostRow) {
  const mediaUrls = getPostMediaUrls(post);
  const mediaIndex = Math.max(0, post.mediaTypes?.findIndex(type => type === 'video' || type === 'video_landscape') ?? 0);
  return {
    index: mediaIndex,
    mediaUrl: mediaUrls[mediaIndex] || mediaUrls[0] || post.mediaUrl,
    thumbnailUrl: getPostMediaThumbnailUrls(post)[mediaIndex] || getPostThumbnailUrl(post),
  };
}

type AuthorizedPlayback = {
  expiresAt?: number;
  playbackUrls?: string[];
  postId: string;
  thumbnailUrl?: string;
  thumbnailUrls?: string[];
};

const playbackCache = new Map<string, { expiresAt: number; value?: AuthorizedPlayback }>();
const playbackRequests = new Map<string, Promise<void>>();
const MAX_PLAYBACK_CACHE_ENTRIES = 256;
// Keep each request within authorizeMuxPlayback's 20-post server limit.
const PLAYBACK_AUTH_BATCH_SIZE = 20;

function trimPlaybackCache(nowSeconds: number) {
  for (const [id, entry] of playbackCache) {
    if (entry.expiresAt <= nowSeconds) playbackCache.delete(id);
  }
  while (playbackCache.size > MAX_PLAYBACK_CACHE_ENTRIES) {
    const oldestId = playbackCache.keys().next().value;
    if (!oldestId) break;
    playbackCache.delete(oldestId);
  }
}

export function invalidatePostPlayback(postId?: string) {
  if (postId) {
    playbackCache.delete(postId);
    playbackRequests.delete(postId);
  } else {
    playbackCache.clear();
    playbackRequests.clear();
  }
}

export async function hydratePostPlayback(rows: PostRow[]): Promise<PostRow[]> {
  const videoRows = rows.filter(postContainsVideo);
  if (!videoRows.length) return rows;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const videoIds = [...new Set(videoRows.map(row => row.$id))];
  const missingIds = videoIds.filter(id => {
    const cached = playbackCache.get(id);
    const needsRefresh = !cached || cached.expiresAt <= nowSeconds + (cached.value?.playbackUrls?.length ? 300 : 0);
    if (!needsRefresh && cached) {
      playbackCache.delete(id);
      playbackCache.set(id, cached);
    }
    return !playbackRequests.has(id) && needsRefresh;
  });
  if (missingIds.length) {
    for (let offset = 0; offset < missingIds.length; offset += PLAYBACK_AUTH_BATCH_SIZE) {
      const batchIds = missingIds.slice(offset, offset + PLAYBACK_AUTH_BATCH_SIZE);
      const request = executeAppwriteFunction<{ posts?: AuthorizedPlayback[] }>(MESSAGE_FUNCTION_ID, {
        action: 'authorize_mux_playback',
        postIds: batchIds,
      }).catch(() => undefined)
        .then(response => {
          // A transient failure is not a negative authorization result. A
          // short cooldown prevents a render loop from hammering the backend
          // without making the user wait a full minute before retrying.
          if (!response || !Array.isArray(response.posts)) {
            batchIds.forEach(id => {
              if (playbackRequests.get(id) === request) playbackCache.set(id, { expiresAt: Math.floor(Date.now() / 1000) + 3 });
            });
            return;
          }
          const authorized = new Map((response.posts ?? []).map(item => [item.postId, item]));
          batchIds.forEach(id => {
            // An invalidated or account-switched request must not repopulate the
            // cache with playback URLs from its old session.
            if (playbackRequests.get(id) !== request) return;
            const value = authorized.get(id);
            playbackCache.set(id, {
              expiresAt: value?.playbackUrls?.length ? value.expiresAt || nowSeconds + 60 : nowSeconds + 60,
              value,
            });
          });
          trimPlaybackCache(Math.floor(Date.now() / 1000));
        }).finally(() => {
          batchIds.forEach(id => {
            if (playbackRequests.get(id) === request) playbackRequests.delete(id);
          });
        });
      batchIds.forEach(id => playbackRequests.set(id, request));
    }
  }
  await Promise.all(videoIds.map(id => playbackRequests.get(id)).filter((request): request is Promise<void> => Boolean(request)));
  return rows.map(row => {
    const authorized = playbackCache.get(row.$id)?.value;
    if (!authorized?.playbackUrls?.length) return row;
    return {
      ...row,
      playbackThumbnailUrl: authorized.thumbnailUrl,
      playbackThumbnailUrls: authorized.thumbnailUrls,
      playbackUrls: authorized.playbackUrls,
    };
  });
}
export type CommentRow = AppwriteRow & {
  postId: string;
  authorId: string;
  text: string;
  parentId?: string;
  likeCount?: number;
  dislikeCount?: number;
  edited?: boolean;
  likedByAuthor?: boolean;
};
export type CommentReaction = 'like' | 'dislike';
export type MessageRow = AppwriteRow & { roomId: string; roomType: 'direct'; senderId: string; text?: string; mediaUrl?: string; deliveredAt?: string };
export type MessageReactionRow = AppwriteRow & { roomId: string; messageId: string; userId: string; emoji: string };
export type ConversationRow = AppwriteRow & {
  participantA: string;
  participantB: string;
  participantAReadAt?: string;
  participantBReadAt?: string;
  participantAFolder?: 'chats' | 'requests' | 'archived';
  participantBFolder?: 'chats' | 'requests' | 'archived';
  participantAMuted?: boolean;
  participantBMuted?: boolean;
  participantADeletedAt?: string;
  participantBDeletedAt?: string;
  lastMessage?: string;
  lastMessageAt?: string;
  lastSenderId?: string;
};
export type ConversationPageCursor = {
  participantA?: string | null;
  participantB?: string | null;
};
export type PostReactionRow = AppwriteRow & { postId: string; userId: string; reaction: 'like' | 'dislike' };
export type PostViewRow = AppwriteRow & { postId: string; userId: string };
export type SavedPostRow = AppwriteRow & { postId: string; userId: string };
export type NotificationRow = AppwriteRow & {
  recipientId: string;
  actorId?: string;
  type: string;
  text: string;
  resourceId?: string;
  targetType?: string;
  commentId?: string;
  messageId?: string;
  read: boolean;
};
export type MessageReadRow = AppwriteRow & { messageId: string; userId: string; readAt: string };
export type TypingStatusRow = AppwriteRow & { roomId: string; userId: string; updatedAt: string };

export const NOTIFICATION_PAGE_SIZE = 30;

type RowListOptions = {
  cursorAfter?: string;
  cursorBefore?: string;
  filters?: string[];
  limit?: number;
  orderAsc?: string;
  orderDesc?: string;
  select?: string[];
};
let viewedPostIds: Set<string> | undefined;
let viewedPostIdsUserId: string | undefined;
const viewedPostRequests = new Map<string, Promise<boolean>>();

async function listRows<T>(tableId: string, options: RowListOptions = {}): Promise<T[]> {
  const params = new URLSearchParams({ total: 'false' });
  if (options.limit) params.append('queries[]', `limit(${options.limit})`);
  options.filters?.forEach(filter => params.append('queries[]', filter));
  if (options.orderAsc) params.append('queries[]', `orderAsc("${options.orderAsc}")`);
  if (options.orderDesc) params.append('queries[]', `orderDesc("${options.orderDesc}")`);
  if (options.select?.length) params.append('queries[]', `select(${JSON.stringify(options.select)})`);
  if (options.cursorAfter) params.append('queries[]', `cursorAfter("${options.cursorAfter}")`);
  if (options.cursorBefore) params.append('queries[]', `cursorBefore("${options.cursorBefore}")`);
  const result = await appwriteRequest<{ rows?: T[] }>(
    `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`,
  );
  if (!Array.isArray(result?.rows)) throw new Error(`Could not verify ${tableId} rows.`);
  return result.rows;
}

// A missing index/column is a client query error. Retrying different queries
// on an outage or expired session only adds latency and obscures the real error.
const canUseLegacyQuery = (error: unknown) =>
  error instanceof AppwriteRequestError && (error.status === 400 || error.status === 422);

function ownerPermissions(userId: string, publicRead = false): string[] {
  return [
    ...(publicRead ? ['read("users")'] : []),
    `update("user:${userId}")`,
    `delete("user:${userId}")`,
  ];
}

async function postPermissionsForOwner(userId: string, privateAccount: boolean) {
  if (!privateAccount) return ownerPermissions(userId, true);
  const followerIds = await listFollowerIds(userId);
  return [
    `read("user:${userId}")`,
    ...[...followerIds].map(followerId => `read("user:${followerId}")`),
    `update("user:${userId}")`,
    `delete("user:${userId}")`,
  ];
}

export const getPostById = async (postId: string) => {
  const post = await appwriteRequest<PostRow>(`/tablesdb/${DATABASE_ID}/tables/posts/rows/${postId}`);
  const visible = await filterVisiblePosts([post]);
  if (!visible.length) throw new Error('This post is unavailable with your current content preferences.');
  return hydratePostPlayback(visible).then(rows => rows[0]);
};

export async function getPostContentCountsByAuthor(authorId: string) {
  try {
    const summary = await getProfileSummary(authorId);
    return { media: summary.media, text: summary.text, videos: summary.videos };
  } catch (error) {
    if (!(error instanceof ProfileSummaryUnavailableError || canUseLegacyQuery(error))) throw error;
    // Compatibility fallback for the currently active pre-summary Function.
    // Row permissions can make another private account's totals incomplete;
    // the consolidated deployment removes that limitation.
  }
  const count = async (extraQueries: string[] = []) => {
    const params = new URLSearchParams({ total: 'true' });
    params.append('queries[]', `equal("authorId",${JSON.stringify([authorId])})`);
    extraQueries.forEach(query => params.append('queries[]', query));
    params.append('queries[]', 'limit(1)');
    const result = await appwriteRequest<{ total?: number }>(
      `/tablesdb/${DATABASE_ID}/tables/posts/rows?${params.toString()}`,
    );
    return result.total ?? 0;
  };
  const [media, text, videos] = await Promise.all([
    count(['equal("mediaType",["image"])']),
    count(['equal("mediaType",["text"])']),
    count(['equal("mediaType",["video","video_landscape"])']),
  ]);
  return { media, text, videos };
}

export async function listPostsByAuthorPage(authorId: string, cursorAfter?: string) {
  // Profile grids should not wait for the Mux authorization Function. Photo
  // rows and stored video posters can paint immediately; a full player can
  // authorize playback only when the user opens it.
  const rows = await listRows<PostRow>('posts', {
    cursorAfter,
    filters: [`equal("authorId",${JSON.stringify([authorId])})`],
    limit: PROFILE_POSTS_PAGE_SIZE,
    orderDesc: '$createdAt',
  });
  return {
    rows: await filterVisiblePosts(rows),
    nextCursor: rows.length === PROFILE_POSTS_PAGE_SIZE ? rows[rows.length - 1].$id : undefined,
  };
}

const PROFILE_POSTS_PAGE_SIZE = 18;
const FEED_PAGE_SIZE = 15;
const VIDS_PAGE_SIZE = 12;
const COMMENT_PAGE_SIZE = 30;
const SAVED_POSTS_PAGE_SIZE = 15;
const MESSAGE_PAGE_SIZE = 40;
export type HomeFeedMode = 'for_you' | 'following';
type ForYouCursor = { kind: 'for_you'; session: string; ownerId: string; generation: number; offset: number; after?: string };
const forYouWindows = new Map<string, { ownerId: string; generation: number; rows: PostRow[]; after?: string }>();
const forYouSeenByViewer = new Map<string, Set<string>>();
let forYouSequence = 0;

/** A refresh creates a new ranked window; its cursor remains stable while scrolling. */
export async function listForYouFeedPosts(cursor?: string): Promise<{ rows: PostRow[]; nextCursor?: string }> {
  try {
    const page = await listRecommendedPosts('home', cursor);
    return { ...page, rows: page.rows.filter(isRenderablePost) };
  } catch (error) {
    // Rollout compatibility only. Never hide a live ranking/safety failure with an unfiltered fallback.
    if (!(error instanceof RecommendationsNotDeployedError)) throw error;
  }
  const viewer = (await getCurrentAppwriteUser()).$id;
  const generation = getAuthGeneration();
  let parsed: ForYouCursor | undefined;
  try {
    const value = cursor ? JSON.parse(cursor) : undefined;
    if (value?.kind === 'for_you' && value.ownerId === viewer && value.generation === generation &&
        Number.isInteger(value.offset) && value.offset >= 0) parsed = value;
  } catch { /* Old cursors start a new ranked window. */ }
  const cached = parsed ? forYouWindows.get(parsed.session) : undefined;
  if (cached && cached.ownerId === viewer && cached.generation === generation && parsed!.offset < cached.rows.length) {
    const offset = parsed!.offset;
    const nextOffset = offset + FEED_PAGE_SIZE;
    return {
      rows: cached.rows.slice(offset, nextOffset),
      nextCursor: nextOffset < cached.rows.length || cached.after
        ? JSON.stringify({ kind: 'for_you', session: parsed!.session, ownerId: viewer, generation, offset: nextOffset, after: cached.after } satisfies ForYouCursor)
        : undefined,
    };
  }
  const limit = FEED_PAGE_SIZE * 3;
  let candidates: PostRow[];
  try {
    candidates = await listRows<PostRow>('posts', { cursorAfter: parsed?.after, limit, orderDesc: '$createdAt' });
  } catch (error) {
    if (!canUseLegacyQuery(error)) throw error;
    candidates = await listRows<PostRow>('posts', { cursorAfter: parsed?.after, limit });
  }
  const after = candidates.length === limit ? candidates[candidates.length - 1].$id : undefined;
  if (generation !== getAuthGeneration()) throw new Error('The active account changed.');
  const sequence = ++forYouSequence;
  const session = `${generation}:${Date.now()}:${sequence}`;
  const seen = forYouSeenByViewer.get(viewer) ?? new Set<string>();
  const unique = [...new Map(candidates.map(post => [post.$id, post])).values()];
  const rows = await filterVisiblePosts(rankForYouPosts(unique, { seenIds: seen, seed: sequence }));
  forYouWindows.set(session, { ownerId: viewer, generation, rows, after });
  while (forYouWindows.size > 8) forYouWindows.delete(forYouWindows.keys().next().value!);
  return {
    rows: rows.slice(0, FEED_PAGE_SIZE),
    nextCursor: rows.length > FEED_PAGE_SIZE || after
      ? JSON.stringify({ kind: 'for_you', session, ownerId: viewer, generation, offset: FEED_PAGE_SIZE, after } satisfies ForYouCursor)
      : undefined,
  };
}
type FollowingCursor = { version: 1; ownerId: string; groupKey: string; cursors: Array<string | null> };
let followingIdsCache: { ownerId: string; expiresAt: number; ids: string[] } | undefined;

export function invalidateFollowingFeedCache() {
  followingIdsCache = undefined;
}

async function followingAuthorIds(ownerId: string) {
  if (followingIdsCache?.ownerId === ownerId && followingIdsCache.expiresAt > Date.now()) {
    return followingIdsCache.ids;
  }
  const ids = new Set<string>();
  let cursor: string | undefined;
  do {
    const rows = await listRows<{ $id: string; followingId: string }>('follows', {
      filters: [`equal("followerId",${JSON.stringify([ownerId])})`],
      cursorAfter: cursor,
      limit: 100,
    });
    rows.forEach(row => { if (row.followingId) ids.add(row.followingId); });
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  const result = [...ids].sort();
  followingIdsCache = { ownerId, ids: result, expiresAt: Date.now() + 45_000 };
  return result;
}

function parseFollowingCursor(value: string | undefined, ownerId: string, groupKey: string, groupCount: number) {
  if (!value) return Array<string | null>(groupCount).fill(null);
  try {
    const parsed = JSON.parse(value) as FollowingCursor;
    if (parsed.version === 1 && parsed.ownerId === ownerId && parsed.groupKey === groupKey &&
      Array.isArray(parsed.cursors) && parsed.cursors.length === groupCount &&
      parsed.cursors.every(cursor => cursor === null || typeof cursor === 'string')) {
      return parsed.cursors;
    }
  } catch { /* A stale cursor simply starts a fresh Following page. */ }
  return Array<string | null>(groupCount).fill(null);
}

export async function listFeedPosts(cursorAfter?: string, mode: HomeFeedMode = 'for_you') {
  if (mode === 'following') {
    const ownerId = (await getCurrentAppwriteUser()).$id;
    const authors = await followingAuthorIds(ownerId);
    // Query each author group at the database, then merge the newest rows.
    // Filtering a single worldwide page on the phone would omit friends'
    // posts whenever unrelated users publish more frequently.
    const groups: string[][] = [];
    for (let i = 0; i < authors.length; i += 30) groups.push(authors.slice(i, i + 30));
    const groupKey = authors.join('|');
    const cursors = parseFollowingCursor(cursorAfter, ownerId, groupKey, groups.length);
    const pages = await Promise.all(groups.map((ids, index) => listRows<Pick<PostRow, '$id' | '$createdAt' | 'authorId'>>('posts', {
      filters: [`equal("authorId",${JSON.stringify(ids)})`],
      cursorAfter: cursors[index] ?? undefined,
      limit: FEED_PAGE_SIZE,
      orderDesc: '$createdAt',
      select: ['$id', '$createdAt', 'authorId'],
    })));
    const selected = pages.flatMap((rows, groupIndex) => rows.map(row => ({ row, groupIndex })))
      .sort((a, b) => (b.row.$createdAt || '').localeCompare(a.row.$createdAt || '') ||
        b.row.$id.localeCompare(a.row.$id))
      .slice(0, FEED_PAGE_SIZE);
    const nextCursors = [...cursors];
    selected.forEach(({ row, groupIndex }) => { nextCursors[groupIndex] = row.$id; });
    const selectedIds = selected.map(item => item.row.$id);
    const fullRows = selectedIds.length
      ? await listRows<PostRow>('posts', {
        filters: [`equal("$id",${JSON.stringify(selectedIds)})`],
        limit: selectedIds.length,
      })
      : [];
    const rowsById = new Map(fullRows.map(row => [row.$id, row]));
    return {
      rows: await filterVisiblePosts(selectedIds.flatMap(id => rowsById.get(id) ?? [])),
      nextCursor: selected.length === FEED_PAGE_SIZE
        ? JSON.stringify({ version: 1, ownerId, groupKey, cursors: nextCursors } satisfies FollowingCursor)
        : undefined,
    };
  }
  // Query limits prevent the app from downloading the complete posts
  // table as the community grows. Cursor pagination keeps each request small.
  let rows: PostRow[];
  try {
    rows = await listRows<PostRow>('posts', {
      cursorAfter,
      limit: FEED_PAGE_SIZE,
      orderDesc: '$createdAt',
    });
  } catch (error) {
    if (!canUseLegacyQuery(error)) throw error;
    // Remain bounded if an older project cannot order a system field. Never
    // download the whole posts table as a compatibility fallback.
    rows = await listRows<PostRow>('posts', { cursorAfter, limit: FEED_PAGE_SIZE });
    rows.sort((a, b) => Date.parse(b.$createdAt || '') - Date.parse(a.$createdAt || ''));
  }
  return {
    // Home renders the bounded row page immediately and authorizes video
    // playback in the background. Other video-centric screens still await
    // hydration before rendering their active player.
    rows: await filterVisiblePosts(rows),
    nextCursor: rows.length === FEED_PAGE_SIZE ? rows[rows.length - 1].$id : undefined,
  };
}

/** Rank each bounded page; the cursor still advances through the complete chronological feed. */
export async function listTrendingPosts(cursor?: string): Promise<{ rows: PostRow[]; nextCursor?: string }> {
  try {
    const page = await listRecommendedPosts('discover', cursor);
    return { ...page, rows: page.rows.filter(isRenderablePost) };
  } catch (error) {
    if (!(error instanceof RecommendationsNotDeployedError)) throw error;
  }
  const page = await listFeedPosts(cursor);
  const score = (post: PostRow) =>
    (post.viewCount ?? 0) + 8 * (post.likeCount ?? 0) + 12 * (post.commentCount ?? 0) + 5 * (post.shareCount ?? 0);
  return {
    rows: page.rows.filter(post => post.visibility === 'public' && isRenderablePost(post))
      .sort((a, b) => score(b) - score(a) || (b.$createdAt || '').localeCompare(a.$createdAt || '')),
    nextCursor: page.nextCursor,
  };
}

export async function listVideoPosts(cursorAfter?: string, options: { hydratePlayback?: boolean } = {}) {
  const filters = [`equal("mediaType",${JSON.stringify(['video', 'video_landscape'])})`];
  const standalone: PostRow[] = [];
  let cursor = cursorAfter;
  let nextCursor: string | undefined;
  // Older carousel rows were incorrectly stored with mediaType=video. Skip
  // those rows while advancing the cursor so they never become Vids.
  do {
    let page: PostRow[];
    try {
      page = await listRows<PostRow>('posts', {
        cursorAfter: cursor,
        filters,
        limit: VIDS_PAGE_SIZE,
        orderDesc: '$createdAt',
      });
    } catch (error) {
      if (!canUseLegacyQuery(error)) throw error;
      page = await listRows<PostRow>('posts', { cursorAfter: cursor, filters, limit: VIDS_PAGE_SIZE });
      page.sort((a, b) => Date.parse(b.$createdAt || '') - Date.parse(a.$createdAt || ''));
    }
    standalone.push(...page.filter(isStandaloneVideoPost));
    nextCursor = page.length === VIDS_PAGE_SIZE ? page[page.length - 1].$id : undefined;
    if (!nextCursor || nextCursor === cursor) break;
    cursor = nextCursor;
  } while (standalone.length === 0);
  return {
    rows: options.hydratePlayback === false ? await filterVisiblePosts(standalone) : await hydratePostPlayback(await filterVisiblePosts(standalone)),
    nextCursor,
  };
}

export async function listPostTags(postIds: string[]) {
  const uniqueIds = [...new Set(postIds.filter(Boolean))];
  if (!uniqueIds.length) return [] as PostTagRow[];
  const allRows: PostTagRow[] = [];
  // Appwrite requires table-level read permission for listRows. Keeping that
  // permission off prevents tags on private posts from being enumerated, so
  // the Function validates post access before returning this small projection.
  for (let offset = 0; offset < uniqueIds.length; offset += 20) {
    const batch = uniqueIds.slice(offset, offset + 20);
    const result = await executeAppwriteFunction<{ rows?: PostTagRow[] }>(
      MESSAGE_FUNCTION_ID,
      { action: 'list_post_tags', postIds: batch },
    );
    allRows.push(...(result.rows ?? []));
  }
  return Array.from(new Map(allRows.map(row => [row.$id, row])).values());
}

export async function listTaggedPosts(userId?: string) {
  const result = await executeAppwriteFunction<{ posts?: PostRow[] }>(
    MESSAGE_FUNCTION_ID,
    { action: 'list_tagged_posts', userId },
  );
  return hydratePostPlayback(await filterVisiblePosts((result.posts ?? []).filter(isRenderablePost)));
}
export async function listComments(postId: string, cursorAfter?: string) {
  let rows: CommentRow[];
  try {
    rows = await listRows<CommentRow>('comments', {
      filters: [`equal("postId",${JSON.stringify([postId])})`],
      cursorAfter,
      limit: COMMENT_PAGE_SIZE,
      orderDesc: '$createdAt',
    });
  } catch {
    rows = await listRows<CommentRow>('comments', {
      filters: [`equal("postId",${JSON.stringify([postId])})`],
      cursorAfter,
      limit: COMMENT_PAGE_SIZE,
    });
    rows.sort((a, b) => Date.parse(b.$createdAt || '') - Date.parse(a.$createdAt || ''));
  }
  return {
    rows,
    nextCursor: rows.length === COMMENT_PAGE_SIZE ? rows[rows.length - 1].$id : undefined,
  };
}

/** Fetches only the explicitly requested comments, used to hydrate parents
 * that fall outside the current newest-first pagination window. */
export async function getCommentsByIds(commentIds: string[]) {
  const ids = [...new Set(commentIds.filter(Boolean))];
  const rows: CommentRow[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    rows.push(...await listRows<CommentRow>('comments', {
      filters: [`equal("$id",${JSON.stringify(batch)})`],
      limit: batch.length,
    }));
  }
  return rows;
}

export async function listConversationsPage(
  userId: string,
  cursor?: ConversationPageCursor,
  pageSize = 25,
  folder?: ConversationFolder,
): Promise<{ rows: ConversationRow[]; nextCursor?: ConversationPageCursor }> {
  const listParticipantRows = async (
    participantColumn: 'participantA' | 'participantB',
    participantCursor?: string,
  ) => {
    const options = {
      cursorAfter: participantCursor,
      filters: [
        `equal("${participantColumn}",${JSON.stringify([userId])})`,
        ...(folder ? [`equal("${participantColumn}Folder",${JSON.stringify([folder])})`] : []),
      ],
      limit: pageSize,
    };
    try {
      return await listRows<ConversationRow>('conversations', {
        ...options,
        orderDesc: 'lastMessageAt',
      });
    } catch (error) {
      if (!canUseLegacyQuery(error)) throw error;
      // Existing projects remain usable until lastMessageAt and its index are
      // added. New deployments stop read receipts from reordering the inbox.
      try {
        return await listRows<ConversationRow>('conversations', {
          ...options,
          orderDesc: '$updatedAt',
        });
      } catch (fallbackError) {
        if (!canUseLegacyQuery(fallbackError)) throw fallbackError;
        // Older schema deployments lack folder columns. Keep legacy Chats
        // visible while the consolidated schema is being installed.
        return listRows<ConversationRow>('conversations', {
          ...options,
          filters: [`equal("${participantColumn}",${JSON.stringify([userId])})`],
          orderDesc: '$updatedAt',
        });
      }
    }
  };
  const [asParticipantA, asParticipantB] = await Promise.all([
      cursor?.participantA === null
        ? Promise.resolve([] as ConversationRow[])
        : listParticipantRows('participantA', cursor?.participantA || undefined),
      cursor?.participantB === null
        ? Promise.resolve([] as ConversationRow[])
        : listParticipantRows('participantB', cursor?.participantB || undefined),
  ]);
  const rows = Array.from(
    new Map([...asParticipantA, ...asParticipantB].map(row => [row.$id, row])).values(),
  ).sort((a, b) =>
    Date.parse(b.lastMessageAt || b.$updatedAt || '') - Date.parse(a.lastMessageAt || a.$updatedAt || ''));
  const roomsByPair = new Map<string, ConversationRow>();
  rows.forEach(row => {
    const pair = [row.participantA, row.participantB].sort().join(':');
    const existing = roomsByPair.get(pair);
    if (!existing || preferConversationRoom(row, existing)) roomsByPair.set(pair, row);
  });
  const nextCursor: ConversationPageCursor = {
    participantA: asParticipantA.length === pageSize
      ? asParticipantA[asParticipantA.length - 1].$id
      : null,
    participantB: asParticipantB.length === pageSize
      ? asParticipantB[asParticipantB.length - 1].$id
      : null,
  };
  return {
    rows: [...roomsByPair.values()].sort((a, b) =>
      Date.parse(b.lastMessageAt || b.$updatedAt || '') - Date.parse(a.lastMessageAt || a.$updatedAt || '')),
    nextCursor: nextCursor.participantA !== null || nextCursor.participantB !== null
      ? nextCursor
      : undefined,
  };
}
export async function listNotificationsPage(
  recipientId: string,
  cursorAfter?: string,
  pageSize = NOTIFICATION_PAGE_SIZE,
): Promise<{ rows: NotificationRow[]; nextCursor?: string }> {
  // Direct messages live in Chats and dislikes do not appear in Activity.
  // Exclude both at the database so they cannot fill a page and hide older
  // likes, comments or follows.
  const filters = [
    `equal("recipientId",${JSON.stringify([recipientId])})`,
    'notEqual("type",["message"])',
    'notEqual("type",["dislike"])',
  ];
  try {
    const rows = await listRows<NotificationRow>('notifications', {
      cursorAfter,
      filters,
      limit: pageSize,
      orderDesc: '$createdAt',
    });
    return {
      rows,
      nextCursor: rows.length === pageSize ? rows[rows.length - 1].$id : undefined,
    };
  } catch (error) {
    if (!canUseLegacyQuery(error)) throw error;
    // Older Appwrite indexes may not support the combined type exclusion.
    // Keep the inbox working while preserving the raw cursor for pagination.
    const recipientFilter = [`equal("recipientId",${JSON.stringify([recipientId])})`];
    let rawRows: NotificationRow[];
    try {
      rawRows = await listRows<NotificationRow>('notifications', {
        cursorAfter,
        filters: recipientFilter,
        limit: pageSize,
        orderDesc: '$createdAt',
      });
    } catch (fallbackError) {
      if (!canUseLegacyQuery(fallbackError)) throw fallbackError;
      rawRows = await listRows<NotificationRow>('notifications', {
        cursorAfter,
        filters: recipientFilter,
        limit: pageSize,
      });
      rawRows.sort((a, b) => Date.parse(b.$createdAt || '') - Date.parse(a.$createdAt || ''));
    }
    const rows = rawRows.filter(row => row.type !== 'message' && row.type !== 'dislike');
    return {
      rows,
      nextCursor: rawRows.length === pageSize ? rawRows[rawRows.length - 1].$id : undefined,
    };
  }
}

/** Exact Activity badge count without downloading the user's notification history. */
export async function getUnreadActivityCount(recipientId: string): Promise<number | undefined> {
  const params = new URLSearchParams({ total: 'true' });
  params.append('queries[]', `equal("recipientId",${JSON.stringify([recipientId])})`);
  params.append('queries[]', 'equal("read",[false])');
  params.append('queries[]', 'notEqual("type",["message"])');
  params.append('queries[]', 'notEqual("type",["dislike"])');
  params.append('queries[]', 'limit(1)');
  try {
    const result = await appwriteRequest<{ total?: number }>(
      `/tablesdb/${DATABASE_ID}/tables/notifications/rows?${params.toString()}`,
    );
    if (typeof result.total !== 'number') throw new Error('Activity unread count is unavailable.');
    return result.total;
  } catch (error) {
    // An older project may lack the combined index. Use the loaded-page count
    // in that case; never count direct-message rows as Activity alerts.
    if (canUseLegacyQuery(error)) return undefined;
    throw error;
  }
}

/** Exact unread direct-message notification count, optionally scoped to rooms. */
export async function getUnreadMessageNotificationCount(recipientId: string, roomIds?: string[]): Promise<number> {
  if (roomIds && !roomIds.length) return 0;
  const countBatch = async (ids?: string[]) => {
    const params = new URLSearchParams({ total: 'true' });
    params.append('queries[]', `equal("recipientId",${JSON.stringify([recipientId])})`);
    params.append('queries[]', 'equal("type",["message"])');
    params.append('queries[]', 'equal("read",[false])');
    if (ids) params.append('queries[]', `equal("resourceId",${JSON.stringify(ids)})`);
    params.append('queries[]', 'limit(1)');
    const result = await appwriteRequest<{ total?: number }>(
      `/tablesdb/${DATABASE_ID}/tables/notifications/rows?${params.toString()}`,
    );
    if (typeof result.total !== 'number' || !Number.isFinite(result.total)) {
      throw new Error('Chat unread count is unavailable.');
    }
    return result.total;
  };
  if (!roomIds) return countBatch();
  let count = 0;
  for (let offset = 0; offset < roomIds.length; offset += 25) {
    count += await countBatch(roomIds.slice(offset, offset + 25));
  }
  return count;
}

/** Distinct unread conversations, not the number of message notifications. */
export async function getUnreadMessageRoomIds(recipientId: string): Promise<string[]> {
  const rooms = new Set<string>();
  let cursor: string | undefined;
  do {
    const rows = await listRows<Pick<NotificationRow, '$id' | 'resourceId'>>('notifications', {
      filters: [
        `equal("recipientId",${JSON.stringify([recipientId])})`,
        'equal("type",["message"])',
        'equal("read",[false])',
      ],
      limit: 100,
      cursorAfter: cursor,
      select: ['$id', 'resourceId'],
    });
    rows.forEach(row => { if (row.resourceId) rooms.add(row.resourceId); });
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return [...rooms];
}

export async function listMessageReads(messageIds?: string[]) {
  if (!messageIds?.length) return [];
  return listRows<MessageReadRow>('message_reads', {
    filters: [`equal("messageId",${JSON.stringify(messageIds)})`],
    limit: 100,
  });
}
export async function listMessagesPage(roomId: string, cursorAfter?: string, deletedAt?: string) {
  const rows = await listRows<MessageRow>('messages', {
    cursorAfter,
    filters: [
      `equal("roomId",${JSON.stringify([roomId])})`,
      ...(deletedAt ? [`greaterThan("$createdAt",${JSON.stringify([deletedAt])})`] : []),
    ],
    limit: MESSAGE_PAGE_SIZE,
    orderDesc: '$createdAt',
  });
  return {
    rows: [...rows].sort((a, b) => Date.parse(a.$createdAt ?? '') - Date.parse(b.$createdAt ?? '')),
    nextCursor: rows.length === MESSAGE_PAGE_SIZE ? rows[rows.length - 1].$id : undefined,
  };
}

/** Resolve an inbox preview after this device has hidden one or more messages. */
export async function getLatestVisibleMessage(roomId: string, hiddenIds: Set<string>, deletedAt?: string) {
  let cursorAfter: string | undefined;
  do {
    const rows = await listRows<MessageRow>('messages', {
      cursorAfter,
      filters: [
        `equal("roomId",${JSON.stringify([roomId])})`,
        ...(deletedAt ? [`greaterThan("$createdAt",${JSON.stringify([deletedAt])})`] : []),
      ],
      limit: MESSAGE_PAGE_SIZE,
      orderDesc: '$createdAt',
    });
    const visible = rows.find(row => !hiddenIds.has(row.$id));
    if (visible) return visible;
    cursorAfter = rows.length === MESSAGE_PAGE_SIZE ? rows[rows.length - 1].$id : undefined;
  } while (cursorAfter);
  return undefined;
}

export async function getMessageById(messageId: string) {
  return appwriteRequest<MessageRow>(
    `/tablesdb/${DATABASE_ID}/tables/messages/rows/${encodeURIComponent(messageId)}`,
  );
}

export async function listMessagesBeforeCursor(roomId: string, cursorBefore: string, deletedAt?: string) {
  const rows = await listRows<MessageRow>('messages', {
    cursorBefore,
    filters: [
      `equal("roomId",${JSON.stringify([roomId])})`,
      ...(deletedAt ? [`greaterThan("$createdAt",${JSON.stringify([deletedAt])})`] : []),
    ],
    limit: 20,
    orderDesc: '$createdAt',
  });
  return [...rows].sort((a, b) => Date.parse(a.$createdAt ?? '') - Date.parse(b.$createdAt ?? ''));
}

export async function searchMessagesPage(roomId: string, searchText: string, cursorAfter?: string, deletedAt?: string) {
  const term = searchText.trim();
  if (!roomId || term.length < 3) return { rows: [] as MessageRow[], nextCursor: undefined };
  const rows = await listRows<MessageRow>('messages', {
    cursorAfter,
    filters: [
      `equal("roomId",${JSON.stringify([roomId])})`,
      `search("text",${JSON.stringify(term)})`,
      ...(deletedAt ? [`greaterThan("$createdAt",${JSON.stringify([deletedAt])})`] : []),
    ],
    limit: 25,
    orderDesc: '$createdAt',
  });
  return { rows, nextCursor: rows.length === 25 ? rows[rows.length - 1].$id : undefined };
}

/**
 * Inbox needs only the latest unread state, not every message ever sent.
 * Reading the newest 100 direct messages across the visible conversations
 * keeps badge updates inexpensive as an account's history grows.
 */
export async function getUnreadDirectMessageCounts(conversations: ConversationRow[], userId: string) {
  const uniqueRoomIds = [...new Set(conversations.map(row => row.$id).filter(Boolean))];
  if (!uniqueRoomIds.length) return new Map<string, number>();
  try {
    const messages = await listRows<MessageRow>('messages', {
      filters: [`equal("roomId",${JSON.stringify(uniqueRoomIds)})`],
      limit: 100,
      orderDesc: '$createdAt',
    });
    const received = messages.filter(message => message.senderId !== userId && !message.deliveredAt).map(message => message.$id);
    if (received.length) acknowledgeMessageDelivery(received, userId).catch(() => undefined);
    const reads = await listMessageReads(messages.map(message => message.$id));
    const readMessageIds = new Set(
      reads.filter(read => read.userId === userId).map(read => read.messageId),
    );
    const conversationById = new Map(conversations.map(row => [row.$id, row]));
    return messages.reduce((counts, message) => {
      const conversation = conversationById.get(message.roomId);
      const readAt = conversation?.participantA === userId
        ? conversation.participantAReadAt
        : conversation?.participantBReadAt;
      const readByCursor = Boolean(
        readAt && message.$createdAt && Date.parse(message.$createdAt) <= Date.parse(readAt),
      );
      if (message.senderId !== userId && !readByCursor && !readMessageIds.has(message.$id)) {
        counts.set(message.roomId, (counts.get(message.roomId) ?? 0) + 1);
      }
      return counts;
    }, new Map<string, number>());
  } catch {
    // A missing composite query index should never block the inbox itself.
    return new Map<string, number>();
  }
}

export async function getActiveTypingRoomIds(roomIds: string[], userId: string, maxAgeMs = 8_000) {
  const uniqueRoomIds = [...new Set(roomIds.filter(Boolean))];
  if (!uniqueRoomIds.length) return new Set<string>();
  try {
    const statuses = await listConversationTypingStatuses(uniqueRoomIds);
    return new Set(statuses
      .filter(status => status.userId !== userId)
      .filter(status => Date.now() - Date.parse(status.updatedAt) < maxAgeMs)
      .map(status => status.roomId));
  } catch {
    return new Set<string>();
  }
}

export async function listConversationTypingStatuses(roomIds: string[]) {
  const ids = [...new Set(roomIds.filter(Boolean))];
  const rows: TypingStatusRow[] = [];
  for (let offset = 0; offset < ids.length; offset += 50) {
    rows.push(...await listRows<TypingStatusRow>('typing_status', {
      filters: [`equal("roomId",${JSON.stringify(ids.slice(offset, offset + 50))})`],
      limit: 100,
    }));
  }
  return rows;
}

export async function getConversationTypingStatus(roomId: string, userId: string) {
  if (!roomId || !userId) return undefined;
  const rows = await listRows<TypingStatusRow>('typing_status', {
    filters: [`equal("roomId",${JSON.stringify([roomId])})`, `equal("userId",${JSON.stringify([userId])})`],
    limit: 1,
  });
  return rows[0];
}

export async function createComment(
  postId: string,
  text: string,
  parentId?: string,
  requestId = createAppwriteId('comment'),
) {
  const trimmedText = text.trim();
  if (!postId || !trimmedText) throw new Error('Write a comment first.');
  return executeAppwriteFunction<CommentRow>(MESSAGE_FUNCTION_ID, {
    action: 'create_comment',
    postId,
    text: trimmedText,
    parentId,
    requestId,
  });
}

export async function updateComment(commentId: string, text: string) {
  const trimmedText = text.trim();
  if (!commentId || !trimmedText) throw new Error('Write a comment first.');
  return executeAppwriteFunction<CommentRow>(MESSAGE_FUNCTION_ID, {
    action: 'update_comment',
    commentId,
    text: trimmedText,
  });
}

export async function togglePinnedComment(commentId: string) {
  if (!commentId) throw new Error('Choose a comment first.');
  return executeAppwriteFunction<{ pinnedCommentId: string; pinnedCommentIds: string[] }>(MESSAGE_FUNCTION_ID, {
    action: 'toggle_pinned_comment',
    commentId,
  });
}

export async function getCommentEngagement(commentIds: string[]) {
  if (!commentIds.length) return [] as Array<{ commentId: string; reaction: CommentReaction }>;
  const result = await executeAppwriteFunction<{ reactions?: Array<{ commentId: string; reaction: CommentReaction }> }>(
    MESSAGE_FUNCTION_ID,
    { action: 'get_comment_engagement', commentIds },
  );
  return result.reactions ?? [];
}

export async function toggleCommentReaction(commentId: string, reaction: CommentReaction) {
  return executeAppwriteFunction<{
    reaction: CommentReaction | null;
    likeCount: number;
    dislikeCount: number;
    likedByAuthor: boolean;
  }>(MESSAGE_FUNCTION_ID, {
    action: 'toggle_comment_reaction',
    commentId,
    reaction,
  });
}

export async function deleteComment(commentId: string) {
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'delete_comment',
    commentId,
  });
}

export async function markNotificationRead(notificationId: string) {
  await appwriteRequest(
    `/tablesdb/${DATABASE_ID}/tables/notifications/rows/${notificationId}`,
    { method: 'PATCH', body: { data: { read: true } } },
  );
}

export async function markAllNotificationsRead(notificationIds: string[]) {
  const uniqueIds = [...new Set(notificationIds.filter(id => id && !id.startsWith('local-')))];
  try {
    // The server scans every unread row for this user, including pages that
    // have not been loaded on the device yet.
    await executeAppwriteFunction(MESSAGE_FUNCTION_ID, { action: 'mark_notifications_read' });
    return 'all' as const;
  } catch {
    // Keep the app compatible while the latest Function deployment rolls out.
    if (!uniqueIds.length) throw new Error('Could not mark older Activity notifications as read.');
    await Promise.all(uniqueIds.map(markNotificationRead));
    return 'loaded' as const;
  }
}

export async function getPostEngagement(postIds?: string[]) {
  const user = await getCurrentAppwriteUser();
  if (postIds && postIds.length === 0) {
    return {
      userId: user.$id,
      reactions: [] as PostReactionRow[],
      comments: [] as CommentRow[],
      views: [] as PostViewRow[],
    };
  }
  if (!postIds?.length) return { userId: user.$id, reactions: [], comments: [], views: [] };
  const reactions = await listRows<PostReactionRow>('post_reactions', {
    filters: [
      `equal("postId",${JSON.stringify(postIds)})`,
      `equal("userId",${JSON.stringify([user.$id])})`,
    ],
    limit: postIds.length,
  });
  return { userId: user.$id, reactions, comments: [] as CommentRow[], views: [] as PostViewRow[] };
}

export async function listPostLikesPage(postId: string, cursorAfter?: string) {
  const result = await executeAppwriteFunction<{ userIds?: string[]; nextCursor?: string | null }>(
    MESSAGE_FUNCTION_ID,
    { action: 'list_post_likes', postId, ...(cursorAfter ? { cursorAfter } : {}) },
  );
  return { userIds: result.userIds ?? [], nextCursor: result.nextCursor || undefined };
}

export async function togglePostReaction(postId: string, reaction: PostReactionRow['reaction']) {
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'toggle_post_reaction',
    postId,
    reaction,
  });
}

export async function listSavedPostIds() {
  const user = await getCurrentAppwriteUser();
  const rows = await listRows<SavedPostRow>('saved_posts', {
    filters: [`equal("userId",${JSON.stringify([user.$id])})`],
    limit: 100,
    orderDesc: '$createdAt',
  });
  return rows.map(row => row.postId);
}

export async function getSavedPostIdsForPosts(postIds: string[]) {
  if (!postIds.length) return [] as string[];
  const user = await getCurrentAppwriteUser();
  try {
    const rows = await listRows<SavedPostRow>('saved_posts', {
      filters: [
        `equal("userId",${JSON.stringify([user.$id])})`,
        `equal("postId",${JSON.stringify(postIds)})`,
      ],
      limit: postIds.length,
    });
    return rows.map(row => row.postId);
  } catch {
    const savedIds = await listSavedPostIds();
    return savedIds.filter(postId => postIds.includes(postId));
  }
}

export async function toggleSavedPost(postId: string) {
  if (!postId) throw new Error('A post is required.');
  const result = await executeAppwriteFunction<{ saved?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'toggle_saved_post',
    postId,
  });
  return Boolean(result.saved);
}

export async function listSavedPostsPage(cursorAfter?: string) {
  const user = await getCurrentAppwriteUser();
  let cursor = cursorAfter;
  const visitedCursors = new Set<string>();
  // A saved row can outlive a deleted/unplayable post. Advance over stale
  // pages instead of showing a false "No saved posts" state on the first page.
  for (let scannedPages = 0; scannedPages < 5; scannedPages += 1) {
    const savedRows = await listRows<SavedPostRow>('saved_posts', {
      cursorAfter: cursor,
      filters: [`equal("userId",${JSON.stringify([user.$id])})`],
      limit: SAVED_POSTS_PAGE_SIZE,
      orderDesc: '$createdAt',
    });
    if (!savedRows.length) return { rows: [] as PostRow[], nextCursor: undefined };
    const savedIds = [...new Set(savedRows.map(row => row.postId).filter(Boolean))];
    const posts = savedIds.length ? await listRows<PostRow>('posts', {
      filters: [`equal("$id",${JSON.stringify(savedIds)})`],
      limit: savedIds.length,
    }) : [];
    const renderablePosts = await hydratePostPlayback(await filterVisiblePosts(posts.filter(isRenderablePost)));
    const postsById = new Map(renderablePosts.map(post => [post.$id, post]));
    const visibleIds = new Set<string>();
    const visibleRows = savedRows.flatMap(row => {
      const post = postsById.get(row.postId);
      if (!post || visibleIds.has(post.$id)) return [];
      visibleIds.add(post.$id);
      return [post];
    });
    const nextCursor = savedRows.length === SAVED_POSTS_PAGE_SIZE ? savedRows[savedRows.length - 1].$id : undefined;
    if (visibleRows.length || !nextCursor || visitedCursors.has(nextCursor)) {
      return { rows: visibleRows, nextCursor: visitedCursors.has(nextCursor || '') ? undefined : nextCursor };
    }
    visitedCursors.add(nextCursor);
    cursor = nextCursor;
  }
  return { rows: [] as PostRow[], nextCursor: cursor };
}

export async function recordPostView(postId: string) {
  const user = await getCurrentAppwriteUser();
  const recentlySeen = forYouSeenByViewer.get(user.$id) ?? new Set<string>();
  recentlySeen.add(postId);
  if (recentlySeen.size > 600) recentlySeen.delete(recentlySeen.values().next().value!);
  forYouSeenByViewer.set(user.$id, recentlySeen);
  if (forYouSeenByViewer.size > 4) forYouSeenByViewer.delete(forYouSeenByViewer.keys().next().value!);
  if (viewedPostIdsUserId !== user.$id) {
    viewedPostIdsUserId = user.$id;
    viewedPostIds = undefined;
    viewedPostRequests.clear();
  }
  if (!viewedPostIds) viewedPostIds = new Set();
  const seen = viewedPostIds;
  if (seen.has(postId)) return false;
  const pending = viewedPostRequests.get(postId);
  if (pending) return pending;

  const request = executeAppwriteFunction<{ created?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'record_post_view',
    postId,
  }).then(result => {
    seen.add(postId);
    return Boolean(result.created);
  }).catch(error => {
    seen.delete(postId);
    throw error;
  });
  viewedPostRequests.set(postId, request);
  return request.finally(() => viewedPostRequests.delete(postId));
}

export async function recordPostShare(postId: string) {
  if (!postId) throw new Error('A post is required.');
  const result = await executeAppwriteFunction<{ recorded?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'record_post_share',
    postId,
  });
  return Boolean(result.recorded);
}

async function moderatedWrite<T>(payload: Record<string, unknown>): Promise<T> {
  const generation = getAuthGeneration();
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    if (generation !== getAuthGeneration()) throw new Error('Account changed during content review.');
    const result = await executeAppwriteFunction<T & { moderationPending?: boolean }>(MESSAGE_FUNCTION_ID, payload);
    if (!result.moderationPending) return result;
    await new Promise<void>(resolve => setTimeout(resolve, 5000));
  }
  throw new Error('Content review is taking longer than expected. Your post has not been published. Please retry later.');
}

export async function createPost(
  data: Pick<PostRow, 'caption' | 'interactionSettings' | 'latitude' | 'locationName' | 'longitude' | 'mediaUrl' | 'mediaUrls' | 'mediaType' | 'mediaTypes' | 'playbackRate' | 'thumbnailUrl' | 'videoMuted' | 'videoOverlayText' | 'visibility'>,
  options: { mediaFingerprints?: string[]; requestId: string; taggedUserIds?: string[] },
) {
  return moderatedWrite<PostRow & { tagWarning?: string }>({
    action: 'create_post',
    ...data,
    mediaFingerprints: options.mediaFingerprints,
    requestId: options.requestId,
    taggedUserIds: options.taggedUserIds,
  });
}

/** Deletes an owned image only when no post or message references it. */
export async function discardUnusedStorageUpload(mediaUrl: string) {
  if (!mediaUrl) return false;
  const result = await executeAppwriteFunction<{ deleted?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'discard_storage_upload',
    mediaUrl,
  });
  return Boolean(result.deleted);
}

/** Applies a privacy change to all existing posts owned by the signed-in user. */
export async function syncOwnedPostPrivacy(privateAccount: boolean) {
  const generation = getAuthGeneration();
  const user = await getCurrentAppwriteUser();
  const ensureAccount = () => { if (generation !== getAuthGeneration()) throw new Error('Account changed during privacy update.'); };
  ensureAccount();
  const permissions = await postPermissionsForOwner(user.$id, privateAccount);
  ensureAccount();
  let cursor: string | undefined;
  do {
    const rawRows = await listRows<PostRow>('posts', { filters: [`equal("authorId",${JSON.stringify([user.$id])})`], cursorAfter: cursor, limit: PROFILE_POSTS_PAGE_SIZE, orderDesc: '$createdAt' });
    const page = { rows: rawRows, nextCursor: rawRows.length === PROFILE_POSTS_PAGE_SIZE ? rawRows[rawRows.length - 1].$id : undefined };
    ensureAccount();
    const updates = await Promise.allSettled(page.rows.map(post => appwriteRequest(
      `/tablesdb/${DATABASE_ID}/tables/posts/rows/${post.$id}`,
      {
        method: 'PATCH',
        body: {
          data: { visibility: privateAccount ? 'followers' : 'public' },
          permissions,
        },
      },
    )));
    // Do not start the caller's rollback while another row update from this
    // page is still in flight; it could otherwise overwrite the rollback.
    const failure = updates.find(result => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    ensureAccount();
    cursor = page.nextCursor;
  } while (cursor);
  // Post rows alone do not protect direct Storage file URLs. The server
  // reconciles file permissions, including other legitimate references.
  const result = await executeAppwriteFunction<{ updated?: number }>(MESSAGE_FUNCTION_ID, { action: 'sync_owned_post_media_privacy' });
  ensureAccount();
  if (typeof result.updated !== 'number' || !Number.isFinite(result.updated) || result.updated < 0) {
    throw new Error('Media privacy could not be verified.');
  }
}

export async function deletePost(postId: string) {
  if (!postId) return;
  const result = await executeAppwriteFunction<{ deleted?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'delete_post',
    postId,
  });
  if (!result.deleted) throw new Error('The post could not be deleted. Please try again.');
  invalidatePostPlayback(postId);
}

export type PostEditDetails = { locationName?: string; taggedUserIds?: string[] };

export async function updatePostCaption(postId: string, caption: string, details?: PostEditDetails) {
  if (!postId) throw new Error('This post is unavailable.');
  const result = await moderatedWrite<{ caption?: string; updated?: boolean }>({
    action: 'update_post_caption',
    caption,
    postId,
    ...details,
  });
  if (!result.updated) throw new Error('The post could not be updated. Please try again.');
  return result.caption ?? caption;
}

export async function removeOwnPostTag(postId: string) {
  if (!postId) throw new Error('This post is unavailable.');
  const result = await executeAppwriteFunction<{ removed?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'remove_own_post_tag', postId,
  });
  if (!result.removed) throw new Error('Could not remove your tag. Please try again.');
}

export async function updatePostInteractionSettings(postId: string, settings: PostInteractionSettings) {
  if (!postId) throw new Error('This post is unavailable.');
  const user = await getCurrentAppwriteUser();
  const post = await getPostById(postId);
  if (post.authorId !== user.$id) throw new Error('Only the post author can manage this post.');
  const saved = await appwriteRequest<PostRow>(
    `/tablesdb/${DATABASE_ID}/tables/posts/rows/${encodeURIComponent(postId)}`,
    { method: 'PATCH', body: { data: { interactionSettings: JSON.stringify(settings) } } },
  );
  return getPostInteractionSettings(saved);
}

function preferConversationRoom(candidate: ConversationRow, current: ConversationRow) {
  const candidateCanonical = candidate.$id.startsWith('dm_');
  const currentCanonical = current.$id.startsWith('dm_');
  if (candidateCanonical !== currentCanonical) return candidateCanonical;
  return (candidate.$createdAt || '').localeCompare(current.$createdAt || '') < 0 ||
    (candidate.$createdAt === current.$createdAt && candidate.$id < current.$id);
}

export async function getOrCreateConversation(otherUserId: string) {
  const user = await getCurrentAppwriteUser();
  const [outgoing, incoming] = await Promise.all([
    listRows<ConversationRow>('conversations', {
      filters: [
        `equal("participantA",${JSON.stringify([user.$id])})`,
        `equal("participantB",${JSON.stringify([otherUserId])})`,
      ],
      limit: 10,
    }),
    listRows<ConversationRow>('conversations', {
      filters: [
        `equal("participantA",${JSON.stringify([otherUserId])})`,
        `equal("participantB",${JSON.stringify([user.$id])})`,
      ],
      limit: 10,
    }),
  ]);
  // Older clients could create one room in each participant order. Always
  // resolve the same room for both accounts, regardless of who opens chat.
  return [...outgoing, ...incoming].reduce<ConversationRow | undefined>((selected, row) =>
    !selected || preferConversationRoom(row, selected) ? row : selected, undefined);
}

export async function getConversationById(conversationId: string) {
  if (!conversationId) return undefined;
  return appwriteRequest<ConversationRow>(
    `/tablesdb/${DATABASE_ID}/tables/conversations/rows/${encodeURIComponent(conversationId)}`,
  );
}

/** A retained screen must never reuse a room from a different account/pair. */
export async function resolveConversationForPair(conversationId: string | null, userId: string, otherUserId: string) {
  const matchesPair = (room?: ConversationRow) =>
    (room?.participantA === userId && room.participantB === otherUserId) ||
    (room?.participantB === userId && room.participantA === otherUserId);
  const discoverPair = async () => {
    const discovered = await getOrCreateConversation(otherUserId);
    if (discovered && !matchesPair(discovered)) {
      throw new Error('The signed-in account changed while this conversation was loading. Please reopen it.');
    }
    return discovered;
  };
  if (!conversationId) return discoverPair();
  let room: ConversationRow | undefined;
  try {
    room = await getConversationById(conversationId);
  } catch (error) {
    // Only a deleted room needs pair discovery. Retrying after an outage or
    // expired session makes chat opening slower and hides the real failure.
    if (!(error instanceof AppwriteRequestError && error.status === 404)) throw error;
  }
  if (matchesPair(room)) return room;
  return discoverPair();
}

export type ConversationFolder = 'chats' | 'requests' | 'archived';
export type ConversationStateOperation = 'archive' | 'restore' | 'mute' | 'unmute' | 'delete';

async function listConversationRoomIdsForPair(userId: string, otherUserId: string): Promise<string[]> {
  const listDirection = async (participantA: string, participantB: string) => {
    const ids: string[] = [];
    let cursorAfter: string | undefined;
    do {
      const rows = await listRows<ConversationRow>('conversations', {
        filters: [
          `equal("participantA",${JSON.stringify([participantA])})`,
          `equal("participantB",${JSON.stringify([participantB])})`,
        ],
        cursorAfter,
        limit: 100,
      });
      ids.push(...rows.map(row => row.$id));
      cursorAfter = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
    } while (cursorAfter);
    return ids;
  };
  const [outgoing, incoming] = await Promise.all([
    listDirection(userId, otherUserId),
    listDirection(otherUserId, userId),
  ]);
  return [...new Set([...outgoing, ...incoming])];
}

export async function updateConversationState(conversationIds: string[], operation: ConversationStateOperation) {
  const user = await getCurrentAppwriteUser();
  const selected = await Promise.all([...new Set(conversationIds)].map(getConversationById));
  const otherUserIds = [...new Set(selected.map(row => {
    if (!row || (row.participantA !== user.$id && row.participantB !== user.$id)) {
      throw new Error('This conversation is unavailable to your account.');
    }
    return row.participantA === user.$id ? row.participantB : row.participantA;
  }))];
  // Legacy clients sometimes created two rooms for the same pair in reverse
  // participant order. Changing only the visible room reveals the other one.
  const pairIds = await Promise.all(otherUserIds.map(id => listConversationRoomIdsForPair(user.$id, id)));
  const allIds = [...new Set([...conversationIds, ...pairIds.flat()])];
  for (let index = 0; index < allIds.length; index += 20) {
    const batch = allIds.slice(index, index + 20);
    const result = await executeAppwriteFunction<{ updatedIds?: string[] }>(MESSAGE_FUNCTION_ID, {
      action: 'update_conversation_state',
      conversationIds: batch,
      operation,
    });
    if (!Array.isArray(result.updatedIds) || result.updatedIds.length !== batch.length) {
      throw new Error('Could not update every selected chat. Refresh and try again.');
    }
  }
  DeviceEventEmitter.emit('roundup:direct-message-updated');
  return allIds;
}

export async function sendDirectMessage(recipientId: string, text = '', mediaUrl = '', requestId = createAppwriteId('msgreq'), mediaItems?: { url: string; isVideo: boolean }[]) {
  const trimmedText = text.trim();
  if (!trimmedText && !mediaUrl) return;
  const result = await executeAppwriteFunction<{ conversationId?: string; created?: boolean; mediaUrl?: string; shareRecorded?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'send_direct_message',
    recipientId,
    text: trimmedText,
    mediaUrl,
    ...(mediaItems?.length ? { mediaUrls: mediaItems.map(item => item.url), mediaTypes: mediaItems.map(item => item.isVideo ? 'video' : 'image') } : {}),
    requestId,
  });
  if (!result.conversationId) {
    throw new Error('Message service is not deployed yet. Activate the latest Send Roundup Push deployment.');
  }
  DeviceEventEmitter.emit('roundup:direct-message-updated', { conversationId: result.conversationId });
  return result as { conversationId: string; created?: boolean; mediaUrl?: string; shareRecorded?: boolean };
}

export async function listMessageReactions(messageIds: string[]) {
  if (!messageIds.length) return [];
  return listRows<MessageReactionRow>('message_reactions', {
    filters: [`equal("messageId",${JSON.stringify([...new Set(messageIds)].slice(0, 100))})`],
    limit: 100,
  });
}

export async function toggleMessageReaction(messageId: string, emoji: string) {
  return executeAppwriteFunction<{ messageId: string; emoji: string | null }>(MESSAGE_FUNCTION_ID, {
    action: 'toggle_message_reaction',
    messageId,
    emoji,
  });
}

export async function unsendDirectMessage(messageId: string) {
  if (!messageId || messageId.startsWith('local-')) return;
  const result = await executeAppwriteFunction<{ conversationId?: string; deleted?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'unsend_direct_message',
    messageId,
  });
  if (!result.deleted) throw new Error('The message could not be removed.');
  DeviceEventEmitter.emit('roundup:direct-message-updated', { conversationId: result.conversationId });
}

export async function markRoomMessagesRead(roomId: string, messageIds: string[] = []) {
  DeviceEventEmitter.emit('roundup:room-read-pending', { roomId, allMessages: messageIds.length === 0 });
  try {
    await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
      action: 'mark_room_messages_read',
      messageIds: [...new Set(messageIds.filter(Boolean))].slice(0, 100),
      roomId,
    });
  } finally {
    DeviceEventEmitter.emit('roundup:room-read-settled', { roomId, allMessages: messageIds.length === 0 });
  }
}

export async function setTypingStatus(roomId: string) {
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'update_typing_status',
    roomId,
  });
}
