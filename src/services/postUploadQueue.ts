import { DeviceEventEmitter } from 'react-native';
import { createAppwriteId, deleteAppwriteFile, getAppwriteFileViewUrl, uploadAppwriteFile } from './appwrite';
import { createPost, discardUnusedStorageUpload, IMAGE_FIT_COVER_MARKER, type PostInteractionSettings, type PostRow } from './appwriteContent';
import { discardUnusedMuxUpload, uploadVideoToMux } from './muxMedia';
import { optimizeImageForUpload, releaseOptimizedImage } from './mediaOptimization';
import { cropPostPhotoForUpload } from './postImageCrop';
import { getCurrentAppwriteUser } from './appwriteAuth';
import ReactNativeBlobUtil from 'react-native-blob-util';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPostingLocation } from './nearby';

export type VideoUploadEdits = {
  duration: number;
  muted: boolean;
  overlayText: string;
  rate: number;
  trimEnd: number;
  trimStart: number;
};

export type QueuedMedia = {
  cropFrameAspect?: number;
  cropFocusY?: number;
  cropFraming?: import('../utils/photoFraming').PhotoFraming;
  duration?: number;
  fileSize?: number;
  fileName?: string;
  height?: number;
  originalPath?: string;
  temporaryPath?: string;
  type?: string;
  uri: string;
  width?: number;
};

export type PostDetails = {
  interactionSettings?: PostInteractionSettings;
  latitude?: number;
  locationName?: string;
  longitude?: number;
  taggedUserIds?: string[];
};

type PreparedPostMedia = {
  fileId?: string;
  muxFingerprint?: string;
  mediaType: 'image' | 'video';
  mediaUrl: string;
  thumbnailUrl?: string;
};

const isQueuedVideo = (media: QueuedMedia) => {
  const source = `${media.fileName || ''} ${media.uri} ${media.originalPath || ''}`;
  return Boolean(
    media.type?.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm|3gp)(?:[?#]|$)/i.test(source) ||
    (typeof media.duration === 'number' && media.duration > 0),
  );
};

export type UploadProgress = {
  cancelable?: boolean;
  completed: number;
  error?: string;
  indeterminate?: boolean;
  percent?: number;
  message?: string;
  post?: PostRow;
  status: 'uploading' | 'complete' | 'failed';
  total: number;
};

let activeUploadProgress: UploadProgress | null = null;
let activeAppwriteUploadAbort: AbortController | undefined;
let activeNativeUploadCancel: (() => void) | undefined;
let activePreparedMedia: Array<PreparedPostMedia | undefined> | undefined;
let activePostSubmissionStarted = false;
let activeUploadTask: Promise<void> | undefined;
let activeUploadRequestId: string | undefined;
let pendingMediaPersistence = Promise.resolve();
let postUploadInFlight = false;
let uploadSessionGeneration = 0;
let retryableUpload: {
  caption: string;
  details?: PostDetails;
  imageFit: 'contain' | 'cover';
  mediaItems: QueuedMedia[];
  ownerId: string;
  postSubmissionStarted: boolean;
  preparedMedia: Array<PreparedPostMedia | undefined>;
  requestId: string;
  videoEdits?: VideoUploadEdits;
} | null = null;

const pendingMediaKey = (ownerId: string) => `roundup:pending-mux-uploads-v1:${ownerId}`;
type PendingMediaJob = { fingerprints: string[]; imageUrls: string[]; requestId: string };

const readPendingMediaJobs = async (ownerId: string): Promise<PendingMediaJob[]> => {
  const raw = await AsyncStorage.getItem(pendingMediaKey(ownerId)).catch(() => null);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(job =>
      typeof job?.requestId === 'string' &&
      Array.isArray(job?.fingerprints) &&
      job.fingerprints.every((value: unknown) => typeof value === 'string') &&
      (job.imageUrls === undefined || (
        Array.isArray(job.imageUrls) &&
        job.imageUrls.every((value: unknown) => typeof value === 'string')
      )),
    ).map(job => ({ ...job, imageUrls: job.imageUrls || [] })) : [];
  } catch {
    return [];
  }
};

