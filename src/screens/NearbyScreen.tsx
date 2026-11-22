import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, AppState, FlatList, KeyboardAvoidingView, Linking, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useScrollToTop } from '@react-navigation/native';
import useActiveTabRefresh from '../hooks/useActiveTabRefresh';
import useNavigationScrollMotion from '../hooks/useNavigationScrollMotion';
import { ArrowLeft, MapPin, MessageCircle } from 'lucide-react-native';
import TabSwipeNavigation from '../components/TabSwipeNavigation';
import RoundupLoader from '../components/RoundupLoader';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import CircularAvatar from '../components/CircularAvatar';
import InlineFollowButton from '../components/InlineFollowButton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import NearbyNowFeed from '../components/NearbyNowFeed';
import RoundupSwitch from '../components/RoundupSwitch';
import {
  hasForegroundLocationPermission,
  LocationPermissionDeniedError,
  LocationAccuracyError,
  NEARBY_RADIUS_METERS,
  type NearbyUser,
  requestForegroundLocationPermission,
} from '../services/nearby';
import {
  getAppwriteNearbyUsers,
  removeNearbyPresence,
  refreshNearbyUsers,
} from '../services/appwriteNearby';
import { getStoredUserSettings, saveUserSettings } from '../services/appwriteUserSettings';
import { Layout } from '../theme';
import { roundupLightTheme } from '../theme/material3';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { initialScrollVisibility, nextScrollVisibility } from '../utils/scrollVisibility';
import { nearbyLocationStatus, NEARBY_LAST_KNOWN_MS } from '../utils/nearbyLocationStatus';
import { startBackgroundNearbyPresence } from '../services/backgroundNearbyPresence';


type StatusAction = 'device-settings' | 'retry' | 'location' | undefined;
const DEFAULT_PEOPLE_CARD_COLOR = '#EEEEEE';

const NearbyAvatar = memo(function NearbyAvatarView({ uri, name }: { uri?: string; name: string }) {
  return <CircularAvatar uri={uri} name={name} />;
});

