import { createViewerScopedSnapshotCache } from '../src/utils/viewerScopedSnapshotCache';

test('keeps viewer-specific reactions separate for the same profile', () => {
  const cache = createViewerScopedSnapshotCache<{ reactions?: Record<string, string>; name?: string }>(3);
  cache.merge('viewer-a', 'profile', { name: 'Alice' });
  cache.merge('viewer-a', 'profile', { reactions: { post: 'like' } });
  cache.merge('viewer-b', 'profile', { reactions: { post: 'dislike' } });

  expect(cache.get('viewer-a', 'profile')).toEqual({ name: 'Alice', reactions: { post: 'like' } });
  expect(cache.get('viewer-b', 'profile')).toEqual({ reactions: { post: 'dislike' } });
  expect(cache.get('', 'profile')).toBeUndefined();
});

test('evicts the oldest profile snapshot after the limit', () => {
  const cache = createViewerScopedSnapshotCache<{ name: string }>(2);
  cache.merge('viewer', 'first', { name: 'First' });
  cache.merge('viewer', 'second', { name: 'Second' });
  cache.merge('viewer', 'first', { name: 'Updated' });
  cache.merge('viewer', 'third', { name: 'Third' });

  expect(cache.get('viewer', 'first')).toEqual({ name: 'Updated' });
  expect(cache.get('viewer', 'second')).toBeUndefined();
  expect(cache.get('viewer', 'third')).toEqual({ name: 'Third' });
});
