import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
const { notifyFollowersOfPost, pushAllowedFor } = await import('./index.js');
const response = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('post events notify distinct followers, excluding self and both block directions; retries deduplicate', async () => {
  const original = globalThis.fetch;
  const rows = new Map();
  const post = { $id: 'post', authorId: 'author', mediaType: 'image', mediaUrls: ['photo'], caption: 'A moment' };
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/posts/rows/post')) return response(post);
    if (path.endsWith('/follows/rows')) return response({ rows: ['friend', 'friend', 'author', 'blocked', 'blocker'].map(followerId => ({ followerId })) });
    if (path.endsWith('/blocks/rows')) {
      const queries = new URL(url).searchParams.getAll('queries[]').join('');
      return response({ rows: queries.includes('blockedUserId') ? [{ blockerId: 'blocker' }] : [{ blockedUserId: 'blocked' }] });
    }
    if (path.endsWith('/notifications/rows') && init.method === 'POST') {
      const row = JSON.parse(init.body);
      if (rows.has(row.rowId)) return response({}, 409);
      rows.set(row.rowId, row);
      return response(row, 201);
    }
    throw new Error(`Unexpected request: ${path}`);
  };
  try {
    const args = { post, req: { headers: { 'x-appwrite-key': 'test' } }, res: { json: body => body } };
    assert.equal((await notifyFollowersOfPost(args)).notified, 1);
    await notifyFollowersOfPost(args);
    assert.equal(rows.size, 1);
    assert.deepEqual([...rows.values()][0].data, {
      recipientId: 'friend', actorId: 'author', type: 'new_post', text: 'just posted — “A moment”',
      resourceId: 'post', read: false, targetType: 'post',
    });
    post.mediaType = 'video';
    post.$id = 'next-post';
    // A separate post is a separate notification, never grouped with the prior post.
    globalThis.fetch = async (url, init = {}) => {
      if (init.method === 'POST') { const row = JSON.parse(init.body); rows.set(row.rowId, row); return response(row, 201); }
      const path = new URL(url).pathname;
      if (path.includes('/posts/rows/')) return response(post);
      return response({ rows: path.includes('/follows/') ? [{ followerId: 'friend' }] : [] });
    };
    await notifyFollowersOfPost(args);
    assert.equal(rows.size, 2);
    assert.equal([...rows.values()][1].data.targetType, 'vid');
  } finally { globalThis.fetch = original; }
});

test('deleted posts do not create activity and category preference is independent', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => response({}, 404);
  try {
    assert.deepEqual(await notifyFollowersOfPost({ post: { $id: 'gone', authorId: 'author' }, req: { headers: { 'x-appwrite-key': 'test' } }, res: { json: body => body } }), { skipped: true });
    assert.equal(pushAllowedFor({ postNotifications: false }, 'new_post'), false);
    assert.equal(pushAllowedFor({ postNotifications: true }, 'new_post'), true);
    assert.equal(pushAllowedFor({ postNotifications: false }, 'comment'), true);
  } finally { globalThis.fetch = original; }
});
