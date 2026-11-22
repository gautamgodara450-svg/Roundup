import { executeAppwriteFunction } from '../src/services/appwrite';
import { getAppwriteNearbyPosts, getAppwriteNearbyUsers, refreshNearbyUsers, syncNearbyPresence } from '../src/services/appwriteNearby';
import { getCurrentLocation, LocationAccuracyError, LocationPermissionDeniedError, LocationUnavailableError } from '../src/services/nearby';

jest.mock('react-native-geolocation-service', () => ({
  __esModule: true,
  default: { getCurrentPosition: jest.fn() },
  PositionError: { PERMISSION_DENIED: 1 },
}));

jest.mock('../src/services/nearby', () => ({
  ...jest.requireActual('../src/services/nearby'),
  getCurrentLocation: jest.fn(),
}));

jest.mock('../src/services/appwrite', () => ({
  executeAppwriteFunction: jest.fn(),
}));

const execute = jest.mocked(executeAppwriteFunction);
const actionOf = (payload: unknown) => (payload as { action?: string }).action;
let mockAuthGeneration = 0;
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockAuthGeneration }));

beforeEach(() => {
  mockAuthGeneration = 0;
  execute.mockReset();
  jest.mocked(getCurrentLocation).mockReset();
});

test('GPS timeout can use a still-fresh server origin without uploading old coordinates', async () => {
  jest.mocked(getCurrentLocation).mockRejectedValue(new LocationUnavailableError('GPS timeout'));
  execute.mockResolvedValue({ users: [{ id: 'near' }] });
  await expect(refreshNearbyUsers()).resolves.toEqual([{ id: 'near' }]);
  expect(execute.mock.calls.map(call => actionOf(call[1]))).toEqual(['list_nearby_users']);
});

test('a validated list renders before the slow GPS request finishes', async () => {
  const preview = jest.fn();
  let finishGps!: (coordinates: { latitude: number; longitude: number; accuracy: number; sampledAt: number }) => void;
  jest.mocked(getCurrentLocation).mockImplementationOnce(() => new Promise(resolve => { finishGps = resolve; }));
  execute.mockResolvedValueOnce({ users: [{ id: 'cached-origin-neighbor' }] })
    .mockResolvedValueOnce({ updated: true }).mockResolvedValueOnce({ users: [{ id: 'fresh-neighbor' }] });
  const refresh = refreshNearbyUsers(preview);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(preview).toHaveBeenCalledWith([{ id: 'cached-origin-neighbor' }]);
  finishGps({ latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() });
  await expect(refresh).resolves.toEqual([{ id: 'fresh-neighbor' }]);
});

test('Now Feed repairs a stale origin before retrying its post read once', async () => {
  const location = { latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() };
  jest.mocked(getCurrentLocation).mockResolvedValue(location);
  execute.mockRejectedValueOnce(new Error('Your nearby presence is stale. Refresh your location.'))
    .mockResolvedValueOnce({ updated: true }).mockResolvedValueOnce({ posts: [{ $id: 'post' }] });
  await expect(getAppwriteNearbyPosts()).resolves.toEqual([{ $id: 'post' }]);
  expect(getCurrentLocation).toHaveBeenCalledWith(0);
  expect(execute.mock.calls.map(call => actionOf(call[1]))).toEqual(['list_nearby_posts', 'update_nearby_presence', 'list_nearby_posts']);
});

test('People polling also repairs stale presence without a full screen refresh', async () => {
  jest.mocked(getCurrentLocation).mockResolvedValue({ latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() });
  execute.mockRejectedValueOnce(new Error('Your nearby presence is stale. Refresh your location.'))
    .mockResolvedValueOnce({ updated: true }).mockResolvedValueOnce({ users: [] });
  await expect(getAppwriteNearbyUsers()).resolves.toEqual([]);
  expect(execute).toHaveBeenCalledTimes(3);
});

test('simultaneous People and Now Feed errors share one fresh GPS repair', async () => {
  jest.mocked(getCurrentLocation).mockResolvedValue({ latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() });
  let reads = 0;
  execute.mockImplementation(async (_id, payload) => {
    if (actionOf(payload) === 'update_nearby_presence') return { updated: true } as any;
    if (++reads <= 2) throw new Error('Your nearby presence is stale. Refresh your location.');
    return (actionOf(payload) === 'list_nearby_users' ? { users: [] } : { posts: [] }) as any;
  });
  await expect(Promise.all([getAppwriteNearbyUsers(), getAppwriteNearbyPosts()])).resolves.toEqual([[], []]);
  expect(getCurrentLocation).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls.filter(call => actionOf(call[1]) === 'update_nearby_presence')).toHaveLength(1);
});

test('GPS repair cannot publish the old account location after an account switch', async () => {
  execute.mockRejectedValueOnce(new Error('Your nearby presence is stale. Refresh your location.'));
  jest.mocked(getCurrentLocation).mockImplementation(async () => {
    mockAuthGeneration += 1;
    return { latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() };
  });
  await expect(getAppwriteNearbyPosts()).rejects.toThrow('Nearby account changed');
  expect(execute).toHaveBeenCalledTimes(1);
});

test('incomplete Now Feed response cannot erase an existing list as a false empty result', async () => {
  execute.mockResolvedValue({});
  await expect(getAppwriteNearbyPosts()).rejects.toThrow('incomplete response');
});

