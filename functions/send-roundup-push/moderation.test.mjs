import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');

const run = (action, body = {}, { userId = '', token = 'operator-secret' } = {}) => handle({
  req: {
    bodyJson: { action, ...body },
    headers: {
      'x-appwrite-user-id': userId,
      'x-appwrite-key': 'runtime-key',
      'x-roundup-maintenance-token': token,
    },
  },
  res: { json: (value, status = 200) => ({ body: value, status }) },
  log() {},
  error() {},
});

test('moderation actions reject mobile users and invalid maintenance tokens before backend access', async () => {
  const originalToken = process.env.ROUNDUP_MAINTENANCE_TOKEN;
  const originalFetch = globalThis.fetch;
  process.env.ROUNDUP_MAINTENANCE_TOKEN = 'operator-secret';
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; throw new Error('Unexpected backend request'); };
  try {
    assert.equal((await run('moderation_list_reports', {}, { userId: 'mobile_user' })).status, 403);
    assert.equal((await run('moderation_update_report_status', { reportId: 'report_1', status: 'resolved' },
      { token: 'wrong-token' })).status, 403);
    assert.equal((await run('moderation_list_reports', { limit: 51 })).status, 400);
    assert.equal((await run('moderation_update_report_status', { reportId: 'report_1', status: 'open' })).status, 400);
    assert.equal(calls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.ROUNDUP_MAINTENANCE_TOKEN;
    else process.env.ROUNDUP_MAINTENANCE_TOKEN = originalToken;
  }
});

test('operator can page reports and change only the moderation status', async () => {
  const originalToken = process.env.ROUNDUP_MAINTENANCE_TOKEN;
  const originalFetch = globalThis.fetch;
  process.env.ROUNDUP_MAINTENANCE_TOKEN = 'operator-secret';
  const calls = [];
  const row = {
    $id: 'report_1', $createdAt: '2026-11-03T00:00:00Z', reporterId: 'reporter',
    targetId: 'target', targetType: 'post', reason: 'Spam', status: 'open',
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    calls.push({ url, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (url.pathname.endsWith('/reports/rows') && init.method === 'GET') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ rows: [row] }) };
    }
    if (url.pathname.endsWith('/reports/rows/report_1') && init.method === 'GET') {
      return { ok: true, status: 200, text: async () => JSON.stringify(row) };
    }
    if (url.pathname.endsWith('/reports/rows/report_1') && init.method === 'PATCH') {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ...row, status: 'resolved' }) };
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  try {
    const listed = await run('moderation_list_reports', { limit: 1 });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body, {
      reports: [{ id: 'report_1', reporterId: 'reporter', targetId: 'target',
        targetType: 'post', reason: 'Spam', status: 'open', createdAt: row.$createdAt }],
      nextCursor: 'report_1',
    });
    assert.equal(calls[0].url.searchParams.getAll('queries[]').some(query =>
      JSON.parse(query).attribute === 'status'), true);
    const updated = await run('moderation_update_report_status', { reportId: 'report_1', status: 'resolved' });
    assert.deepEqual(updated, { status: 200, body: { reportId: 'report_1', status: 'resolved' } });
    assert.deepEqual(calls.map(call => call.method), ['GET', 'GET', 'PATCH']);
    assert.deepEqual(calls[2].body, { data: { status: 'resolved' } });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.ROUNDUP_MAINTENANCE_TOKEN;
    else process.env.ROUNDUP_MAINTENANCE_TOKEN = originalToken;
  }
});
