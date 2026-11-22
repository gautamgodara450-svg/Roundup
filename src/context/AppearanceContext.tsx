import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance, useColorScheme } from 'react-native';
import { roundupDarkTheme, roundupLightTheme } from '../theme/material3';
import { startupSnapshot } from '../services/startupSnapshot';

const STORAGE_KEY = 'roundup:appearance:palette';
const DARK_MODE_KEY = 'roundup:appearance:dark-mode';
export type DarkMode = 'auto' | 'on' | 'off';
export const DARK_MODE_OPTIONS: ReadonlyArray<{ id: DarkMode; label: string }> = [
  { id: 'auto', label: 'Auto' }, { id: 'on', label: 'On' }, { id: 'off', label: 'Off' },
];

const DARK_PALETTES = {
  white: { background: '#121212', surface: '#1C1C1C', soft: '#303030', raised: '#252525', outline: '#494949', chatOutgoing: '#254B70' },
  lilac: { background: '#19151D', surface: '#231D28', soft: '#3B3043', raised: '#2C2532', outline: '#514658', chatOutgoing: '#513B65' },
  sage: { background: '#131A15', surface: '#1D2720', soft: '#2D3E31', raised: '#253229', outline: '#44594A', chatOutgoing: '#34573D' },
  sky: { background: '#13191F', surface: '#1B2630', soft: '#2B3D4D', raised: '#24323F', outline: '#42596C', chatOutgoing: '#2C5070' },
  sand: { background: '#1B1712', surface: '#28221A', soft: '#403629', raised: '#332B21', outline: '#5A4E3D', chatOutgoing: '#604A30' },
  rose: { background: '#1E1418', surface: '#2D1E25', soft: '#472E39', raised: '#392630', outline: '#604451', chatOutgoing: '#653D51' },
} as const;

export const APPEARANCE_PALETTES = {
  white: { label: 'Default', background: '#FFFFFF', surface: '#FFFFFF', soft: '#F2F2F2', raised: '#F7F7F7', outline: '#E5E5E5', chatOutgoing: '#8FB3D3' },
  lilac: { label: 'Lilac', background: '#DDCEE4', surface: '#EDE4F1', soft: '#E4D4EA', raised: '#F3EDF5', outline: '#C7BBCD', chatOutgoing: '#C8A9D7' },
  sage: { label: 'Sage', background: '#D2DFD2', surface: '#E4EEE2', soft: '#C8DDC7', raised: '#F0F5EE', outline: '#A5BCA6', chatOutgoing: '#B4D0B3' },
  sky: { label: 'Sky', background: '#D2DFEA', surface: '#E5EFF6', soft: '#CBDFF0', raised: '#F0F6FA', outline: '#A9BDCE', chatOutgoing: '#B4D2E8' },
  sand: { label: 'Sand', background: '#E5DACB', surface: '#F2EADF', soft: '#E9D9C3', raised: '#F8F2E9', outline: '#C8B8A4', chatOutgoing: '#DDC4A5' },
  rose: { label: 'Rose', background: '#EAD4DB', surface: '#F5E6EB', soft: '#EDD0DA', raised: '#FAF0F3', outline: '#CFAFB9', chatOutgoing: '#E3BBC8' },
} as const;

export type AppearancePaletteId = keyof typeof APPEARANCE_PALETTES;

export function isAppearancePaletteId(value: unknown): value is AppearancePaletteId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(APPEARANCE_PALETTES, value);
}

