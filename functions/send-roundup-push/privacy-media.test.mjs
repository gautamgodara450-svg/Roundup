import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
process.env.APPWRITE_MEDIA_BUCKET_ID = 'media';
process.env.MUX_TOKEN_ID = 'test-id';
process.env.MUX_TOKEN_SECRET = 'test-secret';
const { default: handle } = await import('./index.js');
const response = (value, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(value) });
const first = 'https://appwrite.test/v1/storage/buckets/media/files/photo-1/view?project=project';
const second = 'https://appwrite.test/v1/storage/buckets/media/files/photo-2/view?project=project';

async function run({ badOwner = false, unsafeUrl, playbackPolicy, reuseAvatar = false, hasPublicPlayback = false, failWrite = false, malformedTable } = {}) {
  const original = globalThis.fetch;
  const updates = [];
  globalThis.fetch = async (input, init = {}) => {
    const parsed = new URL(input);
    const path = parsed.pathname;
    if (parsed.hostname === 'api.mux.com') return { ok: true, json: async () => ({ data: { playback_ids: [{ id: 'video123', policy: 'signed' }, ...(hasPublicPlayback ? [{ id: 'old-public', policy: 'public' }] : [])] } }) };
    if (path.includes('/rate_limits/rows/')) return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/posts/rows')) return response(malformedTable === 'posts' ? {} : { rows: [{ authorId: 'owner', visibility: 'followers', mediaUrls: unsafeUrl ? [unsafeUrl] : [first, second], $permissions: ['read("user:owner")', 'read("user:follower")'] }] });
    if (path.endsWith('/messages/rows')) return response(malformedTable === 'messages' ? {} : { rows: [{ senderId: 'owner', text: '[roundup-media:photo-1.i,photo-2.i]', mediaUrl: first, $permissions: ['read("user:owner")', 'read("user:chat-peer")'] }] });
    if (path.endsWith('/media_uploads/rows')) return response({ rows: [{ ownerId: 'owner', playbackUrl: unsafeUrl, playbackPolicy, assetId: 'asset-1' }] });
    if (path.endsWith('/profiles/rows/owner')) return response({ avatarUrl: reuseAvatar ? first : '' });
    if (path.includes('/storage/buckets/media/files/')) {
      if (init.method === 'PUT') {
        if (failWrite && path.endsWith('/photo-1')) return response({ message: 'Unavailable' }, 503);
        if (failWrite) await new Promise(resolve => setTimeout(resolve, 20));
        updates.push({ path, body: JSON.parse(init.body) });
        return response({});
      }
      if (badOwner && path.endsWith('/photo-2')) return response({ $permissions: ['update("user:someone-else")'] });
      return response({ $permissions: ['update("user:owner")', 'delete("user:owner")'] });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  try {
    const result = await handle({ req: { bodyJson: { action: 'sync_owned_post_media_privacy' }, headers: { 'x-appwrite-user-id': 'owner', 'x-appwrite-key': 'key' } },
      res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {} });
    return { result, updates };
  } finally { globalThis.fetch = original; }
}

test('post privacy preserves grouped chat access when a file is reused', async () => {
  const { result, updates } = await run();
  assert.equal(result.status, 200);
  assert.equal(updates.length, 2);
  const firstUpdate = updates.find(update => update.path.endsWith('/photo-1'));
  const secondUpdate = updates.find(update => update.path.endsWith('/photo-2'));
  assert.ok(!firstUpdate.body.permissions.includes('read("users")'));
  for (const update of [firstUpdate, secondUpdate]) {
    assert.ok(update.body.permissions.includes('read("user:follower")'));
    assert.ok(update.body.permissions.includes('read("user:chat-peer")'));
  }
  assert.ok(!secondUpdate.body.permissions.includes('read("users")'));
});

test('private post media cannot remain public through an avatar reference', async () => {
  const { result, updates } = await run({ reuseAvatar: true });
  assert.equal(result.status, 500);
  assert.equal(updates.length, 0);
});

test('private posts reject external media and unsigned Mux videos', async () => {
  assert.equal((await run({ unsafeUrl: 'https://external.example/photo.jpg' })).result.status, 500);
  assert.equal((await run({ unsafeUrl: 'https://stream.mux.com/video123.m3u8', playbackPolicy: 'public' })).result.status, 500);
  assert.equal((await run({ unsafeUrl: 'https://stream.mux.com/video123.m3u8', playbackPolicy: 'signed' })).result.status, 200);
  assert.equal((await run({ unsafeUrl: 'https://stream.mux.com/video123.m3u8', playbackPolicy: 'signed', hasPublicPlayback: true })).result.status, 500);
});

test('unverified file ownership stops the whole batch before permissions change', async () => {
  const { result, updates } = await run({ badOwner: true });
  assert.equal(result.status, 500);
  assert.equal(updates.length, 0);
});

test('malformed post or chat lists fail before any file permissions change', async () => {
  for (const malformedTable of ['posts', 'messages']) {
    const { result, updates } = await run({ malformedTable });
    assert.equal(result.status, 500);
    assert.equal(updates.length, 0);
  }
});

test('a failed write waits for its batch before reporting failure for rollback', async () => {
  const { result, updates } = await run({ failWrite: true });
  assert.equal(result.status, 500);
  assert.equal(updates.length, 1);
  assert.ok(updates[0].path.endsWith('/photo-2'));
});

test('privacy media synchronization requires an authenticated user', async () => {
  const result = await handle({ req: { bodyJson: { action: 'sync_owned_post_media_privacy' }, headers: { 'x-appwrite-key': 'key' } },
    res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {} });
  assert.equal(result.status, 401);
});
