import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AppearanceSetupScreen from '../src/screens/AppearanceSetupScreen';
import SettingsDrawer from '../src/components/SettingsDrawer';

jest.mock('../src/components/SettingsDrawer', () => 'SettingsDrawer');
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null), setItem: jest.fn(async () => undefined),
}));

beforeEach(() => { jest.clearAllMocks(); });

test('a new account sees appearance and selecting saves an account-specific completion marker', async () => {
  const navigation = { goBack: jest.fn() };
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => { renderer = TestRenderer.create(<AppearanceSetupScreen navigation={navigation as any} route={{ params: { userId: 'new-user' } } as any} />); });
  const drawer = renderer.root.findByType(SettingsDrawer);
  expect(drawer.props.visible).toBe(true);
  expect(drawer.props.appearanceOnly).toBe(true);
  await act(async () => { drawer.props.onPaletteSelected(); });
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('roundup:appearance:chosen:new-user', '1');
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
});

test('an account which already chose appearance is not prompted again', async () => {
  jest.mocked(AsyncStorage.getItem).mockResolvedValueOnce('1');
  const navigation = { goBack: jest.fn() };
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => { renderer = TestRenderer.create(<AppearanceSetupScreen navigation={navigation as any} route={{ params: { userId: 'existing-user' } } as any} />); });
  expect(navigation.goBack).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(SettingsDrawer).props.visible).toBe(false);
  await act(async () => { renderer.unmount(); });
});
