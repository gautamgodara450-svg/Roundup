import { DeviceEventEmitter } from 'react-native';

const mockRequest = jest.fn();
const mockClearSession = jest.fn();
const mockSetSession = jest.fn();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => '1'),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));
jest.mock('../src/services/appwrite', () => {
  class AppwriteRequestError extends Error {
    status: number;
    constructor(message: string, code: number) { super(message); this.status = code; }
  }
  return {
    appwriteRequest: (...args: unknown[]) => mockRequest(...args),
    AppwriteRequestError,
    clearAppwriteSession: (...args: unknown[]) => mockClearSession(...args),
    createAppwriteId: jest.fn(),
    isAppwriteAuthError: (error: unknown) => error instanceof AppwriteRequestError && error.status === 401,
    setAppwriteSession: (...args: unknown[]) => mockSetSession(...args),
  };
});
jest.mock('../src/services/postUploadQueue', () => ({ resetPostUploadQueueForSession: jest.fn(async () => undefined) }));
jest.mock('../src/services/appwriteRealtime', () => ({ disconnectAllAppwriteRealtime: jest.fn(async () => undefined) }));
jest.mock('../src/services/pushNotifications', () => ({ removePushTokenForCurrentUser: jest.fn(async () => undefined) }));
jest.mock('../src/navigation/navigationRef', () => ({ setPushNavigationEnabled: jest.fn() }));
jest.mock('../src/services/offlineCache', () => ({ clearAllOfflineCaches: jest.fn(async () => undefined) }));

import { AppwriteRequestError } from '../src/services/appwrite';
import { getAuthGeneration, getCurrentAppwriteUser, getLocalNotificationUserId, signInWithEmail, signOut } from '../src/services/appwriteAuth';

test('an old account 401 cannot clear a newly verified sign-in', async () => {
  const authEvents = jest.spyOn(DeviceEventEmitter, 'emit');
  let rejectOld!: (error: Error) => void;
  let signalOldStarted!: () => void;
  const oldStarted = new Promise<void>(resolve => { signalOldStarted = resolve; });
  mockRequest.mockImplementation((path: string, options?: { method?: string }) => {
    if (path === '/account' && !options && mockRequest.mock.calls.filter(([calledPath]) => calledPath === '/account').length === 1) {
      return new Promise((_resolve, reject) => { rejectOld = reject; signalOldStarted(); });
    }
    if (path === '/account/sessions/email') return Promise.resolve({ $id: 'new-session', secret: 'new-secret' });
    if (path === '/account') return Promise.resolve({ $id: 'new-user', name: 'New', email: 'new@example.com' });
    return Promise.resolve({});
  });

  const oldRead = getCurrentAppwriteUser();
  await oldStarted;
  await signInWithEmail('new@example.com', 'password');
  expect(authEvents).toHaveBeenCalledWith('roundup:auth-changed', { signedIn: false });
  expect(authEvents).toHaveBeenCalledWith('roundup:auth-changed', { signedIn: true });
  const afterSignIn = getAuthGeneration();
  const clearsAfterSignIn = mockClearSession.mock.calls.length;
  rejectOld(new AppwriteRequestError('Old session expired', 401));

  await expect(oldRead).rejects.toMatchObject({ status: 401 });
  expect(getAuthGeneration()).toBe(afterSignIn);
  expect(mockClearSession).toHaveBeenCalledTimes(clearsAfterSignIn);
  await expect(getCurrentAppwriteUser()).resolves.toMatchObject({ $id: 'new-user' });
  authEvents.mockRestore();
});

test('logout returns before remote revocation but the next account waits for it', async () => {
  let finishRevocation!: () => void;
  const revocation = new Promise<void>(resolve => { finishRevocation = resolve; });
  mockRequest.mockClear().mockImplementation((path: string) => {
    if (path === '/account/sessions/current') return revocation;
    if (path === '/account/sessions/email') return Promise.resolve({ $id: 'third-session', secret: 'third-secret' });
    if (path === '/account') return Promise.resolve({ $id: 'third-user', name: 'Third', email: 'third@example.com' });
    return Promise.resolve({});
  });
  await signOut();
  await expect(getCurrentAppwriteUser()).rejects.toMatchObject({ status: 401 });
  const signingIn = signInWithEmail('third@example.com', 'password');
  await Promise.resolve();
  expect(mockRequest.mock.calls.some(([path]) => path === '/account/sessions/email')).toBe(false);
  finishRevocation();
  await signingIn;
  await expect(getCurrentAppwriteUser()).resolves.toMatchObject({ $id: 'third-user' });
});

test('notification routing uses the verified local account without network access', async () => {
  mockRequest.mockClear();
  await expect(getLocalNotificationUserId()).resolves.toBe('third-user');
  expect(mockRequest).not.toHaveBeenCalled();
});

test('notification routing is cleared immediately on logout', async () => {
  await signOut();
  await expect(getLocalNotificationUserId()).resolves.toBeUndefined();
});
