import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle, pushAllowedFor } = await import('./index.js');
const response = (value, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(value),
});

async function run(userId, changes, mockFetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'update_user_settings', changes },
        headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('settings mutation requires an authenticated user and known boolean fields', async () => {
  const noFetch = () => { throw new Error('Unexpected backend request'); };
  assert.equal((await run('', { showLocation: true }, noFetch)).status, 401);
  assert.equal((await run('user_1', { userId: 'user_2' }, noFetch)).status, 400);
  assert.equal((await run('user_1', { showLocation: 'true' }, noFetch)).status, 400);
});

test('new settings row is owned by the authenticated user only', async () => {
  let created;
  const result = await run('user_1', { showLocation: true }, async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.endsWith('/user_settings/rows/user_1')) return response({ message: 'Missing' }, 404);
    if (path.endsWith('/user_settings/rows') && init.method === 'POST') {
      created = JSON.parse(init.body);
      return response({ $id: 'user_1' }, 201);
    }
    throw new Error(`Unexpected request: ${init.method || 'GET'} ${path}`);
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.settings.showLocation, true);
  assert.equal(result.body.settings.privateAccount, false);
  assert.equal(created.rowId, 'user_1');
  assert.equal(created.data.userId, 'user_1');
  assert.deepEqual(created.permissions, ['read("user:user_1")']);
});

test('existing settings can be updated without replacing unrelated preferences', async () => {
  let patch;
  const result = await run('user_1', { allowMessages: false }, async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (!path.endsWith('/user_settings/rows/user_1')) throw new Error(`Unexpected path: ${path}`);
    if (init.method === 'PATCH') {
      patch = JSON.parse(init.body);
      return response({});
    }
    return response({ userId: 'user_1', showLocation: true, allowMessages: true });
  });
  assert.equal(result.status, 200);
  assert.deepEqual(patch, { data: { allowMessages: false } });
  assert.equal(result.body.settings.allowMessages, false);
  assert.equal(result.body.settings.showLocation, true);
});

test('new notification categories inherit the old post activity setting', async () => {
  const result = await run('user_1', { showLocation: true }, async (_input, init = {}) =>
    init.method === 'PATCH' ? response({}) : response({ userId: 'user_1', likeNotifications: false }));
  assert.equal(result.body.settings.commentNotifications, false);
  assert.equal(result.body.settings.mentionNotifications, false);
  assert.equal(result.body.settings.nearbyNotifications, true);
});

test('push categories obey separate preferences and legacy fallbacks', () => {
  assert.equal(pushAllowedFor({ likeNotifications: false }, 'comment'), false);
  assert.equal(pushAllowedFor({ likeNotifications: false, commentNotifications: true }, 'comment'), true);
  assert.equal(pushAllowedFor({ mentionNotifications: false }, 'mention'), false);
  assert.equal(pushAllowedFor({ nearbyNotifications: false }, 'nearby'), false);
  assert.equal(pushAllowedFor({ pushNotifications: false, nearbyNotifications: true }, 'nearby'), false);
});

test('changing legacy likes keeps inherited comment and mention choices', async () => {
  let patch;
  const result = await run('user_1', { likeNotifications: true }, async (_input, init = {}) => {
    if (init.method === 'PATCH') { patch = JSON.parse(init.body); return response({}); }
    return response({ userId: 'user_1', likeNotifications: false });
  });
  assert.equal(result.status, 200);
  assert.deepEqual(patch.data, { likeNotifications: true, commentNotifications: false, mentionNotifications: false });
});

test('push is not sent when recipient preferences cannot be read', async () => {
  const oldFetch = globalThis.fetch;
  const oldServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const calls = [];
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: 'test-project' });
  globalThis.fetch = async input => { calls.push(String(input)); return response({ message: 'Unavailable' }, 503); };
  try {
    const result = await handle({
      req: { bodyJson: { recipientId: 'user_1', type: 'comment' }, headers: {
        'x-appwrite-trigger': 'event', 'x-appwrite-event': 'databases.roundup.tables.notifications.rows.n1.create', 'x-appwrite-key': 'runtime-key',
      } },
      res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {},
    });
    assert.equal(result.status, 500);
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('/user_settings/'));
    assert.ok(calls.every(url => !url.includes('fcm.googleapis.com')));
  } finally {
    globalThis.fetch = oldFetch;
    if (oldServiceAccount === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = oldServiceAccount;
  }
});

test('nearby push respects the recipient category and delivers only when enabled', async () => {
  const oldFetch = globalThis.fetch;
  const oldServiceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: 'test-project', client_email: 'test@example.com', private_key: privateKey });
  let enabled = false;
  let delivered = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.includes('/user_settings/')) return response({ rows: [{ userId: 'recipient', nearbyNotifications: enabled }] });
    if (url.includes('/push_tokens/')) return response({ rows: [{ userId: 'recipient', token: 'test-token' }] });
    if (url === 'https://oauth2.googleapis.com/token') return { ok: true, json: async () => ({ access_token: 'test-access-token' }) };
    if (url.includes('fcm.googleapis.com')) {
      delivered += 1;
      const body = JSON.parse(init.body);
      assert.equal(body.message.data.type, 'nearby');
      assert.equal(body.message.data.recipientId, 'recipient');
      assert.equal(body.message.notification, undefined);
      assert.equal(body.message.android.priority, 'high');
      assert.equal(body.message.data.body, 'Your friend is nearby');
      return { ok: true, json: async () => ({ name: 'test-message' }) };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const invoke = () => handle({
    req: { bodyJson: { $id: 'notification', recipientId: 'recipient', type: 'nearby', text: 'Your friend is nearby' }, headers: {
      'x-appwrite-trigger': 'event', 'x-appwrite-event': 'databases.roundup.tables.notifications.rows.n1.create', 'x-appwrite-key': 'runtime-key',
    } }, res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {},
  });
  try {
    assert.equal((await invoke()).body.sent, 0);
    assert.equal(delivered, 0);
    enabled = true;
    assert.equal((await invoke()).body.sent, 1);
    assert.equal(delivered, 1);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldServiceAccount === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = oldServiceAccount;
  }
});
