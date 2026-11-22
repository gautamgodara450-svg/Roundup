export type MainTabName = 'Home' | 'Nearby' | 'Chats' | 'Vids' | 'Profile';

const rootScreens: Record<MainTabName, string> = {
  Home: 'HomeFeed',
  Nearby: 'NearbyFeed',
  Chats: 'ChatsInbox',
  Vids: 'VidsFeed',
  Profile: 'ProfileMain',
};

/** Main tabs swipe only at their root; nested screens keep back gestures. */
export function isTabSwipeEnabled(tab: MainTabName, focusedScreen?: string) {
  return !focusedScreen || focusedScreen === rootScreens[tab];
}
