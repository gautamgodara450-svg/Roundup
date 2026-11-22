import ReactNativeBlobUtil from 'react-native-blob-util';
import { executeAppwriteFunction } from './appwrite';
import { appConfig } from '../config/environment';

const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;
const PROCESSING_TIMEOUT_MS = 5 * 60_000;
const DIRECT_UPLOAD_TIMEOUT_MS = 5 * 60_000;

type MuxUpload = {
  playbackUrl?: string;
  status?: string;
  thumbnailUrl?: string;
  uploadId: string;
  uploadUrl?: string;
};
type MuxUploadStatus = {
  playbackUrl?: string;
  status: string;
  thumbnailUrl?: string;
};
type MuxClip = {
  assetId?: string;
  clipId?: string;
  fingerprint?: string;
  playbackUrl?: string;
  status?: string;
  thumbnailUrl?: string;
};

type VideoTrim = { duration: number; trimEnd: number; trimStart: number };
type UploadCancellation = {
  isCancelled: () => boolean;
  registerNativeCancel: (cancel?: () => void) => void;
};

const throwIfCancelled = (cancellation?: UploadCancellation) => {
  if (cancellation?.isCancelled()) throw new Error('Video upload was cancelled.');
};

export async function discardUnusedMuxUpload(input: { fingerprint?: string; playbackUrl?: string }) {
  if (!input.fingerprint && !input.playbackUrl) return false;
  const result = await executeAppwriteFunction<{ deleted?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'discard_mux_upload',
    fingerprint: input.fingerprint,
    playbackUrl: input.playbackUrl,
  });
  return Boolean(result.deleted);
}

const sleep = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

