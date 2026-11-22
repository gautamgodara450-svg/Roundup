import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useAppearance } from '../context/AppearanceContext';
import useReducedMotion from '../hooks/useReducedMotion';

function TypingBubble() {
  const { theme } = useAppearance();
  const reducedMotion = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reducedMotion) return;
    const animation = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    animation.start();
    return () => { animation.stop(); phase.setValue(0); };
  }, [phase, reducedMotion]);
  return <View accessibilityLabel="Typing" accessibilityRole="text" testID="conversation-typing-bubble"
    style={[styles.bubble, { backgroundColor: theme.colors.elevation.level2 }]}>
    {[0, 1, 2].map(index => <Animated.View key={index} style={[styles.dot, {
      backgroundColor: theme.colors.onSurfaceVariant,
      opacity: reducedMotion ? 0.7 : phase.interpolate({ inputRange: [0, index * 0.15 + 0.1, index * 0.15 + 0.3, index * 0.15 + 0.5, 1], outputRange: [0.4, 0.4, 1, 0.4, 0.4] }),
      transform: [{ translateY: reducedMotion ? 0 : phase.interpolate({ inputRange: [0, index * 0.15 + 0.1, index * 0.15 + 0.3, index * 0.15 + 0.5, 1], outputRange: [0, 0, -4, 0, 0] }) }],
    }]} />)}
  </View>;
}

const styles = StyleSheet.create({
  bubble: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 18, borderBottomLeftRadius: 5, paddingHorizontal: 16, height: 34, marginVertical: 6 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
export default memo(TypingBubble);
