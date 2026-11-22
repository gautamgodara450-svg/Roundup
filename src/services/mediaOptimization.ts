import { Image as ImageCompressor } from 'react-native-compressor';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { getFeatureFlags } from './featureFlags';

type LocalMedia = {
  fileSize?: number;
  fileName?: string;
  name?: string;
  originalPath?: string;
  type?: string;
  uri: string;
};

export type OptimizedImage<T extends LocalMedia> = T & {
  optimizedTemporaryPath?: string;
};

const normalizedPath = (uri: string) => uri.replace(/^file:\/\//, '');

const isAnimatedGif = (media: LocalMedia) =>
  media.type?.toLowerCase() === 'image/gif' || /\.gif(?:[?#]|$)/i.test(`${media.fileName || media.name || ''} ${media.uri}`);

/** Compresses upload images on-device. Videos never pass through this path. */
export async function optimizeImageForUpload<T extends LocalMedia>(media: T): Promise<OptimizedImage<T>> {
  if (!media.uri || media.type?.startsWith('video/') || isAnimatedGif(media)) return media;

  const preserveTransparency = media.type?.toLowerCase() === 'image/png' || /\.png(?:[?#]|$)/i.test(media.fileName || media.name || '');
  const configuredQuality = getFeatureFlags().media_uploads.payload.imageQuality;
  const quality = Math.max(0.5, Math.min(0.9, configuredQuality));
  try {
    const compressedUri = await ImageCompressor.compress(media.uri, {
      compressionMethod: 'manual',
      // 1440 px preserves a crisp full-aspect feed image on modern phones
      // without paying the upload/storage cost of a 4K gallery original.
      maxHeight: 1440,
      maxWidth: 1440,
      output: preserveTransparency ? 'png' : 'jpg',
      quality,
      returnableOutputType: 'uri',
    });
    if (!compressedUri || normalizedPath(compressedUri) === normalizedPath(media.uri)) return media;

    const compressedPath = normalizedPath(compressedUri);
    const stat = await ReactNativeBlobUtil.fs.stat(compressedPath).catch(() => undefined);
    const extension = preserveTransparency ? 'png' : 'jpg';
    const originalName = media.fileName || media.name || `roundup-${Date.now()}`;
    const outputName = originalName.replace(/\.[^.]+$/, '') + `.${extension}`;
    return {
      ...media,
      fileName: outputName,
      name: outputName,
      fileSize: stat?.size || media.fileSize,
      originalPath: compressedPath,
      optimizedTemporaryPath: compressedPath,
      type: preserveTransparency ? 'image/png' : 'image/jpeg',
      uri: compressedUri.startsWith('file://') ? compressedUri : `file://${compressedUri}`,
    };
  } catch {
    // Selection should still upload when a device codec cannot decode a rare format.
    return media;
  }
}

export async function releaseOptimizedImage(media?: { optimizedTemporaryPath?: string }) {
  const path = media?.optimizedTemporaryPath;
  if (!path) return;
  await ReactNativeBlobUtil.fs.unlink(normalizedPath(path)).catch(() => undefined);
}
