import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockGetSettings = jest.fn();
jest.mock('../src/services/appwriteUserSettings', () => ({ getUserSettings: () => mockGetSettings(), saveUserSettings: jest.fn() }));
jest.mock('../src/services/appwriteContent', () => ({ syncOwnedPostPrivacy: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: jest.fn(), getAuthGeneration: () => 0 }));
jest.mock('../src/services/appwriteSocial', () => ({ updateAppwriteProfile: jest.fn() }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
import PrivacyScreen from '../src/screens/settings/PrivacyScreen';
import NotificationSettingsScreen from '../src/screens/settings/NotificationSettingsScreen';

test.each([['privacy', PrivacyScreen], ['notifications', NotificationSettingsScreen]])('%s settings do not show default toggles when loading fails', async (_name, Screen) => {
  mockGetSettings.mockRejectedValueOnce(new Error('network'));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<Screen navigation={{ goBack: jest.fn() }} />); });
  expect(renderer.root.findAllByType('RoundupSwitch' as any)).toHaveLength(0);
  expect(renderer.root.findAll(node => node.props.children === 'Try again').length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});