const persistPendingMediaJob = (
  ownerId: string,
  requestId: string,
  preparedMedia: Array<PreparedPostMedia | undefined>,
) => {
  const fingerprints = [...new Set(preparedMedia
    .map(item => item?.muxFingerprint)
    .filter((value): value is string => Boolean(value)))];
  const imageUrls = [...new Set(preparedMedia
    .filter((item): item is PreparedPostMedia => item?.mediaType === 'image' && Boolean(item.mediaUrl))
    .map(item => item.mediaUrl))];
  if (!ownerId || (!fingerprints.length && !imageUrls.length)) return Promise.resolve();
  const persistenceOperation = pendingMediaPersistence.then(async () => {
    const current = await readPendingMediaJobs(ownerId);
    const next = [...current.filter(job => job.requestId !== requestId), { fingerprints, imageUrls, requestId }];
    await AsyncStorage.setItem(pendingMediaKey(ownerId), JSON.stringify(next));
  });
  // Keep the serialization chain usable after a storage failure, but return
  // the unswallowed operation so the upload task can stop and clean up rather
  // than continuing without crash-recovery state.
  pendingMediaPersistence = persistenceOperation.catch(() => undefined);
  return persistenceOperation;
};

const removePendingMediaJob = (ownerId: string, requestId: string) => {
  if (!ownerId) return Promise.resolve();
  pendingMediaPersistence = pendingMediaPersistence.then(async () => {
    const current = await readPendingMediaJobs(ownerId);
    const next = current.filter(job => job.requestId !== requestId);
    if (next.length) await AsyncStorage.setItem(pendingMediaKey(ownerId), JSON.stringify(next));
    else await AsyncStorage.removeItem(pendingMediaKey(ownerId));
  }).catch(() => undefined);
  return pendingMediaPersistence;
};

/**
 * Adds a completed Appwrite Storage upload to the same durable recovery
 * journal used by post uploads. Chat attachments call this before creating
 * their message so a process death cannot leave an unreferenced file behind.
 */
export function rememberPendingStorageUpload(
  ownerId: string,
  requestId: string,
  mediaUrl: string,
) {
  if (!mediaUrl) return Promise.resolve();
  return persistPendingMediaJob(ownerId, requestId, [{ mediaType: 'image', mediaUrl }]);
}

/** Removes a journal entry after its post/message has been committed. */
export function forgetPendingStorageUpload(ownerId: string, requestId: string) {
  return removePendingMediaJob(ownerId, requestId);
}

/** Removes unreferenced uploads left behind if the process died mid-post. */
export async function cleanupAbandonedPostUploadsForCurrentUser(ownerId: string) {
  if (!ownerId) return;
  await pendingMediaPersistence;
  const jobs = await readPendingMediaJobs(ownerId);
  await Promise.all(jobs.map(async job => {
    // Startup recovery can overlap a new upload or an on-screen Retry. Neither
    // owns abandoned media, and neither may lose its recovery journal entry.
    if (job.requestId === activeUploadRequestId || job.requestId === retryableUpload?.requestId) return;
    const cleanupResults = await Promise.all([
      ...job.fingerprints.map(fingerprint => discardUnusedMuxUpload({ fingerprint })),
      ...job.imageUrls.map(mediaUrl => discardUnusedStorageUpload(mediaUrl)),
    ].map(async request => {
      try { await request; return true; } catch { return false; }
    }));
    if (cleanupResults.some(completed => !completed)) {
      throw new Error('Abandoned media cleanup will retry later.');
    }
    await removePendingMediaJob(ownerId, job.requestId);
  }));
}

const cleanupPreparedFiles = async (
  preparedMedia: Array<PreparedPostMedia | undefined>,
  referenceSafe = false,
) => {
  const fileIds = [...new Set(preparedMedia.map(item => item?.fileId).filter((id): id is string => Boolean(id)))];
  const imageUrls = [...new Set(preparedMedia
    .filter((item): item is PreparedPostMedia => item?.mediaType === 'image' && Boolean(item.mediaUrl))
    .map(item => item.mediaUrl))];
  const muxUploads = [...new Map(preparedMedia
    .filter((item): item is PreparedPostMedia => Boolean(item?.muxFingerprint || (item?.mediaType === 'video' && item.mediaUrl)))
    .map(item => [item.muxFingerprint || item.mediaUrl, {
      fingerprint: item.muxFingerprint,
      playbackUrl: item.mediaUrl || undefined,
    }])).values()];
  await Promise.all([
    ...(referenceSafe
      ? imageUrls.map(mediaUrl => discardUnusedStorageUpload(mediaUrl).catch(() => false))
      : fileIds.map(fileId => deleteAppwriteFile(fileId).catch(() => undefined))),
    ...muxUploads.map(upload => discardUnusedMuxUpload(upload).catch(() => false)),
  ]);
};

