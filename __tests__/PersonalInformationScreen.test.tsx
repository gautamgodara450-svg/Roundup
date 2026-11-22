import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';

let mockGeneration = 0;
const mockUser = jest.fn();
const mockProfiles = jest.fn();
jest.mock('@react-navigation/native', () => {
  const ReactModule = require('react');
  return { ...jest.requireActual('@react-navigation/native'), useFocusEffect: (callback: () => void) => ReactModule.useEffect(callback, [callback]) };
});
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration, getCurrentAppwriteUser: () => mockUser() }));
jest.mock('../src/services/appwriteSocial', () => ({ loadProfileIdentitiesForUsers: (...args: unknown[]) => mockProfiles(...args) }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
import PersonalInformationScreen from '../src/screens/settings/PersonalInformationScreen';

test('personal information does not expose an old account after a switch', async () => {
  mockGeneration = 0;
  let finish!: (value: unknown) => void;
  mockUser.mockReset().mockResolvedValueOnce({ $id: 'old', email: 'old@example.test', name: 'Old' }).mockResolvedValueOnce({ $id: 'new', email: 'new@example.test', name: 'New' });
  mockProfiles.mockReset().mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce({ profiles: [] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PersonalInformationScreen navigation={{ goBack: jest.fn() }} />); });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true }); });
  await act(async () => { finish({ profiles: [{ $id: 'old', name: 'Old' }] }); });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Email old@example.test' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Email new@example.test' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});
