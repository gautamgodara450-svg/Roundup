import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Pressable, StyleSheet, TouchableOpacity, useWindowDimensions, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './AppText';
import { FileText, Images } from 'lucide-react-native';
import { Motion } from '../theme';
import { POPUP_MENU_WIDTH, popupMenuStyles } from '../theme/popupMenu';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import useReducedMotion from '../hooks/useReducedMotion';

export type CreatePostMode = 'brief' | 'media';

type Props = {
  accessibilityLabel: string;
  children: ReactNode;
  onSelect: (mode: CreatePostMode) => void;
  style?: StyleProp<ViewStyle>;
};

const MENU_WIDTH = POPUP_MENU_WIDTH + 16;
const MENU_ROW_HEIGHT = 50;
const MENU_HEIGHT = MENU_ROW_HEIGHT * 2 + 10 + StyleSheet.hairlineWidth;

export default function CreatePostChoiceButton({ accessibilityLabel, children, onSelect, style }: Props) {
  const { theme } = useAppearance();
  const styles = React.useMemo(() => createStyles(theme.colors), [theme.colors]);
  const triggerRef = useRef<View>(null);
  const animation = useRef(new Animated.Value(0)).current;
  const menuGeneration = useRef(0);
  const selectionMade = useRef(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const reduceMotion = useReducedMotion();

  useEffect(() => () => {
    menuGeneration.current += 1;
    animation.stopAnimation();
  }, [animation]);

  const close = () => {
    const generation = ++menuGeneration.current;
    selectionMade.current = true;
    animation.stopAnimation();
    if (reduceMotion) {
      animation.setValue(0);
      setPosition(null);
      return;
    }
    Animated.timing(animation, {
      duration: Motion.fast,
      toValue: 0,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && menuGeneration.current === generation) setPosition(null);
    });
  };

  const open = () => {
    const generation = ++menuGeneration.current;
    animation.stopAnimation();
    triggerRef.current?.measureInWindow((x, y, _width, height) => {
      if (menuGeneration.current !== generation) return;
      selectionMade.current = false;
      setPosition({
        left: Math.max(16, Math.min(x, screenWidth - MENU_WIDTH - 16)),
        top: y + height + MENU_HEIGHT + 16 > screenHeight
          ? Math.max(16, y - MENU_HEIGHT - 8)
          : y + height + 8,
      });
      animation.setValue(reduceMotion ? 1 : 0);
      if (!reduceMotion) Animated.spring(animation, { ...Motion.spring, toValue: 1, useNativeDriver: true }).start();
    });
  };

  const choose = (mode: CreatePostMode) => {
    if (selectionMade.current) return;
    selectionMade.current = true;
    menuGeneration.current += 1;
    animation.stopAnimation();
    setPosition(null);
    animation.setValue(0);
    onSelect(mode);
  };

  return (
    <>
      <TouchableOpacity
        ref={triggerRef}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        accessibilityState={{ expanded: Boolean(position) }}
        activeOpacity={0.82}
        onPress={open}
        style={style}>
        {children}
      </TouchableOpacity>
      <Modal animationType="none" onRequestClose={close} statusBarTranslucent transparent visible={Boolean(position)}>
        <View style={styles.backdrop}>
          <Pressable accessibilityLabel="Close create menu" accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={close} />
          {position && (
            <Animated.View
              accessibilityViewIsModal
              style={[
                styles.menu,
                position,
                {
                  opacity: animation,
                  transform: [
                    { translateY: animation.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] }) },
                    { scale: animation.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
                  ],
                },
              ]}>
              <Pressable accessibilityLabel="Create brief post" accessibilityRole="button" style={({ pressed }) => [styles.option, pressed && styles.optionPressed]} onPress={() => choose('brief')}>
                <FileText color={theme.colors.onSurface} size={20} />
                <View>
                  <Text style={styles.title}>Brief post</Text>
                  <Text style={styles.subtitle}>Share a thought</Text>
                </View>
              </Pressable>
              <View style={styles.separator} />
              <Pressable accessibilityLabel="Create photo or video post" accessibilityRole="button" style={({ pressed }) => [styles.option, pressed && styles.optionPressed]} onPress={() => choose('media')}>
                <Images color={theme.colors.onSurface} size={20} />
                <View>
                  <Text style={styles.title}>Photo or video</Text>
                  <Text style={styles.subtitle}>Choose from gallery</Text>
                </View>
              </Pressable>
            </Animated.View>
          )}
        </View>
      </Modal>
    </>
  );
}

const createStyles = (palette: AppearanceColors) => {
  const shared = popupMenuStyles(palette);
  return StyleSheet.create({
  backdrop: { flex: 1 },
  menu: { ...shared.menu, width: MENU_WIDTH },
  option: { ...shared.item, minHeight: MENU_ROW_HEIGHT },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: palette.outlineVariant, marginHorizontal: 14 },
  optionPressed: { backgroundColor: palette.secondaryContainer },
  title: { ...shared.label, fontSize: 15 },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 12, lineHeight: 15, marginTop: 1 },
});
};
