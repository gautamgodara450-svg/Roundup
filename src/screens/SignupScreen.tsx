import React, { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TextInput as PaperTextInput } from 'react-native-paper';
import { createAccountWithEmail } from '../services/appwriteAuth';
import { createAppwriteProfile, isUsernameAvailable } from '../services/appwriteProfile';
import { useAppActions } from '../context/AppDataContext';
import { setPushNavigationEnabled } from '../navigation/navigationRef';
import PasswordField from '../components/PasswordField';
import Radius from '../theme/radius';
import MotionPressable from '../components/MotionPressable';
import RoundupLoader from '../components/RoundupLoader';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function SignupScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [pendingUserId, setPendingUserId] = useState('');
  const createInFlightRef = useRef(false);
  const { reloadSocialData, resetAppData } = useAppActions();

  const createProfile = async () => {
    if (createInFlightRef.current) return;
    const normalizedUsername = username.trim().toLowerCase();
    if (name.trim().length < 2) return Alert.alert('Enter your full name');
    if (!/^[a-z0-9._]{3,32}$/.test(normalizedUsername)) {
      return Alert.alert('Username must be 3–32 characters and contain only letters, numbers, dots, or underscores.');
    }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return Alert.alert('Enter a valid email address');
    if (password.length < 8) return Alert.alert('Password must be at least 8 characters');

    try {
      createInFlightRef.current = true;
      setCreating(true);
      let userId = pendingUserId;
      if (!userId) {
        const user = await createAccountWithEmail({ name, email, password });
        userId = user.$id;
        setPendingUserId(userId);
      }
      if (!(await isUsernameAvailable(normalizedUsername, userId))) {
        throw new Error('This username is already taken. Try another one.');
      }
      await createAppwriteProfile({ userId, name, username: normalizedUsername });
      // The provider can still hold the prior signed-out user's state. Reload
      // it before entering tabs so the new account is visible immediately.
      resetAppData();
      await reloadSocialData();
      navigation.reset({ index: 1, routes: [{ name: 'MainTabs' }, { name: 'AppearanceSetup', params: { userId } }] });
      setPushNavigationEnabled(true);
    } catch (error) {
      Alert.alert(
        'Unable to create account',
        error instanceof Error ? error.message : 'Please try again.',
      );
    } finally {
      createInFlightRef.current = false;
      setCreating(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={styles.keyboardView} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.content} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Create account</Text>
          <Text style={styles.subtitle}>Your profile can be updated anytime.</Text>

          <PaperTextInput accessibilityLabel="Full name" activeOutlineColor={palette.primary} autoCapitalize="words" label="Full name" mode="outlined" outlineColor={palette.outline} outlineStyle={styles.fieldOutline} style={styles.input} value={name} onChangeText={setName} maxLength={80} textContentType="name" />

          <PaperTextInput accessibilityHint="Use 3 to 32 characters: letters, numbers, dots, or underscores" accessibilityLabel="Username" activeOutlineColor={palette.primary} autoCorrect={false} label="Username" left={<PaperTextInput.Affix text="@" />} mode="outlined" outlineColor={palette.outline} outlineStyle={styles.fieldOutline} style={styles.input} value={username} onChangeText={text => setUsername(text.replace(/[^a-zA-Z0-9._]/g, ''))} autoCapitalize="none" maxLength={32} />

          <PaperTextInput accessibilityLabel="Email address" activeOutlineColor={palette.primary} label="Email" mode="outlined" outlineColor={palette.outline} outlineStyle={styles.fieldOutline} style={styles.input} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" />

          <PasswordField accessibilityLabel="Password" label="Password" style={styles.passwordInput} value={password} onChangeText={setPassword} placeholder="At least 8 characters" placeholderTextColor={palette.onSurfaceVariant} returnKeyType="done" textContentType="newPassword" onSubmitEditing={createProfile} />

          <MotionPressable accessibilityRole="button" accessibilityState={{ busy: creating, disabled: creating }} style={[styles.button, creating && styles.buttonDisabled]} disabled={creating} onPress={createProfile}>
            {creating
              ? <RoundupLoader inline label={pendingUserId ? 'Completing profile...' : 'Creating account...'} size="small" tone="dark" />
              : <Text style={styles.buttonText}>{pendingUserId ? 'Complete profile' : 'Create account'}</Text>}
          </MotionPressable>
          <Text style={styles.legalText}>
            By creating an account, you agree to Roundup&apos;s{' '}
            <Text accessibilityRole="link" onPress={() => navigation.navigate('Terms')} style={styles.legalLink}>Terms</Text>
            {' '}and acknowledge the{' '}
            <Text accessibilityRole="link" onPress={() => navigation.navigate('PrivacyPolicy')} style={styles.legalLink}>Privacy Policy</Text>.
          </Text>
          <MotionPressable
            accessibilityLabel="Sign in instead"
            accessibilityRole="button"
            accessibilityState={{ disabled: creating }}
            onPress={() => navigation.goBack()}
            disabled={creating}>
            <Text style={styles.link}>Already have an account? Sign in</Text>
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
  subtitle: { color: palette.onSurfaceVariant, fontSize: 15, marginTop: 8, marginBottom: 24 },
  input: { backgroundColor: palette.elevation.level1, marginTop: 12, minHeight: 56 },
  fieldOutline: { borderRadius: 16 },
  passwordInput: { marginTop: 12 },
  button: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: Radius.xl, height: 54, justifyContent: 'center', marginTop: 30 },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: palette.onPrimary, fontSize: 17, fontWeight: '700' },
  link: { color: palette.primary, fontSize: 15, fontWeight: '600', marginTop: 24, textAlign: 'center' },
  legalLink: { color: palette.primary, fontWeight: '700' },
  legalText: { color: palette.onSurfaceVariant, fontSize: 12, lineHeight: 18, marginTop: 16, textAlign: 'center' },
});
