import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import handle from './index.js';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
process.env.APPWRITE_MEDIA_BUCKET_ID = 'media';
process.env.ROUNDUP_DELETION_OPERATOR_TOKEN = 'operator-test-token';
process.env.ROUNDUP_DELETION_PSEUDONYM_KEY = 'a-long-test-key-with-at-least-32-characters';

const userId = 'user_one';
const peerId = 'user_two';
const requestId = `del_${createHash('sha256').update(userId).digest('hex').slice(0, 32)}`;
const attachmentUrl = 'https://appwrite.test/v1/storage/buckets/media/files/voice-1/view?project=project';

function harness({ failCounterOnce = false, malformedCounterOnce = false, missingReceiptTable = false, malformedListTable, malformedFiles = false, missingFileId = false, repeatingFiles = false, muxCancelResponse, muxCancelConflict = false, muxAssetAfterConflict = false } = {}) {
  const originalFetch = globalThis.fetch;
  const calls = [];
  const tables = new Map([
    ['support_requests', new Map([[requestId, { $id: requestId, userId, category: 'deletion', status: 'open' }]])],
    ['conversations', new Map([['room-1', {
      $id: 'room-1', participantA: userId, participantB: peerId, lastSenderId: userId,
      $permissions: [`read("user:${userId}")`, `read("user:${peerId}")`],
    }]])],
    ['messages', new Map([['voice-message', {
      $id: 'voice-message', roomId: 'room-1', senderId: userId, text: 'Voice message · 5s', mediaUrl: attachmentUrl,
      $permissions: [`read("user:${userId}")`, `read("user:${peerId}")`],
    }]])],
    ['profiles', new Map([[userId, { $id: userId, name: 'Original name' }]])],
  ]);
  const files = new Map([['voice-1', {
    $id: 'voice-1', $permissions: [`read("user:${userId}")`, `read("user:${peerId}")`, `delete("user:${userId}")`],
  }]]);
  let auth = { $id: userId, status: true };
  let muxUploadReads = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ path: url.pathname, method, body });
    if (url.hostname === 'api.mux.com' && (muxCancelResponse || muxCancelConflict)) {
      if (url.pathname.endsWith('/cancel') && muxCancelConflict) return { ok: false, status: 409, json: async () => ({}) };
      if (url.pathname.includes('/assets/')) return { ok: true, status: 200, json: async () => ({}) };
      muxUploadReads += 1;
      if (muxAssetAfterConflict && muxUploadReads > 1) return { ok: true, status: 200, json: async () => ({ data: { status: 'asset_created', asset_id: 'asset-1' } }) };
      const data = url.pathname.endsWith('/cancel') ? muxCancelResponse : { status: 'waiting' };
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
    let result;
    let status = 200;
    const tableMatch = url.pathname.match(/^\/v1\/tablesdb\/roundup\/tables\/([^/]+)\/rows(?:\/([^/]+))?$/);
    const tableSchemaMatch = url.pathname.match(/^\/v1\/tablesdb\/roundup\/tables\/([^/]+)$/);
    const fileMatch = url.pathname.match(/^\/v1\/storage\/buckets\/media\/files(?:\/([^/]+))?$/);
    if (tableSchemaMatch) {
      result = missingReceiptTable && tableSchemaMatch[1] === 'account_deletion_receipts'
        ? undefined : { $id: tableSchemaMatch[1] };
    } else if (tableMatch) {
      const [, table, rowId] = tableMatch;
      if (!rowId && method === 'GET' && table === malformedListTable) return { ok: true, status: 200, text: async () => '{}' };
      if (malformedCounterOnce && table === 'post_reactions' && url.searchParams.get('total') === 'true') {
        malformedCounterOnce = false;
        return { ok: true, status: 200, text: async () => JSON.stringify({ rows: [] }) };
      }
      if (failCounterOnce && table === 'post_reactions' && url.searchParams.get('total') === 'true') {
        failCounterOnce = false;
        return { ok: false, status: 503, text: async () => JSON.stringify({ message: 'Temporary counter failure' }) };
      }
      const map = tables.get(table) || new Map();
      tables.set(table, map);
      if (!rowId) {
        if (method === 'POST') {
          if (map.has(body.rowId)) return { ok: false, status: 409, text: async () => JSON.stringify({ message: 'Already exists' }) };
          result = { $id: body.rowId, ...body.data, $permissions: body.permissions };
          map.set(body.rowId, result);
        } else {
          const filters = url.searchParams.getAll('queries[]').map(value => JSON.parse(value));
          const after = filters.find(query => query.method === 'cursorAfter')?.values?.[0];
          const pageSize = filters.find(query => query.method === 'limit')?.values?.[0] || 25;
          const matched = [...map.values()].sort((left, right) => left.$id.localeCompare(right.$id))
            .filter(row => !after || row.$id.localeCompare(after) > 0)
            .filter(row => filters.every(query =>
              query.method === 'equal' ? query.values.includes(row[query.attribute])
                : query.method === 'notEqual' ? !query.values.includes(row[query.attribute]) : true));
          result = { rows: matched.slice(0, pageSize), total: matched.length };
        }
      } else if (method === 'GET') {
        result = map.get(rowId);
      } else if (method === 'PATCH') {
        result = { ...map.get(rowId), ...body.data, ...(body.permissions ? { $permissions: body.permissions } : {}) };
        map.set(rowId, result);
      } else if (method === 'DELETE') {
        map.delete(rowId);
        result = {};
      }
    } else if (fileMatch) {
      const fileId = fileMatch[1];
      if (!fileId) result = malformedFiles ? {} : { files: missingFileId ? [{ $permissions: [] }] : repeatingFiles ? Array.from({ length: 100 }, (_, index) => ({ $id: `other-${index}`, $permissions: [] })) : [...files.values()] };
      else if (method === 'GET') result = files.get(fileId);
      else if (method === 'DELETE') { files.delete(fileId); result = {}; }
    } else if (url.pathname === `/v1/users/${userId}`) {
      if (method === 'GET') result = auth;
      else if (method === 'DELETE') { auth = undefined; result = {}; }
    } else if (url.pathname === `/v1/users/${userId}/status`) {
      auth = { ...auth, status: body.status };
      result = auth;
    } else if (url.pathname === `/v1/users/${userId}/sessions`) {
      result = {};
    } else {
      throw new Error(`Unexpected test request: ${method} ${url.pathname}`);
    }
    if (result === undefined) { status = 404; result = { message: 'Not found' }; }
    return { ok: status < 400, status, text: async () => JSON.stringify(result) };
  };
  const run = (action, { token = 'operator-test-token', caller = '', confirmUserId = userId } = {}) => handle({
    req: {
      headers: {
        'x-appwrite-key': 'runtime-key',
        'x-appwrite-user-id': caller,
        'x-roundup-delete-token': token,
      },
      bodyJson: { action, userId, confirmUserId },
    },
    res: { json: (body, code = 200) => ({ body, code }) },
    error() {},
  });
  const runEvent = () => handle({
    req: {
      headers: { 'x-appwrite-key': 'runtime-key', 'x-appwrite-trigger': 'event', 'x-appwrite-event': `databases.roundup.tables.support_requests.rows.${requestId}.update` },
      bodyJson: { ...tables.get('support_requests').get(requestId) },
    },
    res: { json: (body, code = 200) => ({ body, code }) }, error() {},
  });
  return { calls, files, run, runEvent, tables, restore: () => { globalThis.fetch = originalFetch; } };
}

