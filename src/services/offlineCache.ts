import ReactNativeBlobUtil from 'react-native-blob-util';
import AsyncStorage from '@react-native-async-storage/async-storage';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const REMEMBERED_USER_ID_KEY = 'roundup:remembered-user-id';
const cacheOperations = new Map<string, Promise<void>>();

type CachedValue<T> = { ownerId: string; savedAt: number; value: T };

const cachePath = (key: string) =>
  `${ReactNativeBlobUtil.fs.dirs.DocumentDir}/roundup-offline-${key}.json`;

function enqueueCacheOperation(key: string, operation: () => Promise<void>) {
  const previous = cacheOperations.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(operation);
  cacheOperations.set(key, next);
  next.finally(() => {
    if (cacheOperations.get(key) === next) cacheOperations.delete(key);
  }).catch(() => undefined);
  return next;
}

/** Account-bound last-known UI data. Every entry is checked against the
 * remembered user id and all known keys are removed during sign-out. */
export async function readOfflineCache<T>(key: string, ownerId: string | null): Promise<T | undefined> {
  if (!ownerId) return undefined;
  try {
    await cacheOperations.get(key)?.catch(() => undefined);
    const path = cachePath(key);
    const exists = await ReactNativeBlobUtil.fs.exists(path);
    if (!exists) return undefined;
    const raw = await ReactNativeBlobUtil.fs.readFile(path, 'utf8');
    if (!raw) return undefined;
    const cached = JSON.parse(raw) as CachedValue<T>;
    if (!cached?.savedAt || Date.now() - cached.savedAt > MAX_AGE_MS) return undefined;
    if (!cached.ownerId || cached.ownerId !== ownerId) return undefined;
    return cached.value;
  } catch {
    return undefined;
  }
}

export async function writeOfflineCache<T>(key: string, ownerId: string, value: T): Promise<void> {
  if (!ownerId) return;
  try {
    await enqueueCacheOperation(key, async () => {
      // A request started by the previous account can finish after logout.
      // Re-check durable auth ownership inside the serialized write so that
      // stale work cannot recreate data that logout has already removed.
      const activeOwnerId = await AsyncStorage.getItem(REMEMBERED_USER_ID_KEY).catch(() => null);
      if (activeOwnerId !== ownerId) return;
      await ReactNativeBlobUtil.fs.writeFile(
        cachePath(key),
        JSON.stringify({ ownerId, savedAt: Date.now(), value }),
        'utf8',
      );
    });
  } catch {
    // Caching is optional; never interrupt the screen when device storage is full.
  }
}

/**
 * Public feed cache is deliberately short lived, but it must still be cleared
 * when a device changes account. This prevents an old account's personalized
 * feed ordering from flashing while the next account is authenticating.
 */
export async function clearOfflineCache(key: string): Promise<void> {
  try {
    await enqueueCacheOperation(key, async () => {
      const path = cachePath(key);
      const exists = await ReactNativeBlobUtil.fs.exists(path);
      if (exists) await ReactNativeBlobUtil.fs.unlink(path);
    });
  } catch {
    // Cache cleanup must never prevent logout or account switching.
  }
}

export async function clearAllOfflineCaches(): Promise<void> {
  await Promise.all([
    clearOfflineCache('feed'),
    clearOfflineCache('feed-v2'),
    clearOfflineCache('feed-following-v1'),
    clearOfflineCache('vids'),
    clearOfflineCache('vids-v2'),
    clearOfflineCache('profile-header-v1'),
    clearOfflineCache('profile-identities-v1'),
    clearOfflineCache('chats-v1'),
    clearOfflineCache('chats-v3'),
    clearOfflineCache('notifications-v1'),
  ]);
}
