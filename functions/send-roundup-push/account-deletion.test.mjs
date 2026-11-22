import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');

const run = (action, userId, extra = {}) => handle({
  req: {
    bodyJson: { action, ...extra },
    headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' },
  },
  res: { json: (body, status = 200) => ({ body, status }) },
  log() {},
  error() {},
});

test('direct deletion requires explicit confirmation and queues only the authenticated owner', async () => {
  const oldFetch = globalThis.fetch;
  const oldEnabled = process.env.ROUNDUP_DELETION_ENABLED;
  process.env.ROUNDUP_DELETION_ENABLED = 'true';
  let saved;
  globalThis.fetch = async (_url, init = {}) => {
    if (init.method === 'POST') {
      saved = JSON.parse(init.body);
      return { ok: true, status: 201, text: async () => JSON.stringify(saved.data) };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  try {
    assert.equal((await run('delete_account', 'user_one')).status, 400);
    assert.equal(saved, undefined);
    const result = await run('delete_account', 'user_one', { confirmDeletion: true, userId: 'other-account' });
    assert.equal(result.body.deleting, true);
    assert.equal(saved.data.userId, 'user_one');
    assert.equal(saved.data.status, 'queued');
    assert.deepEqual(saved.permissions, ['read("user:user_one")']);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldEnabled === undefined) delete process.env.ROUNDUP_DELETION_ENABLED;
    else process.env.ROUNDUP_DELETION_ENABLED = oldEnabled;
  }
});

test('media cleanup proxy cannot be called by mobile users or without its server secret', async () => {
  assert.equal((await run('account_deletion_mux', 'user_one')).status, 403);
  assert.equal((await run('account_deletion_mux', '')).status, 403);
});

test('deletion request is authenticated, private and idempotent', async () => {
  const originalFetch = globalThis.fetch;
  const rows = new Map();
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.endsWith('/support_requests/rows') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      writes.push(body);
      rows.set(body.rowId, { $id: body.rowId, ...body.data });
      return { ok: true, status: 201, text: async () => JSON.stringify(rows.get(body.rowId)) };
    }
    const id = path.split('/support_requests/rows/')[1];
    const row = rows.get(id);
    return row
      ? { ok: true, status: 200, text: async () => JSON.stringify(row) }
      : { ok: false, status: 404, text: async () => JSON.stringify({ message: 'Not found' }) };
  };

  try {
    const anonymous = await run('request_account_deletion', '');
    assert.equal(anonymous.status, 401);

    const created = await run('request_account_deletion', 'user_one');
    const repeated = await run('request_account_deletion', 'user_one');
    assert.equal(created.status, 200);
    assert.deepEqual(repeated.body, created.body);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].data.userId, 'user_one');
    assert.equal(writes[0].data.category, 'deletion');
    assert.deepEqual(writes[0].permissions, ['read("user:user_one")']);

    const other = await run('get_account_deletion_request', 'user_two');
    assert.deepEqual(other.body, { requested: false, requestId: undefined, status: undefined });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('backend lookup errors do not create a second deletion request', async () => {
  const originalFetch = globalThis.fetch;
  let writes = 0;
  globalThis.fetch = async (_input, init = {}) => {
    if (init.method === 'POST') writes += 1;
    return { ok: false, status: 503, text: async () => JSON.stringify({ message: 'Unavailable' }) };
  };
  try {
    const result = await run('request_account_deletion', 'user_one');
    assert.equal(result.status, 500);
    assert.equal(writes, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('account inventory is operator-only, read-only and requires a verified request', async () => {
  const originalFetch = globalThis.fetch;
  const originalToken = process.env.ROUNDUP_MAINTENANCE_TOKEN;
  process.env.ROUNDUP_MAINTENANCE_TOKEN = 'operator-secret';
  const calls = [];
  let hasRequest = false;
  const requestId = `del_${createHash('sha256').update('user_one').digest('hex').slice(0, 32)}`;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ path: url.pathname, method: init.method || 'GET' });
    if (hasRequest && url.pathname.endsWith(`/support_requests/rows/${requestId}`)) {
      return { ok: true, status: 200, text: async () => JSON.stringify({
        $id: 'request', category: 'deletion', userId: 'user_one',
      }) };
    }
    if (url.search) return { ok: true, status: 200, text: async () => JSON.stringify({ rows: [], total: 0 }) };
    return { ok: false, status: 404, text: async () => JSON.stringify({ message: 'Not found' }) };
  };
  const inventory = (userId, token) => handle({
    req: {
      bodyJson: { action: 'account_deletion_inventory', userId: 'user_one' },
      headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key', 'x-roundup-maintenance-token': token },
    },
    res: { json: (body, status = 200) => ({ body, status }) },
    log() {},
    error() {},
  });
  try {
    assert.equal((await inventory('mobile_user', 'operator-secret')).status, 403);
    assert.equal((await inventory('', 'wrong-token')).status, 403);
    assert.equal(calls.length, 0);
    const result = await inventory('', 'operator-secret');
    assert.equal(result.status, 409);
    assert.deepEqual(calls.map(call => call.method), ['GET']);
    hasRequest = true;
    const verified = await inventory('', 'operator-secret');
    assert.equal(verified.status, 200);
    assert.equal(verified.body.userId, 'user_one');
    assert.equal(verified.body.counts['posts.authorId'], 0);
    assert.equal(verified.body.counts.profile, 0);
    assert.ok(Object.keys(verified.body.counts).length > 20);
    assert.ok(calls.every(call => call.method === 'GET'));
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.ROUNDUP_MAINTENANCE_TOKEN;
    else process.env.ROUNDUP_MAINTENANCE_TOKEN = originalToken;
  }
});
