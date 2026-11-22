import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import useReducedMotion from '../hooks/useReducedMotion';

type Props = {
  children: ReactNode;
  disabled?: boolean;
  onReply: () => void;
};

export default function SwipeReplyBubble({ children, disabled = false, onReply }: Props) {
  const reduceMotion = useReducedMotion();
  const offsetX = useSharedValue(0);
  const gesture = usePanGesture({
    enabled: !disabled,
    activeOffsetX: [-10000, 14],
    failOffsetY: [-12, 12],
    onUpdate: event => {
      offsetX.value = Math.min(68, Math.max(0, event.translationX));
    },
    onDeactivate: event => {
      if (!event.canceled && event.translationX > 50) scheduleOnRN(onReply);
      offsetX.value = withTiming(0, { duration: 150, reduceMotion: reduceMotion ? ReduceMotion.Always : ReduceMotion.System });
    },
    onFinalize: () => {
      offsetX.value = withTiming(0, { duration: 150, reduceMotion: reduceMotion ? ReduceMotion.Always : ReduceMotion.System });
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offsetX.value }] }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View collapsable={false} style={[styles.target, animatedStyle]}>
        <View collapsable={false}>{children}</View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  target: { maxWidth: '82%', paddingHorizontal: 4, paddingVertical: 4 },
});
