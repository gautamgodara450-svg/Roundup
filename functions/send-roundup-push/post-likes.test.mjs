import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');
const response = (value, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(value),
});

async function run(userId, postId, fetch) {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'list_post_likes', postId },
        headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
}

test('post likes require sign-in and a visible post', async () => {
  const noFetch = () => { throw new Error('Should not fetch'); };
  assert.equal((await run('', 'post_12345', noFetch)).status, 401);
  assert.equal((await run('viewer', 'bad', noFetch)).status, 400);

  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/posts/rows/post_12345')) return response({ authorId: 'author', visibility: 'followers' });
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (path.endsWith('/follows/rows')) return response({ rows: [] });
    throw new Error(`Unexpected request ${path}`);
  };
  assert.equal((await run('viewer', 'post_12345', fetch)).status, 404);
});

test('post likes return a bounded projection, never reaction rows', async () => {
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/posts/rows/post_12345')) return response({ authorId: 'author', visibility: 'public' });
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (path.endsWith('/post_reactions/rows')) {
      const queries = url.searchParams.getAll('queries[]').map(query => JSON.parse(query));
      assert.ok(queries.some(query => query.attribute === 'reaction' && query.values.includes('like')));
      assert.ok(queries.some(query => query.method === 'limit' && query.values[0] === 20));
      return response({ rows: [{ $id: 'reaction_1', userId: 'fan_1', reaction: 'like', postId: 'post_12345' }] });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  assert.deepEqual((await run('viewer', 'post_12345', fetch)).body, { userIds: ['fan_1'], nextCursor: null });
});
