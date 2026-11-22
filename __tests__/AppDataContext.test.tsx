import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';

jest.mock('../src/services/appwrite', () => ({ invalidateAppwriteTableReadCache: jest.fn() }));

jest.mock('../src/services/appwriteSocial', () => ({
  cacheProfileIdentity: jest.fn(),
  clearProfileIdentityCache: jest.fn(),
  clearSocialDataCache: jest.fn(),
  hydrateProfileIdentityCache: jest.fn(async () => undefined),
  loadProfileIdentitiesForUsers: jest.fn(async () => ({ profiles: [] })),
  loadSocialData: jest.fn(async () => ({
    currentUser: { $id: 'user-1', email: 'person@example.com', name: 'Person' },
    follows: [],
    profiles: [{ $id: 'user-1', avatarUrl: '', bio: '', name: 'Person', username: 'person' }],
  })),
  toggleAppwriteFollow: jest.fn(async () => true),
  updateAppwriteProfile: jest.fn(async () => undefined),
}));

jest.mock('../src/services/appwriteContent', () => ({
  getUnreadActivityCount: jest.fn(async () => undefined),
  invalidatePostPlayback: jest.fn(),
  listNotificationsPage: jest.fn(async () => ({ rows: [], nextCursor: undefined })),
  markAllNotificationsRead: jest.fn(async () => undefined),
  markNotificationRead: jest.fn(async () => undefined),
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(async () => ({ $id: 'user-1', email: 'person@example.com', name: 'Person' })),
  getRememberedUserId: jest.fn(async () => 'user-1'),
}));
jest.mock('../src/services/appwriteRealtime', () => ({
  realtimeEqual: jest.fn((attribute: string, values: string[]) => JSON.stringify({ method: 'equal', attribute, values })),
  realtimeOr: jest.fn((queries: string[]) => JSON.stringify({ method: 'or', values: queries.map(query => JSON.parse(query)) })),
  subscribeToProfileRows: jest.fn(() => () => undefined),
  subscribeToTableRows: jest.fn(() => () => undefined),
  subscribeToTableRowsMatching: jest.fn(() => () => undefined),
}));
jest.mock('../src/services/appwriteMediaAccess', () => ({ syncOwnedMediaAccessOnce: jest.fn(async () => undefined) }));
jest.mock('../src/services/pushNotifications', () => ({ registerPushTokenForCurrentUser: jest.fn(async () => undefined) }));
jest.mock('../src/navigation/navigationRef', () => ({ resumePushNavigationAfterAuthenticatedRefresh: jest.fn() }));
jest.mock('../src/services/offlineCache', () => ({
  clearOfflineCache: jest.fn(async () => undefined),
  readOfflineCache: jest.fn(async () => undefined),
  writeOfflineCache: jest.fn(async () => undefined),
}));
jest.mock('../src/services/postUploadQueue', () => ({ cleanupAbandonedPostUploadsForCurrentUser: jest.fn(async () => undefined) }));
jest.mock('../src/services/featureFlags', () => ({
  refreshFeatureFlags: jest.fn(async () => undefined),
  subscribeToFeatureFlagUpdates: jest.fn(() => () => undefined),
}));
jest.mock('../src/services/appwritePresence', () => ({ startAppPresence: jest.fn(() => () => undefined) }));
jest.mock('../src/services/foregroundNearbyPresence', () => ({
  syncForegroundNearbyPresence: jest.fn(async () => false),
}));

import { getUnreadActivityCount, listNotificationsPage, markAllNotificationsRead as markAllAppwriteNotificationsRead, markNotificationRead as markAppwriteNotificationRead } from '../src/services/appwriteContent';
import { subscribeToProfileRows, subscribeToTableRowsMatching } from '../src/services/appwriteRealtime';
import { readOfflineCache } from '../src/services/offlineCache';
import { AppDataProvider, useAppActions, useAppData, useAppProfile } from '../src/context/AppDataContext';
import { invalidateAppwriteTableReadCache } from '../src/services/appwrite';
import { loadSocialData } from '../src/services/appwriteSocial';

