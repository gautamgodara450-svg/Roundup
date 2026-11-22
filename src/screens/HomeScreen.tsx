import React, {
  useRef,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';

import { StyleSheet, Animated, TouchableOpacity, View, DeviceEventEmitter, Alert, AppState, Platform } from 'react-native';
import { Text } from '../components/AppText';
import Reanimated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused, useScrollToTop } from '@react-navigation/native';
import { CircleAlert, Plus, X } from 'lucide-react-native';

import Header from '../components/Header';
import CreatePostChoiceButton from '../components/CreatePostChoiceButton';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import FeedCard from '../components/FeedCard';
import ShareBottomSheet from '../components/ShareBottomSheet';
import ReportBottomSheet from '../components/ReportBottomSheet';
import EditPostSheet from '../components/EditPostSheet';
import ManagePostSheet from '../components/ManagePostSheet';
import PostOptionsPopover, { type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import TabSwipeNavigation from '../components/TabSwipeNavigation';
import { deletePost, getPostById, getPostEngagement, getPostInteractionSettings, getPostMediaFit, getPostMediaThumbnailUrls, getPostMediaUrls, getSavedPostIdsForPosts, hydratePostPlayback, invalidateFollowingFeedCache, invalidatePostPlayback, isRenderablePost, listFeedPosts, listForYouFeedPosts, listPostTags, recordPostView, togglePostReaction, toggleSavedPost, updatePostCaption, updatePostInteractionSettings, type HomeFeedMode, type PostInteractionSettings, type SavedPostRow } from '../services/appwriteContent';
import { loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import { clearAppwriteReadCache } from '../services/appwrite';
import { cancelActivePostUpload, clearActivePostUploadProgress, getActivePostUploadProgress, retryFailedPostUpload, type UploadProgress } from '../services/postUploadQueue';
import { readOfflineCache, writeOfflineCache } from '../services/offlineCache';
import { getAuthGeneration, getCurrentAppwriteUser, getRememberedUserId } from '../services/appwriteAuth';
import { syncForegroundNearbyPresence } from '../services/foregroundNearbyPresence';
import { listBlockedUserIds } from '../services/appwriteSafety';
import { blockUser } from '../services/appwriteSafety';
import { submitReport } from '../services/appwriteModeration';
import { realtimeEqual, subscribeToProfileRows, subscribeToTableRowIds, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { formatPostCaption, splitPostCaption } from '../utils/postText';
import { formatPostTime } from '../utils/postTime';
import { mergeFeedPage, mergeFeedProfile, mergeLiveFeedPost } from '../utils/feedPageMerge';
import type { PostRow } from '../services/appwriteContent';
import { showActionFeedback } from '../utils/actionFeedback';
import { restoreFeedPhotoDimensionsCache } from '../utils/feedPhotoDimensionsCache';
import { getFeedVideoAspectRatio, resolveFeedVideoAspectRatio, restoreFeedVideoDimensionsCache } from '../utils/feedVideoDimensionsCache';
import useReducedMotion from '../hooks/useReducedMotion';
import { applyFeedPreference, getFeedPreferences, saveFeedPreference, type FeedPreferences } from '../services/feedPreferences';
import useActiveTabRefresh from '../hooks/useActiveTabRefresh';
import useNavigationScrollMotion from '../hooks/useNavigationScrollMotion';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { useFeatureFlags } from '../services/featureFlags';
import { Layout } from '../theme';
import { initialScrollVisibility, nextScrollVisibility } from '../utils/scrollVisibility';
import { FeedPlaybackStore, feedRetryWindowIds } from '../utils/feedPlaybackStore';

const HEADER_CONTENT_HEIGHT = 108;
const FEED_MODE_ROW_HEIGHT = 44;
const HEADER_BASE_HEIGHT = HEADER_CONTENT_HEIGHT - FEED_MODE_ROW_HEIGHT;
const UPLOAD_PILL_HEIGHT = 70;
const BOTTOM_NAV_HEIGHT = 130;
const OFFLINE_FEED_POST_LIMIT = 45;
const FOCUS_FEED_REFRESH_INTERVAL_MS = 30_000;

function postContainsInlineVideo(post: any) {
  return String(post.mediaType || '').toLowerCase().includes('video') ||
    (Array.isArray(post.mediaTypes) && post.mediaTypes.some((type: unknown) =>
      String(type || '').toLowerCase().includes('video')));
}

const HomePlaybackCard = React.memo(function ConnectedHomePlaybackCard({
  playbackStore,
  ...cardProps
}: React.ComponentProps<typeof FeedCard> & { playbackStore: FeedPlaybackStore }) {
  const id = cardProps.id;
  const subscribe = useCallback((listener: () => void) => playbackStore.subscribe(id, listener), [id, playbackStore]);
  const getSnapshot = useCallback(() => playbackStore.getMediaSnapshot(id), [id, playbackStore]);
  const playback = useSyncExternalStore(subscribe, getSnapshot);
  return <FeedCard {...cardProps} isVisible={playback % 4 === 2} preloadVideo={playback % 4 > 0} mediaVisible={playback >= 4} />;
});

export default function HomeScreen({
  navigation,
  route,
}: any) {
  const { onOffset: updateNavigationOffset } = useNavigationScrollMotion('Home');
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const featureFlags = useFeatureFlags();

  const isFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const headerHeight = insets.top + HEADER_CONTENT_HEIGHT;

  const [refreshing, setRefreshing] =
    useState(false);
  const [feedReady, setFeedReady] = useState(false);
  const [loadedFeedMode, setLoadedFeedMode] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showingOfflineFeed, setShowingOfflineFeed] = useState(false);
  const [feedUnavailable, setFeedUnavailable] = useState(false);
  const [focusedPostUnavailable, setFocusedPostUnavailable] = useState(false);
  const [feedNotice, setFeedNotice] = useState('');
  const [feedUndo, setFeedUndo] = useState<{ post: any; index: number } | null>(null);
  const [feedMode, setFeedMode] = useState<HomeFeedMode>('for_you');
  const [feedModesVisible, setFeedModesVisible] = useState(false);
  const feedModesProgress = useSharedValue(0);
  const feedModeAnimatedStyle = useAnimatedStyle(() => ({
    height: FEED_MODE_ROW_HEIGHT * feedModesProgress.value,
    opacity: feedModesProgress.value,
  }));
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(() => getActivePostUploadProgress());
  const hasUploadProgress = Boolean(uploadProgress);
  const feedModeSpacerStyle = useAnimatedStyle(() => ({
    height: HEADER_BASE_HEIGHT + 4 + (hasUploadProgress ? UPLOAD_PILL_HEIGHT : 0) +
      FEED_MODE_ROW_HEIGHT * feedModesProgress.value,
  }), [hasUploadProgress]);
  // The header overlays the list, so Android's native refresh spinner needs
  // the same inset as the visible header instead of starting behind it.
  const refreshIndicatorOffset = HEADER_BASE_HEIGHT + 4 +
    (feedModesVisible ? FEED_MODE_ROW_HEIGHT : 0) +
    (uploadProgress ? UPLOAD_PILL_HEIGHT : 0);
  const uploadPulse = useRef(new Animated.Value(1)).current;
  const emptyArtScale = useRef(new Animated.Value(1)).current;
  const floatingPlusOpacity = useRef(new Animated.Value(1)).current;
  const floatingPlusTranslateY = useMemo(() => floatingPlusOpacity.interpolate({
    inputRange: [0, 1],
    outputRange: [24, 0],
  }), [floatingPlusOpacity]);
  const floatingPlusScrollVisibility = useRef(initialScrollVisibility);
  const floatingPlusVisibleRef = useRef(true);
  const [floatingPlusVisible, setFloatingPlusVisible] = useState(true);

  useEffect(() => {
    const animation = Animated.timing(floatingPlusOpacity, {
      toValue: floatingPlusVisible ? 1 : 0,
      duration: reduceMotion ? 0 : 170,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [floatingPlusOpacity, floatingPlusVisible, reduceMotion]);

  const updateFloatingPlusOnScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    updateNavigationOffset(event.nativeEvent.contentOffset.y);
    const nextState = nextScrollVisibility(
      floatingPlusScrollVisibility.current,
      event.nativeEvent.contentOffset.y,
    );
    floatingPlusScrollVisibility.current = nextState;
    if (nextState.visible !== floatingPlusVisibleRef.current) {
      floatingPlusVisibleRef.current = nextState.visible;
      setFloatingPlusVisible(nextState.visible);
    }
  }, [updateNavigationOffset]);

  const [posts, setPosts] = useState<any[]>([]);
  const postsRef = useRef(posts);
  postsRef.current = posts;
  const postsById = useMemo(() => new Map(posts.map(post => [post.id as string, post])), [posts]);
  const postsByIdRef = useRef(postsById);
  postsByIdRef.current = postsById;
  const feedListRef = useRef<any>(null);
  const pendingPublishedPost = useRef<PostRow | null>(null);
  const handledPublishedPostId = useRef('');
  useScrollToTop(feedListRef);
  const feedPreferencesRef = useRef<FeedPreferences>({ hiddenPostIds: [], notInterestedAuthors: {} });
  const localHiddenPostIds = useRef(new Set<string>());
  const [currentUserId, setCurrentUserId] = useState('');
  const visiblePostIdsRef = useRef(new Set<string>());
  const [playbackStore] = useState(() => new FeedPlaybackStore());
  useEffect(() => {
    playbackStore.setEnabled(isFocused && isAppActive);
  }, [isAppActive, isFocused, playbackStore]);
  const visibleFeedIndexRef = useRef(0);
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; mediaUrl: string; isVideo: boolean; shareBaseline: number } | null>(null);
  const [postToReport, setPostToReport] = useState<{ postId: string; authorId: string } | null>(null);
  const [postToEdit, setPostToEdit] = useState<{ id: string; caption: string; title: string; locationName: string } | null>(null);
  const [postOptions, setPostOptions] = useState<{ postId: string; authorId: string; anchor: PostOptionsAnchor } | null>(null);
  const [postToManage, setPostToManage] = useState<{ id: string; settings: PostInteractionSettings } | null>(null);

  useEffect(() => {
    if (reduceMotion || !isFocused) {
      emptyArtScale.setValue(1);
      return;
    }
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(emptyArtScale, { duration: 1200, toValue: 1.05, useNativeDriver: true, isInteraction: false }),
      Animated.timing(emptyArtScale, { duration: 1200, toValue: 1, useNativeDriver: true, isInteraction: false }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [emptyArtScale, isFocused, reduceMotion]);

  useEffect(() => {
    if (!feedNotice) return;
    const timer = setTimeout(() => { setFeedNotice(''); setFeedUndo(null); }, feedUndo ? 5000 : 3200);
    return () => clearTimeout(timer);
  }, [feedNotice, feedUndo]);

  const nextFeedCursorRef = useRef<string | undefined>(undefined);
  const loadingMoreRef = useRef(false);
  const feedRequestGeneration = useRef(0);
  const liveFeedAppliedRef = useRef(false);
  const lastFeedSuccessAtRef = useRef(0);
  const feedOwnerIdRef = useRef('');
  const initialFeedLoadStarted = useRef(false);
  const initialFocusHandled = useRef(false);
  const reactionRequests = useRef(new Map<string, Promise<void>>());
  const reactionSyncFailures = useRef(new Set<string>());
  const reactionVersions = useRef(new Map<string, number>());
  const saveRequests = useRef(new Map<string, Promise<void>>());
  const saveSyncFailures = useRef(new Set<string>());
  const saveVersions = useRef(new Map<string, number>());
  const focusPostId = route?.params?.focusPostId as string | undefined;
  const feedCacheKey = feedMode === 'following' ? 'feed-following-v1' : 'feed-v2';

  useEffect(() => {
    feedRequestGeneration.current += 1;
    nextFeedCursorRef.current = undefined;
    liveFeedAppliedRef.current = false;
    setFeedReady(false);
    setFeedUnavailable(false);
    setShowingOfflineFeed(false);
    setFeedUndo(null);
    setPosts([]);
    visiblePostIdsRef.current.clear();
    visibleFeedIndexRef.current = 0;
    playbackStore.setTargets();
  }, [feedMode, playbackStore]);

  const loadFeed = useCallback(async (append = false, preserveExisting = false) => {
    const publishedPost = !append ? pendingPublishedPost.current : null;
    const requestGeneration = append
      ? feedRequestGeneration.current
      : ++feedRequestGeneration.current;
    const authGeneration = getAuthGeneration();
    const reactionVersionsAtLoad = new Map(reactionVersions.current);
    const saveVersionsAtLoad = new Map(saveVersions.current);
    const cursor = append ? nextFeedCursorRef.current : undefined;
    if (append && !cursor) return;
    const fetchPage = (after?: string) => feedMode === 'for_you' && !preserveExisting
      ? listForYouFeedPosts(after) : listFeedPosts(after, feedMode);
    const [requestUser, initialPage, focusedPost, blockedUserIds, remotePreferences] = await Promise.all([
      getCurrentAppwriteUser(),
      fetchPage(cursor),
      !append && focusPostId
        ? getPostById(focusPostId).catch(() => undefined)
        : Promise.resolve(undefined),
      listBlockedUserIds(),
      getFeedPreferences(!append).catch(() => undefined),
    ]);
    if (requestGeneration !== feedRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
    const ownerId = requestUser.$id;
    if (feedOwnerIdRef.current && feedOwnerIdRef.current !== ownerId) {
      feedPreferencesRef.current = { hiddenPostIds: [], notInterestedAuthors: {} };
      localHiddenPostIds.current.clear();
    }
    if (remotePreferences) feedPreferencesRef.current = remotePreferences;
    const visibleInMode = (row: { $id: string; authorId: string }) =>
      !blockedUserIds.has(row.authorId) &&
      !feedPreferencesRef.current.hiddenPostIds.includes(row.$id) &&
      !localHiddenPostIds.current.has(row.$id);
    let feedPage = initialPage;
    const visibleRows = feedPage.rows.filter(visibleInMode);
    // Only scan ahead when a whole page is hidden. A partially visible page
    // can paint immediately and the list will request the next cursor as needed.
    for (let scan = 0; visibleRows.length === 0 && feedPage.nextCursor && scan < 4; scan += 1) {
      feedPage = await fetchPage(feedPage.nextCursor);
      if (requestGeneration !== feedRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
      visibleRows.push(...feedPage.rows.filter(visibleInMode));
    }
    const normalFeedRows = focusedPost && isRenderablePost(focusedPost)
      ? [focusedPost, ...visibleRows.filter(post => post.$id !== focusedPost.$id)]
      : visibleRows;
    const published = publishedPost?.authorId === ownerId && isRenderablePost(publishedPost) && visibleInMode(publishedPost)
      ? publishedPost : undefined;
    const feedRows = published ? [published, ...normalFeedRows.filter(row => row.$id !== published.$id)] : normalFeedRows;
    const authorIds = [...new Set(feedRows.map(row => row.authorId).filter(Boolean))];
    // Resolve video geometry alongside identities, before the row enters the
    // list. Horizontal videos must start wide rather than shrink on playback.
    const playbackRowsPromise = hydratePostPlayback(feedRows).catch(() => feedRows).then(async rows => {
      await restoreFeedVideoDimensionsCache();
      await Promise.all(rows.map(async row => {
        const urls = getPostMediaUrls(row);
        if (postContainsInlineVideo(row) && urls.length === 1) {
          await resolveFeedVideoAspectRatio(urls[0], getPostMediaThumbnailUrls(row)[0]);
        }
      }));
      return rows;
    });
    const [social, playbackRows] = await Promise.all([
      loadProfileIdentitiesForUsers(authorIds),
      playbackRowsPromise,
    ]);
    // A pull-to-refresh started after this request. Its response is now the
    // only one allowed to mutate feed order, pagination or status flags.
    if (requestGeneration !== feedRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
    if (!append && focusPostId) {
      setFocusedPostUnavailable(
        !focusedPost ||
        !isRenderablePost(focusedPost) ||
        blockedUserIds.has(focusedPost.authorId),
      );
    } else if (!focusPostId) {
      setFocusedPostUnavailable(false);
    }
    const { currentUser } = social;
    if (authGeneration !== getAuthGeneration() || currentUser.$id !== ownerId) return;
    const accountChanged = Boolean(feedOwnerIdRef.current && feedOwnerIdRef.current !== currentUser.$id);
    if (accountChanged) {
      reactionVersions.current.clear();
      saveVersions.current.clear();
      reactionVersionsAtLoad.clear();
      saveVersionsAtLoad.clear();
    }
    feedOwnerIdRef.current = currentUser.$id;
    setCurrentUserId(currentUser.$id);
    const profilesById = new Map(social.profiles.map(profile => [profile.$id, profile]));
    const mappedPosts = playbackRows
      .filter(row => isRenderablePost(row) && !blockedUserIds.has(row.authorId))
      .map(row => {
        const author = profilesById.get(row.authorId);
        const postText = splitPostCaption(row.caption || '');
        return {
          id: row.$id,
          authorId: row.authorId,
          username: author?.username || author?.name || 'Roundup member',
          avatarUrl: author?.avatarUrl || '',
          time: formatPostTime(row.$createdAt),
          locationName: row.locationName || '',
          taggedPeople: [],
          images: getPostMediaUrls(row),
          videoAspectRatios: getPostMediaUrls(row).map(getFeedVideoAspectRatio),
          mediaThumbnails: getPostMediaThumbnailUrls(row),
          mediaFit: getPostMediaFit(row),
          mediaType: row.mediaType,
          mediaTypes: row.mediaTypes,
          videoOverlayText: row.videoOverlayText,
          caption: postText.body,
          title: postText.title,
          visibility: row.visibility,
          likes: row.likeCount ?? 0,
          dislikes: row.dislikeCount ?? 0,
          comments: row.commentCount ?? 0,
          shares: row.shareCount ?? 0,
          saves: row.saveCount ?? 0,
          views: String(row.viewCount ?? 0),
          liked: false,
          disliked: false,
          saved: false,
          interactionSettings: getPostInteractionSettings(row),
        };
      });
    await restoreFeedPhotoDimensionsCache();
    if (requestGeneration !== feedRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
    liveFeedAppliedRef.current = true;
    if (!append) lastFeedSuccessAtRef.current = Date.now();
    setPosts(current => mergeFeedPage(accountChanged ? [] : current, mappedPosts,
      accountChanged ? 'replace' : append ? 'append' : preserveExisting ? 'preserve' : 'replace', published?.$id));
    if (published && pendingPublishedPost.current?.$id === published.$id) {
      pendingPublishedPost.current = null;
      requestAnimationFrame(() => feedListRef.current?.scrollToOffset?.({ offset: 0, animated: false }));
    }
    if (!append) {
      setShowingOfflineFeed(false);
      setFeedUnavailable(false);
    }
    if (!preserveExisting || accountChanged) {
      nextFeedCursorRef.current = feedPage.nextCursor;
    }
    setLoadedFeedMode(feedMode);
    setFeedReady(true);

    const postIds = feedRows.map(row => row.$id);
    (async () => {
      const [tagRows, engagement, savedPostIds] = await Promise.all([
        listPostTags(postIds).catch(() => null),
        getPostEngagement(postIds).catch(() => null),
        getSavedPostIdsForPosts(postIds).catch(() => null),
      ]);
      const missingTaggedUserIds = [...new Set((tagRows ?? [])
        .map(row => row.userId)
        .filter(userId => userId && !profilesById.has(userId)))];
      const taggedProfiles = missingTaggedUserIds.length
        ? await loadProfileIdentitiesForUsers(missingTaggedUserIds).then(result => result.profiles).catch(() => [])
        : [];
      if (requestGeneration !== feedRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
      const allProfilesById = new Map(
        [...social.profiles, ...taggedProfiles].map(profile => [profile.$id, profile]),
      );
      const currentReactions = new Map<string, 'like' | 'dislike'>();
      engagement?.reactions.forEach(reaction => {
        if (reaction.userId === engagement.userId) currentReactions.set(reaction.postId, reaction.reaction);
      });
      const savedPostIdSet = savedPostIds ? new Set(savedPostIds) : null;
      const pagePostIds = new Set(postIds);
      const tagsByPostId = new Map<string, NonNullable<typeof tagRows>>();
      tagRows?.forEach(tag => {
        const tags = tagsByPostId.get(tag.postId) ?? [];
        tags.push(tag);
        tagsByPostId.set(tag.postId, tags);
      });
      setPosts(current => {
        let changed = false;
        const next = current.map(post => {
        if (!pagePostIds.has(post.id)) return post;
        const reactionPending = reactionRequests.current.has(post.id);
        const savePending = saveRequests.current.has(post.id);
        const reactionChangedSinceLoad = reactionVersions.current.get(post.id) !== reactionVersionsAtLoad.get(post.id);
        const saveChangedSinceLoad = saveVersions.current.get(post.id) !== saveVersionsAtLoad.get(post.id);
        const disliked = reactionPending || reactionChangedSinceLoad || !engagement ? post.disliked : currentReactions.get(post.id) === 'dislike';
        const liked = reactionPending || reactionChangedSinceLoad || !engagement ? post.liked : currentReactions.get(post.id) === 'like';
        const saved = savePending || saveChangedSinceLoad || !savedPostIdSet ? post.saved : savedPostIdSet.has(post.id);
        const previousTags = post.taggedPeople ?? [];
        const taggedPeople = !tagRows || (tagsByPostId.get(post.id) ?? []).some(tag => !allProfilesById.has(tag.userId))
            ? previousTags
            : (tagsByPostId.get(post.id) ?? [])
            .flatMap(tag => {
              const profile = allProfilesById.get(tag.userId);
              return profile ? [{
                id: profile.$id,
                name: profile.name || profile.username || 'Roundup member',
                username: profile.username || profile.name || 'user',
                avatarUrl: profile.avatarUrl || '',
              }] : [];
            });
        const tagsUnchanged = taggedPeople.length === previousTags.length && taggedPeople.every((tag: { id: string; name?: string; username: string; avatarUrl?: string }, index: number) => {
          const existing = previousTags[index];
          return existing.id === tag.id && existing.name === tag.name && existing.username === tag.username && existing.avatarUrl === tag.avatarUrl;
        });
        if (disliked === post.disliked && liked === post.liked && saved === post.saved && tagsUnchanged) return post;
        changed = true;
        return { ...post, disliked, liked, saved, taggedPeople: tagsUnchanged ? previousTags : taggedPeople };
        });
        return changed ? next : current;
      });
    })().catch(error => {
      if (__DEV__) console.warn('[Feed engagement hydration failed]', error instanceof Error ? error.message : error);
    });
  }, [feedMode, focusPostId]);

  const subscribedPostIds = posts.map(post => post.id).join('|');
  const subscribedAuthorIds = [...new Set(posts.map(post => post.authorId).filter(Boolean))].join('|');

  useEffect(() => {
    if (!isFocused || !subscribedAuthorIds) return;
    return subscribeToProfileRows(subscribedAuthorIds.split('|'), profileRow => {
      setPosts(current => mergeFeedProfile(current, profileRow));
    });
  }, [isFocused, subscribedAuthorIds]);

  useEffect(() => {
    if (!currentUserId || !feedReady || showingOfflineFeed || feedUnavailable) return;
    const timer = setTimeout(() => {
      const cacheablePosts = posts.filter(post =>
        post.visibility === 'public' &&
        ![...(post.images ?? []), ...(post.mediaThumbnails ?? [])]
          .some(url => typeof url === 'string' && /[?&]token=/.test(url)),
      ).slice(0, OFFLINE_FEED_POST_LIMIT);
      writeOfflineCache(feedCacheKey, currentUserId, cacheablePosts).catch(() => undefined);
    }, 1200);
    return () => clearTimeout(timer);
  }, [currentUserId, feedCacheKey, feedReady, feedUnavailable, posts, showingOfflineFeed]);

  useEffect(() => {
    if (!isFocused || !currentUserId) return;
    return subscribeToTableRowsMatching<SavedPostRow>(
      'saved_posts',
      [realtimeEqual('userId', [currentUserId])],
      (row, events) => {
        if (!row.postId) return;
        // Local optimistic taps already represent the user's newest intent.
        // Ignore intermediate create/delete events until that post's queue
        // drains, otherwise a rapid double tap visibly flickers backwards.
        if (saveRequests.current.has(row.postId)) return;
        const saved = !events?.some(event => event.endsWith('.delete'));
        setPosts(current => current.map(post => post.id === row.postId ? {
          ...post,
          saved,
          saves: Math.max(0, (post.saves ?? 0) + (saved === post.saved ? 0 : saved ? 1 : -1)),
        } : post));
      },
    );
  }, [currentUserId, isFocused]);

  useEffect(() => {
    let cancelled = false;
    initialFeedLoadStarted.current = true;
    const photoDimensionsReady = restoreFeedPhotoDimensionsCache();

    // Read the account-bound cache in parallel, but display it only if the
    // live request fails. A successful launch should never flash stale posts.
    const cachedFeed = getRememberedUserId()
      .then(async ownerId => ({ ownerId, cached: await readOfflineCache<any[]>(feedCacheKey, ownerId) }))
      .catch(() => ({ ownerId: null, cached: undefined }));
    loadFeed().catch(async error => {
      if (cancelled) return;
      if (__DEV__) console.warn('[Home feed load failed]', error instanceof Error ? error.message : error);
      const { ownerId, cached } = await cachedFeed;
      if (cancelled || liveFeedAppliedRef.current) return;
      if (ownerId && cached?.length && await getRememberedUserId() === ownerId &&
          (!feedOwnerIdRef.current || feedOwnerIdRef.current === ownerId)) {
        const preferences = await getFeedPreferences().catch(() => undefined);
        await photoDimensionsReady;
        if (cancelled || liveFeedAppliedRef.current || await getRememberedUserId() !== ownerId) return;
        if (preferences) feedPreferencesRef.current = preferences;
        feedOwnerIdRef.current = ownerId;
        setPosts(cached.filter(post =>
          !feedPreferencesRef.current.hiddenPostIds.includes(post.id) &&
          !localHiddenPostIds.current.has(post.id)));
      }
      setShowingOfflineFeed(true);
      setFeedUnavailable(true);
      setLoadedFeedMode(feedMode);
      setFeedReady(true);
    });
    syncForegroundNearbyPresence().catch(() => undefined);

    return () => { cancelled = true; };
  }, [feedCacheKey, feedMode, loadFeed]);

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('roundup:social-graph-updated', () => {
      invalidateFollowingFeedCache();
      if (feedMode === 'following') loadFeed().catch(() => undefined);
    });
    return () => subscription.remove();
  }, [feedMode, loadFeed]);

  useEffect(() => {
    if (!isFocused) return;
    const postIds = subscribedPostIds ? subscribedPostIds.split('|') : [];
    return subscribeToTableRowIds<any>('posts', postIds, (row, events) => {
      if (events?.some(event => event.endsWith('.delete'))) {
        setPosts(current => current.filter(post => post.id !== row.$id));
        return;
      }
      setPosts(current => mergeLiveFeedPost(current, row));
    });
  }, [isFocused, subscribedPostIds]);

  useFocusEffect(
    useCallback(() => {
      // The mount effect already starts the first feed request. React runs the
      // initial focus callback in the same commit, so checking only whether
      // loading has started can launch an identical second request. Skip that
      // first focus event and refresh only when the user actually returns.
      if (!initialFocusHandled.current) {
        initialFocusHandled.current = true;
        return;
      }
      if (!initialFeedLoadStarted.current) return;
      if (Date.now() - lastFeedSuccessAtRef.current < FOCUS_FEED_REFRESH_INTERVAL_MS) return;
      loadFeed(false, true).catch(() => undefined);
      syncForegroundNearbyPresence().catch(() => undefined);
    }, [loadFeed]),
  );

  useEffect(() => {
    const handlePublished = (event?: { post?: PostRow }) => {
      const post = event?.post;
      if (post?.authorId && feedOwnerIdRef.current && post.authorId !== feedOwnerIdRef.current) return;
      if (post?.$id) {
        if (handledPublishedPostId.current === post.$id) return;
        handledPublishedPostId.current = post.$id;
        pendingPublishedPost.current = post;
      }
      loadFeed(false, true).catch(() => undefined);
    };
    const createdSubscription = DeviceEventEmitter.addListener('roundup:post-created', handlePublished);
    const handleUploadProgress = (progress: UploadProgress | null) => {
      setUploadProgress(progress);
      if (progress?.status !== 'complete') return;
      handlePublished({ post: progress.post });
    };
    handleUploadProgress(getActivePostUploadProgress());
    const subscription = DeviceEventEmitter.addListener(
      'roundup:post-upload-progress',
      handleUploadProgress,
    );
    return () => {
      subscription.remove();
      createdSubscription.remove();
    };
  }, [loadFeed]);

  useEffect(() => {
    if (uploadProgress?.status !== 'complete') return;
    const timer = setTimeout(() => clearActivePostUploadProgress(uploadProgress), 1600);
    return () => clearTimeout(timer);
  }, [uploadProgress]);

  useEffect(() => {
    if (!uploadProgress?.indeterminate) {
      uploadPulse.setValue(1);
      return;
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(uploadPulse, { toValue: 0.35, duration: 600, useNativeDriver: true, isInteraction: false }),
      Animated.timing(uploadPulse, { toValue: 1, duration: 600, useNativeDriver: true, isInteraction: false }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [uploadProgress?.indeterminate, uploadPulse]);

  const scrollY = useRef(
    new Animated.Value(0),
  ).current;
  const handleFeedScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
    { useNativeDriver: true, listener: updateFloatingPlusOnScroll },
  ), [scrollY, updateFloatingPlusOnScroll]);
  const recordedPostIds = useRef(new Set<string>());
  const postViewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    // Independent accounts on the same device must keep independent view
    // dedupe state. The server remains the final unique-view authority.
    recordedPostIds.current.clear();
    postViewTimers.current.forEach(timer => clearTimeout(timer));
    postViewTimers.current.clear();
  }, [currentUserId]);

  const syncVisiblePostViews = useCallback(() => {
    if (!isFocused || !isAppActive) {
      postViewTimers.current.forEach(clearTimeout);
      postViewTimers.current.clear();
      return;
    }
    const visiblePostIds = visiblePostIdsRef.current;
    const currentPostsById = postsByIdRef.current;
    postViewTimers.current.forEach((timer, postId) => {
      if (!visiblePostIds.has(postId) || !currentPostsById.has(postId)) {
        clearTimeout(timer);
        postViewTimers.current.delete(postId);
      }
    });
    visiblePostIds.forEach(postId => {
      const post = currentPostsById.get(postId);
      if (
        post &&
        currentUserId &&
        post.authorId !== currentUserId &&
        !recordedPostIds.current.has(post.id) &&
        !postViewTimers.current.has(post.id)
      ) {
        const timer = setTimeout(() => {
          postViewTimers.current.delete(post.id);
          recordedPostIds.current.add(post.id);
          recordPostView(post.id)
            .then(created => {
              if (!created) return;
              const expectedViews = Number(post.views) + 1;
              setPosts(current => current.map(item => item.id === post.id
                ? { ...item, views: String(Math.max(Number(item.views), expectedViews)) }
                : item,
              ));
            })
            .catch(() => recordedPostIds.current.delete(post.id));
        }, 750);
        postViewTimers.current.set(post.id, timer);
      }
    });
  }, [currentUserId, isAppActive, isFocused]);
  const syncVisiblePostViewsRef = useRef(syncVisiblePostViews);
  syncVisiblePostViewsRef.current = syncVisiblePostViews;
  useEffect(() => { syncVisiblePostViews(); }, [posts, syncVisiblePostViews]);

  useEffect(() => () => {
    postViewTimers.current.forEach(timer => clearTimeout(timer));
    postViewTimers.current.clear();
  }, []);

  const headerTranslateY = useMemo(() => scrollY.interpolate({
      inputRange: [0, headerHeight + (hasUploadProgress ? UPLOAD_PILL_HEIGHT : 0)],
      outputRange: [0, -headerHeight - (hasUploadProgress ? UPLOAD_PILL_HEIGHT : 0)],
      extrapolate: 'clamp',
    }), [hasUploadProgress, headerHeight, scrollY]);

  const toggleFeedModes = useCallback(() => {
    const nextVisible = !feedModesVisible;
    setFeedModesVisible(nextVisible);
    feedModesProgress.value = withTiming(nextVisible ? 1 : 0, {
      duration: reduceMotion ? 0 : 320,
      easing: Easing.inOut(Easing.cubic),
    });
  }, [feedModesProgress, feedModesVisible, reduceMotion]);

  const onRefresh = useCallback(async () => {
    feedRequestGeneration.current += 1;
    loadingMoreRef.current = false;
    setRefreshing(true);
    try {
      clearAppwriteReadCache();
      invalidateFollowingFeedCache();
      await loadFeed();
    } catch (error) {
      if (__DEV__) console.warn('[Home feed refresh failed]', error instanceof Error ? error.message : error);
      setShowingOfflineFeed(true);
      setFeedUnavailable(true);
      setFeedNotice('Could not refresh feed. Showing the latest saved posts.');
    } finally {
      setRefreshing(false);
    }
  }, [loadFeed]);
  useActiveTabRefresh(navigation, onRefresh);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !nextFeedCursorRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      await loadFeed(true);
    } catch {
      setFeedNotice('Could not load more posts. Pull down to try again.');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [loadFeed]);
  const handleFeedEndReached = useCallback(() => {
    loadMore().catch(() => undefined);
  }, [loadMore]);

  const reconcilePostReaction = useCallback(async (postId: string) => {
    const [postRow, engagement] = await Promise.all([
      getPostById(postId),
      getPostEngagement([postId]),
    ]);
    if (!postRow) return;
    const reaction = engagement.reactions.find(row =>
      row.postId === postId && row.userId === engagement.userId,
    )?.reaction;
    setPosts(current => current.map(post => post.id === postId ? {
      ...post,
      liked: reaction === 'like',
      disliked: reaction === 'dislike',
      likes: postRow.likeCount ?? 0,
      dislikes: postRow.dislikeCount ?? 0,
    } : post));
  }, []);

  const queueReactionRequest = useCallback((id: string, reaction: 'like' | 'dislike') => {
    const previousRequest = reactionRequests.current.get(id) ?? Promise.resolve();
    const request = previousRequest
      .catch(() => undefined)
      .then(() => togglePostReaction(id, reaction));
    reactionRequests.current.set(id, request);
    request
      .catch(error => {
        reactionSyncFailures.current.add(id);
        const message = error instanceof Error ? error.message : 'Could not update reaction.';
        setFeedNotice(message);
      })
      .finally(() => {
        if (reactionRequests.current.get(id) !== request) return;
        reactionRequests.current.delete(id);
        if (reactionSyncFailures.current.delete(id)) {
          // One failed toggle can make a later queued toggle start from a
          // different server state. Refresh only after the complete tap queue
          // drains so the final icon and counters are authoritative again.
          reconcilePostReaction(id).catch(() => undefined);
        }
      });
  }, [reconcilePostReaction]);

  const onLike = useCallback((id: string) => {
    reactionVersions.current.set(id, (reactionVersions.current.get(id) ?? 0) + 1);
    setPosts(current => current.map(post => {
      if (post.id !== id) return post;
      const removeLike = post.liked;
      return {
        ...post,
        liked: !removeLike,
        disliked: false,
        likes: Math.max(0, post.likes + (removeLike ? -1 : 1)),
        dislikes: post.disliked ? Math.max(0, post.dislikes - 1) : post.dislikes,
      };
    }));
    queueReactionRequest(id, 'like');
  }, [queueReactionRequest]);

  const onDislike = useCallback((id: string) => {
    reactionVersions.current.set(id, (reactionVersions.current.get(id) ?? 0) + 1);
    setPosts(current => current.map(post => {
      if (post.id !== id) return post;
      const removeDislike = post.disliked;
      return {
        ...post,
        liked: false,
        disliked: !removeDislike,
        likes: post.liked ? Math.max(0, post.likes - 1) : post.likes,
        dislikes: Math.max(0, post.dislikes + (removeDislike ? -1 : 1)),
      };
    }));
    queueReactionRequest(id, 'dislike');
  }, [queueReactionRequest]);

  const onComment = useCallback((postId: string) => {
    navigation.navigate('CommentScreen', { postId });
  }, [navigation]);

  const reconcileSavedPost = useCallback(async (postId: string) => {
    const [savedIds, postRow] = await Promise.all([
      getSavedPostIdsForPosts([postId]),
      getPostById(postId),
    ]);
    const saved = savedIds.includes(postId);
    setPosts(current => current.map(post => post.id === postId
      ? { ...post, saved, saves: postRow?.saveCount ?? 0 }
      : post));
  }, []);

  const queueSaveRequest = useCallback((postId: string) => {
    const previousRequest = saveRequests.current.get(postId) ?? Promise.resolve();
    const request = previousRequest
      .catch(() => undefined)
      .then(() => toggleSavedPost(postId))
      .then(() => undefined);
    saveRequests.current.set(postId, request);
    request
      .catch(() => {
        saveSyncFailures.current.add(postId);
        setFeedNotice('Could not update saved posts. Please try again.');
      })
      .finally(() => {
        if (saveRequests.current.get(postId) !== request) return;
        saveRequests.current.delete(postId);
        if (saveSyncFailures.current.delete(postId)) {
          reconcileSavedPost(postId).catch(() => undefined);
        }
      });
  }, [reconcileSavedPost]);

  const onSave = useCallback((id: string) => {
    saveVersions.current.set(id, (saveVersions.current.get(id) ?? 0) + 1);
    setPosts(current => current.map(post => post.id === id ? {
      ...post,
      saved: !post.saved,
      saves: Math.max(0, (post.saves ?? 0) + (post.saved ? -1 : 1)),
    } : post));
    queueSaveRequest(id);
  }, [queueSaveRequest]);

  const onShare = useCallback((postId: string, caption: string, mediaUrl: string, isVideo: boolean) => {
    const shareBaseline = postsRef.current.find(post => post.id === postId)?.shares ?? 0;
    setPostToShare({ postId, caption, mediaUrl, isVideo, shareBaseline });
  }, []);

  const onPostShared = useCallback((postId: string, increment: number) => {
    const expectedShares = (postToShare?.postId === postId ? postToShare.shareBaseline : 0) + increment;
    setPosts(current => current.map(post => post.id === postId
      ? { ...post, shares: Math.max(post.shares, expectedShares) }
      : post));
  }, [postToShare]);

  const onPostOptions = useCallback((postId: string, authorId: string, anchor: PostOptionsAnchor) => {
    setPostOptions({ postId, authorId, anchor });
  }, []);

  const onMediaUnavailable = useCallback((postId: string, mediaUrl: string) => {
    setPosts(current => current.flatMap(post => {
      if (post.id !== postId) return [post];
      const mediaIndex = Math.max(
        post.images.indexOf(mediaUrl),
        post.mediaThumbnails?.indexOf(mediaUrl) ?? -1,
      );
      if (mediaIndex < 0) return [post];
      const images = post.images.filter((_: string, index: number) => index !== mediaIndex);
      if (!images.length) return [];
      return [{
        ...post,
        images,
        mediaThumbnails: post.mediaThumbnails?.filter((_: string, index: number) => index !== mediaIndex),
        mediaTypes: post.mediaTypes?.filter((_: string, index: number) => index !== mediaIndex),
      }];
    }));
  }, []);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    if (!postOptions) return;
    const { postId, authorId } = postOptions;
    if (action === 'hide_post' || action === 'not_interested') {
      const current = postsRef.current;
      const index = current.findIndex(post => post.id === postId);
      const hiddenPost = current[index];
      const previousPreferences = feedPreferencesRef.current;
      feedPreferencesRef.current = applyFeedPreference(previousPreferences, postId, authorId,
        action === 'hide_post' ? 'hide' : 'not_interested');
      localHiddenPostIds.current.add(postId);
      setPosts(rows => rows.filter(post => post.id !== postId));
      setFeedUndo(hiddenPost ? { post: hiddenPost, index } : null);
      setFeedNotice('Post hidden from your feed.');
      saveFeedPreference(postId, authorId, action === 'hide_post' ? 'hide' : 'not_interested')
        .catch(() => {
          feedPreferencesRef.current = previousPreferences;
          localHiddenPostIds.current.delete(postId);
          setFeedUndo(null);
          setFeedNotice('Could not save feed preference. Please try again.');
          setPosts(currentRows => {
            const seen = new Set(currentRows.map(post => post.id));
            const restored = [...currentRows];
            current.forEach((post, originalIndex) => {
              if (seen.has(post.id)) return;
              if (post.id !== postId) return;
              restored.splice(Math.min(originalIndex, restored.length), 0, post);
              seen.add(post.id);
            });
            return restored;
          });
        });
      return;
    }
    if (action === 'manage') {
      if (authorId !== currentUserId) return;
      const ownedPost = posts.find(post => post.id === postId);
      if (ownedPost) setPostToManage({ id: postId, settings: ownedPost.interactionSettings });
      return;
    }
    if (action === 'edit') {
      const ownedPost = posts.find(post => post.id === postId);
      if (ownedPost) setPostToEdit({ id: postId, caption: ownedPost.caption || '', title: ownedPost.title || '', locationName: ownedPost.locationName || '' });
      return;
    }
    if (action === 'delete') {
      const deletedPost = posts.find(post => post.id === postId);
      const deletedIndex = posts.findIndex(post => post.id === postId);
      Alert.alert('Delete post?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive', onPress: () => {
            const pendingView = postViewTimers.current.get(postId);
            if (pendingView) clearTimeout(pendingView);
            postViewTimers.current.delete(postId);
            setPosts(current => current.filter(post => post.id !== postId));
            deletePost(postId)
              .then(() => {
                if (focusPostId === postId) navigation.setParams({ focusPostId: undefined });
              })
              .catch(() => {
                if (deletedPost) setPosts(current => {
                  if (current.some(post => post.id === postId)) return current;
                  const restored = [...current];
                  restored.splice(Math.max(0, Math.min(deletedIndex, restored.length)), 0, deletedPost);
                  return restored;
                });
                Alert.alert('Could not delete post', 'Please try again.');
              });
          },
        },
      ]);
      return;
    }
    if (action === 'report') {
      setPostToReport({ postId, authorId });
      return;
    }
    if (action !== 'block') return;
    Alert.alert('Block user?', 'Their posts and chats will be hidden from you.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block', style: 'destructive', onPress: () => {
          blockUser(authorId)
            .then(() => setPosts(current => current.filter(post => post.authorId !== authorId)))
            .catch(error => Alert.alert('Could not block user', error instanceof Error ? error.message : 'Check your connection and try again.'));
        },
      },
    ]);
  }, [currentUserId, focusPostId, navigation, postOptions, posts]);

  const undoHiddenPost = useCallback(() => {
    if (!feedUndo) return;
    const { post, index } = feedUndo;
    localHiddenPostIds.current.delete(post.id);
    feedPreferencesRef.current = applyFeedPreference(feedPreferencesRef.current, post.id, post.authorId, 'undo');
    setPosts(current => {
      if (current.some(item => item.id === post.id)) return current;
      const restored = [...current];
      restored.splice(Math.min(index, restored.length), 0, post);
      return restored;
    });
    setFeedUndo(null);
    setFeedNotice('Post restored.');
    saveFeedPreference(post.id, post.authorId, 'undo').catch(() => {
      setFeedNotice('Could not restore post on your account. Pull down to retry.');
    });
  }, [feedUndo]);

  const savePostEdit = useCallback(async (caption: string, title: string, details: { locationName?: string; taggedUserIds?: string[] }) => {
    if (!postToEdit) return;
    const persistedCaption = formatPostCaption(title, caption);
    await updatePostCaption(postToEdit.id, persistedCaption, details);
    setPosts(current => current.map(post => post.id === postToEdit.id
      ? { ...post, caption, title, locationName: details.locationName ?? post.locationName }
      : post));
  }, [postToEdit]);

  const submitPostReport = useCallback((reason: string) => {
    if (!postToReport) return;
    if (reason === 'Block User') {
      blockUser(postToReport.authorId)
        .then(() => setPosts(current => current.filter(post => post.authorId !== postToReport.authorId)))
        .catch(error => Alert.alert('Could not block user', error instanceof Error ? error.message : 'Check your connection and try again.'));
      return;
    }
    submitReport({ targetId: postToReport.postId, targetType: 'post', reason })
      .then(() => showActionFeedback('Report submitted'))
      .catch(error => Alert.alert('Could not submit report', error instanceof Error ? error.message : 'Check your connection and try again.'));
  }, [postToReport]);

  useEffect(() => {
    const nextId = posts.slice(visibleFeedIndexRef.current + 1, visibleFeedIndexRef.current + 3)
      .find(postContainsInlineVideo)?.id;
    playbackStore.setUpcoming(nextId);
  }, [playbackStore, posts]);


  const openCreatePost = useCallback((mode: 'brief' | 'media') => {
    navigation.navigate('CreatePost', { mode });
  }, [navigation]);
  const openNotifications = useCallback(() => {
    navigation.navigate('Notification');
  }, [navigation]);
  const openHomeVideoViewer = useCallback((postId: string, positionSeconds: number) => {
    navigation.navigate('HomeVideoViewer', {
      focusPostId: postId,
      startAtSeconds: Number.isFinite(positionSeconds) && positionSeconds > 0 ? positionSeconds : undefined,
    });
  }, [navigation]);

  const retryFeedVideo = useCallback(async (postId: string, previousUrl: string) => {
    const generation = getAuthGeneration();
    invalidatePostPlayback(postId);
    const post = await getPostById(postId);
    if (generation !== getAuthGeneration()) throw new Error('Account changed.');
    // Signed links must be refreshed, not silently retried after expiry.
    if (/[?&]token=/.test(previousUrl) && !post.playbackUrls?.length) {
      throw new Error('Video authorization could not be refreshed.');
    }
    setPosts(current => current.map(item => item.id === postId ? {
      ...item,
      images: getPostMediaUrls(post),
      mediaThumbnails: getPostMediaThumbnailUrls(post),
    } : item));
  }, []);

  const renderFeedItem = useCallback(
    ({ item }: { item: (typeof posts)[number] }) => (
      <HomePlaybackCard
        playbackStore={playbackStore}
        navigation={navigation}
        id={item.id}
        authorId={item.authorId}
        currentUserId={currentUserId}
        username={item.username}
        avatarUrl={item.avatarUrl}
        time={item.time}
        locationName={item.locationName}
        taggedPeople={item.taggedPeople}
        images={item.images}
        mediaFit={item.mediaFit}
        mediaType={item.mediaType}
        mediaTypes={item.mediaTypes}
        videoOverlayText={item.videoOverlayText}
        mediaThumbnails={item.mediaThumbnails}
        mediaAspectRatios={item.videoAspectRatios}
        stableVideoFrame
        openStandaloneVideoInVids={false}
        onStandaloneVideoPress={openHomeVideoViewer}
        caption={item.caption}
        title={item.title}
        likes={item.likes}
        dislikes={item.dislikes}
        comments={item.comments}
        shares={item.shares}
        saves={item.saves}
        views={item.views}
        liked={item.liked}
        disliked={item.disliked}
        saved={item.saved}
        interactionSettings={item.interactionSettings}
        reduceMotion={reduceMotion}
        onLike={onLike}
        onDislike={onDislike}
        onComment={onComment}
        onShare={onShare}
        onSave={onSave}
        onMore={onPostOptions}
        onMediaUnavailable={onMediaUnavailable}
        onVideoRetry={retryFeedVideo}
      />
    ),
    [currentUserId, navigation, onComment, onDislike, onLike, onMediaUnavailable, onPostOptions, onSave, onShare, openHomeVideoViewer, playbackStore, reduceMotion, retryFeedVideo],
  );

  const onViewableItemsChanged = useRef(({ viewableItems }: any) => {
    const visibleEntries = viewableItems
      .filter((entry: any) => entry.isViewable && entry.item?.id)
      .sort((left: any, right: any) => (left.index ?? 0) - (right.index ?? 0));
    const nextVisibleIds = new Set<string>(visibleEntries.map((entry: any) => entry.item.id));
    visiblePostIdsRef.current = nextVisibleIds;
    syncVisiblePostViewsRef.current();
    let nextId: string | undefined;
    if (visibleEntries.length) {
      const firstIndex = visibleEntries[0].index ?? 0;
      visibleFeedIndexRef.current = firstIndex;
      nextId = postsRef.current.slice(firstIndex + 1, firstIndex + 3)
        .find(postContainsInlineVideo)?.id;
    }
    // A single owner prevents two inline players from decoding/playing at the
    // same time when adjacent cards briefly meet the visibility threshold.
    playbackStore.setTargets(
      visibleEntries.find((entry: any) => postContainsInlineVideo(entry.item))?.item.id,
      nextId,
      feedRetryWindowIds(postsRef.current, visibleEntries.map((entry: any) => entry.index)),
    );
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 65 }).current;

  return (

    <TabSwipeNavigation activeTab="Home" navigation={navigation}>
    {/* Header owns the top safe area. Applying it again here produced an
        unnecessary gap below the status bar on devices with a notch. */}
    <SafeAreaView edges={['left', 'right', 'bottom']} style={styles.container}>

      <Animated.View
        style={[
          styles.headerContainer,
          {
            transform: [
              {
                translateY:
                  headerTranslateY,
              },
            ],
          },
        ]}>

        <Header
          navigation={navigation}
          onNotificationPress={openNotifications}
          onBrandPress={toggleFeedModes}
          feedModesVisible={feedModesVisible}
        />

        <Reanimated.View
          accessibilityElementsHidden={!feedModesVisible}
          importantForAccessibility={feedModesVisible ? 'auto' : 'no-hide-descendants'}
          pointerEvents={feedModesVisible ? 'auto' : 'none'}
          style={[feedModeAnimatedStyle, { overflow: 'hidden' }]}>
        <View accessibilityRole="tablist" style={styles.feedModeRow}>
          {(['for_you', 'following'] as const).map(mode => (
            <TouchableOpacity
              key={mode}
              accessibilityRole="tab"
              accessibilityState={{ selected: feedMode === mode }}
              accessibilityLabel={mode === 'for_you' ? 'For You feed' : 'Following feed'}
              onPress={() => {
                if (feedMode === mode) return;
                feedListRef.current?.scrollToOffset?.({ offset: 0, animated: false });
                setFeedMode(mode);
              }}
              style={[styles.feedModeButton, feedMode === mode && styles.feedModeButtonSelected]}>
              <Text style={[styles.feedModeText, feedMode === mode && styles.feedModeTextSelected]}>
                {mode === 'for_you' ? 'For You' : 'Following'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
        </Reanimated.View>

        {uploadProgress && (
          <View style={styles.uploadBanner}>
            <View style={styles.uploadTextRow}>
              <Text numberOfLines={1} style={styles.uploadText}>
                {uploadProgress.status === 'failed'
                  ? uploadProgress.error || 'Upload failed'
                  : uploadProgress.status === 'complete'
                    ? uploadProgress.message || 'Post published'
                    : uploadProgress.message || `Uploading post · ${uploadProgress.completed} of ${uploadProgress.total}`}
              </Text>
              {uploadProgress.status === 'uploading' && !uploadProgress.indeterminate && uploadProgress.percent !== undefined ? (
                <Text style={styles.uploadPercent}>{uploadProgress.percent}%</Text>
              ) : null}
              {uploadProgress.status === 'failed' && (
                <TouchableOpacity
                  accessibilityLabel="Retry post upload"
                  accessibilityRole="button"
                  style={styles.uploadRetry}
                  onPress={() => retryFailedPostUpload()}>
                  <Text style={styles.uploadRetryText}>Retry</Text>
                </TouchableOpacity>
              )}
              {uploadProgress.status !== 'complete' && uploadProgress.cancelable !== false && (
                <TouchableOpacity
                  accessibilityLabel={uploadProgress.status === 'failed' ? 'Discard failed post upload' : 'Cancel post upload'}
                  accessibilityRole="button"
                  hitSlop={8}
                  style={styles.uploadCancel}
                  onPress={() => cancelActivePostUpload().catch(() => undefined)}>
                  <Text style={styles.uploadCancelText}>Cancel</Text>
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.uploadTrack}>
              <Animated.View style={[styles.uploadFill, {
                opacity: uploadProgress.indeterminate ? uploadPulse : 1,
                width: uploadProgress.indeterminate ? '35%' : `${Math.max(4, uploadProgress.percent ?? 0)}%`,
              }]} />
            </View>
          </View>
        )}

      </Animated.View>
            <Animated.FlatList
        ref={feedListRef}
        style={{ backgroundColor: palette.background, marginTop: insets.top }}
          data={feedReady && loadedFeedMode === feedMode && feedOwnerIdRef.current === currentUserId ? posts : []}
        keyExtractor={(item) => item.id}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: BOTTOM_NAV_HEIGHT,
        }}
        overScrollMode="always"
        decelerationRate={Platform.OS === 'ios' ? 0.9985 : 0.99}
        refreshControl={
          <MaterialRefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            progressViewOffset={refreshIndicatorOffset}
          />
        }
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={7}
        removeClippedSubviews
        scrollEventThrottle={16}
        onScroll={handleFeedScroll}
        renderItem={renderFeedItem}
        onEndReached={handleFeedEndReached}
        onEndReachedThreshold={0.65}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        ListHeaderComponent={(
          <View>
            <Reanimated.View style={feedModeSpacerStyle} />
            {focusedPostUnavailable && (
              <View style={styles.unavailableBanner}>
                <CircleAlert color={palette.onErrorContainer} size={18} />
                <Text style={styles.unavailableText}>This post was removed or isn&apos;t available to you.</Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss unavailable post message"
                  hitSlop={8}
                  onPress={() => {
                    setFocusedPostUnavailable(false);
                    navigation.setParams({ focusPostId: undefined });
                  }}>
                  <X color={palette.onErrorContainer} size={18} />
                </TouchableOpacity>
              </View>
            )}
            {showingOfflineFeed && posts.length > 0 && (
              <View style={styles.offlineBanner}>
                <Text style={styles.offlineText}>Offline · Showing last saved posts</Text>
              </View>
            )}
          </View>
          )}
        ListFooterComponent={loadingMore
          ? <RoundupLoader size="small" style={styles.feedLoader} />
          : feedReady && !feedUnavailable && !showingOfflineFeed && posts.length > 0 && !nextFeedCursorRef.current
            ? feedMode === 'following' ? <View style={styles.caughtUp}>
                <Text style={styles.caughtUpTitle}>You&apos;re all caught up</Text>
                <Text style={styles.caughtUpText}>You have seen the latest posts from people you follow.</Text>
              </View> : null
            : null}
        ListEmptyComponent={
          feedReady ? (
            <View style={styles.emptyState}>
              {!feedUnavailable && (
                <Animated.View style={[styles.emptyArtwork, { transform: [{ scale: emptyArtScale }] }]}>
                  <NearbyEmptyCat activity={feedMode === 'following' ? 'search' : 'camera'} />
                </Animated.View>
              )}
              <Text style={styles.emptyTitle}>{feedUnavailable ? 'Feed temporarily unavailable' : feedMode === 'following' ? 'No posts from people you follow yet' : 'No posts yet'}</Text>
              <Text style={styles.emptyText}>
                {feedUnavailable
                  ? 'Your saved feed will appear here once it is available. Please try again after the backend is back online.'
                  : feedMode === 'following' ? 'Follow someone to see their posts here.' : 'Your world is waiting — share your first moment.'}
              </Text>
              {feedUnavailable ? (
                <TouchableOpacity
                  style={styles.emptyButton}
                  onPress={() => {
                    feedRequestGeneration.current += 1;
                    setRefreshing(true);
                    clearAppwriteReadCache();
                    loadFeed()
                      .catch(() => setFeedNotice('Feed is still unavailable. Please try again shortly.'))
                      .finally(() => setRefreshing(false));
                  }}>
                  <Text style={styles.emptyButtonText}>Try again</Text>
                </TouchableOpacity>
              ) : feedMode === 'following' ? (
                <TouchableOpacity accessibilityRole="button" style={styles.emptyButton} onPress={() => navigation.navigate('Search')}>
                  <Text style={styles.emptyButtonText}>Find people</Text>
                </TouchableOpacity>
              ) : (
                <CreatePostChoiceButton
                  accessibilityLabel="Create your first post"
                  style={styles.emptyButton}
                  onSelect={mode => navigation.navigate('CreatePost', { mode })}>
                  <Text style={styles.emptyButtonText}>Create your first post</Text>
                </CreatePostChoiceButton>
              )}
            </View>
          ) : (
            <ContentSkeleton variant="feed" count={2} />
          )
        }
      />

      {featureFlags.feed_composer.enabled && (
        <Animated.View
          pointerEvents={floatingPlusVisible ? 'auto' : 'none'}
          style={[
            styles.floatingCreateWrap,
            { bottom: insets.bottom + Layout.bottomNavigationHeight + 16, opacity: floatingPlusOpacity, transform: [{ translateY: floatingPlusTranslateY }] },
          ]}>
          <CreatePostChoiceButton
            accessibilityLabel="Create a new post"
            style={styles.floatingCreateButton}
            onSelect={openCreatePost}>
            <Plus size={27} color={palette.onSurface} strokeWidth={2.3} />
          </CreatePostChoiceButton>
        </Animated.View>
      )}

      {feedNotice ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.feedNotice}>
          <Text style={styles.feedNoticeText}>{feedNotice}</Text>
          {feedUndo ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Undo hide post" onPress={undoHiddenPost}>
            <Text style={styles.feedUndoText}>Undo</Text>
          </TouchableOpacity> : null}
        </View>
      ) : null}

      {postToShare && <ShareBottomSheet
        visible={Boolean(postToShare)}
        postId={postToShare?.postId}
        caption={postToShare?.caption || ''}
        mediaUrl={postToShare?.mediaUrl || ''}
        isVideo={postToShare?.isVideo}
        onClose={() => setPostToShare(null)}
        onShared={onPostShared}
      />}
      <PostOptionsPopover
        anchor={postOptions?.anchor ?? null}
        isOwner={postOptions?.authorId === currentUserId}
        onAction={handlePostOption}
        onClose={() => setPostOptions(null)}
      />
      {postToReport && <ReportBottomSheet
        visible={Boolean(postToReport)}
        title="Report post"
        subtitle="Why are you reporting this post?"
        targetType="post"
        onClose={() => setPostToReport(null)}
        onSubmit={submitPostReport}
      />}
      {postToEdit && <EditPostSheet
        caption={postToEdit?.caption || ''}
        postId={postToEdit?.id}
        locationName={postToEdit?.locationName}
        title={postToEdit?.title}
        visible={Boolean(postToEdit)}
        onClose={() => setPostToEdit(null)}
        onSave={savePostEdit}
      />}
      {postToManage && <ManagePostSheet
        visible={Boolean(postToManage)}
        settings={postToManage?.settings}
        onClose={() => setPostToManage(null)}
        onSave={async settings => {
          if (!postToManage) return;
          const saved = await updatePostInteractionSettings(postToManage.id, settings);
          setPosts(current => current.map(post => post.id === postToManage.id ? { ...post, interactionSettings: saved } : post));
        }}
      />}


    </SafeAreaView>
    </TabSwipeNavigation>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  feedModeRow: {
    alignSelf: 'center',
    backgroundColor: palette.elevation.level1,
    borderRadius: 20,
    flexDirection: 'row',
    height: 40,
    marginBottom: 4,
    padding: 3,
  },
  feedModeButton: { alignItems: 'center', borderRadius: 17, justifyContent: 'center', minWidth: 94, paddingHorizontal: 14 },
  feedModeButtonSelected: { backgroundColor: palette.onSurface },
  feedModeText: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '700' },
  feedModeTextSelected: { color: palette.inverseOnSurface },
  caughtUp: { alignItems: 'center', paddingBottom: 20, paddingHorizontal: 24, paddingTop: 22 },
  caughtUpTitle: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  caughtUpText: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 4, textAlign: 'center' },
  feedUndoText: { color: palette.inverseOnSurface, fontSize: 13, fontWeight: '800', marginLeft: 12, textDecorationLine: 'underline' },

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  floatingCreateWrap: {
    position: 'absolute',
    right: 30,
    zIndex: 120,
  },
  floatingCreateButton: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level3,
    borderColor: palette.outlineVariant,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    height: 56,
    justifyContent: 'center',
    width: 56,
  },

