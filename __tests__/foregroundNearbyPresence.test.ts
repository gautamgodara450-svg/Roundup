import { getCurrentLocation, hasForegroundLocationPermission, LocationPermissionDeniedError } from '../src/services/nearby';
import { removeNearbyPresence, syncNearbyPresence } from '../src/services/appwriteNearby';
import { getRememberedUserId } from '../src/services/appwriteAuth';
import { syncForegroundNearbyPresence } from '../src/services/foregroundNearbyPresence';

jest.mock('../src/services/nearby', () => ({
  getCurrentLocation: jest.fn(),
  hasForegroundLocationPermission: jest.fn(),
  LocationPermissionDeniedError: class MockLocationPermissionDeniedError extends Error {},
}));
jest.mock('../src/services/appwriteNearby', () => ({
  removeNearbyPresence: jest.fn(),
  syncNearbyPresence: jest.fn(),
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getRememberedUserId: jest.fn(),
}));

test('foreground location refresh is throttled per signed-in account', async () => {
  let ownerId = 'user_a';
  (getRememberedUserId as jest.Mock).mockImplementation(async () => ownerId);
  (hasForegroundLocationPermission as jest.Mock).mockResolvedValue(true);
  (getCurrentLocation as jest.Mock).mockResolvedValue({ latitude: 1, longitude: 2 });
  (syncNearbyPresence as jest.Mock).mockResolvedValue(undefined);

  expect(await syncForegroundNearbyPresence()).toBe(true);
  expect(await syncForegroundNearbyPresence()).toBe(false);
  expect(syncNearbyPresence).toHaveBeenCalledTimes(1);

  ownerId = 'user_b';
  expect(await syncForegroundNearbyPresence()).toBe(true);
  expect(syncNearbyPresence).toHaveBeenCalledTimes(2);
});

test('temporary GPS failure keeps the last valid nearby presence', async () => {
  (getRememberedUserId as jest.Mock).mockResolvedValue('user_gps_timeout');
  (hasForegroundLocationPermission as jest.Mock).mockResolvedValue(true);
  (getCurrentLocation as jest.Mock).mockRejectedValueOnce(new Error('GPS timeout'));
  (removeNearbyPresence as jest.Mock).mockClear();

  await expect(syncForegroundNearbyPresence()).rejects.toThrow('GPS timeout');
  expect(removeNearbyPresence).not.toHaveBeenCalled();
});

test('permission revoked during GPS lookup removes nearby presence', async () => {
  (getRememberedUserId as jest.Mock).mockResolvedValue('user_permission_revoked');
  (hasForegroundLocationPermission as jest.Mock)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  (getCurrentLocation as jest.Mock).mockRejectedValueOnce(new Error('Location denied'));
  (removeNearbyPresence as jest.Mock).mockResolvedValue(undefined);
  (removeNearbyPresence as jest.Mock).mockClear();

  await expect(syncForegroundNearbyPresence()).rejects.toThrow('Location denied');
  expect(removeNearbyPresence).toHaveBeenCalledTimes(1);
});

test('iOS GPS permission denial removes presence even without a silent permission API', async () => {
  (getRememberedUserId as jest.Mock).mockResolvedValue('user_ios_permission_revoked');
  (hasForegroundLocationPermission as jest.Mock).mockResolvedValue(true);
  (getCurrentLocation as jest.Mock).mockRejectedValueOnce(new LocationPermissionDeniedError('Location denied'));
  (removeNearbyPresence as jest.Mock).mockResolvedValue(undefined);
  (removeNearbyPresence as jest.Mock).mockClear();

  await expect(syncForegroundNearbyPresence()).rejects.toThrow('Location denied');
  expect(removeNearbyPresence).toHaveBeenCalledTimes(1);
});
