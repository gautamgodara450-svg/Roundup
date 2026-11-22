import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';
const mockGet = jest.fn();
const mockUnsubscribe = jest.fn();
let mockReceive: (row: any, events?: string[]) => void;
jest.mock('../src/services/appwriteContent', () => ({ getConversationTypingStatus: (...args: unknown[]) => mockGet(...args) }));
jest.mock('../src/services/appwriteRealtime', () => ({
  realtimeEqual: jest.fn(),
  subscribeToTableRowsMatching: (_table: string, _filters: unknown[], receive: typeof mockReceive) => {
    mockReceive = receive;
    return mockUnsubscribe;
  },
}));
import useConversationTyping from '../src/hooks/useConversationTyping';
function Harness({ room = 'room', enabled = true, receivedAt, onActivity }: { room?: string; enabled?: boolean; receivedAt?: string; onActivity?: (timestamp: number) => void }) {
  return <>{useConversationTyping(room, 'peer', enabled, receivedAt, onActivity) ? 'typing' : 'quiet'}</>;
}
const status = (userId = 'peer', age = 0) => ({ $id: 'typing-row', roomId: 'room', userId, updatedAt: new Date(Date.now() - age).toISOString() });
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockGet.mockResolvedValue(undefined); });
afterEach(() => { jest.useRealTimers(); });

test('peer typing expires without a new event and ignores other users/rooms', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  await act(async () => mockReceive(status('self')));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => mockReceive({ ...status(), roomId: 'other-room' }));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => mockReceive(status()));
  expect(tree.toJSON()).toBe('typing');
  await act(async () => { jest.advanceTimersByTime(8000); });
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
  expect(mockUnsubscribe).toHaveBeenCalled();
});

test('initial status respects remaining lifetime and clears on blur/delete', async () => {
  mockGet.mockResolvedValue(status('peer', 7000));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  expect(tree.toJSON()).toBe('typing');
  await act(async () => { jest.advanceTimersByTime(1001); });
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => mockReceive(status()));
  await act(async () => mockReceive(status(), ['typing_status.delete']));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => mockReceive(status()));
  await act(async () => tree.update(<Harness enabled={false} />));
  expect(tree.toJSON()).toBe('quiet');
  expect(mockUnsubscribe).toHaveBeenCalled();
  await act(async () => tree.unmount());
});

test('late reads from an old room cannot restore its typing bubble', async () => {
  let resolve!: (row: unknown) => void;
  mockGet.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  await act(async () => tree.update(<Harness room="new-room" />));
  await act(async () => resolve(status()));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
});

test('an initial read cannot resurrect a deleted realtime status', async () => {
  let resolve!: (row: unknown) => void;
  mockGet.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  const row = status();
  await act(async () => mockReceive(row, ['typing_status.delete']));
  await act(async () => resolve(row));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
});

test('receiving the message removes its old typing indicator', async () => {
  const row = status();
  mockGet.mockResolvedValue(row);
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  expect(tree.toJSON()).toBe('typing');
  await act(async () => tree.update(<Harness receivedAt={new Date().toISOString()} />));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
});

test('socket reconnect fetches the peer status without reopening the conversation', async () => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  expect(tree.toJSON()).toBe('quiet');
  mockGet.mockResolvedValueOnce(status());
  await act(async () => { DeviceEventEmitter.emit('roundup:realtime-connected'); });
  expect(tree.toJSON()).toBe('typing');
  await act(async () => tree.unmount());
});

test('expired typing provides a real last-known activity time without showing typing', async () => {
  const row = status('peer', 3600_000);
  const onActivity = jest.fn();
  mockGet.mockResolvedValueOnce(row);
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness onActivity={onActivity} />); });
  expect(tree.toJSON()).toBe('quiet');
  expect(onActivity).toHaveBeenCalledWith(Date.parse(row.updatedAt));
  expect(onActivity).not.toHaveBeenCalledWith(Date.now());
  await act(async () => tree.unmount());
});

test('a late reconnect read cannot resurrect a status deleted in realtime', async () => {
  let resolve!: (row: unknown) => void;
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  mockGet.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await act(async () => { DeviceEventEmitter.emit('roundup:realtime-connected'); });
  const row = status();
  await act(async () => mockReceive(row, ['typing_status.delete']));
  await act(async () => resolve(row));
  expect(tree.toJSON()).toBe('quiet');
  await act(async () => tree.unmount());
});
