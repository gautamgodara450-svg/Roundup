import Geolocation from 'react-native-geolocation-service';
import { getCurrentLocation, getPostingLocation, LocationPermissionDeniedError } from '../src/services/nearby';
import { PermissionsAndroid, Platform } from 'react-native';

jest.mock('react-native-geolocation-service', () => ({
  __esModule: true,
  default: { getCurrentPosition: jest.fn() },
  PositionError: { PERMISSION_DENIED: 1 },
}));

test('GPS permission denial is distinguishable from a temporary GPS timeout', async () => {
  jest.mocked(Geolocation.getCurrentPosition).mockImplementationOnce((_success, failure) => {
    failure?.({ code: 1, message: 'Location denied' } as any);
  });
  await expect(getCurrentLocation()).rejects.toBeInstanceOf(LocationPermissionDeniedError);

  jest.mocked(Geolocation.getCurrentPosition).mockImplementationOnce((_success, failure) => {
    failure?.({ code: 3, message: 'GPS timeout' } as any);
  });
  await expect(getCurrentLocation()).rejects.not.toBeInstanceOf(LocationPermissionDeniedError);
});

test('posting requests a fresh uncached fix and retries a coarse sample', async () => {
  const previousOS = Platform.OS;
  Platform.OS = 'android';
  const permission = jest.spyOn(PermissionsAndroid, 'requestMultiple').mockImplementation(async permissions => Object.fromEntries(permissions.map(item => [item, PermissionsAndroid.RESULTS.GRANTED])) as Awaited<ReturnType<typeof PermissionsAndroid.requestMultiple>>);
  const timestamp = Date.now();
  jest.mocked(Geolocation.getCurrentPosition)
    .mockImplementationOnce(success => success({ coords: { latitude: 28, longitude: 77, accuracy: 900 }, timestamp } as any))
    .mockImplementationOnce(success => success({ coords: { latitude: 29, longitude: 78, accuracy: 10 }, timestamp } as any));
  try {
    await expect(getPostingLocation()).resolves.toMatchObject({ latitude: 29, longitude: 78 });
    expect(Geolocation.getCurrentPosition).toHaveBeenLastCalledWith(expect.any(Function), expect.any(Function), expect.objectContaining({ maximumAge: 0 }));
  } finally {
    permission.mockRestore();
    Platform.OS = previousOS;
  }
});

test.each([
  { accuracy: 500, age: 0 },
  { accuracy: 0, age: 0 },
  { accuracy: 15, age: 120_000 },
  { accuracy: 15, age: -10_000 },
])('rejects inaccurate/stale fixes without treating them as permission revocation: %j', async ({ accuracy, age }) => {
  jest.mocked(Geolocation.getCurrentPosition).mockImplementationOnce(success => {
    success({ coords: { latitude: 28, longitude: 77, accuracy }, timestamp: Date.now() - age } as any);
  });
  await expect(getCurrentLocation()).rejects.toThrow('precise location');
});

test('returns quality metadata for a fresh precise position', async () => {
  const timestamp = Date.now();
  jest.mocked(Geolocation.getCurrentPosition).mockImplementationOnce(success => {
    success({ coords: { latitude: 28, longitude: 77, accuracy: 12 }, timestamp } as any);
  });
  await expect(getCurrentLocation()).resolves.toEqual({ latitude: 28, longitude: 77, accuracy: 12, sampledAt: timestamp });
});
