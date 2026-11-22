import ReactNativeBlobUtil from 'react-native-blob-util';
import { getVideoMetaData } from 'react-native-compressor';
import type { VideoEditSettings } from '../components/VideoEditor';
import type { QueuedMedia } from './postUploadQueue';
import { Platform } from 'react-native';
import { localFilePath, localFileUri } from '../utils/mediaFileUri';
import { resolveLocalVideoUri } from './localVideoSource';

export type EditedVideo = {
  media: QueuedMedia;
  settings: VideoEditSettings;
};

const editsRequireExport = (settings: VideoEditSettings) => {
  const duration = Math.max(0, settings.duration || 0);
  const trimEnd = settings.trimEnd || duration;
  return settings.muted ||
    Math.abs(settings.rate - 1) > 0.01 ||
    settings.trimStart > 0.05 ||
    (duration > 0 && trimEnd < duration - 0.05);
};

/**
 * Bakes trim, mute and speed into a single local MP4 before upload. This keeps
 * the unedited source off the network and prevents Mux from creating a second
 * clip asset for one post.
 */
export async function exportEditedVideo(
  media: QueuedMedia,
  settings: VideoEditSettings,
): Promise<EditedVideo> {
  if (!editsRequireExport(settings)) return { media, settings };

  const sourceUri = await resolveLocalVideoUri(media.uri);
  const sourcePath = Platform.OS === 'ios' ? sourceUri : localFilePath(sourceUri);
  const duration = Math.max(0.25, settings.duration || 0.25);
  const startSeconds = Math.max(0, Math.min(settings.trimStart, duration - 0.25));
  const endSeconds = Math.max(startSeconds + 0.25, Math.min(settings.trimEnd || duration, duration));
  const { trim } = require('react-native-video-trim') as typeof import('react-native-video-trim');
  const result = await trim(sourcePath, {
    enablePreciseTrimming: true,
    endTime: Math.round(endSeconds * 1_000),
    outputExt: 'mp4',
    removeAudio: settings.muted,
    speed: Math.min(2, Math.max(0.5, settings.rate)),
    startTime: Math.round(startSeconds * 1_000),
  });

  if (!result.success || !result.outputPath) {
    throw new Error('The edited video could not be exported.');
  }

  const outputPath = localFilePath(result.outputPath);
  const outputUri = localFileUri(result.outputPath);
  const [metadata, stat] = await Promise.all([
    getVideoMetaData(outputUri),
    ReactNativeBlobUtil.fs.stat(outputPath),
  ]);
  const outputDuration = Number(metadata.duration) || Math.max(0.25, (endSeconds - startSeconds) / settings.rate);

  return {
    media: {
      ...media,
      duration: outputDuration,
      fileName: media.fileName?.replace(/\.[^.]+$/, '.mp4') || `roundup-edited-${Date.now()}.mp4`,
      fileSize: Number(stat.size) || undefined,
      height: Number(metadata.height) || media.height,
      originalPath: undefined,
      temporaryPath: outputPath,
      type: 'video/mp4',
      uri: outputUri,
      width: Number(metadata.width) || media.width,
    },
    // All transformations now exist in the file itself. Resetting these avoids
    // applying them again in previews, playback, or the Mux processing path.
    settings: {
      duration: outputDuration,
      muted: false,
      overlayText: settings.overlayText,
      rate: 1,
      trimEnd: outputDuration,
      trimStart: 0,
    },
  };
}
