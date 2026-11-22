jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => values.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
      removeItem: jest.fn(async (key: string) => { values.delete(key); }),
    },
  };
});
jest.mock('../src/services/appwrite', () => ({
  createAppwriteId: jest.fn(() => 'postreq_test'),
  deleteAppwriteFile: jest.fn(async () => undefined),
  getAppwriteFileViewUrl: jest.fn(),
  uploadAppwriteFile: jest.fn(),
}));
jest.mock('../src/services/appwriteContent', () => ({
  createPost: jest.fn(),
  discardUnusedStorageUpload: jest.fn(),
  IMAGE_FIT_COVER_MARKER: '__roundup_fit_cover__',
}));
jest.mock('../src/services/muxMedia', () => ({
  discardUnusedMuxUpload: jest.fn(async () => false),
  uploadVideoToMux: jest.fn(),
}));
jest.mock('../src/services/mediaOptimization', () => ({
  optimizeImageForUpload: jest.fn(),
  releaseOptimizedImage: jest.fn(),
}));
jest.mock('../src/services/postImageCrop', () => ({ cropPostPhotoForUpload: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: jest.fn() }));
jest.mock('../src/services/nearby', () => ({ getPostingLocation: jest.fn() }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import { createPost, discardUnusedStorageUpload } from '../src/services/appwriteContent';
import { getCurrentAppwriteUser } from '../src/services/appwriteAuth';
import { getPostingLocation } from '../src/services/nearby';
import { getAppwriteFileViewUrl, uploadAppwriteFile } from '../src/services/appwrite';
import { optimizeImageForUpload } from '../src/services/mediaOptimization';
import { cropPostPhotoForUpload } from '../src/services/postImageCrop';
import { cleanupAbandonedPostUploadsForCurrentUser, queuePostUpload, rememberPendingStorageUpload } from '../src/services/postUploadQueue';

test('compressed photo upload progress reflects transfer fraction rather than original file size', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValue({ $id: 'progress_user', name: 'User', email: 'user@example.test' });
  jest.mocked(getPostingLocation).mockResolvedValue(undefined);
  jest.mocked(cropPostPhotoForUpload).mockResolvedValue({ uri: 'file:///photo.jpg' });
  jest.mocked(optimizeImageForUpload).mockResolvedValue({
    fileSize: 1_000_000, fileName: 'photo.jpg', type: 'image/jpeg', uri: 'file:///compressed.jpg',
  });
  jest.mocked(getAppwriteFileViewUrl).mockReturnValue('https://example.test/photo.jpg');
  jest.mocked(createPost).mockResolvedValue({ $id: 'progress_post' } as any);
  let finishUpload!: () => void;
  let signalProgress!: () => void;
  const progressSent = new Promise<void>(resolve => { signalProgress = resolve; });
  const uploadFinished = new Promise<void>(resolve => { finishUpload = resolve; });
  jest.mocked(uploadAppwriteFile).mockImplementationOnce(async file => {
    file.onProgress?.(500_000, 1_000_000);
    signalProgress();
    await uploadFinished;
    return { $id: 'photo_file' };
  });
  const progressValues: number[] = [];
  let finishPost!: () => void;
  const postFinished = new Promise<void>(resolve => { finishPost = resolve; });
  const subscription = DeviceEventEmitter.addListener('roundup:post-upload-progress', progress => {
    if (progress?.status === 'uploading' && typeof progress.percent === 'number') progressValues.push(progress.percent);
    if (progress?.status === 'complete') {
      expect(progress.post?.$id).toBe('progress_post');
      finishPost();
    }
  });
  try {
    expect(queuePostUpload([{ uri: 'file:///photo.jpg', type: 'image/jpeg', fileSize: 10_000_000 }], '', 'cover', undefined, undefined, 'progress_request')).toBe(true);
    await progressSent;
    expect(progressValues).toContain(48);
    finishUpload();
    await postFinished;
  } finally {
    subscription.remove();
  }
});

test('startup cleanup preserves a new upload journal entry added while old media is being removed', async () => {
  const ownerId = 'user_1';
  const oldUrl = 'https://example.test/old.jpg';
  const newUrl = 'https://example.test/new.jpg';
  await rememberPendingStorageUpload(ownerId, 'old_request', oldUrl);

  let finishOldCleanup!: (deleted: boolean) => void;
  let signalCleanupStarted!: () => void;
  const cleanupStarted = new Promise<void>(resolve => { signalCleanupStarted = resolve; });
  jest.mocked(discardUnusedStorageUpload).mockImplementationOnce(() => {
    signalCleanupStarted();
    return new Promise(resolve => { finishOldCleanup = resolve; });
  });

  const cleanup = cleanupAbandonedPostUploadsForCurrentUser(ownerId);
  await cleanupStarted;
  await rememberPendingStorageUpload(ownerId, 'new_request', newUrl);
  finishOldCleanup(true);
  await cleanup;

  const raw = await AsyncStorage.getItem(`roundup:pending-mux-uploads-v1:${ownerId}`);
  expect(JSON.parse(raw || '[]')).toEqual([{
    requestId: 'new_request', fingerprints: [], imageUrls: [newUrl],
  }]);
  expect(discardUnusedStorageUpload).toHaveBeenCalledTimes(1);
  expect(discardUnusedStorageUpload).toHaveBeenCalledWith(oldUrl);
});

test('startup cleanup does not discard media owned by an active post upload', async () => {
  const ownerId = 'user_2';
  const mediaUrl = 'https://example.test/active.jpg';
  const requestId = 'active_request';
  await rememberPendingStorageUpload(ownerId, requestId, mediaUrl);
  jest.mocked(getCurrentAppwriteUser).mockResolvedValue({ $id: ownerId, name: 'User', email: 'user@example.test' });
  jest.mocked(getPostingLocation).mockResolvedValue(undefined);
  let finishPublish!: (post: any) => void;
  let signalPublishStarted!: () => void;
  const publishStarted = new Promise<void>(resolve => { signalPublishStarted = resolve; });
  jest.mocked(createPost).mockImplementationOnce(() => {
    signalPublishStarted();
    return new Promise(resolve => { finishPublish = resolve; });
  });
  const completed = new Promise<void>(resolve => {
    const subscription = DeviceEventEmitter.addListener('roundup:post-upload-progress', progress => {
      if (progress?.status === 'complete') { subscription.remove(); resolve(); }
    });
  });
  const discardedBefore = jest.mocked(discardUnusedStorageUpload).mock.calls.length;

  expect(queuePostUpload(
    [{ uri: 'file:///active.jpg', type: 'image/jpeg' }],
    '', 'cover', undefined, undefined, requestId,
    [{ mediaType: 'image', mediaUrl }],
  )).toBe(true);
  await publishStarted;
  await cleanupAbandonedPostUploadsForCurrentUser(ownerId);
  expect(discardUnusedStorageUpload).toHaveBeenCalledTimes(discardedBefore);
  expect(await AsyncStorage.getItem(`roundup:pending-mux-uploads-v1:${ownerId}`)).toContain(requestId);

  finishPublish({ $id: 'post_1' });
  await completed;
});
