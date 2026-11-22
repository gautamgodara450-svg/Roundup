import React, { forwardRef, useCallback, useEffect, useState } from 'react';
import {
  Animated,
  Pressable,
  type PressableProps,
  type StyleProp,
  type View,
  type ViewStyle,
} from 'react-native';

import useReducedMotion from '../hooks/useReducedMotion';
import Motion from '../theme/motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type Props = Omit<PressableProps, 'style'> & {
  pressedOpacity?: number;
  pressedScale?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * One immediate, native-driven press response for the whole app. Business
 * actions still run onPress; this component only standardizes tactile UI.
 */
const MotionPressable = forwardRef<View, Props>(function MotionPressableComponent({
  disabled,
  onPressIn,
  onPressOut,
  pressedOpacity = 0.78,
  pressedScale = 0.94,
  style,
  ...props
}, ref) {
  const reduceMotion = useReducedMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => () => {
    scale.stopAnimation();
    opacity.stopAnimation();
  }, [opacity, scale]);

  const animate = useCallback((pressed: boolean) => {
    scale.stopAnimation();
    opacity.stopAnimation();
    if (reduceMotion) {
      scale.setValue(1);
      opacity.setValue(pressed ? pressedOpacity : 1);
      return;
    }
    Animated.parallel([
      Animated.spring(scale, {
        ...Motion.spring,
        damping: pressed ? 22 : Motion.spring.damping,
        stiffness: pressed ? 360 : Motion.spring.stiffness,
        toValue: pressed ? pressedScale : 1,
        isInteraction: false,
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        duration: Motion.instant,
        toValue: pressed ? pressedOpacity : 1,
        isInteraction: false,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, pressedOpacity, pressedScale, reduceMotion, scale]);

  return (
    <AnimatedPressable
      {...props}
      ref={ref as any}
      disabled={disabled}
      onPressIn={event => {
        animate(true);
        onPressIn?.(event);
      }}
      onPressOut={event => {
        animate(false);
        onPressOut?.(event);
      }}
      style={[
        style,
        { opacity: disabled ? stylesDisabled.opacity : opacity, transform: [{ scale }] },
      ]}
    />
  );
});

const stylesDisabled: ViewStyle = { opacity: 0.48 };

export default MotionPressable;
