const mockAppwriteRequest = jest.fn();
const mockExecuteAppwriteFunction = jest.fn();
const mockGetCurrentUser = jest.fn(() => Promise.resolve({ $id: 'user_123' }));
let mockAuthGeneration = 0;

jest.mock('../src/services/appwrite', () => {
  class AppwriteRequestError extends Error {
    status: number;

    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    AppwriteRequestError,
    appwriteRequest: (...args: unknown[]) => mockAppwriteRequest(...args),
    executeAppwriteFunction: (...args: unknown[]) => mockExecuteAppwriteFunction(...args),
  };
});

jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: () => mockGetCurrentUser(),
  getAuthGeneration: () => mockAuthGeneration,
}));

import { AppwriteRequestError } from '../src/services/appwrite';
import {
  DEFAULT_USER_SETTINGS,
  getStoredUserSettings,
  getUserSettings,
  saveUserSettings,
} from '../src/services/appwriteUserSettings';

describe('user settings error handling', () => {
  beforeEach(() => {
    mockAppwriteRequest.mockReset();
    mockExecuteAppwriteFunction.mockReset();
    mockGetCurrentUser.mockClear();
    mockAuthGeneration = 0;
  });

  it('uses defaults only when the settings row genuinely does not exist', async () => {
    mockAppwriteRequest.mockRejectedValueOnce(new AppwriteRequestError('Missing', 404));
    await expect(getUserSettings()).resolves.toEqual(DEFAULT_USER_SETTINGS);
  });

  it('does not treat a backend outage as default privacy settings', async () => {
    mockAppwriteRequest.mockRejectedValueOnce(new AppwriteRequestError('Unavailable', 503));
    await expect(getStoredUserSettings()).rejects.toMatchObject({ status: 503 });
  });

  it('does not return a previous account settings row after account switch', async () => {
    let resolveRow!: (row: unknown) => void;
    mockAppwriteRequest.mockImplementationOnce(() => new Promise(resolve => { resolveRow = resolve; }));
    const result = getUserSettings();
    await Promise.resolve();
    mockAuthGeneration += 1;
    resolveRow({ $id: 'user_123', privateAccount: true });
    await expect(result).rejects.toThrow('Account changed');
  });

  it('preserves a legacy disabled post activity setting for new categories', async () => {
    mockAppwriteRequest.mockResolvedValueOnce({ $id: 'user_123', likeNotifications: false, commentNotifications: null, mentionNotifications: null });
    await expect(getUserSettings()).resolves.toMatchObject({
      likeNotifications: false, commentNotifications: false, mentionNotifications: false, nearbyNotifications: true,
    });
  });

  it('saves settings through the authenticated Function', async () => {
    mockExecuteAppwriteFunction.mockResolvedValueOnce({ settings: { ...DEFAULT_USER_SETTINGS, showLocation: true } });
    await expect(saveUserSettings({ showLocation: true })).resolves.toMatchObject({ showLocation: true });
    expect(mockExecuteAppwriteFunction).toHaveBeenCalledWith(expect.any(String), {
      action: 'update_user_settings',
      changes: { showLocation: true },
    });
    expect(mockAppwriteRequest).not.toHaveBeenCalled();
  });

  it('never falls back to client-side writes when a Function returns no settings', async () => {
    mockExecuteAppwriteFunction.mockResolvedValueOnce({ skipped: true });
    await expect(saveUserSettings({ showLocation: true })).rejects.toThrow('Settings update could not be confirmed');
    expect(mockAppwriteRequest).not.toHaveBeenCalled();
  });

  it('does not fall back to client-side writes after a Function failure', async () => {
    mockExecuteAppwriteFunction.mockRejectedValueOnce(new AppwriteRequestError('Unavailable', 503));
    await expect(saveUserSettings({ allowMessages: false })).rejects.toMatchObject({ status: 503 });
    expect(mockAppwriteRequest).not.toHaveBeenCalled();
  });

  it('does not report success when the returned setting differs from the requested value', async () => {
    mockExecuteAppwriteFunction.mockResolvedValueOnce({ settings: { ...DEFAULT_USER_SETTINGS, showLocation: false } });
    await expect(saveUserSettings({ showLocation: true })).rejects.toThrow('Settings update could not be confirmed');
  });
});
