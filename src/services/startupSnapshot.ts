import { NativeModules } from 'react-native';

// Native preferences are a paint/routing hint, never authentication or feed
// data. The normal session validation still runs after the shell is visible.
const windowModule = NativeModules?.RoundupWindow;
const constants = windowModule?.getConstants?.() ?? windowModule ?? {};

export const startupSnapshot = {
  paletteId: constants.startupPaletteId as unknown,
  darkMode: constants.startupDarkMode as unknown,
  rememberedSession: typeof constants.startupRememberedSession === 'boolean'
    ? constants.startupRememberedSession as boolean : undefined,
};

export function rememberNativeStartupSession(signedIn: boolean): void {
  windowModule?.saveStartupSession?.(signedIn);
}
