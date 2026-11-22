import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, DeviceEventEmitter } from 'react-native';

const mockRequest = jest.fn();
let mockGeneration = 0;
jest.mock('../src/services/appwrite', () => ({ appwriteRequest: (...args: unknown[]) => mockRequest(...args) }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));
jest.mock('../src/components/PasswordField', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return (props: any) => ReactModule.createElement(View, props);
});
jest.mock('../src/components/MotionPressable', () => {
  const ReactModule = require('react');
  const { View } = require('react-native');
  return (props: any) => ReactModule.createElement(View, props);
});
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
import ChangePasswordScreen from '../src/screens/settings/ChangePasswordScreen';

beforeEach(() => { mockGeneration = 0; mockRequest.mockReset(); jest.spyOn(Alert, 'alert').mockImplementation(() => undefined); });
afterEach(() => jest.restoreAllMocks());

test('validates and updates password only with matching new passwords', async () => {
  mockRequest.mockResolvedValueOnce({});
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<ChangePasswordScreen navigation={{ goBack: jest.fn() }} />); });
  const field = (label: string) => renderer.root.findByProps({ accessibilityLabel: label });
  await act(async () => { field('Update password').props.onPress(); });
  expect(mockRequest).not.toHaveBeenCalled();
  await act(async () => {
    field('Current password').props.onChangeText('old-password');
    field('New password').props.onChangeText('new-password');
    field('Confirm new password').props.onChangeText('new-password');
  });
  await act(async () => { await field('Update password').props.onPress(); });
  expect(mockRequest).toHaveBeenCalledWith('/account/password', { method: 'PUT', body: { password: 'new-password', oldPassword: 'old-password' } });
  await act(async () => { renderer.unmount(); });
});

test('account change clears entered passwords and suppresses an old response', async () => {
  let finish!: () => void;
  mockRequest.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<ChangePasswordScreen navigation={{ goBack: jest.fn() }} />); });
  const field = (label: string) => renderer.root.findByProps({ accessibilityLabel: label });
  await act(async () => { field('Current password').props.onChangeText('old-password'); field('New password').props.onChangeText('new-password'); field('Confirm new password').props.onChangeText('new-password'); });
  let save!: Promise<void>;
  await act(async () => { save = field('Update password').props.onPress(); });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false }); finish(); await save; });
  expect(field('Current password').props.value).toBe('');
  expect(field('New password').props.value).toBe('');
  expect(Alert.alert).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});
