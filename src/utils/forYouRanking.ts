import type { PostRow } from '../services/appwriteContent';

type Signals = { seenIds: ReadonlySet<string>; seed: number; now?: number };

/* eslint-disable no-bitwise -- Intentional fixed-width uint32 hash; arithmetic replacements change ranking and add per-post work. */
function variation(id: string, seed: number) {
  let hash = seed | 0;
  for (let i = 0; i < id.length; i += 1) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  return (hash >>> 0) / 0xffffffff;
}
/* eslint-enable no-bitwise */

/** Rank a bounded candidate window; pagination still reaches older content. */
export function rankForYouPosts(posts: PostRow[], { seenIds, seed, now = Date.now() }: Signals): PostRow[] {
  const count = (value?: number) => Number.isFinite(value) ? Math.max(0, value ?? 0) : 0;
  const candidates = posts.map(post => {
    const timestamp = Date.parse(post.$createdAt || '');
    const ageHours = Number.isFinite(timestamp) ? Math.max(0, (now - timestamp) / 3_600_000) : 168;
    const engagement = Math.log1p(count(post.likeCount) + count(post.commentCount) * 2 +
      count(post.shareCount) * 2 + count(post.saveCount) * 3 + count(post.viewCount) * 0.05);
    return { post, score: (seenIds.has(post.$id) ? 0 : 12) + 6 / (1 + ageHours / 24) +
      engagement / (1 + ageHours / 168) + variation(post.$id, seed) * 5 };
  }).sort((a, b) => b.score - a.score || a.post.$id.localeCompare(b.post.$id));
  const result: PostRow[] = [];
  while (candidates.length) {
    const previous = result[result.length - 1];
    const alternative = previous && candidates[0].post.authorId === previous.authorId
      ? candidates.findIndex(item => item.post.authorId !== previous.authorId) : 0;
    result.push(candidates.splice(alternative > 0 ? alternative : 0, 1)[0].post);
  }
  return result;
}
