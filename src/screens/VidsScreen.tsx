import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, AppState, DeviceEventEmitter, FlatList, Image, Pressable, ScrollView, StyleSheet, TouchableOpacity, useWindowDimensions, View, type GestureResponderEvent } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import RoundupStatusBar from '../components/RoundupStatusBar';
import { useIsFocused, useScrollToTop } from '@react-navigation/native';
import useActiveTabRefresh from '../hooks/useActiveTabRefresh';
import useDismissOnlyTouch from '../hooks/useDismissOnlyTouch';
import useVisibleMediaRetry from '../hooks/useVisibleMediaRetry';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Video, { ViewType } from 'react-native-video';
import { ArrowLeft, Bookmark, CircleAlert, Heart, ListFilter, MapPin, MessageCircle, Pause, Play, RotateCcw, ThumbsDown, X } from 'lucide-react-native';
import PostShareIcon from '../components/PostShareIcon';
import TabSwipeNavigation from '../components/TabSwipeNavigation';
import RoundupLoader from '../components/RoundupLoader';
import { showActionFeedback } from '../utils/actionFeedback';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import MaterialWaveProgress from '../components/MaterialWaveProgress';
import useNavigationScrollMotion from '../hooks/useNavigationScrollMotion';
import ShareBottomSheet from '../components/ShareBottomSheet';
import LikedBySheet from '../components/LikedBySheet';
import ReportBottomSheet from '../components/ReportBottomSheet';
import EditPostSheet from '../components/EditPostSheet';
import ManagePostSheet from '../components/ManagePostSheet';
import CatAvatar from '../components/CatAvatar';
import InlineFollowButton from '../components/InlineFollowButton';
import MentionHashtagText from '../components/MentionHashtagText';
import PostOptionsPopover, { createPostOptionsAnchor, type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import { deletePost, getPostById, getPostEngagement, getPostInteractionSettings, getPostPrimaryVideo, getSavedPostIdsForPosts, hydratePostPlayback, invalidatePostPlayback, isRenderablePost, isStandaloneVideoPost, listPostTags, listPostsByAuthorPage, listVideoPosts, recordPostView, togglePostReaction, toggleSavedPost, updatePostCaption, updatePostInteractionSettings, type PostInteractionSettings, type PostRow } from '../services/appwriteContent';
import { getProfileByUsername, loadProfileIdentitiesForUsers, loadSocialDataForUsers } from '../services/appwriteSocial';
import { useAppActions } from '../context/AppDataContext';
import { clearAppwriteReadCache } from '../services/appwrite';
import { readOfflineCache, writeOfflineCache } from '../services/offlineCache';
import { getAuthGeneration, getRememberedUserId } from '../services/appwriteAuth';
import { listBlockedUserIds } from '../services/appwriteSafety';
import { subscribeToProfileRows, subscribeToTableRowIds } from '../services/appwriteRealtime';
import { blockUser } from '../services/appwriteSafety';
import { submitReport } from '../services/appwriteModeration';
import {
  cancelFollowRequest,
  createFollowRequest,
  listPendingFollowRequestRecipientIds,
} from '../services/appwriteFollowRequests';
import { useMediaPlayback } from '../context/MediaPlaybackContext';
import useReducedMotion from '../hooks/useReducedMotion';
import Motion from '../theme/motion';
import { listRecommendedPosts, RecommendationsNotDeployedError } from '../services/recommendations';
import { Colors, Layout, roundupDarkTheme } from '../theme';
import VideoTextOverlay from '../components/VideoTextOverlay';

const darkPalette = roundupDarkTheme.colors;

type Reel = {
  id: string;
  authorId: string;
  mediaUrl: string;
  posterUrl: string;
  caption: string;
  username: string;
  avatar: string;
  likes: number;
  dislikes: number;
  comments: number;
  views: number;
  liked: boolean;
  disliked: boolean;
  saved: boolean;
  saves: number;
  interactionSettings: PostInteractionSettings;
  following: boolean;
  privateAccount: boolean;
  followRequested: boolean;
  isOwn: boolean;
  playbackRate: number;
  videoMuted: boolean;
  videoOverlayText: string;
  visibility: string;
  locationName: string;
  taggedPeople: Array<{ id: string; username: string }>;
};

// BottomNavigation is 56dp tall and sits 1dp above the bottom safe area.
// Use the same source of truth so the player ends exactly at its upper edge.
const APP_NAV_SPACE = Layout.bottomNavigationHeight + 1;
const OFFLINE_VIDS_LIMIT = 36;
const ACTION_ICON_SIZE = 25;
const SECONDARY_ACTION_ICON_SIZE = 23;
const VIDS_BUFFER_CONFIG = {
  minBufferMs: 800,
  maxBufferMs: 8_000,
  bufferForPlaybackMs: 250,
  bufferForPlaybackAfterRebufferMs: 500,
  backBufferDurationMs: 0,
  cacheSizeMB: 128,
};
const isFullHeightVerticalVideo = (sourceAspectRatio: number | undefined) =>
  Boolean(sourceAspectRatio && sourceAspectRatio <= 0.7);
const containedVideoFrame = (sourceAspectRatio: number | undefined, viewportWidth: number, viewportHeight: number) => {
  if (!sourceAspectRatio || !Number.isFinite(sourceAspectRatio) || sourceAspectRatio <= 0) {
    return { height: viewportHeight, left: 0, top: 0, width: viewportWidth };
  }
  const viewportAspectRatio = viewportWidth / viewportHeight;
  if (sourceAspectRatio >= viewportAspectRatio) {
    const fittedHeight = viewportWidth / sourceAspectRatio;
    return { height: fittedHeight, left: 0, top: (viewportHeight - fittedHeight) / 2, width: viewportWidth };
  }
  const fittedWidth = viewportHeight * sourceAspectRatio;
  return { height: viewportHeight, left: (viewportWidth - fittedWidth) / 2, top: 0, width: fittedWidth };
};
const formatViews = (count: number) => count >= 1_000
  ? `${(count / 1_000).toFixed(count >= 10_000 ? 0 : 1)}K`
  : String(count);

function VidsAvatar({ uri, seed }: { uri?: string; seed: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  if (uri && !failed) {
    return <Image source={{ uri }} style={styles.avatarImage} onError={() => setFailed(true)} />;
  }
  return <CatAvatar seed={seed} size={34} />;
}

export default function VidsScreen({ navigation, route }: any) {
  const navigationScroll = useNavigationScrollMotion('Vids');
  const isHomeViewer = route?.name === 'HomeVideoViewer';
  const isFocused = useIsFocused();
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Keep the complete vid canvas between the system status bar and Roundup's
  // floating navigation. The black canvas plus `contain` below letterboxes
  // every source ratio (landscape, square, 4:5 or portrait) without cropping.
  const [measuredReelHeight, setMeasuredReelHeight] = useState(0);
  // The navigator can reserve a different viewport than Dimensions reports,
  // especially when Android changes the translucent status-bar inset. Snap
  // pages must use the FlatList's measured viewport, not the window estimate.
  const reelHeight = measuredReelHeight || Math.max(1, height - insets.top - insets.bottom - APP_NAV_SPACE);
  const { toggleFollowing } = useAppActions();
  const reduceMotion = useReducedMotion();
  const { vidsMuted: muted } = useMediaPlayback();
  const [reels, setReels] = useState<Reel[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [showingOfflineVids, setShowingOfflineVids] = useState(false);
  const [vidsUnavailable, setVidsUnavailable] = useState(false);
  const [focusedVidUnavailable, setFocusedVidUnavailable] = useState(false);
  const [cacheOwnerId, setCacheOwnerId] = useState('');
  const reelsListRef = useRef<FlatList<Reel>>(null);
  useScrollToTop(reelsListRef);
  const previousReelHeightRef = useRef(0);
  const [activeReelId, setActiveReelId] = useState<string>();
  const activeReelIdRef = useRef<string | undefined>(undefined);
  const isFocusedRef = useRef(isFocused);
  const [manuallyPausedReelId, setManuallyPausedReelId] = useState<string>();
  const [bufferingReels, setBufferingReels] = useState<Record<string, boolean>>({});
  const [failedReels, setFailedReels] = useState<Record<string, boolean>>({});
  const [videoAspectRatios, setVideoAspectRatios] = useState<Record<string, number>>({});
  const [expandedCaptionId, setExpandedCaptionId] = useState<string>();
  const [retryVersions, setRetryVersions] = useState<Record<string, number>>({});
  const retryingVideoIds = useRef(new Set<string>());
  const retryMounted = useRef(true);
  useEffect(() => {
    retryMounted.current = true;
    return () => { retryMounted.current = false; };
  }, []);
  const [playback, setPlayback] = useState({ duration: 0, position: 0 });
  const videoSourceCache = useRef(new Map<string, { uri: string; bufferConfig: typeof VIDS_BUFFER_CONFIG }>());
  const videoSourceFor = useCallback((uri: string) => {
    const cached = videoSourceCache.current.get(uri);
    if (cached) return cached;
    const source = { uri, bufferConfig: VIDS_BUFFER_CONFIG };
    videoSourceCache.current.set(uri, source);
    if (videoSourceCache.current.size > 8) {
      const oldestUri = videoSourceCache.current.keys().next().value;
      if (oldestUri) videoSourceCache.current.delete(oldestUri);
    }
    return source;
  }, []);
  const [scrubbingPosition, setScrubbingPosition] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [progressWidth, setProgressWidth] = useState(0);
  const progressPageX = useRef(0);
  const latestScrubPageX = useRef<number | undefined>(undefined);
  const lastLiveScrubSeekAt = useRef(0);
  const progressRef = useRef<View>(null);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const isAppActiveRef = useRef(isAppActive);
  const viewedReels = useRef(new Set<string>());
  const reelViewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const visibleAuthorIds = useRef<string[]>([]);
  const reactionRequests = useRef(new Map<string, Promise<void>>());
  const reactionSyncFailures = useRef(new Set<string>());
  const followRequests = useRef(new Set<string>());
  const saveRequests = useRef(new Map<string, Promise<void>>());
  const saveSyncFailures = useRef(new Set<string>());
  const longPressedReelId = useRef<string | undefined>(undefined);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;
  const videoRefs = useRef<Record<string, any>>({});
  const loadedVideoIds = useRef(new Set<string>());
  const pendingFeedSeek = useRef<{ postId: string; seconds: number } | undefined>(undefined);
  const nextVidsCursorRef = useRef<string | undefined>(undefined);
  const vidsRequestGeneration = useRef(0);
  const liveVidsAppliedRef = useRef(false);
  const cacheOwnerIdRef = useRef('');
  const loadingMoreRef = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastTap = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const dismissCaption = useCallback(() => {
    setExpandedCaptionId(undefined);
    if (tapTimer.current) clearTimeout(tapTimer.current);
    tapTimer.current = undefined;
    lastTap.current = { id: '', at: 0 };
  }, []);
  const { beginTouch: beginCaptionTouch, consumePress: consumeCaptionTouch } = useDismissOnlyTouch(expandedCaptionId, dismissCaption);
  const likeBurstScale = useRef(new Animated.Value(0)).current;
  const [likeBurst, setLikeBurst] = useState<{ id: string; x: number; y: number }>();
  const [playbackIndicator, setPlaybackIndicator] = useState<{ id: string; paused: boolean }>();
  const playbackIndicatorScale = useRef(new Animated.Value(0)).current;
  const likeActionScale = useRef(new Animated.Value(1)).current;
  const dislikeActionScale = useRef(new Animated.Value(1)).current;
  const saveActionScale = useRef(new Animated.Value(1)).current;
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; mediaUrl: string; isVideo: true } | null>(null);
  const [likedByPostId, setLikedByPostId] = useState<string | null>(null);
  const [postToReport, setPostToReport] = useState<{ postId: string; authorId: string } | null>(null);
  const [reelToEdit, setReelToEdit] = useState<Reel | null>(null);
  const [postOptions, setPostOptions] = useState<{ reel: Reel; anchor: PostOptionsAnchor } | null>(null);
  const [reelToManage, setReelToManage] = useState<Reel | null>(null);
  const focusPostId = route?.params?.focusPostId as string | undefined;
  const profileAuthorId = route?.params?.profileAuthorId as string | undefined;
  const startAtSeconds = route?.params?.startAtSeconds as number | undefined;

  useEffect(() => {
    if (!focusPostId || !startAtSeconds || !Number.isFinite(startAtSeconds)) {
      pendingFeedSeek.current = undefined;
      return;
    }
    pendingFeedSeek.current = { postId: focusPostId, seconds: startAtSeconds };
    if (loadedVideoIds.current.has(focusPostId) && videoRefs.current[focusPostId]) {
      videoRefs.current[focusPostId].seek(startAtSeconds);
      pendingFeedSeek.current = undefined;
    }
  }, [focusPostId, startAtSeconds]);

  useEffect(() => () => {
    if (tapTimer.current) clearTimeout(tapTimer.current);
    videoRefs.current = {};
  }, []);

  useEffect(() => {
    if (!reduceMotion) return;
    likeBurstScale.stopAnimation();
    playbackIndicatorScale.stopAnimation();
    setLikeBurst(undefined);
    setPlaybackIndicator(undefined);
  }, [likeBurstScale, playbackIndicatorScale, reduceMotion]);

  useEffect(() => {
    activeReelIdRef.current = activeReelId;
    setPlayback({ duration: 0, position: 0 });
    setScrubbingPosition(0);
    setIsScrubbing(false);
    latestScrubPageX.current = undefined;
  }, [activeReelId]);

  useEffect(() => {
    isFocusedRef.current = isFocused;
    if (isFocused) return;
    reelViewTimers.current.forEach(clearTimeout);
    reelViewTimers.current.clear();
  }, [isFocused]);

  useEffect(() => {
    if (isFocused || !tapTimer.current) return;
    clearTimeout(tapTimer.current);
    tapTimer.current = undefined;
  }, [isFocused]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    isAppActiveRef.current = isAppActive;
    if (isAppActive) return;
    reelViewTimers.current.forEach(clearTimeout);
    reelViewTimers.current.clear();
  }, [isAppActive]);

  useEffect(() => () => {
    reelViewTimers.current.forEach(clearTimeout);
    reelViewTimers.current.clear();
  }, []);

  const loadReels = useCallback(async (append = false, preserveExisting = false, refreshOrder = false) => {
    const requestGeneration = append
      ? vidsRequestGeneration.current
      : ++vidsRequestGeneration.current;
    const cursor = append ? nextVidsCursorRef.current : undefined;
    if (append && !cursor) return;
    const [feedPage, focusedPost] = await Promise.all([
      profileAuthorId ? (async () => {
        let pageCursor = cursor;
        const seenCursors = new Set<string>();
        let page: { rows: PostRow[]; nextCursor?: string };
        do {
          page = await listPostsByAuthorPage(profileAuthorId, pageCursor);
          const videos = page.rows.filter(isStandaloneVideoPost);
          if (videos.length || !page.nextCursor || seenCursors.has(page.nextCursor)) {
            return { rows: videos, nextCursor: page.nextCursor };
          }
          seenCursors.add(page.nextCursor);
          pageCursor = page.nextCursor;
        } while (true);
      })() : listRecommendedPosts('vids', cursor).catch(error => {
        if (error instanceof RecommendationsNotDeployedError) return listVideoPosts(cursor, { hydratePlayback: false });
        throw error;
      }),
      !append && focusPostId ? getPostById(focusPostId).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    let feedRows = focusedPost && isRenderablePost(focusedPost) && isStandaloneVideoPost(focusedPost) && (!profileAuthorId || focusedPost.authorId === profileAuthorId)
      ? [focusedPost, ...feedPage.rows.filter(post => post.$id !== focusedPost.$id)]
      : feedPage.rows;
    if (refreshOrder && !append && !profileAuthorId && !focusPostId) {
      if (feedRows.length > 1 && feedRows[0].$id === activeReelIdRef.current) {
        feedRows = [...feedRows.slice(1), feedRows[0]];
      }
    }
    const postIds = feedRows.map(post => post.$id);
    const authorIds = feedRows.map(post => post.authorId);
    const enhancementsPromise = Promise.all([
      listPostTags(postIds).catch(() => null),
      getPostEngagement(postIds).catch(() => null),
      getSavedPostIdsForPosts(postIds).catch(() => null),
    ]);
    const followStatesPromise = loadSocialDataForUsers(authorIds).catch(() => undefined);
    // A playable first frame needs only identity and safety data. Following
    // rows are hydrated below after the reel is already visible.
    const [authorizedRows, social, blockedUserIds] = await Promise.all([
      hydratePostPlayback(feedRows),
      loadProfileIdentitiesForUsers(authorIds),
      listBlockedUserIds(),
    ]);
    if (requestGeneration !== vidsRequestGeneration.current) return;
    if (!append && focusPostId) {
      setFocusedVidUnavailable(
        !focusedPost ||
        !isRenderablePost(focusedPost) ||
        !isStandaloneVideoPost(focusedPost) ||
        (Boolean(profileAuthorId) && focusedPost.authorId !== profileAuthorId) ||
        blockedUserIds.has(focusedPost.authorId),
      );
    } else if (!focusPostId) {
      setFocusedVidUnavailable(false);
    }
    const profilesById = new Map(social.profiles.map(profile => [profile.$id, profile]));
    const accountChanged = Boolean(cacheOwnerIdRef.current && cacheOwnerIdRef.current !== social.currentUser.$id);
    cacheOwnerIdRef.current = social.currentUser.$id;
    setCacheOwnerId(social.currentUser.$id);
    const mapped = authorizedRows
      .filter(post => isRenderablePost(post) && isStandaloneVideoPost(post) && !blockedUserIds.has(post.authorId))
      .map(post => {
        const author = profilesById.get(post.authorId);
        const primaryVideo = getPostPrimaryVideo(post);
        return {
          id: post.$id,
          authorId: post.authorId,
          mediaUrl: primaryVideo.mediaUrl,
          posterUrl: primaryVideo.thumbnailUrl,
          caption: post.caption || '',
          username: author?.username || author?.name || 'Roundup member',
          avatar: author?.avatarUrl || '',
          likes: post.likeCount ?? 0,
          dislikes: post.dislikeCount ?? 0,
          comments: post.commentCount ?? 0,
          views: post.viewCount ?? 0,
          liked: false,
          disliked: false,
          saved: false,
          saves: post.saveCount ?? 0,
          interactionSettings: getPostInteractionSettings(post),
          following: false,
          privateAccount: Boolean(author?.isPrivate),
          followRequested: false,
          isOwn: post.authorId === social.currentUser.$id,
          playbackRate: Math.min(2, Math.max(0.5, post.playbackRate || 1)),
          videoMuted: Boolean(post.videoMuted),
          videoOverlayText: post.videoOverlayText || '',
          visibility: post.visibility,
          locationName: post.locationName || '',
          taggedPeople: [],
        };
      });
    liveVidsAppliedRef.current = true;
    setReels(current => {
      const previous = accountChanged ? [] : current;
      const currentById = new Map(previous.map(reel => [reel.id, reel]));
      const updatedPage = mapped.map(reel => {
        const existing = currentById.get(reel.id);
        return existing ? {
          ...reel,
          disliked: existing.disliked,
          followRequested: existing.followRequested,
          following: existing.following,
          liked: existing.liked,
          saved: existing.saved,
          saves: existing.saves,
          taggedPeople: existing.taggedPeople,
        } : reel;
      });
      if (append) return [...previous, ...updatedPage.filter(reel => !currentById.has(reel.id))];
      if (preserveExisting && !accountChanged) {
        const refreshedIds = new Set(updatedPage.map(reel => reel.id));
        return [...updatedPage, ...previous.filter(reel => !refreshedIds.has(reel.id))];
      }
      return updatedPage;
    });
    if (!append && (!preserveExisting || accountChanged)) {
      setActiveReelId(mapped[0]?.id);
      setShowingOfflineVids(false);
      setVidsUnavailable(false);
    }
    if (!preserveExisting || accountChanged) {
      nextVidsCursorRef.current = feedPage.nextCursor;
    }

    // Follow-request badges and profiles that only appear in tags are visual
    // enhancements. Resolve them after the playable first page is visible.
    (async () => {
      const [[tagRows, engagement, savedPostIds], followSocial] = await Promise.all([
        enhancementsPromise,
        followStatesPromise,
      ]);
      const followingIds = new Set(followSocial?.follows.map(follow => follow.followingId) ?? []);
      const missingTaggedIds = [...new Set((tagRows ?? [])
        .map(row => row.userId)
        .filter(userId => userId && !profilesById.has(userId)))];
      const [taggedProfiles, pendingRequestIds] = await Promise.all([
        missingTaggedIds.length
          ? loadProfileIdentitiesForUsers(missingTaggedIds).then(result => result.profiles)
          : Promise.resolve([]),
        listPendingFollowRequestRecipientIds(
          (followSocial?.profiles ?? social.profiles)
            .filter(profile => profile.isPrivate && !followingIds.has(profile.$id))
            .map(profile => profile.$id),
        ).catch(() => new Set<string>()),
      ]);
      if (requestGeneration !== vidsRequestGeneration.current) return;
      const allProfiles = new Map(
        [...social.profiles, ...(followSocial?.profiles ?? []), ...taggedProfiles]
          .map(profile => [profile.$id, profile]),
      );
      const currentReactions = new Map<string, 'like' | 'dislike'>();
      engagement?.reactions.forEach(reaction => {
        if (reaction.userId === engagement.userId) currentReactions.set(reaction.postId, reaction.reaction);
      });
      const savedIds = savedPostIds ? new Set(savedPostIds) : null;
      const pagePostIds = new Set(postIds);
      const tagsByPostId = new Map<string, NonNullable<typeof tagRows>>();
      (tagRows ?? []).forEach(tag => {
        const tags = tagsByPostId.get(tag.postId) ?? [];
        tags.push(tag);
        tagsByPostId.set(tag.postId, tags);
      });
      setReels(current => current.map(reel => pagePostIds.has(reel.id) ? {
        ...reel,
        disliked: !engagement || reactionRequests.current.has(reel.id)
          ? reel.disliked
          : currentReactions.get(reel.id) === 'dislike',
        followRequested: followSocial ? pendingRequestIds.has(reel.authorId) : reel.followRequested,
        following: followSocial ? followingIds.has(reel.authorId) : reel.following,
        liked: !engagement || reactionRequests.current.has(reel.id)
          ? reel.liked
          : currentReactions.get(reel.id) === 'like',
        saved: !savedIds || saveRequests.current.has(reel.id) ? reel.saved : savedIds.has(reel.id),
        saves: reel.saves,
        privateAccount: Boolean(allProfiles.get(reel.authorId)?.isPrivate),
        taggedPeople: !tagRows ? reel.taggedPeople : (tagsByPostId.get(reel.id) ?? [])
          .flatMap(tag => {
            const profile = allProfiles.get(tag.userId);
            return profile ? [{
              id: profile.$id,
              username: profile.username || profile.name || 'user',
            }] : [];
          }),
      } : reel));
    })().catch(() => undefined);
  }, [focusPostId, profileAuthorId]);

  useEffect(() => {
    visibleAuthorIds.current = [...new Set(reels.map(reel => reel.authorId))];
    if (!reels.some(reel => reel.id === activeReelId)) setActiveReelId(reels[0]?.id);
  }, [activeReelId, reels]);

  useEffect(() => {
    setPlayback({ duration: 0, position: 0 });
    setScrubbingPosition(0);
    setIsScrubbing(false);
  }, [activeReelId]);

  const subscribedReelIds = reels.map(reel => reel.id).join('|');
  const subscribedAuthorIds = [...new Set(reels.map(reel => reel.authorId).filter(Boolean))].join('|');

  useEffect(() => {
    if (!isFocused || !subscribedAuthorIds) return;
    return subscribeToProfileRows(subscribedAuthorIds.split('|'), profileRow => {
      setReels(current => current.map(reel => reel.authorId === profileRow.$id ? {
        ...reel,
        avatar: profileRow.avatarUrl ?? reel.avatar,
        privateAccount: Boolean(profileRow.isPrivate),
        username: profileRow.username || profileRow.name || reel.username,
      } : reel));
    });
  }, [isFocused, subscribedAuthorIds]);

  useEffect(() => {
    if (!cacheOwnerId || loading || showingOfflineVids || vidsUnavailable) return;
    const timer = setTimeout(() => {
      const cacheableVids = reels.filter(reel =>
        reel.visibility === 'public' &&
        !/[?&]token=/.test(reel.mediaUrl) &&
        !/[?&]token=/.test(reel.posterUrl),
      ).slice(0, OFFLINE_VIDS_LIMIT);
      writeOfflineCache('vids-v2', cacheOwnerId, cacheableVids).catch(() => undefined);
    }, 1200);
    return () => clearTimeout(timer);
  }, [cacheOwnerId, loading, reels, showingOfflineVids, vidsUnavailable]);

  useEffect(() => {
    const refreshFollowStates = async (event?: {
      recipientId?: string;
      requesterId?: string;
      userIds?: string[];
    }) => {
      const authorIds = visibleAuthorIds.current;
      if (!authorIds.length) return;
      const changedIds = event?.userIds
        ?? [event?.recipientId, event?.requesterId].filter(Boolean) as string[];
      if (changedIds.length && !changedIds.some(id => authorIds.includes(id))) return;
      const social = await loadSocialDataForUsers(authorIds);
      const profilesById = new Map(social.profiles.map(profile => [profile.$id, profile]));
      const followingIds = new Set(social.follows.map(follow => follow.followingId));
      const pendingIds = await listPendingFollowRequestRecipientIds(
        social.profiles
          .filter(profile => profile.isPrivate && !followingIds.has(profile.$id))
          .map(profile => profile.$id),
      ).catch(() => new Set<string>());
      setReels(current => current.map(reel => ({
        ...reel,
        following: followingIds.has(reel.authorId),
        privateAccount: Boolean(profilesById.get(reel.authorId)?.isPrivate),
        followRequested: pendingIds.has(reel.authorId),
      })));
    };
    const social = DeviceEventEmitter.addListener('roundup:social-graph-updated', event => {
      refreshFollowStates(event).catch(() => undefined);
    });
    const followUpdate = DeviceEventEmitter.addListener('roundup:follow-state-changed', event => {
      if (!event?.userId || typeof event.following !== 'boolean') return;
      setReels(current => current.map(reel => reel.authorId === event.userId
        ? { ...reel, following: event.following, followRequested: false }
        : reel));
    });
    const requests = DeviceEventEmitter.addListener('roundup:follow-request-updated', event => {
      refreshFollowStates(event).catch(() => undefined);
    });
    return () => {
      social.remove();
      followUpdate.remove();
      requests.remove();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadReels().catch(() => {
      if (cancelled) return;
      // Keep only real cached videos while offline. A fake reel makes a
      // network failure appear as someone else's uploaded content.
      setShowingOfflineVids(true);
      setVidsUnavailable(true);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });

    // A Home-opened viewer must begin with the tapped video, never a cached
    // unrelated Vid while the selected post is still being authorized.
    if (isHomeViewer) return () => { cancelled = true; };

    getRememberedUserId()
      .then(async ownerId => ({ ownerId, cached: await readOfflineCache<Reel[]>('vids-v2', ownerId) }))
      .then(async ({ ownerId, cached }) => {
        if (!ownerId || cancelled || liveVidsAppliedRef.current || !cached?.length) return;
        if (await getRememberedUserId() !== ownerId || cancelled || liveVidsAppliedRef.current) return;
        if (cacheOwnerIdRef.current && cacheOwnerIdRef.current !== ownerId) return;
        cacheOwnerIdRef.current = ownerId;
        setCacheOwnerId(ownerId);
        setReels(cached);
        setActiveReelId(cached[0]?.id);
        setShowingOfflineVids(true);
        // Do not cover usable cached videos with a full-screen loader while
        // playback authorization and engagement refresh in the background.
        setLoading(false);
    }).catch(() => undefined);

    return () => { cancelled = true; };
  }, [isHomeViewer, loadReels]);

  useEffect(() => {
    if (!isFocused) return;
    const reelIds = subscribedReelIds ? subscribedReelIds.split('|') : [];
    return subscribeToTableRowIds<any>('posts', reelIds, (row, events) => {
      if (events?.some(event => event.endsWith('.delete'))) {
        setReels(current => current.filter(reel => reel.id !== row.$id));
        return;
      }
      setReels(current => current.map(reel => reel.id === row.$id ? {
        ...reel,
        caption: row.caption ?? reel.caption,
        comments: row.commentCount ?? reel.comments,
        dislikes: row.dislikeCount ?? reel.dislikes,
        likes: row.likeCount ?? reel.likes,
        saves: row.saveCount ?? reel.saves,
        views: row.viewCount ?? reel.views,
        visibility: row.visibility ?? reel.visibility,
      } : reel));
    });
  }, [isFocused, subscribedReelIds]);

  const reconcilePostReaction = useCallback(async (postId: string) => {
    const [postRow, engagement] = await Promise.all([
      getPostById(postId),
      getPostEngagement([postId]),
    ]);
    if (!postRow) return;
    const currentReaction = engagement.reactions.find(row =>
      row.postId === postId && row.userId === engagement.userId,
    )?.reaction;
    setReels(current => current.map(reel => reel.id === postId ? {
      ...reel,
      liked: currentReaction === 'like',
      disliked: currentReaction === 'dislike',
      likes: postRow.likeCount ?? 0,
      dislikes: postRow.dislikeCount ?? 0,
    } : reel));
  }, []);

  const queueReactionRequest = useCallback((id: string, reaction: 'like' | 'dislike') => {
    const previousRequest = reactionRequests.current.get(id) ?? Promise.resolve();
    const request = previousRequest.catch(() => undefined).then(() => togglePostReaction(id, reaction));
    reactionRequests.current.set(id, request);
    request.catch(() => reactionSyncFailures.current.add(id)).finally(() => {
      if (reactionRequests.current.get(id) !== request) return;
      reactionRequests.current.delete(id);
      if (reactionSyncFailures.current.delete(id)) reconcilePostReaction(id).catch(() => undefined);
    });
  }, [reconcilePostReaction]);

  const toggleReaction = useCallback((id: string, reaction: 'like' | 'dislike') => {
    setReels(current => current.map(reel => {
      if (reel.id !== id) return reel;
      const wasSelected = reaction === 'like' ? reel.liked : reel.disliked;
      return {
        ...reel,
        liked: reaction === 'like' ? !wasSelected : false,
        disliked: reaction === 'dislike' ? !wasSelected : false,
        likes: reaction === 'like' ? Math.max(0, reel.likes + (wasSelected ? -1 : 1)) : Math.max(0, reel.likes - (reel.liked ? 1 : 0)),
        dislikes: reaction === 'dislike' ? Math.max(0, reel.dislikes + (wasSelected ? -1 : 1)) : Math.max(0, reel.dislikes - (reel.disliked ? 1 : 0)),
      };
    }));
    queueReactionRequest(id, reaction);
  }, [queueReactionRequest]);

  const animateAction = useCallback((scale: Animated.Value, spring = false) => {
    if (reduceMotion) return;
    Animated.sequence([
      Animated.timing(scale, {
        toValue: spring ? 0.82 : 0.9,
        duration: Motion.instant,
        useNativeDriver: true,
      }),
      spring
        ? Animated.spring(scale, { toValue: 1, ...Motion.spring, useNativeDriver: true })
        : Animated.timing(scale, { toValue: 1, duration: 130, useNativeDriver: true }),
    ]).start();
  }, [reduceMotion]);

  const reconcileSavedPost = useCallback(async (postId: string) => {
    const [savedIds, postRow] = await Promise.all([
      getSavedPostIdsForPosts([postId]),
      getPostById(postId),
    ]);
    const saved = savedIds.includes(postId);
    setReels(current => current.map(reel => reel.id === postId
      ? { ...reel, saved, saves: postRow?.saveCount ?? 0 }
      : reel));
  }, []);

  const handleToggleSaved = useCallback((id: string) => {
    setReels(current => current.map(reel => reel.id === id ? {
      ...reel,
      saved: !reel.saved,
      saves: Math.max(0, reel.saves + (reel.saved ? -1 : 1)),
    } : reel));
    const previousRequest = saveRequests.current.get(id) ?? Promise.resolve();
    const request = previousRequest
      .catch(() => undefined)
      .then(() => toggleSavedPost(id))
      .then(() => undefined);
    saveRequests.current.set(id, request);
    request
      .catch(() => {
        saveSyncFailures.current.add(id);
        Alert.alert('Could not update saved posts', 'Check your connection and try again.');
      })
      .finally(() => {
        if (saveRequests.current.get(id) !== request) return;
        saveRequests.current.delete(id);
        if (saveSyncFailures.current.delete(id)) reconcileSavedPost(id).catch(() => undefined);
      });
  }, [reconcileSavedPost]);

  const scrubVideo = useCallback((reelId: string, pageX: number, commit = false) => {
    if (!progressWidth || !playback.duration || !Number.isFinite(pageX)) return;
    const locationX = pageX - progressPageX.current;
    const position = Math.max(0, Math.min(
      playback.duration,
      (locationX / progressWidth) * playback.duration,
    ));
    setScrubbingPosition(position);
    const now = Date.now();
    // Seek while the finger moves so scrubbing controls the actual frame, but
    // cap native seek calls to avoid flooding ExoPlayer on every touch pixel.
    if (commit || now - lastLiveScrubSeekAt.current >= 60) {
      lastLiveScrubSeekAt.current = now;
      videoRefs.current[reelId]?.seek(position);
    }
    if (commit) setPlayback(current => ({ ...current, position }));
  }, [playback.duration, progressWidth]);

  const scrubVideoRef = useRef(scrubVideo);
  useEffect(() => {
    scrubVideoRef.current = scrubVideo;
  }, [scrubVideo]);

  const beginProgressScrub = useCallback((pageX: number) => {
    const reelId = activeReelIdRef.current;
    if (!reelId || !Number.isFinite(pageX)) return;
    lastLiveScrubSeekAt.current = 0;
    latestScrubPageX.current = pageX;
    setIsScrubbing(true);
    scrubVideoRef.current(reelId, pageX);
  }, []);

  const updateProgressScrub = useCallback((pageX: number) => {
    const reelId = activeReelIdRef.current;
    if (!reelId || !Number.isFinite(pageX)) return;
    latestScrubPageX.current = pageX;
    scrubVideoRef.current(reelId, pageX);
  }, []);

  const finishProgressScrub = useCallback((pageX: number) => {
    const reelId = activeReelIdRef.current;
    const finalPageX = Number.isFinite(pageX) ? pageX : latestScrubPageX.current;
    if (reelId && finalPageX !== undefined) scrubVideoRef.current(reelId, finalPageX, true);
    latestScrubPageX.current = undefined;
    lastLiveScrubSeekAt.current = 0;
    setIsScrubbing(false);
  }, []);

  const progressGesture = useMemo(() => Gesture.Pan()
    .minDistance(0)
    .runOnJS(true)
    .onBegin(event => beginProgressScrub(event.absoluteX))
    .onUpdate(event => updateProgressScrub(event.absoluteX))
    .onFinalize(event => finishProgressScrub(event.absoluteX)), [beginProgressScrub, finishProgressScrub, updateProgressScrub]);

  const handleVideoTap = useCallback((item: Reel, event: any) => {
    const now = Date.now();
    const location = event.nativeEvent;
    const isDoubleTap = lastTap.current.id === item.id && now - lastTap.current.at <= 330;
    lastTap.current = { id: item.id, at: now };

    if (isDoubleTap) {
      if (tapTimer.current) {
        clearTimeout(tapTimer.current);
        tapTimer.current = undefined;
      }
      // Reset the tap sequence so a third tap starts a fresh gesture instead
      // of accidentally firing another double-like.
      lastTap.current = { id: '', at: 0 };
      if (!item.liked) toggleReaction(item.id, 'like');
      if (reduceMotion) return;
      setLikeBurst({ id: item.id, x: location.locationX - 28, y: location.locationY - 28 });
      likeBurstScale.setValue(0.55);
      Animated.sequence([
        Animated.spring(likeBurstScale, { toValue: 1.12, friction: 5, tension: 135, useNativeDriver: true }),
        Animated.timing(likeBurstScale, { toValue: 0, duration: 280, delay: 330, useNativeDriver: true }),
      ]).start(() => setLikeBurst(current => current?.id === item.id ? undefined : current));
      return;
    }

    tapTimer.current = setTimeout(() => {
      tapTimer.current = undefined;
      const willPause = manuallyPausedReelId !== item.id;
      setManuallyPausedReelId(current => current === item.id ? undefined : item.id);
      if (reduceMotion) return;
      setPlaybackIndicator({ id: item.id, paused: willPause });
      playbackIndicatorScale.setValue(0.6);
      Animated.sequence([
        Animated.spring(playbackIndicatorScale, { toValue: 1, friction: 6, tension: 130, useNativeDriver: true }),
        Animated.timing(playbackIndicatorScale, { toValue: 0, delay: 340, duration: 180, useNativeDriver: true }),
      ]).start(() => setPlaybackIndicator(current => current?.id === item.id ? undefined : current));
    }, 330);
  }, [likeBurstScale, manuallyPausedReelId, playbackIndicatorScale, reduceMotion, toggleReaction]);

  const onVisibleItemsChanged = useRef(({ viewableItems }: any) => {
    const item = viewableItems.find((entry: any) => entry.isViewable)?.item as Reel | undefined;
    // At a page boundary neither item may meet the threshold for one frame.
    // Keep the current player instead of tearing it down and reloading it.
    if (!item) return;
    reelViewTimers.current.forEach((timer, postId) => {
      if (postId !== item?.id) {
        clearTimeout(timer);
        reelViewTimers.current.delete(postId);
      }
    });
    const changedReel = activeReelIdRef.current !== item.id;
    activeReelIdRef.current = item.id;
    setActiveReelId(item.id);
    if (changedReel) setManuallyPausedReelId(undefined);
    if (isFocusedRef.current && isAppActiveRef.current && !item.isOwn && !viewedReels.current.has(item.id) && !reelViewTimers.current.has(item.id)) {
      const postId = item.id;
      const timer = setTimeout(() => {
        reelViewTimers.current.delete(postId);
        viewedReels.current.add(postId);
        recordPostView(postId)
          .then(created => {
            if (!created) return;
            setReels(current => current.map(reel => reel.id === postId ? { ...reel, views: reel.views + 1 } : reel));
          })
          .catch(() => viewedReels.current.delete(postId));
      }, 750);
      reelViewTimers.current.set(postId, timer);
    }
  }).current;

  const handleToggleFollowing = useCallback(async (authorId: string) => {
    const author = reels.find(reel => reel.authorId === authorId);
    if (!author || followRequests.current.has(authorId)) return;
    followRequests.current.add(authorId);
    try {
      if (author.following) {
        const following = await toggleFollowing(authorId);
        setReels(current => current.map(reel => reel.authorId === authorId
          ? { ...reel, following, followRequested: false }
          : reel));
      } else if (author.privateAccount) {
        if (author.followRequested) await cancelFollowRequest(authorId);
        else await createFollowRequest(authorId);
        setReels(current => current.map(reel => reel.authorId === authorId
          ? { ...reel, followRequested: !author.followRequested }
          : reel));
      } else {
        const following = await toggleFollowing(authorId);
        setReels(current => current.map(reel => reel.authorId === authorId
          ? { ...reel, following, followRequested: false }
          : reel));
      }
    } catch (error) {
      Alert.alert(
        'Unable to update follow status',
        error instanceof Error ? error.message : 'Check your connection and try again.',
      );
    } finally {
      followRequests.current.delete(authorId);
    }
  }, [reels, toggleFollowing]);

  const showPostOptions = useCallback((item: Reel, event?: GestureResponderEvent) => {
    const pageX = event?.nativeEvent.pageX ?? width - 28;
    const pageY = event?.nativeEvent.pageY ?? 64;
    setPostOptions({
      reel: item,
      anchor: createPostOptionsAnchor(pageX, pageY, width, height),
    });
  }, [height, width]);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    const item = postOptions?.reel;
    if (!item) return;
    if (action === 'manage') {
      if (item.isOwn) setReelToManage(item);
      return;
    }
    if (action === 'edit') {
      setReelToEdit(item);
      return;
    }
    if (action === 'delete') {
      const deletedIndex = reels.findIndex(reel => reel.id === item.id);
      Alert.alert('Delete vid?', 'This removes the post and cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            const pendingView = reelViewTimers.current.get(item.id);
            if (pendingView) clearTimeout(pendingView);
            reelViewTimers.current.delete(item.id);
            setReels(current => current.filter(reel => reel.id !== item.id));
            deletePost(item.id).then(() => {
              if (focusPostId === item.id) navigation.setParams({ focusPostId: undefined });
            }).catch(() => {
              setReels(current => {
                if (current.some(reel => reel.id === item.id)) return current;
                const restored = [...current];
                restored.splice(Math.max(0, Math.min(deletedIndex, restored.length)), 0, item);
                return restored;
              });
              Alert.alert('Could not delete vid', 'Check your connection and try again.');
            });
          },
        },
      ]);
      return;
    }
    if (action === 'report') {
      setPostToReport({ postId: item.id, authorId: item.authorId });
      return;
    }
    if (action !== 'block') return;
    Alert.alert('Block user?', 'Their posts, vids and chats will be hidden from you.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: () => blockUser(item.authorId)
          .then(() => setReels(current => current.filter(reel => reel.authorId !== item.authorId)))
          .catch(() => Alert.alert('Could not block user', 'Check your connection and try again.')),
      },
    ]);
  }, [focusPostId, navigation, postOptions, reels]);

  const saveReelEdit = useCallback(async (caption: string, _title: string, details: { locationName?: string; taggedUserIds?: string[] }) => {
    if (!reelToEdit) return;
    await updatePostCaption(reelToEdit.id, caption, details);
    setReels(current => current.map(reel => reel.id === reelToEdit.id ? { ...reel, caption, locationName: details.locationName ?? reel.locationName } : reel));
  }, [reelToEdit]);

  const submitPostReport = useCallback((reason: string) => {
    const target = postToReport;
    setPostToReport(null);
    if (!target) return;
    submitReport({ targetId: target.postId, targetType: 'post', reason })
      .then(() => showActionFeedback('Report submitted'))
      .catch(error => Alert.alert(
        'Could not submit report',
        error instanceof Error ? error.message : 'Please try again.',
      ));
  }, [postToReport]);

  const openMention = useCallback((usernameValue: string) => {
    getProfileByUsername(usernameValue)
      .then(mentionedProfile => {
        if (mentionedProfile) navigation.navigate('OtherUserProfile', { uid: mentionedProfile.$id });
      })
      .catch(() => undefined);
  }, [navigation]);

  const activeReelIndex = reels.findIndex(reel => reel.id === activeReelId);
  const retryVid = useCallback(async (item: Reel) => {
    if (retryingVideoIds.current.has(item.id)) return;
    retryingVideoIds.current.add(item.id);
    const generation = getAuthGeneration();
    try {
      invalidatePostPlayback(item.id);
      const post = await getPostById(item.id);
      if (!retryMounted.current || generation !== getAuthGeneration() || !post) return;
      const video = getPostPrimaryVideo(post);
      if (!video.mediaUrl || (/[?&]token=/.test(item.mediaUrl) && !post.playbackUrls?.length)) return;
      setReels(current => current.map(reel => reel.id === item.id
        ? { ...reel, mediaUrl: video.mediaUrl, posterUrl: video.thumbnailUrl }
        : reel));
      setRetryVersions(current => ({ ...current, [item.id]: (current[item.id] || 0) + 1 }));
      setFailedReels(current => current[item.id] ? { ...current, [item.id]: false } : current);
    } catch {
      // Keep manual retry available when the network or authorization fails.
    } finally {
      retryingVideoIds.current.delete(item.id);
    }
  }, []);
  useVisibleMediaRetry(
    isFocused && isAppActive && !!activeReelId,
    !!activeReelId && !!failedReels[activeReelId],
    () => {
      const item = reels.find(reel => reel.id === activeReelId);
      if (item) return retryVid(item);
    },
    activeReelId || '',
  );

  useEffect(() => {
    if (measuredReelHeight > 0 && measuredReelHeight !== previousReelHeightRef.current && activeReelIndex > 0) {
      // A status-bar/inset change must keep the active item on a page boundary.
      reelsListRef.current?.scrollToOffset({ offset: activeReelIndex * measuredReelHeight, animated: false });
    }
    previousReelHeightRef.current = measuredReelHeight;
  }, [activeReelIndex, measuredReelHeight]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !nextVidsCursorRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      await loadReels(true);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [loadReels]);

  const refreshVids = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    setRefreshing(true);
    clearAppwriteReadCache();
    try {
      await loadReels(false, false, true);
      reelsListRef.current?.scrollToOffset({ offset: 0, animated: false });
    } catch {
      // Keep the current videos available when a refresh fails.
    } finally {
      refreshInFlight.current = false;
      setRefreshing(false);
    }
  }, [loadReels]);
  const refreshControl = useMemo(() => (
    <MaterialRefreshControl tone="dark" refreshing={refreshing} onRefresh={refreshVids} />
  ), [refreshing, refreshVids]);
  useActiveTabRefresh(navigation, refreshVids, !isHomeViewer);
  const handleEndReached = useCallback(() => { loadMore().catch(() => undefined); }, [loadMore]);
  const listFooter = useMemo(() => loadingMore
    ? <RoundupLoader size="small" style={styles.moreLoader} tone="dark" />
    : null, [loadingMore]);
  const getReelItemLayout = useCallback((_: unknown, index: number) => ({
    index, length: reelHeight, offset: reelHeight * index,
  }), [reelHeight]);

  const renderReel = useCallback(({ item, index }: { item: Reel; index: number }) => (
    <View style={[styles.reel, { height: reelHeight }]} onTouchStart={() => beginCaptionTouch(item.id)}>
      {activeReelIndex >= 0 && Math.abs(index - activeReelIndex) <= 2 ? (
      <Video
        ref={ref => {
          if (ref) videoRefs.current[item.id] = ref;
          else delete videoRefs.current[item.id];
        }}
        key={`${item.id}-${retryVersions[item.id] || 0}`}
        // The active, next and previous vids keep a source. Items two places
        // away keep only a lightweight component shell; farther players are
        // fully disposed to cap decoder and memory use.
        source={Math.abs(index - activeReelIndex) <= 1
          ? videoSourceFor(item.mediaUrl)
          : undefined}
        style={[
          styles.video,
          isFullHeightVerticalVideo(videoAspectRatios[item.id])
            ? { height: reelHeight, left: 0, top: 0, width }
            : containedVideoFrame(videoAspectRatios[item.id], width, reelHeight),
        ]}
        resizeMode={isFullHeightVerticalVideo(videoAspectRatios[item.id]) ? 'stretch' : 'contain'}
        // Android SurfaceView can crop unusually wide/tall sources while its
        // native surface is being resized. TextureView respects `contain`
        // inside our black viewport for every source aspect ratio.
        viewType={ViewType.TEXTURE}
        repeat
        progressUpdateInterval={500}
        muted={muted || item.videoMuted}
        rate={item.playbackRate || 1}
        paused={!isFocused || !isAppActive || activeReelId !== item.id || manuallyPausedReelId === item.id || (isScrubbing && activeReelId === item.id) || !!failedReels[item.id]}
        poster={item.posterUrl || undefined}
        posterResizeMode="contain"
        onLoadStart={() => {
          loadedVideoIds.current.delete(item.id);
          setBufferingReels(current => current[item.id] ? current : { ...current, [item.id]: true });
        }}
        onBuffer={({ isBuffering }) => setBufferingReels(current => Boolean(current[item.id]) === isBuffering ? current : { ...current, [item.id]: isBuffering })}
        onLoad={({ duration, naturalSize }) => {
          loadedVideoIds.current.add(item.id);
          const pendingSeek = pendingFeedSeek.current;
          if (pendingSeek?.postId === item.id) {
            const target = Number.isFinite(duration) && duration > 0
              ? Math.min(pendingSeek.seconds, Math.max(0, duration - 0.25))
              : pendingSeek.seconds;
            videoRefs.current[item.id]?.seek(target);
            pendingFeedSeek.current = undefined;
          }
          const naturalWidth = Number(naturalSize?.width) || 0;
          const naturalHeight = Number(naturalSize?.height) || 0;
          // Android codecs may report encoded dimensions before applying the
          // rotation metadata. Normalize them once using the reported display
          // orientation so portrait clips are reliably identified as tall.
          const widthIsLongSide = naturalWidth >= naturalHeight;
          const shouldSwap = (naturalSize?.orientation === 'portrait' && widthIsLongSide) ||
            (naturalSize?.orientation === 'landscape' && !widthIsLongSide);
          const orientedWidth = shouldSwap ? naturalHeight : naturalWidth;
          const orientedHeight = shouldSwap ? naturalWidth : naturalHeight;
          const aspectRatio = orientedHeight > 0 ? orientedWidth / orientedHeight : 0;
          if (aspectRatio > 0) {
            setVideoAspectRatios(current => Math.abs((current[item.id] || 0) - aspectRatio) < 0.0001
              ? current
              : { ...current, [item.id]: aspectRatio });
          }
          setPlayback(current => activeReelId === item.id ? { ...current, duration } : current);
          setBufferingReels(current => current[item.id] ? { ...current, [item.id]: false } : current);
          setFailedReels(current => current[item.id] ? { ...current, [item.id]: false } : current);
        }}
        onProgress={({ currentTime, seekableDuration }) => {
          if (activeReelId === item.id && !isScrubbing) {
            setPlayback(current => ({
              duration: seekableDuration || current.duration,
              position: currentTime,
            }));
          }
        }}
        onError={() => {
          setBufferingReels(current => current[item.id] ? { ...current, [item.id]: false } : current);
          setFailedReels(current => current[item.id] ? current : { ...current, [item.id]: true });
        }}
      />
      ) : item.posterUrl ? (
        <Image
          resizeMode={isFullHeightVerticalVideo(videoAspectRatios[item.id]) ? 'stretch' : 'contain'}
          source={{ uri: item.posterUrl, cache: 'force-cache' }}
          style={[
            styles.video,
            isFullHeightVerticalVideo(videoAspectRatios[item.id])
              ? { height: reelHeight, left: 0, top: 0, width }
              : containedVideoFrame(videoAspectRatios[item.id], width, reelHeight),
          ]}
        />
      ) : (
        <View style={[
          styles.video,
          isFullHeightVerticalVideo(videoAspectRatios[item.id])
            ? { height: reelHeight, left: 0, top: 0, width }
            : containedVideoFrame(videoAspectRatios[item.id], width, reelHeight),
        ]} />
      )}
      <VideoTextOverlay text={item.videoOverlayText} />
      <Pressable
        accessibilityLabel="Pause or play vid; double tap to like; long press for vid options"
        accessibilityRole="button"
        delayLongPress={420}
        style={StyleSheet.absoluteFill}
        onLongPress={event => {
          longPressedReelId.current = item.id;
          if (consumeCaptionTouch(item.id)) return;
          showPostOptions(item, event);
        }}
        onPress={event => {
          if (consumeCaptionTouch(item.id)) return;
          if (longPressedReelId.current === item.id) {
            longPressedReelId.current = undefined;
            return;
          }
          handleVideoTap(item, event);
        }}
      />
      <View pointerEvents="none" style={styles.scrim} />

      {likeBurst?.id === item.id && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.likeBurst,
            {
              left: likeBurst.x,
              top: likeBurst.y,
              opacity: likeBurstScale,
              transform: [{ scale: likeBurstScale }],
            },
          ]}>
          <Heart size={56} color={Colors.like} fill={Colors.like} />
        </Animated.View>
      )}

      {bufferingReels[item.id] && !failedReels[item.id] && (
        <View pointerEvents="none" style={styles.buffering}><RoundupLoader size="small" tone="dark" /></View>
      )}

      {failedReels[item.id] && (
        <View style={styles.videoError}>
          <Text style={styles.videoErrorText}>Couldn’t load this vid</Text>
          <TouchableOpacity
            accessibilityLabel="Retry loading vid"
            accessibilityRole="button"
            style={styles.retryVideoButton}
            activeOpacity={0.85}
            onPress={() => retryVid(item)}>
            <RotateCcw size={16} color="#FFFFFF" />
            <Text style={styles.retryVideoText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {playbackIndicator?.id === item.id && manuallyPausedReelId !== item.id && (
        <Animated.View
          pointerEvents="none"
          style={[styles.pauseIndicator, {
            opacity: playbackIndicatorScale,
            transform: [{ scale: playbackIndicatorScale }],
          }]}>
          {playbackIndicator.paused
            ? <Play size={30} color="#FFFFFF" fill="#FFFFFF" />
            : <Pause size={30} color="#FFFFFF" fill="#FFFFFF" />}
        </Animated.View>
      )}

      {activeReelId === item.id && manuallyPausedReelId === item.id && (
        <View pointerEvents="box-none" style={styles.pausedControls}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Resume video"
            style={styles.pausedPlayButton}
            activeOpacity={0.82}
            onPress={() => setManuallyPausedReelId(undefined)}>
            <Play size={28} color="#FFFFFF" fill="#FFFFFF" />
          </TouchableOpacity>
        </View>
      )}

      <View style={styles.actions}>
        <Animated.View style={{ transform: [{ scale: likeActionScale }] }}>
          <View style={styles.actionItem}>
          <TouchableOpacity
            accessibilityLabel={item.liked ? 'Unlike vid' : 'Like vid'}
            accessibilityRole="button"
            accessibilityState={{ selected: item.liked }}
            activeOpacity={0.75}
            hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
            style={styles.actionIconWell}
            delayLongPress={400}
            onLongPress={() => setLikedByPostId(item.id)}
            onPress={() => {
              animateAction(likeActionScale);
              toggleReaction(item.id, 'like');
            }}>
              <Heart
                size={ACTION_ICON_SIZE}
                color={item.liked ? Colors.like : darkPalette.onBackground}
                fill={item.liked ? Colors.like : 'none'}
                strokeWidth={2.15}
              />
          </TouchableOpacity>
          {item.interactionSettings.likeCount && item.likes > 0 ? (
            <TouchableOpacity
              accessibilityLabel={`View ${item.likes} people who liked this vid`}
              accessibilityRole="button"
              activeOpacity={0.75}
              onPress={() => setLikedByPostId(item.id)}>
              <Text style={styles.actionText}>{formatViews(item.likes)}</Text>
            </TouchableOpacity>
          ) : null}
          </View>
        </Animated.View>
        <Animated.View style={{ transform: [{ scale: dislikeActionScale }] }}>
          <TouchableOpacity
            accessibilityLabel={item.disliked ? 'Remove dislike' : 'Dislike vid'}
            accessibilityRole="button"
            accessibilityState={{ selected: item.disliked }}
            activeOpacity={0.75}
            hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
            style={styles.actionItem}
            onPress={() => {
              animateAction(dislikeActionScale);
              toggleReaction(item.id, 'dislike');
            }}>
            <View style={styles.actionIconWell}>
              <ThumbsDown
                size={SECONDARY_ACTION_ICON_SIZE}
                color="#FFFFFF"
                fill={item.disliked ? '#FFFFFF' : 'none'}
                strokeWidth={item.disliked ? 1.6 : 2.15}
              />
            </View>
            {item.interactionSettings.dislikeCount && item.dislikes > 0 ? <Text style={styles.actionText}>{formatViews(item.dislikes)}</Text> : null}
          </TouchableOpacity>
        </Animated.View>
        <TouchableOpacity
          accessibilityLabel={item.comments > 0 ? `Open comments, ${item.comments}` : 'Open comments'}
          accessibilityRole="button"
          activeOpacity={0.75}
          hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
          style={styles.actionItem}
          onPress={() => navigation.navigate('CommentScreen', { postId: item.id })}>
          <View style={styles.actionIconWell}>
            <MessageCircle size={SECONDARY_ACTION_ICON_SIZE} color="#FFFFFF" strokeWidth={2.15} />
          </View>
          {item.comments > 0 ? <Text style={styles.actionText}>{formatViews(item.comments)}</Text> : null}
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityLabel="Share vid"
          accessibilityRole="button"
          activeOpacity={0.75}
          hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
          style={styles.actionItem}
          onPress={() => setPostToShare({ postId: item.id, caption: item.caption, mediaUrl: item.mediaUrl, isVideo: true })}>
          <View style={styles.actionIconWell}>
            <PostShareIcon size={SECONDARY_ACTION_ICON_SIZE} color="#FFFFFF" />
          </View>
        </TouchableOpacity>
        <Animated.View style={{ transform: [{ scale: saveActionScale }] }}>
          <TouchableOpacity
            accessibilityLabel={item.saved ? 'Remove saved vid' : 'Save vid'}
            accessibilityRole="button"
            accessibilityState={{ selected: item.saved }}
            activeOpacity={0.75}
            hitSlop={8}
            style={styles.actionItem}
            onPress={() => {
              animateAction(saveActionScale, true);
              handleToggleSaved(item.id);
            }}>
            <View style={styles.actionIconWell}>
              <Bookmark size={ACTION_ICON_SIZE} color="#FFFFFF" fill={item.saved ? '#FFFFFF' : 'none'} strokeWidth={2.15} />
            </View>
            {item.interactionSettings.saveCount && item.saves > 0 ? <Text style={styles.actionText}>{formatViews(item.saves)}</Text> : null}
          </TouchableOpacity>
        </Animated.View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Vid options"
          style={[styles.actionItem, styles.moreActionItem]}
          activeOpacity={0.75}
          onPress={event => showPostOptions(item, event)}>
          <View style={styles.actionIconWell}>
            <ListFilter size={18} color="#FFFFFF" strokeWidth={2} />
          </View>
        </TouchableOpacity>
      </View>

      <View style={styles.info}>
        <View style={styles.authorRow}>
          <TouchableOpacity
            accessibilityLabel={`Open ${item.username}'s profile`}
            accessibilityRole="button"
            style={styles.authorIdentity}
            onPress={() => navigation.navigate(item.isOwn ? 'Profile' : 'OtherUserProfile', item.isOwn ? undefined : { uid: item.authorId })}>
            <View style={styles.avatar}>
              <VidsAvatar uri={item.avatar} seed={item.authorId || item.username} />
            </View>
            <Text style={styles.username} numberOfLines={1}>{item.username}</Text>
          </TouchableOpacity>
          {!item.isOwn && !item.following && (
            <TouchableOpacity
              accessibilityLabel={item.following
                ? `Unfollow ${item.username}`
                : item.followRequested
                  ? `Cancel follow request to ${item.username}`
                  : `Follow ${item.username}`}
              accessibilityRole="button"
              accessibilityState={{ selected: item.following || item.followRequested }}
              style={styles.followButton}
              onPress={() => handleToggleFollowing(item.authorId)}>
              <Text style={styles.followText}>
                {item.following ? 'Following' : item.followRequested ? 'Requested' : 'Follow'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
        {!!item.caption && expandedCaptionId !== item.id && (
          <TouchableOpacity
            accessibilityLabel="Expand caption"
            accessibilityRole="button"
            activeOpacity={0.85}
            onPress={() => setExpandedCaptionId(item.id)}
            style={styles.collapsedCaptionRow}>
            <MentionHashtagText
              numberOfLines={1}
              onMention={openMention}
              style={styles.collapsedCaption}
              tokenStyle={styles.captionToken}>
              {item.caption}
            </MentionHashtagText>
            {item.caption.length > 42 && <Text style={styles.captionMore}>See more</Text>}
          </TouchableOpacity>
        )}
        {!!item.caption && expandedCaptionId === item.id && (
          <View onTouchStart={event => event.stopPropagation()}>
            <MentionHashtagText onMention={openMention} style={styles.caption} tokenStyle={styles.captionToken}>
              {item.caption}
            </MentionHashtagText>
            <TouchableOpacity accessibilityLabel="Collapse caption" accessibilityRole="button" onPress={() => setExpandedCaptionId(undefined)}>
              <Text style={styles.captionMore}>Show less</Text>
            </TouchableOpacity>
          </View>
        )}
        {!!item.locationName && (
          <View style={styles.vidLocationRow}>
            <MapPin color="#FFFFFF" size={14} />
            <Text numberOfLines={1} style={styles.vidLocationText}>{item.locationName}</Text>
          </View>
        )}
        {!!item.taggedPeople.length && (
          <View style={styles.vidTaggedRow}>
            <Text style={styles.vidTaggedPrefix}>with </Text>
            {item.taggedPeople.slice(0, 2).map((person, tagIndex) => (
              <React.Fragment key={person.id}>
                {tagIndex ? <Text style={styles.vidTaggedPrefix}>, </Text> : null}
                <TouchableOpacity
                  accessibilityLabel={`Open @${person.username.replace(/^@/, '')}'s profile`}
                  accessibilityRole="button"
                  onPress={() => navigation.navigate('OtherUserProfile', { uid: person.id })}>
                  <Text style={styles.vidTaggedName}>@{person.username.replace(/^@/, '')}</Text>
                </TouchableOpacity>
                <InlineFollowButton userId={person.id} name={person.username} inverse compact />
              </React.Fragment>
            ))}
            {item.taggedPeople.length > 2 ? <Text style={styles.vidTaggedPrefix}> +{item.taggedPeople.length - 2} more</Text> : null}
          </View>
        )}
      </View>

    </View>
  ), [
    activeReelId,
    activeReelIndex,
    bufferingReels,
    expandedCaptionId,
    beginCaptionTouch,
    consumeCaptionTouch,
    failedReels,
    manuallyPausedReelId,
    muted,
    navigation,
    isScrubbing,
    reelHeight,
    width,
    retryVersions,
    retryVid,
    handleVideoTap,
    isAppActive,
    isFocused,
    likeBurst,
    likeBurstScale,
    playbackIndicator,
    playbackIndicatorScale,
    animateAction,
    dislikeActionScale,
    likeActionScale,
    openMention,
    handleToggleFollowing,
    handleToggleSaved,
    saveActionScale,
    showPostOptions,
    toggleReaction,
    videoAspectRatios,
    videoSourceFor,
  ]);

  if (loading) {
    return <SafeAreaView style={styles.empty}>
      {isFocused && <RoundupStatusBar backgroundColor="transparent" barStyle="light-content" translucent />}
      <RoundupLoader size="large" tone="dark" />
      {isHomeViewer && <TouchableOpacity accessibilityLabel="Back to previous screen" accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.viewerBackButton}>
        <ArrowLeft color="#FFFFFF" size={22} />
      </TouchableOpacity>}
    </SafeAreaView>;
  }

  return (
    <TabSwipeNavigation activeTab={isHomeViewer ? 'Home' : 'Vids'} navigation={navigation}>
      <SafeAreaView style={styles.container} edges={[]}>
        {isFocused && <RoundupStatusBar backgroundColor="transparent" barStyle="light-content" translucent />}
        <View
          onLayout={event => {
            const nextHeight = Math.round(event.nativeEvent.layout.height);
            if (nextHeight > 0) setMeasuredReelHeight(current => current === nextHeight ? current : nextHeight);
          }}
          style={[styles.vidsContent, { marginTop: insets.top, marginBottom: insets.bottom + APP_NAV_SPACE }]}>
        {reels.length ? (
          <FlatList
            onScroll={navigationScroll.onScroll}
            scrollEventThrottle={32}
            ref={reelsListRef}
            data={reels}
            keyExtractor={item => item.id}
            renderItem={renderReel}
            style={styles.vidsList}
            pagingEnabled
            overScrollMode="always"
            alwaysBounceVertical
            getItemLayout={getReelItemLayout}
            showsVerticalScrollIndicator={false}
            decelerationRate={0.99}
            disableIntervalMomentum
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            // Keep adjacent poster cells mounted before a fast page swipe.
            // Only the active and neighbouring videos receive a media source.
            windowSize={5}
            removeClippedSubviews={false}
            updateCellsBatchingPeriod={50}
            onViewableItemsChanged={onVisibleItemsChanged}
            viewabilityConfig={viewabilityConfig}
            onEndReached={handleEndReached}
            onEndReachedThreshold={0.7}
            ListFooterComponent={listFooter}
            refreshControl={refreshControl}
          />
        ) : (
          <ScrollView
            contentContainerStyle={{ flexGrow: 1 }}
            refreshControl={refreshControl}>
          <View style={styles.empty}>
            {!vidsUnavailable && <View style={styles.emptyCatBackdrop}><NearbyEmptyCat activity="video" /></View>}
            <Text style={styles.emptyTitle}>{vidsUnavailable ? 'Vids temporarily unavailable' : 'No vids yet'}</Text>
            <Text style={styles.emptyText}>{vidsUnavailable ? 'Saved vids will appear here when available. Please try again after the backend is back online.' : 'Upload a video post and it will appear here.'}</Text>
            <TouchableOpacity
              style={styles.createButton}
              onPress={() => {
                if (!vidsUnavailable) {
                  navigation.navigate('CreatePost', { mode: 'vid' });
                  return;
                }
                setRefreshing(true);
                clearAppwriteReadCache();
                loadReels().catch(() => undefined).finally(() => setRefreshing(false));
              }}>
              <Text style={styles.createButtonText}>{vidsUnavailable ? 'Try again' : 'Create a vid'}</Text>
            </TouchableOpacity>
          </View>
          </ScrollView>
        )}
        {reels.length > 0 && activeReelId && playback.duration > 0 && (
          <GestureDetector gesture={progressGesture}>
            <View
              ref={progressRef}
              accessibilityRole="adjustable"
              accessibilityLabel="Video progress"
              accessibilityValue={{
                min: 0,
                max: Math.round(playback.duration),
                now: Math.round(isScrubbing ? scrubbingPosition : playback.position),
              }}
              accessibilityActions={[
                { name: 'increment', label: 'Seek forward five seconds' },
                { name: 'decrement', label: 'Seek back five seconds' },
              ]}
              onAccessibilityAction={event => {
                const reelId = activeReelIdRef.current;
                if (!reelId) return;
                const delta = event.nativeEvent.actionName === 'increment'
                  ? 5
                  : event.nativeEvent.actionName === 'decrement'
                    ? -5
                    : 0;
                if (!delta) return;
                const position = Math.max(0, Math.min(playback.duration, playback.position + delta));
                videoRefs.current[reelId]?.seek(position);
                setPlayback(current => ({ ...current, position }));
              }}
              onLayout={event => {
                setProgressWidth(event.nativeEvent.layout.width);
                progressRef.current?.measureInWindow(pageX => {
                  progressPageX.current = pageX;
                });
              }}
              style={styles.progressContainer}>
              <MaterialWaveProgress
                key={activeReelId}
                color="#FFFFFF"
                compact
                duration={playback.duration}
                immediate={isScrubbing}
                isPlaying={isFocused && isAppActive && !isScrubbing && manuallyPausedReelId !== activeReelId && !failedReels[activeReelId] && !bufferingReels[activeReelId]}
                position={isScrubbing ? scrubbingPosition : playback.position}
                progressAnimationMs={500}
                predictPlayback
                playbackRate={reels[activeReelIndex]?.playbackRate || 1}
                trackColor="rgba(255,255,255,0.46)"
              />
            </View>
          </GestureDetector>
        )}
        {focusedVidUnavailable && (
          <View style={[styles.unavailableBanner, isHomeViewer && styles.viewerUnavailableBanner]}>
            <CircleAlert color="#FFFFFF" size={18} />
            <Text style={styles.unavailableText}>This vid was removed or isn&apos;t available to you.</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Dismiss unavailable vid message"
              hitSlop={8}
              onPress={() => {
                setFocusedVidUnavailable(false);
                navigation.setParams({ focusPostId: undefined });
              }}>
              <X color="#FFFFFF" size={18} />
            </TouchableOpacity>
          </View>
        )}
        {showingOfflineVids && reels.length > 0 && (
          <View style={styles.offlineBadge}><Text style={styles.offlineText}>Offline</Text></View>
        )}
        {isHomeViewer && <TouchableOpacity accessibilityLabel="Back to previous screen" accessibilityRole="button" hitSlop={8} onPress={() => navigation.goBack()} style={styles.viewerBackButton}>
          <ArrowLeft color="#FFFFFF" size={22} />
        </TouchableOpacity>}
        <ShareBottomSheet
          visible={Boolean(postToShare)}
          postId={postToShare?.postId}
          caption={postToShare?.caption || ''}
          mediaUrl={postToShare?.mediaUrl || ''}
          isVideo={postToShare?.isVideo}
          onClose={() => setPostToShare(null)}
        />
        {likedByPostId ? (
          <LikedBySheet
            visible
            postId={likedByPostId}
            onClose={() => setLikedByPostId(null)}
            onOpenProfile={userId => navigation.navigate('OtherUserProfile', { uid: userId })}
          />
        ) : null}
        <ReportBottomSheet
          visible={Boolean(postToReport)}
          title="Report vid"
          subtitle="Why are you reporting this vid?"
          targetType="post"
          onClose={() => setPostToReport(null)}
          onSubmit={submitPostReport}
        />
        <EditPostSheet
          caption={reelToEdit?.caption || ''}
          postId={reelToEdit?.id}
          locationName={reelToEdit?.locationName}
          visible={Boolean(reelToEdit)}
          onClose={() => setReelToEdit(null)}
          onSave={saveReelEdit}
        />
        <ManagePostSheet
          visible={Boolean(reelToManage)}
          settings={reelToManage?.interactionSettings}
          onClose={() => setReelToManage(null)}
          onSave={async settings => {
            if (!reelToManage) return;
            const saved = await updatePostInteractionSettings(reelToManage.id, settings);
            setReels(current => current.map(reel => reel.id === reelToManage.id ? { ...reel, interactionSettings: saved } : reel));
          }}
        />
        <PostOptionsPopover
          anchor={postOptions?.anchor ?? null}
          isOwner={Boolean(postOptions?.reel.isOwn)}
          onAction={handlePostOption}
          onClose={() => setPostOptions(null)}
        />
        </View>
      </SafeAreaView>
    </TabSwipeNavigation>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: darkPalette.background, flex: 1 },
  vidsContent: { backgroundColor: darkPalette.background, flex: 1, overflow: 'hidden' },
  vidsList: { flex: 1 },
  viewerBackButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.42)', borderRadius: 21, height: 42, justifyContent: 'center', left: 12, position: 'absolute', top: 12, width: 42, zIndex: 14 },
  unavailableBanner: {
    alignItems: 'center',
    backgroundColor: darkPalette.elevation.level3,
    borderColor: 'rgba(255,255,255,0.28)',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    left: 16,
    paddingHorizontal: 12,
    paddingVertical: 11,
    position: 'absolute',
    right: 16,
    top: 12,
    zIndex: 12,
  },
  viewerUnavailableBanner: { top: 64 },
  unavailableText: { color: '#FFFFFF', flex: 1, fontSize: 13, fontWeight: '700', lineHeight: 18, marginHorizontal: 9 },
  reel: { backgroundColor: darkPalette.background, justifyContent: 'flex-end', borderRadius: 12, overflow: 'hidden' },
  video: { alignSelf: 'center', backgroundColor: darkPalette.background, position: 'absolute', top: 0, borderRadius: 12, overflow: 'hidden' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.16)' },
  likeBurst: { position: 'absolute', zIndex: 4 },
  pauseIndicator: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.42)', borderRadius: 32, height: 64, justifyContent: 'center', left: '50%', marginLeft: -32, marginTop: -32, position: 'absolute', top: '50%', width: 64 },
  actions: { alignItems: 'center', bottom: 34, position: 'absolute', right: 10, width: 44 },
  actionItem: { alignItems: 'center', justifyContent: 'center', marginBottom: 12, minHeight: 38, width: 44 },
  moreActionItem: { marginBottom: 6, marginTop: 6 },
  actionIconWell: { alignItems: 'center', borderRadius: 19, height: 38, justifyContent: 'center', width: 38 },
  actionText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginTop: 3, textAlign: 'center' },
  info: { bottom: 30, left: 14, position: 'absolute', right: 62 },
  authorRow: { alignItems: 'center', flexDirection: 'row' },
  authorIdentity: { alignItems: 'center', flexDirection: 'row', minWidth: 0 },
  avatar: { alignItems: 'center', borderRadius: 17, height: 34, justifyContent: 'center', marginRight: 9, overflow: 'hidden', width: 34 },
  avatarImage: { height: '100%', width: '100%' },
  username: { color: '#FFFFFF', flexShrink: 1, fontSize: 15, fontWeight: '800' },
  followButton: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.22)', borderRadius: 14, justifyContent: 'center', marginLeft: 9, minHeight: 27, minWidth: 62, paddingHorizontal: 7 },
  followText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  collapsedCaptionRow: { alignItems: 'center', flexDirection: 'row', marginTop: 8 },
  collapsedCaption: { color: '#FFFFFF', flex: 1, fontSize: 13, lineHeight: 18 },
  caption: { color: '#FFFFFF', fontSize: 13, lineHeight: 18, marginTop: 8 },
  captionToken: { color: '#FFFFFF', fontWeight: '800' },
  captionMore: { color: darkPalette.onSurfaceVariant, fontSize: 12, fontWeight: '800', marginLeft: 7 },
  vidLocationRow: { alignItems: 'center', flexDirection: 'row', marginTop: 8 },
  vidLocationText: { color: '#FFFFFF', flexShrink: 1, fontSize: 13, fontWeight: '600', marginLeft: 5 },
  vidTaggedName: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  vidTaggedPrefix: { color: darkPalette.onSurfaceVariant, fontSize: 12 },
  vidTaggedRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  pausedControls: { alignItems: 'center', left: '50%', marginLeft: -28, marginTop: -28, position: 'absolute', top: '50%', width: 56 },
  pausedPlayButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.52)', borderRadius: 28, height: 56, justifyContent: 'center', width: 56 },
  buffering: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.42)', borderRadius: 22, height: 44, justifyContent: 'center', left: '50%', marginLeft: -22, marginTop: -22, position: 'absolute', top: '50%', width: 44 },
  videoError: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.56)', borderRadius: 16, left: 32, padding: 16, position: 'absolute', right: 32, top: '40%' },
  videoErrorText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  retryVideoButton: { alignItems: 'center', backgroundColor: darkPalette.elevation.level2, borderColor: darkPalette.outline, borderRadius: 18, borderWidth: 1, flexDirection: 'row', marginTop: 12, paddingHorizontal: 13, paddingVertical: 8 },
  retryVideoText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', marginLeft: 6 },
  progressContainer: { bottom: 0, height: 30, justifyContent: 'flex-end', left: 38, paddingBottom: 2, position: 'absolute', right: 38, zIndex: 8 },
  empty: { alignItems: 'center', backgroundColor: darkPalette.background, flex: 1, justifyContent: 'center', paddingHorizontal: 32 },
  emptyCatBackdrop: { backgroundColor: '#F6EFF2', borderRadius: 36, marginBottom: 12, padding: 12 },
  emptyTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '800' },
  emptyText: { color: darkPalette.onSurfaceVariant, fontSize: 14, marginTop: 8, textAlign: 'center' },
  createButton: { backgroundColor: darkPalette.primaryContainer, borderRadius: 28, marginTop: 20, paddingHorizontal: 18, paddingVertical: 11 },
  createButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  offlineBadge: { backgroundColor: 'rgba(0,0,0,0.66)', borderRadius: 14, paddingHorizontal: 11, paddingVertical: 5, position: 'absolute', right: 16, top: 12 },
  offlineText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  moreLoader: { height: 52 },
});
