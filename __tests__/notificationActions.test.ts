const mockExecute = jest.fn();
const mockUser = jest.fn();
jest.mock('../src/services/appwrite', () => ({ executeAppwriteFunction: (...args: unknown[]) => mockExecute(...args) }));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: () => mockUser() }));
jest.mock('../src/config/environment', () => ({ appConfig: { appwriteMessageFunctionId: 'push-function' } }));
jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: { cancelNotification: jest.fn(async () => undefined), displayNotification: jest.fn(async () => undefined), getDisplayedNotifications: jest.fn(async () => []) },
  EventType: { PRESS: 1, ACTION_PRESS: 2 },
}));
import notifee, { EventType, type Event } from '@notifee/react-native';
import { handleNotificationAction, READ_ACTION, REPLY_ACTION } from '../src/services/notificationActions';

const event = (action = READ_ACTION, input?: string): Event => ({
  type: EventType.ACTION_PRESS,
  detail: { pressAction: { id: action }, input, notification: {
    id: 'alert-1', data: { type: 'message', recipientId: 'me', actorId: 'friend', resourceId: 'room-1', notificationId: 'alert-1' },
  } },
});
beforeEach(() => { jest.clearAllMocks(); mockUser.mockResolvedValue({ $id: 'me' }); mockExecute.mockResolvedValue({}); });

test('mark as read updates the authenticated conversation then removes the alert', async () => {
  expect(await handleNotificationAction(event())).toBe(true);
  expect(mockExecute).toHaveBeenCalledWith('push-function', { action: 'mark_room_messages_read', roomId: 'room-1', messageIds: [] });
  expect(notifee.cancelNotification).toHaveBeenCalledWith('alert-1');
});
test('reply sends to the sender and then marks the room read', async () => {
  await handleNotificationAction(event(REPLY_ACTION, ' Hello '));
  expect(mockExecute.mock.calls[0][1]).toMatchObject({ action: 'send_direct_message', recipientId: 'friend', text: 'Hello' });
  expect(mockExecute.mock.calls[1][1].action).toBe('mark_room_messages_read');
});
test('stale account notifications cannot send or mark another account read', async () => {
  mockUser.mockResolvedValue({ $id: 'someone-else' });
  await handleNotificationAction(event(REPLY_ACTION, 'Hello'));
  expect(mockExecute).not.toHaveBeenCalled();
  expect(notifee.cancelNotification).toHaveBeenCalled();
});
test('empty replies and non-action taps do not send', async () => {
  await handleNotificationAction(event(REPLY_ACTION, ' '));
  expect(await handleNotificationAction({ ...event(), type: EventType.PRESS })).toBe(false);
  expect(mockExecute).not.toHaveBeenCalled();
});
test('failed actions keep an actionable alert instead of claiming success', async () => {
  mockExecute.mockRejectedValue(new Error('offline'));
  await handleNotificationAction(event(REPLY_ACTION, 'Hello'));
  expect(notifee.cancelNotification).not.toHaveBeenCalled();
  expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({ id: 'alert-1', body: expect.stringContaining('try again') }));
});
test('duplicate reply callbacks share one request and retries keep the same idempotency key', async () => {
  await Promise.all([handleNotificationAction(event(REPLY_ACTION, 'Hi')), handleNotificationAction(event(REPLY_ACTION, 'Hi'))]);
  const first = mockExecute.mock.calls.filter(call => call[1].action === 'send_direct_message');
  expect(first).toHaveLength(1);
  await handleNotificationAction(event(REPLY_ACTION, 'Hi'));
  const sends = mockExecute.mock.calls.filter(call => call[1].action === 'send_direct_message');
  expect(sends[0][1].requestId).toBe(sends[1][1].requestId);
});