test('a push receipt invalidates the cached notification page before refreshing', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><React.Fragment /></AppDataProvider>); });
  jest.mocked(invalidateAppwriteTableReadCache).mockClear();
  await act(async () => { DeviceEventEmitter.emit('roundup:notification-received'); });
  expect(invalidateAppwriteTableReadCache).toHaveBeenCalledWith('notifications');
  await act(async () => renderer.unmount());
});

test('a late cached header cannot restore a previous profile after account reset', async () => {
  let finishCache!: (value: { avatar: string; bio: string; name: string; username: string }) => void;
  jest.mocked(readOfflineCache).mockReturnValueOnce(new Promise(resolve => { finishCache = resolve; }));
  let profile!: ReturnType<typeof useAppProfile>['profile'];
  let reset!: () => void;
  function Consumer() {
    profile = useAppProfile().profile;
    reset = useAppActions().resetAppData;
    return null;
  }

  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  await act(async () => { reset(); });
  await act(async () => { finishCache({ avatar: 'old-avatar', bio: '', name: 'Old account', username: 'old' }); });

  expect(profile).toEqual({ avatar: '', bio: '', name: '', username: '' });
  await act(async () => { renderer.unmount(); });
});

test('a late cached header cannot replace a profile already loaded from the server', async () => {
  let finishCache!: (value: { avatar: string; bio: string; name: string; username: string }) => void;
  jest.mocked(readOfflineCache).mockReturnValueOnce(new Promise(resolve => { finishCache = resolve; }));
  let profile!: ReturnType<typeof useAppProfile>['profile'];
  function Consumer() {
    profile = useAppProfile().profile;
    return null;
  }

  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(profile.name).toBe('Person');
  await act(async () => { finishCache({ avatar: 'old-avatar', bio: '', name: 'Old account', username: 'old' }); });
  expect(profile.name).toBe('Person');
  await act(async () => { renderer.unmount(); });
});

test('a notification refresh does not rerender action and profile consumers', async () => {
  let actionRenders = 0;
  let profileRenders = 0;
  let notificationRenders = 0;
  let reload: (() => Promise<void>) | undefined;

  function ActionsConsumer() {
    reload = useAppActions().reloadSocialData;
    actionRenders += 1;
    return null;
  }
  function ProfileConsumer() {
    useAppProfile();
    profileRenders += 1;
    return null;
  }
  function NotificationsConsumer() {
    useAppData().notifications;
    notificationRenders += 1;
    return null;
  }

  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <AppDataProvider>
        <ActionsConsumer />
        <ProfileConsumer />
        <NotificationsConsumer />
      </AppDataProvider>,
    );
  });
  const before = { actionRenders, profileRenders, notificationRenders };
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [{
      $id: 'notification-1',
      $createdAt: '2026-10-21T10:00:00.000Z',
      recipientId: 'user-1',
      type: 'like',
      text: 'Someone liked your post',
      read: false,
    }] as any,
    nextCursor: undefined,
  });
  await act(async () => { await reload?.(); });

  expect(notificationRenders).toBeGreaterThan(before.notificationRenders);
  expect(actionRenders).toBe(before.actionRenders);
  expect(profileRenders).toBe(before.profileRenders);
  const afterNewNotification = notificationRenders;
  await act(async () => { await reload?.(); });
  expect(notificationRenders).toBe(afterNewNotification);
  await act(async () => { renderer.unmount(); });
});

test('marking all notifications read preserves already-read row identity', async () => {
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [
      { $id: 'read-note', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'Read', read: true },
      { $id: 'unread-note', $createdAt: '2026-10-21T09:00:00.000Z', recipientId: 'user-1', type: 'comment', text: 'Unread', read: false },
    ] as any,
    nextCursor: undefined,
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  await act(async () => { await data.reloadSocialData(); });
  const previous = data.notifications;
  const markAll = data.markAllNotificationsRead;
  const markOne = data.markNotificationRead;
  const subscriptionsBeforeRead = jest.mocked(subscribeToProfileRows).mock.calls.length;
  await act(async () => { markAll(); });
  expect(data.notifications[0]).toBe(previous[0]);
  expect(data.notifications[1]).not.toBe(previous[1]);
  expect(data.notifications[1].unread).toBe(false);
  expect(data.markAllNotificationsRead).toBe(markAll);
  expect(data.markNotificationRead).toBe(markOne);
  expect(jest.mocked(subscribeToProfileRows).mock.calls.length).toBe(subscriptionsBeforeRead);
  expect(markAllAppwriteNotificationsRead).toHaveBeenCalledWith(['unread-note']);
  await act(async () => { renderer.unmount(); });
});

