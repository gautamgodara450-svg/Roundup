import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');
const response = (value, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(value) });

async function run(action, userId, body, mockFetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await handle({
      req: { bodyJson: { action, postId: 'post_1', ...body }, headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' } },
      res: { json: (value, status = 200) => ({ body: value, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('post owner can update caption and location while removing an existing tag', async () => {
  const requests = [];
  const result = await run('update_post_caption', 'owner', {
    caption: 'New caption', locationName: 'New place', taggedUserIds: [],
  }, async (input, init = {}) => {
    const path = new URL(input).pathname;
    requests.push({ path, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.includes('/rate_limits/rows/')) return response({}, 404);
    if (path.endsWith('/posts/rows/post_1')) return response({ $id: 'post_1', authorId: 'owner', caption: 'New caption', mediaType: 'image', $permissions: ['read("users")'] });
    if (path.endsWith('/6aaf73a5002a552202b2/rows') && (!init.method || init.method === 'GET')) return response({ rows: [{ $id: 'tag_1', postId: 'post_1', userId: 'other' }] });
    if (path.endsWith('/6aaf73a5002a552202b2/rows/tag_1') && init.method === 'DELETE') return response({});
    throw new Error(`Unexpected request: ${init.method || 'GET'} ${path}`);
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.ok(requests.some(item => item.method === 'PATCH' && item.body.data.locationName === 'New place'));
  assert.ok(requests.some(item => item.method === 'DELETE' && item.path.endsWith('/tag_1')));
});

test('a non-owner cannot edit a post', async () => {
  const result = await run('update_post_caption', 'stranger', { caption: 'Hijack', locationName: 'Elsewhere' }, async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.includes('/rate_limits/rows/')) return response({}, 404);
    if (path.endsWith('/posts/rows/post_1') && (!init.method || init.method === 'GET')) return response({ authorId: 'owner', mediaType: 'image' });
    throw new Error(`Unexpected request: ${init.method || 'GET'} ${path}`);
  });
  assert.equal(result.status, 403, JSON.stringify(result.body));
});

test('a tagged user can remove only their own tag', async () => {
  let deleted = false;
  const result = await run('remove_own_post_tag', 'tagged', {}, async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (!path.includes('/6aaf73a5002a552202b2/rows/tag_')) throw new Error(`Unexpected request: ${path}`);
    if (init.method === 'DELETE') { deleted = true; return response({}); }
    return response({ postId: 'post_1', userId: 'tagged' });
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.removed, true);
  assert.equal(deleted, true);
});
