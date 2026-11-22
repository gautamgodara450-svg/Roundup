const mockUser = jest.fn();
const mockNotificationUserId = jest.fn();
const mockPreview = jest.fn(async (_url: string): Promise<{ uri: string; dispose: () => Promise<void> } | undefined> => undefined);
jest.mock('../src/services/pushNotificationPreview', () => ({ loadPushNotificationPreview: (url: string) => mockPreview(url) }));
jest.mock('@react-native-firebase/app', () => ({ getApp: jest.fn() }));
jest.mock('@react-native-firebase/messaging', () => ({}));
jest.mock('@notifee/react-native', () => ({
  __esModule: true,
  default: { createChannel: jest.fn(async () => 'channel'), displayNotification: jest.fn(async () => 'alert'), getDisplayedNotifications: jest.fn(async () => []), cancelNotification: jest.fn(), cancelAllNotifications: jest.fn(async () => undefined) },
  AndroidImportance: { HIGH: 4 }, AndroidStyle: { MESSAGING: 3 }, AndroidCategory: { MESSAGE: 'msg', SOCIAL: 'social' }, AndroidVisibility: { PRIVATE: 0 }, EventType: { PRESS: 1, ACTION_PRESS: 2 },
}));
jest.mock('../src/services/appwrite', () => ({ executeAppwriteFunction: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: () => mockUser(),
  getLocalNotificationUserId: () => mockNotificationUserId(),
  getAuthGeneration: () => 0,
}));
jest.mock('../src/navigation/navigationRef', () => ({ openPushTarget: jest.fn() }));
jest.mock('../src/config/environment', () => ({ appConfig: { appwriteMessageFunctionId: 'push-function' } }));
import notifee from '@notifee/react-native';
import { Platform } from 'react-native';
import { displayPushNotification, handleBackgroundPushMessage } from '../src/services/pushNotifications';

const data = { type: 'message', actorId: 'friend', recipientId: 'me', resourceId: 'room-1', notificationId: 'alert-1', body: 'A new message' };
beforeEach(() => { Platform.OS = 'android'; jest.clearAllMocks(); mockPreview.mockResolvedValue(undefined); (notifee.displayNotification as jest.Mock).mockResolvedValue('alert'); mockUser.mockResolvedValue({ $id: 'me' }); mockNotificationUserId.mockResolvedValue('me'); });

test('post activity uses a compact thumbnail without a big-picture banner', async () => {
  const dispose = jest.fn(async () => undefined);
  mockPreview.mockResolvedValueOnce({ uri: 'file:///preview.jpg', dispose });
  (notifee.getDisplayedNotifications as jest.Mock).mockResolvedValueOnce([{ id: 'alert-1', notification: { id: 'alert-1' } }]);
  await displayPushNotification({ data: { ...data, type: 'new_post', postPreviewUrl: 'https://images.test/post.jpg' }, fcmOptions: {} });
  await new Promise<void>(resolve => setImmediate(resolve));
  const notification = (notifee.displayNotification as jest.Mock).mock.calls[1][0];
  expect(notification.android.largeIcon).toBe('file:///preview.jpg');
  expect(notification.android.onlyAlertOnce).toBe(true);
  expect(notification.android.style).toBeUndefined();
  expect(dispose).toHaveBeenCalled();
});

test('chat keeps its default app icon even if a thumbnail is included', async () => {
  await displayPushNotification({ data: { ...data, postPreviewUrl: 'https://images.test/post.jpg' }, fcmOptions: {} });
  expect((notifee.displayNotification as jest.Mock).mock.calls[0][0].android).not.toHaveProperty('largeIcon');
  expect(mockPreview).not.toHaveBeenCalled();
});

