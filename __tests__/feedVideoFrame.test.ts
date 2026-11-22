import { feedVideoFrameHeight, profileVideoFrameHeight } from '../src/utils/feedVideoFrame';

test('a landscape video uses its full uncropped ratio inside the feed limit', () => {
  expect(feedVideoFrameHeight(360, 680, 188, false, 16 / 9)).toBe(203);
});

test('saved video dimensions keep the frame stable when a different poster or player measurement arrives', () => {
  expect(feedVideoFrameHeight(360, 680, 188, true, 16 / 9, 205)).toBe(203);
  expect(feedVideoFrameHeight(360, 680, 188, true, 16 / 9, 450)).toBe(203);
  expect(feedVideoFrameHeight(360, 680, 188, true, undefined, 205)).toBe(205);
});

test('unknown and invalid ratios keep a stable fallback', () => {
  expect(feedVideoFrameHeight(360, 680, 188, false)).toBe(680);
  expect(feedVideoFrameHeight(360, 680, 188, true, Number.NaN)).toBe(188);
});

test('profile vids keep portrait size but use a Home-like wide frame for horizontal video', () => {
  expect(profileVideoFrameHeight(332, 415, 9 / 16)).toBe(415);
  expect(profileVideoFrameHeight(332, 415, 16 / 9)).toBe(187);
  expect(profileVideoFrameHeight(332, 415, undefined)).toBe(415);
  expect(profileVideoFrameHeight(332, 415, Number.NaN)).toBe(415);
});
