import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, View, StyleSheet, TouchableOpacity, FlatList, Image, KeyboardAvoidingView, Platform, DeviceEventEmitter, Pressable } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { TouchableRipple } from 'react-native-paper';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';

import {
  Search,
  X,
} from 'lucide-react-native';

import Fonts from '../theme/fonts';
import Spacing from '../theme/spacing';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { useAppActions } from '../context/AppDataContext';
import RoundupLoader from '../components/RoundupLoader';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { listSocialConnectionsPage } from '../services/appwriteSocial';
import {
  cancelFollowRequest,
  createFollowRequest,
  decideFollowRequest,
  getIncomingFollowRequestFromRequester,
  listIncomingFollowRequestsWithProfilesPage,
  listPendingFollowRequestRecipientIds,
  type IncomingFollowRequest,
} from '../services/appwriteFollowRequests';
import CatAvatar from '../components/CatAvatar';
import ScreenHeader from '../components/ScreenHeader';
import { subscribeToProfileRows } from '../services/appwriteRealtime';
import { shouldSyncConnectionTab } from '../utils/profileState';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';

type ConnectionUser = {
  id: string;
  image: string;
  name: string;
  username: string;
  following: boolean;
  privateAccount: boolean;
  followRequested: boolean;
};

function FollowerAvatar({ uri, name }: { uri?: string; name: string }) {
  const { theme } = useAppearance();
  const styles = React.useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  if (uri && !failed) return <Image source={{ uri }} style={styles.avatar} onError={() => setFailed(true)} />;
  return <CatAvatar seed={name} size={56} />;
}