test('a stale Activity fetch cannot restore unread rows after mark-all', async () => {
  const stalePage = {
    rows: [{ $id: 'note-1', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'Liked your post', read: false }] as any,
    nextCursor: undefined,
  };
  jest.mocked(listNotificationsPage).mockResolvedValue(stalePage);
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(data.notifications[0].unread).toBe(true);
  let finishFetch!: (value: typeof stalePage) => void;
  jest.mocked(listNotificationsPage).mockImplementationOnce(() => new Promise(resolve => { finishFetch = resolve; }));
  let refresh!: Promise<void>;
  await act(async () => { refresh = data.reloadSocialData(); await Promise.resolve(); });
  await act(async () => { data.markAllNotificationsRead(); });
  await act(async () => { finishFetch(stalePage); await refresh; });
  expect(data.notifications[0].unread).toBe(false);
  expect(data.unreadNotificationCount).toBe(0);
  await act(async () => { renderer.unmount(); });
});

test('failed notification writes restore the unread badge without affecting other rows', async () => {
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [
      { $id: 'note-1', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'One', read: false },
      { $id: 'note-2', $createdAt: '2026-10-21T09:00:00.000Z', recipientId: 'user-1', type: 'comment', text: 'Two', read: false },
    ] as any,
    nextCursor: undefined,
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  jest.mocked(markAppwriteNotificationRead).mockRejectedValueOnce(new Error('Network unavailable'));
  await act(async () => { data.markNotificationRead('note-1'); });
  expect(data.unreadNotificationCount).toBe(2);
  expect(data.notifications.find(item => item.id === 'note-1')?.unread).toBe(true);

  jest.mocked(markAllAppwriteNotificationsRead).mockRejectedValueOnce(new Error('Server unavailable'));
  await act(async () => { data.markAllNotificationsRead(); });
  expect(data.unreadNotificationCount).toBe(2);
  expect(data.notifications.every(item => item.unread)).toBe(true);
  await act(async () => { renderer.unmount(); });
});

test('server can mark older unread notification pages even when loaded rows are already read', async () => {
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [{ $id: 'read-note', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'Read', read: true }] as any,
    nextCursor: 'read-note',
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(data.unreadNotificationCount).toBe(0);
  expect(data.notificationHasMore).toBe(true);
  await act(async () => { data.markAllNotificationsRead(); });
  expect(markAllAppwriteNotificationsRead).toHaveBeenCalledWith([]);
  await act(async () => { renderer.unmount(); });
});

test('Activity badge counts unread rows beyond the first page and rolls back failed mark-all', async () => {
  jest.mocked(getUnreadActivityCount).mockResolvedValueOnce(45);
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [{ $id: 'read-note', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'Read', read: true }] as any,
    nextCursor: 'read-note',
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(data.unreadNotificationCount).toBe(45);
  jest.mocked(markAllAppwriteNotificationsRead).mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { data.markAllNotificationsRead(); });
  expect(data.unreadNotificationCount).toBe(45);
  await act(async () => { renderer.unmount(); });
});

test('legacy mark-all keeps only older unread rows in the badge when exact recount is unavailable', async () => {
  jest.mocked(getUnreadActivityCount).mockResolvedValueOnce(3).mockResolvedValueOnce(undefined);
  jest.mocked(markAllAppwriteNotificationsRead).mockResolvedValueOnce('loaded');
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [{ $id: 'note-1', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'One', read: false }] as any,
    nextCursor: 'note-1',
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(data.unreadNotificationCount).toBe(3);
  await act(async () => { data.markAllNotificationsRead(); });
  expect(data.notifications[0].unread).toBe(false);
  expect(data.unreadNotificationCount).toBe(2);
  await act(async () => { renderer.unmount(); });
});

