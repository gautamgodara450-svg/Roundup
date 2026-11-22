import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
const mockList = jest.fn();
const mockUnsubscribe = jest.fn();
let mockReceive: (row: any, events?: string[]) => void;
jest.mock('../src/services/appwritePresence', () => ({
  ...jest.requireActual('../src/services/appwritePresence'),
  listUserPresences: (...args: unknown[]) => mockList(...args),
}));
jest.mock('../src/services/appwrite', () => ({ appwriteRequest: jest.fn(), AppwriteRequestError: class extends Error {} }));
jest.mock('../src/services/appwriteRealtime', () => ({
  subscribeToAppwriteChannels: (_channels: string[], receive: typeof mockReceive) => { mockReceive = receive; return mockUnsubscribe; },
}));
import useOnlineChatUsers from '../src/hooks/useOnlineChatUsers';
function Harness({ enabled = true }: { enabled?: boolean }) {
  return <>{[...useOnlineChatUsers('peer', enabled)].join(',') || 'none'}</>;
}
const row = () => ({ $id: 'peer', userId: 'peer', status: 'online', $updatedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 7 * 86400_000).toISOString() });
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); mockList.mockResolvedValue([]); });
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('online dots follow real heartbeat expiry, live updates and screen blur', async () => {
  const clearIntervalSpy = jest.spyOn(globalThis, 'clearInterval');
  mockList.mockResolvedValue([row()]);
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  expect(tree.toJSON()).toBe('peer');
  await act(async () => { jest.advanceTimersByTime(55_000); });
  expect(tree.toJSON()).toBe('none');
  await act(async () => mockReceive(row()));
  expect(tree.toJSON()).toBe('peer');
  await act(async () => mockReceive(row(), ['presences.peer.delete']));
  expect(tree.toJSON()).toBe('none');
  await act(async () => tree.update(<Harness enabled={false} />));
  expect(mockUnsubscribe).toHaveBeenCalled();
  await act(async () => tree.unmount());
  expect(clearIntervalSpy).toHaveBeenCalledTimes(2);
});

test('a slower list response cannot restore a peer deleted by realtime', async () => {
  let resolve!: (value: unknown[]) => void;
  mockList.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => { tree = TestRenderer.create(<Harness />); });
  const online = row();
  await act(async () => mockReceive(online));
  expect(tree.toJSON()).toBe('peer');
  await act(async () => mockReceive(online, ['presences.peer.delete']));
  await act(async () => resolve([online]));
  expect(tree.toJSON()).toBe('none');
  await act(async () => tree.unmount());
});
