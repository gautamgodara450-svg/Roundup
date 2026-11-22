import React, { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { KeyRound } from 'lucide-react-native';
import { completePasswordRecovery } from '../services/appwriteAuth';
import RoundupLoader from '../components/RoundupLoader';
import PasswordField from '../components/PasswordField';
import Radius from '../theme/radius';
import MotionPressable from '../components/MotionPressable';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function ResetPasswordScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const userId = typeof route?.params?.userId === 'string' ? route.params.userId : '';
  const secret = typeof route?.params?.secret === 'string' ? route.params.secret : '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const saveInFlightRef = useRef(false);

  const savePassword = async () => {
    if (saveInFlightRef.current) return;
    if (!userId || !secret) {
      Alert.alert('Invalid reset link', 'Request a new password reset email and try again.');
      return;
    }
    if (password.length < 8) {
      Alert.alert('Password must be at least 8 characters');
      return;
    }
    if (password !== confirmation) {
      Alert.alert('Passwords do not match');
      return;
    }
    try {
      saveInFlightRef.current = true;
      setSaving(true);
      await completePasswordRecovery({ password, secret, userId });
      Alert.alert('Password updated', 'You can now sign in with your new password.', [
        {
          text: 'Sign in',
          onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Login' }] }),
        },
      ]);
    } catch (error) {
      Alert.alert(
        'Could not update password',
        error instanceof Error ? error.message : 'The link may have expired. Request a new one.',
      );
    } finally {
      saveInFlightRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.keyboard}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.iconShell}><KeyRound color={palette.onPrimaryContainer} size={32} /></View>
          <Text style={styles.title}>Create a new password</Text>
          <Text style={styles.subtitle}>Use at least 8 characters and choose something unique.</Text>

          {!userId || !secret ? (
            <>
              <Text style={styles.invalid}>This password reset link is incomplete or expired.</Text>
              <MotionPressable
                accessibilityRole="button"
                accessibilityLabel="Request another password reset link"
                style={styles.primaryButton}
                onPress={() => navigation.replace('ForgotPassword')}>
                <Text style={styles.primaryText}>Request another link</Text>
              </MotionPressable>
            </>
          ) : (
            <>
              <PasswordField
                accessibilityLabel="New password"
                label="New password"
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                placeholderTextColor={palette.onSurfaceVariant}
                textContentType="newPassword"
                style={styles.passwordInput}
                value={password}
              />
              <PasswordField
                accessibilityLabel="Confirm new password"
                label="Confirm password"
                onChangeText={setConfirmation}
                onSubmitEditing={savePassword}
                placeholder="Enter it again"
                placeholderTextColor={palette.onSurfaceVariant}
                returnKeyType="done"
                textContentType="newPassword"
                style={styles.passwordInput}
                value={confirmation}
              />
              <MotionPressable
                accessibilityLabel={saving ? 'Updating password' : 'Update password'}
                accessibilityRole="button"
                accessibilityState={{ busy: saving, disabled: saving }}
                disabled={saving}
                onPress={savePassword}
                style={[styles.primaryButton, saving && styles.disabled]}>
                {saving ? <RoundupLoader inline label="Updating password..." size="small" tone="dark" /> : <Text style={styles.primaryText}>Update password</Text>}
              </MotionPressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1 },
  keyboard: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: 80, paddingHorizontal: 24, paddingTop: 32 },
  disabled: { opacity: 0.6 },
  iconShell: { alignItems: 'center', alignSelf: 'center', backgroundColor: palette.primaryContainer, borderRadius: Radius.round, height: 68, justifyContent: 'center', marginBottom: 22, width: 68 },
  invalid: { color: palette.error, fontSize: 14, lineHeight: 20, marginTop: 24, textAlign: 'center' },
  passwordInput: { marginTop: 20 },
  primaryButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: Radius.xl, height: 54, justifyContent: 'center', marginTop: 26 },
  primaryText: { color: palette.onPrimary, fontSize: 16, fontWeight: '800' },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 15, lineHeight: 22, marginTop: 10, textAlign: 'center' },
  title: { color: palette.onSurface, fontSize: 28, fontWeight: '800', letterSpacing: -0.5, textAlign: 'center' },
});
