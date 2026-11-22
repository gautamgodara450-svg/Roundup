import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, TouchableOpacity, View, AppState } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { ArrowLeft } from 'lucide-react-native';

import FeedCard from '../components/FeedCard';
import ReportBottomSheet from '../components/ReportBottomSheet';
import ShareBottomSheet from '../components/ShareBottomSheet';
import EditPostSheet from '../components/EditPostSheet';
import ManagePostSheet from '../components/ManagePostSheet';
import PostOptionsPopover, { type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import RoundupLoader from '../components/RoundupLoader';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import {
  deletePost,
  getPostById,
  getPostEngagement,
  getPostInteractionSettings,
  hydratePostPlayback,
  getPostMediaFit,
  getPostMediaThumbnailUrls,
  getPostMediaUrls,
  getSavedPostIdsForPosts,
  isRenderablePost,
  isStandaloneVideoPost,
  listFeedPosts,
  listPostsByAuthorPage,
  listSavedPostsPage,
  listPostTags,
  recordPostView,
  togglePostReaction,
  toggleSavedPost,
  updatePostCaption,
  updatePostInteractionSettings,
  type PostRow,
  type SavedPostRow,
  type PostInteractionSettings,
} from '../services/appwriteContent';
import { blockUser, listBlockedUserIds } from '../services/appwriteSafety';
import { submitReport } from '../services/appwriteModeration';
import { getCachedProfile, loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import { realtimeEqual, subscribeToProfileRows, subscribeToTableRowIds, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { formatPostCaption, splitPostCaption } from '../utils/postText';
import { formatPostTime } from '../utils/postTime';
import useReducedMotion from '../hooks/useReducedMotion';
import { Layout } from '../theme';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
const OPENED_POST_UPWARD_OFFSET = 24;

type FeedItem = {
  authorId: string;
  avatarUrl: string;
  caption: string;
  comments: number;
  disliked: boolean;
  dislikes: number;
  id: string;
  images: string[];
  mediaThumbnails: string[];
  liked: boolean;
  likes: number;
  mediaFit: 'contain' | 'cover';
  mediaType: string;
  mediaTypes?: string[];
  videoOverlayText?: string;
  saved: boolean;
  saves: number;
  interactionSettings: PostInteractionSettings;
  locationName?: string;
  taggedPeople?: Array<{ id: string; name?: string; username: string; avatarUrl?: string }>;
  shares: number;
  time: string;
  title: string;
  username: string;
  views: string;
};

export default function ProfilePostsScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const isFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const reduceMotion = useReducedMotion();
  const authorId = route?.params?.userId as string | undefined;
  const initialPostId = route?.params?.postId as string | undefined;
  const isSharedPost = route?.name === 'SharedPost';
  const focusedOnly = route?.params?.focusedOnly === true && !isSharedPost;
  const section = route?.params?.section as 'posts' | 'vids' | 'text' | undefined;
  const isSavedFeed = route?.params?.source === 'saved';
  const [posts, setPosts] = useState<FeedItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [profileTitle, setProfileTitle] = useState('Posts');
  const [nextCursor, setNextCursor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [feedNotice, setFeedNotice] = useState('');
  const [activeVideoPostId, setActiveVideoPostId] = useState<string>();
  const [visiblePostIds, setVisiblePostIds] = useState<ReadonlySet<string>>(new Set());
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; mediaUrl: string; isVideo: boolean; shareBaseline: number } | null>(null);
  const [postToReport, setPostToReport] = useState<{ postId: string; authorId: string } | null>(null);
  const [postToEdit, setPostToEdit] = useState<FeedItem | null>(null);
  const [postToManage, setPostToManage] = useState<FeedItem | null>(null);
  const [postOptions, setPostOptions] = useState<{ postId: string; authorId: string; anchor: PostOptionsAnchor } | null>(null);
  const reactionRequests = useRef(new Map<string, Promise<void>>());
  const reactionSyncFailures = useRef(new Set<string>());
  const saveRequests = useRef(new Map<string, Promise<void>>());
  const saveSyncFailures = useRef(new Set<string>());
  const viewedPosts = useRef(new Set<string>());
  const postViewTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const currentUserIdRef = useRef('');
  const isFocusedRef = useRef(isFocused);
  const isAppActiveRef = useRef(isAppActive);
  const postsRef = useRef<FeedItem[]>([]);
  const postListRef = useRef<FlatList<FeedItem>>(null);
  const initialScrollDoneRef = useRef(false);
  const scrollRetryRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const userScrolledRef = useRef(false);
  const loadGenerationRef = useRef(0);
  const pageLoadInFlightRef = useRef(false);
  const activeLoadKeyRef = useRef(`${authorId || ''}:${initialPostId || ''}:${section || ''}:${focusedOnly}:${isSavedFeed}`);
  activeLoadKeyRef.current = `${authorId || ''}:${initialPostId || ''}:${section || ''}:${focusedOnly}:${isSavedFeed}`;
  postsRef.current = posts;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 70 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item?: FeedItem; isViewable?: boolean; index?: number | null }> }) => {
    const visibleEntries = viewableItems
      .filter(entry => entry.isViewable && entry.item?.id)
      .sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
    const visibleIds = new Set(visibleEntries.map(entry => entry.item!.id));
    setVisiblePostIds(current => current.size === visibleIds.size && [...visibleIds].every(id => current.has(id)) ? current : visibleIds);
    // Only one inline decoder may play, even when two profile cards fit in
    // the viewport. The view set remains separate for impression tracking.
    setActiveVideoPostId(visibleEntries.find(({ item }) =>
      item?.mediaType?.includes('video') || item?.mediaTypes?.some(type => type.includes('video')),
    )?.item?.id);
    postViewTimers.current.forEach((timer, postId) => {
      if (!visibleIds.has(postId)) {
        clearTimeout(timer);
        postViewTimers.current.delete(postId);
      }
    });
    viewableItems.forEach(({ item }) => {
      if (
        !item?.id ||
        !isFocusedRef.current ||
        !isAppActiveRef.current ||
        !currentUserIdRef.current ||
        item.authorId === currentUserIdRef.current ||
        viewedPosts.current.has(item.id) ||
        postViewTimers.current.has(item.id)
      ) return;
      const postId = item.id;
      const timer = setTimeout(() => {
        postViewTimers.current.delete(postId);
        viewedPosts.current.add(postId);
        recordPostView(postId)
          .then(created => {
            if (!created) return;
            const expectedViews = Number(item.views) + 1;
            setPosts(current => current.map(post => post.id === postId
              ? { ...post, views: String(Math.max(Number(post.views), expectedViews)) }
              : post));
          })
          .catch(() => viewedPosts.current.delete(postId));
      }, 750);
      postViewTimers.current.set(postId, timer);
    });
  }).current;

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
    viewedPosts.current.clear();
    postViewTimers.current.forEach(timer => clearTimeout(timer));
    postViewTimers.current.clear();
  }, [currentUserId]);

  useEffect(() => {
    isFocusedRef.current = isFocused;
    if (isFocused) return;
    postViewTimers.current.forEach(clearTimeout);
    postViewTimers.current.clear();
  }, [isFocused]);

  useEffect(() => {
    isAppActiveRef.current = isAppActive;
    if (isAppActive) return;
    postViewTimers.current.forEach(clearTimeout);
    postViewTimers.current.clear();
  }, [isAppActive]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => () => {
    postViewTimers.current.forEach(timer => clearTimeout(timer));
    postViewTimers.current.clear();
  }, []);

  useEffect(() => {
    if (!feedNotice) return;
    const timer = setTimeout(() => setFeedNotice(''), 3200);
    return () => clearTimeout(timer);
  }, [feedNotice]);

  const mapRows = useCallback(async (rows: PostRow[]) => {
    const renderableRows = rows.filter(row => isRenderablePost(row) && (section === 'text'
      ? getPostMediaUrls(row).length === 0
      : getPostMediaUrls(row).length > 0 && (!section || isStandaloneVideoPost(row) === (section === 'vids'))));
    const [tagRows, social, engagement, savedPostIds] = await Promise.all([
      listPostTags(renderableRows.map(row => row.$id)).catch(() => []),
      loadProfileIdentitiesForUsers(renderableRows.map(row => row.authorId)),
      getPostEngagement(renderableRows.map(row => row.$id)),
      getSavedPostIdsForPosts(renderableRows.map(row => row.$id)).catch(() => []),
    ]);
    const profilesById = new Map(social.profiles.map(profile => [profile.$id, profile]));
    const missingTaggedUserIds = [...new Set(tagRows.map(tag => tag.userId))]
      .filter(userId => !profilesById.has(userId));
    if (missingTaggedUserIds.length) {
      const taggedProfiles = await loadProfileIdentitiesForUsers(missingTaggedUserIds).catch(() => undefined);
      taggedProfiles?.profiles.forEach(profile => profilesById.set(profile.$id, profile));
    }
    const currentReactions = new Map<string, 'like' | 'dislike'>();
    const savedPostIdSet = new Set(savedPostIds);
    engagement.reactions.forEach(reaction => {
      if (reaction.userId === engagement.userId) currentReactions.set(reaction.postId, reaction.reaction);
    });

    return renderableRows.map(row => {
      const author = profilesById.get(row.authorId);
      const postText = splitPostCaption(row.caption || '');
      return {
        authorId: row.authorId,
        avatarUrl: author?.avatarUrl || '',
        caption: postText.body,
        comments: row.commentCount ?? 0,
        disliked: currentReactions.get(row.$id) === 'dislike',
        dislikes: row.dislikeCount ?? 0,
        id: row.$id,
        images: getPostMediaUrls(row),
        mediaThumbnails: getPostMediaThumbnailUrls(row),
        liked: currentReactions.get(row.$id) === 'like',
        likes: row.likeCount ?? 0,
        mediaFit: getPostMediaFit(row),
        mediaType: row.mediaType,
        mediaTypes: row.mediaTypes,
        videoOverlayText: row.videoOverlayText,
        saved: savedPostIdSet.has(row.$id),
        saves: row.saveCount ?? 0,
        interactionSettings: getPostInteractionSettings(row),
        locationName: row.locationName || '',
        taggedPeople: tagRows
          .filter(tag => tag.postId === row.$id)
          .flatMap(tag => {
            const profile = profilesById.get(tag.userId);
            return profile ? [{
              id: profile.$id,
              name: profile.name || profile.username || 'Roundup member',
              username: profile.username || profile.name || 'user',
              avatarUrl: profile.avatarUrl || '',
            }] : [];
          }),
        shares: row.shareCount ?? 0,
        time: formatPostTime(row.$createdAt),
        title: postText.title,
        username: author?.username || author?.name || 'Roundup member',
        views: String(row.viewCount ?? 0),
      };
    });
  }, [section]);

  const mapRowsImmediate = useCallback((rows: PostRow[]): FeedItem[] => rows
    .filter(row => isRenderablePost(row) && (section === 'text'
      ? getPostMediaUrls(row).length === 0
      : getPostMediaUrls(row).length > 0 && (!section || isStandaloneVideoPost(row) === (section === 'vids'))))
    .map(row => {
      const author = getCachedProfile(row.authorId);
      const postText = splitPostCaption(row.caption || '');
      return {
        authorId: row.authorId,
        avatarUrl: author?.avatarUrl || '',
        caption: postText.body,
        comments: row.commentCount ?? 0,
        disliked: false,
        dislikes: row.dislikeCount ?? 0,
        id: row.$id,
        images: getPostMediaUrls(row),
        mediaThumbnails: getPostMediaThumbnailUrls(row),
        liked: false,
        likes: row.likeCount ?? 0,
        mediaFit: getPostMediaFit(row),
        mediaType: row.mediaType,
        mediaTypes: row.mediaTypes,
        videoOverlayText: row.videoOverlayText,
        saved: false,
        saves: row.saveCount ?? 0,
        interactionSettings: getPostInteractionSettings(row),
        locationName: row.locationName || '',
        taggedPeople: [],
        shares: row.shareCount ?? 0,
        time: formatPostTime(row.$createdAt),
        title: postText.title,
        username: author?.username || author?.name || 'Roundup member',
        views: String(row.viewCount ?? 0),
      };
    }), [section]);

  const loadPosts = useCallback(async (append = false) => {
    if (!authorId || (append && (focusedOnly || !nextCursor || pageLoadInFlightRef.current))) return;
    const loadKey = `${authorId}:${initialPostId || ''}:${section || ''}:${focusedOnly}:${isSavedFeed}`;
    const requestGeneration = append ? loadGenerationRef.current : ++loadGenerationRef.current;
    pageLoadInFlightRef.current = true;
    let cursor = append ? nextCursor : undefined;
    let mapped: FeedItem[] = [];
    let followingCursor: string | undefined;
    const visitedCursors = new Set<string>();
    const pagesToHydrate: PostRow[][] = [];

    // Text-only rows belong to the profile's text tab. Keep advancing until
    // this media feed has something useful to render or reaches the end.
    try {
    if (isSharedPost && initialPostId) {
      if (!append) {
        const selected = await getPostById(initialPostId);
        if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
        if (!selected || selected.authorId !== authorId || !isRenderablePost(selected)) {
          setPosts([]);
          setNextCursor(undefined);
          setLoadFailed(true);
          return;
        }
        mapped = mapRowsImmediate([selected]);
        pagesToHydrate.push([selected]);
        setPosts(mapped);
      }
      const [page, blockedUserIds] = await Promise.all([
        listFeedPosts(cursor),
        listBlockedUserIds(),
      ]);
      if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
      const suggestions = page.rows.filter(row =>
        row.$id !== initialPostId &&
        row.visibility === 'public' &&
        !blockedUserIds.has(row.authorId) &&
        isRenderablePost(row),
      );
      mapped.push(...mapRowsImmediate(suggestions));
      pagesToHydrate.push(suggestions);
      followingCursor = page.nextCursor;
    } else if (focusedOnly && initialPostId) {
      const row = await getPostById(initialPostId);
      if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
      const rows = row && row.authorId === authorId ? [row] : [];
      mapped = mapRowsImmediate(rows);
      pagesToHydrate.push(rows);
    } else {
    do {
      const page = isSavedFeed ? await listSavedPostsPage(cursor) : await listPostsByAuthorPage(authorId, cursor);
      if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
      const rows = page.rows;
      const pageItems = mapRowsImmediate(rows);
      mapped.push(...pageItems);
      pagesToHydrate.push(rows);
      followingCursor = page.nextCursor;
      const foundSelected = !initialPostId || mapped.some(post => post.id === initialPostId);
      if ((append && pageItems.length) || (!append && foundSelected && mapped.length) ||
        !followingCursor || visitedCursors.has(followingCursor)) break;
      visitedCursors.add(followingCursor);
      cursor = followingCursor;
    } while (true);
    }

    if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
    setPosts(current => append
      ? [...current, ...mapped.filter(post => !current.some(existing => existing.id === post.id))]
      : mapped,
    );
    setNextCursor(focusedOnly ? undefined : followingCursor);
    setLoadFailed(false);

    pagesToHydrate.forEach(rows => {
      mapRows(rows).then(enriched => {
        if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
        const enrichedById = new Map(enriched.map(post => [post.id, post]));
        setPosts(current => current.map(post => {
          const next = enrichedById.get(post.id);
          if (!next) return post;
          return {
            ...next,
            images: post.images,
            mediaThumbnails: post.mediaThumbnails,
            ...(reactionRequests.current.has(post.id)
              ? { disliked: post.disliked, liked: post.liked, dislikes: post.dislikes, likes: post.likes }
              : {}),
            ...(saveRequests.current.has(post.id)
              ? { saved: post.saved, saves: post.saves }
              : {}),
          };
        }));
      }).catch(() => undefined);
      // The profile grid opens immediately from raw post rows. Authorize Mux
      // streams in parallel and replace only media URLs when ready, keeping
      // the scrollable feed and its interaction state mounted.
      hydratePostPlayback(rows).then(authorizedRows => {
        if (requestGeneration !== loadGenerationRef.current || loadKey !== activeLoadKeyRef.current) return;
        const authorizedById = new Map(authorizedRows.map(row => [row.$id, row]));
        setPosts(current => current.map(post => {
          const authorized = authorizedById.get(post.id);
          return authorized ? {
            ...post,
            images: getPostMediaUrls(authorized),
            mediaThumbnails: getPostMediaThumbnailUrls(authorized),
          } : post;
        }));
      }).catch(() => undefined);
    });
    } finally {
      if (requestGeneration === loadGenerationRef.current && loadKey === activeLoadKeyRef.current) {
        pageLoadInFlightRef.current = false;
      }
    }
  }, [authorId, focusedOnly, initialPostId, isSavedFeed, isSharedPost, mapRows, mapRowsImmediate, nextCursor, section]);

  useEffect(() => {
    let active = true;
    initialScrollDoneRef.current = false;
    userScrolledRef.current = false;
    if (scrollRetryRef.current) clearTimeout(scrollRetryRef.current);
    loadGenerationRef.current += 1;
    pageLoadInFlightRef.current = false;
    setPosts([]);
    setNextCursor(undefined);
    setLoadFailed(false);
    setLoading(true);
    loadProfileIdentitiesForUsers(authorId ? [authorId] : [])
      .then(social => {
        if (!active) return;
        setCurrentUserId(social.currentUser.$id);
        const profile = social.profiles.find(item => item.$id === authorId);
        setProfileTitle(isSavedFeed ? 'Saved posts' : focusedOnly || isSharedPost ? 'Post' : profile?.username
          ? `@${profile.username.replace(/^@/, '')}`
          : profile?.name || 'Posts');
      })
      .catch(() => { if (active) setProfileTitle('Posts'); });
    loadPosts()
      .catch(() => { if (active) setLoadFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      loadGenerationRef.current += 1;
      pageLoadInFlightRef.current = false;
    };
  // Loading is intentionally reset only when the opened profile/post changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authorId, focusedOnly, initialPostId, isSavedFeed, isSharedPost, section]);

  useEffect(() => {
    if (!initialPostId || !listViewportHeight || initialScrollDoneRef.current || userScrolledRef.current) return;
    const index = posts.findIndex(post => post.id === initialPostId);
    if (index < 0) return;
    const frame = requestAnimationFrame(() => {
      if (initialScrollDoneRef.current || userScrolledRef.current) return;
      postListRef.current?.scrollToIndex({
        index,
        animated: false,
        viewPosition: 0.5,
        viewOffset: index === 0 ? 0 : -OPENED_POST_UPWARD_OFFSET,
      });
      initialScrollDoneRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [initialPostId, listViewportHeight, posts]);

  useEffect(() => () => {
    if (scrollRetryRef.current) clearTimeout(scrollRetryRef.current);
  }, []);

  const subscribedPostIds = posts.map(post => post.id).join('|');

  useEffect(() => {
    if (!authorId) return;
    return subscribeToProfileRows([authorId], profile => {
      const displayName = profile.username || profile.name || 'Roundup member';
      if (!focusedOnly && !isSharedPost && !isSavedFeed) setProfileTitle(profile.username
        ? `@${profile.username.replace(/^@/, '')}`
        : profile.name || 'Posts');
      setPosts(current => current.map(post => post.authorId === profile.$id ? {
        ...post,
        avatarUrl: profile.avatarUrl ?? post.avatarUrl,
        username: displayName,
      } : post));
    });
  }, [authorId, focusedOnly, isSavedFeed, isSharedPost]);

  useEffect(() => {
    if (!authorId) return;
    const postsSubscription = subscribeToTableRowIds<PostRow>(
      'posts',
      subscribedPostIds ? subscribedPostIds.split('|') : [],
      (row, events) => {
      if (events?.some(event => event.endsWith('.delete'))) {
        setPosts(current => current.filter(post => post.id !== row.$id));
        return;
      }
      const postText = splitPostCaption(row.caption || '');
      setPosts(current => current.map(post => post.id === row.$id ? {
        ...post,
        caption: postText.body,
        comments: row.commentCount ?? post.comments,
        dislikes: row.dislikeCount ?? post.dislikes,
        likes: row.likeCount ?? post.likes,
        saves: row.saveCount ?? post.saves,
        shares: row.shareCount ?? post.shares,
        title: postText.title,
        views: String(row.viewCount ?? Number(post.views)),
      } : post));
      },
    );
    return () => {
      postsSubscription();
    };
  }, [authorId, subscribedPostIds]);

  useEffect(() => {
    if (!currentUserId) return;
    return subscribeToTableRowsMatching<SavedPostRow>(
      'saved_posts',
      [realtimeEqual('userId', [currentUserId])],
      (row, events) => {
        if (!row.postId) return;
        if (saveRequests.current.has(row.postId)) return;
        const saved = !events?.some(event => event.endsWith('.delete'));
        setPosts(current => current.map(post => post.id === row.postId ? {
          ...post,
          saved,
          saves: Math.max(0, post.saves + (saved === post.saved ? 0 : saved ? 1 : -1)),
        } : post));
      },
    );
  }, [currentUserId]);

  const reconcilePostReaction = useCallback(async (postId: string) => {
    const [postRow, engagement] = await Promise.all([
      getPostById(postId),
      getPostEngagement([postId]),
    ]);
    if (!postRow) return;
    const currentReaction = engagement.reactions.find(row =>
      row.postId === postId && row.userId === engagement.userId,
    )?.reaction;
    setPosts(current => current.map(post => post.id === postId ? {
      ...post,
      liked: currentReaction === 'like',
      disliked: currentReaction === 'dislike',
      likes: postRow.likeCount ?? 0,
      dislikes: postRow.dislikeCount ?? 0,
    } : post));
  }, []);

  const queueReactionRequest = useCallback((id: string, reaction: 'like' | 'dislike') => {
    const previousRequest = reactionRequests.current.get(id) ?? Promise.resolve();
    const request = previousRequest.catch(() => undefined).then(() => togglePostReaction(id, reaction));
    reactionRequests.current.set(id, request);
    request.catch(error => {
      reactionSyncFailures.current.add(id);
      const message = error instanceof Error ? error.message : 'Could not update reaction.';
      setFeedNotice(message);
    }).finally(() => {
      if (reactionRequests.current.get(id) !== request) return;
      reactionRequests.current.delete(id);
      if (reactionSyncFailures.current.delete(id)) reconcilePostReaction(id).catch(() => undefined);
    });
  }, [reconcilePostReaction]);

  const updateReaction = useCallback((id: string, reaction: 'like' | 'dislike') => {
    setPosts(current => current.map(post => {
      if (post.id !== id) return post;
      const removing = reaction === 'like' ? post.liked : post.disliked;
      return {
        ...post,
        liked: reaction === 'like' ? !removing : false,
        disliked: reaction === 'dislike' ? !removing : false,
        likes: Math.max(0, post.likes + (reaction === 'like' ? (removing ? -1 : 1) : post.liked ? -1 : 0)),
        dislikes: Math.max(0, post.dislikes + (reaction === 'dislike' ? (removing ? -1 : 1) : post.disliked ? -1 : 0)),
      };
    }));
    queueReactionRequest(id, reaction);
  }, [queueReactionRequest]);

  const openPostOptions = useCallback((postId: string, postAuthorId: string, anchor: PostOptionsAnchor) => {
    setPostOptions({ postId, authorId: postAuthorId, anchor });
  }, []);

  const onMediaUnavailable = useCallback((postId: string, mediaUrl: string) => {
    setPosts(current => current.flatMap(post => {
      if (post.id !== postId) return [post];
      const mediaIndex = Math.max(
        post.images.indexOf(mediaUrl),
        post.mediaThumbnails.indexOf(mediaUrl),
      );
      if (mediaIndex < 0) return [post];
      const images = post.images.filter((_, index) => index !== mediaIndex);
      if (!images.length) return [];
      return [{
        ...post,
        images,
        mediaThumbnails: post.mediaThumbnails.filter((_, index) => index !== mediaIndex),
        mediaTypes: post.mediaTypes?.filter((_, index) => index !== mediaIndex),
      }];
    }));
  }, []);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    if (!postOptions) return;
    const { postId, authorId: postAuthorId } = postOptions;
    if (action === 'manage') {
      if (postAuthorId !== currentUserId) return;
      const ownedPost = posts.find(post => post.id === postId);
      if (ownedPost) setPostToManage(ownedPost);
      return;
    }
    if (action === 'edit') {
      const ownedPost = posts.find(post => post.id === postId);
      if (ownedPost) setPostToEdit(ownedPost);
      return;
    }
    if (action === 'delete') {
      const deletedPost = posts.find(post => post.id === postId);
      const deletedIndex = posts.findIndex(post => post.id === postId);
      Alert.alert('Delete post?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => {
          const pendingView = postViewTimers.current.get(postId);
          if (pendingView) clearTimeout(pendingView);
          postViewTimers.current.delete(postId);
          setPosts(current => current.filter(post => post.id !== postId));
          deletePost(postId).then(() => {
            if (initialPostId === postId) navigation.setParams({ postId: undefined });
          }).catch(() => {
            if (deletedPost) setPosts(current => {
              if (current.some(post => post.id === postId)) return current;
              const restored = [...current];
              restored.splice(Math.max(0, Math.min(deletedIndex, restored.length)), 0, deletedPost);
              return restored;
            });
            Alert.alert('Could not delete post', 'Please try again.');
          });
        } },
      ]);
      return;
    }
    if (action === 'report') {
      setPostToReport({ postId, authorId: postAuthorId });
      return;
    }
    if (action !== 'block') return;
    Alert.alert('Block user?', 'Their posts and chats will be hidden from you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => blockUser(postAuthorId)
        .then(() => setPosts(current => current.filter(post => post.authorId !== postAuthorId)))
        .catch(() => Alert.alert('Could not block user', 'Please try again.')) },
    ]);
  }, [currentUserId, initialPostId, navigation, postOptions, posts]);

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

  const savePost = useCallback((id: string) => {
    setPosts(current => current.map(post => post.id === id ? {
      ...post,
      saved: !post.saved,
      saves: Math.max(0, post.saves + (post.saved ? -1 : 1)),
    } : post));
    queueSaveRequest(id);
  }, [queueSaveRequest]);

  const likePost = useCallback((id: string) => updateReaction(id, 'like'), [updateReaction]);
  const dislikePost = useCallback((id: string) => updateReaction(id, 'dislike'), [updateReaction]);
  const openComments = useCallback((postId: string) => {
    navigation.navigate('CommentScreen', { postId });
  }, [navigation]);
  const openShare = useCallback((postId: string, caption: string, mediaUrl: string, isVideo: boolean) => {
    const shareBaseline = postsRef.current.find(post => post.id === postId)?.shares ?? 0;
    setPostToShare({ postId, caption, mediaUrl, isVideo, shareBaseline });
  }, []);

  const onPostShared = useCallback((postId: string, increment: number) => {
    const expectedShares = (postToShare?.postId === postId ? postToShare.shareBaseline : 0) + increment;
    setPosts(current => current.map(post => post.id === postId
      ? { ...post, shares: Math.max(post.shares, expectedShares) }
      : post));
  }, [postToShare]);

  const savePostEdit = useCallback(async (caption: string, title: string, details: { locationName?: string; taggedUserIds?: string[] }) => {
    if (!postToEdit) return;
    await updatePostCaption(postToEdit.id, formatPostCaption(title, caption), details);
    setPosts(current => current.map(post => post.id === postToEdit.id
      ? { ...post, caption, title, locationName: details.locationName ?? post.locationName }
      : post));
  }, [postToEdit]);

  const submitPostReport = useCallback((reason: string) => {
    if (!postToReport) return;
    const request = reason === 'Block User'
      ? blockUser(postToReport.authorId).then(() => setPosts(current => current.filter(post => post.authorId !== postToReport.authorId)))
      : submitReport({ targetId: postToReport.postId, targetType: 'post', reason });
    request
      .then(() => reason !== 'Block User' && Alert.alert('Report submitted', 'Thank you. We will review it.'))
      .catch(() => Alert.alert('Could not complete this action', 'Please try again.'));
  }, [postToReport]);

  const renderFeedItem = useCallback(({ item }: { item: FeedItem }) => (
    <FeedCard
      {...item}
      compactProfileCard={!isSharedPost}
      // Profile posts remain in the profile stack, including standalone vids.
      // Switching to the Vids tab here loses the profile back destination.
      openStandaloneVideoInVids={false}
      onStandaloneVideoPress={(postId, startAtSeconds) => navigation.navigate('HomeVideoViewer', {
        focusPostId: postId,
        ...(isSharedPost ? {} : { profileAuthorId: item.authorId }),
        startAtSeconds,
      })}
      currentUserId={currentUserId}
      navigation={navigation}
      onLike={likePost}
      onDislike={dislikePost}
      onComment={openComments}
      onShare={openShare}
      onSave={savePost}
      onMore={openPostOptions}
      onMediaUnavailable={onMediaUnavailable}
      reduceMotion={reduceMotion}
      isVisible={isFocused && isAppActive && activeVideoPostId === item.id}
      mediaVisible={isFocused && isAppActive && visiblePostIds.has(item.id)}
    />
  ), [activeVideoPostId, currentUserId, dislikePost, isAppActive, isFocused, isSharedPost, likePost, navigation, onMediaUnavailable, openComments, openPostOptions, openShare, reduceMotion, savePost, visiblePostIds]);
  const renderListItem = useCallback(({ item, index }: { item: FeedItem; index: number }) => <>
    {isSharedPost && index === 1 ? <Text style={styles.suggestedHeading}>Suggested posts</Text> : null}
    {renderFeedItem({ item })}
  </>, [isSharedPost, renderFeedItem, styles.suggestedHeading]);

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity accessibilityLabel="Go back" hitSlop={10} onPress={() => navigation.goBack()} style={styles.headerButton}>
          <ArrowLeft color={palette.onSurface} size={23} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text numberOfLines={1} style={styles.headerTitle}>{profileTitle}</Text>
        </View>
        <View style={styles.headerButton} />
      </View>

      <FlatList
        key={posts.length ? `opened:${initialPostId || 'feed'}` : 'loading'}
        ref={postListRef}
        onScrollBeginDrag={() => {
          userScrolledRef.current = true;
        }}
        onLayout={event => {
          const height = Math.round(event.nativeEvent.layout.height);
          if (height > 0) setListViewportHeight(current => current === height ? current : height);
        }}
        data={posts}
        keyExtractor={item => item.id}
        showsVerticalScrollIndicator={false}
        initialNumToRender={6}
        initialScrollIndex={Math.max(0, posts.findIndex(post => post.id === initialPostId))}
        maxToRenderPerBatch={6}
        windowSize={7}
        onScrollToIndexFailed={({ index, highestMeasuredFrameIndex, averageItemLength }) => {
          if (userScrolledRef.current) return;
          initialScrollDoneRef.current = false;
          postListRef.current?.scrollToOffset({
            animated: false,
            offset: Math.max(0, Math.min(index, highestMeasuredFrameIndex + 1) * averageItemLength),
          });
          if (scrollRetryRef.current) clearTimeout(scrollRetryRef.current);
          scrollRetryRef.current = setTimeout(() => {
            if (userScrolledRef.current) return;
            postListRef.current?.scrollToIndex({
              index,
              animated: false,
              viewPosition: 0.5,
              viewOffset: index === 0 ? 0 : -OPENED_POST_UPWARD_OFFSET,
            });
            initialScrollDoneRef.current = true;
          }, 120);
        }}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (focusedOnly || loadingMore || !nextCursor) return;
          setLoadingMore(true);
          loadPosts(true)
            .catch(() => setFeedNotice('Could not load more posts. Pull down to try again.'))
            .finally(() => setLoadingMore(false));
        }}
        refreshControl={<MaterialRefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          loadPosts()
            .catch(() => {
              setLoadFailed(true);
              setFeedNotice('Could not refresh posts. Please try again.');
            })
            .finally(() => setRefreshing(false));
        }} />}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        renderItem={renderListItem}
        ListEmptyComponent={loading ? (
          <RoundupLoader size="large" style={styles.loader} />
        ) : (
          <View style={styles.emptyState}>
            {!loadFailed && <NearbyEmptyCat activity="camera" compact />}
            <Text style={styles.emptyTitle}>{loadFailed ? 'Could not load post' : focusedOnly ? 'Post unavailable' : 'No posts yet'}</Text>
            {loadFailed && <TouchableOpacity onPress={() => {
              setLoading(true);
              loadPosts()
                .catch(() => setFeedNotice('Could not load posts. Please try again.'))
                .finally(() => setLoading(false));
            }} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></TouchableOpacity>}
          </View>
        )}
        ListFooterComponent={loadingMore ? <RoundupLoader size="small" style={styles.footerLoader} /> : null}
        contentContainerStyle={posts.length ? focusedOnly || isSharedPost ? styles.focusedListContent : styles.listContent : styles.emptyContent}
      />

      {feedNotice ? (
        <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.feedNotice}>
          <Text style={styles.feedNoticeText}>{feedNotice}</Text>
        </View>
      ) : null}

      <ShareBottomSheet
        visible={Boolean(postToShare)}
        postId={postToShare?.postId}
        caption={postToShare?.caption || ''}
        mediaUrl={postToShare?.mediaUrl || ''}
        isVideo={postToShare?.isVideo}
        onClose={() => setPostToShare(null)}
        onShared={onPostShared}
      />
      <PostOptionsPopover
        anchor={postOptions?.anchor ?? null}
        isOwner={postOptions?.authorId === currentUserId}
        onAction={handlePostOption}
        onClose={() => setPostOptions(null)}
      />
      <ReportBottomSheet
        visible={Boolean(postToReport)}
        title="Report post"
        subtitle="Why are you reporting this post?"
        targetType="post"
        onClose={() => setPostToReport(null)}
        onSubmit={submitPostReport}
      />
      <EditPostSheet
        caption={postToEdit?.caption || ''}
        postId={postToEdit?.id}
        locationName={postToEdit?.locationName}
        title={postToEdit?.title}
        visible={Boolean(postToEdit)}
        onClose={() => setPostToEdit(null)}
        onSave={savePostEdit}
      />
      <ManagePostSheet
        visible={Boolean(postToManage)}
        settings={postToManage?.interactionSettings}
        onClose={() => setPostToManage(null)}
        onSave={async settings => {
          if (!postToManage) return;
          const saved = await updatePostInteractionSettings(postToManage.id, settings);
          setPosts(current => current.map(post => post.id === postToManage.id ? { ...post, interactionSettings: saved } : post));
        }}
      />
    </SafeAreaView>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1 },
  emptyContent: { flexGrow: 1 },
  emptyState: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 32 },
  emptyTitle: { color: palette.onSurface, fontSize: 16, fontWeight: '700' },
  feedNotice: { alignSelf: 'center', backgroundColor: palette.inverseSurface, borderRadius: 18, bottom: 104, maxWidth: '90%', paddingHorizontal: 14, paddingVertical: 9, position: 'absolute', zIndex: 30 },
  feedNoticeText: { color: palette.inverseOnSurface, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  footerLoader: { marginVertical: 20 },
  header: { alignItems: 'center', flexDirection: 'row', height: 44, paddingHorizontal: 12 },
  headerButton: { alignItems: 'center', height: 40, justifyContent: 'center', width: 40 },
  headerCopy: { alignItems: 'center', flex: 1 },
  headerTitle: { color: palette.onSurface, fontSize: 15, fontWeight: '800' },
  listContent: { paddingBottom: Layout.bottomNavigationHeight + 24, paddingTop: 12 },
  focusedListContent: { paddingBottom: 24, paddingTop: 12 },
  suggestedHeading: { color: palette.onSurface, fontSize: 15, fontWeight: '800', paddingHorizontal: 16, paddingVertical: 16 },
  loader: { marginTop: 48 },
  retryButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 14, paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { color: palette.onPrimary, fontSize: 13, fontWeight: '700' },
});
