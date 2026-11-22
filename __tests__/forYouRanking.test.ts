import { rankForYouPosts } from '../src/utils/forYouRanking';
import type { PostRow } from '../src/services/appwriteContent';

const now = Date.parse('2026-11-14T12:00:00Z');
const post = (id: string, author = id, ageHours = 1): PostRow => ({
  $id: id, authorId: author, mediaType: 'image', mediaUrl: id, visibility: 'public',
  $createdAt: new Date(now - ageHours * 3_600_000).toISOString(),
});

test('refresh prioritizes unseen content while retaining old posts in the candidate window', () => {
  const rows = [post('already-seen'), post('unseen'), post('older', 'older-author', 168)];
  const ranked = rankForYouPosts(rows, { seenIds: new Set(['already-seen']), seed: 1, now });
  expect(ranked.map(row => row.$id).sort()).toEqual(rows.map(row => row.$id).sort());
  expect(ranked.findIndex(row => row.$id === 'unseen')).toBeLessThan(ranked.findIndex(row => row.$id === 'already-seen'));
});

test('refresh seed changes recommendations without losing or duplicating candidates', () => {
  const rows = Array.from({ length: 15 }, (_, index) => post(`candidate-${index}`));
  const first = rankForYouPosts(rows, { seenIds: new Set(), seed: 1, now }).map(row => row.$id);
  const next = rankForYouPosts(rows, { seenIds: new Set(), seed: 2, now }).map(row => row.$id);
  expect(next).not.toEqual(first);
  expect([...next].sort()).toEqual([...first].sort());
});
