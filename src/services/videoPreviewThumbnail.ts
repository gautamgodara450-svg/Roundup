import { createThumbnail } from 'react-native-create-thumbnail';
import { Platform } from 'react-native';
import { thumbnailInputUri } from '../utils/mediaFileUri';

const thumbnails = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

export function getVideoPreviewThumbnail(uri: string): Promise<string> {
  const cached = thumbnails.get(uri);
  if (cached) return Promise.resolve(cached);
  const active = pending.get(uri);
  if (active) return active;

  const request = createThumbnail({
    url: thumbnailInputUri(uri, Platform.OS),
    timeStamp: 1000,
    maxWidth: 720,
    maxHeight: 720,
  }).then(result => {
    const thumbnailUri = result.path.startsWith('file://') ? result.path : `file://${result.path}`;
    thumbnails.set(uri, thumbnailUri);
    if (thumbnails.size > 40) thumbnails.delete(thumbnails.keys().next().value as string);
    return thumbnailUri;
  }).finally(() => pending.delete(uri));
  pending.set(uri, request);
  return request;
}
