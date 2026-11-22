import { DefaultTheme as NavigationDefaultTheme } from '@react-navigation/native';
import type { MD3Theme } from 'react-native-paper';

import Colors from './colors';

// Paper's root barrel pulls every component into Metro's graph. The pinned
// v5 theme entrypoints keep startup bundling focused on the roles we use.
const { MD3LightTheme } = require('react-native-paper/lib/module/styles/themes/v3/LightTheme') as { MD3LightTheme: MD3Theme };
const { MD3DarkTheme } = require('react-native-paper/lib/module/styles/themes/v3/DarkTheme') as { MD3DarkTheme: MD3Theme };

// Material 3 roles use a quiet lilac-neutral canvas; primary actions stay ink-black.
export const roundupLightTheme = {
  ...MD3LightTheme,
  colors: {
    ...MD3LightTheme.colors,
    primary: Colors.primary,
    onPrimary: Colors.textInverse,
    primaryContainer: Colors.primarySoft,
    onPrimaryContainer: Colors.text,
    secondary: '#63546B',
    onSecondary: Colors.textInverse,
    secondaryContainer: '#E4D4EA',
    onSecondaryContainer: Colors.text,
    tertiary: '#745667',
    onTertiary: Colors.textInverse,
    tertiaryContainer: '#EEDCE8',
    onTertiaryContainer: Colors.text,
    background: Colors.background,
    onBackground: Colors.text,
    surface: Colors.card,
    onSurface: Colors.text,
    surfaceVariant: Colors.backgroundMuted,
    onSurfaceVariant: Colors.subText,
    surfaceDisabled: 'rgba(17,17,17,0.12)',
    onSurfaceDisabled: 'rgba(17,17,17,0.38)',
    elevation: {
      ...MD3LightTheme.colors.elevation,
      level0: Colors.card,
      level1: Colors.surfaceContainerLow,
      level2: Colors.surfaceContainer,
      level3: Colors.surfaceContainerHigh,
      level4: '#D9C9E0',
      level5: '#D2BEDB',
    },
    outline: Colors.borderStrong,
    outlineVariant: Colors.border,
    error: '#B3261E',
    errorContainer: Colors.dangerSoft,
    onError: Colors.textInverse,
    onErrorContainer: '#6B1B16',
    inverseSurface: '#2A2A2A',
    inverseOnSurface: '#F5F5F5',
    inversePrimary: '#BDBDBD',
    shadow: '#000000',
    scrim: '#000000',
    backdrop: Colors.overlay,
  },
};

export const roundupDarkTheme = {
  ...MD3DarkTheme,
  colors: {
    ...MD3DarkTheme.colors,
    primary: Colors.darkText,
    onPrimary: Colors.darkBackground,
    primaryContainer: '#353535',
    onPrimaryContainer: Colors.darkText,
    secondary: '#C9C9C9',
    onSecondary: '#202020',
    secondaryContainer: '#353535',
    onSecondaryContainer: Colors.darkText,
    tertiary: '#BDBDBD',
    onTertiary: '#202020',
    tertiaryContainer: '#424242',
    onTertiaryContainer: Colors.darkText,
    background: Colors.darkBackground,
    onBackground: Colors.darkText,
    surface: Colors.darkCard,
    onSurface: Colors.darkText,
    surfaceVariant: '#242424',
    onSurfaceVariant: Colors.darkSubText,
    surfaceDisabled: 'rgba(255,255,255,0.12)',
    onSurfaceDisabled: 'rgba(255,255,255,0.38)',
    elevation: {
      ...MD3DarkTheme.colors.elevation,
      level0: Colors.darkBackground,
      level1: '#141414',
      level2: '#1B1B1B',
      level3: '#242424',
      level4: '#2B2B2B',
      level5: '#323232',
    },
    outline: '#808080',
    outlineVariant: Colors.darkBorder,
    error: '#FFB4AB',
    errorContainer: '#5D1B16',
    onError: '#5A0000',
    onErrorContainer: '#FFDAD5',
    inverseSurface: '#E5E5E5',
    inverseOnSurface: '#222222',
    inversePrimary: '#555555',
    shadow: '#000000',
    scrim: '#000000',
    backdrop: 'rgba(0,0,0,0.48)',
  },
};

export const roundupNavigationTheme = {
  ...NavigationDefaultTheme,
  colors: {
    ...NavigationDefaultTheme.colors,
    primary: roundupLightTheme.colors.primary,
    background: roundupLightTheme.colors.background,
    card: roundupLightTheme.colors.surface,
    text: roundupLightTheme.colors.onSurface,
    border: roundupLightTheme.colors.outlineVariant,
    notification: roundupLightTheme.colors.error,
  },
};