test('queue events never execute an old pending-review request', async () => {
  const h = harness();
  try {
    assert.deepEqual((await h.runEvent()).body, { skipped: true });
    assert.equal(h.calls.length, 0);
  } finally { h.restore(); }
});

test('a newly confirmed queued account is automatically cleaned without operator clicks', async () => {
  const h = harness();
  h.tables.get('support_requests').get(requestId).status = 'queued';
  try {
    assert.deepEqual((await h.runEvent()).body, { complete: true });
    assert.equal(h.tables.get('profiles').size, 0);
    assert.equal(h.files.size, 0);
    assert.match(h.tables.get('messages').get('voice-message').senderId, /^deleted_/);
    assert.equal(h.tables.get('support_requests').size, 0);
    assert.equal([...h.tables.get('account_deletion_receipts').values()].filter(row => row.status === 'working').length, 0);
    assert.ok(h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('deleting a post clears cached shared-media references in other peoples chats', async () => {
  const h = harness();
  h.tables.set('posts', new Map([['owned-post', { $id: 'owned-post', authorId: userId, mediaUrl: '' }]]));
  h.tables.get('messages').set('someone-elses-share', {
    $id: 'someone-elses-share', senderId: peerId, roomId: 'unrelated',
    text: 'Shared a post\n[roundup-post:owned-post]', mediaUrl: attachmentUrl,
  });
  try {
    await h.run('execute');
    await h.run('execute');
    const result = await h.run('execute');
    assert.equal(result.body.phase, 'shared_post_previews');
    assert.equal(h.tables.get('messages').get('someone-elses-share').mediaUrl, '');
    assert.equal(h.tables.get('messages').get('someone-elses-share').senderId, peerId);
  } finally { h.restore(); }
});

test('worker rejects mobile users and wrong token before any backend request', async () => {
  const h = harness();
  try {
    assert.equal((await h.run('execute', { caller: userId })).code, 403);
    assert.equal((await h.run('execute', { token: 'wrong' })).code, 403);
    assert.equal(h.calls.length, 0);
  } finally { h.restore(); }
});

test('plan is read-only and execute requires explicit matching confirmation', async () => {
  const h = harness();
  try {
    const plan = await h.run('plan');
    assert.deepEqual(plan.body, { verified: true, authUserExists: true, destructive: false });
    assert.ok(h.calls.every(call => call.method === 'GET'));
    assert.equal((await h.run('execute', { confirmUserId: 'other' })).code, 400);
    assert.ok(h.calls.every(call => call.method === 'GET'));
  } finally { h.restore(); }
});

test('missing private receipt table fails before disabling the Auth account', async () => {
  const h = harness({ missingReceiptTable: true });
  try {
    assert.equal((await h.run('execute')).code, 500);
    assert.ok(h.calls.every(call => call.method === 'GET'));
  } finally { h.restore(); }
});

test('malformed inventory list cannot be mistaken for an empty table or complete deletion', async () => {
  const h = harness({ malformedListTable: 'posts' });
  try {
    let result;
    for (let index = 0; index < 20; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(!h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('malformed storage inventory cannot be mistaken for complete account deletion', async () => {
  const h = harness({ malformedFiles: true });
  try {
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(!h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('storage inventory without file IDs cannot be mistaken for complete deletion', async () => {
  const h = harness({ missingFileId: true });
  try {
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(!h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('a repeated storage page stops instead of looping or completing', async () => {
  const h = harness({ repeatingFiles: true });
  try {
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(!h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('a file with another writer is not deleted as an exclusively owned attachment', async () => {
  const h = harness();
  try {
    h.files.get('voice-1').$permissions.push(`delete("user:${peerId}")`);
    let result;
    for (let index = 0; index < 10; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(h.files.has('voice-1'));
    assert.ok(!h.calls.some(call => call.path.endsWith('/files/voice-1') && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('chat text remains, sender is pseudonymized, attachment is deleted and Auth is last', async () => {
  const h = harness();
  try {
    let result;
    for (let index = 0; index < 12; index += 1) {
      result = await h.run('execute');
      assert.equal(result.code, 200, JSON.stringify(result.body));
      if (result.body.complete) break;
    }
    assert.equal(result.body.complete, true);
    const message = h.tables.get('messages').get('voice-message');
    const room = h.tables.get('conversations').get('room-1');
    assert.match(message.senderId, /^deleted_[a-f0-9]{27}$/);
    assert.equal(message.text, 'Attachment removed');
    assert.equal(message.mediaUrl, '');
    assert.deepEqual(message.$permissions, [`read("user:${peerId}")`]);
    assert.equal(room.participantA, message.senderId);
    assert.deepEqual(room.$permissions, [`read("user:${peerId}")`]);
    assert.equal(h.files.size, 0);
    assert.equal(h.tables.get('profiles').size, 0);
    assert.equal(h.tables.get('support_requests').size, 0);
    const receipt = [...h.tables.get('account_deletion_receipts').values()][0];
    assert.equal(receipt.status, 'complete');
    assert.ok(!JSON.stringify(receipt).includes(userId));
    assert.equal((await h.run('plan')).body.complete, true);
    const authDelete = h.calls.findIndex(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE');
    const fileDelete = h.calls.findIndex(call => call.path.endsWith('/files/voice-1') && call.method === 'DELETE');
    assert.ok(authDelete > fileDelete);
  } finally { h.restore(); }
});

test('chat cleanup finds stale messages beyond the first 100-row page', async () => {
  const h = harness();
  try {
    const messages = h.tables.get('messages');
    messages.clear();
    for (let index = 0; index < 100; index += 1) {
      const id = `a-${String(index).padStart(3, '0')}`;
      messages.set(id, { $id: id, roomId: 'room-1', senderId: peerId, text: 'Hello', mediaUrl: '',
        $permissions: [`read("user:${peerId}")`] });
    }
    messages.set('z-stale', { $id: 'z-stale', roomId: 'room-1', senderId: userId, text: 'Old text', mediaUrl: '',
      $permissions: [`read("user:${userId}")`, `read("user:${peerId}")`] });
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'messages_anonymized');
    assert.match(messages.get('z-stale').senderId, /^deleted_/);
    assert.equal(messages.get('z-stale').text, 'Old text');
  } finally { h.restore(); }
});

test('failed metric recount is checkpointed and repaired on retry', async () => {
  const h = harness({ failCounterOnce: true });
  try {
    h.tables.set('posts', new Map([['peer-post', {
      $id: 'peer-post', authorId: peerId, likeCount: 1, dislikeCount: 0, commentCount: 0, viewCount: 0, saveCount: 0,
    }]]));
    h.tables.set('post_reactions', new Map([['reaction-1', {
      $id: 'reaction-1', postId: 'peer-post', userId, reaction: 'like',
    }]]));
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    const failed = await h.run('execute');
    assert.equal(failed.code, 500);
    assert.equal(h.tables.get('post_reactions').size, 0);
    assert.equal(h.tables.get('support_requests').get(requestId).subject, 'recount-post:peer-post');
    assert.equal((await h.run('execute')).body.phase, 'metrics_reconciled');
    assert.equal(h.tables.get('posts').get('peer-post').likeCount, 0);
    assert.equal(h.tables.get('support_requests').get(requestId).subject, 'Account deletion request');
  } finally { h.restore(); }
});

test('missing count does not overwrite surviving post metrics and remains retryable', async () => {
  const h = harness({ malformedCounterOnce: true });
  try {
    h.tables.set('posts', new Map([['peer-post', { $id: 'peer-post', authorId: peerId, likeCount: 1, dislikeCount: 0, commentCount: 0, viewCount: 0, saveCount: 0 }]]));
    h.tables.set('post_reactions', new Map([['reaction-1', { $id: 'reaction-1', postId: 'peer-post', userId, reaction: 'like' }]]));
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).code, 500);
    assert.equal(h.tables.get('posts').get('peer-post').likeCount, 1);
    assert.equal((await h.run('execute')).body.phase, 'metrics_reconciled');
    assert.equal(h.tables.get('posts').get('peer-post').likeCount, 0);
  } finally { h.restore(); }
});

test('share records on deleted posts are removed before deleting the post', async () => {
  const h = harness();
  try {
    h.tables.set('posts', new Map([['own-post', { $id: 'own-post', authorId: userId }]]));
    h.tables.set('post_shares', new Map([['share-1', { $id: 'share-1', postId: 'own-post', userId: peerId }]]));
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'post_children');
    assert.equal(h.tables.get('post_shares').size, 0);
    assert.equal((await h.run('execute')).body.phase, 'posts');
  } finally { h.restore(); }
});

test('untracked Mux videos stop deletion before post or dependent rows are removed', async () => {
  const h = harness();
  try {
    h.tables.set('posts', new Map([['legacy-post', { $id: 'legacy-post', authorId: userId, mediaUrl: 'https://stream.mux.com/orphan123.m3u8' }]]));
    h.tables.set('post_shares', new Map([['share-1', { $id: 'share-1', postId: 'legacy-post', userId: peerId }]]));
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).code, 500);
    assert.equal(h.tables.get('posts').size, 1);
    assert.equal(h.tables.get('post_shares').size, 1);
  } finally { h.restore(); }
});

test('an upload tracker with unknown asset identity is retained for review', async () => {
  const h = harness();
  try {
    h.tables.set('media_uploads', new Map([['unknown-upload', { $id: 'unknown-upload', ownerId: userId }]]));
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(h.tables.get('media_uploads').has('unknown-upload'));
    assert.ok(!h.calls.some(call => call.path === `/v1/users/${userId}` && call.method === 'DELETE'));
  } finally { h.restore(); }
});

test('confirmed cancelled direct upload can be cleaned without an asset ID', async () => {
  const h = harness({ muxCancelResponse: { status: 'cancelled' } });
  const oldId = process.env.MUX_TOKEN_ID;
  const oldSecret = process.env.MUX_TOKEN_SECRET;
  process.env.MUX_TOKEN_ID = 'test'; process.env.MUX_TOKEN_SECRET = 'test';
  try {
    h.tables.set('media_uploads', new Map([['pending', { $id: 'pending', ownerId: userId, uploadId: 'upload-1' }]]));
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.phase === 'mux_assets') break;
    }
    assert.equal(result.body.phase, 'mux_assets');
    assert.equal(h.tables.get('media_uploads').has('pending'), false);
    assert.ok(h.calls.some(call => call.path.endsWith('/upload-1/cancel') && call.method === 'PUT'));
  } finally {
    if (oldId === undefined) delete process.env.MUX_TOKEN_ID; else process.env.MUX_TOKEN_ID = oldId;
    if (oldSecret === undefined) delete process.env.MUX_TOKEN_SECRET; else process.env.MUX_TOKEN_SECRET = oldSecret;
    h.restore();
  }
});

test('a cancellation conflict retains the tracker until asset identity is known', async () => {
  const h = harness({ muxCancelConflict: true });
  const oldId = process.env.MUX_TOKEN_ID;
  const oldSecret = process.env.MUX_TOKEN_SECRET;
  process.env.MUX_TOKEN_ID = 'test'; process.env.MUX_TOKEN_SECRET = 'test';
  try {
    h.tables.set('media_uploads', new Map([['pending', { $id: 'pending', ownerId: userId, uploadId: 'upload-1' }]]));
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(h.tables.get('media_uploads').has('pending'));
  } finally {
    if (oldId === undefined) delete process.env.MUX_TOKEN_ID; else process.env.MUX_TOKEN_ID = oldId;
    if (oldSecret === undefined) delete process.env.MUX_TOKEN_SECRET; else process.env.MUX_TOKEN_SECRET = oldSecret;
    h.restore();
  }
});

test('cancellation conflict rechecks and removes an asset created in the meantime', async () => {
  const h = harness({ muxCancelConflict: true, muxAssetAfterConflict: true });
  const oldId = process.env.MUX_TOKEN_ID;
  const oldSecret = process.env.MUX_TOKEN_SECRET;
  process.env.MUX_TOKEN_ID = 'test'; process.env.MUX_TOKEN_SECRET = 'test';
  try {
    h.tables.set('media_uploads', new Map([['pending', { $id: 'pending', ownerId: userId, uploadId: 'upload-1' }]]));
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.phase === 'mux_assets') break;
    }
    assert.equal(result.body.phase, 'mux_assets');
    assert.ok(h.calls.some(call => call.path.endsWith('/assets/asset-1') && call.method === 'DELETE'));
    assert.equal(h.tables.get('media_uploads').has('pending'), false);
  } finally {
    if (oldId === undefined) delete process.env.MUX_TOKEN_ID; else process.env.MUX_TOKEN_ID = oldId;
    if (oldSecret === undefined) delete process.env.MUX_TOKEN_SECRET; else process.env.MUX_TOKEN_SECRET = oldSecret;
    h.restore();
  }
});

test('mismatched tracker and upload asset IDs do not delete either asset', async () => {
  const h = harness({ muxCancelConflict: true, muxAssetAfterConflict: true });
  const oldId = process.env.MUX_TOKEN_ID;
  const oldSecret = process.env.MUX_TOKEN_SECRET;
  process.env.MUX_TOKEN_ID = 'test'; process.env.MUX_TOKEN_SECRET = 'test';
  try {
    h.tables.set('media_uploads', new Map([['pending', { $id: 'pending', ownerId: userId, uploadId: 'upload-1', assetId: 'asset-other' }]]));
    let result;
    for (let index = 0; index < 30; index += 1) {
      result = await h.run('execute');
      if (result.code !== 200 || result.body.complete) break;
    }
    assert.equal(result.code, 500);
    assert.ok(h.tables.get('media_uploads').has('pending'));
    assert.ok(!h.calls.some(call => call.path.includes('/assets/') && call.method === 'DELETE'));
  } finally {
    if (oldId === undefined) delete process.env.MUX_TOKEN_ID; else process.env.MUX_TOKEN_ID = oldId;
    if (oldSecret === undefined) delete process.env.MUX_TOKEN_SECRET; else process.env.MUX_TOKEN_SECRET = oldSecret;
    h.restore();
  }
});

test('deleting a users share recounts the surviving post', async () => {
  const h = harness();
  try {
    h.tables.set('posts', new Map([['peer-post', { $id: 'peer-post', authorId: peerId, shareCount: 2 }]]));
    h.tables.set('post_shares', new Map([
      ['share-1', { $id: 'share-1', postId: 'peer-post', userId }],
      ['share-2', { $id: 'share-2', postId: 'peer-post', userId: peerId }],
    ]));
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'post_shares.userId');
    assert.equal(h.tables.get('posts').get('peer-post').shareCount, 1);
  } finally { h.restore(); }
});

test('reply-marked voice attachment is removed without retaining its marker', async () => {
  const h = harness();
  try {
    h.tables.get('messages').get('voice-message').text = '[roundup-reply:older-message] Voice message · 5s';
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'messages_anonymized');
    assert.equal(h.tables.get('messages').get('voice-message').text, 'Attachment removed');
  } finally { h.restore(); }
});

test('shared post message keeps its text but clears cached media without deleting another users asset', async () => {
  const h = harness();
  try {
    const message = h.tables.get('messages').get('voice-message');
    message.text = 'Shared a post\n[roundup-post:post123]';
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'messages_anonymized');
    assert.equal(message.text, 'Shared a post\n[roundup-post:post123]');
    assert.equal(h.tables.get('messages').get('voice-message').mediaUrl, '');
    assert.equal(h.files.size, 1);
  } finally { h.restore(); }
});

test('unknown attachment locations stop cleanup without erasing the message reference', async () => {
  const h = harness();
  try {
    const message = h.tables.get('messages').get('voice-message');
    message.mediaUrl = 'https://external.example/voice';
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).code, 500);
    assert.equal(h.tables.get('messages').get('voice-message').mediaUrl, 'https://external.example/voice');
    assert.equal(h.tables.get('messages').get('voice-message').senderId, userId);
  } finally { h.restore(); }
});

test('grouped attachments are removed while accompanying text survives without file identifiers', async () => {
  const h = harness();
  try {
    h.files.set('photo-2', { $id: 'photo-2', $permissions: [`delete("user:${userId}")`] });
    const message = h.tables.get('messages').get('voice-message');
    message.text = 'A memory [roundup-media:voice-1.i,photo-2.i]';
    assert.equal((await h.run('execute')).body.phase, 'request_processing');
    assert.equal((await h.run('execute')).body.phase, 'auth_disabled');
    assert.equal((await h.run('execute')).body.phase, 'messages_anonymized');
    const updated = h.tables.get('messages').get('voice-message');
    assert.equal(updated.text, 'A memory');
    assert.equal(updated.mediaUrl, '');
    assert.equal(h.files.size, 0);
  } finally { h.restore(); }
});

test('room is removed after its second participant deletes their account', async () => {
  const h = harness();
  try {
    const room = h.tables.get('conversations').get('room-1');
    room.participantB = 'deleted_0123456789abcdef01234567890';
    const message = h.tables.get('messages').get('voice-message');
    message.mediaUrl = '';
    message.text = 'Text visible to nobody';
    let result;
    for (let index = 0; index < 14; index += 1) {
      result = await h.run('execute');
      assert.equal(result.code, 200, JSON.stringify(result.body));
      if (result.body.complete) break;
    }
    assert.equal(result.body.complete, true);
    assert.equal(h.tables.get('conversations').size, 0);
    assert.equal(h.tables.get('messages').size, 0);
  } finally { h.restore(); }
});