export default function FollowersScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const profileUserId = route?.params?.userId as string | undefined;
  const focusRequesterId = route?.params?.focusRequesterId as string | undefined;

  const [tab, setTab] = useState<'Followers' | 'Following'>(
    route?.params?.tab ?? 'Followers',
  );
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const [search, setSearch] = useState('');
  const searchInputRef = useRef<TextInput>(null);
  useInputFocusRecovery([searchInputRef], undefined, navigation);
  useEffect(() => {
    if (!focusRequesterId) return;
    setTab('Followers');
    setSearch('');
  }, [focusRequesterId]);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [users, setUsers] = useState<ConnectionUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [searchScanCursor, setSearchScanCursor] = useState<string>();
  const nextCursorRef = useRef<string | undefined>(undefined);
  const connectionRequestGeneration = useRef(0);
  const connectionPageLoading = useRef(false);
  const connectionPageRequestToken = useRef(0);
  const activeConnectionKeyRef = useRef('');
  const [updatingIds, setUpdatingIds] = useState<Set<string>>(() => new Set());
  const updatingIdsRef = useRef(new Set<string>());
  const [requests, setRequests] = useState<IncomingFollowRequest[]>([]);
  const orderedRequests = useMemo(() => focusRequesterId
    ? [...requests].sort((left, right) => Number(right.requesterId === focusRequesterId) - Number(left.requesterId === focusRequesterId))
    : requests, [focusRequesterId, requests]);
  const [updatingRequestIds, setUpdatingRequestIds] = useState<Set<string>>(() => new Set());
  const updatingRequestIdsRef = useRef(new Set<string>());
  const requestCursorRef = useRef<string | undefined>(undefined);
  const requestPageLoading = useRef(false);
  const [requestsHaveMore, setRequestsHaveMore] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string>();
  const { toggleFollowing } = useAppActions();
  const activeConnectionKey = `${profileUserId || 'me'}:${tab}:${debouncedSearch}`;
  activeConnectionKeyRef.current = activeConnectionKey;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const loadRequests = useCallback(async (reset: boolean) => {
    if (profileUserId || requestPageLoading.current || (!reset && !requestCursorRef.current)) return;
    requestPageLoading.current = true;
    try {
      const [page, focusedRequest] = await Promise.all([
        listIncomingFollowRequestsWithProfilesPage(reset ? undefined : requestCursorRef.current),
        reset && focusRequesterId
          ? getIncomingFollowRequestFromRequester(focusRequesterId).catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      const pageItems = focusedRequest
        ? [focusedRequest, ...page.items.filter(item => item.$id !== focusedRequest.$id)]
        : page.items;
      requestCursorRef.current = page.nextCursor;
      setRequestsHaveMore(Boolean(page.nextCursor));
      setRequests(current => reset
        ? pageItems
        : Array.from(new Map([...current, ...pageItems].map(item => [item.$id, item])).values()));
    } finally {
      requestPageLoading.current = false;
    }
  }, [focusRequesterId, profileUserId]);

  const loadConnections = useCallback(async (reset: boolean) => {
    if (!reset && (!nextCursorRef.current || connectionPageLoading.current)) return;
    const requestToken = ++connectionPageRequestToken.current;
    connectionPageLoading.current = true;
    const requestKey = `${profileUserId || 'me'}:${tab}:${debouncedSearch}`;
    const requestGeneration = reset
      ? ++connectionRequestGeneration.current
      : connectionRequestGeneration.current;
    if (reset) {
      setLoading(true);
      setLoadError(false);
    }
    try {
      const user = await getCurrentAppwriteUser();
      setCurrentUserId(user.$id);
      const targetUserId = profileUserId || user.$id;
      const page = await listSocialConnectionsPage(
        targetUserId,
        tab,
        reset ? undefined : nextCursorRef.current,
        20,
        debouncedSearch,
      );
      const pendingIds = await listPendingFollowRequestRecipientIds(
        page.items.filter(item => item.isPrivate && !item.following).map(item => item.$id),
      );
      if (
        requestGeneration !== connectionRequestGeneration.current ||
        requestKey !== activeConnectionKeyRef.current
      ) return;
      nextCursorRef.current = page.nextCursor;
      setSearchScanCursor(page.nextCursor);
      setHasMore(Boolean(page.nextCursor));
      setUsers(current => {
        const nextUsers = page.items.map(item => ({
          id: item.$id,
          image: item.avatarUrl || '',
          name: item.name || 'Roundup member',
          username: `@${item.username || 'roundup'}`,
          following: item.following,
          privateAccount: Boolean(item.isPrivate),
          followRequested: pendingIds.has(item.$id),
        }));
        if (reset) return nextUsers;
        return Array.from(new Map([...current, ...nextUsers].map(item => [item.id, item])).values());
      });
    } catch (error) {
      if (
        reset &&
        requestGeneration === connectionRequestGeneration.current &&
        requestKey === activeConnectionKeyRef.current
      ) setLoadError(true);
      throw error;
    } finally {
      if (requestToken === connectionPageRequestToken.current) {
        connectionPageLoading.current = false;
      }
      if (
        requestGeneration === connectionRequestGeneration.current &&
        requestKey === activeConnectionKeyRef.current
      ) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [debouncedSearch, profileUserId, tab]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadConnections(true).catch(() => {
        if (!active) return;
        setUsers([]);
        setLoading(false);
      });
      if (!profileUserId && !debouncedSearch) {
        loadRequests(true).catch(() => setRequests([]));
      }
      return () => { active = false; };
    }, [debouncedSearch, loadConnections, loadRequests, profileUserId]),
  );

  // The backend may scan a page with no name matches while more relationships
  // remain. Keep advancing the cursor until a result or the true end is found.
  useEffect(() => {
    if (!debouncedSearch || loading || users.length > 0 || !hasMore || !searchScanCursor) return;
    loadConnections(false).catch(() => setLoadError(true));
  }, [debouncedSearch, hasMore, loadConnections, loading, searchScanCursor, users.length]);

  useEffect(() => {
    if (profileUserId) return;
    const notificationSubscription = DeviceEventEmitter.addListener('roundup:notification-received', () => {
      loadRequests(true).catch(() => undefined);
    });
    const requestSubscription = DeviceEventEmitter.addListener('roundup:follow-request-updated', () => {
      loadRequests(true).catch(() => undefined);
    });
    return () => {
      notificationSubscription.remove();
      requestSubscription.remove();
    };
  }, [loadRequests, profileUserId]);

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('roundup:social-graph-updated', () => {
      loadConnections(true).catch(() => undefined);
    });
    return () => subscription.remove();
  }, [loadConnections]);

  const decideRequest = useCallback((requestId: string, approve: boolean) => {
    if (updatingRequestIdsRef.current.has(requestId)) return;
    const pendingRequest = requests.find(request => request.$id === requestId);
    const pendingIndex = requests.findIndex(request => request.$id === requestId);
    updatingRequestIdsRef.current.add(requestId);
    setUpdatingRequestIds(current => new Set(current).add(requestId));
    setRequests(current => current.filter(request => request.$id !== requestId));
    decideFollowRequest(requestId, approve)
      .then(() => {
        if (approve) loadConnections(true).catch(() => undefined);
      })
      .catch(error => {
        if (pendingRequest) {
          setRequests(current => {
            if (current.some(request => request.$id === requestId)) return current;
            const restored = [...current];
            restored.splice(Math.max(0, Math.min(pendingIndex, restored.length)), 0, pendingRequest);
            return restored;
          });
        }
        Alert.alert('Unable to update request', error instanceof Error ? error.message : 'Please try again.');
      })
      .finally(() => setUpdatingRequestIds(current => {
        updatingRequestIdsRef.current.delete(requestId);
        const next = new Set(current);
        next.delete(requestId);
        return next;
      }));
  }, [loadConnections, requests]);

  useEffect(() => {
    const requestedTab = route?.params?.tab;
    if (!shouldSyncConnectionTab(tabRef.current, requestedTab)) return;
    connectionRequestGeneration.current += 1;
    connectionPageRequestToken.current += 1;
    connectionPageLoading.current = false;
    nextCursorRef.current = undefined;
    setUsers([]);
    setLoading(true);
    setTab(requestedTab);
  }, [route?.params?.tab]);

  const filteredUsers = useMemo(() => {
    const term = search.trim().replace(/^@+/, '').toLowerCase();
    return users.filter(user =>
      user.name.toLowerCase().includes(term) ||
      user.username.toLowerCase().includes(term)
    );

  }, [users, search]);

  const selectTab = useCallback((nextTab: 'Followers' | 'Following') => {
    if (nextTab === tab) return;
    connectionRequestGeneration.current += 1;
    connectionPageRequestToken.current += 1;
    connectionPageLoading.current = false;
    nextCursorRef.current = undefined;
    setUsers([]);
    setLoading(true);
    setTab(nextTab);
  }, [tab]);

  const visibleProfileIds = useMemo(() => Array.from(new Set([
    ...users.map(user => user.id),
    ...requests.map(request => request.requesterId),
  ])).filter(Boolean).sort().join('|'), [requests, users]);

  useEffect(() => {
    if (!visibleProfileIds) return;
    return subscribeToProfileRows(visibleProfileIds.split('|'), incoming => {
      setUsers(current => current.map(user => user.id === incoming.$id ? {
        ...user,
        image: incoming.avatarUrl ?? user.image,
        name: incoming.name ?? user.name,
        username: incoming.username ? `@${incoming.username.replace(/^@/, '')}` : user.username,
        privateAccount: incoming.isPrivate ?? user.privateAccount,
      } : user));
      setRequests(current => current.map(request => request.requesterId === incoming.$id ? {
        ...request,
        profile: { ...request.profile, ...incoming },
      } : request));
    });
  }, [visibleProfileIds]);

  const tabSwipeGesture = useMemo(() => Gesture.Pan()
    .activeOffsetX([-18, 18])
    .failOffsetY([-20, 20])
    .maxPointers(1)
    .onEnd(event => {
      if (tab === 'Followers' && (event.translationX < -56 || event.velocityX < -500)) {
        runOnJS(selectTab)('Following');
      } else if (tab === 'Following' && (event.translationX > 56 || event.velocityX > 500)) {
        runOnJS(selectTab)('Followers');
      }
    }), [selectTab, tab]);

  return (
    <GestureDetector gesture={tabSwipeGesture}>
      <KeyboardAvoidingView
        style={styles.keyboardAvoiding}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <SafeAreaView style={styles.container}>

      <ScreenHeader onBack={() => navigation.goBack()} title={tab} />

      {/* Tabs */}

      <View style={styles.tabs}>

        <TouchableRipple
          accessibilityRole="tab"
          accessibilityLabel="Followers"
          accessibilityState={{ selected: tab === 'Followers' }}
          style={styles.tab}
          onPress={() => selectTab('Followers')}>
          <View style={styles.tabContent}>
            <Text style={[styles.tabText, tab === 'Followers' && styles.activeTabText]}>Followers</Text>
            <View style={[styles.tabIndicator, tab === 'Followers' && styles.activeTabIndicator]} />
          </View>
        </TouchableRipple>

        <TouchableRipple
          accessibilityRole="tab"
          accessibilityLabel="Following"
          accessibilityState={{ selected: tab === 'Following' }}
          style={styles.tab}
          onPress={() => selectTab('Following')}>
          <View style={styles.tabContent}>
            <Text style={[styles.tabText, tab === 'Following' && styles.activeTabText]}>Following</Text>
            <View style={[styles.tabIndicator, tab === 'Following' && styles.activeTabIndicator]} />
          </View>
        </TouchableRipple>

      </View>

      {/* Search */}

      <Pressable accessible={false} style={styles.searchContainer} onPress={() => searchInputRef.current?.focus()}>

        <Search
          size={18}
          color={palette.onSurfaceVariant}
        />

        <TextInput
          ref={searchInputRef}
          accessibilityLabel={`Search ${tab.toLowerCase()}`}
          autoCapitalize="none"
          autoCorrect={false}
          value={search}
          onChangeText={setSearch}
          onPressIn={() => searchInputRef.current?.focus()}
          placeholder={
            tab === 'Followers'
              ? 'Search followers...'
              : 'Search following...'
          }
          placeholderTextColor={palette.onSurfaceVariant}
          returnKeyType="search"
          style={styles.searchInput}
        />

        {search.length > 0 ? (
          <TouchableRipple
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            borderless
            hitSlop={8}
            onPress={() => setSearch('')}
            style={styles.clearSearchButton}>
            <X color={palette.onSurfaceVariant} size={17} />
          </TouchableRipple>
        ) : null}

      </Pressable>

      <FlatList
        data={filteredUsers}
        keyExtractor={(item) => item.id}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={7}
        refreshControl={
          <MaterialRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              Promise.all([
                loadConnections(true),
                !profileUserId ? loadRequests(true) : Promise.resolve(),
              ]).catch(() => undefined);
            }}
          />
        }
        onEndReached={() => {
          if (hasMore && !loading) loadConnections(false).catch(() => setLoadError(true));
          if (!debouncedSearch && !profileUserId && requestsHaveMore) loadRequests(false).catch(() => undefined);
        }}
        onEndReachedThreshold={0.45}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingBottom: 112,
          flexGrow: filteredUsers.length === 0 ? 1 : 0,
        }}
        ListEmptyComponent={

          <View style={styles.emptyContainer}>
            {loading || (debouncedSearch && hasMore && !loadError) ? (
              <RoundupLoader label={`Loading ${tab.toLowerCase()}...`} size="medium" />
            ) : (
              <>
                {!loadError && <NearbyEmptyCat activity={search ? 'search' : tab === 'Followers' ? 'heart' : 'message'} compact />}
                <Text style={styles.emptyTitle}>
                  {loadError ? `Could not load ${tab.toLowerCase()}` : search ? 'No matches found' : `No ${tab.toLowerCase()} yet`}
                </Text>

                <Text style={styles.emptySubtitle}>
                  {loadError
                    ? 'Check your connection and try again.'
                    : search
                      ? 'Try a different name or username.'
                      : tab === 'Followers'
                        ? 'Followers will appear here.'
                        : 'Accounts you follow will appear here.'}
                </Text>
                {loadError ? (
                  <TouchableRipple
                    accessibilityRole="button"
                    accessibilityLabel={`Retry loading ${tab.toLowerCase()}`}
                    onPress={() => loadConnections(true).catch(() => undefined)}
                    style={styles.retryButton}>
                    <Text style={styles.retryText}>Try again</Text>
                  </TouchableRipple>
                ) : null}
              </>
            )}

          </View>

        }
        ListHeaderComponent={!search && !profileUserId && tab === 'Followers' && requests.length ? (
          <View style={styles.requestsSection}>
            <Text style={styles.requestsTitle}>Follow requests</Text>
            {orderedRequests.map(request => {
              const profile = request.profile;
              const name = profile?.name || 'Roundup member';
              const isUpdating = updatingRequestIds.has(request.$id);
              return (
                <View
                  key={request.$id}
                  style={[styles.requestRow, request.requesterId === focusRequesterId && styles.focusedRequestRow]}>
                  <TouchableOpacity
                    accessibilityLabel={`Open ${name}'s profile`}
                    accessibilityRole="button"
                    activeOpacity={0.8}
                    onPress={() => navigation.navigate('OtherUserProfile', { uid: request.requesterId })}
                    style={styles.requestIdentity}>
                  <FollowerAvatar uri={profile?.avatarUrl} name={name} />
                  <View style={styles.userInfo}>
                    <Text style={styles.name}>{name}</Text>
                    <Text style={styles.username}>@{profile?.username || 'roundup'} requested to follow you</Text>
                  </View>
                  </TouchableOpacity>
                  <TouchableRipple
                    accessibilityLabel={`Accept follow request from ${name}`}
                    accessibilityRole="button"
                    accessibilityState={{ busy: isUpdating, disabled: isUpdating }}
                    disabled={isUpdating}
                    onPress={event => { event.stopPropagation(); decideRequest(request.$id, true); }}
                    style={styles.requestConfirm}>
                    <Text style={styles.requestConfirmText}>Confirm</Text>
                  </TouchableRipple>
                  <TouchableRipple
                    accessibilityLabel={`Delete follow request from ${name}`}
                    accessibilityRole="button"
                    accessibilityState={{ busy: isUpdating, disabled: isUpdating }}
                    disabled={isUpdating}
                    onPress={event => { event.stopPropagation(); decideRequest(request.$id, false); }}
                    style={styles.requestDelete}>
                    <Text style={styles.requestDeleteText}>Delete</Text>
                  </TouchableRipple>
                </View>
              );
            })}
          </View>
        ) : null}
        ListFooterComponent={
          loading && users.length > 0 ? <RoundupLoader style={styles.footerLoader} size="small" /> : null
        }
        renderItem={({ item }) => (

          <TouchableOpacity
            activeOpacity={0.8}
            style={styles.userRow}
            onPress={() =>
              navigation.navigate('OtherUserProfile', { uid: item.id })
            }>

            <View>

              <FollowerAvatar uri={item.image} name={item.name} />

            </View>

            <View style={styles.userInfo}>

              <Text style={styles.name}>
                {item.name}
              </Text>

              <Text style={styles.username}>
                {item.username}
              </Text>

            </View>

            {item.id !== currentUserId && <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={item.following
                ? `Unfollow ${item.name}`
                : item.followRequested
                  ? `Cancel follow request to ${item.name}`
                  : `Follow ${item.name}`}
              accessibilityState={{
                busy: updatingIds.has(item.id),
                selected: item.following || item.followRequested,
              }}
              activeOpacity={0.8}
              style={[
                styles.followButton,
                (item.following || item.followRequested) &&
                  styles.followingButton,
              ]}
              disabled={updatingIds.has(item.id)}
              onPress={event => {
                event.stopPropagation();
                if (updatingIdsRef.current.has(item.id)) return;
                updatingIdsRef.current.add(item.id);
                setUpdatingIds(current => new Set(current).add(item.id));
                const previous = { following: item.following, requested: item.followRequested };
                const optimistic = item.following
                  ? { following: false, requested: false }
                  : item.privateAccount
                    ? item.followRequested
                      ? { following: false, requested: false }
                      : { following: false, requested: true }
                    : { following: true, requested: false };
                setUsers(current => current.map(user => user.id === item.id
                  ? { ...user, following: optimistic.following, followRequested: optimistic.requested }
                  : user));
                const update = item.following
                  ? toggleFollowing(item.id).then(following => ({ following, requested: false }))
                  : item.privateAccount
                    ? item.followRequested
                      ? cancelFollowRequest(item.id).then(() => ({ following: false, requested: false }))
                      : createFollowRequest(item.id).then(() => ({ following: false, requested: true }))
                    : toggleFollowing(item.id).then(following => ({ following, requested: false }));
                update
                  .then(result => {
                    setUsers(current => current.map(user =>
                      user.id === item.id
                        ? { ...user, following: result.following, followRequested: result.requested }
                        : user,
                    ));
                  })
                  .catch(error => {
                    setUsers(current => current.map(user => user.id === item.id
                      ? { ...user, following: previous.following, followRequested: previous.requested }
                      : user));
                    Alert.alert('Unable to update follow status', error instanceof Error ? error.message : 'Please try again.');
                  })
                  .finally(() => {
                    updatingIdsRef.current.delete(item.id);
                    setUpdatingIds(current => {
                      const next = new Set(current);
                      next.delete(item.id);
                      return next;
                    });
                  });
              }}>

              <Text
                style={[
                  styles.followText,
                  (item.following || item.followRequested) &&
                    styles.followingText,
                ]}>

                {item.following ? 'Following' : item.followRequested ? 'Requested' : 'Follow'}

              </Text>

            </TouchableOpacity>}

          </TouchableOpacity>

        )}
      />


      </SafeAreaView>
      </KeyboardAvoidingView>
    </GestureDetector>
  );

}
const createStyles = (palette: AppearanceColors) => StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  keyboardAvoiding: { flex: 1 },

  tabs: {
    flexDirection: 'row',
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  tab: {
    flex: 1,
    overflow: 'hidden',
  },
  tabContent: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingTop: 12 },
  tabIndicator: { backgroundColor: 'transparent', borderTopLeftRadius: 3, borderTopRightRadius: 3, height: 3, marginTop: 10, width: 52 },
  activeTabIndicator: { backgroundColor: palette.primary },

  tabText: {
    fontSize: Fonts.body,
    color: palette.onSurfaceVariant,
    fontWeight: '600',
  },

  activeTabText: {
    color: palette.onSurface,
    fontWeight: '700',
  },

  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderColor: palette.searchOutline,
    borderWidth: 1,

    height: 44,

    marginHorizontal: Spacing.md,
    marginTop: 16,
    marginBottom: 16,

    paddingHorizontal: 14,

    borderRadius: 12,

    backgroundColor: palette.elevation.level2,
  },

  searchInput: {
    flex: 1,
    paddingVertical: 0,

    marginLeft: 8,

    color: palette.onSurface,
    fontSize: Fonts.body,
  },

  clearSearchButton: {
    alignItems: 'center',
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    marginRight: -8,
    overflow: 'hidden',
    width: 40,
  },

  userRow: {
    flexDirection: 'row',
    alignItems: 'center',

    paddingHorizontal: Spacing.md,
    paddingVertical: 12,
  },

  avatar: {
    width: 56,
    height: 56,

    borderRadius: 28,
  },

  footerLoader: {
    marginVertical: 18,
  },

  requestsSection: {
    paddingTop: 4,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: palette.outlineVariant,
  },

  requestsTitle: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 4,
    color: palette.onSurface,
    fontSize: 16,
    fontWeight: '700',
  },

  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  focusedRequestRow: { backgroundColor: palette.elevation.level1 },

  requestIdentity: { alignItems: 'center', flex: 1, flexDirection: 'row' },

  requestConfirm: {
    backgroundColor: palette.primary,
    borderRadius: 999,
    overflow: 'hidden',
    paddingHorizontal: 10,
    paddingVertical: 9,
  },

  requestConfirmText: { color: palette.onPrimary, fontSize: 12, fontWeight: '700' },

  requestDelete: {
    marginLeft: 6,
    borderRadius: 999,
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 9,
    backgroundColor: palette.secondaryContainer,
  },

  requestDeleteText: { color: palette.onSecondaryContainer, fontSize: 12, fontWeight: '700' },

  userInfo: {
    flex: 1,
    marginLeft: 14,
  },

  name: {
    fontSize: 15,
    fontWeight: '700',
    color: palette.onSurface,
  },

  username: {
    marginTop: 2,

    fontSize: 13,

    color: palette.onSurfaceVariant,
  },

  followButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',

    minWidth: 88,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,

    backgroundColor: palette.primary,
  },

  followingButton: {
    backgroundColor: palette.surface,
    borderWidth: 1,
    borderColor: palette.outlineVariant,
  },

  followText: {
    color: palette.onPrimary,

    fontWeight: '700',
  },

  followingText: {
    color: palette.onSurface,
  },

  emptyContainer: {
    flex: 1,

    justifyContent: 'center',
    alignItems: 'center',
  },

  emptyTitle: {
    fontSize: 22,
    fontWeight: '700',

    color: palette.onSurface,
  },

  emptySubtitle: {
    marginTop: 8,

    fontSize: 14,

    color: palette.onSurfaceVariant,

    textAlign: 'center',
  },

  retryButton: {
    backgroundColor: palette.primary,
    borderRadius: 999,
    marginTop: 18,
    overflow: 'hidden',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },

  retryText: { color: palette.onPrimary, fontSize: 14, fontWeight: '800' },

});
