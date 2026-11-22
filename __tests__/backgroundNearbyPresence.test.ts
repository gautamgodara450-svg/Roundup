import { Alert, AppState, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true, default: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('react-native-geolocation-service', () => ({
  __esModule: true, default: { clearWatch: jest.fn(), watchPosition: jest.fn() },
}));
let mockOwner = 'owner';
let mockGeneration = 1;
const mockExecute = jest.fn();
const mockSettings = jest.fn();
jest.mock('../src/services/appwrite', () => ({
  AppwriteRequestError: class extends Error { status = 403; },
  createAppwriteId: () => 'tracking-session',
  executeAppwriteFunction: (...args: unknown[]) => mockExecute(...args),
  isAppwriteAuthError: () => false,
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getRememberedUserId: async () => mockOwner,
  getCurrentAppwriteUser: async () => ({ $id: mockOwner }),
  getAuthGeneration: () => mockGeneration,
}));
jest.mock('../src/services/appwriteUserSettings', () => ({ getStoredUserSettings: () => mockSettings() }));
jest.mock('../src/services/nearby', () => ({ requestForegroundLocationPermission: jest.fn() }));
jest.mock('../src/config/environment', () => ({ appConfig: { appwriteMessageFunctionId: 'worker' } }));

const tracker = { start: jest.fn(), startPeriodic: jest.fn(), stop: jest.fn(), isSessionActive: jest.fn() };
NativeModules.RoundupNearbyLocation = tracker;
const {
  validNearbyLocationSample, handleBackgroundNearbyLocation, startBackgroundNearbyPresence,
  stopBackgroundNearbyPresence, disableBackgroundNearbyPresence,
} = require('../src/services/backgroundNearbyPresence') as typeof import('../src/services/backgroundNearbyPresence');

const sample = () => ({ ownerId: 'owner', sessionId: 'tracking-session',
  latitude: 12, longitude: 77, accuracy: 10, sampledAt: Date.now() });

beforeEach(async () => {
  jest.clearAllMocks();
  mockOwner = 'owner';
  mockGeneration = 1;
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  AppState.currentState = 'active';
  tracker.stop.mockResolvedValue(undefined);
  tracker.start.mockResolvedValue(true);
  tracker.startPeriodic.mockResolvedValue(true);
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  tracker.isSessionActive.mockResolvedValue(true);
  mockSettings.mockResolvedValue({ showLocation: true });
  jest.mocked(AsyncStorage.getItem).mockResolvedValue('yes');
  mockExecute.mockResolvedValue({ updated: true });
  await stopBackgroundNearbyPresence();
  tracker.stop.mockClear();
});

test('rejects stale, inaccurate, invalid and future GPS fixes', () => {
  expect(validNearbyLocationSample(sample())).toBe(true);
  for (const changes of [{ sampledAt: Date.now() - 91_000 }, { accuracy: 51 },
    { accuracy: 0 }, { latitude: NaN }, { longitude: 181 }, { sampledAt: Date.now() + 10_000 }]) {
    expect(validNearbyLocationSample({ ...sample(), ...changes })).toBe(false);
  }
});
test('uploads a fresh fix through authenticated, owner-checked Function', async () => {
  const fix = sample();
  await handleBackgroundNearbyLocation(fix);
  expect(mockExecute).toHaveBeenCalledWith('worker', { action: 'update_nearby_presence',
    background: true, expectedUserId: 'owner', latitude: 12, longitude: 77,
    accuracy: 10, sampledAt: fix.sampledAt }, { timeoutMs: 15_000 });
});
test('queued fixes cannot upload after Hide or account switch', async () => {
  tracker.isSessionActive.mockResolvedValue(false);
  await handleBackgroundNearbyLocation(sample());
  tracker.isSessionActive.mockResolvedValue(true);
  mockOwner = 'other-account';
  await handleBackgroundNearbyLocation(sample());
  expect(mockExecute).not.toHaveBeenCalled();
});
test('coalesces moving fixes while a slow request is in flight', async () => {
  let release!: () => void;
  mockExecute.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const first = handleBackgroundNearbyLocation(sample());
  for (let i = 0; i < 15; i += 1) await Promise.resolve();
  const second = handleBackgroundNearbyLocation({ ...sample(), longitude: 77.001 });
  const third = handleBackgroundNearbyLocation({ ...sample(), longitude: 77.002 });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  release();
  await Promise.all([first, second, third]);
  expect(mockExecute).toHaveBeenCalledTimes(2);
  expect(mockExecute.mock.calls[1][1].longitude).toBe(77.002);
});
test('automatic resume never requests consent and does not start without it', async () => {
  jest.mocked(AsyncStorage.getItem).mockResolvedValue(null);
  expect(await startBackgroundNearbyPresence()).toBe(false);
  expect(tracker.start).not.toHaveBeenCalled();
});
test('starts only while visible, visible-to-others, and previously consented', async () => {
  expect(await startBackgroundNearbyPresence()).toBe(true);
  expect(tracker.startPeriodic).toHaveBeenCalledWith('owner', 'tracking-session');
  expect(tracker.start).not.toHaveBeenCalled();
  tracker.startPeriodic.mockClear();
  AppState.currentState = 'background';
  expect(await startBackgroundNearbyPresence()).toBe(false);
  AppState.currentState = 'active';
  mockSettings.mockResolvedValue({ showLocation: false });
  expect(await startBackgroundNearbyPresence()).toBe(false);
  expect(tracker.startPeriodic).not.toHaveBeenCalled();
  expect(tracker.stop).toHaveBeenCalled();
});
test('Hide stops native tracking and revokes local consent', async () => {
  await disableBackgroundNearbyPresence();
  expect(tracker.stop).toHaveBeenCalled();
  expect(AsyncStorage.removeItem).toHaveBeenCalledWith('roundup:nearby-periodic-consent:owner');
});

test('an older native binary never falls back to an ongoing foreground service', async () => {
  const periodic = tracker.startPeriodic;
  Object.assign(tracker, { startPeriodic: undefined });
  try {
    expect(await startBackgroundNearbyPresence(true)).toBe(false);
    expect(tracker.start).not.toHaveBeenCalled();
  } finally {
    tracker.startPeriodic = periodic;
  }
});

test('automatic resume does not prompt or schedule without background permission', async () => {
  Object.defineProperty(Platform, 'Version', { value: 36, configurable: true });
  jest.mocked(PermissionsAndroid.check).mockImplementation(async permission => permission !== PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    expect(await startBackgroundNearbyPresence()).toBe(false);
    expect(alert).not.toHaveBeenCalled();
    expect(tracker.startPeriodic).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});

test('explicit opt-in explains system background permission without requesting notifications', async () => {
  Object.defineProperty(Platform, 'Version', { value: 36, configurable: true });
  jest.mocked(PermissionsAndroid.check).mockImplementation(async permission => permission !== PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION);
  const request = jest.spyOn(PermissionsAndroid, 'request');
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    expect(await startBackgroundNearbyPresence(true)).toBe(false);
    expect(alert).toHaveBeenCalledWith('Allow background location', expect.stringContaining('Allow all the time'), expect.any(Array));
    expect(request).not.toHaveBeenCalled();
    expect(tracker.startPeriodic).not.toHaveBeenCalled();
  } finally {
    request.mockRestore();
    alert.mockRestore();
  }
});

test('Hide during native scheduling invalidates the late successful start', async () => {
  let release!: (started: boolean) => void;
  tracker.startPeriodic.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const starting = startBackgroundNearbyPresence();
  for (let tick = 0; tick < 30 && !release; tick += 1) await Promise.resolve();
  expect(tracker.startPeriodic).toHaveBeenCalledTimes(1);
  await stopBackgroundNearbyPresence();
  release(true);
  expect(await starting).toBe(false);
  expect(tracker.stop).toHaveBeenCalledTimes(2);
});

test('offline delivery discards the fix without replaying it or stopping consented tracking', async () => {
  mockExecute.mockRejectedValueOnce(new Error('Offline'));
  await expect(handleBackgroundNearbyLocation(sample())).resolves.toBeUndefined();
  expect(tracker.stop).not.toHaveBeenCalled();
  expect(mockExecute).toHaveBeenCalledTimes(1);
});
