import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert } from 'react-native';

const mockGetRequest = jest.fn();
const mockRequest = jest.fn();
jest.mock('../src/services/appwriteAccountDeletion', () => ({ getAccountDeletionRequest: () => mockGetRequest(), deleteCurrentAccount: () => mockRequest() }));
jest.mock('../src/services/appwriteAuth', () => ({ deactivateCurrentAppwriteAccount: jest.fn(async () => undefined), signOut: jest.fn(async () => undefined) }));
jest.mock('../src/context/AppDataContext', () => ({ useAppActions: () => ({ resetAppData: jest.fn() }) }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { resetRoot: jest.fn() } }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/RoundupSwitch', () => 'RoundupSwitch');
import DeleteAccountScreen from '../src/screens/settings/DeleteAccountScreen';
import { navigationRef } from '../src/navigation/navigationRef';
import { signOut } from '../src/services/appwriteAuth';

beforeEach(() => { jest.clearAllMocks(); mockGetRequest.mockReset(); mockRequest.mockReset(); });

test('disables deletion request when its status cannot be checked and allows retry', async () => {
  mockGetRequest.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ requested: false });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<DeleteAccountScreen navigation={{ goBack: jest.fn() }} />); });
  const button = () => renderer.root.findByProps({ accessibilityLabel: 'Delete account permanently' });
  expect(button().props.disabled).toBe(true);
  const retry = renderer.root.findByProps({ accessibilityLabel: 'Retry deletion request status' });
  await act(async () => { retry.props.onPress(); });
  expect(button().props.disabled).toBe(false);
  expect(mockRequest).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});

test('an automatic deletion already in progress cannot be resubmitted', async () => {
  mockGetRequest.mockResolvedValue({ requested: true, requestId: 'request-1', status: 'processing' });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<DeleteAccountScreen navigation={{ goBack: jest.fn() }} />); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Account deletion in progress' }).props.disabled).toBe(true);
  expect(mockRequest).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
});

test('legacy pending review needs a fresh confirmation, then starts cleanup and signs out', async () => {
  mockGetRequest.mockResolvedValue({ requested: true, requestId: 'request-1', status: 'open' });
  mockRequest.mockResolvedValue({ deleting: true });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<DeleteAccountScreen navigation={{ goBack: jest.fn() }} />); });
  const button = renderer.root.findByProps({ accessibilityLabel: 'Delete account permanently' });
  expect(button.props.disabled).toBe(false);
  await act(async () => { button.props.onPress(); });
  expect(mockRequest).not.toHaveBeenCalled();
  const confirm = alert.mock.calls[0][2]?.find(item => item.text === 'Delete account');
  await act(async () => { confirm?.onPress?.(); });
  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(signOut).toHaveBeenCalled();
  expect(navigationRef.resetRoot).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Login' }] });
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});
