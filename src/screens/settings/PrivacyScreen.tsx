import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, Alert, TouchableOpacity, DeviceEventEmitter } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  Lock,
  MessageCircle,
  MapPin,
  Shield,
} from 'lucide-react-native';
import { getUserSettings, saveUserSettings, type UserSettings } from '../../services/appwriteUserSettings';
import { syncOwnedPostPrivacy } from '../../services/appwriteContent';
import { getAuthGeneration, getCurrentAppwriteUser } from '../../services/appwriteAuth';
import { updateAppwriteProfile } from '../../services/appwriteSocial';
import ScreenHeader from '../../components/ScreenHeader';
import RoundupSwitch from '../../components/RoundupSwitch';
import RoundupLoader from '../../components/RoundupLoader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function PrivacyScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const [privateAccount, setPrivateAccount] = useState(false);
  const [allowMessages, setAllowMessages] = useState(true);
  const [showLocation, setShowLocation] = useState(false);
  const [savingKey, setSavingKey] = useState<keyof UserSettings>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const saveInFlight = useRef(false);
  const operationToken = useRef(0);
  const loadToken = useRef(0);

  useEffect(() => {
    const reset = (event?: { signedIn?: boolean }) => {
      operationToken.current += 1;
      loadToken.current += 1;
      saveInFlight.current = false;
      setSavingKey(undefined);
      setLoading(true);
      setLoadFailed(false);
      if (event?.signedIn) setReloadKey(value => value + 1);
    };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', reset);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', reset);
    return () => { operationToken.current += 1; loadToken.current += 1; changed.remove(); expired.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    const generation = getAuthGeneration();
    const token = ++loadToken.current;
    const current = () => active && generation === getAuthGeneration() && token === loadToken.current;
    setLoading(true);
    setLoadFailed(false);
    getUserSettings().then(settings => {
      if (!current()) return;
      setPrivateAccount(settings.privateAccount);
      setAllowMessages(settings.allowMessages);
      setShowLocation(settings.showLocation);
    }).catch(() => { if (current()) setLoadFailed(true); })
      .finally(() => { if (current()) setLoading(false); });
    return () => { active = false; };
  }, [reloadKey]);

  const savePrivacySetting = useCallback(async (
    key: keyof Pick<UserSettings, 'privateAccount' | 'allowMessages' | 'showLocation'>,
    value: boolean,
    setValue: (next: boolean) => void,
  ) => {
    if (saveInFlight.current) return;
    const generation = getAuthGeneration();
    const token = ++operationToken.current;
    const current = () => generation === getAuthGeneration() && token === operationToken.current;
    saveInFlight.current = true;
    const previousValue = !value;
    // Do not present an account as private until its post and media permissions
    // have also been updated successfully.
    if (key !== 'privateAccount') setValue(value);
    setSavingKey(key);
    let settingsSaved = false;
    try {
      await saveUserSettings({ [key]: value });
      settingsSaved = true;
      if (!current()) return;
      if (key === 'privateAccount') {
        const user = await getCurrentAppwriteUser();
        if (!current()) return;
        await updateAppwriteProfile(user.$id, { isPrivate: value });
        if (!current()) return;
        await syncOwnedPostPrivacy(value);
        if (!current()) return;
        setValue(value);
      }
    } catch {
      if (!current()) return;
      const rollback: Promise<unknown>[] = [];
      // A failed response does not prove the server rejected the write: the
      // request may have committed before the connection was lost.
      rollback.push(saveUserSettings({ [key]: previousValue }));
      if (key === 'privateAccount' && settingsSaved) {
        const user = await getCurrentAppwriteUser().catch(() => undefined);
        if (!current()) return;
        if (user) {
          rollback.push(updateAppwriteProfile(user.$id, { isPrivate: previousValue }));
        } else {
          rollback.push(Promise.reject(new Error('Could not verify account')));
        }
      }
      const results = await Promise.allSettled(rollback);
      if (!current()) return;
      // Media reconciliation reads current profile and post state. Complete
      // profile rollback first so it cannot inspect the failed target state.
      if (key === 'privateAccount' && settingsSaved) {
        const mediaResult = await Promise.allSettled([syncOwnedPostPrivacy(previousValue)]);
        results.push(...mediaResult);
        if (!current()) return;
      }
      // Even successful recovery responses cannot prove that a timed-out
      // server operation has stopped and will not complete after recovery.
      if (key === 'privateAccount' || !settingsSaved || results.some(result => result.status === 'rejected')) {
        setLoadFailed(true);
        Alert.alert('Privacy update unverified', 'The update or its recovery could not be confirmed. Check your connection before trying again.');
        return;
      }
      setValue(previousValue);
      Alert.alert('Could not save setting', 'Check your connection and try again.');
    } finally {
      if (current()) {
        saveInFlight.current = false;
        setSavingKey(undefined);
      }
    }
  }, []);

  const privacyOptions = [
    {
      title: 'Private Account',
      subtitle: 'Approved followers can see your posts. Previously issued video links may remain valid for up to an hour.',
      icon: Lock,
      value: privateAccount,
      onValueChange: (value: boolean) => savePrivacySetting('privateAccount', value, setPrivateAccount),
    },
    {
      title: 'Allow Direct Messages',
      subtitle: 'Anyone can send you a message.',
      icon: MessageCircle,
      value: allowMessages,
      onValueChange: (value: boolean) => savePrivacySetting('allowMessages', value, setAllowMessages),
    },
    {
      title: 'Show Nearby Location',
      subtitle: 'Let nearby people see your profile. You can still browse while hidden.',
      icon: MapPin,
      value: showLocation,
      onValueChange: (value: boolean) => savePrivacySetting('showLocation', value, setShowLocation),
    },
  ];

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<Shield size={21} color={palette.onSurface} />}
        title="Privacy"
      />

      {loading ? <RoundupLoader size="medium" style={styles.status} /> : loadFailed ? <View style={styles.status}>
        <Text style={{ color: palette.onSurface }}>Could not load privacy settings.</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => setReloadKey(value => value + 1)}><Text style={{ color: palette.onSurface, fontWeight: '700', marginTop: 12 }}>Try again</Text></TouchableOpacity>
      </View> : <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.section}>

          {privacyOptions.map((item, index) => {

            const Icon = item.icon;

            return (

              <View
                key={index}
                style={[
                  styles.row,
                  index !== privacyOptions.length - 1 &&
                    styles.borderBottom,
                ]}>

                <View style={styles.left}>

                  <View style={styles.iconContainer}>

                    <Icon
                      size={20}
                      color={palette.onSurface}
                    />

                  </View>

                  <View style={styles.textContainer}>

                    <Text style={styles.rowTitle}>
                      {item.title}
                    </Text>

                    <Text style={styles.rowSubtitle}>
                      {item.subtitle}
                    </Text>

                  </View>

                </View>

                <RoundupSwitch
                  accessibilityLabel={item.title}
                  accessibilityHint={item.subtitle}
                  value={item.value}
                  onValueChange={item.onValueChange}
                  disabled={Boolean(savingKey)}
                />

              </View>

            );

          })}

        </View>

      </ScrollView>}

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  status: { flex: 1, alignItems: 'center', justifyContent: 'center' }, container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  section: {
    marginTop: 8,
    marginHorizontal: 16,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingHorizontal: 16,
    paddingVertical: 15,
  },

  borderBottom: {
    borderBottomWidth: 0.5,
    borderBottomColor: palette.outlineVariant,
  },

  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 12,
  },

  iconContainer: {
    width: 36,
    height: 36,

    justifyContent: 'center',
    alignItems: 'center',

    marginRight: 12,
  },

  textContainer: {
    flex: 1,
  },

  rowTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: palette.onSurface,
    marginBottom: 4,
  },

  rowSubtitle: {
    fontSize: 13,
    color: palette.onSurfaceVariant,
    lineHeight: 18,
  },

});
