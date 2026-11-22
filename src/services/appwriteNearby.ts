import { executeAppwriteFunction } from './appwrite';
import { appConfig } from '../config/environment';
import { getCurrentLocation, LocationAccuracyError, LocationUnavailableError, type Coordinates, type NearbyUser } from './nearby';
import type { PostRow } from './appwriteContent';
import { getAuthGeneration } from './appwriteAuth';

export type NearbyPostRow = PostRow & { distanceMeters: number };

let originRepair: { generation: number; promise: Promise<void> } | undefined;

function isExpiredOrigin(error: unknown) {
  return error instanceof Error && /nearby presence is (?:stale|missing)|Row with the requested ID.*could not be found/i.test(error.message);
}

/** Share one fresh GPS repair between People polling and Now Feed reads. */
function repairNearbyOrigin(generation: number): Promise<void> {
  if (originRepair?.generation === generation) return originRepair.promise;
  const promise = (async () => {
    const location = await getCurrentLocation(0);
    if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
    await syncNearbyPresence(location);
    if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
  })();
  const repair = { generation, promise };
  originRepair = repair;
  promise.finally(() => { if (originRepair === repair) originRepair = undefined; }).catch(() => undefined);
  return promise;
}

async function readWithFreshOrigin<T>(read: () => Promise<T>): Promise<T> {
  const generation = getAuthGeneration();
  try {
    const result = await read();
    if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
    return result;
  } catch (error) {
    if (generation !== getAuthGeneration() || !isExpiredOrigin(error)) throw error;
    await repairNearbyOrigin(generation);
    const result = await read();
    if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
    return result;
  }
}

export async function syncNearbyPresence(coordinates: Coordinates): Promise<void> {
  await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
    action: 'update_nearby_presence',
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    ...(coordinates.accuracy !== undefined ? { accuracy: coordinates.accuracy } : {}),
    ...(coordinates.sampledAt !== undefined ? { sampledAt: coordinates.sampledAt } : {}),
  });
}

export async function removeNearbyPresence(): Promise<void> {
  await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
    action: 'update_nearby_presence',
    remove: true,
  });
}

async function readNearbyUsersFromServer(): Promise<NearbyUser[]> {
  const result = await executeAppwriteFunction<{ users?: NearbyUser[] }>(
    appConfig.appwriteMessageFunctionId,
    { action: 'list_nearby_users', includeLastKnown: true },
  );
  if (!Array.isArray(result?.users)) {
    throw new Error('Nearby people returned an incomplete response.');
  }
  return result.users;
}

export async function getAppwriteNearbyUsers(_origin?: Coordinates): Promise<NearbyUser[]> {
  return readWithFreshOrigin(readNearbyUsersFromServer);
}

/** A rejected GPS fix must not prevent browsing from a still-fresh server origin. */
export async function refreshNearbyUsers(onValidatedUsers?: (users: NearbyUser[]) => void): Promise<NearbyUser[]> {
  const generation = getAuthGeneration();
  if (onValidatedUsers) {
    // The screen has checked OS permission. Paint a server-validated origin
    // immediately while GPS refreshes; never extend or fabricate its age.
    try {
      const users = await readNearbyUsersFromServer();
      if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
      onValidatedUsers(users);
    } catch {
      if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
      // Missing/expired origins must still acquire a fresh precise fix below.
    }
  }
  try {
    let location: Coordinates;
    try {
      location = await getCurrentLocation();
    } catch (error) {
      if (!(error instanceof LocationAccuracyError)) throw error;
      location = await getCurrentLocation(0);
    }
    if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
    await syncNearbyPresence(location);
  } catch (error) {
    if (!(error instanceof LocationAccuracyError) && !(error instanceof LocationUnavailableError)) throw error;
    // list_nearby_users validates the owner's origin freshness on the server.
    // Never fabricate coordinates, extend their lifetime, or bypass permission.
  }
  if (generation !== getAuthGeneration()) throw new Error('Nearby account changed.');
  return getAppwriteNearbyUsers();
}

export async function getAppwriteNearbyPosts(): Promise<NearbyPostRow[]> {
  const result = await readWithFreshOrigin(() => executeAppwriteFunction<{ posts?: NearbyPostRow[] }>(
    appConfig.appwriteMessageFunctionId,
    { action: 'list_nearby_posts' },
  ));
  if (!Array.isArray(result?.posts)) throw new Error('Nearby posts returned an incomplete response.');
  return result.posts;
}
