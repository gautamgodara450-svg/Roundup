import { AccessibilityInfo, Platform, ToastAndroid } from 'react-native';

const listeners = new Set<(message: string) => void>();

export function subscribeActionFeedback(listener: (message: string) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Brief, non-blocking feedback; never replaces an error or safety prompt. */
export function showActionFeedback(message: string) {
  if (Platform.OS === 'android') ToastAndroid.show(message, ToastAndroid.SHORT);
  else {
    listeners.forEach(listener => listener(message));
    AccessibilityInfo.announceForAccessibility(message);
  }
}
