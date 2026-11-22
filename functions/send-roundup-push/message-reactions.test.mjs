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

async function run(userId, emoji, fetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'toggle_message_reaction', messageId: 'msg_1', emoji },
        headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('only room participants can react to a message', async () => {
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/messages/rows/msg_1')) return response({ roomId: 'room_1' });
    if (path.endsWith('/conversations/rows/room_1')) return response({ participantA: 'first', participantB: 'second' });
    throw new Error(`Unexpected request ${path}`);
  };
  assert.equal((await run('outsider', '❤️', fetch)).status, 403);
  assert.equal((await run('first', 'invalid', fetch)).status, 400);
});

test('reaction rows are private to both room participants and can be toggled off', async () => {
  let existing = false;
  let created;
  let deleted = false;
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/messages/rows/msg_1')) return response({ roomId: 'room_1' });
    if (path.endsWith('/conversations/rows/room_1')) return response({ participantA: 'first', participantB: 'second' });
    if (path.includes('/message_reactions/rows/') && init.method === 'DELETE') {
      deleted = true;
      return response({});
    }
    if (path.includes('/message_reactions/rows/') && init.method !== 'POST') {
      return existing ? response({ emoji: '❤️' }) : response({}, 404);
    }
    if (path.endsWith('/message_reactions/rows') && init.method === 'POST') {
      created = JSON.parse(init.body);
      existing = true;
      return response(created.data, 201);
    }
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  assert.equal((await run('first', '❤️', fetch)).body.emoji, '❤️');
  assert.deepEqual(created.permissions, ['read("user:first")', 'read("user:second")']);
  assert.equal((await run('first', '❤️', fetch)).body.emoji, null);
  assert.equal(deleted, true);
});
