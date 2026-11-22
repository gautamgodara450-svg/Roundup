import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, TouchableOpacity, View, Animated, DeviceEventEmitter } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused, useScrollToTop } from '@react-navigation/native';
import useActiveTabRefresh from '../hooks/useActiveTabRefresh';
import useNavigationScrollMotion from '../hooks/useNavigationScrollMotion';
import {
  Eye,
  Pencil,
  Send,
  Menu,
} from 'lucide-react-native';
import { useAppProfile } from '../context/AppDataContext';
import { showActionFeedback } from '../utils/actionFeedback';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { clearAppwriteReadCache } from '../services/appwrite';
import { countRenderableProfileSections, deletePost, getPostContentCountsByAuthor, getPostEngagement, getPostInteractionSettings, getPostMediaThumbnailUrls, getPostMediaUrls, getPostPrimaryVideo, getSavedPostIdsForPosts, hydratePostPlayback, isRenderablePost, isStandaloneVideoPost, listPostsByAuthorPage, listTaggedPosts, postContainsVideo, togglePostReaction, toggleSavedPost, updatePostCaption, updatePostInteractionSettings, type PostRow } from '../services/appwriteContent';
import { getFollowCounts, loadProfileIdentitiesForUsers, type AppwriteProfileRow } from '../services/appwriteSocial';
import TabSwipeNavigation from '../components/TabSwipeNavigation';
import CreatePostChoiceButton from '../components/CreatePostChoiceButton';
import CatAvatar from '../components/CatAvatar';
import SunAvatarPhoto from '../components/SunAvatarPhoto';
import ProfilePhotoPreview from '../components/ProfilePhotoPreview';
import ProfileContentTabs from '../components/ProfileContentTabs';
import ProfilePostGridTile from '../components/ProfilePostGridTile';
import ProfileLayoutToggle from '../components/ProfileLayoutToggle';
import ProfileBio from '../components/ProfileBio';
import ProfileBriefPostCard from '../components/ProfileBriefPostCard';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import { realtimeEqual, subscribeToProfileRows, subscribeToTableRowIds, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { splitPostCaption } from '../utils/postText';
import PostOptionsPopover, { type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import EditPostSheet from '../components/EditPostSheet';
import ManagePostSheet from '../components/ManagePostSheet';
import { formatPostCaption } from '../utils/postText';
import ShareBottomSheet from '../components/ShareBottomSheet';
import ReportBottomSheet from '../components/ReportBottomSheet';
import { submitReport } from '../services/appwriteModeration';
import { blockUser } from '../services/appwriteSafety';
import SettingsDrawer from '../components/SettingsDrawer';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';


type MediaItem = {
  kind: 'media';
  id: string;
  mediaUrl: string;
  type: 'photo' | 'video';
  thumbnail: string;
  views?: number;
  post: PostRow;
};

type TextPostItem = PostRow & { kind?: never };
type ProfileListItem = MediaItem | TextPostItem;

function getTextPostContent(post: PostRow) {
  return splitPostCaption(post.caption?.trim() || '');
}

const formatViews = (views: number) =>
  views >= 1000 ? `${(views / 1000).toFixed(views >= 10000 ? 0 : 1)}K` : String(views);

export default function ProfileScreen({ navigation }: any) {
  const [profileShareVisible, setProfileShareVisible] = useState(false);
  const navigationScroll = useNavigationScrollMotion('Profile');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const returnToSettings = useRef(false);
  const [photoPreviewVisible, setPhotoPreviewVisible] = useState(false);
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const isFocused = useIsFocused();
  const [contentTab, setContentTab] = useState<'posts' | 'vids' | 'text' | 'tagged'>('posts');
  const [gridSections, setGridSections] = useState<Partial<Record<typeof contentTab, boolean>>>({});
  const gridLayout = gridSections[contentTab] === true;
  const [activeVideoPostId, setActiveVideoPostId] = useState<string>();
  const profileListRef = useRef<FlatList<ProfileListItem>>(null);
  useScrollToTop(profileListRef);
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item?: ProfileListItem; index?: number | null; isViewable?: boolean }> }) => {
    const visibleVideo = viewableItems.reduce<(typeof viewableItems)[number] | undefined>((latest, entry) =>
      entry.isViewable && entry.item?.kind === 'media' && postContainsVideo(entry.item.post) &&
      (!latest || (entry.index ?? -1) > (latest.index ?? -1)) ? entry : latest, undefined);
    setActiveVideoPostId(visibleVideo?.item?.kind === 'media' ? visibleVideo.item.id : undefined);
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 55 }).current;
  const [uploadedMedia, setUploadedMedia] = useState<MediaItem[]>([]);
  const [taggedItems, setTaggedItems] = useState<ProfileListItem[]>([]);
  const [taggedAuthors, setTaggedAuthors] = useState<Record<string, AppwriteProfileRow>>({});
  const [profilePosts, setProfilePosts] = useState<PostRow[]>([]);
  const [viewerReactions, setViewerReactions] = useState<Record<string, 'like' | 'dislike'>>({});
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(() => new Set());
  const [profileLoading, setProfileLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [profileLoadFailed, setProfileLoadFailed] = useState(false);
  const [ownUserId, setOwnUserId] = useState('');
  const emptyArtScale = useRef(new Animated.Value(1)).current;
  const ownUserIdRef = useRef('');
  const profileRequestGeneration = useRef(0);
  const profilePageLoading = useRef(false);
  const hasProfileContentRef = useRef(false);
  const profileLoadedOnceRef = useRef(false);
  const reactionRequests = useRef(new Set<string>());
  const saveRequests = useRef(new Set<string>());
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [followCounts, setFollowCounts] = useState({ followers: 0, following: 0 });
  const [followCountsLoaded, setFollowCountsLoaded] = useState(false);
  const [contentCounts, setContentCounts] = useState({ media: 0, text: 0, videos: 0 });
  const [contentCountsLoaded, setContentCountsLoaded] = useState(false);
  const [taggedLoaded, setTaggedLoaded] = useState(false);
  const [postOptions, setPostOptions] = useState<{ post: PostRow; anchor: PostOptionsAnchor } | null>(null);
  const [postToEdit, setPostToEdit] = useState<PostRow | null>(null);
  const [postToManage, setPostToManage] = useState<PostRow | null>(null);
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; shareBaseline: number; isVideo: boolean } | null>(null);
  const [reportTarget, setReportTarget] = useState<{ postId: string; authorId: string } | null>(null);
  const { currentUserId, profile } = useAppProfile();
  const profileAvatarSource = useMemo(() => profile.avatar ? { uri: profile.avatar } : undefined, [profile.avatar]);
  hasProfileContentRef.current = profilePosts.length > 0 || uploadedMedia.length > 0 || taggedItems.length > 0;

  useEffect(() => {
    if (ownUserIdRef.current === currentUserId) return;
    profileRequestGeneration.current += 1;
    profilePageLoading.current = false;
    ownUserIdRef.current = currentUserId;
    profileLoadedOnceRef.current = false;
    setOwnUserId(currentUserId);
    setProfilePosts([]);
    setUploadedMedia([]);
    setTaggedItems([]);
    setTaggedAuthors({});
    setViewerReactions({});
    setSavedPostIds(new Set());
    saveRequests.current.clear();
    setFollowCounts({ followers: 0, following: 0 });
    setFollowCountsLoaded(false);
    setContentCounts({ media: 0, text: 0, videos: 0 });
    setContentCountsLoaded(false);
    setTaggedLoaded(false);
    setNextCursor(undefined);
    setProfileLoading(true);
  }, [currentUserId]);

  useEffect(() => {
    if (!isFocused) return;
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(emptyArtScale, { duration: 1200, toValue: 1.05, useNativeDriver: true, isInteraction: false }),
      Animated.timing(emptyArtScale, { duration: 1200, toValue: 1, useNativeDriver: true, isInteraction: false }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [emptyArtScale, isFocused]);

  const toMediaItems = useCallback(async (posts: PostRow[]) => {
    return posts.filter(post => isRenderablePost(post) && getPostMediaUrls(post).length > 0).map(post => {
      const mediaUrls = getPostMediaUrls(post);
      const standaloneVideo = isStandaloneVideoPost(post);
      const primaryVideo = standaloneVideo ? getPostPrimaryVideo(post) : undefined;
      return {
        kind: 'media' as const,
        id: post.$id,
        mediaUrl: primaryVideo?.mediaUrl || mediaUrls[0] || post.mediaUrl,
        type: standaloneVideo ? ('video' as const) : ('photo' as const),
        thumbnail: primaryVideo?.thumbnailUrl || getPostMediaThumbnailUrls(post)[0] || mediaUrls[0] || post.mediaUrl,
        views: post.viewCount ?? 0,
        post,
      };
    });
  }, []);

  const loadVideoThumbnails = useCallback((rows: PostRow[], requestGeneration: number) => {
    const videoRows = rows.filter(isStandaloneVideoPost);
    if (!videoRows.length) return;
    hydratePostPlayback(videoRows).then(authorizedRows => {
      if (requestGeneration !== profileRequestGeneration.current) return;
      const posters = new Map(authorizedRows
        .filter(row => Boolean(row.playbackThumbnailUrl))
        .map(row => [row.$id, getPostPrimaryVideo(row).thumbnailUrl]));
      if (!posters.size) return;
      setUploadedMedia(current => {
        let changed = false;
        const updated = current.map(item => {
          const poster = posters.get(item.id);
          if (!poster || item.thumbnail === poster) return item;
          changed = true;
          return { ...item, thumbnail: poster };
        });
        return changed ? updated : current;
      });
    }).catch(() => undefined);
  }, []);

  const loadProfileMedia = useCallback(async () => {
    const requestGeneration = ++profileRequestGeneration.current;
    profilePageLoading.current = true;
    try {
      const user = await getCurrentAppwriteUser();
      const page = await listPostsByAuthorPage(user.$id);
      const mediaItems = await toMediaItems(page.rows);
      if (requestGeneration !== profileRequestGeneration.current) return;
      ownUserIdRef.current = user.$id;
      setOwnUserId(user.$id);
      setProfilePosts(page.rows.filter(isRenderablePost));
      setUploadedMedia(mediaItems);
      loadVideoThumbnails(page.rows, requestGeneration);
      profileLoadedOnceRef.current = true;
      setNextCursor(page.nextCursor);
      setProfileLoadFailed(false);

      // Secondary profile data hydrates after the base grid is already
      // visible. Slow Function cold starts no longer block first paint.
      Promise.allSettled([
        getPostContentCountsByAuthor(user.$id),
        getFollowCounts(user.$id),
        listTaggedPosts(),
        getPostEngagement(page.rows.map(post => post.$id)),
        getSavedPostIdsForPosts(page.rows.map(post => post.$id)),
      ]).then(async ([counts, connections, taggedPosts, engagement, savedIds]) => {
        if (requestGeneration !== profileRequestGeneration.current) return;
        if (counts.status === 'fulfilled') {
          setContentCounts(counts.value);
          setContentCountsLoaded(true);
        }
        if (connections.status === 'fulfilled') {
          setFollowCounts(connections.value);
          setFollowCountsLoaded(true);
        }
        if (taggedPosts.status === 'fulfilled') {
          const [taggedMediaItems, identityResult, taggedEngagement] = await Promise.all([
            toMediaItems(taggedPosts.value),
            loadProfileIdentitiesForUsers(taggedPosts.value.map(post => post.authorId)),
            getPostEngagement(taggedPosts.value.map(post => post.$id)).catch(() => undefined),
          ]);
          const taggedMediaById = new Map(taggedMediaItems.map(item => [item.id, item]));
          const nextTaggedItems = taggedPosts.value
            .filter(isRenderablePost)
            .flatMap<ProfileListItem>(post => {
              const mediaItem = taggedMediaById.get(post.$id);
              if (mediaItem) return [mediaItem];
              return post.caption?.trim() ? [post] : [];
            });
          if (requestGeneration === profileRequestGeneration.current) {
            setTaggedItems(nextTaggedItems);
            setTaggedAuthors(Object.fromEntries(identityResult.profiles.map(author => [author.$id, author])));
            setTaggedLoaded(true);
            if (taggedEngagement) {
              setViewerReactions(current => ({
                ...current,
                ...Object.fromEntries(taggedEngagement.reactions
                  .filter(reaction => reaction.userId === taggedEngagement.userId)
                  .map(reaction => [reaction.postId, reaction.reaction])),
              }));
            }
          }
        }
        setTaggedLoaded(true);
        if (engagement.status === 'fulfilled') {
          setViewerReactions(current => ({
            ...current,
            ...Object.fromEntries(engagement.value.reactions
              .filter(reaction => reaction.userId === engagement.value.userId)
              .map(reaction => [reaction.postId, reaction.reaction])),
          }));
        }
        if (savedIds.status === 'fulfilled') {
          const pageIds = new Set(page.rows.map(post => post.$id));
          setSavedPostIds(current => new Set([
            ...[...current].filter(id => !pageIds.has(id) || saveRequests.current.has(id)),
            ...savedIds.value.filter(id => !saveRequests.current.has(id)),
          ]));
        }
      }).catch(() => undefined);
    } finally {
      if (requestGeneration === profileRequestGeneration.current) {
        profilePageLoading.current = false;
      }
    }
  }, [loadVideoThumbnails, toMediaItems]);
  useActiveTabRefresh(navigation, () => {
    setRefreshing(true);
    clearAppwriteReadCache();
    return loadProfileMedia().catch(() => setProfileLoadFailed(true)).finally(() => setRefreshing(false));
  });

  const loadMoreProfileMedia = useCallback(async () => {
    if (!nextCursor || profilePageLoading.current) return;
    const cursor = nextCursor;
    const requestGeneration = profileRequestGeneration.current;
    const requestedOwnerId = ownUserIdRef.current;
    profilePageLoading.current = true;
    setLoadingMore(true);
    try {
      const user = await getCurrentAppwriteUser();
      if (!requestedOwnerId || user.$id !== requestedOwnerId) return;
      const page = await listPostsByAuthorPage(user.$id, cursor);
      const [incoming, engagement, savedIds] = await Promise.all([
        toMediaItems(page.rows),
        getPostEngagement(page.rows.map(post => post.$id)),
        getSavedPostIdsForPosts(page.rows.map(post => post.$id)).catch(() => []),
      ]);
      if (
        requestGeneration !== profileRequestGeneration.current ||
        user.$id !== ownUserIdRef.current
      ) return;
      setProfilePosts(current => {
        const ids = new Set(current.map(item => item.$id));
        return [...current, ...page.rows.filter(isRenderablePost).filter(item => !ids.has(item.$id))];
      });
      setUploadedMedia(current => {
        const ids = new Set(current.map(item => item.id));
        return [...current, ...incoming.filter(item => !ids.has(item.id))];
      });
      loadVideoThumbnails(page.rows, requestGeneration);
      setViewerReactions(current => ({
        ...current,
        ...Object.fromEntries(engagement.reactions
          .filter(reaction => reaction.userId === engagement.userId)
          .map(reaction => [reaction.postId, reaction.reaction])),
      }));
      setSavedPostIds(current => new Set([...current, ...savedIds]));
      setNextCursor(page.nextCursor);
    } finally {
      if (requestGeneration === profileRequestGeneration.current) {
        profilePageLoading.current = false;
      }
      setLoadingMore(false);
    }
  }, [loadVideoThumbnails, nextCursor, toMediaItems]);

  useFocusEffect(
    useCallback(() => {
      if (returnToSettings.current) {
        returnToSettings.current = false;
        setSettingsOpen(true);
      }
      let active = true;
      // Keep the last successful snapshot visible while fresh data loads.
      // Clearing the global cache on every tab focus also forced unrelated
      // screens to repeat their Appwrite requests.
      const hasVisibleContent = hasProfileContentRef.current || profileLoadedOnceRef.current;
      if (!hasVisibleContent) setProfileLoading(true);
      loadProfileMedia().catch(() => {
        if (!active) return;
        if (!profileLoadedOnceRef.current) setProfileLoadFailed(true);
      }).finally(() => {
        if (active) setProfileLoading(false);
      });
      return () => { active = false; };
    }, [loadProfileMedia]),
  );

  const subscribedProfilePostIds = Array.from(new Set([
    ...profilePosts.map(post => post.$id),
    ...taggedItems.map(item => item.kind === 'media' ? item.id : item.$id),
  ])).join('|');

  useEffect(() => {
    if (!isFocused) return;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const queueRefresh = () => {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        clearAppwriteReadCache();
        loadProfileMedia().catch(() => setProfileLoadFailed(true));
      }, 140);
    };
    const postUnsubscribe = subscribeToTableRowIds<PostRow>(
      'posts',
      subscribedProfilePostIds ? subscribedProfilePostIds.split('|') : [],
      (row, events) => {
        if (events?.some(event => event.endsWith('.delete'))) {
          queueRefresh();
          return;
        }
        setProfilePosts(current => current.map(post => post.$id === row.$id ? { ...post, ...row } : post));
        setUploadedMedia(current => current.map(item => item.id === row.$id
          ? { ...item, post: { ...item.post, ...row }, views: row.viewCount ?? item.views }
          : item));
        setTaggedItems(current => current.map(item => {
          if (item.kind === 'media') {
            return item.id === row.$id
              ? { ...item, post: { ...item.post, ...row }, views: row.viewCount ?? item.views }
              : item;
          }
          return item.$id === row.$id ? { ...item, ...row } : item;
        }));
      },
    );
    const authorPostUnsubscribe = ownUserId
      ? subscribeToTableRowsMatching<PostRow>(
        'posts',
        [realtimeEqual('authorId', [ownUserId])],
        (_row, events) => {
          if (events?.some(event => event.endsWith('.create') || event.endsWith('.delete'))) queueRefresh();
        },
      )
      : () => undefined;
    const taggedPostUnsubscribe = ownUserId
      ? subscribeToTableRowsMatching<{ $id: string; userId: string }>(
        'post_tags',
        [realtimeEqual('userId', [ownUserId])],
        queueRefresh,
      )
      : () => undefined;
    const uploadSubscription = DeviceEventEmitter.addListener('roundup:post-upload-progress', progress => {
      if (progress?.status === 'complete') queueRefresh();
    });
    const socialSubscription = DeviceEventEmitter.addListener('roundup:social-graph-updated', event => {
      if (event?.userIds?.includes(ownUserId)) queueRefresh();
    });
    return () => {
      postUnsubscribe();
      authorPostUnsubscribe();
      taggedPostUnsubscribe();
      uploadSubscription.remove();
      socialSubscription.remove();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [isFocused, loadProfileMedia, ownUserId, subscribedProfilePostIds]);

  const taggedAuthorIds = useMemo(() => Object.keys(taggedAuthors).sort().join('|'), [taggedAuthors]);
  useEffect(() => {
    if (!taggedAuthorIds) return;
    return subscribeToProfileRows(taggedAuthorIds.split('|'), incoming => {
      setTaggedAuthors(current => ({
        ...current,
        [incoming.$id]: { ...current[incoming.$id], ...incoming },
      }));
    });
  }, [taggedAuthorIds]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [profile.avatar]);

  const profileListItems = useMemo<ProfileListItem[]>(() => {
    if (contentTab === 'text') return profilePosts.filter(post => getPostMediaUrls(post).length === 0 && Boolean(post.caption?.trim()));
    if (contentTab === 'vids') return uploadedMedia.filter(item => item.type === 'video');
    if (contentTab === 'tagged') return taggedItems;
    return uploadedMedia.filter(item => item.type !== 'video');
  }, [contentTab, profilePosts, taggedItems, uploadedMedia]);
  const displayedContentCounts = useMemo(
    () => contentCountsLoaded && !profileLoading && !nextCursor && !profileLoadFailed
      ? countRenderableProfileSections(profilePosts)
      : contentCounts,
    [contentCounts, contentCountsLoaded, profileLoading, nextCursor, profileLoadFailed, profilePosts],
  );
  const expectedContentCount = contentTab === 'text'
    ? contentCounts.text
    : contentTab === 'vids'
      ? contentCounts.videos
      : contentTab === 'tagged' ? taggedItems.length : contentCounts.media;
  const activeTabLoading = profileLoading || (contentTab === 'tagged' && !taggedLoaded);
  useEffect(() => {
    if (profileListItems.length || !expectedContentCount || !nextCursor || loadingMore) return;
    loadMoreProfileMedia().catch(() => undefined);
  }, [expectedContentCount, loadMoreProfileMedia, loadingMore, nextCursor, profileListItems.length]);

  const totalVideoViews = useMemo(
    () =>
      uploadedMedia.filter(item => item.type === 'video').reduce(
        (total, item) => total + (item.views ?? 0),
        0,
      ),
    [uploadedMedia],
  );

  const getTextPostIdentity = useCallback((post: PostRow) => {
    const author = taggedAuthors[post.authorId];
    if (author) return {
      avatarUrl: author.avatarUrl || '',
      name: author.name || author.username || 'Roundup member',
      username: author.username || '',
    };
    return {
      avatarUrl: post.authorId === ownUserId ? profile.avatar : '',
      name: post.authorId === ownUserId ? profile.name || profile.username || 'Roundup member' : 'Roundup member',
      username: post.authorId === ownUserId ? profile.username : '',
    };
  }, [ownUserId, profile.avatar, profile.name, profile.username, taggedAuthors]);

  const toggleBriefReaction = useCallback((post: PostRow, reaction: 'like' | 'dislike') => {
    if (reactionRequests.current.has(post.$id)) return;
    const previous = viewerReactions[post.$id];
    const next = previous === reaction ? undefined : reaction;
    const adjust = (value: number | undefined, delta: number) => Math.max(0, (value ?? 0) + delta);
    setViewerReactions(current => {
      const updated = { ...current };
      if (next) updated[post.$id] = next;
      else delete updated[post.$id];
      return updated;
    });
    setProfilePosts(current => current.map(item => item.$id === post.$id ? {
      ...item,
      dislikeCount: adjust(item.dislikeCount, (previous === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0)),
      likeCount: adjust(item.likeCount, (previous === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0)),
    } : item));
    setUploadedMedia(current => current.map(item => item.id === post.$id ? {
      ...item,
      post: {
        ...item.post,
        dislikeCount: adjust(item.post.dislikeCount, (previous === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0)),
        likeCount: adjust(item.post.likeCount, (previous === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0)),
      },
    } : item));
    setTaggedItems(current => current.map(item => {
      if (item.kind === 'media') return item.id === post.$id ? { ...item, post: {
        ...item.post,
        dislikeCount: adjust(item.post.dislikeCount, (previous === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0)),
        likeCount: adjust(item.post.likeCount, (previous === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0)),
      } } : item;
      if (item.$id !== post.$id) return item;
      return {
        ...item,
        dislikeCount: adjust(item.dislikeCount, (previous === 'dislike' ? -1 : 0) + (next === 'dislike' ? 1 : 0)),
        likeCount: adjust(item.likeCount, (previous === 'like' ? -1 : 0) + (next === 'like' ? 1 : 0)),
      };
    }));
    reactionRequests.current.add(post.$id);
    togglePostReaction(post.$id, reaction)
      .catch(error => {
        setViewerReactions(current => {
          const restored = { ...current };
          if (previous) restored[post.$id] = previous;
          else delete restored[post.$id];
          return restored;
        });
        loadProfileMedia().catch(() => undefined);
        Alert.alert('Could not update reaction', error instanceof Error ? error.message : 'Please try again.');
      })
      .finally(() => reactionRequests.current.delete(post.$id));
  }, [loadProfileMedia, viewerReactions]);
  const toggleBriefSave = useCallback((post: PostRow) => {
    if (saveRequests.current.has(post.$id)) return;
    saveRequests.current.add(post.$id);
    const wasSaved = savedPostIds.has(post.$id);
    setSavedPostIds(current => {
      const next = new Set(current);
      if (wasSaved) next.delete(post.$id);
      else next.add(post.$id);
      return next;
    });
    setProfilePosts(current => current.map(item => item.$id === post.$id
      ? { ...item, saveCount: Math.max(0, (item.saveCount ?? 0) + (wasSaved ? -1 : 1)) }
      : item));
    setUploadedMedia(current => current.map(item => item.id === post.$id
      ? { ...item, post: { ...item.post, saveCount: Math.max(0, (item.post.saveCount ?? 0) + (wasSaved ? -1 : 1)) } }
      : item));
    setTaggedItems(current => current.map(item => item.kind === 'media' && item.id === post.$id
      ? { ...item, post: { ...item.post, saveCount: Math.max(0, (item.post.saveCount ?? 0) + (wasSaved ? -1 : 1)) } }
      : item.kind !== 'media' && item.$id === post.$id
        ? { ...item, saveCount: Math.max(0, (item.saveCount ?? 0) + (wasSaved ? -1 : 1)) }
        : item));
    toggleSavedPost(post.$id)
      .then(saved => {
        if (saved === !wasSaved) return;
        setSavedPostIds(current => {
          const next = new Set(current);
          if (saved) next.add(post.$id);
          else next.delete(post.$id);
          return next;
        });
        loadProfileMedia().catch(() => undefined);
      })
      .catch(error => {
        setSavedPostIds(current => {
          const next = new Set(current);
          if (wasSaved) next.add(post.$id);
          else next.delete(post.$id);
          return next;
        });
        loadProfileMedia().catch(() => undefined);
        Alert.alert('Could not update saved post', error instanceof Error ? error.message : 'Please try again.');
      })
      .finally(() => saveRequests.current.delete(post.$id));
  }, [loadProfileMedia, savedPostIds]);
  const shareBriefPost = useCallback((post: PostRow) => {
    setPostToShare({ postId: post.$id, caption: post.caption || '', shareBaseline: post.shareCount ?? 0, isVideo: isStandaloneVideoPost(post) });
  }, []);
  const openProfilePostOptions = useCallback((post: PostRow, anchor: PostOptionsAnchor) => {
    setPostOptions({ post, anchor });
  }, []);

  const removePostLocally = useCallback((post: PostRow) => {
    const hasMedia = getPostMediaUrls(post).length > 0;
    const isVid = isStandaloneVideoPost(post);
    setProfilePosts(current => current.filter(item => item.$id !== post.$id));
    setUploadedMedia(current => current.filter(item => item.id !== post.$id));
    setTaggedItems(current => current.filter(item => (item.kind === 'media' ? item.id : item.$id) !== post.$id));
    setContentCounts(current => ({
      media: Math.max(0, current.media - (hasMedia && !isVid ? 1 : 0)),
      text: Math.max(0, current.text - (!hasMedia ? 1 : 0)),
      videos: Math.max(0, current.videos - (isVid ? 1 : 0)),
    }));
  }, []);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    if (!postOptions) return;
    const post = postOptions.post;
    const isOwner = post.authorId === ownUserIdRef.current;
    if (action === 'manage') {
      if (isOwner) setPostToManage(post);
      return;
    }
    if (action === 'edit') {
      if (!isOwner) return;
      setPostToEdit(post);
      return;
    }
    if (action === 'report') {
      if (!isOwner) setReportTarget({ postId: post.$id, authorId: post.authorId });
      return;
    }
    if (action === 'block') {
      if (isOwner) return;
      Alert.alert('Block user?', 'Their posts and chats will be hidden from you.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: () => blockUser(post.authorId)
            .then(() => setTaggedItems(current => current.filter(item =>
              (item.kind === 'media' ? item.post.authorId : item.authorId) !== post.authorId)))
            .catch(() => Alert.alert('Could not block user', 'Please try again.')),
        },
      ]);
      return;
    }
    if (action !== 'delete' || !isOwner) return;
    Alert.alert('Delete post?', 'This post and its interactions will be permanently removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          removePostLocally(post);
          deletePost(post.$id).catch(error => {
            Alert.alert('Could not delete post', error instanceof Error ? error.message : 'Please try again.');
            loadProfileMedia().catch(() => setProfileLoadFailed(true));
          });
        },
      },
    ]);
  }, [loadProfileMedia, postOptions, removePostLocally]);

  const savePostEdit = useCallback(async (caption: string, title: string, details: { locationName?: string; taggedUserIds?: string[] }) => {
    if (!postToEdit) return;
    const persistedCaption = formatPostCaption(title, caption);
    await updatePostCaption(postToEdit.$id, persistedCaption, details);
    setProfilePosts(current => current.map(post => post.$id === postToEdit.$id
      ? { ...post, caption: persistedCaption, locationName: details.locationName ?? post.locationName }
      : post));
    setUploadedMedia(current => current.map(item => item.id === postToEdit.$id
      ? { ...item, post: { ...item.post, caption: persistedCaption, locationName: details.locationName ?? item.post.locationName } }
      : item));
    setTaggedItems(current => current.map(item => {
      if (item.kind === 'media') {
        return item.id === postToEdit.$id
          ? { ...item, post: { ...item.post, caption: persistedCaption } }
          : item;
      }
      return item.$id === postToEdit.$id ? { ...item, caption: persistedCaption } : item;
    }));
  }, [postToEdit]);

  const submitPostReport = useCallback((reason: string) => {
    const target = reportTarget;
    setReportTarget(null);
    if (!target) return;
    const request = reason === 'Block User'
      ? blockUser(target.authorId).then(() => setTaggedItems(current => current.filter(item =>
        (item.kind === 'media' ? item.post.authorId : item.authorId) !== target.authorId)))
      : submitReport({ targetId: target.postId, targetType: 'post', reason });
    request
      .then(() => { if (reason !== 'Block User') showActionFeedback('Report submitted'); })
      .catch(() => Alert.alert('Could not complete this action', 'Please try again.'));
  }, [reportTarget]);

  const editPostContent = postToEdit ? getTextPostContent(postToEdit) : { body: '', title: '' };
  const profileStats = <View style={styles.statsContainer}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="View followers" activeOpacity={0.65} hitSlop={8} style={styles.statBox}
      onPress={() => navigation.push('Followers', { tab: 'Followers' })}>
      <Text style={styles.statNumber}>{followCountsLoaded ? followCounts.followers : '—'}</Text>
      <Text style={styles.statLabel}>Followers</Text>
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="View following" activeOpacity={0.65} hitSlop={8} style={styles.statBox}
      onPress={() => navigation.push('Followers', { tab: 'Following' })}>
      <Text style={styles.statNumber}>{followCountsLoaded ? followCounts.following : '—'}</Text>
      <Text style={styles.statLabel}>Following</Text>
    </TouchableOpacity>
  </View>;
  const hasBio = Boolean(profile.bio?.trim());

  return (
    <TabSwipeNavigation activeTab="Profile" navigation={navigation}>
    <SafeAreaView style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.header, { backgroundColor: theme.colors.background }]}>
        <View style={styles.headerButton} />
        <Text numberOfLines={1} style={styles.headerTitle}>
          {profile.username ? `@${profile.username.replace(/^@/, '')}` : profile.name || 'Profile'}
        </Text>
        <TouchableOpacity
          accessibilityLabel="Open settings"
          accessibilityRole="button"
          activeOpacity={0.65}
          style={styles.headerButton}
          onPress={() => setSettingsOpen(true)}>
          <Menu size={23} color={theme.colors.onSurface} strokeWidth={2.2} />
        </TouchableOpacity>
      </View>

      <FlatList
        onScroll={navigationScroll.onScroll}
        scrollEventThrottle={32}
        ref={profileListRef}
        key={`${contentTab}-${gridLayout ? 'grid' : 'feed'}`}
        data={profileListItems}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        numColumns={gridLayout ? 3 : 1}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        keyExtractor={item => item.kind === 'media' ? item.id : item.$id}
        showsVerticalScrollIndicator={false}
        onEndReached={() => loadMoreProfileMedia().catch(() => undefined)}
        onEndReachedThreshold={0.5}
        refreshControl={<MaterialRefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          clearAppwriteReadCache();
          loadProfileMedia().catch(() => setProfileLoadFailed(true)).finally(() => setRefreshing(false));
        }} />}
        contentContainerStyle={styles.listContent}
        ListFooterComponent={loadingMore ? <RoundupLoader size="small" style={styles.loadMore} /> : null}
        renderItem={({ item }) => {
          const post = item.kind === 'media' ? item.post : item;
          if (gridLayout) return <ProfilePostGridTile
            post={post}
            thumbnail={item.kind === 'media' ? item.thumbnail : undefined}
            portrait={contentTab === 'vids'}
            onPress={() => navigation.navigate('ProfilePosts', {
              postId: post.$id,
              userId: contentTab === 'tagged' ? post.authorId : ownUserId,
              section: contentTab === 'tagged' ? (getPostMediaUrls(post).length ? undefined : 'text') : contentTab,
              focusedOnly: contentTab === 'tagged',
            })}
          />;
          const identity = getTextPostIdentity(post);
          const card = <ProfileBriefPostCard
            navigation={navigation}
            currentUserId={currentUserId}
            avatarUrl={identity.avatarUrl}
            username={identity.username || identity.name}
            post={post}
            thumbnailUrl={item.kind === 'media' ? item.thumbnail : undefined}
            reaction={viewerReactions[post.$id]}
            saved={savedPostIds.has(post.$id)}
            onOptions={openProfilePostOptions}
            onReact={toggleBriefReaction}
            onSave={toggleBriefSave}
            onShare={shareBriefPost}
            isVisible={isFocused && activeVideoPostId === post.$id}
          />;
          return card;
        }}
        ListHeaderComponent={
          <>
            <View style={styles.profileDetailsCard}>
              <View style={styles.profileSection}>
                <View style={styles.identityColumn}>
                  <TouchableOpacity
                    accessibilityLabel={profileAvatarSource && !avatarFailed ? 'View profile photo' : 'Edit profile photo'}
                    accessibilityRole="button"
                    onPress={() => {
                      if (profileAvatarSource && !avatarFailed) setPhotoPreviewVisible(true);
                      else navigation.navigate('EditProfile');
                    }}>
                  {profileAvatarSource && !avatarFailed ? (
                    <SunAvatarPhoto source={profileAvatarSource} size={96} shape="circle" backgroundColor={palette.secondaryContainer} onError={() => setAvatarFailed(true)} />
                  ) : (
                    <CatAvatar seed={profile.username || profile.name} size={96} sunShape />
                  )}
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Edit profile" hitSlop={8}
                    style={[styles.profileAction, styles.editProfileAction]} onPress={() => navigation.navigate('EditProfile')}>
                    <Pencil color={palette.onSurfaceVariant} size={16} />
                  </TouchableOpacity>
                </View>

                <View style={styles.profileOverview}>
                  {!!profile.name && <Text adjustsFontSizeToFit minimumFontScale={0.55} numberOfLines={1} style={styles.name}>{profile.name}</Text>}
                  <ProfileBio bio={profile.bio} inline />
                  {!hasBio && profileStats}
                </View>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Share profile"
                  accessibilityState={{ disabled: profileLoading || !ownUserIdRef.current }}
                  disabled={profileLoading || !ownUserIdRef.current}
                  hitSlop={8}
                  style={[styles.profileAction, styles.shareProfileAction, (profileLoading || !ownUserIdRef.current) && styles.buttonDisabled]}
                  onPress={() => {
                    if (!ownUserIdRef.current) return;
                    setProfileShareVisible(true);
                  }}>
                  <Send color={palette.onSurfaceVariant} size={17} />
                </TouchableOpacity>
              </View>

              {hasBio && <View style={styles.bioStats}>{profileStats}</View>}
              <ProfileContentTabs
                activeTab={contentTab}
                counts={{ posts: displayedContentCounts.media, vids: displayedContentCounts.videos, text: displayedContentCounts.text, tagged: taggedItems.length }}
                countsLoaded={contentCountsLoaded}
                onChange={setContentTab}
              />
            </View>

            <ProfileLayoutToggle grid={gridLayout} onPress={() => setGridSections(current => ({ ...current, [contentTab]: !current[contentTab] }))} />
            {contentTab === 'vids' && totalVideoViews > 0 && (
              <View style={styles.videoSummary}>
                <Eye size={16} color={palette.onSurface} />
                <Text style={styles.videoSummaryText}>
                  {formatViews(totalVideoViews)} total video views
                </Text>
              </View>
            )}
          </>
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            {activeTabLoading ? (
              <>
                <ContentSkeleton variant="feed" count={2} />
              </>
            ) : !profileLoadFailed && (
              <Animated.View style={[styles.emptyArtwork, { transform: [{ scale: emptyArtScale }] }]}>
                <NearbyEmptyCat activity={contentTab === 'vids' ? 'video' : contentTab === 'text' ? 'write' : contentTab === 'tagged' ? 'tag' : 'camera'} />
              </Animated.View>
            )}
            {!activeTabLoading && <Text style={styles.emptyTitle}>
              {profileLoadFailed
                ? 'Could not load your profile posts'
                : contentTab === 'vids'
                  ? 'No vids uploaded yet'
                  : contentTab === 'text'
                    ? 'No brief posts yet'
                    : contentTab === 'tagged' ? 'No tagged posts yet' : 'No posts uploaded yet'}
            </Text>}
            {!activeTabLoading && (profileLoadFailed ? (
              <TouchableOpacity style={styles.emptyButton} onPress={() => {
                setProfileLoading(true);
                loadProfileMedia().catch(() => setProfileLoadFailed(true)).finally(() => setProfileLoading(false));
              }}>
                <Text style={styles.emptyButtonText}>Try again</Text>
              </TouchableOpacity>
            ) : (
              <>
                <Text style={styles.emptyText}>
                  {contentTab === 'vids'
                    ? 'Turn a moment into your first vid.'
                    : contentTab === 'text'
                      ? 'Share a thought, story, or update with your community.'
                      : contentTab === 'tagged'
                        ? 'Posts you are tagged in will appear here.'
                      : 'Your profile is ready — share your first moment.'}
                </Text>
                {contentTab !== 'tagged' ? <CreatePostChoiceButton
                  accessibilityLabel={contentTab === 'text' ? 'Write your first post' : 'Create your first post'}
                  style={styles.emptyButton}
                  onSelect={mode => navigation.navigate('CreatePost', { mode })}>
                  <Text style={styles.emptyButtonText}>
                    {contentTab === 'text' ? 'Write your first post' : 'Create your first post'}
                  </Text>
                </CreatePostChoiceButton> : null}
              </>
            ))}
          </View>
        }
      />
      <PostOptionsPopover
        anchor={postOptions?.anchor ?? null}
        isOwner={postOptions?.post.authorId === ownUserIdRef.current}
        onAction={handlePostOption}
        onClose={() => setPostOptions(null)}
      />
      <ReportBottomSheet
        visible={Boolean(reportTarget)}
        title="Report post"
        subtitle="Why are you reporting this post?"
        targetType="post"
        onClose={() => setReportTarget(null)}
        onSubmit={submitPostReport}
      />
      <EditPostSheet
        caption={editPostContent.body}
        postId={postToEdit?.$id}
        locationName={postToEdit?.locationName}
        onClose={() => setPostToEdit(null)}
        onSave={savePostEdit}
        title={editPostContent.title}
        visible={Boolean(postToEdit)}
      />
      <ManagePostSheet
        visible={Boolean(postToManage)}
        settings={postToManage ? getPostInteractionSettings(postToManage) : undefined}
        onClose={() => setPostToManage(null)}
        onSave={async settings => {
          if (!postToManage) return;
          await updatePostInteractionSettings(postToManage.$id, settings);
          const interactionSettings = JSON.stringify(settings);
          setProfilePosts(current => current.map(post => post.$id === postToManage.$id ? { ...post, interactionSettings } : post));
          setUploadedMedia(current => current.map(item => item.id === postToManage.$id ? { ...item, post: { ...item.post, interactionSettings } } : item));
          setTaggedItems(current => current.map(item => item.kind === 'media'
            ? (item.id === postToManage.$id ? { ...item, post: { ...item.post, interactionSettings } } : item)
            : (item.$id === postToManage.$id ? { ...item, interactionSettings } : item)));
        }}
      />
      <ShareBottomSheet visible={profileShareVisible} profileId={ownUserId} caption="" mediaUrl="" onClose={() => setProfileShareVisible(false)} />
      <ShareBottomSheet
        visible={Boolean(postToShare)}
        postId={postToShare?.postId}
        caption={postToShare?.caption || ''}
        mediaUrl=""
        isVideo={postToShare?.isVideo}
        onClose={() => setPostToShare(null)}
        onShared={(postId, increment) => {
          const expectedShares = (postToShare?.postId === postId ? postToShare.shareBaseline : 0) + increment;
          setProfilePosts(current => current.map(post => post.$id === postId
            ? { ...post, shareCount: Math.max(post.shareCount ?? 0, expectedShares) }
            : post));
          setUploadedMedia(current => current.map(item => item.id === postId
            ? { ...item, post: { ...item.post, shareCount: Math.max(item.post.shareCount ?? 0, expectedShares) } }
            : item));
          setTaggedItems(current => current.map(item => {
            if (item.kind === 'media') return item.id === postId
              ? { ...item, post: { ...item.post, shareCount: Math.max(item.post.shareCount ?? 0, expectedShares) } }
              : item;
            if (item.$id !== postId) return item;
            return { ...item, shareCount: Math.max(item.shareCount ?? 0, expectedShares) };
          }));
        }}
      />
      <SettingsDrawer visible={settingsOpen} onClose={() => setSettingsOpen(false)} onNavigateToScreen={() => { returnToSettings.current = true; }} navigation={navigation} />
      <ProfilePhotoPreview
        visible={photoPreviewVisible}
        uri={profile.avatar}
        name={profile.username || profile.name}
        onClose={() => setPhotoPreviewVisible(false)}
      />
    </SafeAreaView>
    </TabSwipeNavigation>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  header: {
    alignItems: 'center',
    backgroundColor: palette.background,
    flexDirection: 'row',
    height: 64,
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  headerButton: { alignItems: 'center', height: 40, justifyContent: 'center', width: 40 },
  headerTitle: { color: palette.onSurface, fontSize: 18, fontWeight: '800' },
  listContent: { flexGrow: 1, paddingBottom: 112 },
  loadMore: { marginVertical: 16 },
  profileDetailsCard: { backgroundColor: palette.secondaryContainer, borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, overflow: 'hidden', position: 'relative' },
  profileSection: { alignItems: 'flex-start', flexDirection: 'row', paddingHorizontal: 18, paddingTop: 14, position: 'relative' },
  identityColumn: { alignItems: 'center', width: 96, position: 'relative' },
  profileOverview: { flex: 1, justifyContent: 'flex-start', marginLeft: 16, marginTop: 6, minWidth: 0 },
  statsContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, paddingTop: 10 },
  bioStats: { paddingHorizontal: 20, paddingTop: 2 },
  statBox: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 30,
    paddingHorizontal: 0,
  },
  statNumber: { color: palette.onSurface, fontSize: 13, fontWeight: '800' },
  statLabel: { color: palette.onSurfaceVariant, fontSize: 12, marginLeft: 4 },
  name: { color: palette.onSurface, fontSize: 26, fontWeight: '700', paddingRight: 40 },
  profileAction: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level1,
    borderColor: palette.outlineVariant,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  shareProfileAction: { position: 'absolute', right: 18, top: 14 },
  editProfileAction: { position: 'absolute', bottom: -3, right: -3, height: 28, width: 28, borderRadius: 14 },
  videoSummary: { alignItems: 'center', backgroundColor: palette.secondaryContainer, flexDirection: 'row', justifyContent: 'center', paddingVertical: 10 },
  videoSummaryText: { color: palette.onSecondaryContainer, fontSize: 13, fontWeight: '700', marginLeft: 6 },
  buttonDisabled: { opacity: 0.45 },
  mediaCell: { aspectRatio: 1, padding: 1, width: '33.333%' },
  carouselBadge: { position: 'absolute', right: 7, top: 7 },
  vidCell: { aspectRatio: 9 / 16 },
  taggedTextTile: { alignItems: 'center', backgroundColor: palette.secondaryContainer, justifyContent: 'center', padding: 10 },
  taggedTextPreview: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '600', lineHeight: 15, marginTop: 7, textAlign: 'center' },
  videoOverlay: { alignItems: 'center', bottom: 6, flexDirection: 'row', justifyContent: 'space-between', left: 6, position: 'absolute', right: 6 },
  playBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
  viewBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 12, flexDirection: 'row', paddingHorizontal: 7, paddingVertical: 5 },
  viewText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginLeft: 4 },
  emptyState: { alignItems: 'center', flex: 1, justifyContent: 'center', minHeight: 300, paddingHorizontal: 28, paddingVertical: 44 },
  emptyArtwork: { alignItems: 'center', height: 156, justifyContent: 'center', marginBottom: 10, width: 220 },
  emptyTitle: { color: palette.onSurface, fontSize: 16, fontWeight: '800' },
  emptyText: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 20, marginTop: 7, textAlign: 'center' },
  emptyButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 16, paddingHorizontal: 16, paddingVertical: 10 },
  emptyButtonText: { color: palette.onPrimary, fontSize: 13, fontWeight: '800' },
});
