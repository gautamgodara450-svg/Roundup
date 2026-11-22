jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: { fs: { hash: jest.fn(async () => 'video_fingerprint') } },
}));
jest.mock('../src/services/appwrite', () => ({
  executeAppwriteFunction: jest.fn(),
}));
jest.mock('../src/config/environment', () => ({
  appConfig: { appwriteMessageFunctionId: 'message_function' },
}));

import { executeAppwriteFunction } from '../src/services/appwrite';
import { uploadVideoToMux } from '../src/services/muxMedia';

test('video upload waits for the recovery journal before creating a Mux upload', async () => {
  let releaseJournal!: () => void;
  const journalSaved = new Promise<void>(resolve => { releaseJournal = resolve; });
  const tracker = jest.fn(() => journalSaved);
  jest.mocked(executeAppwriteFunction).mockResolvedValueOnce({
    status: 'ready',
    playbackUrl: 'https://stream.example.test/video.m3u8',
    uploadId: 'upload_1',
  } as any);

  const upload = uploadVideoToMux({ uri: 'file:///video.mp4' }, undefined, undefined, tracker);
  await new Promise<void>(resolve => setImmediate(() => resolve()));
  expect(tracker).toHaveBeenCalledWith('video_fingerprint');
  expect(executeAppwriteFunction).not.toHaveBeenCalled();

  releaseJournal();
  await expect(upload).resolves.toMatchObject({ fingerprint: 'video_fingerprint' });
  expect(executeAppwriteFunction).toHaveBeenCalledWith('message_function', {
    action: 'create_mux_upload',
    fingerprint: 'video_fingerprint',
  });
});