export default function NearbyScreen({ navigation }: any) {
  const { onOffset: updateNavigationOffset } = useNavigationScrollMotion('Nearby');
  const { paletteId, theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const insets = useSafeAreaInsets();
  const floatingTabsBottom = insets.bottom + Layout.bottomNavigationHeight + 9;
  const floatingTabsContentInset = floatingTabsBottom + 62;
  const [users, setUsers] = useState<NearbyUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState('Finding people near you…');
  const [statusAction, setStatusAction] = useState<StatusAction>();
  const [nearMeEnabled, setNearMeEnabled] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(false);
  useEffect(() => {
    if (nearMeEnabled) startBackgroundNearbyPresence(true).catch(() => undefined);
  }, [nearMeEnabled]);
  const [section, setSection] = useState<'people' | 'feed'>('people');
  const [tabsVisible, setTabsVisible] = useState(true);
  const tabsVisibleRef = useRef(true);
  const tabsReveal = useRef(new Animated.Value(1)).current;
  const tabsTranslateY = useMemo(() => tabsReveal.interpolate({
    inputRange: [0, 1], outputRange: [24, 0],
  }), [tabsReveal]);
  const scrollVisibility = useRef(initialScrollVisibility);
  useEffect(() => {
    Animated.timing(tabsReveal, {
      toValue: tabsVisible ? 1 : 0,
      duration: 170,
      useNativeDriver: true,
    }).start();
  }, [tabsReveal, tabsVisible]);
  useEffect(() => {
    scrollVisibility.current = initialScrollVisibility;
    tabsVisibleRef.current = true;
    setTabsVisible(true);
  }, [section]);
  const handleListScroll = useCallback((y: number) => {
    updateNavigationOffset(y);
    const nextState = nextScrollVisibility(scrollVisibility.current, y);
    scrollVisibility.current = nextState;
    const nextVisible = nextState.visible;
    if (nextVisible !== tabsVisibleRef.current) {
      tabsVisibleRef.current = nextVisible;
      setTabsVisible(nextVisible);
    }
  }, [updateNavigationOffset]);
  const handlePeopleScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    handleListScroll(event.nativeEvent.contentOffset.y);
  }, [handleListScroll]);
  const peopleListRef = useRef<FlatList<NearbyUser>>(null);
  const nowFeedListRef = useRef<FlatList<any>>(null);
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const tabScrollRef = useRef({
    scrollToTop: () => {
      const list = sectionRef.current === 'feed' ? nowFeedListRef.current : peopleListRef.current;
      list?.scrollToOffset({ offset: 0, animated: true });
    },
  });
  useScrollToTop(tabScrollRef);
  const [presenceRevision, setPresenceRevision] = useState(0);
  const [locationStatusTime, setLocationStatusTime] = useState(Date.now());
  const hasLoadedOnce = useRef(false);
  const nearbyRequestGeneration = useRef(0);
  const presenceRefreshPending = useRef(false);
  // GPS/focus refreshes and the People poll share one result ordering. A
  // slower, older read must never replace a newer visibility-filtered list.
  const peopleReadSequence = useRef(0);
  const locationAccessAvailable = useRef(false);
  const presenceRemovedAfterDenial = useRef(false);

  const loadNearbyUsers = useCallback(async (silentPermissionCheck = false) => {
    if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
    if (silentPermissionCheck && presenceRefreshPending.current) return;
    const requestGeneration = ++nearbyRequestGeneration.current;
    presenceRefreshPending.current = true;
    locationAccessAvailable.current = false;
    const isCurrentRequest = () => requestGeneration === nearbyRequestGeneration.current;
    const showPermissionDenied = async () => {
      peopleReadSequence.current += 1;
      locationAccessAvailable.current = false;
      let removalFailed = false;
      if (!presenceRemovedAfterDenial.current) {
        try {
          await removeNearbyPresence();
          presenceRemovedAfterDenial.current = true;
        } catch {
          removalFailed = true;
        }
      }
      if (!isCurrentRequest()) return;
      setUsers([]);
      setStatus(removalFailed
        ? 'Location is off. Your last nearby position may remain visible until it expires.'
        : 'Allow location access to use Nearby.');
      setStatusAction('device-settings');
    };
    try {
      setStatus('Requesting your location…');
      setStatusAction(undefined);
      // Visibility is not required to locate the viewer. Load the switch
      // state in parallel so a settings read cannot delay People/Now Feed.
      getStoredUserSettings()
        .then(privacySettings => {
          if (isCurrentRequest()) setNearMeEnabled(privacySettings?.showLocation === true);
        })
        .catch(() => undefined);
      // Timer/focus refreshes must not repeatedly raise Android's permission
      // dialog after the user has declined. A manual pull can ask again.
      const granted = silentPermissionCheck
        ? await hasForegroundLocationPermission()
        : await requestForegroundLocationPermission();
      if (!isCurrentRequest()) return;
      if (!granted) {
        await showPermissionDenied();
        return;
      }
      presenceRemovedAfterDenial.current = false;
      locationAccessAvailable.current = true;

      const readSequence = ++peopleReadSequence.current;
      const nearbyUsers = await refreshNearbyUsers(validatedUsers => {
        if (!isCurrentRequest() || readSequence !== peopleReadSequence.current) return;
        setUsers(validatedUsers);
        setPresenceRevision(current => current || 1);
        setLocationStatusTime(Date.now());
        setStatusAction(undefined);
        setLoading(false);
      });
      if (!isCurrentRequest() || readSequence !== peopleReadSequence.current) return;

      setPresenceRevision(current => current + 1);
      setUsers(nearbyUsers);
      setLocationStatusTime(Date.now());
      setStatusAction(undefined);
      setStatus(
        nearbyUsers.length
          ? `${nearbyUsers.length} people nearby`
          : 'No one is nearby right now.',
      );
    } catch (cause) {
      if (!isCurrentRequest()) return;
      if (__DEV__) console.warn('[Nearby refresh failed]', cause instanceof Error ? { name: cause.name, message: cause.message } : 'Unknown error');
      if (cause instanceof LocationPermissionDeniedError) {
        await showPermissionDenied();
        return;
      }
      if (cause instanceof LocationAccuracyError) {
        setStatus('Waiting for a precise location. Keep device location on; we will retry automatically.');
        setStatusAction('location');
        return;
      }
      // A temporary location/network error must not make every other person
      // disappear when this account changes only its own visibility.
      setLocationStatusTime(Date.now());
      setStatus('Could not refresh nearby people. We will try again automatically.');
      setStatusAction('retry');
    } finally {
      if (!isCurrentRequest()) return;
      presenceRefreshPending.current = false;
      hasLoadedOnce.current = true;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  useActiveTabRefresh(navigation, () => {
    setRefreshing(true);
    return loadNearbyUsers();
  });

  const setNearbyEnabled = useCallback(async (enabled: boolean) => {
    if (toggleBusy) return;
    setToggleBusy(true);
    setNearMeEnabled(enabled);
    try {
      await saveUserSettings({ showLocation: enabled });
      if (!enabled) setUsers(current => current.filter(user => !user.isSelf));
      // The presence row remains owner-only while hidden. Its coordinates
      // still let this account read People and Now Feed; the Function filters
      // hidden accounts out of everyone else's People results.
      await loadNearbyUsers();
    } catch (cause) {
      setNearMeEnabled(!enabled);
      Alert.alert('Could not update Near Me', cause instanceof Error ? cause.message : 'Please try again.');
    } finally {
      setToggleBusy(false);
    }
  }, [loadNearbyUsers, toggleBusy]);

  useFocusEffect(
    useCallback(() => {
      if (hasLoadedOnce.current) setRefreshing(true);
      else setLoading(true);
      loadNearbyUsers(hasLoadedOnce.current).catch(() => undefined);
      // Other people moving/hiding must update even while this viewer is stationary.
      // Presence rows are private: poll the permission-filtered Function, never
      // expose a global realtime stream of other users' coordinates.
      let peopleRefreshPending = false;
      const peopleRefreshTimer = setInterval(() => {
        if (peopleRefreshPending || presenceRefreshPending.current || !locationAccessAvailable.current || AppState.currentState !== 'active' || sectionRef.current !== 'people') return;
        peopleRefreshPending = true;
        const generation = nearbyRequestGeneration.current;
        const readSequence = ++peopleReadSequence.current;
        getAppwriteNearbyUsers().then(nearbyUsers => {
          if (generation !== nearbyRequestGeneration.current || readSequence !== peopleReadSequence.current) return;
          setUsers(nearbyUsers);
          setPresenceRevision(current => current || 1);
          setLocationStatusTime(Date.now());
          setStatusAction(undefined);
        }).catch(() => undefined).finally(() => { peopleRefreshPending = false; });
      }, 15_000);
      const refreshTimer = setInterval(() => {
        setLocationStatusTime(Date.now());
        loadNearbyUsers(true).catch(() => undefined);
      }, 60_000);
      const appStateSubscription = AppState.addEventListener('change', state => {
        if (state === 'active') loadNearbyUsers(true).catch(() => undefined);
      });
      return () => {
        clearInterval(refreshTimer);
        clearInterval(peopleRefreshTimer);
        appStateSubscription.remove();
        nearbyRequestGeneration.current += 1;
        presenceRefreshPending.current = false;
        peopleReadSequence.current += 1;
        locationAccessAvailable.current = false;
      };
    }, [loadNearbyUsers]),
  );

  const items = useMemo<NearbyUser[]>(() => {
    const eligible = users.filter(user => !user.locationUpdatedAt ||
      locationStatusTime - Date.parse(user.locationUpdatedAt) < NEARBY_LAST_KNOWN_MS);
    const closeFollowers = eligible.filter(
      user =>
        !user.isSelf && user.isFollower && user.distanceMeters <= NEARBY_RADIUS_METERS,
    );
    const nearby = eligible.filter(
      user => !closeFollowers.some(follower => follower.id === user.id),
    );

    return [...closeFollowers, ...nearby];
  }, [locationStatusTime, users]);

  const emptyTitle = statusAction === 'device-settings'
      ? 'Location access needed'
      : statusAction === 'location'
        ? 'Waiting for your location'
      : statusAction === 'retry'
        ? 'Nearby unavailable'
      : 'No people nearby';
  const emptyMessage = status;

  const renderItem = ({ item: user }: { item: NearbyUser }) => {
    const locationStatus = user.isSelf ? undefined : nearbyLocationStatus(user.locationUpdatedAt, locationStatusTime);
    return (
      <View style={styles.userCard}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={user.isSelf ? 'Open your profile' : `Open ${user.name}'s profile`}
          activeOpacity={0.7}
          style={styles.profileLink}
          onPress={() =>
            navigation.navigate(user.isSelf ? 'Profile' : 'OtherUserProfile', user.isSelf ? undefined : { uid: user.id })
          }>
          <NearbyAvatar uri={user.image} name={user.name} />
          <View style={styles.profileText}>
            <Text numberOfLines={1} style={styles.name}>{user.name}</Text>
            {locationStatus && <Text numberOfLines={1} style={styles.locationStatus}>{locationStatus}</Text>}
          </View>
          {user.isSelf && <View style={styles.selfPill}><Text style={styles.selfPillText}>You</Text></View>}
        </TouchableOpacity>
        {!user.isSelf && <View style={styles.actionRow}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Message ${user.name}`}
            hitSlop={4}
            style={styles.messageButton}
            onPress={() => navigation.navigate('Conversation', { uid: user.id })}>
            <MessageCircle size={19} color={palette.onSurface} />
          </TouchableOpacity>
          <InlineFollowButton userId={user.id} name={user.name} compact />
        </View>}
      </View>
    );
  };

  return (
    <TabSwipeNavigation activeTab="Nearby" navigation={navigation}>
    <KeyboardAvoidingView
      style={styles.keyboardAvoiding}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <SafeAreaView edges={['top']} style={styles.container}>
      <View style={styles.header}>
        {(navigation.getState?.()?.index ?? 0) > 0 ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Go back" onPress={() => navigation.goBack()} style={styles.backButton}>
          <ArrowLeft size={23} color={palette.onSurface} />
        </TouchableOpacity> : null}
        <Text style={styles.title}>{section === 'people' ? 'People' : 'Now Feed'}</Text>
      </View>

      {section === 'people' && <Pressable
        accessibilityLabel="Show or hide my profile nearby"
        accessibilityHint="Controls nearby visibility. Your last known location can remain visible for up to 24 hours while sharing is on."
        accessibilityRole="switch"
        accessibilityState={{ checked: nearMeEnabled, disabled: toggleBusy }}
        disabled={toggleBusy}
        onPress={() => setNearbyEnabled(!nearMeEnabled)}
        style={({ pressed }) => [styles.visibilityPill, pressed && styles.pillPressed, toggleBusy && styles.nearToggleBusy]}>
        <View style={styles.visibilityPillContent}>
          <Text style={styles.visibilityPillText}>Show / Hide my profile</Text>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none">
            <RoundupSwitch value={nearMeEnabled} disabled={toggleBusy} />
          </View>
        </View>
      </Pressable>}

      <View style={styles.content}>
      {statusAction === 'device-settings' && !loading ? (
        <View style={styles.centered}>
          <MapPin size={30} color={palette.onSurfaceVariant} />
          <Text style={styles.emptyTitle}>Location access needed</Text>
          <Text style={styles.emptyText}>{status}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Open device settings"
            style={styles.retryButton}
            onPress={() => Linking.openSettings().catch(() => Alert.alert('Unable to open settings', 'Allow location access for Roundup in device settings.'))}>
            <Text style={styles.retryText}>Open device settings</Text>
          </TouchableOpacity>
        </View>
      ) : section === 'feed' && presenceRevision === 0 && !loading ? (
        <View style={styles.centered}>
          <Text style={styles.emptyTitle}>{statusAction === 'location' ? 'Waiting for your location' : 'Now Feed unavailable'}</Text>
          <Text style={styles.emptyText}>{status}</Text>
        </View>
      ) : section === 'feed' ? (
        <NearbyNowFeed
          navigation={navigation}
          listRef={nowFeedListRef}
          refreshKey={presenceRevision}
          refreshNearby={() => loadNearbyUsers()}
          bottomContentInset={floatingTabsContentInset}
          onScrollY={handleListScroll}
        />
      ) : (
        <FlatList
          ref={peopleListRef}
          data={items}
          keyExtractor={user => user.id}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={7}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          renderItem={renderItem}
          onScroll={handlePeopleScroll}
          scrollEventThrottle={32}
          contentContainerStyle={[styles.listContent, { flexGrow: 1, paddingBottom: floatingTabsContentInset }]}
          ListEmptyComponent={(
            <View style={styles.centered}>
              {loading ? <RoundupLoader size="large" /> : <>
                {statusAction !== 'retry' && <NearbyEmptyCat />}
                <Text style={[styles.emptyTitle, styles.emptyOnlyTitle]}>{emptyTitle}</Text>
                {statusAction === 'retry' && <Text style={styles.emptyText}>{emptyMessage}</Text>}
              </>}
            </View>
          )}
          refreshControl={
            <MaterialRefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                loadNearbyUsers().catch(() => undefined);
              }}
            />
          }
        />
      )}
      </View>

      <Animated.View pointerEvents={tabsVisible ? 'box-none' : 'none'} style={[styles.tabsOverlay, { bottom: floatingTabsBottom, opacity: tabsReveal, transform: [{ translateY: tabsTranslateY }] }]}>
      <View style={styles.tabs}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'people' }}
          style={({ pressed }) => [styles.tab, section === 'people' && styles.tabActive, pressed && styles.pillPressed]}
          onPress={() => setSection('people')}>
          <Text style={[styles.tabText, section === 'people' && styles.tabTextActive]}>People</Text>
        </Pressable>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'feed' }}
          style={({ pressed }) => [styles.tab, section === 'feed' && styles.tabActive, pressed && styles.pillPressed]}
          onPress={() => setSection('feed')}>
          <Text style={[styles.tabText, section === 'feed' && styles.tabTextActive]}>Now Feed</Text>
        </Pressable>
      </View>
      </Animated.View>

    </SafeAreaView>
    </KeyboardAvoidingView>
    </TabSwipeNavigation>
  );
}

const createStyles = (palette: AppearanceColors, isDefault = false) => StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  content: { flex: 1 },
  keyboardAvoiding: { flex: 1 },
  header: {
    alignItems: 'center',
    backgroundColor: palette.background,
    flexDirection: 'row',
    height: 64,
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  title: { color: palette.onSurface, fontSize: roundupLightTheme.fonts.titleLarge.fontSize, fontWeight: '700', letterSpacing: roundupLightTheme.fonts.titleLarge.letterSpacing, lineHeight: roundupLightTheme.fonts.titleLarge.lineHeight },
  backButton: { position: 'absolute', left: 14, height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  visibilityPill: {
    alignSelf: 'center',
    backgroundColor: palette.surfaceVariant,
    borderRadius: 999,
    marginBottom: 8,
    maxWidth: '92%',
    overflow: 'hidden',
  },
  visibilityPillContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 2,
  },
  visibilityPillText: { color: palette.onSurface, fontSize: 13, fontWeight: '700' },
  pillPressed: { opacity: 0.78 },
  nearToggleBusy: { opacity: 0.55 },
  tabsOverlay: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 2,
  },
  tabs: {
    backgroundColor: palette.surface,
    borderRadius: 24,
    flexDirection: 'row',
    padding: 4,
    width: 240,
  },
  tab: {
    alignItems: 'center',
    borderRadius: 20,
    flex: 1,
    justifyContent: 'center',
    minHeight: 38,
    overflow: 'hidden',
  },
  tabActive: {
    backgroundColor: palette.primary,
  },
  tabText: { color: palette.onSurfaceVariant, fontSize: 14, fontWeight: '700' },
  tabTextActive: {
    color: palette.onPrimary,
  },
  listContent: { paddingBottom: 16 },
  userCard: {
    alignItems: 'center',
    backgroundColor: isDefault ? DEFAULT_PEOPLE_CARD_COLOR : palette.surface,
    borderRadius: 16,
    flexDirection: 'row',
    marginHorizontal: 18,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  profileLink: { alignItems: 'center', flex: 1, flexDirection: 'row', minWidth: 0 },
  profileText: { flex: 1, marginLeft: 12 },
  name: { color: palette.onSurface, fontSize: 16, fontWeight: '700' },
  locationStatus: { color: palette.onSurfaceVariant, fontSize: 11, marginTop: 3 },
  selfPill: { backgroundColor: palette.secondaryContainer, borderRadius: 999, marginLeft: 8, paddingHorizontal: 9, paddingVertical: 4 },
  selfPillText: { color: palette.onSecondaryContainer, fontSize: 11, fontWeight: '700' },
  actionRow: { alignItems: 'center', flexDirection: 'row', gap: 4, marginLeft: 8 },
  messageButton: { alignItems: 'center', borderRadius: 18, height: 34, justifyContent: 'center', width: 34 },
  centered: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 32 },
  emptyTitle: { color: palette.onSurface, fontSize: 17, fontWeight: '700', marginTop: 12 },
  emptyOnlyTitle: { marginTop: 12, textAlign: 'center' },
  emptyText: { color: palette.onSurfaceVariant, marginTop: 6, textAlign: 'center' },
  retryButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 18, paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { color: palette.onPrimary, fontWeight: '700' },
});
