import { PermissionsAndroid, Platform } from 'react-native';
import Geolocation, { PositionError } from 'react-native-geolocation-service';

export class LocationPermissionDeniedError extends Error {}
export class LocationAccuracyError extends Error {}
/** Temporary provider failure, not a permission revocation. */
export class LocationUnavailableError extends Error {}

export type Coordinates = {
  latitude: number;
  longitude: number;
  accuracy?: number;
  sampledAt?: number;
};

export type NearbyUser = {
  id: string;
  isSelf?: boolean;
  name: string;
  username: string;
  image: string;
  isFollower: boolean;
  distanceMeters: number;
  locationUpdatedAt?: string;
  isLocationStale?: boolean;
};

/** Coordinates used for proximity filtering, independent of the visible place tag. */
export async function getPostingLocation(): Promise<Coordinates | undefined> {
  try {
    if (!(await requestForegroundLocationPermission())) return undefined;
    // A post's immutable place must come from a fresh fix, not the cached
    // position used for ordinary nearby browsing. Never substitute a profile
    // location or the viewer's coordinates if GPS cannot provide one.
    try {
      return await getCurrentLocation(0);
    } catch (error) {
      if (!(error instanceof LocationAccuracyError)) throw error;
      return await getCurrentLocation(0);
    }
  } catch {
    return undefined;
  }
}

// Everyone is visible only when very close. Followers get an extended range.
export const NEARBY_RADIUS_METERS = 100;

export function formatDistance(distanceMeters: number): string {
  if (distanceMeters < 1_000) return `${Math.round(distanceMeters)} m`;
  return `${(distanceMeters / 1_000).toFixed(1)} km`;
}

export async function requestForegroundLocationPermission(): Promise<boolean> {
  if (Platform.OS === 'ios') {
    return (await Geolocation.requestAuthorization('whenInUse')) === 'granted';
  }
  if (Platform.OS !== 'android') return true;

  const permissions = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
    PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION,
  ]);

  return (
    permissions[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
      PermissionsAndroid.RESULTS.GRANTED ||
    permissions[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION] ===
      PermissionsAndroid.RESULTS.GRANTED
  );
}

/** Check silently; do not show a permission prompt from background UI. */
export async function hasForegroundLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const [fine, coarse] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION),
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION),
  ]);
  return fine || coarse;
}

export function getCurrentLocation(maximumAge = 30_000): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(
      position => {
        const { latitude, longitude, accuracy } = position.coords;
        const age = Date.now() - position.timestamp;
        // High-accuracy mode is a request, not a guarantee. Never replace a
        // good nearby position with a coarse/network fix or an expired sample.
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
            !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
            !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > 50 ||
            !Number.isFinite(age) || age < -5_000 || age > 90_000) {
          reject(new LocationAccuracyError('Waiting for a precise location. Enable precise location access.'));
          return;
        }
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy,
          sampledAt: position.timestamp,
        });
      },
      error => reject(error.code === PositionError.PERMISSION_DENIED
        ? new LocationPermissionDeniedError(error.message)
        : error.code === 2 || error.code === 3
          ? new LocationUnavailableError(error.message)
          : new Error(error.message)),
      {
        enableHighAccuracy: true,
        timeout: 15_000,
        maximumAge,
        showLocationDialog: true,
      },
    );
  });
}

