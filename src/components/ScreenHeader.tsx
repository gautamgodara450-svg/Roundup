import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { ArrowLeft } from 'lucide-react-native';
import { TouchableRipple } from 'react-native-paper';

import { Colors, Layout, roundupLightTheme } from '../theme';
import { useAppearance } from '../context/AppearanceContext';

type Props = {
  backLabel?: string;
  backgroundColor?: string;
  dark?: boolean;
  onBack: () => void;
  right?: React.ReactNode;
  rightWidth?: number;
  title: string;
};

/** Consistent pushed-screen header with balanced edge controls. */
export default function ScreenHeader({ backLabel = 'Go back', backgroundColor, dark = false, onBack, right, rightWidth = Layout.minimumTouchTarget, title }: Props) {
  const { theme } = useAppearance();
  const foreground = dark ? Colors.textInverse : theme.colors.onSurface;
  return (
    <View style={[styles.container, { backgroundColor: dark ? Colors.darkBackground : backgroundColor ?? theme.colors.background }]}>
      <View style={[styles.edgeSlot, { width: rightWidth }]}>
        <TouchableRipple
          accessibilityLabel={backLabel}
          accessibilityRole="button"
          borderless
          hitSlop={4}
          onPress={onBack}
          rippleColor={dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.12)'}
          style={styles.edgeButton}>
          <ArrowLeft color={foreground} size={23} strokeWidth={2.2} />
        </TouchableRipple>
      </View>
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: foreground }]}>
        {title}
      </Text>
      <View style={[styles.rightSlot, { width: rightWidth }]}>{right}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 64,
    paddingHorizontal: 14,
  },
  edgeButton: {
    alignItems: 'center',
    borderRadius: 22,
    height: Layout.minimumTouchTarget,
    justifyContent: 'center',
    width: Layout.minimumTouchTarget,
  },
  edgeSlot: { alignItems: 'flex-start', justifyContent: 'center' },
  rightSlot: { alignItems: 'flex-end', justifyContent: 'center' },
  title: {
    flex: 1,
    fontSize: roundupLightTheme.fonts.titleLarge.fontSize,
    fontWeight: '700',
    letterSpacing: roundupLightTheme.fonts.titleLarge.letterSpacing,
    lineHeight: roundupLightTheme.fonts.titleLarge.lineHeight,
    paddingHorizontal: 8,
    textAlign: 'center',
  },
});
