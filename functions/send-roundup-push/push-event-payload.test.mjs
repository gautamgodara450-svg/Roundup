import assert from 'node:assert/strict';
import test from 'node:test';
import handler, { normalizeAppwriteRow } from './index.js';

test('normalizes current and legacy rows without allowing column metadata overrides', () => {
  const row = { $id: 'activity', $tableId: 'notifications', data: { recipientId: 'recipient', type: 'like', $id: 'wrong' } };
  assert.equal(normalizeAppwriteRow(row).recipientId, 'recipient');
  assert.equal(normalizeAppwriteRow(row).$id, 'activity');
  const legacy = { $id: 'activity', recipientId: 'recipient' };
  assert.equal(normalizeAppwriteRow(legacy), legacy);
});

test('nested notification create events reach push delivery instead of silently skipping', async () => {
  const originalFetch = globalThis.fetch;
  const oldEnv = Object.fromEntries(['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'FIREBASE_SERVICE_ACCOUNT_JSON'].map(key => [key, process.env[key]]));
  Object.assign(process.env, { APPWRITE_ENDPOINT: 'https://appwrite.test/v1', APPWRITE_PROJECT_ID: 'project', FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"firebase-project"}' });
  const requests = [];
  globalThis.fetch = async url => {
    requests.push(String(url));
    return { ok: true, text: async () => JSON.stringify({ rows: [] }) };
  };
  try {
    const result = await handler({
      req: { headers: { 'x-appwrite-trigger': 'event', 'x-appwrite-event': 'databases.roundup.tables.notifications.rows.activity.create', 'x-appwrite-key': 'test-key' }, bodyJson: { $id: 'activity', $tableId: 'notifications', data: { recipientId: 'recipient', type: 'like' } } },
      res: { json: (body, status = 200) => ({ body, status }) }, log: () => {}, error: () => {},
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.reason, 'No active device token.');
    assert.ok(requests.some(url => url.includes('/tables/push_tokens/rows')));
    assert.ok(!result.body.skipped);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
