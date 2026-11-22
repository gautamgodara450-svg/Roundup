import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../src/context/AppDataContext', () => ({
  useAppProfile: () => ({ profile: { username: 'roundup', avatar: '' } }),
}));
jest.mock('../src/hooks/useReducedMotion', () => () => true);
jest.mock('../src/hooks/useChatBadgeCounts', () => jest.fn(() => ({ total: 0, chats: 0, requests: 0 })));

import BottomNavigation from '../src/components/BottomNavigation';
import useChatBadgeCounts from '../src/hooks/useChatBadgeCounts';

test('re-tapping a tab preserves a pushed user profile without scrolling or popping', async () => {
  const navigation = {
    navigate: jest.fn(), dispatch: jest.fn(), emit: jest.fn(),
    getState: () => ({ type: 'tab', index: 0, routes: [{ name: 'Home', key: 'home', state: {
      key: 'home-stack', index: 1, routes: [{ name: 'HomeFeed' }, { name: 'OtherUserProfile' }],
    } }] }),
  };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<BottomNavigation activeTab="Home" navigation={navigation} />); });
    const home = renderer.root.findAllByProps({ accessibilityLabel: 'Home' }).find(node => typeof node.props.onPress === 'function');
    await act(async () => { home?.props.onPress(); });
    expect(navigation.emit).not.toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
    expect(navigation.navigate).not.toHaveBeenCalled();
  } finally { await act(async () => renderer?.unmount()); }
});

test('bottom navigation preserves five destinations and selected state', async () => {
  const navigation = { navigate: jest.fn(), getState: jest.fn(() => ({ routeNames: ['Home', 'Nearby', 'Chats', 'Vids', 'Profile'] })) };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<BottomNavigation activeTab="Home" navigation={navigation} />);
  });

  for (const label of ['Home', 'Chats', 'Vids', 'Nearby', 'Profile']) {
    expect(renderer.root.findAllByProps({ accessibilityLabel: label }).length).toBeGreaterThan(0);
  }
  const home = renderer.root.findAllByProps({ accessibilityLabel: 'Home' }).find(node => typeof node.props.onPress === 'function');
  expect(home?.props.accessibilityState.selected).toBe(true);

  const nearby = renderer.root.findAllByProps({ accessibilityLabel: 'Nearby' }).find(node => typeof node.props.onPress === 'function');
  expect(nearby?.props.accessibilityState.selected).toBe(false);
  await act(async () => { nearby?.props.onPress(); });
  expect(navigation.navigate).toHaveBeenCalledWith('Nearby');

  await act(async () => { renderer.unmount(); });
});

test('Chats icon displays only its unread count without changing other destinations', async () => {
  (useChatBadgeCounts as jest.Mock).mockReturnValue({ total: 4, chats: 3, requests: 1 });
  const navigation = { navigate: jest.fn(), getState: jest.fn(() => ({ routeNames: ['Home', 'Nearby', 'Chats', 'Vids', 'Profile'] })) };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<BottomNavigation activeTab="Home" navigation={navigation} />);
  });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Chats, 4 unread messages' }).length).toBeGreaterThan(0);
  expect(renderer.root.findAllByProps({ children: 4 }).length).toBeGreaterThan(0);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Home' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
  (useChatBadgeCounts as jest.Mock).mockReturnValue({ total: 0, chats: 0, requests: 0 });
});
