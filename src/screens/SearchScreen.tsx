import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, FlatList, Image, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { TouchableRipple } from 'react-native-paper';
import { ArrowLeft, RefreshCw, Search, SquarePlay, UsersRound, X } from 'lucide-react-native';
import { useAppConnections } from '../context/AppDataContext';
import { listBlockedUserIds } from '../services/appwriteSafety';
import CatAvatar from '../components/CatAvatar';
import InlineFollowButton from '../components/InlineFollowButton';
import { AppwriteProfileRow, searchProfiles } from '../services/appwriteSocial';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import { subscribeToProfileRows } from '../services/appwriteRealtime';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { getPostMediaThumbnailUrls, hydratePostPlayback, isStandaloneVideoPost, listTrendingPosts, postContainsVideo, type PostRow } from '../services/appwriteContent';
import ProfileMediaThumbnail from '../components/ProfileMediaThumbnail';
import { splitPostCaption } from '../utils/postText';
import { getFeedPreferences } from '../services/feedPreferences';
import { listRecommendedPeople } from '../services/recommendations';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import { clearAppwriteReadCache } from '../services/appwrite';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';

const SearchAvatar = memo(function SearchAvatarView({ uri, name }: { uri?: string; name: string }) {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  const imageSource = useMemo(() => uri ? { uri } : undefined, [uri]);
  if (imageSource && !failed) return <Image source={imageSource} style={styles.avatar} onError={() => setFailed(true)} />;
  return (
    <View style={styles.avatar}>
      <CatAvatar seed={name} size={46} />
    </View>
  );
});

function SearchRowDivider() {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  return <View style={styles.rowDivider} />;
}

