import AsyncStorage from '@react-native-async-storage/async-storage';

type PhotoDimensions = { width: number; height: number };

const MAX_CACHED_PHOTOS = 300;
const CACHE_KEY = '@roundup/feed-photo-dimensions/v1';
const dimensionsByUrl = new Map<string, PhotoDimensions>();
let restorePromise: Promise<void> | undefined;
let restored = false;
let dirty = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function trimCache() {
  while (dimensionsByUrl.size > MAX_CACHED_PHOTOS) {
    const oldestUrl = dimensionsByUrl.keys().next().value;
    if (!oldestUrl) break;
    dimensionsByUrl.delete(oldestUrl);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    if (!dirty) return;
    dirty = false;
    AsyncStorage.setItem(CACHE_KEY, JSON.stringify([...dimensionsByUrl])).catch(() => {
      // The in-memory cache still prevents repeat layout changes this session.
      dirty = true;
    });
  }, 1500);
}

export function restoreFeedPhotoDimensionsCache(): Promise<void> {
  if (restorePromise) return restorePromise;
  restorePromise = AsyncStorage.getItem(CACHE_KEY)
    .then(raw => {
      const stored = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(stored)) return;
      const liveEntries = [...dimensionsByUrl];
      dimensionsByUrl.clear();
      stored.slice(-MAX_CACHED_PHOTOS).forEach(entry => {
        if (!Array.isArray(entry) || entry.length !== 2) return;
        const [url, dimensions] = entry;
        if (typeof url !== 'string' || !dimensions || typeof dimensions !== 'object') return;
        const { width, height } = dimensions;
        if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
          dimensionsByUrl.set(url, { width, height });
        }
      });
      liveEntries.forEach(([url, dimensions]) => dimensionsByUrl.set(url, dimensions));
      trimCache();
    })
    .catch(() => undefined)
    .then(() => {
      restored = true;
      if (dirty) scheduleSave();
    });
  return restorePromise;
}

export function getCachedFeedPhotoDimensions(urls: string[]): Record<string, PhotoDimensions> {
  const result: Record<string, PhotoDimensions> = {};
  urls.forEach(url => {
    const dimensions = dimensionsByUrl.get(url);
    if (dimensions) result[url] = dimensions;
  });
  return result;
}

export function rememberFeedPhotoDimensions(url: string, width: number, height: number) {
  if (!url || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const previous = dimensionsByUrl.get(url);
  if (previous?.width === width && previous.height === height) return;
  dimensionsByUrl.delete(url);
  dimensionsByUrl.set(url, { width, height });
  trimCache();
  dirty = true;
  if (restored) scheduleSave();
  else restoreFeedPhotoDimensionsCache().catch(() => undefined);
}
