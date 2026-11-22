import React, { forwardRef } from 'react';
import { Platform, StyleSheet, Text as NativeText, TextInput as NativeTextInput, type TextProps, type TextInputProps } from 'react-native';

// Explicit platform families keep OEM decorative font packs out of compact
// controls. Keep accessibility scaling enabled, bounded by the available space.
const styles = StyleSheet.create({
  text: { fontFamily: Platform.OS === 'android' ? 'sans-serif' : 'System', flexShrink: 1 },
  input: { fontFamily: Platform.OS === 'android' ? 'sans-serif' : 'System', minWidth: 0 },
});

export type Text = NativeText;
export const Text = forwardRef<NativeText, TextProps>(function AppText({ style, maxFontSizeMultiplier, numberOfLines, ...props }, ref) {
  return <NativeText {...props} ref={ref} numberOfLines={numberOfLines}
    maxFontSizeMultiplier={maxFontSizeMultiplier ?? (numberOfLines && numberOfLines <= 2 ? 1.3 : 1.6)}
    style={[styles.text, style]} />;
});

export type TextInput = NativeTextInput;
export const TextInput = Object.assign(forwardRef<NativeTextInput, TextInputProps>(function AppTextInput({ style, maxFontSizeMultiplier = 1.3, ...props }, ref) {
  return <NativeTextInput {...props} ref={ref} maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.input, style]} />;
}), { State: NativeTextInput.State });
