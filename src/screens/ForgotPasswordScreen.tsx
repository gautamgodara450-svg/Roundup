import React, { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TextInput as PaperTextInput } from 'react-native-paper';
import { ArrowLeft, MailCheck } from 'lucide-react-native';
import { requestPasswordRecovery } from '../services/appwriteAuth';
import RoundupLoader from '../components/RoundupLoader';
import { AppwriteRequestError } from '../services/appwrite';
import Radius from '../theme/radius';
import MotionPressable from '../components/MotionPressable';
import AuthCatDecoration from '../components/AuthCatDecoration';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function ForgotPasswordScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const requestInFlightRef = useRef(false);

  const sendRecovery = async () => {
    if (requestInFlightRef.current) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      Alert.alert('Enter a valid email address');
      return;
    }
    try {
      requestInFlightRef.current = true;
      setSending(true);
      await requestPasswordRecovery(email);
      setSent(true);
    } catch (error) {
      // Do not reveal whether an email is registered.
      if (error instanceof AppwriteRequestError && [400, 404].includes(error.status)) {
        setSent(true);
        return;
      }
      Alert.alert(
        'Could not send reset link',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      requestInFlightRef.current = false;
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <AuthCatDecoration />
      <MotionPressable accessibilityLabel="Go back" accessibilityRole="button" hitSlop={12} onPress={() => navigation.goBack()} style={styles.back}>
        <ArrowLeft color={palette.onSurface} size={24} />
      </MotionPressable>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.keyboard}>
        <ScrollView contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {sent ? (
            <>
              <View style={styles.iconShell}><MailCheck color={palette.onPrimaryContainer} size={34} /></View>
              <Text style={styles.title}>Check your email</Text>
              <Text style={styles.subtitle}>
                If an account exists for {email.trim().toLowerCase()}, a secure password reset link is on its way.
              </Text>
              <MotionPressable accessibilityLabel="Back to sign in" accessibilityRole="button" style={styles.primaryButton} onPress={() => navigation.navigate('Login')}>
                <Text style={styles.primaryText}>Back to sign in</Text>
              </MotionPressable>
            </>
          ) : (
            <>
              <Text style={styles.title}>Reset your password</Text>
              <Text style={styles.subtitle}>Enter the email linked to your Roundup account.</Text>
              <PaperTextInput
                accessibilityLabel="Email address"
                activeOutlineColor={palette.primary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                label="Email"
                mode="outlined"
                onChangeText={setEmail}
                onSubmitEditing={sendRecovery}
                outlineColor={palette.outline}
                outlineStyle={styles.fieldOutline}
                style={styles.input}
                textContentType="emailAddress"
                value={email}
              />
              <MotionPressable accessibilityRole="button" accessibilityState={{ busy: sending, disabled: sending }} disabled={sending} onPress={sendRecovery} style={[styles.primaryButton, sending && styles.disabled]}>
                {sending ? <RoundupLoader inline label="Sending reset link..." size="small" tone="dark" /> : <Text style={styles.primaryText}>Send reset link</Text>}
              </MotionPressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  back: { left: 20, padding: 6, position: 'absolute', top: 32, zIndex: 2 },
  container: { backgroundColor: palette.background, flex: 1 },
  keyboard: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: 80, paddingHorizontal: 24 },
  disabled: { opacity: 0.6 },
  iconShell: { alignItems: 'center', alignSelf: 'center', backgroundColor: palette.primaryContainer, borderRadius: Radius.round, height: 68, justifyContent: 'center', marginBottom: 22, width: 68 },
  input: { backgroundColor: palette.elevation.level1, marginTop: 28, minHeight: 56 },
  fieldOutline: { borderRadius: 16 },
  primaryButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: Radius.xl, height: 54, justifyContent: 'center', marginTop: 24 },
  primaryText: { color: palette.onPrimary, fontSize: 16, fontWeight: '800' },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 15, lineHeight: 22, marginTop: 10, textAlign: 'center' },
  title: { color: palette.onSurface, fontSize: 28, fontWeight: '800', letterSpacing: -0.5, textAlign: 'center' },
});
