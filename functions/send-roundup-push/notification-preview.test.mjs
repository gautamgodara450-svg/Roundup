import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_MEDIA_BUCKET_ID = 'media';
const { notificationPostPreview } = await import('./index.js');
const args = { endpoint: 'https://appwrite.test/v1', projectId: 'project', functionKey: 'runtime-key', recipientId: 'viewer' };
const post = { authorId: 'author', visibility: 'public', mediaUrl: 'https://appwrite.test/v1/storage/buckets/media/files/photo/view?project=project' };
const response = value => ({ ok: true, status: 200, text: async () => JSON.stringify(value) });

test('photo preview stays session-protected without file tokens, server keys or public ACL changes', async () => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, ...init });
    if (path.includes('/blocks/')) return response({ rows: [] });
    if (path.includes('/storage/')) return response({ mimeType: 'image/jpeg', $permissions: ['update("user:author")'] });
    throw new Error(`Unexpected request ${path}`);
  };
  try {
    const url = new URL(await notificationPostPreview({ ...args, post }));
    assert.equal(url.searchParams.get('token'), null);
    assert.equal(url.searchParams.get('project'), 'project');
    assert.ok(!url.toString().includes('runtime-key'));
    assert.ok(requests.every(request => !request.method || request.method === 'GET'));
  } finally { globalThis.fetch = original; }
});

test('blocked recipients, inaccessible posts, and unrelated files never receive a preview token', async () => {
  const original = globalThis.fetch;
  let blocked = true;
  let tokenWrites = 0;
  globalThis.fetch = async url => {
    const path = new URL(url).pathname;
    if (path.includes('/blocks/')) return response({ rows: blocked ? [{}] : [] });
    if (path.includes('/storage/')) return response({ mimeType: 'image/jpeg', $permissions: ['update("user:someone-else")'] });
    if (path.includes('/tokens/')) tokenWrites++;
    return response({ rows: [] });
  };
  try {
    assert.equal(await notificationPostPreview({ ...args, post }), '');
    blocked = false;
    assert.equal(await notificationPostPreview({ ...args, post: { ...post, visibility: 'followers' } }), '');
    assert.equal(await notificationPostPreview({ ...args, post }), '');
    assert.equal(tokenWrites, 0);
  } finally { globalThis.fetch = original; }
});

test('brief posts have no fake preview and remote URLs are not fetched', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.ok(new URL(url).pathname.includes('/blocks/'));
    return response({ rows: [] });
  };
  try {
    assert.equal(await notificationPostPreview({ ...args, post: { ...post, mediaUrl: undefined } }), '');
    assert.equal(await notificationPostPreview({ ...args, post: { ...post, mediaUrl: 'https://untrusted.test/photo' } }), '');
  } finally { globalThis.fetch = original; }
});
