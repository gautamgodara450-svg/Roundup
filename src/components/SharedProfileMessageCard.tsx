import React, { useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity, View, type GestureResponderEvent } from 'react-native';
import { Text } from './AppText';
import CircularAvatar from './CircularAvatar';
import { getCachedProfile, loadProfileIdentitiesForUsers, type AppwriteProfileRow } from '../services/appwriteSocial';
import { subscribeToProfileRows } from '../services/appwriteRealtime';
import { getAuthGeneration } from '../services/appwriteAuth';
import { useAppearance } from '../context/AppearanceContext';

export default function SharedProfileMessageCard({ userId, onOpen, onLongPress }: {
  userId: string; onOpen: () => void; onLongPress: (event: GestureResponderEvent) => void;
}) {
  const { theme: { colors } } = useAppearance();
  const [loadedProfile, setProfile] = useState<AppwriteProfileRow | undefined>(() => getCachedProfile(userId));
  const profile = loadedProfile?.$id === userId ? loadedProfile : undefined;
  const [unavailableUserId, setUnavailableUserId] = useState<string | null>(null);
  const unavailable = unavailableUserId === userId;
  useEffect(() => {
    let active = true;
    let realtimeRevision = 0;
    const generation = getAuthGeneration();
    const current = () => active && generation === getAuthGeneration();
    setProfile(getCachedProfile(userId));
    setUnavailableUserId(null);
    loadProfileIdentitiesForUsers([userId]).then(result => {
      if (!current() || realtimeRevision !== 0) return;
      const row = result.profiles.find(item => item.$id === userId);
      setProfile(row);
      setUnavailableUserId(row ? null : userId);
    }).catch(() => { /* The stable link remains usable during a network failure. */ });
    const unsubscribe = subscribeToProfileRows([userId], row => {
      if (current()) { realtimeRevision += 1; setProfile(row); setUnavailableUserId(null); }
    });
    return () => { active = false; unsubscribe(); };
  }, [userId]);
  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={unavailable ? 'Profile unavailable' : `Open ${profile?.username || profile?.name || 'shared profile'}`}
    onPress={onOpen}
    onLongPress={onLongPress}
    delayLongPress={420}
    activeOpacity={0.8}
    style={[styles.card, { backgroundColor: colors.elevation.level2 }]}>
    <CircularAvatar uri={profile?.avatarUrl} name={profile?.name || ''} size={54} />
    <View style={styles.identity}>
      <Text numberOfLines={1} style={[styles.name, { color: colors.onSurface }]}>{unavailable ? 'Profile unavailable' : profile?.name || profile?.username || 'Roundup profile'}</Text>
      {!!profile?.username && <Text numberOfLines={1} style={[styles.username, { color: colors.onSurfaceVariant }]}>@{profile.username.replace(/^@/, '')}</Text>}
      {!unavailable && <Text style={[styles.action, { color: colors.onSurfaceVariant }]}>View profile</Text>}
    </View>
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  card: { width: 238, maxWidth: '100%', borderRadius: 18, padding: 13, flexDirection: 'row', alignItems: 'center', gap: 12 },
  identity: { flex: 1 },
  name: { fontSize: 15, fontWeight: '700' },
  username: { fontSize: 12, marginTop: 3 },
  action: { fontSize: 11, marginTop: 7 },
});