export function releaseTemporaryMedia(mediaItems: QueuedMedia[]) {
  const paths = [...new Set(mediaItems.map(item => item.temporaryPath).filter((path): path is string => Boolean(path)))];
  paths.forEach(path => ReactNativeBlobUtil.fs.unlink(path.replace(/^file:\/\//, '')).catch(() => undefined));
}

export const getActivePostUploadProgress = () => activeUploadProgress;
export const clearActivePostUploadProgress = (expected?: UploadProgress) => {
  if (expected && activeUploadProgress !== expected) return false;
  activeUploadProgress = null;
  DeviceEventEmitter.emit('roundup:post-upload-progress', null);
  return true;
};

/**
 * Invalidates work owned by the previous authenticated account. Native Mux
 * transfers are cancelled and the server removes any unreferenced upload
 * before the Appwrite session is destroyed.
 */
export async function resetPostUploadQueueForSession() {
  uploadSessionGeneration += 1;
  activeUploadProgress = null;
  DeviceEventEmitter.emit('roundup:post-upload-progress', null);
  activeAppwriteUploadAbort?.abort();
  activeNativeUploadCancel?.();
  const retry = retryableUpload;
  retryableUpload = null;
  if (retry) {
    releaseTemporaryMedia(retry.mediaItems);
    await cleanupPreparedFiles(retry.preparedMedia, retry.postSubmissionStarted);
  }
  if (!activePostSubmissionStarted && activePreparedMedia) {
    await cleanupPreparedFiles(activePreparedMedia);
  }
  const runningTask = activeUploadTask;
  if (runningTask) {
    await Promise.race([
      runningTask,
      new Promise<void>(resolve => setTimeout(resolve, 7_000)),
    ]);
  }
  if (!activePostSubmissionStarted && activePreparedMedia) {
    await cleanupPreparedFiles(activePreparedMedia);
  }
}

export async function cancelActivePostUpload() {
  if (!postUploadInFlight && !retryableUpload) return false;
  await resetPostUploadQueueForSession();
  return true;
}

export function retryFailedPostUpload() {
  if (postUploadInFlight || !retryableUpload?.mediaItems.length) return false;
  const job = retryableUpload;
  retryableUpload = null;
  return queuePostUpload(
    job.mediaItems,
    job.caption,
    job.imageFit,
    job.videoEdits,
    job.details,
    job.requestId,
    job.preparedMedia,
  );
}

const emitProgress = (progress: UploadProgress) => {
  activeUploadProgress = progress;
  DeviceEventEmitter.emit('roundup:post-upload-progress', progress);
};

export function queuePostUpload(
  mediaItems: QueuedMedia[],
  caption: string,
  imageFit: 'contain' | 'cover' = 'cover',
  videoEdits?: VideoUploadEdits,
  details?: PostDetails,
  requestId = createAppwriteId('postreq'),
  preparedMedia: Array<PreparedPostMedia | undefined> = [],
) {
  // The Post button can receive two taps before navigation changes. Only one
  // upload job may run at a time, otherwise the same media is uploaded twice.
  if (postUploadInFlight || !mediaItems.length) return false;
  postUploadInFlight = true;
  activeUploadRequestId = requestId;
  const jobGeneration = uploadSessionGeneration;
  if (retryableUpload && retryableUpload.mediaItems !== mediaItems) {
    releaseTemporaryMedia(retryableUpload.mediaItems);
    if (!retryableUpload.postSubmissionStarted) {
      cleanupPreparedFiles(retryableUpload.preparedMedia).catch(() => undefined);
    }
  }
  retryableUpload = null;
  const total = mediaItems.length;
  const totalBytes = mediaItems.reduce((sum, item) => sum + Math.max(0, item.fileSize || 0), 0);
  const uploadedByIndex = new Map<number, number>();
  const emitByteProgress = (completed: number, message?: string) => {
    const uploadedBytes = [...uploadedByIndex.values()].reduce((sum, size) => sum + size, 0);
    emitProgress({
      completed,
      indeterminate: totalBytes <= 0 || (completed === 0 && uploadedBytes === 0),
      message,
      percent: totalBytes > 0 ? Math.min(95, Math.round((uploadedBytes / totalBytes) * 95)) : undefined,
      status: 'uploading',
      total,
    });
  };
  emitByteProgress(0);

  const uploadTask = (async () => {
    let completed = 0;
    let uploadSucceeded = false;
    let postSubmissionStarted = false;
    const preparedByIndex = [...preparedMedia];
    activePreparedMedia = preparedByIndex;
    activePostSubmissionStarted = false;
    const mediaUrls: string[] = [];
    const mediaTypes: Array<'image' | 'video'> = [];
    let firstVideoThumbnail = '';
    let uploadOwnerId = '';
    let resolvedDetails = details;
    const assertCurrentJob = () => {
      if (jobGeneration !== uploadSessionGeneration) {
        throw new Error('Upload cancelled because the signed-in account changed.');
      }
    };
    try {
      uploadOwnerId = (await getCurrentAppwriteUser()).$id;
      assertCurrentJob();
      // Capture the actual posting position while media uploads. A selected
      // place only supplies the visible label and never changes proximity.
      const postingLocationPromise = details?.latitude !== undefined && details?.longitude !== undefined
        ? Promise.resolve({ latitude: details.latitude, longitude: details.longitude })
        : getPostingLocation();
      for (const [index, media] of mediaItems.entries()) {
        assertCurrentJob();
        const prepared = preparedByIndex[index];
        if (prepared?.mediaUrl) {
          mediaUrls.push(prepared.mediaUrl);
          mediaTypes.push(prepared.mediaType);
          firstVideoThumbnail ||= prepared.thumbnailUrl || '';
          completed += 1;
          uploadedByIndex.set(index, Math.max(0, media.fileSize || 0));
          emitByteProgress(completed);
          continue;
        }
        const isVideo = isQueuedVideo(media);
        if (isVideo) {
          const muxVideo = await uploadVideoToMux(
            media,
            (message, transferProgress) => {
              if (jobGeneration !== uploadSessionGeneration) return;
              if (transferProgress !== undefined) {
                uploadedByIndex.set(index, Math.round(Math.max(0, media.fileSize || 0) * transferProgress));
                emitByteProgress(completed, message);
              } else {
                emitProgress({ completed, indeterminate: true, message, status: 'uploading', total });
              }
            },
            mediaItems.length === 1 ? videoEdits : undefined,
            fingerprint => {
              preparedByIndex[index] = {
                mediaType: 'video',
                mediaUrl: '',
                muxFingerprint: fingerprint,
              };
              return persistPendingMediaJob(uploadOwnerId, requestId, preparedByIndex);
            },
            {
              isCancelled: () => jobGeneration !== uploadSessionGeneration,
              registerNativeCancel: cancel => {
                activeNativeUploadCancel = cancel;
                if (cancel && jobGeneration !== uploadSessionGeneration) cancel();
              },
            },
          );
          assertCurrentJob();
          mediaUrls.push(muxVideo.playbackUrl);
          mediaTypes.push('video');
          firstVideoThumbnail ||= muxVideo.thumbnailUrl;
          preparedByIndex[index] = {
            mediaType: 'video',
            mediaUrl: muxVideo.playbackUrl,
            muxFingerprint: muxVideo.fingerprint,
            thumbnailUrl: muxVideo.thumbnailUrl,
          };
          await persistPendingMediaJob(uploadOwnerId, requestId, preparedByIndex);
        } else {
          const cropped = await cropPostPhotoForUpload(media);
          let optimizedMedia: Awaited<ReturnType<typeof optimizeImageForUpload<QueuedMedia>>> | undefined;
          let file: Awaited<ReturnType<typeof uploadAppwriteFile>>;
          const uploadAbortController = new AbortController();
          activeAppwriteUploadAbort = uploadAbortController;
          try {
            assertCurrentJob();
            optimizedMedia = await optimizeImageForUpload({
              ...media,
              uri: cropped.uri,
              fileName: cropped.cleanupPath
                ? (media.fileName || `roundup-${Date.now()}`).replace(/\.[^.]+$/, '') + '.jpg'
                : media.fileName,
              type: cropped.cleanupPath ? 'image/jpeg' : media.type,
            });
            file = await uploadAppwriteFile({
              ...optimizedMedia,
              name: optimizedMedia.fileName || `roundup-${Date.now()}-${completed}.jpg`,
              onProgress: (uploaded, uploadTotal) => {
                if (jobGeneration !== uploadSessionGeneration) return;
                // The image is compressed before transfer. Scale its actual
                // transfer fraction to the selected item's progress weight;
                // dividing compressed bytes by original gallery size makes
                // the bar appear stuck until the upload completes.
                const transferFraction = uploadTotal > 0
                  ? Math.max(0, Math.min(1, uploaded / uploadTotal))
                  : 0;
                uploadedByIndex.set(index, Math.max(0, media.fileSize || 0) * transferFraction);
                emitByteProgress(completed);
              },
              signal: uploadAbortController.signal,
              type: optimizedMedia.type || 'image/jpeg',
            });
          } finally {
            if (activeAppwriteUploadAbort === uploadAbortController) {
              activeAppwriteUploadAbort = undefined;
            }
            await releaseOptimizedImage(optimizedMedia);
            if (cropped.cleanupPath) {
              await ReactNativeBlobUtil.fs.unlink(cropped.cleanupPath).catch(() => undefined);
            }
          }
          const mediaUrl = getAppwriteFileViewUrl(file.$id);
          // Persist ownership of the completed upload before any cancellation
          // check can interrupt this task. If the process dies or the account
          // changes now, startup recovery can safely remove the unreferenced
          // file instead of leaking storage and bandwidth.
          preparedByIndex[index] = { fileId: file.$id, mediaType: 'image', mediaUrl };
          await persistPendingMediaJob(uploadOwnerId, requestId, preparedByIndex);
          assertCurrentJob();
          mediaUrls.push(mediaUrl);
          mediaTypes.push('image');
        }
        completed += 1;
        uploadedByIndex.set(index, Math.max(0, media.fileSize || 0));
        emitByteProgress(completed);
      }
      assertCurrentJob();
      const currentUser = await getCurrentAppwriteUser();
      assertCurrentJob();
      if (currentUser.$id !== uploadOwnerId) {
        throw new Error('Upload cancelled because the signed-in account changed.');
      }
      // Only a standalone video is a Vid. Mixed and multi-video carousels
      // remain posts; mediaTypes still identifies each slide for playback.
      const primaryType = mediaTypes.length === 1 && mediaTypes[0] === 'video' ? 'video' : 'image';
      const postingLocation = await postingLocationPromise;
      assertCurrentJob();
      resolvedDetails = { ...details, latitude: postingLocation?.latitude, longitude: postingLocation?.longitude };
      emitProgress({ cancelable: false, completed, indeterminate: true, message: 'Publishing post…', status: 'uploading', total });
      postSubmissionStarted = true;
      activePostSubmissionStarted = true;
      const post = await createPost({
        caption,
        interactionSettings: resolvedDetails.interactionSettings
          ? JSON.stringify(resolvedDetails.interactionSettings)
          : undefined,
        latitude: resolvedDetails.latitude,
        locationName: resolvedDetails.locationName,
        longitude: resolvedDetails.longitude,
        mediaUrl: mediaUrls[0] || '',
        mediaUrls,
        mediaType: primaryType,
        mediaTypes,
        playbackRate: primaryType === 'video' && mediaItems.length === 1
          ? videoEdits?.rate || 1
          : undefined,
        thumbnailUrl: imageFit === 'cover' && mediaTypes.includes('image')
          ? IMAGE_FIT_COVER_MARKER
          : primaryType === 'video' ? firstVideoThumbnail : undefined,
        videoMuted: primaryType === 'video' && mediaItems.length === 1
          ? Boolean(videoEdits?.muted)
          : undefined,
        videoOverlayText: primaryType === 'video' && mediaItems.length === 1
          ? videoEdits?.overlayText?.trim() || undefined
          : undefined,
        visibility: 'public',
      }, {
        mediaFingerprints: preparedByIndex.map(item => item?.muxFingerprint || ''),
        requestId,
        taggedUserIds: details?.taggedUserIds,
      });
      const completionMessage = post.tagWarning;
      DeviceEventEmitter.emit('roundup:post-created', { post });
      emitProgress({ completed, message: completionMessage, percent: 100, post, status: 'complete', total });
      uploadSucceeded = true;
      await removePendingMediaJob(uploadOwnerId, requestId);
    } catch (error) {
      if (jobGeneration !== uploadSessionGeneration) {
        releaseTemporaryMedia(mediaItems);
        await cleanupPreparedFiles(preparedByIndex, postSubmissionStarted);
      } else {
        retryableUpload = {
          caption,
          details: resolvedDetails,
          imageFit,
          mediaItems,
          ownerId: uploadOwnerId,
          postSubmissionStarted,
          preparedMedia: preparedByIndex,
          requestId,
          videoEdits,
        };
        emitProgress({
          completed,
          error: error instanceof Error ? error.message : 'Upload failed.',
          status: 'failed',
          total,
        });
      }
    } finally {
      if (uploadSucceeded) releaseTemporaryMedia(mediaItems);
      activeNativeUploadCancel = undefined;
      activeAppwriteUploadAbort = undefined;
      activePreparedMedia = undefined;
      activePostSubmissionStarted = false;
      activeUploadTask = undefined;
      if (activeUploadRequestId === requestId) activeUploadRequestId = undefined;
      postUploadInFlight = false;
    }
  })();
  activeUploadTask = uploadTask;
  uploadTask.catch(() => undefined);
  return true;
}
