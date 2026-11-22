import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCachedFeedPhotoDimensions, rememberFeedPhotoDimensions, restoreFeedPhotoDimensionsCache } from '../src/utils/feedPhotoDimensionsCache';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
  },
}));

beforeEach(() => jest.useFakeTimers());
afterEach(async () => {
  await restoreFeedPhotoDimensionsCache();
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

test('reuses measured photo dimensions when a feed card remounts', () => {
  const photoUrl = 'https://example.com/measured-photo.jpg';
  rememberFeedPhotoDimensions(photoUrl, 1200, 900);
  expect(getCachedFeedPhotoDimensions([photoUrl])).toEqual({
    [photoUrl]: { width: 1200, height: 900 },
  });
});

test('rejects invalid dimensions and bounds cached photo count', () => {
  const invalidUrl = 'https://example.com/invalid-photo.jpg';
  rememberFeedPhotoDimensions(invalidUrl, 0, 900);
  expect(getCachedFeedPhotoDimensions([invalidUrl])).toEqual({});

  for (let index = 0; index < 301; index += 1) {
    rememberFeedPhotoDimensions(`https://example.com/photo-${index}.jpg`, 800, 600);
  }
  expect(getCachedFeedPhotoDimensions(['https://example.com/photo-0.jpg'])).toEqual({});
  expect(getCachedFeedPhotoDimensions(['https://example.com/photo-300.jpg'])).toEqual({
    'https://example.com/photo-300.jpg': { width: 800, height: 600 },
  });
});

test('saves measured dimensions for the next app launch after scrolling settles', async () => {
  await restoreFeedPhotoDimensionsCache();
  const photoUrl = 'https://example.com/persisted-photo.jpg';
  rememberFeedPhotoDimensions(photoUrl, 1200, 800);
  jest.advanceTimersByTime(1500);
  expect(AsyncStorage.setItem).toHaveBeenCalledWith(
    '@roundup/feed-photo-dimensions/v1',
    expect.stringContaining(photoUrl),
  );
});