async function resolveLocalPath(file: { originalPath?: string; uri: string }) {
  let temporaryPath: string | undefined;
  let localPath = (file.originalPath || file.uri).replace(/^file:\/\//, '');
  if (file.uri.startsWith('content://')) {
    temporaryPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/mux-${Date.now()}.mp4`;
    await ReactNativeBlobUtil.MediaCollection.copyToInternal(file.uri, temporaryPath);
    localPath = (await ReactNativeBlobUtil.fs.stat(temporaryPath)).path;
  }
  return { localPath, temporaryPath };
}

/** Uploads directly to Mux using its temporary signed URL. No Mux credential
 * is ever present in the app; they stay in the Appwrite Function. */
export async function uploadVideoToMux(
  file: { originalPath?: string; type?: string; uri: string },
  onState?: (message: string, transferProgress?: number) => void,
  trim?: VideoTrim,
  onTracker?: (fingerprint: string) => void | Promise<void>,
  cancellation?: UploadCancellation,
): Promise<{ fingerprint: string; playbackUrl: string; thumbnailUrl: string }> {
  let temporaryPath: string | undefined;
  try {
    const resolved = await resolveLocalPath(file);
    temporaryPath = resolved.temporaryPath;
    const fingerprint = await ReactNativeBlobUtil.fs.hash(resolved.localPath, 'sha256');
    throwIfCancelled(cancellation);
    await onTracker?.(fingerprint);
    throwIfCancelled(cancellation);
    const created = await executeAppwriteFunction<MuxUpload>(MESSAGE_FUNCTION_ID, {
      action: 'create_mux_upload',
      fingerprint,
    });
    if (cancellation?.isCancelled()) {
      await discardUnusedMuxUpload({ fingerprint }).catch(() => false);
      throwIfCancelled(cancellation);
    }
    if (created.status === 'ready' && created.playbackUrl) {
      if (trim && isTrimmed(trim)) {
        try {
          const clip = await createMuxClip(created.playbackUrl, trim, onState, onTracker, cancellation);
          await discardUnusedMuxUpload({ fingerprint }).catch(() => false);
          return { ...clip, fingerprint: clip.fingerprint || fingerprint };
        } catch (error) {
          if (cancellation?.isCancelled()) await discardUnusedMuxUpload({ fingerprint }).catch(() => false);
          throw error;
        }
      }
      return { fingerprint, playbackUrl: created.playbackUrl, thumbnailUrl: created.thumbnailUrl || '' };
    }
    if (!created.uploadId || !created.uploadUrl) throw new Error('Mux did not create an upload URL.');

    onState?.('Uploading video…');
    const nativeUpload = ReactNativeBlobUtil.fetch(
      'PUT',
      created.uploadUrl,
      { 'Content-Type': file.type || 'video/mp4' },
      ReactNativeBlobUtil.wrap(resolved.localPath),
    );
    nativeUpload.uploadProgress({ interval: 250 }, (sent, total) => {
      if (total > 0 && !cancellation?.isCancelled()) {
        onState?.('Uploading video…', Math.min(1, Math.max(0, sent / total)));
      }
    });
    cancellation?.registerNativeCancel(() => { nativeUpload.cancel(); });
    if (cancellation?.isCancelled()) nativeUpload.cancel();
    let uploadTimeout: ReturnType<typeof setTimeout> | undefined;
    const response = await Promise.race([
      nativeUpload,
      new Promise<never>((_, reject) => {
        uploadTimeout = setTimeout(() => {
          nativeUpload.cancel();
          reject(new Error('Video upload timed out. Check your connection and retry.'));
        }, DIRECT_UPLOAD_TIMEOUT_MS);
      }),
    ]).finally(() => {
      if (uploadTimeout) clearTimeout(uploadTimeout);
      cancellation?.registerNativeCancel(undefined);
    });
    throwIfCancelled(cancellation);
    const statusCode = response.info().status;
    if (statusCode < 200 || statusCode >= 300) {
      throw new Error(`Mux upload failed (${statusCode}).`);
    }

    const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
    while (Date.now() < deadline) {
      throwIfCancelled(cancellation);
      onState?.('Preparing video…');
      const upload = await executeAppwriteFunction<MuxUploadStatus>(MESSAGE_FUNCTION_ID, {
        action: 'get_mux_upload_status',
        fingerprint,
        uploadId: created.uploadId,
      });
      if (upload.status === 'ready' && upload.playbackUrl) {
        if (trim && isTrimmed(trim)) {
          try {
            const clip = await createMuxClip(upload.playbackUrl, trim, onState, onTracker, cancellation);
            await discardUnusedMuxUpload({ fingerprint }).catch(() => false);
            return { ...clip, fingerprint: clip.fingerprint || fingerprint };
          } catch (error) {
            if (cancellation?.isCancelled()) await discardUnusedMuxUpload({ fingerprint }).catch(() => false);
            throw error;
          }
        }
        return { fingerprint, playbackUrl: upload.playbackUrl, thumbnailUrl: upload.thumbnailUrl || '' };
      }
      if (upload.status === 'errored' || upload.status === 'cancelled' || upload.status === 'timed_out') {
        throw new Error('Mux could not process this video. Please try another MP4 video.');
      }
      await sleep(3000);
    }
    throw new Error('Video is still processing. Please try again shortly.');
  } finally {
    cancellation?.registerNativeCancel(undefined);
    if (temporaryPath) ReactNativeBlobUtil.fs.unlink(temporaryPath).catch(() => undefined);
  }
}

const isTrimmed = (trim: VideoTrim) =>
  trim.trimStart > 0.1 || (trim.duration > 0 && trim.trimEnd < trim.duration - 0.1);

async function createMuxClip(
  sourcePlaybackUrl: string,
  trim: VideoTrim,
  onState?: (message: string) => void,
  onTracker?: (fingerprint: string) => void | Promise<void>,
  cancellation?: UploadCancellation,
): Promise<{ fingerprint?: string; playbackUrl: string; thumbnailUrl: string }> {
  onState?.('Trimming video…');
  const createDeadline = Date.now() + 90_000;
  let created: MuxClip = {};
  while (Date.now() < createDeadline && !created.assetId) {
    throwIfCancelled(cancellation);
    created = await executeAppwriteFunction<MuxClip>(MESSAGE_FUNCTION_ID, {
      action: 'create_mux_clip',
      endTime: trim.trimEnd,
      sourcePlaybackUrl,
      startTime: trim.trimStart,
    });
    if (created.fingerprint) await onTracker?.(created.fingerprint);
    if (cancellation?.isCancelled()) {
      await discardUnusedMuxUpload({ fingerprint: created.fingerprint, playbackUrl: created.playbackUrl }).catch(() => false);
      throwIfCancelled(cancellation);
    }
    if (created.status === 'errored') throw new Error('Mux could not start the trim job.');
    if (!created.assetId) await sleep(1500);
  }
  if (!created.assetId) throw new Error('Mux could not start the trim job.');
  if (created.status === 'ready' && created.playbackUrl) {
    return { fingerprint: created.fingerprint, playbackUrl: created.playbackUrl, thumbnailUrl: created.thumbnailUrl || '' };
  }
  const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
  while (Date.now() < deadline) {
    throwIfCancelled(cancellation);
    onState?.('Preparing trimmed video…');
    const asset = await executeAppwriteFunction<MuxClip>(MESSAGE_FUNCTION_ID, {
      action: 'get_mux_clip_status',
      assetId: created.assetId,
      clipId: created.clipId,
      sourcePlaybackUrl,
    });
    if (asset.fingerprint) await onTracker?.(asset.fingerprint);
    if (cancellation?.isCancelled()) {
      await discardUnusedMuxUpload({ fingerprint: asset.fingerprint, playbackUrl: asset.playbackUrl }).catch(() => false);
      throwIfCancelled(cancellation);
    }
    if (asset.status === 'ready' && asset.playbackUrl) {
      return { fingerprint: asset.fingerprint || created.fingerprint, playbackUrl: asset.playbackUrl, thumbnailUrl: asset.thumbnailUrl || '' };
    }
    if (asset.status === 'errored') throw new Error('Mux could not trim this video.');
    await sleep(3000);
  }
  throw new Error('Video trim is still processing. Please retry shortly.');
}
