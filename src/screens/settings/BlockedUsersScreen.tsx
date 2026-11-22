import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, FlatList, Image, Alert, RefreshControl, DeviceEventEmitter } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import CatAvatar from '../../components/CatAvatar';
import RoundupLoader from '../../components/RoundupLoader';
import NearbyEmptyCat from '../../components/NearbyEmptyCat';
import ScreenHeader from '../../components/ScreenHeader';
import { listBlockedUsers, unblockUser as removeBlockedUser, type BlockedUser } from '../../services/appwriteSafety';
import { getAuthGeneration } from '../../services/appwriteAuth';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function BlockedUsersScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [removingId, setRemovingId] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const requestId = useRef(0);

  const loadBlockedUsers = useCallback(async () => {
    const generation = getAuthGeneration();
    const request = ++requestId.current;
    const current = () => generation === getAuthGeneration() && request === requestId.current;
    setError(false);
    try {
      const users = await listBlockedUsers();
      if (current()) setBlockedUsers(users);
    } catch {
      if (current()) setError(true);
    } finally {
      if (current()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBlockedUsers();
    const clear = (event?: { signedIn?: boolean }) => {
      requestId.current += 1;
      setBlockedUsers([]);
      setRemovingId(undefined);
      setLoading(true);
      setError(false);
      if (event?.signedIn) loadBlockedUsers();
    };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', clear);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', clear);
    return () => { requestId.current += 1; changed.remove(); expired.remove(); };
  }, [loadBlockedUsers]);

  const unblockUser = (id: string) => {

    Alert.alert(
      'Unblock User',
      'Are you sure you want to unblock this user?',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Unblock',
          onPress: async () => {
            const generation = getAuthGeneration();
            setRemovingId(id);
            try {
              await removeBlockedUser(id);
              if (generation === getAuthGeneration()) setBlockedUsers(prev => prev.filter(user => user.blockId !== id));
            } catch {
              if (generation === getAuthGeneration()) Alert.alert('Could not unblock user', 'Please check your connection and try again.');
            } finally {
              if (generation === getAuthGeneration()) setRemovingId(undefined);
            }
          },
        },
      ],
    );

  };

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader onBack={() => navigation.goBack()} title="Blocked Users" />
            {loading ? (
        <View style={styles.emptyContainer}>
          <RoundupLoader label="Loading blocked accounts..." size="medium" />
        </View>
      ) : blockedUsers.length === 0 ? (

        <View style={styles.emptyContainer}>

          {!error && <NearbyEmptyCat activity="lock" />}

          <Text style={styles.emptyTitle}>
            {error ? 'Unable to load blocked users' : 'No blocked users'}
          </Text>

          <Text style={styles.emptySubtitle}>
            {error ? 'Could not load your blocked accounts.' : 'Accounts you block will appear here.'}
          </Text>

          {error ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => {
                setLoading(true);
                loadBlockedUsers();
              }}
              style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          ) : null}

        </View>

      ) : (

        <FlatList
          data={blockedUsers}
          ListHeaderComponent={error ? <TouchableOpacity accessibilityRole="button" onPress={loadBlockedUsers}><Text style={styles.emptySubtitle}>Could not refresh blocked accounts. Tap to retry.</Text></TouchableOpacity> : null}
          keyExtractor={(item) => item.id}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={7}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContainer}
          refreshControl={<RefreshControl
            colors={[palette.primary]}
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadBlockedUsers().finally(() => setRefreshing(false));
            }}
          />}
          renderItem={({ item }) => (

            <View style={styles.userCard}>

              <View style={styles.userInfo}>

                {item.image ? <Image source={{ uri: item.image }} style={styles.avatar} /> : <CatAvatar seed={item.id} size={52} />}

                <View style={styles.textContainer}>

                  <Text style={styles.name}>
                    {item.name}
                  </Text>

                  <Text style={styles.username}>
                    {item.username}
                  </Text>

                </View>

              </View>

              <TouchableOpacity
                accessibilityLabel={removingId === item.blockId ? `Unblocking ${item.name}` : `Unblock ${item.name}`}
                accessibilityRole="button"
                accessibilityState={{ busy: removingId === item.blockId, disabled: removingId === item.blockId }}
                style={styles.unblockButton}
                disabled={removingId === item.blockId}
                onPress={() => unblockUser(item.blockId)}>

                <Text style={styles.unblockText}>
                  {removingId === item.blockId ? 'Removing…' : 'Unblock'}
                </Text>

              </TouchableOpacity>

            </View>

          )}
        />

      )}

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  listContainer: {
    padding: 16,
    paddingBottom: 30,
  },
  retryButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 16, paddingHorizontal: 17, paddingVertical: 10 },
  retryText: { color: palette.onPrimary, fontSize: 13, fontWeight: '800' },

  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 14,

  },

  userInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },

  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    marginRight: 14,
  },

  textContainer: {
    flex: 1,
  },

  name: {
    fontSize: 16,
    fontWeight: '700',
    color: palette.onSurface,
  },

  username: {
    marginTop: 4,
    fontSize: 14,
    color: palette.onSurfaceVariant,
  },

  unblockButton: {
    backgroundColor: palette.primary,

    paddingHorizontal: 18,
    paddingVertical: 10,

    borderRadius: 999,
  },

  unblockText: {
    color: palette.onPrimary,
    fontSize: 14,
    fontWeight: '700',
  },

  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
  },

  emptyTitle: {
    marginTop: 18,
    fontSize: 22,
    fontWeight: '700',
    color: palette.onSurface,
  },

  emptySubtitle: {
    marginTop: 8,
    fontSize: 15,
    color: palette.onSurfaceVariant,
    textAlign: 'center',
    lineHeight: 22,
  },

});
