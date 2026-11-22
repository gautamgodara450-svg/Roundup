import React, { useEffect, useRef } from 'react';
import { Animated, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import useReducedMotion from '../hooks/useReducedMotion';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = {
  accessibilityHint?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onValueChange?: (value: boolean) => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tone?: 'default' | 'danger';
  value: boolean;
};

/** A controlled switch; without onValueChange it is decorative inside a parent toggle. */
export default function RoundupSwitch({
  accessibilityHint,
  accessibilityLabel,
  disabled = false,
  onValueChange,
  style,
  testID,
  tone = 'default',
  value,
}: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(value ? 1 : 0);
      return;
    }
    const animation = Animated.timing(progress, {
      duration: 140,
      toValue: value ? 1 : 0,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduceMotion, value]);

  const visual = (
    <View
      style={[
        styles.track,
        { backgroundColor: value ? (tone === 'danger' ? palette.error : theme.dark ? '#D0BCFF' : palette.primary) : palette.surfaceVariant },
      ]}>
      <Animated.View
        style={[
          styles.thumb,
          { transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 20] }) }] },
        ]}
      />
    </View>
  );

  if (!onValueChange) {
    return <View pointerEvents="none" style={[styles.hitArea, style, disabled && styles.disabled]}>{visual}</View>;
  }

  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={[styles.hitArea, style, disabled && styles.disabled]}
      testID={testID}>
      {visual}
    </Pressable>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  disabled: { opacity: 0.45 },
  hitArea: { alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  thumb: { backgroundColor: palette.onPrimary, borderRadius: 12, height: 24, width: 24 },
  track: { borderRadius: 16, height: 32, justifyContent: 'center', paddingHorizontal: 4, width: 52 },
});
