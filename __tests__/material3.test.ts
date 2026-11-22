import { roundupDarkTheme, roundupLightTheme } from '../src/theme/material3';
import Colors from '../src/theme/colors';

function relativeLuminance(hex: string) {
  const channels = hex.slice(1).match(/.{2}/g);
  if (!channels || channels.length !== 3) throw new Error(`Expected a six-digit color: ${hex}`);
  const [red, green, blue] = channels.map(channel => {
    const value = parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrastRatio(foreground: string, background: string) {
  const lightness = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (lightness[0] + 0.05) / (lightness[1] + 0.05);
}

test.each([
  ['light', roundupLightTheme],
  ['dark', roundupDarkTheme],
] as const)('%s Material palette keeps key text roles readable', (_mode, theme) => {
  expect(contrastRatio(theme.colors.onPrimary, theme.colors.primary)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(theme.colors.onSurface, theme.colors.surface)).toBeGreaterThanOrEqual(4.5);
  expect(contrastRatio(theme.colors.onSurfaceVariant, theme.colors.surfaceVariant)).toBeGreaterThanOrEqual(4.5);
});

test('dark Material surfaces stay neutral and rise consistently', () => {
  const surfaces = [
    roundupDarkTheme.colors.background,
    roundupDarkTheme.colors.elevation.level1,
    roundupDarkTheme.colors.elevation.level2,
    roundupDarkTheme.colors.elevation.level3,
  ];
  surfaces.forEach(surface => {
    const channels = surface.slice(1).match(/.{2}/g);
    expect(channels).toHaveLength(3);
    expect(new Set(channels).size).toBe(1);
  });
  const luminances = surfaces.map(relativeLuminance);
  expect(luminances).toEqual([...luminances].sort((left, right) => left - right));
  expect(contrastRatio(roundupDarkTheme.colors.onSurfaceVariant, roundupDarkTheme.colors.elevation.level3))
    .toBeGreaterThanOrEqual(4.5);
});

test('small success badges retain readable white foreground', () => {
  expect(contrastRatio('#FFFFFF', Colors.success)).toBeGreaterThanOrEqual(4.5);
});

test.each([
  ['light', roundupLightTheme],
  ['dark', roundupDarkTheme],
] as const)('%s Material semantic text and container roles stay readable', (_mode, theme) => {
  const colors = theme.colors;
  const pairs = [
    [colors.onBackground, colors.background],
    [colors.onPrimaryContainer, colors.primaryContainer],
    [colors.onSecondary, colors.secondary],
    [colors.onSecondaryContainer, colors.secondaryContainer],
    [colors.onTertiary, colors.tertiary],
    [colors.onTertiaryContainer, colors.tertiaryContainer],
    [colors.onError, colors.error],
    [colors.onErrorContainer, colors.errorContainer],
    [colors.inverseOnSurface, colors.inverseSurface],
  ];
  pairs.forEach(([foreground, background]) => {
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
  });
});

test('light Material cards use a distinct tonal surface instead of white', () => {
  const colors = roundupLightTheme.colors;
  expect(colors.background).not.toBe('#FFFFFF');
  expect(colors.surface).not.toBe('#FFFFFF');
  expect(colors.surface).not.toBe(colors.background);
  expect(colors.secondaryContainer).not.toBe(colors.surface);
  expect(contrastRatio(colors.onSurface, colors.surface)).toBeGreaterThanOrEqual(4.5);
});