test('a failed post thumbnail keeps the already-displayed text alert', async () => {
  await displayPushNotification({ data: { ...data, type: 'like', postPreviewUrl: 'https://images.test/post.jpg' }, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalledTimes(1);
  const fallback = (notifee.displayNotification as jest.Mock).mock.calls[0][0];
  expect(fallback.id).toBe('alert-1');
  expect(fallback.android).not.toHaveProperty('largeIcon');
});

test('a dismissed alert is never resurrected by a slow thumbnail', async () => {
  const dispose = jest.fn(async () => undefined);
  mockPreview.mockResolvedValueOnce({ uri: 'file:///preview.jpg', dispose });
  await displayPushNotification({ data: { ...data, type: 'like', postPreviewUrl: 'https://images.test/post.jpg' }, fcmOptions: {} });
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(notifee.displayNotification).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalled();
});

test('notification display never waits for an account API request', async () => {
  mockUser.mockRejectedValue(new Error('Backend unavailable'));
  await displayPushNotification({ data, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalled();
  expect(mockUser).not.toHaveBeenCalled();
});

test('signed-out devices do not show account notifications', async () => {
  mockNotificationUserId.mockResolvedValueOnce(undefined);
  await displayPushNotification({ data, fcmOptions: {} });
  expect(notifee.displayNotification).not.toHaveBeenCalled();
});
test('background data-only chat pushes have Reply and Mark as read', async () => {
  await handleBackgroundPushMessage({ data, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({
    id: 'chat-me-room-1', body: 'A new message',
    android: expect.objectContaining({ actions: [
      expect.objectContaining({ title: 'Reply', input: expect.any(Object) }),
      expect.objectContaining({ title: 'Mark as read' }),
    ] }),
    ios: expect.objectContaining({ categoryId: 'roundup-chat' }),
  }));
});

test('message person icons are string URIs, never bundled numeric/object assets', async () => {
  await displayPushNotification({ data, fcmOptions: {} });
  const notification = (notifee.displayNotification as jest.Mock).mock.calls[0][0];
  const person = notification.android.style.messages[0].person;
  expect(person.icon === undefined || typeof person.icon === 'string').toBe(true);
  expect(notification.android.sound).toBe('default');
  expect(notification.android.channelId).toBe('roundup-messages-v1');
});

test('social alerts omit unsupported undefined iOS category and sound fields', async () => {
  await displayPushNotification({ data: { ...data, type: 'like', soundEnabled: 'false' }, fcmOptions: {} });
  const notification = (notifee.displayNotification as jest.Mock).mock.calls[0][0];
  expect(notification.ios).not.toHaveProperty('categoryId');
  expect(notification.ios).not.toHaveProperty('sound');
});

test('message notifications use only the app icon even with an actor photo in the payload', async () => {
  await displayPushNotification({ data: { ...data, actorAvatarUrl: 'https://avatars.test/alice' }, fcmOptions: {} });
  const notification = (notifee.displayNotification as jest.Mock).mock.calls[0][0];
  expect(notification.android.smallIcon).toBe('ic_roundup_notification');
  expect(notification.android).not.toHaveProperty('largeIcon');
  expect(notification.android.style.messages[0].person).not.toHaveProperty('icon');
  expect(notification.android.onlyAlertOnce).toBe(false);
});
test('background OS notification payload is not displayed twice', async () => {
  await handleBackgroundPushMessage({ data, fcmOptions: {}, notification: { title: 'Roundup' } });
  expect(notifee.displayNotification).not.toHaveBeenCalled();
});
test('non-chat notifications have no message actions', async () => {
  await displayPushNotification({ data: { ...data, type: 'like' }, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({ android: expect.objectContaining({ actions: undefined }) }));
});
test('delayed notifications for another account are dropped', async () => {
  await displayPushNotification({ data: { ...data, recipientId: 'old-account' }, fcmOptions: {} });
  expect(notifee.displayNotification).not.toHaveBeenCalled();
});
test('silent preference uses the silent channel', async () => {
  await displayPushNotification({ data: { ...data, soundEnabled: 'false' }, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({ android: expect.objectContaining({ channelId: 'roundup-messages-silent-v1', sound: undefined }) }));
});

test('a chat notification expands recent messages without creating another card', async () => {
  (notifee.getDisplayedNotifications as jest.Mock).mockResolvedValueOnce([{
    id: 'chat-me-room-1', notification: { data: { ...data, notificationId: 'earlier' }, android: { style: {
      type: 3, messages: [{ text: 'Earlier message', timestamp: 100, person: { name: 'Friend' } }],
    } } },
  }]);
  await displayPushNotification({ data: { ...data, title: 'Friend' }, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenCalledWith(expect.objectContaining({
    id: 'chat-me-room-1', android: expect.objectContaining({ style: expect.objectContaining({
      type: 3, messages: [expect.objectContaining({ text: 'Earlier message' }), expect.objectContaining({ text: 'A new message' })],
    }) }),
  }));
});

test('redelivery of the same chat push does not alert twice', async () => {
  (notifee.getDisplayedNotifications as jest.Mock).mockResolvedValueOnce([{
    id: 'chat-me-room-1', notification: { data },
  }]);
  await displayPushNotification({ data, fcmOptions: {} });
  expect(notifee.displayNotification).not.toHaveBeenCalled();
});

test('activity keeps actor name but does not attach or download an avatar', async () => {
  const activity = { ...data, type: 'new_post', actorName: 'alice', actorAvatarUrl: 'https://avatars.test/alice' };
  await displayPushNotification({ data: activity, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenNthCalledWith(1, expect.objectContaining({ title: 'alice', id: 'alert-1' }));
  expect(notifee.displayNotification).toHaveBeenCalledTimes(1);
  expect((notifee.displayNotification as jest.Mock).mock.calls[0][0].android).not.toHaveProperty('largeIcon');
});

test('old message-history avatars are removed on the next notification', async () => {
  (notifee.getDisplayedNotifications as jest.Mock).mockResolvedValueOnce([{ id: 'chat-me-room-1', notification: {
    data: { ...data, notificationId: 'old' }, android: { style: { type: 3, messages: [
      { text: 'Earlier', timestamp: 1, person: { id: 'friend', name: 'alice', icon: 'file:///photo.png' } },
    ] } },
  } }]);
  await displayPushNotification({ data, fcmOptions: {} });
  expect(notifee.displayNotification).toHaveBeenLastCalledWith(expect.objectContaining({ android: expect.objectContaining({
    style: expect.objectContaining({ messages: [
      expect.objectContaining({ person: { id: 'friend', name: 'alice' } }),
      expect.objectContaining({ person: { id: 'friend', name: 'Roundup' } }),
    ] }),
  }) }));
});
