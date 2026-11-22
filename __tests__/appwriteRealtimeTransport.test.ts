import { AppState, DeviceEventEmitter } from 'react-native';

jest.mock('../src/config/environment', () => ({
  appConfig: { appwriteDatabaseId: 'roundup', appwriteEndpoint: 'https://example.test/v1', appwriteProjectId: 'project' },
}));
jest.mock('../src/services/appwrite', () => {
  let nextId = 0;
  return {
    createAppwriteId: () => `rt-${++nextId}`,
    getAppwriteRealtimeJwt: jest.fn(async () => 'test-jwt'),
    getAppwriteSessionSecret: jest.fn(() => undefined),
    invalidateAppwriteTableReadCache: jest.fn(),
  };
});

import { disconnectAllAppwriteRealtime, realtimeEqual, realtimeOr, subscribeToAppwriteChannels } from '../src/services/appwriteRealtime';
import { getAppwriteRealtimeJwt, invalidateAppwriteTableReadCache } from '../src/services/appwrite';

class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  sent: any[] = [];
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  onerror?: () => void;
  constructor(public url: string) { sockets.push(this); }
  send(value: string) { this.sent.push(JSON.parse(value)); }
  close() { this.readyState = 3; this.onclose?.(); }
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
}
let sockets: FakeSocket[] = [];
let appStateListener: ((state: string) => void) | undefined;
const originalWebSocket = globalThis.WebSocket;
const channel = 'tablesdb.roundup.tables.follows.rows';

beforeEach(() => {
  jest.useFakeTimers();
  sockets = [];
  appStateListener = undefined;
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: string) => void) => {
    appStateListener = listener;
    return { remove: jest.fn() };
  }) as any);
  globalThis.WebSocket = FakeSocket as any;
  jest.mocked(getAppwriteRealtimeJwt).mockResolvedValue('test-jwt');
  jest.mocked(invalidateAppwriteTableReadCache).mockClear();
});

afterEach(() => {
  disconnectAllAppwriteRealtime();
  jest.restoreAllMocks();
  jest.useRealTimers();
  globalThis.WebSocket = originalWebSocket;
});

test('shares one socket and routes events to matching subscription ids', async () => {
  const first = jest.fn();
  const second = jest.fn();
  const stopFirst = subscribeToAppwriteChannels([channel], first, [realtimeEqual('followerId', ['a'])]);
  const stopSecond = subscribeToAppwriteChannels([channel], second, [realtimeEqual('followerId', ['b'])]);
  await Promise.resolve();
  expect(sockets).toHaveLength(1);
  const socket = sockets[0];
  socket.receive({ type: 'connected', data: {} });
  const subscriptions = socket.sent.filter(message => message.type === 'subscribe');
  expect(subscriptions).toHaveLength(2);
  const firstId = subscriptions[0].data[0].subscriptionId;
  const secondId = subscriptions[1].data[0].subscriptionId;
  socket.receive({ type: 'event', data: { channels: [channel], subscriptions: [firstId], payload: { $id: 'follow-1', followerId: 'a' }, events: ['create'] } });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).not.toHaveBeenCalled();
  expect(invalidateAppwriteTableReadCache).toHaveBeenCalledWith('follows');
  stopFirst();
  expect(socket.sent).toContainEqual({ type: 'unsubscribe', data: [{ subscriptionId: firstId }] });
  socket.receive({ type: 'event', data: { channels: [channel], subscriptions: [secondId], payload: { $id: 'follow-2', followerId: 'b' } } });
  expect(second).toHaveBeenCalledTimes(1);
  expect(socket.readyState).toBe(1);
  stopSecond();
  expect(socket.readyState).toBe(3);
});

test('unwraps nested row columns before recipient filtering and listener delivery', async () => {
  const listener = jest.fn();
  const stop = subscribeToAppwriteChannels(['tablesdb.roundup.tables.notifications.rows'], listener, [realtimeEqual('recipientId', ['me'])]);
  await Promise.resolve();
  sockets[0].receive({ type: 'connected', data: {} });
  sockets[0].receive({ type: 'event', data: {
    channels: ['tablesdb.roundup.tables.notifications.rows'],
    payload: { $id: 'activity-one', $tableId: 'notifications', data: { recipientId: 'me', type: 'like', $id: 'untrusted' } },
  } });
  expect(listener).toHaveBeenCalledWith(expect.objectContaining({ $id: 'activity-one', recipientId: 'me', type: 'like' }), undefined);
  expect(invalidateAppwriteTableReadCache).toHaveBeenCalledWith('notifications');
  stop();
});

