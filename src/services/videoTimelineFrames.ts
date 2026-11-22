import { createThumbnail } from 'react-native-create-thumbnail';
import { Platform } from 'react-native';
import { thumbnailInputUri } from '../utils/mediaFileUri';

export const VIDEO_TIMELINE_FRAME_COUNT = 7;

const frameCache = new Map<string, string>();
const pendingFrames = new Map<string, Promise<string>>();
const MAX_CACHED_FRAMES = 56;

function frameAt(uri: string, timestamp: number) {
  const key = `${uri}:${timestamp}`;
  const cached = frameCache.get(key);
  if (cached) return Promise.resolve(cached);
  const pending = pendingFrames.get(key);
  if (pending) return pending;

  const request = createThumbnail({
    url: thumbnailInputUri(uri, Platform.OS),
    timeStamp: timestamp,
    maxWidth: 120,
    maxHeight: 80,
  }).then(result => {
    const thumbnailUri = result.path.startsWith('file://') ? result.path : `file://${result.path}`;
    frameCache.set(key, thumbnailUri);
    if (frameCache.size > MAX_CACHED_FRAMES) frameCache.delete(frameCache.keys().next().value as string);
    return thumbnailUri;
  }).finally(() => pendingFrames.delete(key));
  pendingFrames.set(key, request);
  return request;
}

/** Decode frames one at a time so UHD source videos do not overwhelm memory. */
export async function loadVideoTimelineFrames(
  uri: string,
  durationSeconds: number,
  onFrame: (index: number, frameUri: string) => void,
) {
  if (!uri || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
  for (let index = 0; index < VIDEO_TIMELINE_FRAME_COUNT; index += 1) {
    const timestamp = Math.round(Math.max(0, Math.min(durationSeconds - 0.1,
      durationSeconds * (index + 0.5) / VIDEO_TIMELINE_FRAME_COUNT)) * 1000);
    try {
      onFrame(index, await frameAt(uri, timestamp));
    } catch {
      // The trim control remains usable if a codec cannot produce a frame.
    }
  }
}
