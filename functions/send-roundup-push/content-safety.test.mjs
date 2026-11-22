import test from 'node:test';
import assert from 'node:assert/strict';
import { createContentSafety, mayShowContent, moderationFingerprint } from './content-safety.mjs';
const post = { $id: 'post1', authorId: 'author', caption: '', mediaType: 'image', mediaUrl: 'https://example.invalid/pic.jpg' };
const review = rating => ({ rating, fingerprint: moderationFingerprint(post) });
test('mature is default OFF; only explicit true enables mature, never blocked/uncertain content', () => {
  assert.equal(mayShowContent(post, review('mature'), false, true), false);
  assert.equal(mayShowContent(post, review('mature'), undefined, true), false);
  assert.equal(mayShowContent(post, review('mature'), true, true), true);
  for (const rating of ['blocked', 'pending', 'review', 'fake']) assert.equal(mayShowContent(post, review(rating), true, true), false);
});
test('unscanned or replaced media fails closed when enforced', () => {
  assert.equal(mayShowContent(post, undefined, true, true), false);
  assert.equal(mayShowContent({ ...post, caption: 'changed' }, review('general'), true, true), false);
  assert.equal(mayShowContent(post, review('general'), false, true), true);
});
test('signed token expiry does not invalidate media identity, content changes do', () => {
  assert.equal(moderationFingerprint({ ...post, mediaUrl: 'https://example.invalid/a?token=one' }), moderationFingerprint({ ...post, mediaUrl: 'https://example.invalid/a?token=two' }));
  assert.notEqual(moderationFingerprint(post), moderationFingerprint({ ...post, mediaUrl: 'https://example.invalid/b' }));
});
test('live preference and trusted review decide filtering without trusting client labels', async () => {
  const safety = createContentSafety({ request: async () => ({ rows: [{ $id: post.$id, ...review('mature') }] }), rowsPath: () => '', tableId: 'post_moderation' });
  const req = { headers: {} };
  assert.deepEqual(await safety.filterPosts([post], req, {}), []);
  assert.deepEqual(await safety.filterPosts([post], req, { roundupSafety: { showMatureContent: true } }), [post]);
});
test('metadata read errors fail closed instead of treating content as general', async () => {
  const safety = createContentSafety({ request: async () => { throw new Error('offline'); }, rowsPath: () => '', tableId: 'post_moderation' });
  await assert.rejects(() => safety.filterPosts([post], { headers: {} }, {}), /offline/);
});
test('filter endpoint rejects malformed lists before reading any admin rows', async () => {
  const safety = createContentSafety({});
  const response = await safety.filterAction({ req: { headers: { 'x-appwrite-user-id': 'user', 'x-appwrite-user-jwt': 'jwt' }, bodyJson: { postIds: 5 } }, res: { json: (data, status) => ({ data, status }) } });
  assert.equal(response.status, 400);
});
