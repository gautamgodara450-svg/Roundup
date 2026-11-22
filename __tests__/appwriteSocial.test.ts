jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    removeItem: jest.fn(() => Promise.resolve()),
    setItem: jest.fn(() => Promise.resolve()),
  },
}));

jest.mock('../src/services/appwrite', () => ({
  AppwriteRequestError: class AppwriteRequestError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  appwriteRequest: jest.fn(),
  executeAppwriteFunction: jest.fn(),
}));

jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(() => Promise.resolve({ $id: 'viewer_123' })),
}));

jest.mock('../src/services/offlineCache', () => ({
  readOfflineCache: jest.fn(async () => undefined),
  writeOfflineCache: jest.fn(async () => undefined),
}));

import { AppwriteRequestError, appwriteRequest, executeAppwriteFunction } from '../src/services/appwrite';
import { cacheProfileIdentity, clearProfileIdentityCache, followsUser, getCachedProfile, hydrateProfileIdentityCache, listSocialConnectionsPage, loadSocialDataForUsers } from '../src/services/appwriteSocial';
import { readOfflineCache } from '../src/services/offlineCache';

const executeFunction = executeAppwriteFunction as jest.MockedFunction<typeof executeAppwriteFunction>;
const request = appwriteRequest as jest.MockedFunction<typeof appwriteRequest>;

describe('targeted follow state loading', () => {
  beforeEach(() => jest.clearAllMocks());

  it('does not turn an offline follow lookup into a full relationship scan', async () => {
    request.mockResolvedValueOnce({ rows: [{ $id: 'person_1', username: 'person' }] } as any);
    request.mockRejectedValueOnce(new Error('Network unavailable'));
    await expect(loadSocialDataForUsers(['person_1'])).rejects.toThrow('Network unavailable');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('uses the legacy relationship scan only for an unsupported index query', async () => {
    request.mockResolvedValueOnce({ rows: [{ $id: 'person_1', username: 'person' }] } as any);
    request.mockRejectedValueOnce(new AppwriteRequestError('Index missing', 400));
    request.mockResolvedValueOnce({ rows: [{ $id: 'follow_1', followerId: 'viewer_123', followingId: 'person_1' }] } as any);
    const result = await loadSocialDataForUsers(['person_1']);
    expect(result.follows).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('checks the reciprocal follow with a targeted query', async () => {
    request.mockResolvedValueOnce({ rows: [{ $id: 'follow_1', followerId: 'person_1', followingId: 'viewer_123' }] } as any);
    await expect(followsUser('person_1', 'viewer_123')).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toContain('followingId');
  });

  it('falls back to one account only when the compound index is missing', async () => {
    request.mockRejectedValueOnce(new AppwriteRequestError('Index missing', 400));
    request.mockResolvedValueOnce({ rows: [{ $id: 'follow_1', followerId: 'person_1', followingId: 'viewer_123' }] } as any);
    await expect(followsUser('person_1', 'viewer_123')).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe('account-scoped profile identity cache', () => {
  beforeEach(() => {
    clearProfileIdentityCache();
    jest.mocked(readOfflineCache).mockReset();
  });

  it('drops cached identities when account data is reset', () => {
    cacheProfileIdentity({ $id: 'old-user', name: 'Old account' });
    expect(getCachedProfile('old-user')?.name).toBe('Old account');
    clearProfileIdentityCache();
    expect(getCachedProfile('old-user')).toBeUndefined();
  });

  it('ignores a previous account hydration finishing after reset', async () => {
    let finishCache!: (value: { $id: string; name: string }[]) => void;
    jest.mocked(readOfflineCache).mockReturnValueOnce(new Promise(resolve => { finishCache = resolve; }));
    const hydration = hydrateProfileIdentityCache('old-owner');
    clearProfileIdentityCache();
    finishCache([{ $id: 'old-user', name: 'Old account' }]);
    await hydration;
    expect(getCachedProfile('old-user')).toBeUndefined();
  });
});

describe('profile connection search', () => {
  beforeEach(() => jest.clearAllMocks());

  it('uses the server relationship search instead of filtering only the loaded page', async () => {
    executeFunction.mockResolvedValueOnce({
      items: [{ $id: 'person_1', name: 'Gautam', username: 'gautam', following: true }],
      nextCursor: null,
    });

    await expect(listSocialConnectionsPage('profile_1', 'Followers', undefined, 20, '@gau')).resolves.toEqual({
      items: [{ $id: 'person_1', name: 'Gautam', username: 'gautam', following: true }],
      nextCursor: undefined,
    });
    expect(executeFunction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'list_social_connections',
      query: '@gau',
      tab: 'followers',
      userId: 'profile_1',
    }));
  });

  it('does not silently return an incomplete local page when server search is unavailable', async () => {
    executeFunction.mockRejectedValueOnce(new Error('offline'));
    await expect(listSocialConnectionsPage('profile_1', 'Following', undefined, 20, 'member'))
      .rejects.toThrow('offline');
  });

  it('preserves the server cursor for paginated connection search', async () => {
    executeFunction.mockResolvedValueOnce({ items: [], nextCursor: 'follow_row_20' });
    await expect(listSocialConnectionsPage('profile_1', 'Followers', undefined, 20, 'someone'))
      .resolves.toEqual({ items: [], nextCursor: 'follow_row_20' });
  });
});
