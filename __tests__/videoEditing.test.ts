jest.mock('react-native-video-trim', () => ({ trim: jest.fn() }));
jest.mock('../src/services/localVideoSource', () => ({ resolveLocalVideoUri: jest.fn(async (uri: string) => uri) }));

import { Platform } from 'react-native';
import { trim } from 'react-native-video-trim';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { getVideoMetaData } from 'react-native-compressor';
import { exportEditedVideo } from '../src/services/videoEditing';

const originalPlatform = Platform.OS;
afterEach(() => { Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform }); jest.clearAllMocks(); });

test.each(['ios', 'android'])('edited video uses the correct native input format on %s', async platform => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: platform });
  (trim as jest.Mock).mockResolvedValue({ success: true, outputPath: '/var/mobile/edited clip.mp4' });
  (getVideoMetaData as jest.Mock).mockResolvedValue({ duration: 4, width: 720, height: 1280 });
  (ReactNativeBlobUtil.fs.stat as jest.Mock).mockResolvedValue({ size: 1234 });
  const result = await exportEditedVideo({ uri: 'file:///var/mobile/My%20Clip.mov', type: 'video/quicktime', originalPath: '/old.mov' }, {
    duration: 10, trimStart: 1, trimEnd: 5, muted: true, rate: 1, overlayText: '',
  });
  expect(trim).toHaveBeenCalledWith(platform === 'ios' ? 'file:///var/mobile/My%20Clip.mov' : '/var/mobile/My Clip.mov', expect.objectContaining({
    startTime: 1000, endTime: 5000, removeAudio: true, outputExt: 'mp4',
  }));
  expect(result.media.uri).toBe('file:///var/mobile/edited%20clip.mp4');
  expect(result.media.originalPath).toBeUndefined();
  expect(result.media.temporaryPath).toBe('/var/mobile/edited clip.mp4');
  expect(result.settings.muted).toBe(false);
});