export function themeForAppearance(id: AppearancePaletteId, dark = false) {
  const selected = dark ? DARK_PALETTES[id] : APPEARANCE_PALETTES[id];
  const base = dark ? roundupDarkTheme : roundupLightTheme;
  return {
    ...base,
    colors: {
      ...base.colors,
      background: selected.background,
      surface: selected.surface,
      surfaceVariant: selected.raised,
      secondaryContainer: selected.soft,
      primaryContainer: selected.soft,
      outline: selected.outline,
      outlineVariant: selected.outline,
      searchOutline: dark ? '#8D8793' : id === 'white' ? '#B8B8B8' : selected.outline,
      chatOutgoing: selected.chatOutgoing,
      chatIncoming: selected.raised,
      elevation: {
        ...base.colors.elevation,
        level0: selected.surface,
        level1: selected.raised,
        level2: selected.surface,
        level3: selected.soft,
        level4: selected.soft,
        level5: selected.background,
      },
    },
  };
}

export type AppearanceColors = ReturnType<typeof themeForAppearance>['colors'];

type AppearanceState = {
  paletteId: AppearancePaletteId;
  setPaletteId: (id: AppearancePaletteId) => void;
  darkMode: DarkMode;
  setDarkMode: (mode: DarkMode) => void;
  isDark: boolean;
  ready: boolean;
  theme: ReturnType<typeof themeForAppearance>;
};

const AppearanceContext = createContext<AppearanceState>({
  paletteId: 'lilac',
  setPaletteId: () => undefined,
  darkMode: 'auto',
  setDarkMode: () => undefined,
  isDark: false,
  ready: true,
  theme: themeForAppearance('lilac'),
});

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const [paletteId, setPaletteIdState] = useState<AppearancePaletteId>(isAppearancePaletteId(startupSnapshot.paletteId) ? startupSnapshot.paletteId : 'lilac');
  const [darkMode, setDarkModeState] = useState<DarkMode>(startupSnapshot.darkMode === 'on' || startupSnapshot.darkMode === 'off' ? startupSnapshot.darkMode : 'auto');
  const [ready, setReady] = useState(isAppearancePaletteId(startupSnapshot.paletteId));
  const systemScheme = useColorScheme();
  const chosenDuringHydration = useRef(false);
  const modeChosenDuringHydration = useRef(false);
  const writeQueue = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    let mounted = true;
    Promise.all([AsyncStorage.getItem(STORAGE_KEY), AsyncStorage.getItem(DARK_MODE_KEY)]).then(([saved, mode]) => {
      if (!mounted) return;
      if (!chosenDuringHydration.current && isAppearancePaletteId(saved)) setPaletteIdState(saved);
      if (!modeChosenDuringHydration.current && (mode === 'auto' || mode === 'on' || mode === 'off')) {
        Appearance.setColorScheme(mode === 'auto' ? 'unspecified' : mode === 'on' ? 'dark' : 'light');
        setDarkModeState(mode);
      }
    }).catch(() => undefined).finally(() => { if (mounted) setReady(true); });
    return () => { mounted = false; };
  }, []);
  const setDarkMode = useCallback((mode: DarkMode) => {
    modeChosenDuringHydration.current = true;
    Appearance.setColorScheme(mode === 'auto' ? 'unspecified' : mode === 'on' ? 'dark' : 'light');
    setDarkModeState(mode);
    writeQueue.current = writeQueue.current
      .then(() => AsyncStorage.setItem(DARK_MODE_KEY, mode)).catch(() => undefined);
  }, []);
  const setPaletteId = useCallback((id: AppearancePaletteId) => {
    chosenDuringHydration.current = true;
    setPaletteIdState(id);
    // Preserve selection order even if the storage implementation completes
    // writes out of order when users tap palettes quickly.
    writeQueue.current = writeQueue.current
      .then(() => AsyncStorage.setItem(STORAGE_KEY, id)).catch(() => undefined);
  }, []);
  const isDark = darkMode === 'on' || (darkMode === 'auto' && systemScheme === 'dark');
  const theme = useMemo(() => themeForAppearance(paletteId, isDark), [paletteId, isDark]);
  const value = useMemo(() => ({ paletteId, setPaletteId, darkMode, setDarkMode, isDark, ready, theme }),
    [paletteId, setPaletteId, darkMode, setDarkMode, isDark, ready, theme]);
  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance() {
  return useContext(AppearanceContext);
}