test('filters fallback channel events and reconnects after backgrounding', async () => {
  const listener = jest.fn();
  const query = realtimeOr([realtimeEqual('followerId', ['me']), realtimeEqual('followingId', ['me'])]);
  const stop = subscribeToAppwriteChannels([channel], listener, [query]);
  await Promise.resolve();
  sockets[0].receive({ type: 'connected', data: {} });
  sockets[0].receive({ type: 'event', data: { channels: [channel], payload: { $id: 'other', followerId: 'a', followingId: 'b' } } });
  sockets[0].receive({ type: 'event', data: { channels: [channel], payload: { $id: 'mine', followerId: 'a', followingId: 'me' } } });
  expect(listener).toHaveBeenCalledTimes(1);
  appStateListener?.('background');
  expect(sockets[0].readyState).toBe(3);
  appStateListener?.('active');
  await Promise.resolve();
  expect(sockets).toHaveLength(2);
  sockets[1].receive({ type: 'connected', data: {} });
  expect(sockets[1].sent.filter(message => message.type === 'subscribe')).toHaveLength(1);
  stop();
});

test('logout closes the cookie-authenticated socket without reconnecting it', async () => {
  subscribeToAppwriteChannels([channel], jest.fn());
  expect(sockets).toHaveLength(1);
  expect(sockets[0].url).not.toContain('jwt=');
  disconnectAllAppwriteRealtime();
  jest.advanceTimersByTime(30_000);
  expect(sockets).toHaveLength(1);
  expect(sockets[0].readyState).toBe(3);
});

test('keeps healthy subscriptions alive when the server rejects another subscription', async () => {
  const listener = jest.fn();
  subscribeToAppwriteChannels([channel], listener);
  await Promise.resolve();
  const socket = sockets[0];
  socket.receive({ type: 'connected', data: {} });
  const id = socket.sent[0].data[0].subscriptionId;
  socket.receive({ type: 'error', data: { code: 1003, message: 'Server Error' } });
  expect(socket.readyState).toBe(1);
  socket.receive({ type: 'event', data: { subscriptions: [id], channels: [channel], payload: { $id: 'follow-1' } } });
  expect(listener).toHaveBeenCalledTimes(1);
});

test('reconnects once and restores active subscriptions after an unexpected close', async () => {
  const catchUp = jest.fn();
  const ready = DeviceEventEmitter.addListener('roundup:realtime-connected', catchUp);
  subscribeToAppwriteChannels([channel], jest.fn());
  subscribeToAppwriteChannels([channel], jest.fn());
  await Promise.resolve();
  sockets[0].receive({ type: 'connected', data: {} });
  sockets[0].close();
  jest.advanceTimersByTime(1000);
  await Promise.resolve();
  expect(sockets).toHaveLength(2);
  sockets[1].receive({ type: 'connected', data: {} });
  expect(sockets[1].sent.filter(message => message.type === 'subscribe')).toHaveLength(2);
  expect(catchUp).toHaveBeenCalledTimes(2);
  ready.remove();
});

test('a silent socket is recovered when its heartbeat is never acknowledged', async () => {
  subscribeToAppwriteChannels([channel], jest.fn());
  await Promise.resolve();
  const socket = sockets[0];
  socket.receive({ type: 'connected', data: {} });
  jest.advanceTimersByTime(20_000);
  expect(socket.sent).toContainEqual({ type: 'ping' });
  jest.advanceTimersByTime(10_000);
  expect(socket.readyState).toBe(3);
  jest.advanceTimersByTime(1000);
  await Promise.resolve();
  expect(sockets).toHaveLength(2);
  sockets[1].receive({ type: 'connected', data: {} });
  expect(sockets[1].sent.filter(message => message.type === 'subscribe')).toHaveLength(1);
});

test('heartbeat acknowledgements keep a healthy socket open', async () => {
  subscribeToAppwriteChannels([channel], jest.fn());
  await Promise.resolve();
  sockets[0].receive({ type: 'connected', data: {} });
  jest.advanceTimersByTime(20_000);
  sockets[0].receive({ type: 'pong' });
  jest.advanceTimersByTime(10_000);
  expect(sockets[0].readyState).toBe(1);
});

test('a socket that never completes its handshake is retried automatically', async () => {
  subscribeToAppwriteChannels([channel], jest.fn());
  await Promise.resolve();
  jest.advanceTimersByTime(15_000);
  expect(sockets[0].readyState).toBe(3);
  jest.advanceTimersByTime(1000);
  await Promise.resolve();
  expect(sockets).toHaveLength(2);
});
