import { getCurrentLocation, hasForegroundLocationPermission, LocationPermissionDeniedError } from './nearby';
import { removeNearbyPresence, syncNearbyPresence } from './appwriteNearby';
import { getRememberedUserId } from './appwriteAuth';

const SYNC_INTERVAL_MS = 2 * 60_000;
let lastSyncAt = 0;
let lastSyncOwnerId = '';
let syncInFlight: Promise<boolean> | undefined;

/**
 * Updates presence only while the person is actively using Roundup. It never
 * starts a foreground service or displays an ongoing Android notification.
 */
export async function syncForegroundNearbyPresence() {
  const ownerId = await getRememberedUserId();
  if (!ownerId) return false;
  if (ownerId !== lastSyncOwnerId) {
    lastSyncOwnerId = ownerId;
    lastSyncAt = 0;
    // An old account's in-flight result must not suppress the new account's
    // first location refresh after a sign-in switch.
    if (syncInFlight) await syncInFlight.catch(() => undefined);
  }
  if (Date.now() - lastSyncAt < SYNC_INTERVAL_MS) return false;
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    if (await getRememberedUserId() !== ownerId) return false;
    if (!(await hasForegroundLocationPermission())) {
      // Revoking OS permission removes the owner's private presence row.
      if (await getRememberedUserId() !== ownerId) return false;
      await removeNearbyPresence();
      if (lastSyncOwnerId === ownerId) lastSyncAt = Date.now();
      return false;
    }
    try {
      const location = await getCurrentLocation();
      if (await getRememberedUserId() !== ownerId) return false;
      // Visibility is controlled by showLocation on the server. A hidden
      // owner still needs a fresh private origin to read People and Now Feed.
      await syncNearbyPresence(location);
    } catch (error) {
      // A GPS timeout is not a privacy opt-out. Keep the last valid row until
      // its server freshness window expires; remove it only if permission
      // was revoked or permission status cannot be verified safely.
      if (await getRememberedUserId() === ownerId &&
          (error instanceof LocationPermissionDeniedError ||
            !(await hasForegroundLocationPermission().catch(() => false)))) {
        await removeNearbyPresence().catch(() => undefined);
      }
      if (lastSyncOwnerId === ownerId) lastSyncAt = Date.now();
      throw error;
    }
    if (lastSyncOwnerId === ownerId) lastSyncAt = Date.now();
    return true;
  })().finally(() => {
    syncInFlight = undefined;
  });
  return syncInFlight;
}
