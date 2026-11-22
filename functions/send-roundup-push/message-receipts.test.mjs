import assert from 'node:assert/strict';
import test from 'node:test';
import handle from './index.js';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';

const response = (body, status = 200) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

async function run(action, { actor = 'recipient', messages = [], ids = ['message_1'] } = {}) {
  const original = globalThis.fetch;
  const writes = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    if (path.includes('/rate_limits/rows/') && !init.method) return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (init.method === 'PATCH' || init.method === 'POST') {
      writes.push({ path, ...JSON.parse(init.body) });
      return response({});
    }
    if (path.endsWith('/conversations/rows/room_1')) return response({ $id: 'room_1', participantA: 'sender', participantB: 'recipient' });
    if (path.endsWith('/messages/rows')) return response({ rows: messages });
    if (path.endsWith('/message_reads/rows') || path.endsWith('/notifications/rows')) return response({ rows: [] });
    throw new Error(`Unexpected request: ${path}`);
  };
  try {
    const result = await handle({ req: { headers: { 'x-appwrite-user-id': actor, 'x-appwrite-key': 'test-runtime-key' },
      bodyJson: { action, messageIds: ids, roomId: 'room_1' } },
      res: { json: (body, status = 200) => ({ body, status }) }, log() {}, error() {} });
    return { ...result, writes };
  } finally { globalThis.fetch = original; }
}

const message = { $id: 'message_1', roomId: 'room_1', senderId: 'sender' };

test('recipient device acknowledgement records delivery but never seen', async () => {
  const result = await run('acknowledge_message_delivery', { messages: [message] });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.acknowledgedIds, ['message_1']);
  assert.equal(result.writes.length, 1);
  assert.ok(result.writes[0].data.deliveredAt);
  assert.equal(result.writes[0].data.readAt, undefined);
});

test('sender and unrelated account cannot forge Received', async () => {
  for (const actor of ['sender', 'outsider']) {
    const result = await run('acknowledge_message_delivery', { actor, messages: [message] });
    assert.equal(result.status, 403);
    assert.deepEqual(result.writes, []);
  }
});

test('duplicate delivery preserves the original acknowledgement without another write', async () => {
  const result = await run('acknowledge_message_delivery', { messages: [{ ...message, deliveredAt: '2026-11-17T06:00:00.000Z' }] });
  assert.equal(result.status, 200);
  assert.deepEqual(result.writes, []);
});

test('an invalid delivery batch cannot partially update a valid message', async () => {
  const result = await run('acknowledge_message_delivery', { messages: [message], ids: ['message_1', 'missing'] });
  assert.equal(result.status, 403);
  assert.deepEqual(result.writes, []);
});

test('visible-message reads create exact receipts without advancing the whole-room cursor', async () => {
  const result = await run('mark_room_messages_read', { messages: [message] });
  assert.equal(result.status, 200);
  assert.equal(result.body.created, 1);
  assert.equal(result.writes.some(write => write.path.includes('/conversations/')), false);
  const reads = result.writes.filter(write => write.path.endsWith('/message_reads/rows'));
  assert.equal(reads.length, 1);
  assert.equal(reads[0].data.messageId, 'message_1');
  assert.equal(reads[0].data.userId, 'recipient');
  assert.ok(reads[0].data.readAt);
});

test('explicit notification Mark as read can still advance the room cursor', async () => {
  const result = await run('mark_room_messages_read', { ids: [] });
  assert.equal(result.status, 200);
  assert.ok(result.writes.find(write => write.path.endsWith('/conversations/rows/room_1')).data.participantBReadAt);
});
