import { APPEARANCE_PALETTES, isAppearancePaletteId, themeForAppearance } from '../src/context/AppearanceContext';

test('accepts only supported appearance palettes', () => {
  expect(isAppearancePaletteId('sage')).toBe(true);
  expect(isAppearancePaletteId('white')).toBe(true);
  expect(isAppearancePaletteId('unknown')).toBe(false);
  expect(isAppearancePaletteId('__proto__')).toBe(false);
});

test('Default uses a plain white canvas with subtle grey accents', () => {
  const colors = themeForAppearance('white').colors;
  expect(APPEARANCE_PALETTES.white.label).toBe('Default');
  expect(colors.background).toBe('#FFFFFF');
  expect(colors.surface).toBe('#FFFFFF');
  expect(colors.elevation.level1).toBe('#F7F7F7');
  expect(colors.chatIncoming).not.toBe(colors.chatOutgoing);
});

test('appearance uses semantic surface colors without changing action contrast', () => {
  const lilac = themeForAppearance('lilac').colors;
  const sage = themeForAppearance('sage').colors;
  expect(sage.background).toBe(APPEARANCE_PALETTES.sage.background);
  expect(sage.surface).toBe(APPEARANCE_PALETTES.sage.surface);
  expect(sage.background).not.toBe(lilac.background);
  expect(sage.primary).toBe(lilac.primary);
});

test('every palette supplies distinct sent and received chat bubble colors', () => {
  for (const id of Object.keys(APPEARANCE_PALETTES) as Array<keyof typeof APPEARANCE_PALETTES>) {
    const colors = themeForAppearance(id).colors;
    expect(colors.chatOutgoing).toBe(APPEARANCE_PALETTES[id].chatOutgoing);
    expect(colors.chatIncoming).toBe(APPEARANCE_PALETTES[id].raised);
    expect(colors.chatOutgoing).not.toBe(colors.chatIncoming);
  }
});

test('every palette has readable dark surfaces and distinct chat bubbles', () => {
  for (const id of Object.keys(APPEARANCE_PALETTES) as Array<keyof typeof APPEARANCE_PALETTES>) {
    const theme = themeForAppearance(id, true);
    expect(theme.dark).toBe(true);
    expect(theme.colors.background).not.toBe(themeForAppearance(id).colors.background);
    expect(theme.colors.onSurface).toBe('#FFFFFF');
    expect(theme.colors.chatOutgoing).not.toBe(theme.colors.chatIncoming);
  }
});
