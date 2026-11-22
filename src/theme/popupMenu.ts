import { StyleSheet } from 'react-native';
import type { AppearanceColors } from '../context/AppearanceContext';

export const POPUP_MENU_WIDTH = 184;
export const POPUP_MENU_ROW_HEIGHT = 43;
export const popupMenuHeight = (rows: number) => rows * POPUP_MENU_ROW_HEIGHT + 10;

/** Shared compact action-menu geometry, based on the chat-list hold menu. */
export function popupMenuStyles(palette: AppearanceColors) {
  return StyleSheet.create({
    menu: { position: 'absolute', width: POPUP_MENU_WIDTH, paddingVertical: 5, borderRadius: 16, backgroundColor: palette.elevation.level3, overflow: 'hidden' },
    item: { alignItems: 'center', flexDirection: 'row', gap: 12, minHeight: POPUP_MENU_ROW_HEIGHT, paddingHorizontal: 16 },
    label: { color: palette.onSurface, fontSize: 14, fontWeight: '600', flexShrink: 1 },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: palette.outlineVariant, marginHorizontal: 12 },
  });
}
