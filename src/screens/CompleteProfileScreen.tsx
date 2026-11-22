import React, { useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TextInput as PaperTextInput } from 'react-native-paper';

import CatAvatar from '../components/CatAvatar';
import { useAppActions } from '../context/AppDataContext';
import { getCurrentAppwriteUser, signOut } from '../services/appwriteAuth';
import { createAppwriteProfile, isUsernameAvailable } from '../services/appwriteProfile';
import { setPushNavigationEnabled } from '../navigation/navigationRef';
import RoundupLoader from '../components/RoundupLoader';
import Radius from '../theme/radius';
import MotionPressable from '../components/MotionPressable';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export default function CompleteProfileScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [name, setName] = useState(String(route?.params?.name || ''));
  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const actionInFlightRef = useRef(false);
  const { reloadSocialData, resetAppData } = useAppActions();

  const completeProfile = async () => {
    if (actionInFlightRef.current) return;
    const normalizedName = name.trim();
    const normalizedUsername = username.trim().toLowerCase();
    if (normalizedName.length < 2) {
      Alert.alert('Enter your full name');
      return;
    }
    if (!/^[a-z0-9._]{3,32}$/.test(normalizedUsername)) {
      Alert.alert('Username must be 3–32 characters and contain only letters, numbers, dots, or underscores.');
      return;
    }
    actionInFlightRef.current = true;
    setSaving(true);
    try {
      const user = await getCurrentAppwriteUser();
      if (!(await isUsernameAvailable(normalizedUsername, user.$id))) {
        throw new Error('This username is already taken. Try another one.');
      }
      await createAppwriteProfile({ userId: user.$id, name: normalizedName, username: normalizedUsername });
      resetAppData();
      await reloadSocialData();
      navigation.reset({ index: 1, routes: [{ name: 'MainTabs' }, { name: 'AppearanceSetup', params: { userId: user.$id } }] });
      setPushNavigationEnabled(true);
    } catch (error) {
      Alert.alert(
        'Could not complete profile',
        error instanceof Error ? error.message : 'Check your connection and try again.',
      );
    } finally {
      actionInFlightRef.current = false;
      setSaving(false);
    }
  };

  const useAnotherAccount = async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setSaving(true);
    try {
      await signOut().catch(() => undefined);
      resetAppData();
      navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
    } finally {
      actionInFlightRef.current = false;
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={styles.keyboardView} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          <View style={styles.avatarShell}>
            <CatAvatar seed={username || name || route?.params?.email || 'roundup'} size={76} />
          </View>
          <Text style={styles.title}>Finish your profile</Text>
          <Text style={styles.subtitle}>Choose how people will find and recognise you on Roundup.</Text>

          <PaperTextInput
            accessibilityLabel="Full name"
            activeOutlineColor={palette.primary}
            autoCapitalize="words"
            autoComplete="name"
            label="Full name"
            maxLength={80}
            mode="outlined"
            onChangeText={setName}
            outlineColor={palette.outline}
            outlineStyle={styles.fieldOutline}
            style={styles.input}
            value={name}
          />

          <PaperTextInput
              accessibilityLabel="Username"
              accessibilityHint="Use 3 to 32 characters: letters, numbers, dots, or underscores"
              activeOutlineColor={palette.primary}
              autoCapitalize="none"
              autoComplete="username"
              autoCorrect={false}
              label="Username"
              left={<PaperTextInput.Affix text="@" />}
              maxLength={32}
              mode="outlined"
              onChangeText={value => setUsername(value.replace(/[^a-zA-Z0-9._]/g, ''))}
              onSubmitEditing={completeProfile}
              outlineColor={palette.outline}
              outlineStyle={styles.fieldOutline}
              returnKeyType="done"
              style={styles.input}
              value={username}
            />

          <MotionPressable
            accessibilityLabel={saving ? 'Saving profile' : 'Finish profile'}
            accessibilityRole="button"
            accessibilityState={{ busy: saving, disabled: saving }}
            disabled={saving}
            onPress={completeProfile}
            style={[styles.primaryButton, saving && styles.disabled]}>
            {saving
              ? <RoundupLoader inline label="Saving profile..." size="small" tone="dark" />
              : <Text style={styles.primaryText}>Continue</Text>}
          </MotionPressable>

          <MotionPressable
            accessibilityLabel="Use another account"
            accessibilityRole="button"
            accessibilityState={{ disabled: saving }}
            disabled={saving}
            onPress={useAnotherAccount}>
            <Text style={styles.secondaryText}>Use another account</Text>
          </MotionPressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  avatarShell: { alignItems: 'center', alignSelf: 'center', backgroundColor: palette.primaryContainer, borderRadius: Radius.round, height: 96, justifyContent: 'center', marginBottom: 22, width: 96 },
  container: { backgroundColor: palette.background, flex: 1 },
  content: { flexGrow: 1, justifyContent: 'center', paddingBottom: 120, paddingHorizontal: 24, paddingTop: 32 },
  disabled: { opacity: 0.55 },
  input: { backgroundColor: palette.elevation.level1, marginTop: 18, minHeight: 56 },
  fieldOutline: { borderRadius: 16 },
  keyboardView: { flex: 1 },
  primaryButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: Radius.xl, height: 54, justifyContent: 'center', marginTop: 30 },
  primaryText: { color: palette.onPrimary, fontSize: 17, fontWeight: '800' },
  secondaryText: { color: palette.onSurfaceVariant, fontSize: 14, fontWeight: '700', marginTop: 22, textAlign: 'center' },
  subtitle: { color: palette.onSurfaceVariant, fontSize: 15, lineHeight: 21, marginTop: 9, textAlign: 'center' },
  title: { color: palette.onSurface, fontSize: 28, fontWeight: '800', textAlign: 'center' },
});
