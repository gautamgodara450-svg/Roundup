import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, DeviceEventEmitter } from 'react-native';

let mockGeneration = 0;
const mockGet = jest.fn();
const mockSave = jest.fn();
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));
jest.mock('../src/services/appwriteUserSettings', () => ({ getUserSettings: () => mockGet(), saveUserSettings: (...args: unknown[]) => mockSave(...args) }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
import NotificationSettingsScreen from '../src/screens/settings/NotificationSettingsScreen';

const settings = { pushNotifications: true, messageNotifications: true, likeNotifications: true, commentNotifications: true, mentionNotifications: true, nearbyNotifications: true, followNotifications: true, soundVibration: true };
beforeEach(() => { mockGeneration = 0; mockGet.mockReset().mockResolvedValue(settings); mockSave.mockReset(); });

test('old save failure cannot roll back notification settings of a newly signed-in account', async () => {
  let rejectSave!: (error: Error) => void;
  mockSave.mockReturnValue(new Promise((_resolve, reject) => { rejectSave = reject; }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationSettingsScreen navigation={{ goBack: jest.fn() }} />); });
  const toggle = () => renderer.root.findByProps({ accessibilityLabel: 'Push Notifications' });
  let save!: Promise<void>;
  await act(async () => { save = toggle().props.onValueChange(false); });
  mockGet.mockResolvedValue({ ...settings, pushNotifications: false });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true }); });
  await act(async () => { rejectSave(new Error('offline')); await save; });
  expect(toggle().props.value).toBe(false);
  expect(alert).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});

test('an uncertain save hides optimistic settings until a retry reloads them', async () => {
  mockSave.mockRejectedValue(new Error('timeout'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationSettingsScreen navigation={{ goBack: jest.fn() }} />); });
  mockGet.mockResolvedValueOnce({ ...settings, pushNotifications: false });
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Push Notifications' }).props.onValueChange(false); });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Push Notifications' })).toHaveLength(0);
  expect(alert).toHaveBeenCalledWith('Setting update unverified', expect.any(String));
  const retry = renderer.root.findAll(node => node.props.children === 'Try again')[0];
  let parent = retry.parent;
  while (parent && typeof parent.props.onPress !== 'function') parent = parent.parent;
  expect(parent).toBeTruthy();
  await act(async () => { parent!.props.onPress(); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Push Notifications' }).props.value).toBe(false);
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});
