import React, { useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { Alert, KeyboardAvoidingView, Platform, StyleSheet, ScrollView } from 'react-native';
import { Text } from '../components/AppText';
import AuthCatDecoration from '../components/AuthCatDecoration';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TextInput as PaperTextInput } from 'react-native-paper';
import { getCurrentAppwriteUser, signInWithEmail } from '../services/appwriteAuth';
import { useAppActions } from '../context/AppDataContext';
import { setPushNavigationEnabled } from '../navigation/navigationRef';
import { loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import PasswordField from '../components/PasswordField';
import RoundupLoader from '../components/RoundupLoader';
import Radius from '../theme/radius';
import MotionPressable from '../components/MotionPressable';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function LoginScreen() {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const navigation = useNavigation<any>();
  const { reloadSocialData, resetAppData } = useAppActions();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const signInInFlightRef = useRef(false);

  const handleSignIn = async () => {
    if (signInInFlightRef.current) return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      Alert.alert('Enter a valid email address');
      return;
    }
    if (password.length < 8) {
      Alert.alert('Password must be at least 8 characters');
      return;
    }

    try {
      signInInFlightRef.current = true;
      setLoading(true);
      resetAppData();
      await signInWithEmail(email, password);
      const signedInUser = await getCurrentAppwriteUser();
      if (signedInUser.email.toLowerCase() !== email.trim().toLowerCase()) {
        throw new Error('The account session did not change. Please try again.');
      }
      const social = await loadProfileIdentitiesForUsers([signedInUser.$id]);
      if (!social.profiles.some(profile => profile.$id === signedInUser.$id)) {
        navigation.reset({
          index: 0,
          routes: [{ name: 'CompleteProfile', params: { email: signedInUser.email, name: signedInUser.name } }],
        });
        return;
      }
      await reloadSocialData();
      navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
      setPushNavigationEnabled(true);
    } catch (error) {
      Alert.alert(
        'Sign in failed',
        error instanceof Error ? error.message : 'Please check your details and try again.',
      );
    } finally {
      signInInFlightRef.current = false;
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <AuthCatDecoration />
      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <Text style={styles.title}>Welcome</Text>
          <Text style={styles.subtitle}>Sign in to continue to Roundup</Text>

          <PaperTextInput
            accessibilityLabel="Email address"
            activeOutlineColor={palette.primary}
            label="Email"
            mode="outlined"
            outlineColor={palette.outline}
            outlineStyle={styles.fieldOutline}
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="emailAddress"
          />

          <PasswordField
            accessibilityLabel="Password"
            label="Password"
            style={styles.passwordInput}
            value={password}
            onChangeText={setPassword}
            placeholder="At least 8 characters"
            placeholderTextColor={palette.onSurfaceVariant}
            returnKeyType="done"
            textContentType="password"
            onSubmitEditing={handleSignIn}
          />

          <MotionPressable
            accessibilityLabel="Forgot password"
            accessibilityRole="button"
            accessibilityState={{ disabled: loading }}
            disabled={loading}
            onPress={() => navigation.navigate('ForgotPassword')}
            style={styles.forgotButton}>
            <Text style={styles.forgotText}>Forgot password?</Text>
          </MotionPressable>

          <MotionPressable
            accessibilityRole="button"
            accessibilityState={{ busy: loading, disabled: loading }}
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleSignIn}
            disabled={loading}>
            {loading
              ? <RoundupLoader inline label="Signing in..." size="small" tone="dark" />
              : <Text style={styles.buttonText}>Sign in</Text>}
          </MotionPressable>

          <MotionPressable accessibilityLabel="Create an account" accessibilityRole="button" accessibilityState={{ disabled: loading }} onPress={() => navigation.navigate('Signup')} disabled={loading} pressedScale={0.98}>
            <Text style={styles.link}>New here? Create an account</Text>
          </MotionPressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  keyboardView: { flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: 180, paddingHorizontal: 24, paddingTop: 28 },
  title: { color: palette.onSurface, fontSize: 32, fontWeight: '700' },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 15, marginTop: 8, marginBottom: 36 },
  input: { backgroundColor: palette.elevation.level1, minHeight: 56, marginTop: 14 },
  fieldOutline: { borderRadius: 16 },
  passwordInput: { marginTop: 14 },
  button: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: Radius.xl, height: 54, justifyContent: 'center', marginTop: 14 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: palette.onPrimary, fontSize: 17, fontWeight: '700' },
  forgotButton: { alignSelf: 'flex-end', paddingVertical: 10 },
  forgotText: { color: palette.primary, fontSize: 14, fontWeight: '700' },
  link: { color: palette.primary, fontSize: 15, fontWeight: '600', marginTop: 24, textAlign: 'center' },
});
