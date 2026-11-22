import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');

function response(value, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(value) };
}

function fixture({ failReaction = false, missingPost = false } = {}) {
  const deleted = [];
  const rows = new Map([
    ['comments', [{ $id: 'comment_1', postId: 'post_1' }]],
    ['comment_reactions', [{ $id: 'reaction_1', commentId: 'comment_1' }]],
    ['notifications', [{ $id: 'notification_1', resourceId: 'post_1' }]],
  ]);
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.includes('/rate_limits/rows/')) return response({}, 404);
    if (path.endsWith('/posts/rows/post_1')) {
      if (init.method === 'DELETE') deleted.push('post_1');
      if (missingPost) return response({ message: 'Not found' }, 404);
      return response({ $id: 'post_1', authorId: 'owner', mediaUrl: '', mediaType: 'text' });
    }
    const table = path.match(/\/tables\/([^/]+)\/rows(?:\/([^/]+))?/);
    if (!table) throw new Error(`Unexpected request ${path}`);
    const [, tableId, id] = table;
    if (init.method === 'DELETE') {
      if (failReaction && id === 'reaction_1') return response({ message: 'Delete failed' }, 500);
      deleted.push(id);
      rows.set(tableId, (rows.get(tableId) || []).filter(row => row.$id !== id));
      return response({});
    }
    if (id) return response({}, 404); // Optional profile lookup.
    const queries = url.searchParams.getAll('queries[]').map(query => JSON.parse(query));
    const equal = queries.find(query => query.method === 'equal');
    const matches = (rows.get(tableId) || []).filter(row => !equal || equal.values.includes(row[equal.attribute]));
    return response({ rows: matches });
  };
  return { deleted, fetch };
}

async function deletePost(fetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'delete_post', postId: 'post_1' },
        headers: { 'x-appwrite-user-id': 'owner', 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {},
      error() {},
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('post deletion removes comment reactions and dead-content notifications', async () => {
  const { deleted, fetch } = fixture();
  const result = await deletePost(fetch);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { deleted: true });
  assert.ok(deleted.indexOf('reaction_1') < deleted.indexOf('comment_1'));
  assert.ok(deleted.indexOf('notification_1') < deleted.indexOf('post_1'));
});

test('failed comment reaction cleanup leaves post and comment retryable', async () => {
  const { deleted, fetch } = fixture({ failReaction: true });
  const result = await deletePost(fetch);
  assert.equal(result.status, 500);
  assert.ok(!deleted.includes('comment_1'));
  assert.ok(!deleted.includes('post_1'));
});

test('retry after a completed post deletion succeeds without touching unrelated rows', async () => {
  const { deleted, fetch } = fixture({ missingPost: true });
  const result = await deletePost(fetch);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { deleted: true });
  assert.deepEqual(deleted, []);
});
