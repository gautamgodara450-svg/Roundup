import { rankDiscoveryPosts } from '../src/utils/discoveryRanking';
import type { PostRow } from '../src/services/appwriteContent';

const post = (id: string, authorId: string, extra: Partial<PostRow> = {}): PostRow => ({
  $id: id, authorId, mediaUrl: '', mediaType: 'text', visibility: 'public',
  $createdAt: '2026-11-10T00:00:00.000Z', ...extra,
});
const signals = { followingIds: new Set<string>(), hiddenPostIds: new Set<string>(), blockedUserIds: new Set<string>(), now: Date.parse('2026-11-10T00:00:00.000Z') };

test('filters hidden, blocked and non-public posts', () => {
  const result = rankDiscoveryPosts([post('hidden', 'a'), post('blocked', 'b'), post('private', 'c', { visibility: 'followers' }), post('ok', 'd')], {
    ...signals, hiddenPostIds: new Set(['hidden']), blockedUserIds: new Set(['b']),
  });
  expect(result.map(item => item.$id)).toEqual(['ok']);
});

test('uses followed authors and engagement while avoiding consecutive creators', () => {
  const items = [post('other', 'b'), post('followed', 'a'), post('followed2', 'a', { likeCount: 1 })];
  expect(rankDiscoveryPosts(items, { ...signals, followingIds: new Set(['a']) }).map(item => item.$id))
    .toEqual(['followed2', 'other', 'followed']);
});

test('fresh posts outrank equally engaged stale posts', () => {
  const result = rankDiscoveryPosts([post('old', 'a', { $createdAt: '2026-01-01T00:00:00.000Z' }), post('new', 'b')], signals);
  expect(result[0].$id).toBe('new');
});
