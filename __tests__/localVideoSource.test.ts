jest.mock('@react-native-camera-roll/camera-roll', () => ({
  CameraRoll: { iosGetImageDataById: jest.fn() },
}));

import { Platform } from 'react-native';
import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import { resolveLocalVideoUri } from '../src/services/localVideoSource';
import { localFilePath, localFileUri, thumbnailInputUri } from '../src/utils/mediaFileUri';

const originalPlatform = Platform.OS;
afterEach(() => { Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform }); jest.clearAllMocks(); });

test('Photos videos resolve to a real local URL before compression', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  (CameraRoll.iosGetImageDataById as jest.Mock).mockResolvedValue({ node: { image: { filepath: 'file:///var/mobile/My%20Clip.MOV' } } });
  expect(await resolveLocalVideoUri('ph://asset/L0/001')).toBe('file:///var/mobile/My%20Clip.MOV');
  expect(CameraRoll.iosGetImageDataById).toHaveBeenCalledWith('ph://asset/L0/001');
});

test('an inaccessible Photos video fails instead of producing file://ph://', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
  (CameraRoll.iosGetImageDataById as jest.Mock).mockResolvedValue({ node: { image: { filepath: null } } });
  await expect(resolveLocalVideoUri('ph://missing')).rejects.toThrow('not available locally');
});

test('Android content URIs remain available to the ContentResolver', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  expect(await resolveLocalVideoUri('content://media/video/123')).toBe('content://media/video/123');
  expect(CameraRoll.iosGetImageDataById).not.toHaveBeenCalled();
});

test('local files with spaces, percent signs and hashes retain their filename', () => {
  const path = '/var/mobile/100% holiday #1.mov';
  const uri = localFileUri(path);
  expect(uri).toBe('file:///var/mobile/100%25%20holiday%20%231.mov');
  expect(localFilePath(uri)).toBe(path);
  expect(localFilePath(path)).toBe(path);
  expect(thumbnailInputUri(uri, 'ios')).toBe(path);
  expect(thumbnailInputUri(uri, 'android')).toBe(uri);
  expect(thumbnailInputUri('https://stream.mux.com/id.m3u8', 'ios')).toBe('https://stream.mux.com/id.m3u8');
});

test('unknown schemes are not silently turned into invalid local files', async () => {
  await expect(resolveLocalVideoUri('assets-library://asset/123')).rejects.toThrow('local media file');
});
