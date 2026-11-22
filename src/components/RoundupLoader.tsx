import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import useReducedMotion from '../hooks/useReducedMotion';

const catAsset = require('../assets/roundup-loader-cat.png');

type Props = {
  inline?: boolean;
  label?: string;
  size?: 'small' | 'medium' | 'large';
  style?: StyleProp<ViewStyle>;
  tone?: 'dark' | 'light';
};

const dimensions = { small: 30, medium: 48, large: 72 } as const;

/** A compact branded loader that preserves the original cat artwork. */
export default function RoundupLoader({ inline = false, label, size = 'medium', style, tone = 'light' }: Props) {
  const bob = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (size === 'small') return;
    const timer = setTimeout(() => setVisible(true), 180);
    return () => clearTimeout(timer);
  }, [size]);

  useEffect(() => {
    if (reduceMotion || !visible || size === 'small') {
      bob.setValue(0);
      scale.setValue(1);
      return;
    }
    const animation = Animated.loop(Animated.parallel([
      Animated.sequence([
        Animated.timing(bob, { duration: 650, easing: Easing.inOut(Easing.quad), toValue: -4, useNativeDriver: true, isInteraction: false }),
        Animated.timing(bob, { duration: 650, easing: Easing.inOut(Easing.quad), toValue: 0, useNativeDriver: true, isInteraction: false }),
      ]),
      Animated.sequence([
        Animated.timing(scale, { duration: 650, easing: Easing.inOut(Easing.quad), toValue: 1.045, useNativeDriver: true, isInteraction: false }),
        Animated.timing(scale, { duration: 650, easing: Easing.inOut(Easing.quad), toValue: 1, useNativeDriver: true, isInteraction: false }),
      ]),
    ]));
    animation.start();
    return () => animation.stop();
  }, [bob, reduceMotion, scale, size, visible]);

  const imageSize = dimensions[size];
  if (size === 'small') return <View pointerEvents="none" style={[{ width: imageSize, height: imageSize }, style]} />;
  return (
    <View accessibilityElementsHidden={!visible} importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'} accessibilityLabel={label || 'Loading'} accessibilityRole="progressbar" style={[styles.container, inline && styles.inline, style, { opacity: visible ? 1 : 0 }]}>
      <Animated.View style={{ transform: [{ translateY: bob }, { scale }] }}>
        <View style={[
          styles.imageShell,
          tone === 'dark' && styles.darkImageShell,
          { borderRadius: imageSize / 2, height: imageSize, width: imageSize },
        ]}>
          <Image
            fadeDuration={0}
            resizeMethod="resize"
            resizeMode="contain"
            source={catAsset}
            style={{ height: imageSize, width: imageSize }}
          />
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', justifyContent: 'center' },
  inline: { flexDirection: 'row' },
  imageShell: { alignItems: 'center', justifyContent: 'center' },
  darkImageShell: { backgroundColor: 'rgba(255,255,255,0.09)' },
});
