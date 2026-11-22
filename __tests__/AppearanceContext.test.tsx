import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Appearance } from 'react-native';

const mockGet = jest.fn();
const mockSet = jest.fn();
let mockSystemScheme: 'light' | 'dark' = 'light';
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, { get(target, property) {
    if (property === 'useColorScheme') return () => mockSystemScheme;
    return Reflect.get(target, property);
  } });
});
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: { getItem: (...args: unknown[]) => mockGet(...args), setItem: (...args: unknown[]) => mockSet(...args) } }));
import { AppearanceProvider, useAppearance } from '../src/context/AppearanceContext';
import { startupSnapshot } from '../src/services/startupSnapshot';

test('native appearance snapshot paints immediately without waiting for AsyncStorage', async () => {
  const previousPalette = startupSnapshot.paletteId;
  const previousMode = startupSnapshot.darkMode;
  startupSnapshot.paletteId = 'sage';
  startupSnapshot.darkMode = 'on';
  mockGet.mockImplementation(() => new Promise(() => undefined));
  let current!: ReturnType<typeof useAppearance>;
  function Consumer() { current = useAppearance(); return null; }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<AppearanceProvider><Consumer /></AppearanceProvider>); });
    expect(current.ready).toBe(true);
    expect(current.paletteId).toBe('sage');
    expect(current.theme.dark).toBe(true);
  } finally {
    await act(async () => renderer?.unmount());
    startupSnapshot.paletteId = previousPalette;
    startupSnapshot.darkMode = previousMode;
  }
});

test('rapid palette selections persist in the same order as user taps', async () => {
  mockGet.mockResolvedValue(null);
  let finish!: () => void;
  mockSet.mockReset().mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
  let choose!: ReturnType<typeof useAppearance>['setPaletteId'];
  function Consumer() { choose = useAppearance().setPaletteId; return null; }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<AppearanceProvider><Consumer /></AppearanceProvider>); });
  await act(async () => { choose('sage'); choose('rose'); });
  expect(mockSet).toHaveBeenCalledTimes(1);
  expect(mockSet).toHaveBeenNthCalledWith(1, expect.any(String), 'sage');
  await act(async () => { finish(); });
  expect(mockSet).toHaveBeenNthCalledWith(2, expect.any(String), 'rose');
  await act(async () => { renderer.unmount(); });
});

test('dark mode supports device auto, forced on and forced off and persists the choice', async () => {
  mockGet.mockReset().mockResolvedValue(null);
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSystemScheme = 'dark';
  const override = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => undefined);
  let current!: ReturnType<typeof useAppearance>;
  function Consumer() { current = useAppearance(); return null; }
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<AppearanceProvider><Consumer /></AppearanceProvider>); });
    expect(current.ready).toBe(true);
    expect(current.darkMode).toBe('auto');
    expect(current.theme.dark).toBe(true);
    await act(async () => { current.setDarkMode('off'); });
    expect(current.theme.dark).toBe(false);
    await act(async () => { current.setDarkMode('on'); });
    expect(current.theme.dark).toBe(true);
    await act(async () => { current.setDarkMode('auto'); });
    expect(override).toHaveBeenLastCalledWith('unspecified');
    expect(mockSet).toHaveBeenLastCalledWith('roundup:appearance:dark-mode', 'auto');
    mockSystemScheme = 'light';
    await act(async () => { renderer.update(<AppearanceProvider><Consumer /></AppearanceProvider>); });
    expect(current.theme.dark).toBe(false);
  } finally {
    await act(async () => renderer?.unmount());
    mockSystemScheme = 'light'; override.mockRestore();
  }
});
