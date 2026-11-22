import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
process.env.APPWRITE_MEDIA_BUCKET_ID = 'media';

const { default: handle } = await import('./index.js');

const response = (value, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(value),
});

async function run(userId, folder, fetch) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    return await handle({
      req: {
        bodyJson: { action: 'set_conversation_folder', conversationId: 'room_1', folder },
        headers: { 'x-appwrite-user-id': userId, 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('only a room participant can move their own conversation folder', async () => {
  const patches = [];
  const fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/conversations/rows/room_1')) {
      if (init.method === 'PATCH') {
        patches.push(JSON.parse(init.body).data);
        return response({});
      }
      return response({ participantA: 'first', participantB: 'second', participantAFolder: 'chats', participantBFolder: 'requests' });
    }
    throw new Error(`Unexpected path: ${path}`);
  };
  assert.equal((await run('outsider', 'archived', fetch)).status, 404);
  assert.deepEqual(patches, []);
  assert.deepEqual((await run('second', 'chats', fetch)).body, { folder: 'chats' });
  assert.deepEqual(patches, [{ participantBFolder: 'chats' }]);
  assert.deepEqual((await run('first', 'archived', fetch)).body, { folder: 'archived' });
  assert.deepEqual(patches[1], { participantAFolder: 'archived' });
  assert.equal((await run('first', 'requests', fetch)).status, 400);
});

test('first inbound message from a non-followed sender enters Requests', async () => {
  const originalFetch = globalThis.fetch;
  let createdConversation;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/profiles/rows/recipient')) return response({ $id: 'recipient' });
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (path.endsWith('/conversations/rows') && init.method === 'POST') {
      createdConversation = JSON.parse(init.body).data;
      return response({ $id: 'room_1', ...createdConversation }, 201);
    }
    if (path.endsWith('/messages/rows') && init.method === 'POST') {
      return response({ $id: 'message_1', $createdAt: '2026-10-20T10:00:00.000Z' }, 201);
    }
    if (path.endsWith('/notifications/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/conversations/rows/room_1') && init.method === 'PATCH') return response({});
    if (url.search && path.endsWith('/rows')) return response({ rows: [] });
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  try {
    const result = await handle({
      req: {
        bodyJson: { action: 'send_direct_message', recipientId: 'recipient', text: 'Hi', requestId: 'request_1' },
        headers: { 'x-appwrite-user-id': 'sender', 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(createdConversation.participantAFolder, 'chats');
    assert.equal(createdConversation.participantBFolder, 'requests');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const [readAt, expectedPatches] of [
  ['2026-10-20T10:00:01.000Z', [{ read: true }]],
  ['2026-10-20T09:59:59.000Z', []],
]) test(`message notification respects recipient read time ${readAt}`, async () => {
  const originalFetch = globalThis.fetch;
  const notificationPatches = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/profiles/rows/recipient')) return response({ $id: 'recipient' });
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (path.endsWith('/conversations/rows') && url.search) return response({ rows: [{
      $id: 'room_1', participantA: 'sender', participantB: 'recipient',
      participantAFolder: 'chats', participantBFolder: 'chats',
    }] });
    if (path.endsWith('/messages/rows') && init.method === 'POST') {
      return response({ $id: 'message_1', $createdAt: '2026-10-20T10:00:00.000Z' }, 201);
    }
    if (path.endsWith('/conversations/rows/room_1') && init.method === 'PATCH') return response({});
    if (path.endsWith('/notifications/rows') && init.method === 'POST') {
      assert.equal(JSON.parse(init.body).data.read, false);
      return response({}, 201);
    }
    if (path.endsWith('/conversations/rows/room_1') && init.method === 'GET') {
      return response({ participantAReadAt: '', participantBReadAt: readAt });
    }
    if (path.includes('/notifications/rows/') && init.method === 'PATCH') {
      notificationPatches.push(JSON.parse(init.body).data);
      return response({});
    }
    if (url.search && path.endsWith('/rows')) return response({ rows: [] });
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  try {
    const result = await handle({
      req: {
        bodyJson: { action: 'send_direct_message', recipientId: 'recipient', text: 'Hi', requestId: 'read_race_1' },
        headers: { 'x-appwrite-user-id': 'sender', 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.deepEqual(notificationPatches, expectedPatches);
  } finally { globalThis.fetch = originalFetch; }
});

test('grouped chat media is one message and grants recipient access to every owned file', async () => {
  const originalFetch = globalThis.fetch;
  const updatedFiles = [];
  const createdMessages = [];
  const updatedConversations = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/profiles/rows/recipient')) return response({ $id: 'recipient' });
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (/\/storage\/buckets\/media\/files\/(first|second)$/.test(path)) {
      if (init.method === 'PUT') { updatedFiles.push(path.split('/').at(-1)); return response({}); }
      return response({ $permissions: ['update("user:sender")'] });
    }
    if (path.endsWith('/conversations/rows') && url.search) return response({ rows: [{ $id: 'room_1', participantA: 'sender', participantB: 'recipient' }] });
    if (path.endsWith('/messages/rows') && init.method === 'POST') {
      createdMessages.push(JSON.parse(init.body).data);
      return response({ $id: 'message_1', $createdAt: '2026-10-20T10:00:00.000Z' }, 201);
    }
    if (path.endsWith('/conversations/rows/room_1') && init.method === 'PATCH') {
      updatedConversations.push(JSON.parse(init.body).data);
      return response({});
    }
    if (path.endsWith('/notifications/rows') && init.method === 'POST') return response({});
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  try {
    const base = 'https://appwrite.test/v1/storage/buckets/media/files/';
    const urls = [`${base}first/view?project=project`, `${base}second/view?project=project`];
    const result = await handle({
      req: { bodyJson: { action: 'send_direct_message', recipientId: 'recipient', text: '', mediaUrl: urls[0], mediaUrls: urls, mediaTypes: ['image', 'video'], requestId: 'group_1' }, headers: { 'x-appwrite-user-id': 'sender', 'x-appwrite-key': 'runtime-key' } },
      res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {},
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(createdMessages.length, 1);
    assert.equal(createdMessages[0].text, '[roundup-media:first.i,second.v]');
    assert.deepEqual(updatedFiles.sort(), ['first', 'second']);
    assert.equal(updatedConversations[0].lastMessage, 'Sent 1 photo and 1 video');
  } finally { globalThis.fetch = originalFetch; }
});

test('a message from either participant uses the same legacy conversation', async () => {
  const originalFetch = globalThis.fetch;
  const roomIds = [];
  const errors = [];
  const queriesSeen = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    const path = url.pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/profiles/rows/alice') || path.endsWith('/profiles/rows/bob')) return response({ $id: path.split('/').at(-1) });
    if (path.endsWith('/conversations/rows') && url.search) {
      const queries = url.searchParams.getAll('queries[]');
      queriesSeen.push(queries);
      const outgoing = queries.some(query => {
        const parsed = JSON.parse(query);
        return parsed.attribute === 'participantA' && parsed.values?.[0] === 'alice';
      });
      return response({ rows: [outgoing
        ? { $id: 'room_first', $createdAt: '2026-07-20T00:00:00.000Z', participantA: 'alice', participantB: 'bob' }
        : { $id: 'room_second', $createdAt: '2026-07-25T00:00:00.000Z', participantA: 'bob', participantB: 'alice' }] });
    }
    if (path.endsWith('/messages/rows') && init.method === 'POST') {
      roomIds.push(JSON.parse(init.body).data.roomId);
      return response({ $id: `message_${roomIds.length}`, $createdAt: '2026-11-03T10:00:00.000Z' }, 201);
    }
    if (path.endsWith('/messages/rows/') && init.method === 'GET') return response({}, 404);
    if (path.endsWith('/conversations/rows/room_first') && init.method === 'PATCH') return response({});
    if (path.endsWith('/notifications/rows') && init.method === 'POST') return response({});
    if (url.search && path.endsWith('/rows')) return response({ rows: [] });
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  try {
    for (const [sender, recipient] of [['alice', 'bob'], ['bob', 'alice']]) {
      const result = await handle({
        req: { bodyJson: { action: 'send_direct_message', recipientId: recipient, text: 'Hi', requestId: `request_${sender}` }, headers: { 'x-appwrite-user-id': sender, 'x-appwrite-key': 'runtime-key' } },
        res: { json: (body, status = 200) => ({ body, status }) },
        log() {}, error(...args) { errors.push(args); },
      });
      assert.equal(result.status, 200, JSON.stringify({ result, errors, queriesSeen }));
    }
    assert.deepEqual(roomIds, ['room_first', 'room_first']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