test('direct messages do not appear in Activity or its unread badge', async () => {
  jest.mocked(listNotificationsPage).mockResolvedValue({
    rows: [
      { $id: 'chat-note', $createdAt: '2026-10-21T11:00:00.000Z', recipientId: 'user-1', type: 'message', text: 'Sent you a message', read: false },
      { $id: 'like-note', $createdAt: '2026-10-21T10:00:00.000Z', recipientId: 'user-1', type: 'like', text: 'Liked your post', read: false },
    ] as any,
    nextCursor: undefined,
  });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() {
    data = useAppData();
    return null;
  }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  expect(data.notifications.map(item => item.id)).toEqual(['like-note']);
  expect(data.unreadNotificationCount).toBe(1);
  await act(async () => { renderer.unmount(); });
});

test('live activity and its badge do not wait for a stalled social graph request', async () => {
  jest.mocked(loadSocialData).mockImplementationOnce(() => new Promise(() => undefined));
  jest.mocked(getUnreadActivityCount).mockResolvedValue(1);
  jest.mocked(listNotificationsPage).mockResolvedValue({ rows: [{
    $id: 'live-comment', $createdAt: '2026-11-17T12:00:00Z', recipientId: 'user-1', actorId: 'peer', type: 'comment', text: 'A new comment', read: false,
  }], nextCursor: undefined });
  let data!: ReturnType<typeof useAppData>;
  function Consumer() { data = useAppData(); return null; }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  const socialCalls = jest.mocked(loadSocialData).mock.calls.length;
  await act(async () => {
    DeviceEventEmitter.emit('roundup:notification-received', { type: 'comment', recipientId: 'user-1' });
    await new Promise<void>(resolve => setTimeout(resolve, 150));
  });
  expect(data.notifications.map(item => item.id)).toContain('live-comment');
  expect(data.unreadNotificationCount).toBe(1);
  expect(jest.mocked(loadSocialData).mock.calls.length).toBe(socialCalls);
  await act(async () => renderer.unmount());
});

test('realtime inserts, reads and deletes update Activity immediately without waiting for HTTP', async () => {
  jest.mocked(listNotificationsPage).mockResolvedValue({ rows: [], nextCursor: undefined });
  jest.mocked(getUnreadActivityCount).mockResolvedValue(0);
  let data!: ReturnType<typeof useAppData>;
  function Consumer() { data = useAppData(); return null; }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppDataProvider><Consumer /></AppDataProvider>); });
  const calls = (subscribeToTableRowsMatching as jest.Mock).mock.calls;
  const callback = [...calls].reverse().find(call => call[0] === 'notifications')[2];
  // HTTP/profile work can hang; the row and badge must still be immediate.
  jest.mocked(listNotificationsPage).mockImplementationOnce(() => new Promise(() => undefined));
  const row = { $id: 'instant-row', recipientId: 'user-1', actorId: 'peer', type: 'new_post',
    text: 'just posted', read: false, $createdAt: '2026-11-17T12:00:00Z' };
  await act(async () => { callback(row, ['databases.roundup.tables.notifications.rows.instant-row.create']); });
  expect(data.notifications.map(item => item.id)).toContain(row.$id);
  expect(data.unreadNotificationCount).toBe(1);
  await act(async () => { callback(row, ['databases.roundup.tables.notifications.rows.instant-row.create']); });
  expect(data.unreadNotificationCount).toBe(1);
  await act(async () => { callback({ ...row, read: true }, ['databases.roundup.tables.notifications.rows.instant-row.update']); });
  expect(data.notifications[0].unread).toBe(false);
  expect(data.unreadNotificationCount).toBe(0);
  await act(async () => { callback(row, ['databases.roundup.tables.notifications.rows.instant-row.delete']); });
  expect(data.notifications).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
  // A late event from the previous account cannot repopulate reset state.
});
