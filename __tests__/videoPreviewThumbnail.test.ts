jest.mock('react-native-create-thumbnail', () => ({ createThumbnail: jest.fn() }));

import { createThumbnail } from 'react-native-create-thumbnail';
import { Platform } from 'react-native';
import { getVideoPreviewThumbnail } from '../src/services/videoPreviewThumbnail';

test('generates one cached local thumbnail for a selected video', async () => {
  (createThumbnail as jest.Mock).mockResolvedValue({ path: '/cache/preview.jpg', width: 720, height: 400 });

  const [first, second] = await Promise.all([
    getVideoPreviewThumbnail('file:///selected-video.mp4'),
    getVideoPreviewThumbnail('file:///selected-video.mp4'),
  ]);

  expect(first).toBe('file:///cache/preview.jpg');
  expect(second).toBe(first);
  expect(await getVideoPreviewThumbnail('file:///selected-video.mp4')).toBe(first);
  expect(createThumbnail).toHaveBeenCalledTimes(1);
  expect(createThumbnail).toHaveBeenCalledWith(expect.objectContaining({
    url: Platform.OS === 'ios' ? '/selected-video.mp4' : 'file:///selected-video.mp4',
    timeStamp: 1000,
  }));
});
