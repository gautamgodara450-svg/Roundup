import type { PostRow } from '../services/appwriteContent';

type DiscoverySignals = {
  followingIds: ReadonlySet<string>;
  hiddenPostIds: ReadonlySet<string>;
  blockedUserIds: ReadonlySet<string>;
  now?: number;
};

// This is a bounded, on-device ranking of fetched candidates, not a global
// trending index. Scores are intentionally modest until real metrics exist.
export function rankDiscoveryPosts(posts: PostRow[], signals: DiscoverySignals): PostRow[] {
  const now = signals.now ?? Date.now();
  const count = (value?: number) => Number.isFinite(value) ? Math.max(0, value ?? 0) : 0;
  const scored = posts.filter(post => post.visibility === 'public' &&
    !signals.blockedUserIds.has(post.authorId) && !signals.hiddenPostIds.has(post.$id))
    .map(post => {
      const created = Date.parse(post.$createdAt || '');
      const ageHours = Number.isFinite(created) ? Math.max(0, (now - created) / 3_600_000) : 168;
      const engagement = Math.log1p(count(post.viewCount)) +
        3 * Math.log1p(count(post.likeCount)) + 4 * Math.log1p(count(post.commentCount)) +
        4 * Math.log1p(count(post.shareCount)) + 4 * Math.log1p(count(post.saveCount));
      const freshness = 8 / (1 + ageHours / 24);
      const affinity = signals.followingIds.has(post.authorId) ? 2 : 0;
      return { post, score: engagement / (1 + ageHours / 168) + freshness + affinity };
    }).sort((a, b) => b.score - a.score ||
      (b.post.$createdAt || '').localeCompare(a.post.$createdAt || '') || a.post.$id.localeCompare(b.post.$id));

  // Avoid runs from a single creator when another candidate is available.
  const ranked: PostRow[] = [];
  while (scored.length) {
    const previous = ranked[ranked.length - 1];
    const alternative = previous && scored[0].post.authorId === previous.authorId
      ? scored.findIndex(item => item.post.authorId !== previous.authorId) : 0;
    const index = alternative > 0 ? alternative : 0;
    ranked.push(scored.splice(index, 1)[0].post);
  }
  return ranked;
}
