import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockCreateProfile = jest.fn();
const mockReloadSocialData = jest.fn();

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return { SafeAreaView: ({ children, ...props }: any) => ReactModule.createElement(Native.View, props, children) };
});
jest.mock('react-native-paper', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  const MockInput = ({ left, ...props }: any) => ReactModule.createElement(Native.View, null,
    ReactModule.createElement(Native.TextInput, props), left);
  MockInput.Affix = ({ text }: any) => ReactModule.createElement(Native.Text, null, text);
  return { TextInput: MockInput };
});
jest.mock('../src/components/MotionPressable', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ children, ...props }: any) => ReactModule.createElement(Native.Pressable, props, children);
});
jest.mock('../src/components/CatAvatar', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return () => ReactModule.createElement(Native.View);
});
jest.mock('../src/components/RoundupLoader', () => () => null);
jest.mock('../src/context/AppDataContext', () => ({
  useAppActions: () => ({ reloadSocialData: mockReloadSocialData, resetAppData: jest.fn() }),
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(() => Promise.resolve({ $id: 'alice-id' })),
  signOut: jest.fn(),
}));
jest.mock('../src/services/appwriteProfile', () => ({
  createAppwriteProfile: (...args: unknown[]) => mockCreateProfile(...args),
  isUsernameAvailable: jest.fn(() => Promise.resolve(true)),
}));
jest.mock('../src/navigation/navigationRef', () => ({ setPushNavigationEnabled: jest.fn() }));

import CompleteProfileScreen from '../src/screens/CompleteProfileScreen';

test('completion form keeps the @ prefix and creates the chosen profile', async () => {
  mockCreateProfile.mockResolvedValue(undefined);
  mockReloadSocialData.mockResolvedValue(undefined);
  const navigation = { reset: jest.fn() };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<CompleteProfileScreen navigation={navigation} route={{ params: { name: 'Alice', email: 'alice@example.com' } }} />);
    });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Full name' }).props.mode).toBe('outlined');
    const username = renderer.root.findByProps({ accessibilityLabel: 'Username' });
    expect(username.props.mode).toBe('outlined');
    expect(username.props.left.props.text).toBe('@');

    await act(async () => username.props.onChangeText('Alice._!'));
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Finish profile' }).props.onPress());
    expect(mockCreateProfile).toHaveBeenCalledWith({ userId: 'alice-id', name: 'Alice', username: 'alice._' });
    // New profiles intentionally choose appearance once before using Home.
    expect(navigation.reset).toHaveBeenCalledWith({ index: 1, routes: [
      { name: 'MainTabs' }, { name: 'AppearanceSetup', params: { userId: 'alice-id' } },
    ] });
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});
