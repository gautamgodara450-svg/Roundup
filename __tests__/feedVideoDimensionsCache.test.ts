import { getFeedVideoAspectRatio, rememberFeedVideoAspectRatio, resolveFeedVideoAspectRatio } from '../src/utils/feedVideoDimensionsCache';
import { Image } from 'react-native';

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

test('retains real video dimensions across signed playback URL refreshes', () => {
  rememberFeedVideoAspectRatio('https://stream.mux.com/landscape.m3u8?token=old', 16 / 9);
  expect(getFeedVideoAspectRatio('https://stream.mux.com/landscape.m3u8?token=new')).toBe(16 / 9);
  expect(getFeedVideoAspectRatio('https://stream.mux.com/other.m3u8')).toBeUndefined();
});

test('invalid measurements do not replace known dimensions', () => {
  rememberFeedVideoAspectRatio('test-video', 4 / 3);
  rememberFeedVideoAspectRatio('test-video', Number.NaN);
  expect(getFeedVideoAspectRatio('test-video')).toBe(4 / 3);
});

test('resolves landscape layout from the HLS manifest before playback and deduplicates requests', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true,
    text: async () => '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\nwide.m3u8',
  } as Response);
  try {
    const uri = 'https://stream.mux.com/manifest-wide.m3u8?token=current';
    const results = await Promise.all([resolveFeedVideoAspectRatio(uri), resolveFeedVideoAspectRatio(uri)]);
    expect(results).toEqual([16 / 9, 16 / 9]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await resolveFeedVideoAspectRatio(uri.replace('current', 'refreshed'))).toBe(16 / 9);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally { fetchMock.mockRestore(); }
});

test('failed manifest lookup leaves the dimension cache unmodified', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  try {
    const uri = 'https://stream.mux.com/manifest-missing.m3u8';
    expect(await resolveFeedVideoAspectRatio(uri)).toBeUndefined();
    expect(getFeedVideoAspectRatio(uri)).toBeUndefined();
  } finally { fetchMock.mockRestore(); }
});

test('a missing HLS resolution uses poster dimensions before the row is shown', async () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, text: async () => '#EXTM3U\n#EXTINF:2\nsegment.ts' } as Response);
  const sizeMock = jest.spyOn(Image, 'getSize').mockImplementation((_uri, success) => {
    success?.(720, 405);
    return Promise.resolve({ width: 720, height: 405 });
  });
  try {
    expect(await resolveFeedVideoAspectRatio('https://stream.mux.com/poster-fallback.m3u8', 'https://image.mux.com/poster-fallback/thumbnail.jpg')).toBe(16 / 9);
    expect(sizeMock).toHaveBeenCalledTimes(1);
  } finally { sizeMock.mockRestore(); fetchMock.mockRestore(); }
});
