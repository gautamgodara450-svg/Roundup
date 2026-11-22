import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, DeviceEventEmitter } from 'react-native';
const mockSettings = jest.fn();
const mockSave = jest.fn();
const mockSync = jest.fn();
const mockUpdateProfile = jest.fn();
let mockGeneration = 0;
jest.mock('../src/services/appwriteUserSettings', () => ({ getUserSettings: () => mockSettings(), saveUserSettings: (...args: unknown[]) => mockSave(...args) }));
jest.mock('../src/services/appwriteContent', () => ({ syncOwnedPostPrivacy: (...args: unknown[]) => mockSync(...args) }));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: async () => ({ $id: 'owner' }), getAuthGeneration: () => mockGeneration }));
jest.mock('../src/services/appwriteSocial', () => ({ updateAppwriteProfile: (...args: unknown[]) => mockUpdateProfile(...args) }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
import PrivacyScreen from '../src/screens/settings/PrivacyScreen';

beforeEach(() => {
  mockGeneration = 0;
  mockSettings.mockReset().mockResolvedValue({ privateAccount: false, allowMessages: true, showLocation: false });
  mockSave.mockReset().mockResolvedValue({});
  mockSync.mockReset();
  mockUpdateProfile.mockReset().mockResolvedValue({});
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

test('an old account privacy failure cannot change the new account screen', async () => {
  let rejectSave!: (error: Error) => void;
  mockSave.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectSave = reject; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  let save!: Promise<void>;
  await act(async () => { save = renderer.root.findByProps({ accessibilityLabel: 'Allow Direct Messages' }).props.onValueChange(false); });
  mockSettings.mockResolvedValue({ privateAccount: false, allowMessages: false, showLocation: false });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true }); });
  await act(async () => { rejectSave(new Error('offline')); await save; });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Allow Direct Messages' }).props.value).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});
afterEach(() => jest.restoreAllMocks());

test('a failed media privacy update restores the previous account and post state', async () => {
  mockSync.mockRejectedValueOnce(new Error('media unavailable')).mockResolvedValueOnce(undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  const toggle = () => renderer.root.findByProps({ accessibilityLabel: 'Private Account' });
  await act(async () => { await toggle().props.onValueChange(true); });
  expect(mockSave).toHaveBeenNthCalledWith(1, { privateAccount: true });
  expect(mockSave).toHaveBeenNthCalledWith(2, { privateAccount: false });
  expect(mockUpdateProfile).toHaveBeenLastCalledWith('owner', { isPrivate: false });
  expect(mockSync).toHaveBeenNthCalledWith(1, true);
  expect(mockSync).toHaveBeenNthCalledWith(2, false);
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Private Account' })).toHaveLength(0);
  expect(Alert.alert).toHaveBeenCalledWith('Privacy update unverified', expect.any(String));
  await act(async () => { renderer.unmount(); });
});

test('private account is not shown as enabled until media privacy finishes', async () => {
  let finishSync!: () => void;
  mockSync.mockImplementation(() => new Promise<void>(resolve => { finishSync = resolve; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  const toggle = () => renderer.root.findByProps({ accessibilityLabel: 'Private Account' });
  let save!: Promise<void>;
  await act(async () => { save = toggle().props.onValueChange(true); });
  expect(toggle().props.value).toBe(false);
  expect(toggle().props.disabled).toBe(true);
  await act(async () => { finishSync(); await save; });
  expect(toggle().props.value).toBe(true);
  await act(async () => { renderer.unmount(); });
});

test('private account setting discloses the existing video link expiry window', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Private Account' }).props.accessibilityHint).toContain('up to an hour');
  await act(async () => { renderer.unmount(); });
});

test('an ambiguous settings write attempts recovery and does not claim the result is verified', async () => {
  mockSave.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce({});
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Private Account' }).props.onValueChange(true); });
  expect(mockSave).toHaveBeenNthCalledWith(2, { privateAccount: false });
  expect(Alert.alert).toHaveBeenCalledWith('Privacy update unverified', expect.any(String));
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Private Account' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('post and media rollback waits for profile rollback to settle', async () => {
  let finishProfile!: () => void;
  mockSync.mockRejectedValueOnce(new Error('media unavailable')).mockResolvedValueOnce(undefined);
  mockUpdateProfile.mockResolvedValueOnce({}).mockImplementationOnce(() => new Promise<void>(resolve => { finishProfile = resolve; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<PrivacyScreen navigation={{ goBack: jest.fn() }} />); });
  let save!: Promise<void>;
  await act(async () => { save = renderer.root.findByProps({ accessibilityLabel: 'Private Account' }).props.onValueChange(true); });
  expect(mockUpdateProfile).toHaveBeenCalledTimes(2);
  expect(mockSync).toHaveBeenCalledTimes(1);
  await act(async () => { finishProfile(); await save; });
  expect(mockSync).toHaveBeenNthCalledWith(2, false);
  await act(async () => { renderer.unmount(); });
});
