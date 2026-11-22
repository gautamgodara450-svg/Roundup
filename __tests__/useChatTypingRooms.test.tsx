import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';
const mockList = jest.fn();
const mockUnsubscribe = jest.fn();
let mockReceive: (row: any, events?: string[]) => void;
jest.mock('../src/services/appwriteContent', () => ({ listConversationTypingStatuses: (...args: unknown[]) => mockList(...args) }));
jest.mock('../src/services/appwriteRealtime', () => ({
  realtimeEqual: jest.fn(),
  subscribeToTableRowsMatching: (_table: string, _queries: string[], receive: typeof mockReceive) => { mockReceive = receive; return mockUnsubscribe; },
}));
import useChatTypingRooms from '../src/hooks/useChatTypingRooms';
function Harness({ owner = 'me', enabled = true }: { owner?: string; enabled?: boolean }) {
  return <>{[...useChatTypingRooms('room', owner, enabled)].join(',') || 'quiet'}</>;
}
const row = (userId = 'peer') => ({ $id: 'typing-1', roomId: 'room', userId, updatedAt: new Date().toISOString() });
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockList.mockResolvedValue([]); });
afterEach(() => jest.useRealTimers());

test('inbox typing appears live, ignores own typing and expires without refreshing the list', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  await act(async () => mockReceive(row('me')));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => mockReceive(row()));
  expect(tree.toJSON()).toBe('room');
  await act(async () => { jest.advanceTimersByTime(8000); });
  expect(tree.toJSON()).toBe('quiet');
  expect(mockList).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});

test('a received message clears its peer typing and late snapshots cannot restore it', async () => {
  let resolve!: (value: unknown[]) => void;
  mockList.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  const typing = row();
  await act(async () => mockReceive(typing));
  await act(async () => DeviceEventEmitter.emit('roundup:direct-message-updated', {
    ownerId: 'me', row: { roomId: 'room', senderId: 'peer', $createdAt: new Date().toISOString() },
  }));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => resolve([typing]));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
});

test('reconnect catches up typing and blur stops its subscriptions', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  mockList.mockResolvedValue([row()]);
  await act(async () => DeviceEventEmitter.emit('roundup:realtime-connected'));
  expect(tree.toJSON()).toBe('room');
  await act(async () => tree.update(<Harness enabled={false} />));
  expect(tree.toJSON()).toBe('quiet');
  expect(mockUnsubscribe).toHaveBeenCalled();
  await act(async () => tree.unmount());
});
