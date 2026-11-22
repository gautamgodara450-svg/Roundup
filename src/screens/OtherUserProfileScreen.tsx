import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, FlatList, Alert, DeviceEventEmitter } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';

import {
  ArrowLeft,
  MessageCircle,
  MoreHorizontal,
  Send,
  AtSign,
  CalendarDays,
  ChevronDown,
  ChevronUp,
} from 'lucide-react-native';
import { useAppActions, useAppConnections } from '../context/AppDataContext';
import CatAvatar from '../components/CatAvatar';
import SunAvatarPhoto from '../components/SunAvatarPhoto';
import ProfilePhotoPreview from '../components/ProfilePhotoPreview';
import ProfileContentTabs from '../components/ProfileContentTabs';
import ProfilePostGridTile from '../components/ProfilePostGridTile';
import ProfileLayoutToggle from '../components/ProfileLayoutToggle';
import ProfileBio from '../components/ProfileBio';
import ProfileBriefPostCard from '../components/ProfileBriefPostCard';
import ShareBottomSheet from '../components/ShareBottomSheet';
import RoundupLoader from '../components/RoundupLoader';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import ReportBottomSheet from '../components/ReportBottomSheet';
import PostOptionsPopover, { type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import { countRenderableProfileSections, getPostContentCountsByAuthor, getPostEngagement, getPostMediaThumbnailUrls, getPostMediaUrls, getPostPrimaryVideo, getSavedPostIdsForPosts, hydratePostPlayback, isRenderablePost, isStandaloneVideoPost, listPostsByAuthorPage, listTaggedPosts, postContainsVideo, togglePostReaction, toggleSavedPost, type PostRow } from '../services/appwriteContent';
import { AppwriteProfileRow, cacheProfileIdentity, followsUser, getCachedProfile, getFollowCounts, loadSocialDataForUsers } from '../services/appwriteSocial';
import { cancelFollowRequest, createFollowRequest, hasPendingFollowRequest } from '../services/appwriteFollowRequests';
import { blockUser, isUserBlocked, listBlockedUserIds, listBlockedUsers, unblockUser } from '../services/appwriteSafety';
import { submitReport } from '../services/appwriteModeration';
import { realtimeEqual, subscribeToProfileRows, subscribeToTableRowIds, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { canViewProfileContent, reconcileFollowerCount } from '../utils/profileState';
import { createViewerScopedSnapshotCache } from '../utils/viewerScopedSnapshotCache';
import MotionPressable from '../components/MotionPressable';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type ProfileMediaItem = { authorId: string; id: string; image: string; kind: 'media'; mediaUrl: string; post: PostRow; type: 'photo' | 'video'; views: number };
type ProfileTextItem = { id: string; kind: 'text'; post: PostRow };
type ProfileListItem = ProfileMediaItem | ProfileTextItem;
type OtherProfileSnapshot = {
  followsYou?: boolean;
  followRequested?: boolean;
  followersCount?: number;
  followingCount?: number;
  isFollowing?: boolean;
  isOwnProfile?: boolean;
  nextCursor?: string;
  postCount?: number;
  profileInfo?: AppwriteProfileRow | null;
  profilePosts?: ProfileMediaItem[];
  profileTextPosts?: PostRow[];
  viewerReactions?: Record<string, 'like' | 'dislike'>;
  savedPostIds?: string[];
  taggedItems?: ProfileListItem[];
  textPostCount?: number;
  videoCount?: number;
};
const otherProfileSnapshotCache = createViewerScopedSnapshotCache<OtherProfileSnapshot>(100);
const cacheOtherProfileSnapshot = (viewerId: string, userId: string, changes: OtherProfileSnapshot) => {
  otherProfileSnapshotCache.merge(viewerId, userId, changes);
};

function toProfileMediaItem(post: PostRow): ProfileMediaItem {
  const mediaUrls = getPostMediaUrls(post);
  const standaloneVideo = isStandaloneVideoPost(post);
  const primaryVideo = standaloneVideo ? getPostPrimaryVideo(post) : undefined;
  return {
    authorId: post.authorId,
    id: post.$id,
    image: primaryVideo?.thumbnailUrl || getPostMediaThumbnailUrls(post)[0] || mediaUrls[0] || post.mediaUrl,
    kind: 'media',
    mediaUrl: primaryVideo?.mediaUrl || mediaUrls[0] || post.mediaUrl,
    post,
    type: standaloneVideo ? 'video' : 'photo',
    views: post.viewCount ?? 0,
  };
}

function joinedDate(value?: string) {
  if (!value) return 'Unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export default function OtherUserProfileScreen({ navigation, route }: any) {
  const isFocused = useIsFocused();
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const { connections, currentUserId } = useAppConnections();
  const { toggleFollowing } = useAppActions();
  const userId = route?.params?.uid;
  const initialSnapshot = userId && currentUserId
    ? otherProfileSnapshotCache.get(currentUserId, userId)
    : undefined;
  const target = useMemo(() => connections.find(item => item.id === userId), [connections, userId]);
  const [profileInfo, setProfileInfo] = useState<AppwriteProfileRow | null>(() => initialSnapshot?.profileInfo ?? getCachedProfile(userId) ?? null);
  const profileAvatarSource = useMemo(() => profileInfo?.avatarUrl ? { uri: profileInfo.avatarUrl } : undefined, [profileInfo?.avatarUrl]);
  const [profilePosts, setProfilePosts] = useState<ProfileMediaItem[]>(() => initialSnapshot?.profilePosts ?? []);
  const [profileTextPosts, setProfileTextPosts] = useState<PostRow[]>(() => initialSnapshot?.profileTextPosts ?? []);
  const [viewerReactions, setViewerReactions] = useState<Record<string, 'like' | 'dislike'>>(() => initialSnapshot?.viewerReactions ?? {});
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(() => new Set(initialSnapshot?.savedPostIds ?? []));
  const [taggedItems, setTaggedItems] = useState<ProfileListItem[]>(() => initialSnapshot?.taggedItems ?? []);
  const [postCount, setPostCount] = useState(initialSnapshot?.postCount ?? 0);
  const [videoCount, setVideoCount] = useState(initialSnapshot?.videoCount ?? 0);
  const [textPostCount, setTextPostCount] = useState(initialSnapshot?.textPostCount ?? 0);
  const [followersCount, setFollowersCount] = useState(initialSnapshot?.followersCount ?? 0);
  const [followingCount, setFollowingCount] = useState(initialSnapshot?.followingCount ?? 0);
  const [followCountsLoaded, setFollowCountsLoaded] = useState(
    initialSnapshot?.followersCount !== undefined && initialSnapshot?.followingCount !== undefined,
  );
  const [contentCountsLoaded, setContentCountsLoaded] = useState(
    initialSnapshot?.postCount !== undefined && initialSnapshot?.textPostCount !== undefined && initialSnapshot?.videoCount !== undefined,
  );
  const [isFollowing, setIsFollowing] = useState(initialSnapshot?.isFollowing ?? false);
  const [followsYou, setFollowsYou] = useState(initialSnapshot?.followsYou ?? target?.followsYou ?? false);
  const [followRequested, setFollowRequested] = useState(initialSnapshot?.followRequested ?? false);
  const [followUpdating, setFollowUpdating] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>(initialSnapshot?.nextCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [profileLoadFailed, setProfileLoadFailed] = useState(false);
  const [profileInitialLoading, setProfileInitialLoading] = useState(!initialSnapshot);
  const [isOwnProfile, setIsOwnProfile] = useState(initialSnapshot?.isOwnProfile ?? false);
  const [ownershipResolved, setOwnershipResolved] = useState(Boolean(initialSnapshot));
  const [contentAccessResolved, setContentAccessResolved] = useState(false);
  const [viewerId, setViewerId] = useState('');
  const [contentTab, setContentTab] = useState<'posts' | 'vids' | 'text' | 'tagged'>('posts');
  const [profileShareVisible, setProfileShareVisible] = useState(false);
  const [gridSections, setGridSections] = useState<Partial<Record<typeof contentTab, boolean>>>({});
  const gridLayout = gridSections[contentTab] === true;
  const [activeVideoPostId, setActiveVideoPostId] = useState<string>();
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item?: ProfileListItem; index?: number | null; isViewable?: boolean }> }) => {
    const visibleVideo = viewableItems.reduce<(typeof viewableItems)[number] | undefined>((latest, entry) =>
      entry.isViewable && entry.item?.kind === 'media' && postContainsVideo(entry.item.post) &&
      (!latest || (entry.index ?? -1) > (latest.index ?? -1)) ? entry : latest, undefined);
    setActiveVideoPostId(visibleVideo?.item?.kind === 'media' ? visibleVideo.item.id : undefined);
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 55 }).current;
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [photoPreviewVisible, setPhotoPreviewVisible] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [profileHidden, setProfileHidden] = useState(false);
  const [blockUpdating, setBlockUpdating] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ authorId?: string; targetId: string; targetType: 'post' | 'user' } | null>(null);
  const [postOptions, setPostOptions] = useState<{ authorId: string; postId: string; anchor: PostOptionsAnchor } | null>(null);
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; shareBaseline: number; viewerId: string; isVideo: boolean } | null>(null);
  const [aboutExpanded, setAboutExpanded] = useState(false);
  const profileRequestGeneration = useRef(0);
  const profilePageLoading = useRef(false);
  const followMutationInFlight = useRef(false);
  const reactionRequests = useRef(new Map<string, symbol>());
  const saveRequests = useRef(new Set<string>());
  const viewerIdRef = useRef(currentUserId);
  viewerIdRef.current = currentUserId || viewerId;
  const activeUserIdRef = useRef(userId);
  activeUserIdRef.current = userId;
  const privateContentHidden = Boolean(profileInfo?.isPrivate && !isFollowing && !isOwnProfile);
  const visiblePosts = useMemo<ProfileListItem[]>(() => {
    if (!contentAccessResolved || profileHidden || privateContentHidden) return [];
    if (contentTab === 'text') return profileTextPosts.map(post => ({ id: post.$id, kind: 'text', post }));
    if (contentTab === 'tagged') return taggedItems;
    return contentTab === 'vids'
      ? profilePosts.filter(post => post.type === 'video')
      : profilePosts.filter(post => post.type !== 'video');
  }, [contentAccessResolved, contentTab, privateContentHidden, profileHidden, profilePosts, profileTextPosts, taggedItems]);
  const displayedContentCounts = useMemo(
    () => contentCountsLoaded && contentAccessResolved && !profileInitialLoading && !nextCursor && !profileLoadFailed && !profileHidden && !privateContentHidden
      ? countRenderableProfileSections([...profilePosts.map(item => item.post), ...profileTextPosts])
      : { media: postCount, text: textPostCount, videos: videoCount },
    [contentCountsLoaded, contentAccessResolved, profileInitialLoading, nextCursor, profileLoadFailed, profileHidden, privateContentHidden, profilePosts, profileTextPosts, postCount, textPostCount, videoCount],
  );
  const expectedVisiblePostCount = contentTab === 'text'
    ? textPostCount
    : contentTab === 'vids' ? videoCount : contentTab === 'tagged' ? taggedItems.length : postCount;

  const hydrateViewerReactions = useCallback((postIds: string[], requestGeneration: number) => {
    if (!postIds.length) return;
    const requestViewerId = viewerIdRef.current;
    getPostEngagement(postIds).then(engagement => {
      if (requestGeneration !== profileRequestGeneration.current ||
        (viewerIdRef.current && engagement.userId !== viewerIdRef.current)) return;
      const pageIds = new Set(postIds);
      setViewerReactions(current => {
        const next = { ...current };
        pageIds.forEach(id => { if (!reactionRequests.current.has(id)) delete next[id]; });
        engagement.reactions
          .filter(reaction => reaction.userId === engagement.userId && !reactionRequests.current.has(reaction.postId))
          .forEach(reaction => { next[reaction.postId] = reaction.reaction; });
        cacheOtherProfileSnapshot(engagement.userId, userId, { viewerReactions: next });
        return next;
      });
    }).catch(() => undefined);
    getSavedPostIdsForPosts(postIds).then(ids => {
      if (requestGeneration !== profileRequestGeneration.current ||
        requestViewerId !== viewerIdRef.current) return;
      setSavedPostIds(current => {
        const next = new Set([...current].filter(id => !postIds.includes(id) || saveRequests.current.has(id)));
        ids.forEach(id => { if (!saveRequests.current.has(id)) next.add(id); });
        cacheOtherProfileSnapshot(requestViewerId, userId, { savedPostIds: [...next] });
        return next;
      });
    }).catch(() => undefined);
  }, [userId]);

  const loadVideoThumbnails = useCallback((rows: PostRow[], requestGeneration: number) => {
    const videoRows = rows.filter(isStandaloneVideoPost);
    if (!videoRows.length) return;
    hydratePostPlayback(videoRows).then(authorizedRows => {
      if (requestGeneration !== profileRequestGeneration.current || userId !== activeUserIdRef.current) return;
      const posters = new Map(authorizedRows
        .filter(row => Boolean(row.playbackThumbnailUrl))
        .map(row => [row.$id, getPostPrimaryVideo(row).thumbnailUrl]));
      if (!posters.size) return;
      setProfilePosts(current => {
        let changed = false;
        const updated = current.map(item => {
          const poster = posters.get(item.id);
          if (!poster || item.image === poster) return item;
          changed = true;
          return { ...item, image: poster };
        });
        return changed ? updated : current;
      });
    }).catch(() => undefined);
  }, [userId]);

  const loadProfile = useCallback(async () => {
    if (!userId) return;
    const requestGeneration = ++profileRequestGeneration.current;
    profilePageLoading.current = true;
    setProfileLoadFailed(false);
    try {
    const [userIsBlocked, hiddenUserIds] = await Promise.all([
      isUserBlocked(userId),
      listBlockedUserIds(),
    ]);
    if (
      requestGeneration !== profileRequestGeneration.current ||
      userId !== activeUserIdRef.current
    ) return;
    const userIsHidden = hiddenUserIds.has(userId);
    setBlocked(userIsBlocked);
    setProfileHidden(userIsHidden);
    if (userIsHidden) {
      setContentAccessResolved(true);
      setOwnershipResolved(true);
      setIsOwnProfile(false);
      setProfileInfo(null);
      setProfilePosts([]);
      setProfileTextPosts([]);
      setTaggedItems([]);
      setPostCount(0);
      setVideoCount(0);
      setTextPostCount(0);
      setFollowersCount(0);
      setFollowingCount(0);
      setFollowCountsLoaded(false);
      setContentCountsLoaded(false);
      setProfileLoadFailed(false);
      return;
    }
    const socialPromise = loadSocialDataForUsers([userId]);
    const reciprocalPromise = socialPromise.then(({ currentUser }) => followsUser(userId, currentUser.$id));
    const [postsResult, socialResult, countsResult, postCountResult, taggedResult, reciprocalResult] = await Promise.allSettled([
      listPostsByAuthorPage(userId),
      socialPromise,
      getFollowCounts(userId),
      getPostContentCountsByAuthor(userId),
      listTaggedPosts(userId),
      reciprocalPromise,
    ]);
    let pendingFollowRequest = false;
    const loadedViewerId = socialResult.status === 'fulfilled'
      ? socialResult.value.currentUser.$id
      : viewerIdRef.current;
    if (socialResult.status === 'fulfilled') {
      const loadedProfile = socialResult.value.profiles.find(profile => profile.$id === userId) ?? null;
      const followsProfile = socialResult.value.follows.some(follow => follow.followingId === userId);
      if (loadedProfile?.isPrivate && !followsProfile) {
        pendingFollowRequest = await hasPendingFollowRequest(userId).catch(() => false);
      }
    }
    if (
      requestGeneration !== profileRequestGeneration.current ||
      userId !== activeUserIdRef.current
    ) return;
    if (socialResult.status !== 'fulfilled') {
      setProfileLoadFailed(true);
      setOwnershipResolved(false);
      setContentAccessResolved(false);
      return;
    }
    const resolvedProfile = socialResult.value.profiles.find(profile => profile.$id === userId);
    const resolvedFollowing = socialResult.value.follows.some(follow => follow.followingId === userId);
    const canViewContent = Boolean(resolvedProfile && canViewProfileContent({
      ownerId: userId,
      viewerId: socialResult.value.currentUser.$id,
      isPrivate: Boolean(resolvedProfile.isPrivate),
      isFollowing: resolvedFollowing,
    }));
    if (!canViewContent) {
      setProfilePosts([]);
      setProfileTextPosts([]);
      setTaggedItems([]);
      setNextCursor(undefined);
      cacheOtherProfileSnapshot(loadedViewerId, userId, {
        profilePosts: [], profileTextPosts: [], taggedItems: [], nextCursor: undefined,
      });
    }
    setContentAccessResolved(true);
    if (canViewContent && postsResult.status === 'fulfilled') {
      const renderableRows = postsResult.value.rows.filter(isRenderablePost);
      const nextProfilePosts = renderableRows.filter(post => getPostMediaUrls(post).length > 0).map(toProfileMediaItem);
      const nextTextPosts = renderableRows.filter(post =>
        getPostMediaUrls(post).length === 0 && Boolean(post.caption?.trim()),
      );
      setProfilePosts(nextProfilePosts);
      loadVideoThumbnails(renderableRows, requestGeneration);
      setProfileTextPosts(nextTextPosts);
      hydrateViewerReactions(renderableRows.map(post => post.$id), requestGeneration);
      setNextCursor(postsResult.value.nextCursor);
      cacheOtherProfileSnapshot(loadedViewerId, userId, {
        nextCursor: postsResult.value.nextCursor,
        profilePosts: nextProfilePosts,
        profileTextPosts: nextTextPosts,
      });
      setProfileLoadFailed(false);
    } else if (canViewContent) {
      setProfileLoadFailed(true);
    }
    if (socialResult.status === 'fulfilled') {
      const loadedProfile = socialResult.value.profiles.find(profile => profile.$id === userId) ?? null;
      const followsProfile = socialResult.value.follows.some(follow => follow.followingId === userId);
      setOwnershipResolved(true);
      if (!loadedProfile) {
        setProfileHidden(true);
        setProfileInfo(null);
        setProfilePosts([]);
        setProfileTextPosts([]);
        setTaggedItems([]);
        setPostCount(0);
        setVideoCount(0);
        setTextPostCount(0);
        setFollowersCount(0);
        setFollowingCount(0);
        setFollowCountsLoaded(false);
        setContentCountsLoaded(false);
        return;
      }
      setProfileHidden(false);
      setProfileInfo(loadedProfile);
      setViewerId(socialResult.value.currentUser.$id);
      setIsFollowing(followsProfile);
      if (reciprocalResult.status === 'fulfilled') {
        setFollowsYou(reciprocalResult.value);
      }
      setFollowRequested(pendingFollowRequest);
      setIsOwnProfile(socialResult.value.currentUser.$id === userId);
      cacheOtherProfileSnapshot(loadedViewerId, userId, {
        followRequested: pendingFollowRequest,
        isFollowing: followsProfile,
        ...(reciprocalResult.status === 'fulfilled' ? { followsYou: reciprocalResult.value } : {}),
        isOwnProfile: socialResult.value.currentUser.$id === userId,
        profileInfo: loadedProfile,
      });
    }
    if (countsResult.status === 'fulfilled') {
      setFollowersCount(countsResult.value.followers);
      setFollowingCount(countsResult.value.following);
      setFollowCountsLoaded(true);
      cacheOtherProfileSnapshot(loadedViewerId, userId, {
        followersCount: countsResult.value.followers,
        followingCount: countsResult.value.following,
      });
    }
    if (postCountResult.status === 'fulfilled') {
      setPostCount(postCountResult.value.media);
      setVideoCount(postCountResult.value.videos);
      setTextPostCount(postCountResult.value.text);
      setContentCountsLoaded(true);
      cacheOtherProfileSnapshot(loadedViewerId, userId, {
        postCount: postCountResult.value.media,
        textPostCount: postCountResult.value.text,
        videoCount: postCountResult.value.videos,
      });
    }
    if (canViewContent && taggedResult.status === 'fulfilled') {
      const nextTaggedItems = taggedResult.value.flatMap<ProfileListItem>(post => {
        if (!isRenderablePost(post)) return [];
        if (getPostMediaUrls(post).length > 0) return [toProfileMediaItem(post)];
        return post.caption?.trim() ? [{ id: post.$id, kind: 'text', post }] : [];
      });
      setTaggedItems(nextTaggedItems);
      cacheOtherProfileSnapshot(loadedViewerId, userId, { taggedItems: nextTaggedItems });
    }
    } finally {
      if (requestGeneration === profileRequestGeneration.current) {
        profilePageLoading.current = false;
      }
    }
  }, [hydrateViewerReactions, loadVideoThumbnails, userId]);

  const loadMorePosts = useCallback(async () => {
    if (!userId || !contentAccessResolved || privateContentHidden || profileHidden || !nextCursor || profilePageLoading.current) return;
    const cursor = nextCursor;
    const requestGeneration = profileRequestGeneration.current;
    profilePageLoading.current = true;
    setLoadingMore(true);
    try {
      const page = await listPostsByAuthorPage(userId, cursor);
      if (
        requestGeneration !== profileRequestGeneration.current ||
        userId !== activeUserIdRef.current
      ) return;
      const renderableRows = page.rows.filter(isRenderablePost);
      const incoming = renderableRows.filter(post => getPostMediaUrls(post).length > 0).map(toProfileMediaItem);
      setProfilePosts(current => {
        const ids = new Set(current.map(post => post.id));
        return [...current, ...incoming.filter(post => !ids.has(post.id))];
      });
      loadVideoThumbnails(renderableRows, requestGeneration);
      setProfileTextPosts(current => {
        const ids = new Set(current.map(post => post.$id));
        return [...current, ...renderableRows
          .filter(post => getPostMediaUrls(post).length === 0 && Boolean(post.caption?.trim()))
          .filter(post => !ids.has(post.$id))];
      });
      hydrateViewerReactions(renderableRows.map(post => post.$id), requestGeneration);
      setNextCursor(page.nextCursor);
    } finally {
      if (requestGeneration === profileRequestGeneration.current) {
        profilePageLoading.current = false;
      }
      setLoadingMore(false);
    }
  }, [contentAccessResolved, hydrateViewerReactions, loadVideoThumbnails, nextCursor, privateContentHidden, profileHidden, userId]);

  useEffect(() => {
    if (!contentAccessResolved || privateContentHidden || profileHidden || visiblePosts.length || !expectedVisiblePostCount || !nextCursor || loadingMore) return;
    loadMorePosts().catch(() => undefined);
  }, [contentAccessResolved, expectedVisiblePostCount, loadMorePosts, loadingMore, nextCursor, privateContentHidden, profileHidden, visiblePosts.length]);

  const handleToggleFollowing = async () => {
    if (!userId || !ownershipResolved || isOwnProfile || !profileInfo || followMutationInFlight.current) return;
    followMutationInFlight.current = true;
    const previous = isFollowing;
    if (!previous && profileInfo?.isPrivate) {
      if (followRequested) {
        Alert.alert('Cancel follow request?', 'You can send another request later.', [
          { text: 'Keep request', style: 'cancel', onPress: () => { followMutationInFlight.current = false; } },
          {
            text: 'Cancel request',
            style: 'destructive',
            onPress: async () => {
              setFollowUpdating(true);
              setFollowRequested(false);
              cacheOtherProfileSnapshot(viewerIdRef.current, userId, { followRequested: false });
              try {
                await cancelFollowRequest(userId);
              } catch (error) {
                setFollowRequested(true);
                cacheOtherProfileSnapshot(viewerIdRef.current, userId, { followRequested: true });
                Alert.alert('Could not cancel request', error instanceof Error ? error.message : 'Please try again.');
              } finally {
                setFollowUpdating(false);
                followMutationInFlight.current = false;
              }
            },
          },
        ], { onDismiss: () => { followMutationInFlight.current = false; } });
        return;
      }
      setFollowUpdating(true);
      setFollowRequested(true);
      cacheOtherProfileSnapshot(viewerIdRef.current, userId, { followRequested: true });
      try {
        await createFollowRequest(userId);
      } catch (error) {
        setFollowRequested(false);
        cacheOtherProfileSnapshot(viewerIdRef.current, userId, { followRequested: false });
        Alert.alert('Could not send request', error instanceof Error ? error.message : 'Please try again.');
      } finally {
        setFollowUpdating(false);
        followMutationInFlight.current = false;
      }
      return;
    }
    setFollowUpdating(true);
    setIsFollowing(!previous);
    try {
      const following = await toggleFollowing(userId);
      setIsFollowing(following);
      setFollowersCount(current => {
        const next = reconcileFollowerCount(current, previous, following);
        cacheOtherProfileSnapshot(viewerIdRef.current, userId, { followersCount: next, isFollowing: following });
        return next;
      });
    } catch (error) {
      setIsFollowing(previous);
      Alert.alert('Could not update follow status', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setFollowUpdating(false);
      followMutationInFlight.current = false;
    }
  };

  const handleBlockToggle = useCallback(() => {
    if (!userId || blockUpdating) return;
    const action = blocked ? 'Unblock' : 'Block';
    Alert.alert(`${action} user`, blocked
      ? 'This person will be able to find and contact you again.'
      : 'They will no longer be able to contact you from this account.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: action,
          style: blocked ? 'default' : 'destructive',
          onPress: async () => {
            setBlockUpdating(true);
            try {
              if (blocked) {
                const row = (await listBlockedUsers()).find(item => item.id === userId);
                if (row) await unblockUser(row.blockId);
                setBlocked(false);
                setProfileHidden(false);
                await loadProfile();
              } else {
                await blockUser(userId);
                setBlocked(true);
                setProfileHidden(true);
                navigation.goBack();
              }
            } catch {
              Alert.alert(`Could not ${action.toLowerCase()} user`, 'Please check your connection and try again.');
            } finally {
              setBlockUpdating(false);
            }
          },
        },
      ]);
  }, [blockUpdating, blocked, loadProfile, navigation, userId]);

  const handleAccountOptions = useCallback(() => {
    if (blocked) {
      handleBlockToggle();
      return;
    }
    Alert.alert('Account options', undefined, [
      { text: 'Report user', onPress: () => userId && setReportTarget({ authorId: userId, targetId: userId, targetType: 'user' }) },
      { text: 'Block user', style: 'destructive', onPress: handleBlockToggle },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [blocked, handleBlockToggle, userId]);

  const handleReport = useCallback(async (reason: string) => {
    const targetToReport = reportTarget;
    setReportTarget(null);
    if (!targetToReport) return;
    if (reason === 'Block User') {
      const authorId = targetToReport.authorId || userId;
      if (!authorId) return;
      if (authorId === userId) handleBlockToggle();
      else blockUser(authorId)
        .then(() => setTaggedItems(current => current.filter(item =>
          (item.kind === 'media' ? item.authorId : item.post.authorId) !== authorId)))
        .catch(() => Alert.alert('Could not block user', 'Please try again.'));
      return;
    }
    try {
      await submitReport({ targetId: targetToReport.targetId, targetType: targetToReport.targetType, reason });
      Alert.alert('Report submitted', 'Thank you. Our moderation team will review it.');
    } catch (error) {
      Alert.alert('Could not submit report', error instanceof Error ? error.message : 'Check your connection and try again.');
    }
  }, [handleBlockToggle, reportTarget, userId]);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    const selectedPostId = postOptions?.postId;
    if (!selectedPostId) return;
    if (action === 'report') {
      setReportTarget({ authorId: postOptions.authorId, targetId: selectedPostId, targetType: 'post' });
      return;
    }
    if (action === 'block') {
      if (postOptions.authorId === userId) handleBlockToggle();
      else Alert.alert('Block user?', 'Their posts and chats will be hidden from you.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Block', style: 'destructive', onPress: () => blockUser(postOptions.authorId)
          .then(() => setTaggedItems(current => current.filter(item =>
            (item.kind === 'media' ? item.authorId : item.post.authorId) !== postOptions.authorId)))
          .catch(() => Alert.alert('Could not block user', 'Please try again.')) },
      ]);
    }
  }, [handleBlockToggle, postOptions, userId]);

  const toggleBriefReaction = useCallback((post: PostRow, reaction: 'like' | 'dislike') => {
    if (reactionRequests.current.has(post.$id)) return;
    const requestToken = Symbol(post.$id);
    const requestViewerId = viewerIdRef.current;
    const previous = viewerReactions[post.$id];
    const next = previous === reaction ? undefined : reaction;
    const adjust = (value: number | undefined, delta: number) => Math.max(0, (value ?? 0) + delta);
    const updatedPost = {
      ...post,
      likeCount: adjust(post.likeCount, (previous === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0)),
      dislikeCount: adjust(post.dislikeCount, (previous === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0)),
    };
    reactionRequests.current.set(post.$id, requestToken);
    setViewerReactions(current => {
      const updated = { ...current };
      if (next) updated[post.$id] = next;
      else delete updated[post.$id];
      cacheOtherProfileSnapshot(requestViewerId, userId, { viewerReactions: updated });
      return updated;
    });
    setProfileTextPosts(current => {
      const updated = current.map(item => item.$id === post.$id ? updatedPost : item);
      cacheOtherProfileSnapshot(requestViewerId, userId, { profileTextPosts: updated });
      return updated;
    });
    setProfilePosts(current => {
      const updated = current.map(item => item.id === post.$id ? { ...item, post: updatedPost } : item);
      cacheOtherProfileSnapshot(requestViewerId, userId, { profilePosts: updated });
      return updated;
    });
    setTaggedItems(current => current.map(item => item.post.$id === post.$id
      ? { ...item, post: updatedPost }
      : item));
    togglePostReaction(post.$id, reaction)
      .catch(error => {
        if (userId !== activeUserIdRef.current || requestViewerId !== viewerIdRef.current) return;
        setViewerReactions(current => {
          const restored = { ...current };
          if (previous) restored[post.$id] = previous;
          else delete restored[post.$id];
          cacheOtherProfileSnapshot(requestViewerId, userId, { viewerReactions: restored });
          return restored;
        });
        setProfileTextPosts(current => {
          const restored = current.map(item => item.$id === post.$id ? post : item);
          cacheOtherProfileSnapshot(requestViewerId, userId, { profileTextPosts: restored });
          return restored;
        });
        setProfilePosts(current => {
          const restored = current.map(item => item.id === post.$id ? { ...item, post } : item);
          cacheOtherProfileSnapshot(requestViewerId, userId, { profilePosts: restored });
          return restored;
        });
        setTaggedItems(current => current.map(item => item.post.$id === post.$id
          ? { ...item, post } : item));
        Alert.alert('Could not update reaction', error instanceof Error ? error.message : 'Please try again.');
      })
      .finally(() => {
        if (reactionRequests.current.get(post.$id) === requestToken) reactionRequests.current.delete(post.$id);
      });
  }, [userId, viewerReactions]);
  const toggleBriefSave = useCallback((post: PostRow) => {
    if (saveRequests.current.has(post.$id)) return;
    const requestViewerId = viewerIdRef.current;
    const wasSaved = savedPostIds.has(post.$id);
    saveRequests.current.add(post.$id);
    const applySaved = (saved: boolean) => {
      if (userId !== activeUserIdRef.current || requestViewerId !== viewerIdRef.current) return;
      setSavedPostIds(current => {
        const next = new Set(current);
        if (saved) next.add(post.$id);
        else next.delete(post.$id);
        cacheOtherProfileSnapshot(requestViewerId, userId, { savedPostIds: [...next] });
        return next;
      });
    };
    applySaved(!wasSaved);
    setProfileTextPosts(current => current.map(item => item.$id === post.$id
      ? { ...item, saveCount: Math.max(0, (item.saveCount ?? 0) + (wasSaved ? -1 : 1)) }
      : item));
    setProfilePosts(current => {
      const updated = current.map(item => item.id === post.$id
        ? { ...item, post: { ...item.post, saveCount: Math.max(0, (item.post.saveCount ?? 0) + (wasSaved ? -1 : 1)) } }
        : item);
      cacheOtherProfileSnapshot(requestViewerId, userId, { profilePosts: updated });
      return updated;
    });
    setTaggedItems(current => current.map(item => item.post.$id === post.$id
      ? { ...item, post: { ...item.post, saveCount: Math.max(0, (item.post.saveCount ?? 0) + (wasSaved ? -1 : 1)) } }
      : item));
    toggleSavedPost(post.$id)
      .then(saved => {
        if (saved !== !wasSaved) {
          applySaved(saved);
          loadProfile().catch(() => undefined);
        }
      })
      .catch(error => {
        applySaved(wasSaved);
        loadProfile().catch(() => undefined);
        Alert.alert('Could not update saved post', error instanceof Error ? error.message : 'Please try again.');
      })
      .finally(() => saveRequests.current.delete(post.$id));
  }, [loadProfile, savedPostIds, userId]);

  const shareBriefPost = useCallback((post: PostRow) => {
    setPostToShare({ postId: post.$id, caption: post.caption || '', shareBaseline: post.shareCount ?? 0, viewerId: viewerIdRef.current, isVideo: isStandaloneVideoPost(post) });
  }, []);
  const openOtherPostOptions = useCallback((post: PostRow, anchor: PostOptionsAnchor) => {
    if (!ownershipResolved || post.authorId === viewerId) return;
    setPostOptions({ postId: post.$id, authorId: post.authorId, anchor });
  }, [ownershipResolved, viewerId]);

  useEffect(() => {
    let active = true;
    const snapshot = userId && currentUserId
      ? otherProfileSnapshotCache.get(currentUserId, userId)
      : undefined;
    const cachedProfile = getCachedProfile(userId);
    profileRequestGeneration.current += 1;
    profilePageLoading.current = false;
    setProfileInfo(snapshot?.profileInfo ?? cachedProfile ?? (target ? {
      $id: target.id,
      avatarUrl: target.image,
      name: target.name,
      username: target.username.replace(/^@/, ''),
    } : null));
    setProfilePosts(snapshot?.profilePosts ?? []);
    setProfileTextPosts(snapshot?.profileTextPosts ?? []);
    setViewerReactions(snapshot?.viewerReactions ?? {});
    setSavedPostIds(new Set(snapshot?.savedPostIds ?? []));
    reactionRequests.current.clear();
    saveRequests.current.clear();
    setPostToShare(null);
    setTaggedItems(snapshot?.taggedItems ?? []);
    setPostCount(snapshot?.postCount ?? 0);
    setVideoCount(snapshot?.videoCount ?? 0);
    setTextPostCount(snapshot?.textPostCount ?? 0);
    setFollowersCount(snapshot?.followersCount ?? 0);
    setFollowingCount(snapshot?.followingCount ?? 0);
    setFollowCountsLoaded(snapshot?.followersCount !== undefined && snapshot?.followingCount !== undefined);
    setContentCountsLoaded(snapshot?.postCount !== undefined && snapshot?.textPostCount !== undefined && snapshot?.videoCount !== undefined);
    setIsFollowing(snapshot?.isFollowing ?? false);
    setFollowsYou(snapshot?.followsYou ?? target?.followsYou ?? false);
    setFollowRequested(snapshot?.followRequested ?? false);
    setIsOwnProfile(snapshot?.isOwnProfile ?? false);
    setViewerId(currentUserId);
    setOwnershipResolved(Boolean(snapshot));
    setContentAccessResolved(false);
    setBlocked(false);
    setContentTab('posts');
    setNextCursor(snapshot?.nextCursor);
    setProfileLoadFailed(false);
    setProfileInitialLoading(!snapshot);
    loadProfile().catch(() => {
      if (active) setProfileLoadFailed(true);
    }).finally(() => {
      if (active) setProfileInitialLoading(false);
    });
    return () => {
      active = false;
      profileRequestGeneration.current += 1;
    };
  }, [currentUserId, loadProfile, target, userId]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [profileInfo?.avatarUrl]);

  useEffect(() => {
    if (!ownershipResolved || !isOwnProfile) return;
    navigation.replace('ProfileMain');
  }, [isOwnProfile, navigation, ownershipResolved]);

  // Keep an already-open profile current when that user edits their details
  // from another device. The AppData listener covers feed/search connections;
  // this targeted listener covers profiles opened directly from a shared link.
  useEffect(() => {
    if (!userId) return;
    const subscribedViewerId = viewerIdRef.current;
    return subscribeToProfileRows([userId], incoming => {
      if (userId !== activeUserIdRef.current || subscribedViewerId !== viewerIdRef.current) return;
      cacheProfileIdentity(incoming);
      cacheOtherProfileSnapshot(subscribedViewerId, userId, { profileInfo: incoming });
      setProfileInfo(current => ({ ...current, ...incoming }));
    });
  }, [currentUserId, userId]);

  const subscribedProfilePostIds = Array.from(new Set([
    ...profilePosts.map(post => post.id),
    ...profileTextPosts.map(post => post.$id),
    ...taggedItems.map(item => item.id),
  ])).join('|');

  useEffect(() => {
    if (!userId) return;
    const subscribedViewerId = viewerIdRef.current;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const queueRefresh = () => {
      if (userId !== activeUserIdRef.current || subscribedViewerId !== viewerIdRef.current) return;
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        loadProfile().catch(() => setProfileLoadFailed(true));
      }, 140);
    };
    const postUnsubscribe = subscribeToTableRowIds<PostRow>(
      'posts',
      subscribedProfilePostIds ? subscribedProfilePostIds.split('|') : [],
      (row, events) => {
        if (userId !== activeUserIdRef.current || subscribedViewerId !== viewerIdRef.current) return;
        if (events?.some(event => event.endsWith('.delete'))) queueRefresh();
        else {
          setProfileTextPosts(current => {
            if (!current.some(post => post.$id === row.$id)) return current;
            const updated = current.map(post => post.$id === row.$id ? { ...post, ...row } : post);
            cacheOtherProfileSnapshot(subscribedViewerId, userId, { profileTextPosts: updated });
            return updated;
          });
          setProfilePosts(current => {
            if (!current.some(post => post.id === row.$id)) return current;
            const updated = current.map(post => post.id === row.$id
              ? { ...post, post: { ...post.post, ...row }, views: row.viewCount ?? post.views }
              : post);
            cacheOtherProfileSnapshot(subscribedViewerId, userId, { profilePosts: updated });
            return updated;
          });
          setTaggedItems(current => {
            if (!current.some(item => item.id === row.$id)) return current;
            const updated = current.map(item => {
              if (item.kind === 'media') return item.id === row.$id
                ? { ...item, post: { ...item.post, ...row }, views: row.viewCount ?? item.views }
                : item;
              return item.id === row.$id ? { ...item, post: { ...item.post, ...row } } : item;
            });
            cacheOtherProfileSnapshot(subscribedViewerId, userId, { taggedItems: updated });
            return updated;
          });
        }
      },
    );
    const authorPostUnsubscribe = subscribeToTableRowsMatching<PostRow>(
      'posts',
      [realtimeEqual('authorId', [userId])],
      (_row, events) => {
        if (events?.some(event => event.endsWith('.create') || event.endsWith('.delete'))) queueRefresh();
      },
    );
    const tagUnsubscribe = subscribeToTableRowsMatching<{ $id: string; userId: string }>(
      'post_tags',
      [realtimeEqual('userId', [userId])],
      queueRefresh,
    );
    const socialSubscription = DeviceEventEmitter.addListener('roundup:social-graph-updated', event => {
      if (event?.userIds?.includes(userId)) queueRefresh();
    });
    return () => {
      postUnsubscribe();
      authorPostUnsubscribe();
      tagUnsubscribe();
      socialSubscription.remove();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [loadProfile, subscribedProfilePostIds, userId]);

  useEffect(() => {
    if (!userId || !profileInfo?.isPrivate || isFollowing) return;
    const subscription = DeviceEventEmitter.addListener(
      'roundup:follow-request-updated',
      event => {
        if (event?.recipientId !== userId) return;
        hasPendingFollowRequest(userId).then(setFollowRequested).catch(() => undefined);
      },
    );
    return () => subscription.remove();
  }, [isFollowing, profileInfo?.isPrivate, userId]);

  const hasBio = Boolean(profileInfo?.bio?.trim());
  const profileStats = <View style={styles.statsContainer}>
    {(['Followers', 'Following'] as const).map(tab => <TouchableOpacity key={tab}
      accessibilityRole="button" accessibilityLabel={`View ${tab.toLowerCase()}`}
      accessibilityState={{ disabled: !contentAccessResolved || privateContentHidden || profileHidden }}
      disabled={!contentAccessResolved || privateContentHidden || profileHidden}
      activeOpacity={0.65} hitSlop={8} style={styles.statBox}
      onPress={() => navigation.navigate('Followers', { tab, userId })}>
      <Text style={styles.statNumber}>{followCountsLoaded ? tab === 'Followers' ? followersCount : followingCount : '—'}</Text>
      <Text style={styles.statLabel}>{tab}</Text>
    </TouchableOpacity>)}
  </View>;

  return (
    <>

    <SafeAreaView style={styles.container}>

      <View style={styles.header}>
        <TouchableOpacity
          accessibilityLabel="Go back"
          accessibilityRole="button"
          style={styles.headerButton}
          onPress={() => navigation.goBack()}>
          <ArrowLeft size={22} color={palette.onSurface} />
        </TouchableOpacity>
        <Text numberOfLines={1} style={styles.headerTitle}>
          {(profileInfo?.username || target?.username) ? `@${(profileInfo?.username || target?.username || '').replace(/^@/, '')}` : ''}
        </Text>
        {ownershipResolved && !isOwnProfile && (!profileHidden || blocked) ? <TouchableOpacity
          accessibilityLabel={blocked ? 'Unblock user' : 'Block user'}
          accessibilityRole="button"
          accessibilityState={{ busy: blockUpdating }}
          disabled={blockUpdating}
          onPress={handleAccountOptions}
          style={styles.headerButton}>
          <MoreHorizontal size={23} color={palette.onSurface} />
        </TouchableOpacity> : <View style={styles.headerButton} />}
      </View>

      <FlatList
        key={`${contentTab}-${gridLayout ? 'grid' : 'feed'}`}
        data={visiblePosts}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        numColumns={gridLayout ? 3 : 1}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        keyExtractor={(item) => item.id}
        onEndReached={() => loadMorePosts().catch(() => undefined)}
        onEndReachedThreshold={0.5}
        ListFooterComponent={loadingMore ? <RoundupLoader size="small" style={styles.loadMore} /> : null}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <MaterialRefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadProfile().catch(() => undefined).finally(() => setRefreshing(false));
            }}
          />
        }

        ListHeaderComponent={

          <>

            {/* Profile */}

            <View style={styles.profileDetailsCard}>

              <View style={styles.profileSection}>
                <View style={styles.identityColumn}>
                  <TouchableOpacity
                    accessibilityLabel={profileAvatarSource && !avatarFailed ? 'View profile photo' : 'Default profile avatar'}
                    accessibilityRole="button"
                    disabled={!profileAvatarSource || avatarFailed}
                    delayLongPress={350}
                    onPress={() => setPhotoPreviewVisible(true)}
                    onLongPress={() => setPhotoPreviewVisible(true)}>
                    {profileAvatarSource && !avatarFailed ? (
                      <SunAvatarPhoto source={profileAvatarSource} size={96} shape="circle" backgroundColor={palette.secondaryContainer} onError={() => setAvatarFailed(true)} />
                    ) : (
                      <CatAvatar seed={profileInfo?.$id || userId || profileInfo?.username || target?.name} size={96} />
                    )}
                  </TouchableOpacity>
                </View>
                <View style={styles.profileOverview}>
                  <Text adjustsFontSizeToFit minimumFontScale={0.55} numberOfLines={1} style={styles.name}>
                    {profileInfo?.name || target?.name || ''}
                  </Text>
                  <ProfileBio bio={profileInfo?.bio} inline />
                  {!hasBio && profileStats}
                </View>
                {!profileHidden && userId ? (
                  <TouchableOpacity
                    accessibilityLabel="Share profile"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setProfileShareVisible(true)}
                    style={[styles.profileAction, styles.shareProfileAction]}>
                    <Send color={palette.onSurfaceVariant} size={17} />
                  </TouchableOpacity>
                ) : null}
              </View>

              {hasBio && <View style={styles.bioStats}>{profileStats}</View>}

              {ownershipResolved && !isOwnProfile && !profileHidden && profileInfo && (
              <View style={styles.buttonRow}>

              <MotionPressable
                accessibilityRole="button"
                accessibilityLabel={isFollowing ? 'Unfollow' : followRequested ? 'Cancel follow request' : followsYou ? 'Follow back' : 'Follow'}
                accessibilityState={{ busy: followUpdating, selected: isFollowing || followRequested }}
                disabled={followUpdating}
                pressedScale={0.96}
                style={styles.followButton}
                onPress={handleToggleFollowing}>

                <Text style={styles.followText}>
                  {followUpdating ? 'Please wait…' : isFollowing ? 'Following' : followRequested ? 'Requested' : followsYou ? 'Follow back' : 'Follow'}
                </Text>

              </MotionPressable>

              <MotionPressable
                accessibilityRole="button"
                accessibilityLabel={`Chat with ${profileInfo?.name || target?.name || 'this user'}`}
                pressedScale={0.96}
                style={styles.messageButton}
                onPress={() =>
                  navigation.navigate('Conversation', {
                    uid: userId,
                    name: profileInfo?.name || target?.name || 'Roundup member',
                    avatar: profileInfo?.avatarUrl || target?.image || '',
                    online: target?.online,
                  })
                }>

                <MessageCircle
                  size={18}
                  color={palette.onSurface}
                />

                <Text style={styles.messageText}>
                  Chat
                </Text>

              </MotionPressable>

              </View>
              )}

              {!profileHidden && (
                <View style={styles.aboutContainer}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={aboutExpanded ? 'Hide profile details' : 'Show profile details'}
                    accessibilityState={{ expanded: aboutExpanded }}
                    activeOpacity={0.7}
                    style={styles.aboutHeader}
                    onPress={() => setAboutExpanded(current => !current)}>
                    <Text style={styles.aboutTitle}>About</Text>
                    {aboutExpanded
                      ? <ChevronUp color={palette.onSurfaceVariant} size={18} />
                      : <ChevronDown color={palette.onSurfaceVariant} size={18} />}
                  </TouchableOpacity>

                  {aboutExpanded && (
                    <View style={styles.aboutDetails}>
                      <View style={styles.aboutRow}>
                        <CalendarDays color={palette.onSurfaceVariant} size={17} />
                        <View style={styles.aboutCopy}>
                          <Text style={styles.aboutLabel}>Joined</Text>
                          <Text style={styles.aboutValue}>{joinedDate(profileInfo?.$createdAt)}</Text>
                        </View>
                      </View>
                      <View style={styles.aboutRow}>
                        <AtSign color={palette.onSurfaceVariant} size={17} />
                        <View style={styles.aboutCopy}>
                          <Text style={styles.aboutLabel}>Previous username</Text>
                          <Text style={styles.aboutValue}>
                            {profileInfo?.previousUsername
                              ? `@${profileInfo.previousUsername.replace(/^@/, '')}`
                              : 'No previous username'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  )}
                </View>
              )}

              <ProfileContentTabs
                activeTab={contentTab}
                counts={{ posts: displayedContentCounts.media, vids: displayedContentCounts.videos, text: displayedContentCounts.text, tagged: taggedItems.length }}
                countsLoaded={contentCountsLoaded}
                onChange={setContentTab}
              />
            </View>

            <ProfileLayoutToggle grid={gridLayout} onPress={() => setGridSections(current => ({ ...current, [contentTab]: !current[contentTab] }))} />
          </>

        }
        renderItem={({ item }) => {
          if (gridLayout) return <ProfilePostGridTile
            post={item.post}
            thumbnail={item.kind === 'media' ? item.image : undefined}
            portrait={contentTab === 'vids'}
            onPress={() => navigation.navigate('ProfilePosts', {
              postId: item.post.$id,
              userId: contentTab === 'tagged' ? item.post.authorId : userId,
              section: contentTab === 'tagged' ? (getPostMediaUrls(item.post).length ? undefined : 'text') : contentTab,
              focusedOnly: contentTab === 'tagged',
            })}
          />;
          const card = <ProfileBriefPostCard
            navigation={navigation}
            currentUserId={viewerId}
            avatarUrl={item.post.authorId === userId ? profileInfo?.avatarUrl : getCachedProfile(item.post.authorId)?.avatarUrl}
            username={item.post.authorId === userId
              ? profileInfo?.username || profileInfo?.name || 'Roundup member'
              : getCachedProfile(item.post.authorId)?.username || getCachedProfile(item.post.authorId)?.name || 'Roundup member'}
            post={item.post}
            thumbnailUrl={item.kind === 'media' ? item.image : undefined}
            reaction={viewerReactions[item.post.$id]}
            saved={savedPostIds.has(item.post.$id)}
            onOptions={openOtherPostOptions}
            onReact={toggleBriefReaction}
            onSave={toggleBriefSave}
            onShare={shareBriefPost}
            isVisible={isFocused && activeVideoPostId === item.post.$id}
          />;
          return card;
        }}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            {(profileInitialLoading || (!contentAccessResolved && !profileLoadFailed)) ? (
              <RoundupLoader size="medium" />
            ) : (
              <>
                {!profileHidden && !profileLoadFailed && <NearbyEmptyCat activity={privateContentHidden ? 'lock' : contentTab === 'vids' ? 'video' : contentTab === 'text' ? 'write' : contentTab === 'tagged' ? 'tag' : 'camera'} />}
                <Text style={styles.emptyTitle}>
                  {profileHidden
                    ? 'Profile unavailable'
                    : profileLoadFailed
                    ? 'Could not load profile posts'
                    : privateContentHidden
                    ? 'This account is private'
                    : contentTab === 'vids' ? 'No vids uploaded yet' : contentTab === 'text' ? 'No brief posts yet' : contentTab === 'tagged' ? 'No tagged posts yet' : 'No posts uploaded yet'}
                </Text>
                {privateContentHidden ? (
                  <Text style={styles.emptyText}>
                    {followRequested ? 'Your follow request is pending.' : 'Follow this account to see their posts and vids.'}
                  </Text>
                ) : null}
                {profileLoadFailed && !profileHidden && (
                  <TouchableOpacity accessibilityLabel="Retry loading profile" accessibilityRole="button" style={styles.emptyButton} onPress={() => {
                    setProfileInitialLoading(true);
                    loadProfile().catch(() => setProfileLoadFailed(true)).finally(() => setProfileInitialLoading(false));
                  }}>
                    <Text style={styles.emptyButtonText}>Try again</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        }

      />


    </SafeAreaView>
    <ReportBottomSheet
      visible={Boolean(reportTarget)}
      title={reportTarget?.targetType === 'post' ? 'Report post' : 'Report user'}
      subtitle={reportTarget?.targetType === 'post' ? 'Why are you reporting this post?' : 'Why are you reporting this account?'}
      targetType={reportTarget?.targetType}
      onClose={() => setReportTarget(null)}
      onSubmit={reason => { handleReport(reason); }}
    />
    <PostOptionsPopover
      anchor={postOptions?.anchor ?? null}
      isOwner={false}
      onAction={handlePostOption}
      onClose={() => setPostOptions(null)}
    />
    <ShareBottomSheet visible={profileShareVisible} profileId={userId} caption="" mediaUrl="" onClose={() => setProfileShareVisible(false)} />
    <ShareBottomSheet
      visible={Boolean(postToShare)}
      postId={postToShare?.postId}
      caption={postToShare?.caption || ''}
      mediaUrl=""
      isVideo={postToShare?.isVideo}
      onClose={() => setPostToShare(null)}
      onShared={(postId, increment) => {
        if (userId !== activeUserIdRef.current || postToShare?.viewerId !== viewerIdRef.current) return;
        const expectedShares = (postToShare?.postId === postId ? postToShare.shareBaseline : 0) + increment;
        setProfileTextPosts(current => {
          const updated = current.map(post => post.$id === postId
            ? { ...post, shareCount: Math.max(post.shareCount ?? 0, expectedShares) }
            : post);
          cacheOtherProfileSnapshot(postToShare.viewerId, userId, { profileTextPosts: updated });
          return updated;
        });
        setProfilePosts(current => {
          const updated = current.map(item => item.id === postId
            ? { ...item, post: { ...item.post, shareCount: Math.max(item.post.shareCount ?? 0, expectedShares) } }
            : item);
          cacheOtherProfileSnapshot(postToShare.viewerId, userId, { profilePosts: updated });
          return updated;
        });
        setTaggedItems(current => current.map(item => item.post.$id === postId
          ? { ...item, post: { ...item.post, shareCount: Math.max(item.post.shareCount ?? 0, expectedShares) } }
          : item));
      }}
    />
    <ProfilePhotoPreview
      visible={photoPreviewVisible && !profileHidden}
      uri={profileInfo?.avatarUrl}
      name={profileInfo?.username || profileInfo?.name}
      onClose={() => setPhotoPreviewVisible(false)}
    />
    </>

  );

}
const createStyles = (palette: AppearanceColors) => StyleSheet.create({

  container:{
    flex:1,
    backgroundColor: palette.background,
  },

  header:{
    alignItems:'center',
    backgroundColor: palette.background,
    flexDirection:'row',
    height:64,
    justifyContent:'space-between',
    paddingHorizontal:16,
  },

  headerButton: {
    alignItems: 'center',
    height: 40,
    justifyContent: 'center',
    width: 44,
  },

  headerTitle: { color: palette.onSurface, flex: 1, fontSize: 18, fontWeight: '800', textAlign: 'center' },

  profileDetailsCard: { backgroundColor: palette.secondaryContainer, borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, overflow: 'hidden', position: 'relative' },

  profileSection:{
    alignItems:'flex-start',
    flexDirection:'row',
    paddingHorizontal:18,
    paddingTop:14,
    position:'relative',
  },

  identityColumn: { alignItems: 'center', width: 96 },

  profileOverview: { flex: 1, justifyContent: 'flex-start', marginLeft: 16, marginTop: 6, minWidth: 0 },

  profileAction: { alignItems: 'center', backgroundColor: palette.elevation.level1, borderColor: palette.outlineVariant, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, height: 32, justifyContent: 'center', width: 32 },
  shareProfileAction: { position: 'absolute', right: 18, top: 14 },

  name:{ color: palette.onSurface, fontSize:26, fontWeight:'700', paddingRight: 40 },


  statsContainer:{
    flexDirection:'row',
    flexWrap:'wrap',
    gap:14,
    paddingTop:10,
  },
  bioStats: { paddingHorizontal: 20, paddingTop: 2 },

  statBox:{
    alignItems:'center',
    flexDirection:'row',
    minHeight:30,
    paddingHorizontal:0,
  },

  statNumber:{
    fontSize:13,
    fontWeight:'800',
    color: palette.onSurface,
  },

  statLabel:{
    fontSize:12,
    marginLeft:4,
    color: palette.onSurfaceVariant,
  },

  buttonRow:{ flexDirection:'row', gap:8, paddingHorizontal:20, paddingTop:10 },
  followButton:{ alignItems:'center', backgroundColor: palette.primary, borderRadius:17, flex:1, height:34, justifyContent:'center' },
  followText:{ color: palette.onPrimary, fontSize:14, fontWeight:'700' },
  messageButton:{ alignItems:'center', backgroundColor: palette.elevation.level1, borderColor: palette.outlineVariant, borderRadius:17, borderWidth:StyleSheet.hairlineWidth, flex:1, flexDirection:'row', height:34, justifyContent:'center' },
  messageText:{ color: palette.onSurface, fontSize:14, fontWeight:'600', marginLeft:6 },
  aboutContainer: { backgroundColor: palette.elevation.level1, borderColor: palette.outlineVariant, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, marginHorizontal: 20, marginTop: 10, overflow: 'hidden' },
  aboutHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 38, paddingHorizontal: 12 },
  aboutTitle: { color: palette.onSurface, fontSize: 14, fontWeight: '800' },
  aboutDetails: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, paddingBottom: 5, paddingHorizontal: 12, paddingTop: 4 },
  aboutRow: { alignItems: 'center', flexDirection: 'row', minHeight: 42 },
  aboutCopy: { flex: 1, marginLeft: 10 },
  aboutLabel: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '600' },
  aboutValue: { color: palette.onSurface, fontSize: 13, fontWeight: '600', marginTop: 1 },

  listContent: {
    flexGrow: 1,
    paddingBottom: 112,
  },

  loadMore: {
    marginVertical: 16,
  },

  postBox:{
    width:'33.333%',
    aspectRatio:1,
    padding:1,
  },
  vidBox: { aspectRatio: 9 / 16 },
  carouselBadge: { position: 'absolute', right: 7, top: 7 },

  taggedTextTile: { alignItems: 'center', backgroundColor: palette.secondaryContainer, justifyContent: 'center', padding: 10 },
  taggedTextPreview: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '600', lineHeight: 15, marginTop: 7, textAlign: 'center' },

  videoOverlay: { alignItems: 'center', bottom: 6, flexDirection: 'row', justifyContent: 'space-between', left: 6, position: 'absolute', right: 6 },
  playBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
  viewBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 12, flexDirection: 'row', paddingHorizontal: 7, paddingVertical: 5 },
  viewText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginLeft: 4 },


  emptyState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    minHeight: 300,
    paddingHorizontal: 28,
    paddingVertical: 44,
  },

  emptyTitle: {
    color: palette.onSurfaceVariant,
    fontSize: 15,
    fontWeight: '700',
    marginTop: 10,
  },

  emptyText: {
    color: palette.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
    maxWidth: 260,
    textAlign: 'center',
  },

  emptyButton: {
    backgroundColor: palette.primary,
    borderRadius: 999,
    marginTop: 14,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },

  emptyButtonText: {
    color: palette.onPrimary,
    fontSize: 13,
    fontWeight: '800',
  },

});
