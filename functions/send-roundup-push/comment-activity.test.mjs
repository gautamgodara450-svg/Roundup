import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
const { default: handle } = await import('./index.js');
const response = (value, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(value) });

function fixture({ authorId = 'comment_owner', blocked = false } = {}) {
  const notifications = new Map();
  const comment = { $id: 'comment_123', postId: 'post_12345', authorId, text: 'Thanks for sharing', likeCount: 0 };
  const post = { $id: 'post_12345', authorId: 'post_owner', mediaType: 'image', visibility: 'public', pinnedCommentIds: [] };
  let reaction;
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    const body = init.body ? JSON.parse(init.body) : {};
    if (path.includes('/rate_limits/rows/')) return response({}, 404);
    if (path.endsWith('/rate_limits/rows')) return response({});
    if (path.endsWith('/blocks/rows')) return response({ rows: blocked ? [{ $id: 'block_1' }] : [] });
    if (path.endsWith('/posts/rows/post_12345')) {
      if (init.method === 'PATCH') Object.assign(post, body.data);
      return response(post);
    }
    if (path.endsWith('/comments/rows/comment_123')) {
      if (init.method === 'PATCH') Object.assign(comment, body.data);
      return response(comment);
    }
    if (path.includes('/comments/rows/comment_123/')) return response(comment);
    if (path.endsWith('/comment_reactions/rows')) { reaction = body.data; return response(reaction); }
    if (path.includes('/comment_reactions/rows/')) {
      if (init.method === 'DELETE') { reaction = undefined; return response({}); }
      if (init.method === 'PATCH') { reaction = { ...reaction, ...body.data }; return response(reaction); }
      return reaction ? response(reaction) : response({}, 404);
    }
    if (path.endsWith('/notifications/rows')) {
      if (notifications.has(body.rowId)) return response({}, 409);
      notifications.set(body.rowId, body.data);
      return response({});
    }
    throw new Error(`Unexpected request ${path}`);
  };
  const run = async (action, userId = 'actor', reactionType = 'like') => {
    const original = globalThis.fetch;
    globalThis.fetch = fetch;
    try {
      return await handle({ req: { bodyJson: { action, commentId: comment.$id, reaction: reactionType },
        headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-test-key' } },
      res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {} });
    } finally { globalThis.fetch = original; }
  };
  return { run, notifications };
}

test('comment likes notify the comment owner once and carry the exact comment target', async () => {
  const { run, notifications } = fixture();
  assert.equal((await run('toggle_comment_reaction')).status, 200);
  const event = [...notifications.values()][0];
  assert.equal(event.type, 'like');
  assert.equal(event.recipientId, 'comment_owner');
  assert.equal(event.commentId, 'comment_123');
  assert.equal(event.resourceId, 'post_12345');
  assert.match(event.text, /^liked your comment — /);
  await run('toggle_comment_reaction');
  await run('toggle_comment_reaction');
  assert.equal(notifications.size, 1);
});

test('pin alerts are separate from comment likes and unpin/repin does not spam', async () => {
  const { run, notifications } = fixture();
  await run('toggle_comment_reaction', 'post_owner');
  assert.equal((await run('toggle_pinned_comment', 'post_owner')).status, 200);
  await run('toggle_pinned_comment', 'post_owner');
  await run('toggle_pinned_comment', 'post_owner');
  assert.equal(notifications.size, 2);
  assert.ok([...notifications.values()].some(event => event.type === 'comment' && event.text.startsWith('pinned your comment')));
});

test('self actions, dislikes and blocked users do not generate comment alerts', async () => {
  const own = fixture({ authorId: 'post_owner' });
  await own.run('toggle_comment_reaction', 'post_owner');
  await own.run('toggle_pinned_comment', 'post_owner');
  assert.equal(own.notifications.size, 0);
  const dislike = fixture();
  await dislike.run('toggle_comment_reaction', 'actor', 'dislike');
  assert.equal(dislike.notifications.size, 0);
  const blocked = fixture({ blocked: true });
  await blocked.run('toggle_pinned_comment', 'post_owner');
  assert.equal(blocked.notifications.size, 0);
});
