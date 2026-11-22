import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert } from 'react-native';

const mockCreate = jest.fn();
let mockGeneration = 0;
jest.mock('../src/services/appwriteSupport', () => ({ createSupportRequest: (...args: unknown[]) => mockCreate(...args) }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
import SupportCenterScreen from '../src/screens/settings/SupportCenterScreen';

beforeEach(() => { mockGeneration = 0; mockCreate.mockReset(); });

test('duplicate taps submit once and an old account does not show success', async () => {
  let finish!: () => void;
  mockCreate.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SupportCenterScreen navigation={{ goBack: jest.fn() }} route={{ params: { mode: 'bug' } }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Support request details' }).props.onChangeText('A sufficiently detailed issue'); });
  const submit = renderer.root.findByProps({ accessibilityLabel: 'Send support request' }).props.onPress;
  let first!: Promise<void>;
  await act(async () => { first = submit(); submit(); });
  expect(mockCreate).toHaveBeenCalledTimes(1);
  mockGeneration += 1;
  await act(async () => { finish(); await first; });
  expect(alert).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});
