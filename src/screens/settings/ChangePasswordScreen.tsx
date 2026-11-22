import React, { useEffect, useRef, useState } from 'react';
import { Alert, DeviceEventEmitter, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScreenHeader from '../../components/ScreenHeader';
import PasswordField from '../../components/PasswordField';
import MotionPressable from '../../components/MotionPressable';
import { appwriteRequest } from '../../services/appwrite';
import { getAuthGeneration } from '../../services/appwriteAuth';
import { useAppearance } from '../../context/AppearanceContext';

export default function ChangePasswordScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const saveInFlight = useRef(false);
  const operationToken = useRef(0);
  useEffect(() => {
    const reset = () => { operationToken.current += 1; saveInFlight.current = false; setSaving(false); setCurrent(''); setNext(''); setConfirm(''); };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', reset);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', reset);
    return () => { operationToken.current += 1; changed.remove(); expired.remove(); };
  }, []);
  const save = async () => {
    if (saveInFlight.current) return;
    if (!current || next.length < 8 || next !== confirm) {
      Alert.alert('Check your password', 'Enter your current password and matching new passwords of at least 8 characters.');
      return;
    }
    saveInFlight.current = true;
    const generation = getAuthGeneration();
    const token = ++operationToken.current;
    const isCurrent = () => token === operationToken.current && generation === getAuthGeneration();
    setSaving(true);
    try {
      await appwriteRequest('/account/password', { method: 'PUT', body: { password: next, oldPassword: current } });
      if (!isCurrent()) return;
      setCurrent(''); setNext(''); setConfirm('');
      Alert.alert('Password updated', 'Your password has been changed.', [{ text: 'Done', onPress: () => { if (isCurrent()) navigation.goBack(); } }]);
    } catch { if (isCurrent()) Alert.alert('Password update unverified', 'Check your connection and current password before trying again.'); }
    finally { if (isCurrent()) { saveInFlight.current = false; setSaving(false); } }
  };
  return <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
    <ScreenHeader title="Change password" onBack={() => navigation.goBack()} />
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <PasswordField accessibilityLabel="Current password" label="Current password" value={current} onChangeText={setCurrent} />
        <PasswordField accessibilityLabel="New password" label="New password" value={next} onChangeText={setNext} style={styles.field} />
        <PasswordField accessibilityLabel="Confirm new password" label="Confirm new password" value={confirm} onChangeText={setConfirm} style={styles.field} onSubmitEditing={save} />
        <MotionPressable accessibilityRole="button" accessibilityLabel="Update password" accessibilityState={{ disabled: saving, busy: saving }} disabled={saving} onPress={save} style={[styles.button, { backgroundColor: theme.colors.primary, opacity: saving ? 0.6 : 1 }]}>
          <Text style={{ color: theme.colors.onPrimary, fontWeight: '700' }}>{saving ? 'Updating...' : 'Update password'}</Text>
        </MotionPressable>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({ container: { flex: 1 }, content: { padding: 20, paddingBottom: 40 }, field: { marginTop: 14 }, button: { alignItems: 'center', justifyContent: 'center', height: 52, borderRadius: 22, marginTop: 24 } });
