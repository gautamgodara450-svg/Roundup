import { NativeModules } from 'react-native';
import { cropPostPhotoForUpload } from '../src/services/postImageCrop';

afterEach(() => { delete NativeModules.AvatarEditor; });

test('upload persists the selected zoom and both offsets, not just a vertical focus', async () => {
  const cropFramedPostImage = jest.fn(async () => 'file:///framed.jpg');
  NativeModules.AvatarEditor = { cropFramedPostImage };
  await expect(cropPostPhotoForUpload({
    uri: 'file:///photo.jpg', width: 1000, height: 1000, cropFrameAspect: 1,
    cropFraming: { zoom: 2, focusX: 1, focusY: 0 },
  })).resolves.toEqual({ uri: 'file:///framed.jpg', cleanupPath: '/framed.jpg' });
  expect(cropFramedPostImage).toHaveBeenCalledWith('file:///photo.jpg', {
    x: 500, y: 0, width: 500, height: 500, previewWidth: 1000, previewHeight: 1000,
  });
});

test('old builds cannot silently upload a different crop from the preview', async () => {
  NativeModules.AvatarEditor = {};
  await expect(cropPostPhotoForUpload({
    uri: 'file:///photo.jpg', width: 1000, height: 1000, cropFrameAspect: 1,
    cropFraming: { zoom: 2, focusX: 0.5, focusY: 0.5 },
  })).rejects.toThrow('next app build');
});

test('existing vertical-only crop remains compatible with the installed native method', async () => {
  const cropPostImage = jest.fn(async () => 'file:///vertical.jpg');
  NativeModules.AvatarEditor = { cropPostImage };
  await cropPostPhotoForUpload({ uri: 'file:///photo.jpg', width: 1000, height: 2000,
    cropFrameAspect: 0.8, cropFraming: { zoom: 1, focusX: 0.5, focusY: 1 } });
  expect(cropPostImage).toHaveBeenCalledWith('file:///photo.jpg', 1, 0.8, 1000, 2000);
});
