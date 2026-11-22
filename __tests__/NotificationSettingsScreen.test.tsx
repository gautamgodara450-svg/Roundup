import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, Text, TouchableOpacity } from 'react-native';

const mockGet = jest.fn();
const mockSave = jest.fn();
jest.mock('../src/services/appwriteUserSettings', () => ({ getUserSettings: () => mockGet(), saveUserSettings: (...args: unknown[]) => mockSave(...args) }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
import NotificationSettingsScreen from '../src/screens/settings/NotificationSettingsScreen';

beforeEach(() => {
  mockGet.mockReset().mockResolvedValue({ pushNotifications: true, messageNotifications: true, likeNotifications: true,
    commentNotifications: true, mentionNotifications: true, nearbyNotifications: true, followNotifications: true, soundVibration: true });
  mockSave.mockReset();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

test('failed nearby setting save requires a fresh server read before showing a value', async () => {
  mockSave.mockRejectedValueOnce(new Error('offline'));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationSettingsScreen navigation={{ goBack: jest.fn() }} />); });
  const nearby = () => renderer.root.findAll(node => String(node.type) === 'RoundupSwitch' && node.props.accessibilityLabel === 'Nearby friends')[0];
  expect(nearby().props.value).toBe(true);
  await act(async () => { await nearby().props.onValueChange(false); });
  expect(mockSave).toHaveBeenCalledWith({ nearbyNotifications: false });
  expect(renderer.root.findAll(node => String(node.type) === 'RoundupSwitch')).toHaveLength(0);
  expect(Alert.alert).toHaveBeenCalledWith('Setting update unverified', expect.any(String));
  const retry = renderer.root.findAllByType(TouchableOpacity).find(button =>
    button.findAllByType(Text).some(label => label.props.children === 'Try again'));
  expect(retry).toBeDefined();
  await act(async () => { retry?.props.onPress(); });
  expect(nearby().props.value).toBe(true);
  await act(async () => { renderer.unmount(); });
});
