import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, useWindowDimensions, View, type AlertButton } from 'react-native';
import { Text } from './AppText';
import { Info, TriangleAlert } from 'lucide-react-native';

import { setRoundupAlertPresenter, type RoundupAlertRequest } from '../services/roundupAlert';
import Radius from '../theme/radius';
import Motion from '../theme/motion';
import useReducedMotion from '../hooks/useReducedMotion';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function RoundupAlertHost() {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const { width } = useWindowDimensions();
  const [current, setCurrent] = useState<RoundupAlertRequest | null>(null);
  const currentRef = useRef<RoundupAlertRequest | null>(null);
  const queue = useRef<RoundupAlertRequest[]>([]);
  const dismissingRef = useRef(false);
  const animation = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotion();

  const present = useCallback((request: RoundupAlertRequest) => {
    if (currentRef.current) {
      queue.current.push(request);
      return;
    }
    currentRef.current = request;
    setCurrent(request);
    animation.setValue(reduceMotion ? 1 : 0);
    if (!reduceMotion) {
      Animated.spring(animation, {
        ...Motion.spring,
        toValue: 1,
        useNativeDriver: true,
      }).start();
    }
  }, [animation, reduceMotion]);

  useEffect(() => {
    const clearPresenter = setRoundupAlertPresenter(present);
    return () => {
      animation.stopAnimation();
      clearPresenter();
    };
  }, [animation, present]);

  const finishCurrent = (button?: AlertButton) => {
    if (dismissingRef.current || !currentRef.current) return false;
    dismissingRef.current = true;
    const completeDismiss = () => {
      currentRef.current = null;
      setCurrent(null);
      const next = queue.current.shift();
      dismissingRef.current = false;
      if (next) requestAnimationFrame(() => present(next));
      button?.onPress?.();
    };
    if (reduceMotion) completeDismiss();
    else Animated.timing(animation, {
      duration: Motion.fast,
      toValue: 0,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) completeDismiss();
      else dismissingRef.current = false;
    });
    return true;
  };

  const dismiss = () => {
    if (current?.options?.cancelable === false) return;
    const cancelButton = current?.buttons.find(button => button.style === 'cancel');
    if (finishCurrent(cancelButton)) current?.options?.onDismiss?.();
  };

  const destructive = current?.buttons.some(button => button.style === 'destructive');

  return (
    <Modal
      animationType="none"
      onRequestClose={dismiss}
      statusBarTranslucent
      transparent
      visible={Boolean(current)}>
      <View style={styles.backdrop}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.scrim, { opacity: animation }]} />
        <Pressable
          accessibilityLabel={current?.options?.cancelable === false ? undefined : 'Dismiss alert'}
          accessibilityRole="button"
          accessible={current?.options?.cancelable !== false}
          disabled={current?.options?.cancelable === false}
          style={StyleSheet.absoluteFill}
          onPress={dismiss}
        />
        {current ? (
          <Animated.View
            accessibilityViewIsModal
            style={[
              styles.card,
              { width: Math.min(326, width - 36) },
              {
                opacity: animation,
                transform: [
                  { scale: animation.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
                  { translateY: animation.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) },
                ],
              },
            ]}>
            <View style={[styles.iconBox, destructive && styles.destructiveIconBox]}>
              {destructive
                ? <TriangleAlert color={palette.error} size={21} strokeWidth={2.2} />
                : <Info color={palette.onSecondaryContainer} size={21} strokeWidth={2.2} />}
            </View>
            <Text style={styles.title}>{current.title}</Text>
            {current.message ? <Text style={styles.message}>{current.message}</Text> : null}
            <View style={styles.actions}>
              {current.buttons.map((button, index) => (
                <Pressable
                  accessibilityLabel={button.text || 'OK'}
                  accessibilityRole="button"
                  key={`${button.text || 'OK'}-${index}`}
                  onPress={() => finishCurrent(button)}
                  style={({ pressed }) => [
                    styles.action,
                    button.style === 'cancel' && styles.cancelAction,
                    button.style === 'destructive' && styles.destructiveAction,
                    pressed && styles.pressedAction,
                  ]}>
                  <Text style={[
                    styles.actionText,
                    button.style === 'cancel' && styles.cancelText,
                    button.style === 'destructive' && styles.destructiveText,
                  ]}>
                    {button.text || 'OK'}
                  </Text>
                </Pressable>
              ))}
            </View>
          </Animated.View>
        ) : null}
      </View>
    </Modal>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  backdrop: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  scrim: { backgroundColor: palette.backdrop },
  card: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level3,
    borderColor: palette.outlineVariant,
    borderRadius: Radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    paddingBottom: 14,
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  iconBox: {
    alignItems: 'center',
    backgroundColor: palette.secondaryContainer,
    borderRadius: Radius.md,
    height: 42,
    justifyContent: 'center',
    marginBottom: 12,
    width: 42,
  },
  destructiveIconBox: { backgroundColor: palette.errorContainer },
  title: {
    color: palette.onSurface,
    fontSize: 17,
    fontWeight: '800',
    textAlign: 'center',
  },
  message: {
    color: palette.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
    maxWidth: 270,
    textAlign: 'center',
  },
  actions: {
    alignSelf: 'stretch',
    gap: 8,
    marginTop: 17,
  },
  action: {
    alignItems: 'center',
    backgroundColor: palette.primary,
    borderRadius: Radius.round,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
  },
  cancelAction: { backgroundColor: palette.secondaryContainer },
  destructiveAction: { backgroundColor: palette.error },
  pressedAction: { opacity: 0.78 },
  actionText: { color: palette.onPrimary, fontSize: 14, fontWeight: '700' },
  cancelText: { color: palette.onSecondaryContainer },
  destructiveText: { color: palette.onPrimary },
});
