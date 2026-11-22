import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { subscribeActionFeedback } from '../utils/actionFeedback';

/** Visible, non-blocking counterpart to Android's native toast. */
export default function ActionFeedbackHost() {
  const [message, setMessage] = useState('');
  const insets = useSafeAreaInsets();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeActionFeedback(next => {
      if (timer) clearTimeout(timer);
      setMessage(next);
      timer = setTimeout(() => setMessage(''), 2400);
    });
    return () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
    };
  }, []);
  if (Platform.OS === 'android' || !message) return null;
  return (
    <View pointerEvents="none" style={[styles.container, { bottom: Math.max(insets.bottom, 16) + 56 }]}>
      <View style={styles.toast}><Text style={styles.text}>{message}</Text></View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: { backgroundColor: '#292929', borderRadius: 20, paddingHorizontal: 18, paddingVertical: 10 },
  text: { color: '#fff', fontSize: 14 },
});
