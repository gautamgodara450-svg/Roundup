import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'react-native';

// Dimensions are metadata only; never persist playback authorization here.
const CACHE_KEY = '@roundup/feed-video-dimensions/v1';
const ratios = new Map<string, number>();
const pending = new Map<string, Promise<number | undefined>>();
let restorePromise: Promise<void> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

export function restoreFeedVideoDimensionsCache(): Promise<void> {
  if (!restorePromise) restorePromise = AsyncStorage.getItem(CACHE_KEY).then(raw => {
    const stored: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(stored)) return;
    stored.slice(-300).forEach(entry => {
      if (Array.isArray(entry) && typeof entry[0] === 'string' &&
          Number.isFinite(entry[1]) && entry[1] > 0 && !ratios.has(entry[0])) {
        ratios.set(entry[0], entry[1]);
      }
    });
    while (ratios.size > 300) ratios.delete(ratios.keys().next().value!);
  }).catch(() => undefined);
  return restorePromise;
}
function mediaKey(uri: string): string {
  return /^https:\/\/stream\.mux\.com\//i.test(uri) ? uri.split('?')[0] : uri;
}
export function getFeedVideoAspectRatio(uri: string): number | undefined {
  return ratios.get(mediaKey(uri));
}
export function rememberFeedVideoAspectRatio(uri: string, ratio: number): void {
  if (!uri || !Number.isFinite(ratio) || ratio <= 0) return;
  const key = mediaKey(uri);
  ratios.delete(key);
  ratios.set(key, ratio);
  if (ratios.size > 300) ratios.delete(ratios.keys().next().value!);
  // Only persist public, query-free media identifiers. Signed/private URLs
  // must never end up in device metadata storage.
  if (/^https:\/\/stream\.mux\.com\//i.test(uri) && !saveTimer) {
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      const entries = [...ratios].filter(([url]) => /^https:\/\/stream\.mux\.com\/[^?]+$/i.test(url));
      AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entries)).catch(() => undefined);
    }, 1500);
  }
}

/** Read only the small HLS master playlist before laying out a video row. */
export function resolveFeedVideoAspectRatio(uri: string, thumbnailUri?: string): Promise<number | undefined> {
  const known = getFeedVideoAspectRatio(uri);
  if (known) return Promise.resolve(known);
  const isMux = /^https:\/\/stream\.mux\.com\/[^/?]+\.m3u8(?:\?|$)/i.test(uri);
  if (!isMux && !thumbnailUri) return Promise.resolve(undefined);
  const key = mediaKey(uri);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = (async () => {
    await restoreFeedVideoDimensionsCache();
    const restoredRatio = getFeedVideoAspectRatio(uri);
    if (restoredRatio) return restoredRatio;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      if (!isMux) return undefined;
      const response = await fetch(uri, { signal: controller.signal });
      if (!response.ok) return undefined;
      const playlist = await response.text();
      const dimensions = playlist.match(/^#EXT-X-STREAM-INF:[^\r\n]*\bRESOLUTION=(\d+)x(\d+)/im);
      if (!dimensions || Number(dimensions[2]) <= 0) return undefined;
      const ratio = Number(dimensions[1]) / Number(dimensions[2]);
      rememberFeedVideoAspectRatio(uri, ratio);
      return getFeedVideoAspectRatio(uri);
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  })().then(async ratio => {
    if (ratio || !thumbnailUri) return ratio;
    // A timed-out/variant HLS manifest must not force a landscape poster into
    // a portrait card. Read the actual poster dimensions before mounting it.
    const posterRatio = await new Promise<number | undefined>(resolve => {
      const timer = setTimeout(() => resolve(undefined), 1500);
      Image.getSize(thumbnailUri, (w, h) => {
        clearTimeout(timer);
        resolve(w > 0 && h > 0 ? w / h : undefined);
      }, () => { clearTimeout(timer); resolve(undefined); });
    });
    if (posterRatio) rememberFeedVideoAspectRatio(uri, posterRatio);
    return posterRatio;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
