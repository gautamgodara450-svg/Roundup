jest.mock('react-native-create-thumbnail', () => ({ createThumbnail: jest.fn() }));

import { createThumbnail } from 'react-native-create-thumbnail';
import { loadVideoTimelineFrames, VIDEO_TIMELINE_FRAME_COUNT } from '../src/services/videoTimelineFrames';

test('creates a small sequence of distinct video frames for the trim bar', async () => {
  (createThumbnail as jest.Mock).mockImplementation(async ({ timeStamp }) => ({
    path: `/cache/frame-${timeStamp}.jpg`,
    width: 120,
    height: 80,
  }));
  const frames: string[] = [];
  await loadVideoTimelineFrames('file:///timeline-test.mp4', 7, (index, uri) => { frames[index] = uri; });

  expect(frames).toHaveLength(VIDEO_TIMELINE_FRAME_COUNT);
  expect(new Set(frames).size).toBe(VIDEO_TIMELINE_FRAME_COUNT);
  expect(createThumbnail).toHaveBeenCalledTimes(VIDEO_TIMELINE_FRAME_COUNT);
  expect(createThumbnail).toHaveBeenCalledWith(expect.objectContaining({ maxWidth: 120, maxHeight: 80 }));
});
