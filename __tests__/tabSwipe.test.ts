import { isTabSwipeEnabled } from '../src/navigation/tabSwipe';

test('every main tab supports paging at its root, including Vids', () => {
  expect(isTabSwipeEnabled('Home', 'HomeFeed')).toBe(true);
  expect(isTabSwipeEnabled('Nearby', 'NearbyFeed')).toBe(true);
  expect(isTabSwipeEnabled('Nearby', 'Search')).toBe(false);
  expect(isTabSwipeEnabled('Home', 'NearbyFeed')).toBe(false);
  expect(isTabSwipeEnabled('Chats', 'ChatsInbox')).toBe(true);
  expect(isTabSwipeEnabled('Vids', 'VidsFeed')).toBe(true);
  expect(isTabSwipeEnabled('Profile', 'ProfileMain')).toBe(true);
});

test('nested screens disable tab paging so their back and sheet gestures work', () => {
  expect(isTabSwipeEnabled('Vids', 'CommentScreen')).toBe(false);
  expect(isTabSwipeEnabled('Chats', 'Conversation')).toBe(false);
  expect(isTabSwipeEnabled('Profile', 'ProfilePosts')).toBe(false);
});
