import { createSharedProfileMessage, getSharedProfileId, sharedProfileDeepLink } from '../src/utils/profileSharing';
import { chatInboxMessagePreview } from '../src/utils/chatInboxMessagePreview';

test('profile shares retain the stable account ID rather than a changeable username', () => {
  const message = createSharedProfileMessage('user_123');
  expect(message).toBe('Shared a profile\nroundup://profile/user_123');
  expect(getSharedProfileId(message)).toBe('user_123');
  expect(sharedProfileDeepLink('user_123')).toBe('roundup://profile/user_123');
  expect(chatInboxMessagePreview(message)).toBe('Shared a profile');
});

test('profile parsing does not mistake posts, unsafe IDs or unrelated URLs for profiles', () => {
  for (const text of ['roundup://post/post_123', 'https://example.com/profile/user_123', 'roundup://profile/user/extra', 'roundup://profile/user?token=x']) {
    expect(getSharedProfileId(text)).toBeUndefined();
  }
  expect(sharedProfileDeepLink('../other')).toBe('');
  expect(() => createSharedProfileMessage('')).toThrow('unavailable');
});
