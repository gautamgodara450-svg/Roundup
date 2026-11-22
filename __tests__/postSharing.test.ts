import {
  createSharedPostMessage,
  getSharedPostId,
  sharedPostDeepLink,
  stripSharedPostMarker,
} from '../src/utils/postSharing';

describe('shared post transport contract', () => {
  test('round-trips a post marker without exposing it as chat text', () => {
    const message = createSharedPostMessage('post_123-safe');
    expect(getSharedPostId(message)).toBe('post_123-safe');
    expect(stripSharedPostMarker(message)).toBe('Shared a post');
  });

  test('rejects malformed post markers', () => {
    expect(getSharedPostId('[roundup-post:bad/id]')).toBeUndefined();
    expect(getSharedPostId('[roundup-post:]')).toBeUndefined();
  });

  test('routes regular posts and videos to their correct tabs', () => {
    expect(sharedPostDeepLink('post_1', false)).toBe('roundup://post/post_1');
    expect(sharedPostDeepLink('vid 1', true)).toBe('roundup://vid/vid%201');
  });
});
