import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter, Text } from 'react-native';

const mockGetUnread = jest.fn();
const mockListConversations = jest.fn();
const mockGetCurrentUser = jest.fn();
let mockAuthGeneration = 0;
jest.mock('../src/services/appwrite', () => ({ invalidateAppwriteTableReadCache: jest.fn() }));

jest.mock('../src/services/appwriteAuth', () => ({
  getAuthGeneration: () => mockAuthGeneration,
  getCurrentAppwriteUser: (...args: unknown[]) => mockGetCurrentUser(...args),
}));
jest.mock('../src/services/appwriteContent', () => ({
  getUnreadMessageRoomIds: (...args: unknown[]) => mockGetUnread(...args),
  listConversationsPage: (...args: unknown[]) => mockListConversations(...args),
}));
jest.mock('../src/services/appwriteRealtime', () => ({
  subscribeToTableRows: jest.fn(() => jest.fn()),
}));

import useChatBadgeCounts from '../src/hooks/useChatBadgeCounts';
import { subscribeToTableRows } from '../src/services/appwriteRealtime';
import type { NotificationRow, MessageReadRow } from '../src/services/appwriteContent';

function Badge({ includeFolders }: { includeFolders: boolean }) {
  const counts = useChatBadgeCounts(includeFolders);
  return <Text>{`${counts.total}/${counts.chats}/${counts.requests}`}</Text>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuthGeneration = 0;
  mockGetCurrentUser.mockReset().mockResolvedValue({ $id: 'viewer' });
  mockGetUnread.mockReset().mockResolvedValue(['a', 'b', 'c', 'd', 'e']);
  mockListConversations.mockReset().mockResolvedValue({ rows: [], nextCursor: undefined });
});

test('account changes clear the old badge before loading the new account', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  expect(renderer.root.findByType(Text).props.children).toBe('5/0/0');

  mockAuthGeneration += 1;
  await act(async () => { DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false }); });
  expect(renderer.root.findByType(Text).props.children).toBe('0/0/0');

  mockGetCurrentUser.mockResolvedValue({ $id: 'second-viewer' });
  mockGetUnread.mockResolvedValue(['a', 'b', 'c']);
  await act(async () => {
    DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true });
    await new Promise<void>(resolve => setTimeout(resolve, 210));
  });
  expect(mockGetUnread).toHaveBeenLastCalledWith('second-viewer');
  expect(renderer.root.findByType(Text).props.children).toBe('3/0/0');
  await act(async () => { renderer.unmount(); });
});

test('navigation badge fetches total without scanning request conversations', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  expect(renderer.root.findByType(Text).props.children).toBe('5/0/0');
  expect(mockGetUnread).toHaveBeenCalledWith('viewer');
  expect(mockListConversations).not.toHaveBeenCalled();
  expect(jest.mocked(subscribeToTableRows).mock.calls.map(([table]) => table)).toEqual(expect.arrayContaining(['conversations', 'messages', 'message_reads']));
  await act(async () => { renderer.unmount(); });
});

test('inbox badge separates unread requests from chats', async () => {
  mockGetUnread.mockResolvedValueOnce(['request-room', 'room-a', 'room-b']);
  mockListConversations.mockResolvedValueOnce({
    rows: [{ $id: 'request-room', participantA: 'viewer', participantB: 'other', participantAFolder: 'requests' }],
    nextCursor: undefined,
  });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders />); });
  expect(renderer.root.findByType(Text).props.children).toBe('3/2/1');
  await act(async () => { renderer.unmount(); });
});

test('opening an unread chat clears it immediately and restores it if read fails', async () => {
  mockGetUnread.mockResolvedValue(['room-a', 'room-b']);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  expect(renderer.root.findByType(Text).props.children).toBe('2/0/0');
  await act(async () => { DeviceEventEmitter.emit('roundup:room-read-pending', { roomId: 'room-a' }); });
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => {
    DeviceEventEmitter.emit('roundup:room-read-settled', { roomId: 'room-a' });
    await new Promise<void>(resolve => setTimeout(resolve, 210));
  });
  expect(renderer.root.findByType(Text).props.children).toBe('2/0/0');
  await act(async () => { renderer.unmount(); });
});

test('foreground push updates distinct unread chat badges immediately without waiting for HTTP', async () => {
  mockGetUnread.mockResolvedValue([]);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  mockGetUnread.mockImplementation(() => new Promise(() => undefined));
  await act(async () => DeviceEventEmitter.emit('roundup:notification-received', { type: 'message', recipientId: 'viewer', resourceId: 'room-live' }));
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => DeviceEventEmitter.emit('roundup:notification-received', { type: 'message', recipientId: 'viewer', resourceId: 'room-live' }));
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => DeviceEventEmitter.emit('roundup:notification-received', { type: 'message', recipientId: 'another-account', resourceId: 'other-room' }));
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => renderer.unmount());
});

test('incoming notification events update badges and read receipts reconcile partial reads', async () => {
  mockGetUnread.mockResolvedValue([]);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  const notify = jest.mocked(subscribeToTableRows).mock.calls.filter(([table]) => table === 'notifications').at(-1)![1] as (row: NotificationRow, events?: string[]) => void;
  const read = jest.mocked(subscribeToTableRows).mock.calls.filter(([table]) => table === 'message_reads').at(-1)![1] as (row: MessageReadRow, events?: string[]) => void;
  mockGetUnread.mockResolvedValue(['room-live']);
  await act(async () => notify({ $id: 'n1', type: 'message', recipientId: 'viewer', resourceId: 'room-live', text: 'New message', read: false }, ['notifications.create']));
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 210)); });
  mockGetUnread.mockResolvedValue([]);
  await act(async () => {
    read({ $id: 'read1', userId: 'viewer', messageId: 'm1', readAt: new Date().toISOString() }, ['message_reads.create']);
    await new Promise<void>(resolve => setTimeout(resolve, 210));
  });
  expect(renderer.root.findByType(Text).props.children).toBe('0/0/0');
  await act(async () => renderer.unmount());
});

test('account switching recreates the long-lived badge subscriptions', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Badge includeFolders={false} />); });
  const before = jest.mocked(subscribeToTableRows).mock.calls.length;
  mockAuthGeneration += 1;
  await act(async () => DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false }));
  mockGetCurrentUser.mockResolvedValue({ $id: 'new-user' });
  mockGetUnread.mockResolvedValue([]);
  await act(async () => DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true }));
  expect(jest.mocked(subscribeToTableRows).mock.calls.length).toBeGreaterThan(before);
  expect(renderer.root.findByType(Text).props.children).toBe('0/0/0');
  await act(async () => DeviceEventEmitter.emit('roundup:notification-received', { type: 'message', recipientId: 'new-user', resourceId: 'new-room' }));
  expect(renderer.root.findByType(Text).props.children).toBe('1/0/0');
  await act(async () => renderer.unmount());
});
