const mockSaveSession = jest.fn();
let mockConstants: Record<string, unknown> = {};
jest.mock('react-native', () => ({ NativeModules: {
  RoundupWindow: { getConstants: () => mockConstants, saveStartupSession: mockSaveSession },
} }));

beforeEach(() => { jest.resetModules(); mockSaveSession.mockReset(); });

test('reads only cached appearance and a session routing hint synchronously', () => {
  mockConstants = { startupPaletteId: 'sky', startupDarkMode: 'auto', startupRememberedSession: true };
  const { startupSnapshot } = require('../src/services/startupSnapshot');
  expect(startupSnapshot).toEqual({ paletteId: 'sky', darkMode: 'auto', rememberedSession: true });
});

test('older installs without native session data use normal local hydration', () => {
  mockConstants = {};
  const { startupSnapshot } = require('../src/services/startupSnapshot');
  expect(startupSnapshot.rememberedSession).toBeUndefined();
});

test('logout clears the native routing hint rather than leaving Home remembered', () => {
  const { rememberNativeStartupSession } = require('../src/services/startupSnapshot');
  rememberNativeStartupSession(false);
  expect(mockSaveSession).toHaveBeenCalledWith(false);
});
