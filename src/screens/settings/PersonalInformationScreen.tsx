import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AtSign, ChevronRight, Mail, UserRound } from 'lucide-react-native';

import RoundupLoader from '../../components/RoundupLoader';
import ScreenHeader from '../../components/ScreenHeader';
import { getAuthGeneration, getCurrentAppwriteUser } from '../../services/appwriteAuth';
import { loadProfileIdentitiesForUsers } from '../../services/appwriteSocial';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

type PersonalInformation = {
  email: string;
  name: string;
  username: string;
};

export default function PersonalInformationScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [information, setInformation] = useState<PersonalInformation>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const requestId = useRef(0);

  const loadInformation = useCallback(async () => {
    const generation = getAuthGeneration();
    const request = ++requestId.current;
    const current = () => generation === getAuthGeneration() && request === requestId.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const user = await getCurrentAppwriteUser();
      if (!current()) return;
      const social = await loadProfileIdentitiesForUsers([user.$id]);
      if (!current()) return;
      const profile = social.profiles.find(item => item.$id === user.$id);
      setInformation({
        email: user.email,
        name: profile?.name || user.name || 'Roundup member',
        username: profile?.username ? `@${profile.username.replace(/^@/, '')}` : 'Not set',
      });
    } catch {
      if (current()) setLoadFailed(true);
    } finally {
      if (current()) setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    loadInformation();
  }, [loadInformation]));

  useEffect(() => {
    const reset = (event?: { signedIn?: boolean }) => {
      requestId.current += 1;
      setInformation(undefined);
      setLoading(true);
      setLoadFailed(false);
      if (event?.signedIn) loadInformation();
    };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', reset);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', reset);
    return () => { requestId.current += 1; changed.remove(); expired.remove(); };
  }, [loadInformation]);

  const editableRows = [
    { icon: UserRound, label: 'Name', value: information?.name || '' },
    { icon: AtSign, label: 'Username', value: information?.username || '' },
  ];

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.container}>
      <ScreenHeader onBack={() => navigation.goBack()} title="Personal information" />

      {loading ? <RoundupLoader size="large" style={styles.loader} /> : loadFailed ? (
        <View style={styles.messageState}>
          <Text style={styles.messageTitle}>Could not load your information</Text>
          <Text style={styles.messageText}>Check your connection and try again.</Text>
          <TouchableOpacity accessibilityRole="button" onPress={loadInformation} style={styles.retryButton}>
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.content}>
          <Text style={styles.sectionLabel}>PROFILE</Text>
          <View style={styles.card}>
            {editableRows.map((item, index) => {
              const Icon = item.icon;
              return (
                <TouchableOpacity
                  accessibilityHint="Opens Edit profile"
                  accessibilityLabel={`Edit ${item.label}`}
                  accessibilityRole="button"
                  activeOpacity={0.72}
                  key={item.label}
                  onPress={() => navigation.navigate('EditProfile')}
                  style={[styles.row, index > 0 && styles.rowDivider]}>
                  <View style={styles.iconWell}><Icon color={palette.onSurface} size={19} strokeWidth={2} /></View>
                  <View style={styles.rowCopy}>
                    <Text style={styles.rowLabel}>{item.label}</Text>
                    <Text numberOfLines={1} style={styles.rowValue}>{item.value}</Text>
                  </View>
                  <ChevronRight color={palette.onSurfaceVariant} size={19} />
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={styles.sectionLabel}>ACCOUNT</Text>
          <View style={styles.card}>
            <View accessibilityLabel={`Email ${information?.email || ''}`} style={styles.row}>
              <View style={styles.iconWell}><Mail color={palette.onSurface} size={19} strokeWidth={2} /></View>
              <View style={styles.rowCopy}>
                <Text style={styles.rowLabel}>Email</Text>
                <Text numberOfLines={1} style={styles.rowValue}>{information?.email}</Text>
              </View>
            </View>
          </View>
          <Text style={styles.footnote}>Your email is private and is never shown on your public profile.</Text>
        </View>
      )}
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  card: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth },
  container: { backgroundColor: palette.background, flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 20 },
  footnote: { color: palette.onSurfaceVariant, fontSize: 12, lineHeight: 18, marginHorizontal: 4, marginTop: 9 },
  iconWell: { alignItems: 'center', height: 38, justifyContent: 'center', width: 38 },
  loader: { marginTop: 72 },
  messageState: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 28 },
  messageText: { color: palette.onSurfaceVariant, fontSize: 14, marginTop: 6, textAlign: 'center' },
  messageTitle: { color: palette.onSurface, fontSize: 17, fontWeight: '800', textAlign: 'center' },
  retryButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 18, paddingHorizontal: 18, paddingVertical: 11 },
  retryText: { color: palette.onPrimary, fontSize: 14, fontWeight: '800' },
  row: { alignItems: 'center', flexDirection: 'row', minHeight: 72, paddingHorizontal: 14 },
  rowCopy: { flex: 1, marginHorizontal: 12 },
  rowDivider: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth },
  rowLabel: { color: palette.onSurfaceVariant, fontSize: 12, fontWeight: '600' },
  rowValue: { color: palette.onSurface, fontSize: 15, fontWeight: '700', marginTop: 3 },
  sectionLabel: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginBottom: 8, marginLeft: 4, marginTop: 12 },
});
