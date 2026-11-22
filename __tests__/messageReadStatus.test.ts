import { isSentMessageSeen } from '../src/utils/messageReadStatus';

test('a room read cursor shows older outgoing messages as Seen without receipt rows', () => {
  const reads = new Set<string>();
  expect(isSentMessageSeen('me', 'me', 'old', '2026-11-01T10:00:00.000Z', '2026-11-01T10:01:00.000Z', reads)).toBe(true);
  expect(isSentMessageSeen('me', 'me', 'new', '2026-11-01T10:02:00.000Z', '2026-11-01T10:01:00.000Z', reads)).toBe(false);
  expect(isSentMessageSeen('other', 'me', 'incoming', '2026-11-01T10:00:00.000Z', '2026-11-01T10:01:00.000Z', reads)).toBe(false);
});

test('an explicit receipt remains authoritative if the room cursor is absent', () => {
  expect(isSentMessageSeen('me', 'me', 'sent', undefined, undefined, new Set(['sent']))).toBe(true);
  expect(isSentMessageSeen('me', 'me', 'sent', undefined, 'invalid', new Set())).toBe(false);
});
