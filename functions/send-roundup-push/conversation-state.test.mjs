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

async function run(operation, ids, fetch) {
  const original = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'update_conversation_state', operation, conversationIds: ids },
        headers: { 'x-appwrite-user-id': 'first', 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = original;
  }
}

test('rejects a mixed batch before changing any conversation', async () => {
  const patches = [];
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/conversations/rows/room_1')) {
      if (init.method === 'PATCH') patches.push(JSON.parse(init.body).data);
      return response({ $id: 'room_1', participantA: 'first', participantB: 'second' });
    }
    if (path.endsWith('/conversations/rows/room_2')) return response({ $id: 'room_2', participantA: 'other', participantB: 'second' });
    throw new Error(`Unexpected request ${path}`);
  };
  assert.equal((await run('archive', ['room_1', 'room_2'], fetch)).status, 404);
  assert.deepEqual(patches, []);
});

test('mute and archive change only the caller participant fields', async () => {
  const patches = [];
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/conversations/rows/room_1')) {
      if (init.method === 'PATCH') patches.push(JSON.parse(init.body).data);
      return response({ $id: 'room_1', participantA: 'first', participantB: 'second' });
    }
    throw new Error(`Unexpected request ${path}`);
  };
  assert.deepEqual((await run('mute', ['room_1'], fetch)).body, { updatedIds: ['room_1'] });
  assert.deepEqual((await run('archive', ['room_1'], fetch)).body, { updatedIds: ['room_1'] });
  assert.deepEqual(patches, [{ participantAMuted: true }, { participantAFolder: 'archived' }]);
});

test('delete records only the caller cutoff and clears only their message alerts', async () => {
  const patches = [];
  const removed = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/conversations/rows/room_1')) {
      if (init.method === 'PATCH') patches.push(JSON.parse(init.body).data);
      return response({ $id: 'room_1', participantA: 'first', participantB: 'second' });
    }
    if (path.endsWith('/notifications/rows')) {
      assert.match(decodeURIComponent(url.search), /recipientId/);
      assert.match(decodeURIComponent(url.search), /first/);
      return response({ rows: [{ $id: 'alert_1' }] });
    }
    if (path.endsWith('/notifications/rows/alert_1') && init.method === 'DELETE') {
      removed.push('alert_1');
      return response({});
    }
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  // The mocked query returns its alert only once, matching a deletion.
  let listed = false;
  const onceFetch = async (input, init) => {
    if (new URL(input).pathname.endsWith('/notifications/rows')) {
      if (listed) return response({ rows: [] });
      listed = true;
    }
    return fetch(input, init);
  };
  assert.deepEqual((await run('delete', ['room_1'], onceFetch)).body, { updatedIds: ['room_1'] });
  assert.equal(patches.length, 1);
  assert.equal(typeof patches[0].participantADeletedAt, 'string');
  assert.equal(patches[0].participantAReadAt, patches[0].participantADeletedAt);
  assert.equal(patches[0].participantAFolder, 'chats');
  assert.equal('participantBDeletedAt' in patches[0], false);
  assert.deepEqual(removed, ['alert_1']);
});