export default function SearchScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [search, setSearch] = useState('');
  const [peopleMode, setPeopleMode] = useState(false);
  const searchInput = useRef<TextInput>(null);
  const dismissSearchInput = useInputFocusRecovery([searchInput], undefined, navigation);
  const [trendingPages, setTrendingPages] = useState<PostRow[][]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingFailed, setTrendingFailed] = useState(false);
  const [trendingCursor, setTrendingCursor] = useState<string>();
  const trendingLoadingRef = useRef(false);
  const [refreshingTrending, setRefreshingTrending] = useState(false);
  const refreshInFlight = useRef(false);
  const [results, setResults] = useState<AppwriteProfileRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const [currentUserId, setCurrentUserId] = useState('');
  const [blockedUserIds, setBlockedUserIds] = useState<Set<string>>(() => new Set());
  const [hiddenPostIds, setHiddenPostIds] = useState<Set<string>>(() => new Set());
  const [searchContextReady, setSearchContextReady] = useState(false);
  const [searchContextFailed, setSearchContextFailed] = useState(false);
  const searchContextGeneration = useRef(0);
  const trendingGeneration = useRef(0);
  const { connections } = useAppConnections();
  const [recommendedPeople, setRecommendedPeople] = useState<AppwriteProfileRow[]>([]);
  const [peopleCursor, setPeopleCursor] = useState<string>();
  const [peopleSuggestionsReady, setPeopleSuggestionsReady] = useState(false);
  const peopleCursorRef = useRef<string | undefined>(undefined);
  const peopleLoading = useRef(false);
  const loadPeople = useCallback(async (append = false) => {
    if (peopleLoading.current) return;
    const generation = searchContextGeneration.current;
    peopleLoading.current = true;
    try {
      const page = await listRecommendedPeople(append ? peopleCursorRef.current : undefined);
      if (generation !== searchContextGeneration.current) return;
      setRecommendedPeople(current => append
        ? [...new Map([...current, ...page.rows].map(person => [person.$id, person])).values()] : page.rows);
      setPeopleCursor(page.nextCursor);
      peopleCursorRef.current = page.nextCursor;
      setPeopleSuggestionsReady(true);
    } catch { /* Existing known connections remain available during rollout/outage. */ }
    finally { peopleLoading.current = false; }
  }, []);
  const loadTrending = useCallback((cursor?: string, replace = false) => {
    if (cursor && !replace && trendingLoadingRef.current) return;
    const requestGeneration = cursor && !replace ? trendingGeneration.current : ++trendingGeneration.current;
    trendingLoadingRef.current = true;
    setTrendingLoading(true);
    setTrendingFailed(false);
    return listTrendingPosts(cursor)
      .then(async page => {
        // Refresh advances through discovery, rather than re-fetching the same
        // ranked first page. Wrap only when the available collection ends.
        if (replace && cursor && !page.rows.length) page = await listTrendingPosts();
        if (requestGeneration !== trendingGeneration.current) return;
        setTrendingCursor(page.nextCursor === cursor ? undefined : page.nextCursor);
        setTrendingPages(current => {
          if (!cursor || replace) return [page.rows];
          const existing = new Set(current.flat().map(post => post.$id));
          return [...current, page.rows.filter(post => !existing.has(post.$id))];
        });
        // Signed Mux thumbnails are not present on the raw post row. Keep the
        // photo/brief grid responsive while authorizing only this page's videos.
        const videos = page.rows.filter(postContainsVideo);
        if (videos.length) {
          hydratePostPlayback(videos).then(authorized => {
            if (requestGeneration !== trendingGeneration.current) return;
            const byId = new Map(authorized.filter(post => post.playbackThumbnailUrl || post.playbackThumbnailUrls?.length).map(post => [post.$id, post]));
            if (!byId.size) return;
            setTrendingPages(current => current.map(posts => posts.map(post => byId.get(post.$id) || post)));
          }).catch(() => undefined);
        }
      })
      .catch(() => { if (requestGeneration === trendingGeneration.current) setTrendingFailed(true); })
      .finally(() => { if (requestGeneration === trendingGeneration.current) { trendingLoadingRef.current = false; setTrendingLoading(false); } });
  }, []);

  const refreshTrending = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshingTrending(true);
    clearAppwriteReadCache();
    try {
      await loadTrending(trendingCursor, true);
    } finally {
      refreshInFlight.current = false;
      setRefreshingTrending(false);
    }
  }, [loadTrending, trendingCursor]);

  const leavePeopleSearch = useCallback(() => {
    if (!peopleMode && !search) return false;
    dismissSearchInput();
    setSearch('');
    setPeopleMode(false);
    return true;
  }, [dismissSearchInput, peopleMode, search]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', leavePeopleSearch);
    return () => subscription.remove();
  }, [leavePeopleSearch]));

  const query = search.trim().toLowerCase().replace(/^@/, '');
  useEffect(() => {
    if (peopleMode && !query && searchContextReady) loadPeople();
  }, [loadPeople, peopleMode, query, searchContextReady]);
  const loadSearchContext = useCallback(() => {
    const requestGeneration = ++searchContextGeneration.current;
    setSearchContextFailed(false);
    Promise.all([getCurrentAppwriteUser(), listBlockedUserIds(), getFeedPreferences()])
      .then(([user, blocked, preferences]) => {
        if (requestGeneration !== searchContextGeneration.current) return;
        setCurrentUserId(user.$id);
        setBlockedUserIds(blocked);
        setHiddenPostIds(new Set(preferences.hiddenPostIds));
        setSearchContextReady(true);
      })
      .catch(() => {
        if (requestGeneration !== searchContextGeneration.current) return;
        setSearchContextReady(false);
        setSearchContextFailed(true);
      });
  }, []);
  useFocusEffect(useCallback(() => {
    loadSearchContext();
    loadTrending();
    return () => {
      searchContextGeneration.current += 1;
      trendingGeneration.current += 1;
      trendingLoadingRef.current = false;
    };
  }, [loadSearchContext, loadTrending]));
  useEffect(() => {
    if (!query) {
      setResults([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    setResults([]);
    setSearching(true);
    setSearchFailed(false);
    let cancelled = false;
    const timer = setTimeout(() => {
      searchProfiles(query)
        .then(found => { if (!cancelled) setResults(found); })
        .catch(() => {
          if (!cancelled) {
            setResults([]);
            setSearchFailed(true);
          }
        })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 260);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, searchRetry]);

  const resultIds = useMemo(() => results.map(profile => profile.$id).join('|'), [results]);
  useEffect(() => {
    if (!resultIds) return;
    return subscribeToProfileRows(resultIds.split('|'), incoming => {
      const searchable = `${incoming.name || ''} ${incoming.username || ''}`.toLowerCase();
      setResults(current => searchable.includes(query)
        ? current.map(profile => profile.$id === incoming.$id ? { ...profile, ...incoming } : profile)
        : current.filter(profile => profile.$id !== incoming.$id));
    });
  }, [query, resultIds]);

  const people = useMemo(() => results.filter(profile => profile.$id !== currentUserId && !blockedUserIds.has(profile.$id)).map(profile => ({
    id: profile.$id,
    name: profile.name || profile.username || 'Roundup member',
    username: `@${profile.username || 'roundup'}`,
    image: profile.avatarUrl || '',
  })), [blockedUserIds, currentUserId, results]);
  const suggestedPeople = useMemo(
    () => (peopleSuggestionsReady ? recommendedPeople.map(person => ({
      id: person.$id, name: person.name || person.username || 'Roundup member',
      username: `@${person.username || 'roundup'}`, image: person.avatarUrl || '',
    })) : connections.filter(person => !person.following)).filter(person => person.id !== currentUserId && !blockedUserIds.has(person.id)),
    [blockedUserIds, connections, currentUserId, peopleSuggestionsReady, recommendedPeople],
  );
  const hasResults = people.length > 0;
  // Results may finish before the viewer and block list. Never reveal them
  // until the account-scoped visibility context has been resolved.
  const showDiscovery = !query && !peopleMode;
  const displayedPeople = searchContextReady ? query ? people : peopleMode ? suggestedPeople : [] : [];
  // Preserve server personalization; only immediate local safety filtering runs here.
  const visibleTrendingPosts = useMemo(() => trendingPages.flat().filter(post =>
    post.visibility === 'public' && !hiddenPostIds.has(post.$id) && !blockedUserIds.has(post.authorId)),
  [blockedUserIds, hiddenPostIds, trendingPages]);
  useEffect(() => {
    // A page can contain only hidden/blocked posts. Keep advancing without
    // leaving an empty grid that requires a manual pagination button.
    if (showDiscovery && searchContextReady && !trendingLoading && !trendingFailed && trendingCursor && !visibleTrendingPosts.length) {
      loadTrending(trendingCursor);
    }
  }, [loadTrending, searchContextReady, showDiscovery, trendingCursor, trendingFailed, trendingLoading, visibleTrendingPosts.length]);

  return (
    <KeyboardAvoidingView
      style={styles.keyboardAvoiding}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableRipple
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={4}
            style={styles.backButton}
            borderless
            rippleColor={palette.surfaceVariant}
            onPress={() => {
              if (leavePeopleSearch()) return;
              dismissSearchInput();
              navigation.goBack();
            }}>
            <ArrowLeft size={24} color={palette.onSurface} />
          </TouchableRipple>
          <Pressable accessible={false} style={styles.searchBar} onPress={() => searchInput.current?.focus()}>
            <View pointerEvents="none" style={styles.searchIcon}>
              <Search size={18} color={palette.onSurfaceVariant} />
            </View>
            <TextInput
              ref={searchInput}
              accessibilityLabel="Search people"
              autoCapitalize="none"
              autoCorrect={false}
              onPressIn={() => searchInput.current?.focus()}
              onFocus={() => setPeopleMode(true)}
              returnKeyType="search"
              value={search}
              onChangeText={setSearch}
              placeholder="Search people"
              placeholderTextColor={palette.onSurfaceVariant}
              selectionColor={palette.primary}
              underlineColorAndroid="transparent"
              style={styles.input}
            />
            {search.length ? (
              <TouchableRipple
                accessibilityLabel="Clear people search"
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => setSearch('')}
                borderless
                rippleColor={palette.surfaceVariant}
                style={styles.clearButton}>
                <X color={palette.onSurfaceVariant} size={17} />
              </TouchableRipple>
            ) : null}
          </Pressable>
        </View>

        {showDiscovery && searchContextReady ? <FlatList
          key="discover"
          alwaysBounceVertical
          refreshControl={<MaterialRefreshControl refreshing={refreshingTrending} onRefresh={refreshTrending} />}
          data={visibleTrendingPosts}
          numColumns={3}
          keyExtractor={post => post.$id}
          initialNumToRender={12}
          maxToRenderPerBatch={9}
          windowSize={7}
          contentContainerStyle={styles.listContent}
          columnWrapperStyle={styles.trendingRow}
          onEndReached={() => { if (trendingCursor && !trendingFailed) loadTrending(trendingCursor); }}
          onEndReachedThreshold={0.5}
          renderItem={({ item: post }) => {
            const thumbnail = getPostMediaThumbnailUrls(post)[0];
            const { title, body } = splitPostCaption(post.caption);
            return <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Open trending post"
              activeOpacity={0.86}
              onPress={() => !post.mediaUrl && !post.mediaUrls?.length
                ? navigation.navigate('BriefPost', { postId: post.$id })
                : isStandaloneVideoPost(post)
                  ? navigation.navigate('HomeVideoViewer', { focusPostId: post.$id })
                  : navigation.navigate('SharedPost', { postId: post.$id, userId: post.authorId, focusedOnly: true })}
              style={styles.trendingTile}>
              {thumbnail ? <ProfileMediaThumbnail uri={thumbnail} /> : <View style={styles.textPreview}>
                {!!title && <Text numberOfLines={2} style={styles.previewTitle}>{title}</Text>}
                <Text numberOfLines={5} style={styles.previewBody}>{body}</Text>
              </View>}
              {isStandaloneVideoPost(post) && <View pointerEvents="none" style={styles.videoIndicator} testID="trending-video-indicator">
                <SquarePlay size={16} color="#fff" />
              </View>}
            </TouchableOpacity>;
          }}
          ListEmptyComponent={trendingLoading ? <ContentSkeleton variant="feed" count={2} /> :
            <View style={styles.suggestionEmpty}><NearbyEmptyCat activity="search" />
              {!trendingCursor || trendingFailed ? <Text style={styles.emptyTitle}>{trendingFailed ? 'Could not load posts' : 'No trending posts yet'}</Text> : null}
              {trendingFailed && <TouchableRipple accessibilityRole="button" accessibilityLabel="Retry loading posts" onPress={() => loadTrending(trendingCursor)} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></TouchableRipple>}
            </View>}
          ListFooterComponent={visibleTrendingPosts.length && (trendingLoading || trendingFailed) ? <View style={styles.trendingFooter}>
            {trendingLoading ? <RoundupLoader size="small" /> : <TouchableRipple accessibilityRole="button" accessibilityLabel="Retry loading posts" onPress={() => loadTrending(trendingCursor)} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></TouchableRipple>}
          </View> : null}
        /> : <FlatList
          key="people"
          style={styles.peopleList}
          data={displayedPeople}
          onEndReached={() => { if (!query && peopleCursor) loadPeople(true); }}
          onEndReachedThreshold={0.5}
          keyExtractor={person => person.id}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={7}
          renderItem={({ item: person }) => (
            <TouchableRipple
              accessibilityLabel={`Open ${person.name}'s profile`}
              accessibilityRole="button"
              style={styles.peopleRow}
              rippleColor={palette.elevation.level3}
              onPress={() => navigation.navigate('OtherUserProfile', { uid: person.id })}>
              <View style={styles.personRowContent}>
                <SearchAvatar uri={person.image} name={person.name} />
                <View style={styles.personInfo}>
                  <Text numberOfLines={1} style={styles.personName}>{person.name}</Text>
                  <Text numberOfLines={1} style={styles.personUsername}>{person.username}</Text>
                </View>
                <InlineFollowButton userId={person.id} name={person.name} compact />
              </View>
            </TouchableRipple>
          )}
          ItemSeparatorComponent={SearchRowDivider}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="always"
          contentContainerStyle={styles.listContent}
          ListHeaderComponent={displayedPeople.length ? (
            <Text style={styles.heading}>{query ? 'People' : 'People you may know'}</Text>
          ) : null}
          ListEmptyComponent={
            !searchContextReady ? (
              <View style={styles.emptyState}>
                {searchContextFailed ? (
                  <>
                    <UsersRound color={palette.onSurfaceVariant} size={30} />
                    <Text style={styles.emptyTitle}>Could not load people</Text>
                    <Text style={styles.emptyText}>Check your connection and try again.</Text>
                    <TouchableRipple
                      accessibilityLabel="Retry loading people"
                      accessibilityRole="button"
                      onPress={loadSearchContext}
                      style={styles.retryButton}>
                      <View style={styles.retryContent}>
                        <RefreshCw color={palette.onPrimary} size={15} />
                        <Text style={styles.retryText}>Try again</Text>
                      </View>
                    </TouchableRipple>
                  </>
                ) : <ContentSkeleton variant="inbox" count={4} />}
              </View>
            ) : !query ? (
              <View style={styles.suggestionEmpty}>
                <NearbyEmptyCat activity="search" />
                <Text style={styles.emptyTitle}>Find your people</Text>
                <Text style={styles.emptyText}>Search by name or @username to start connecting.</Text>
              </View>
            ) : !hasResults ? (
                <View style={styles.emptyState}>
                  {searching
                    ? <ContentSkeleton variant="inbox" count={3} />
                    : <NearbyEmptyCat activity="search" />}
                  {!searching ? (
                    <>
                      <Text style={styles.emptyTitle}>{searchFailed ? 'Could not search people' : 'No results found'}</Text>
                      <Text style={styles.emptyText}>{searchFailed ? 'Check your connection and try again.' : 'Try another name or @username.'}</Text>
                    </>
                  ) : null}
                  {searchFailed ? (
                    <TouchableRipple
                      accessibilityLabel="Retry people search"
                      accessibilityRole="button"
                      onPress={() => {
                        setSearchRetry(current => current + 1);
                      }}
                      style={styles.retryButton}>
                      <View style={styles.retryContent}>
                        <RefreshCw color={palette.onPrimary} size={15} />
                        <Text style={styles.retryText}>Try again</Text>
                      </View>
                    </TouchableRipple>
                  ) : null}
                </View>
              ) : null
          }
        />}
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  keyboardAvoiding: { flex: 1 },
  backButton: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', overflow: 'hidden', width: 44 },
  header: { alignItems: 'center', backgroundColor: palette.background, flexDirection: 'row', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  searchBar: { justifyContent: 'center', backgroundColor: palette.elevation.level2, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, flex: 1, height: 44, marginLeft: 8 },
  searchIcon: { position: 'absolute', left: 16, zIndex: 1 },
  clearButton: { position: 'absolute', right: 8, alignItems: 'center', borderRadius: 17, height: 34, justifyContent: 'center', overflow: 'hidden', width: 34 },
  input: { color: palette.onSurface, flex: 1, fontSize: 15, paddingLeft: 44, paddingRight: 48, paddingVertical: 0, borderRadius: 12 },
  listContent: { flexGrow: 1, paddingBottom: 20 },
  peopleList: { flex: 1 },
  trendingRow: { gap: 3, paddingHorizontal: 12, marginBottom: 3 },
  trendingTile: { aspectRatio: 1, backgroundColor: palette.elevation.level2, borderRadius: 8, overflow: 'hidden', flex: 1, maxWidth: '33.333%' },
  textPreview: { flex: 1, padding: 10 },
  previewTitle: { color: palette.onSurface, fontSize: 13, fontWeight: '700' },
  previewBody: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 3 },
  videoIndicator: { position: 'absolute', bottom: 6, right: 6 },
  trendingFooter: { alignItems: 'center', paddingVertical: 12 },
  peopleRow: { minHeight: 72, paddingHorizontal: 20, paddingVertical: 12 },
  personRowContent: { alignItems: 'center', flexDirection: 'row' },
  avatar: { borderRadius: 23, height: 46, overflow: 'hidden', width: 46 },
  heading: { color: palette.onSurfaceVariant, fontSize: 14, fontWeight: '700', marginHorizontal: 20, marginTop: 20, marginBottom: 8 },
  personInfo: { flex: 1, marginLeft: 16 },
  personName: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  personUsername: { color: palette.onSurfaceVariant, fontSize: 13, marginTop: 2 },
  rowDivider: { backgroundColor: palette.outlineVariant, height: StyleSheet.hairlineWidth, marginLeft: 82, marginRight: 20 },
  emptyState: { alignItems: 'center', justifyContent: 'center', minHeight: 420, paddingHorizontal: 24 },
  emptyTitle: { color: palette.onSurface, fontSize: 17, fontWeight: '800', marginTop: 12 },
  emptyText: { color: palette.onSurfaceVariant, marginTop: 5 },
  suggestionEmpty: { alignItems: 'center', justifyContent: 'center', minHeight: 320, paddingHorizontal: 24 },
  retryButton: {
    backgroundColor: palette.primary,
    borderRadius: 999,
    marginTop: 16,
    overflow: 'hidden',
  },
  retryContent: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  retryText: { color: palette.onPrimary, fontSize: 13, fontWeight: '700', marginLeft: 7 },
});
