import { normalizeAppwriteRow } from '../src/utils/appwriteRow';

test('exposes message and conversation columns from current API envelopes', () => {
  expect(normalizeAppwriteRow({ $id: 'message', $tableId: 'messages', data: { roomId: 'room', senderId: 'sender', text: 'Hello' } }))
    .toMatchObject({ $id: 'message', roomId: 'room', senderId: 'sender', text: 'Hello' });
  expect(normalizeAppwriteRow({ $id: 'room', $tableId: 'conversations', data: { participantA: 'sender', participantB: 'recipient' } }))
    .toMatchObject({ $id: 'room', participantA: 'sender', participantB: 'recipient' });
});

test('keeps legacy rows unchanged and preserves trusted row metadata', () => {
  const flat = { $id: 'message', roomId: 'room', text: 'Hello' };
  expect(normalizeAppwriteRow(flat)).toBe(flat);
  expect(normalizeAppwriteRow(undefined)).toBeUndefined();
  expect(normalizeAppwriteRow({ $id: 'real', $tableId: 'messages', data: { $id: 'wrong' } }).$id).toBe('real');
});