headerContainer: {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  zIndex: 100,
  backgroundColor: palette.background,
},
  uploadBanner: {
    backgroundColor: palette.elevation.level1,
    borderRadius: 20,
    marginBottom: 7,
    marginHorizontal: 12,
    minHeight: 57,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  uploadTextRow: { alignItems: 'center', flexDirection: 'row', minHeight: 26 },
  uploadText: { color: palette.onSurface, flex: 1, fontSize: 12, fontWeight: '700' },
  uploadPercent: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '700', marginLeft: 8 },
  uploadRetry: { marginLeft: 10 },
  uploadCancel: { alignItems: 'center', justifyContent: 'center', marginLeft: 10 },
  uploadCancelText: { color: palette.onSurfaceVariant, fontSize: 12, fontWeight: '700' },
  uploadRetryText: { color: palette.primary, fontSize: 12, fontWeight: '800' },
  uploadTrack: { backgroundColor: palette.outlineVariant, borderRadius: 5, height: 5, marginTop: 6, overflow: 'hidden' },
  uploadFill: { backgroundColor: palette.primary, borderRadius: 5, height: '100%' },
  offlineBanner: { alignSelf: 'center', backgroundColor: palette.inverseSurface, borderRadius: 16, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 6 },
  offlineText: { color: palette.inverseOnSurface, fontSize: 12, fontWeight: '700' },
  unavailableBanner: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: palette.errorContainer,
    borderColor: palette.error,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginBottom: 10,
    maxWidth: 360,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  unavailableText: {
    color: palette.onErrorContainer,
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    marginHorizontal: 9,
  },

  emptyState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingBottom: 44,
    paddingHorizontal: 32,
  },

  emptyArtwork: {
    alignItems: 'center',
    height: 156,
    justifyContent: 'center',
    marginBottom: 12,
    position: 'relative',
    width: 220,
  },

  initialLoader: {
    alignItems: 'center',
    paddingTop: 72,
  },

  emptyTitle: {
    color: palette.onSurface,
    fontSize: 18,
    fontWeight: '700',
  },

  emptyText: {
    color: palette.onSurfaceVariant,
    lineHeight: 20,
    marginTop: 8,
    textAlign: 'center',
  },

  emptyButton: {
    backgroundColor: palette.primary,
    borderRadius: 16,
    marginTop: 18,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },

  emptyButtonText: {
    color: palette.onPrimary,
    fontWeight: '700',
  },
  feedLoader: {
    paddingVertical: 18,
  },
  feedNotice: {
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: palette.inverseSurface,
    borderRadius: 18,
    bottom: 112,
    flexDirection: 'row',
    maxWidth: '90%',
    paddingHorizontal: 14,
    paddingVertical: 9,
    position: 'absolute',
    zIndex: 130,
  },
  feedNoticeText: { color: palette.inverseOnSurface, fontSize: 13, fontWeight: '700', textAlign: 'center' },

});
