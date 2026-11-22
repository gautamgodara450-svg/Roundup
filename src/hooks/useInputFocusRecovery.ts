import { useCallback, useEffect, useRef } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';

type InputHandle = { blur: () => void; isFocused: () => boolean };
type InputRef = { readonly current: InputHandle | null };
type InputNavigation = {
  addListener?: (event: 'beforeRemove', callback: () => void) => () => void;
};

/**
 * Android Back can hide the IME without blurring its TextInput. A later focus()
 * then does nothing because RN still considers that same field focused.
 * Release only this screen's inputs, never another screen's newly opened IME.
 */
export default function useInputFocusRecovery(inputs: readonly InputRef[], onKeyboardHide?: () => void, navigation?: InputNavigation) {
  const latest = useRef({ inputs, onKeyboardHide });
  latest.current = { inputs, onKeyboardHide };
  const screenFocused = useRef(false);
  const dismissInputs = useCallback(() => {
    // Must run before popping the screen: native-stack can detach refs before
    // passive effect cleanup, leaving the old IME/input connection alive.
    Keyboard.dismiss();
    latest.current.inputs.forEach(({ current }) => {
      if (current?.isFocused()) current.blur();
    });
  }, []);

  useEffect(() => navigation?.addListener?.('beforeRemove', () => {
    if (screenFocused.current) dismissInputs();
  }), [dismissInputs, navigation]);

  useFocusEffect(useCallback(() => {
    screenFocused.current = true;
    // Preserve handles for unmount cleanup, when React has already nulled refs.
    const mountedInputs = latest.current.inputs.map(ref => ref.current);
    const blurInputs = () => {
      const handles = new Set([...mountedInputs, ...latest.current.inputs.map(ref => ref.current)]);
      handles.forEach(input => {
        if (input?.isFocused()) input.blur();
      });
    };
    const subscription = Keyboard.addListener('keyboardDidHide', () => {
      if (Platform.OS === 'android') blurInputs();
      latest.current.onKeyboardHide?.();
    });
    return () => {
      screenFocused.current = false;
      subscription.remove();
      blurInputs();
    };
  }, []));
  return dismissInputs;
}
