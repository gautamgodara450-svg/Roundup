import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import BottomSheet, { BottomSheetFlatList, BottomSheetFooter, type BottomSheetFooterProps } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReduceMotion } from 'react-native-reanimated';
import { Ban, CircleAlert, Flag, ShieldAlert, TriangleAlert, UserX } from 'lucide-react-native';

import useReducedMotion from '../hooks/useReducedMotion';
import MotionPressable from './MotionPressable';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = {
  visible: boolean;
  onClose: () => void;
  onSubmit?: (reason: string) => void;
  title?: string;
  subtitle?: string;
  targetType?: 'user' | 'post' | 'comment' | 'message';
};

const REPORT_OPTIONS = [
  { id: 'spam', title: 'Spam', Icon: CircleAlert },
  { id: 'fake', title: 'Fake Account', Icon: UserX },
  { id: 'harassment', title: 'Harassment', Icon: Ban },
  { id: 'violence', title: 'Violence', Icon: TriangleAlert },
  { id: 'nudity', title: 'Nudity', Icon: ShieldAlert },
  { id: 'hate', title: 'Hate Speech', Icon: Flag },
  { id: 'misinformation', title: 'Misinformation', Icon: CircleAlert },
  { id: 'block', title: 'Block User', Icon: UserX },
] as const;

export default function ReportBottomSheet({
  visible,
  onClose,
  onSubmit,
  title = 'Report User',
  subtitle = 'Why are you reporting this user?',
  targetType = 'user',
}: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const sheetRef = useRef<BottomSheet>(null);
  const dismissingRef = useRef(false);
  const finishedRef = useRef(false);
  const pendingReasonRef = useRef<string | null>(null);
  const [selected, setSelected] = useState('');
  const reduceMotion = useReducedMotion();
  const { bottom } = useSafeAreaInsets();
  const snapPoints = useMemo(() => [targetType === 'user' ? '70%' : '62%'], [targetType]);
  const options = targetType === 'user'
    ? REPORT_OPTIONS
    : REPORT_OPTIONS.filter(option => option.id !== 'fake' && option.id !== 'block');

  useEffect(() => {
    if (!visible) {
      dismissingRef.current = false;
      finishedRef.current = false;
      pendingReasonRef.current = null;
      setSelected('');
    }
  }, [visible]);

  const finishDismiss = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    const reason = pendingReasonRef.current;
    pendingReasonRef.current = null;
    dismissingRef.current = false;
    if (reason) onSubmit?.(reason);
    onClose();
  }, [onClose, onSubmit]);

  const dismiss = useCallback(() => {
    if (dismissingRef.current || finishedRef.current) return;
    dismissingRef.current = true;
    if (sheetRef.current) sheetRef.current.close();
    else finishDismiss();
  }, [finishDismiss]);

  const renderFooter = useCallback((props: BottomSheetFooterProps) => (
    <BottomSheetFooter {...props} bottomInset={bottom}>
      <View style={styles.footer}>
        <MotionPressable
          accessibilityLabel="Submit report"
          accessibilityRole="button"
          accessibilityState={{ disabled: !selected }}
          disabled={!selected}
          onPress={() => {
            pendingReasonRef.current = selected;
            dismiss();
          }}
          style={[styles.submitButton, !selected && styles.disabledButton]}>
          <Text style={styles.submitText}>Submit report</Text>
        </MotionPressable>
      </View>
    </BottomSheetFooter>
  ), [bottom, dismiss, selected, styles]);

  return (
    <Modal
      animationType={reduceMotion ? 'none' : 'fade'}
      hardwareAccelerated
      onRequestClose={dismiss}
      statusBarTranslucent
      transparent
      visible={visible}>
      <GestureHandlerRootView style={styles.modalRoot}>
        <View style={styles.overlay}>
          <Pressable accessibilityLabel="Close report" accessibilityRole="button" onPress={dismiss} style={StyleSheet.absoluteFill} />
          <BottomSheet
            ref={sheetRef}
            index={0}
            snapPoints={snapPoints}
            animateOnMount={!reduceMotion}
            overrideReduceMotion={reduceMotion ? ReduceMotion.Always : ReduceMotion.System}
            enableDynamicSizing={false}
            enablePanDownToClose
            backgroundStyle={styles.sheetBackground}
            handleIndicatorStyle={styles.handle}
            footerComponent={renderFooter}
            onClose={finishDismiss}>
            <View accessibilityViewIsModal style={styles.sheetContent}>
              <Text accessibilityRole="header" style={styles.title}>{title}</Text>
              <Text style={styles.subtitle}>{subtitle}</Text>
              <BottomSheetFlatList
                data={options}
                keyExtractor={item => item.id}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.optionListContent}
                renderItem={({ item, index }) => (
                  <MotionPressable
                    accessibilityLabel={item.title}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: selected === item.title }}
                    onPress={() => setSelected(item.title)}
                    pressedScale={0.98}
                    style={[styles.option, index < options.length - 1 && styles.optionDivider, selected === item.title && styles.selectedOption]}>
                    <item.Icon size={20} color={selected === item.title ? palette.primary : palette.onSurfaceVariant} />
                    <Text style={[styles.optionText, selected === item.title && styles.selectedText]}>{item.title}</Text>
                  </MotionPressable>
                )}
              />
            </View>
          </BottomSheet>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  modalRoot: { flex: 1 },
  overlay: { backgroundColor: palette.backdrop, flex: 1, justifyContent: 'flex-end' },
  sheetBackground: { backgroundColor: palette.elevation.level2, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  handle: { backgroundColor: palette.outline, height: 4, width: 36 },
  sheetContent: { flex: 1, paddingTop: 8 },
  title: { color: palette.onSurface, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 14, marginBottom: 12, marginTop: 6, textAlign: 'center' },
  optionListContent: { backgroundColor: palette.elevation.level1, borderRadius: 18, marginHorizontal: 18, paddingBottom: 8, overflow: 'hidden' },
  option: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level1,
    flexDirection: 'row',
    minHeight: 52,
    paddingHorizontal: 16,
  },
  optionDivider: { borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth },
  selectedOption: { backgroundColor: palette.secondaryContainer },
  optionText: { color: palette.onSurface, fontSize: 15, fontWeight: '600', marginLeft: 14 },
  selectedText: { color: palette.primary, fontWeight: '700' },
  footer: { backgroundColor: palette.elevation.level2, borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: 18, paddingTop: 10 },
  submitButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 999, justifyContent: 'center', minHeight: 48 },
  disabledButton: { opacity: 0.45 },
  submitText: { color: palette.onPrimary, fontSize: 15, fontWeight: '700' },
});
