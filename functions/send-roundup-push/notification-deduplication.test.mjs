import assert from 'node:assert/strict';
import test from 'node:test';
import { createPushNotification } from './index.js';

const base = { endpoint: 'https://appwrite.test/v1', projectId: 'test', functionKey: 'test', recipientId: 'recipient', actorId: 'actor', type: 'follow', text: 'started following you' };

test('repeat follow and like notifications have one row without resetting read state', async () => {
  const original = globalThis.fetch;
  const rows = new Map();
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.method, 'POST');
    const row = JSON.parse(init.body);
    const duplicate = rows.has(row.rowId);
    if (!duplicate) rows.set(row.rowId, { ...row, data: { ...row.data, read: true } });
    return { ok: !duplicate, status: duplicate ? 409 : 201, text: async () => JSON.stringify({ message: 'duplicate' }) };
  };
  try {
    await Promise.all(Array.from({ length: 4 }, () => createPushNotification(base)));
    assert.equal(rows.size, 1);
    await createPushNotification({ ...base, type: 'like', resourceId: 'post-one' });
    await createPushNotification({ ...base, type: 'like', resourceId: 'post-one' });
    assert.equal(rows.size, 2);
    assert.ok([...rows.values()].every(row => row.data.read));
  } finally { globalThis.fetch = original; }
});

test('different actors, posts and comments still create distinct activity', async () => {
  const original = globalThis.fetch;
  const ids = new Set();
  globalThis.fetch = async (_url, init) => {
    ids.add(JSON.parse(init.body).rowId);
    return { ok: true, status: 201, text: async () => '{}' };
  };
  try {
    for (const event of [base, { ...base, actorId: 'other' },
      { ...base, type: 'comment', resourceId: 'post', commentId: 'first' },
      { ...base, type: 'comment', resourceId: 'post', commentId: 'second' }]) {
      await createPushNotification(event);
    }
    assert.equal(ids.size, 4);
  } finally { globalThis.fetch = original; }
});

test('unexpected notification write errors are not silently treated as duplicates', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => '{"message":"offline"}' });
  try { await assert.rejects(createPushNotification(base), /offline/); }
  finally { globalThis.fetch = original; }
});

test('repeat actions reset next day while comment retries keep their identity', async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const ids = [];
  let now = 100 * 86_400_000;
  Date.now = () => now;
  globalThis.fetch = async (_url, init) => {
    ids.push(JSON.parse(init.body).rowId);
    return { ok: true, status: 201, text: async () => '{}' };
  };
  try {
    await createPushNotification(base);
    const comment = { ...base, type: 'comment', resourceId: 'post', commentId: 'comment' };
    await createPushNotification(comment);
    now += 86_400_000;
    await createPushNotification(base);
    await createPushNotification(comment);
    const newPost = { ...base, type: 'new_post', resourceId: 'new-post' };
    await createPushNotification(newPost);
    now += 86_400_000;
    await createPushNotification(newPost);
    assert.notEqual(ids[0], ids[2]);
    assert.equal(ids[1], ids[3]);
    assert.equal(ids[4], ids[5]);
  } finally { globalThis.fetch = originalFetch; Date.now = originalNow; }
});
