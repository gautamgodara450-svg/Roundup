import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Modal, TouchableOpacity } from 'react-native';
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureHandlerRootView' }));
jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule = require('react');
  return { __esModule: true, default: ReactModule.forwardRef((props: any, ref: any) => {
    ReactModule.useImperativeHandle(ref, () => ({ close: () => props.onClose() }));
    return ReactModule.createElement('BottomSheet', props, props.children);
  }), BottomSheetScrollView: 'BottomSheetScrollView' };
});
jest.mock('../src/context/AppDataContext', () => ({ useAppActions: () => ({ resetAppData: jest.fn() }) }));
jest.mock('../src/services/appwriteAuth', () => ({ signOut: jest.fn() }));
import SettingsDrawer from '../src/components/SettingsDrawer';

test('settings follows requested order and appearance back returns to menu', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SettingsDrawer visible onClose={jest.fn()} navigation={{ navigate: jest.fn() }} />); });
  const rows = () => renderer.root.findAllByType(TouchableOpacity).map(node => node.props.accessibilityLabel?.split('. ')[0]).filter(Boolean);
  expect(rows()).toEqual(['Account', 'Saved posts', 'Privacy', 'Blocked accounts', 'Appearance', 'Notifications', 'Hidden posts', 'Help & support', 'About', 'Log out']);
  await act(async () => { renderer.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel?.startsWith('Appearance.'))?.props.onPress(); });
  expect(rows()).toContain('Back to settings');
  await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
  expect(rows()).toContain('Account');
  await act(async () => { renderer.unmount(); });
});

test('returning from an account page restores the account menu', async () => {
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const props = { onClose: jest.fn(), onNavigateToScreen: jest.fn(), navigation: { navigate } };
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<SettingsDrawer {...props} visible />); });
    await act(async () => { renderer.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel?.startsWith('Account.'))?.props.onPress(); });
    await act(async () => { renderer.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel?.startsWith('Personal information.'))?.props.onPress(); });
    expect(navigate).toHaveBeenCalledWith('PersonalInformation');
    await act(async () => { renderer.update(<SettingsDrawer {...props} visible={false} />); });
    await act(async () => { renderer.update(<SettingsDrawer {...props} visible />); });
    expect(renderer.root.findAllByType(TouchableOpacity).some(node => node.props.accessibilityLabel?.startsWith('Change password.'))).toBe(true);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('settings opens half height and supports expansion and swipe dismissal', async () => {
  const onClose = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SettingsDrawer visible onClose={onClose} navigation={{ navigate: jest.fn() }} />); });
  const sheet = renderer.root.findByType('BottomSheet' as any);
  expect(sheet.props.snapPoints).toEqual(['58%', '92%']);
  expect(sheet.props.enablePanDownToClose).toBe(true);
  await act(async () => { sheet.props.onClose(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
});