test('unrelated server errors do not request GPS or loop retries', async () => {
  execute.mockRejectedValue(new Error('Service unavailable'));
  await expect(getAppwriteNearbyPosts()).rejects.toThrow('Service unavailable');
  expect(getCurrentLocation).not.toHaveBeenCalled();
  expect(execute).toHaveBeenCalledTimes(1);
});

test('recovery is bounded when the server still rejects the refreshed origin', async () => {
  jest.mocked(getCurrentLocation).mockResolvedValue({ latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() });
  execute.mockRejectedValueOnce(new Error('Your nearby presence is stale'))
    .mockResolvedValueOnce({ updated: true }).mockRejectedValueOnce(new Error('Your nearby presence is stale'));
  await expect(getAppwriteNearbyPosts()).rejects.toThrow('nearby presence is stale');
  expect(execute).toHaveBeenCalledTimes(3);
  expect(getCurrentLocation).toHaveBeenCalledTimes(1);
});

test('a denied fresh fix never retries Now Feed using invented or old coordinates', async () => {
  execute.mockRejectedValueOnce(new Error('Your nearby presence is stale'));
  jest.mocked(getCurrentLocation).mockRejectedValue(new LocationPermissionDeniedError('denied'));
  await expect(getAppwriteNearbyPosts()).rejects.toBeInstanceOf(LocationPermissionDeniedError);
  expect(execute).toHaveBeenCalledTimes(1);
});

test('retries a coarse GPS sample without cache before uploading', async () => {
  const location = { latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() };
  jest.mocked(getCurrentLocation).mockRejectedValueOnce(new LocationAccuracyError('coarse')).mockResolvedValueOnce(location);
  execute.mockResolvedValueOnce({ updated: true }).mockResolvedValueOnce({ users: [] });
  await expect(refreshNearbyUsers()).resolves.toEqual([]);
  expect(getCurrentLocation).toHaveBeenLastCalledWith(0);
  expect(execute).toHaveBeenCalledWith(expect.any(String), { action: 'update_nearby_presence', ...location });
});

test('reads from server-validated origin when GPS remains coarse without overwriting it', async () => {
  jest.mocked(getCurrentLocation).mockRejectedValue(new LocationAccuracyError('coarse'));
  execute.mockResolvedValue({ users: [{ id: 'near' }] });
  await expect(refreshNearbyUsers()).resolves.toEqual([{ id: 'near' }]);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith(expect.any(String), { action: 'list_nearby_users', includeLastKnown: true });
});

test('expired origin requires a fresh precise fix rather than extending old coordinates', async () => {
  jest.mocked(getCurrentLocation).mockRejectedValue(new LocationAccuracyError('coarse'));
  execute.mockRejectedValue(new Error('Your nearby presence is stale'));
  await expect(refreshNearbyUsers()).rejects.toBeInstanceOf(LocationAccuracyError);
  expect(execute).toHaveBeenCalledTimes(1);
});

test('repairs a missing origin with a fresh fix and retries the people read once', async () => {
  const coordinates = { latitude: 28, longitude: 77, accuracy: 10, sampledAt: Date.now() };
  jest.mocked(getCurrentLocation).mockResolvedValue(coordinates);
  execute.mockResolvedValueOnce({ updated: true })
    .mockRejectedValueOnce(new Error('Your nearby presence is missing. Refresh your location.'))
    .mockResolvedValueOnce({ updated: true }).mockResolvedValueOnce({ users: [{ id: 'near' }] });
  await expect(refreshNearbyUsers()).resolves.toEqual([{ id: 'near' }]);
  expect(execute).toHaveBeenCalledTimes(4);
  expect(getCurrentLocation).toHaveBeenLastCalledWith(0);
});

test('permission denial never falls back to saved location', async () => {
  jest.mocked(getCurrentLocation).mockRejectedValue(new LocationPermissionDeniedError('denied'));
  await expect(refreshNearbyUsers()).rejects.toThrow('denied');
  expect(execute).not.toHaveBeenCalled();
});

test('foreground presence forwards the measured accuracy and sample time', async () => {
  const coordinates = { latitude: 28, longitude: 77, accuracy: 15, sampledAt: Date.now() };
  await syncNearbyPresence(coordinates);
  expect(execute).toHaveBeenCalledWith(expect.any(String), { action: 'update_nearby_presence', ...coordinates });
});

test('an incomplete response is not treated as an empty people list', async () => {
  execute.mockResolvedValue({});
  await expect(getAppwriteNearbyUsers()).rejects.toThrow('incomplete response');
});

test('an explicit empty list still removes people who are no longer eligible', async () => {
  execute.mockResolvedValue({ users: [] });
  await expect(getAppwriteNearbyUsers()).resolves.toEqual([]);
});

test('people reads include last-known presence rather than only active app sessions', async () => {
  const users = [{ id: 'nearby-person', name: 'Nearby person', distanceMeters: 57 }];
  execute.mockResolvedValue({ users });
  await expect(getAppwriteNearbyUsers()).resolves.toEqual(users);
  expect(execute).toHaveBeenCalledWith(expect.any(String), {
    action: 'list_nearby_users', includeLastKnown: true,
  });
});
