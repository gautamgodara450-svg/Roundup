import { appConfig } from '../config/environment';
import { appwriteRequest } from './appwrite';
import { getPostMediaThumbnailUrls, getPostMediaUrls, hydratePostPlayback, postContainsVideo, type PostRow } from './appwriteContent';
import { splitPostCaption } from '../utils/postText';

export type NotificationPostPreview = {
  postId: string;
  kind: 'image' | 'video' | 'brief';
  thumbnailUrl?: string;
  excerpt: string;
};

/** One permission-checked row query for the visible notification window. */
export async function loadNotificationPostPreviews(postIds: string[]): Promise<NotificationPostPreview[]> {
  const ids = [...new Set(postIds)].filter(id => /^[A-Za-z0-9_.-]{1,36}$/.test(id)).slice(0, 20);
  if (!ids.length) return [];
  const query = new URLSearchParams();
  query.append('queries[]', `equal("$id",${JSON.stringify(ids)})`);
  query.append('queries[]', `limit(${ids.length})`);
  const result = await appwriteRequest<{ rows: PostRow[] }>(
    `/tablesdb/${appConfig.appwriteDatabaseId}/tables/posts/rows?${query.toString()}`,
  );
  const posts = await hydratePostPlayback(result.rows);
  return posts.map(post => {
    const { title, body } = splitPostCaption(post.caption || '');
    const media = getPostMediaUrls(post);
    const thumbnail = getPostMediaThumbnailUrls(post)[0];
    return {
      postId: post.$id,
      kind: !media.length ? 'brief' : postContainsVideo(post) ? 'video' : 'image',
      thumbnailUrl: thumbnail && !/\.(?:m3u8|mp4|mov|webm)(?:\?|$)/i.test(thumbnail) ? thumbnail : undefined,
      excerpt: (title || body).replace(/\s+/g, ' ').trim().slice(0, 110),
    };
  });
}
