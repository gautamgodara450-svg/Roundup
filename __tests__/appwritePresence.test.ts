jest.mock('../src/services/appwrite', () => ({
  appwriteRequest: jest.fn(),
  AppwriteRequestError: class extends Error {},
}));
import { formatLastActive, isOnlinePresence, listUserPresences, presenceLastActiveAt, type AppPresence } from '../src/services/appwritePresence';
import { appwriteRequest } from '../src/services/appwrite';

const now = Date.parse('2026-11-17T12:00:00Z');
const presence = (age: number): AppPresence => ({
  $id: 'peer', userId: 'peer', status: 'online',
  $updatedAt: new Date(now - age).toISOString(),
  expiresAt: new Date(now + 7 * 86400_000).toISOString(),
});

test('retained presence history never makes an old heartbeat appear online', () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
  try {
    expect(isOnlinePresence(presence(20_000))).toBe(true);
    expect(isOnlinePresence(presence(60_000))).toBe(false);
    expect(isOnlinePresence(presence(2 * 3600_000))).toBe(false);
    expect(isOnlinePresence({ ...presence(0), status: 'offline' })).toBe(false);
    expect(isOnlinePresence(undefined)).toBe(false);
  } finally { clock.mockRestore(); }
});

test('last active uses real timestamps and compact minute/hour/day labels', () => {
  expect(formatLastActive(presenceLastActiveAt(presence(3600_000)), now)).toBe('1h');
  expect(formatLastActive(now - 2 * 3600_000, now)).toBe('2h');
  expect(formatLastActive(now - 5 * 60_000, now)).toBe('5m');
  expect(formatLastActive(now - 2 * 86400_000, now)).toBe('2d');
  expect(formatLastActive(undefined, now)).toBe('');
  expect(formatLastActive(NaN, now)).toBe('');
});

test('inbox online reads are batched, scoped to its peers and use structured queries', async () => {
  const request = jest.mocked(appwriteRequest);
  request.mockClear();
  request.mockResolvedValue({ presences: [] });
  await listUserPresences(Array.from({ length: 105 }, (_, index) => `peer-${index}`));
  expect(request).toHaveBeenCalledTimes(2);
  const queries = request.mock.calls.map(([path]) => new URLSearchParams(path.split('?')[1]).getAll('queries[]').map(query => JSON.parse(query)));
  expect(queries[0][0]).toMatchObject({ method: 'equal', attribute: 'userId' });
  expect(queries[0][0].values).toHaveLength(100);
  expect(queries[1][0].values).toHaveLength(5);
  expect(queries[0][1]).toEqual({ method: 'limit', values: [100] });
  request.mockClear();
  await listUserPresences([]);
  expect(request).not.toHaveBeenCalled();
});
