import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, FlatList, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { useIsFocused } from '@react-navigation/native';

import FeedCard from './FeedCard';
import ContentSkeleton from './ContentSkeleton';
import MaterialRefreshControl from './MaterialRefreshControl';
import ShareBottomSheet from './ShareBottomSheet';
import PostOptionsPopover, { type PostOptionAction, type PostOptionsAnchor } from './PostOptionsPopover';
import ReportBottomSheet from './ReportBottomSheet';
import EditPostSheet from './EditPostSheet';
import ManagePostSheet from './ManagePostSheet';
import { getAppwriteNearbyPosts } from '../services/appwriteNearby';
import { LocationAccuracyError, LocationPermissionDeniedError } from '../services/nearby';
import {
  getPostEngagement,
  getPostInteractionSettings,
  getPostMediaFit,
  getPostMediaThumbnailUrls,
  getPostMediaUrls,
  getSavedPostIdsForPosts,
  hydratePostPlayback,
  deletePost,
  togglePostReaction,
  toggleSavedPost,
  updatePostCaption,
  updatePostInteractionSettings,
} from '../services/appwriteContent';
import { blockUser } from '../services/appwriteSafety';
import { submitReport } from '../services/appwriteModeration';
import { loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import { formatPostCaption, splitPostCaption } from '../utils/postText';
import { formatPostTime } from '../utils/postTime';
import { formatPostDistance } from '../utils/postDistance';
import { feedRetryWindowIds } from '../utils/feedPlaybackStore';
import useReducedMotion from '../hooks/useReducedMotion';
import NearbyEmptyCat from './NearbyEmptyCat';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type NearbyFeedPost = {
  id: string;
  authorId: string;
  username: string;
  avatarUrl: string;
  time: string;
  locationName: string;
  distanceMeters: number;
  images: string[];
  mediaThumbnails: string[];
  mediaFit: 'contain' | 'cover';
  mediaType: string;
  mediaTypes?: string[];
  videoOverlayText?: string;
  caption: string;
  title?: string;
  likes: number;
  dislikes: number;
  comments: number;
  shares: number;
  saves: number;
  views: string;
  liked: boolean;
  disliked: boolean;
  saved: boolean;
  interactionSettings: ReturnType<typeof getPostInteractionSettings>;
};

function containsVideo(post: NearbyFeedPost) {
  return post.mediaType?.includes('video') || post.mediaTypes?.some(type => type.includes('video'));
}

export default function NearbyNowFeed({
  navigation,
  listRef,
  refreshKey,
  refreshNearby,
  bottomContentInset,
  onScrollY,
}: {
  navigation: any;
  listRef?: React.RefObject<FlatList<NearbyFeedPost> | null>;
  refreshKey: number;
  refreshNearby: () => Promise<void>;
  bottomContentInset: number;
  onScrollY?: (y: number) => void;
}) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [posts, setPosts] = useState<NearbyFeedPost[]>([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [activeVideoId, setActiveVideoId] = useState<string>();
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [firstVisibleIndex, setFirstVisibleIndex] = useState(-1);
  const [visiblePostIds, setVisiblePostIds] = useState<ReadonlySet<string>>(new Set());
  const [postToShare, setPostToShare] = useState<{ postId: string; caption: string; mediaUrl: string; isVideo: boolean; shareBaseline: number } | null>(null);
  const [postOptions, setPostOptions] = useState<{ postId: string; authorId: string; anchor: PostOptionsAnchor } | null>(null);
  const [postToReport, setPostToReport] = useState<{ postId: string; authorId: string } | null>(null);
  const [postToEdit, setPostToEdit] = useState<{ id: string; caption: string; title: string; locationName: string } | null>(null);
  const [postToManage, setPostToManage] = useState<NearbyFeedPost | null>(null);
  const requestGeneration = useRef(0);
  const reactionVersions = useRef(new Map<string, number>());
  const saveVersions = useRef(new Map<string, number>());
  const hasLoadedOnce = useRef(false);
  const isFocused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 65 }).current;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  const load = useCallback(async (refresh = false) => {
    const generation = ++requestGeneration.current;
    if (refresh) setRefreshing(true); else setLoading(true);
    try {
      const rows = await getAppwriteNearbyPosts();
      const authorIds = [...new Set(rows.map(row => row.authorId).filter(Boolean))];
      const ids = rows.map(row => row.$id);
      const reactionVersionsAtLoad = new Map(reactionVersions.current);
      const saveVersionsAtLoad = new Map(saveVersions.current);
      const enrichment = Promise.all([
        hydratePostPlayback(rows).catch(() => rows),
        getPostEngagement(ids).catch(() => null),
        getSavedPostIdsForPosts(ids).catch(() => null),
      ]);
      const social = await loadProfileIdentitiesForUsers(authorIds);
      if (generation !== requestGeneration.current) return;
      setError('');
      setCurrentUserId(social.currentUser.$id);
      const profiles = new Map(social.profiles.map(profile => [profile.$id, profile]));
      const mapped = rows.map(row => {
        const author = profiles.get(row.authorId);
        const text = splitPostCaption(row.caption || '');
        return {
          id: row.$id,
          authorId: row.authorId,
          username: author?.username || author?.name || 'Roundup member',
          avatarUrl: author?.avatarUrl || '',
          time: formatPostTime(row.$createdAt),
          // Preserve the editable place label separately from viewer-relative distance.
          locationName: row.locationName || '',
          distanceMeters: row.distanceMeters,
          images: getPostMediaUrls(row),
          mediaThumbnails: getPostMediaThumbnailUrls(row),
          mediaFit: getPostMediaFit(row),
          mediaType: row.mediaType,
          mediaTypes: row.mediaTypes,
          videoOverlayText: row.videoOverlayText,
          caption: text.body,
          title: text.title,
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
        } satisfies NearbyFeedPost;
      });
      // A background refresh should not briefly erase local reactions/saves
      // while the engagement requests are still in flight.
      setPosts(current => {
        const previousById = new Map(current.map(post => [post.id, post]));
        return mapped.map(post => {
          const previous = previousById.get(post.id);
          return previous ? {
            ...post,
            liked: previous.liked,
            disliked: previous.disliked,
            saved: previous.saved,
          } : post;
        });
      });
      setLoading(false);

      const [playbackRows, engagement, savedIds] = await enrichment;
      if (generation !== requestGeneration.current) return;
      const playbackById = new Map(playbackRows.map(row => [row.$id, row]));
      const reactions = new Map<string, 'like' | 'dislike'>();
      engagement?.reactions.forEach(reaction => {
        if (reaction.userId === engagement.userId) reactions.set(reaction.postId, reaction.reaction);
      });
      const savedSet = savedIds ? new Set(savedIds) : null;
      setPosts(current => current.map(post => {
        const row = playbackById.get(post.id);
        return {
          ...post,
          images: row ? getPostMediaUrls(row) : post.images,
          mediaThumbnails: row ? getPostMediaThumbnailUrls(row) : post.mediaThumbnails,
          liked: engagement && reactionVersions.current.get(post.id) === reactionVersionsAtLoad.get(post.id)
            ? reactions.get(post.id) === 'like' : post.liked,
          disliked: engagement && reactionVersions.current.get(post.id) === reactionVersionsAtLoad.get(post.id)
            ? reactions.get(post.id) === 'dislike' : post.disliked,
          saved: savedSet && saveVersions.current.get(post.id) === saveVersionsAtLoad.get(post.id)
            ? savedSet.has(post.id) : post.saved,
          saves: post.saves,
        };
      }));
    } catch (cause) {
      if (generation !== requestGeneration.current) return;
      setError(cause instanceof LocationAccuracyError
        ? 'Waiting for your location. Keep device location on; we will retry automatically.'
        : cause instanceof LocationPermissionDeniedError
          ? 'Allow location access to see nearby posts.'
          : cause instanceof Error ? cause.message : 'Nearby posts could not be loaded.');
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    // The parent must first save a fresh position; firing this request on
    // mount races that write and briefly shows an avoidable stale error.
    if (refreshKey === 0) return;
    const backgroundRefresh = hasLoadedOnce.current;
    hasLoadedOnce.current = true;
    load(backgroundRefresh).catch(() => undefined);
    return () => { requestGeneration.current += 1; };
  }, [load, refreshKey]);

  useEffect(() => {
    if (!error || !isFocused || !isAppActive) return;
    let pending = false;
    const timer = setInterval(() => {
      if (pending) return;
      pending = true;
      load(true).catch(() => undefined).finally(() => { pending = false; });
    }, 15_000);
    return () => clearInterval(timer);
  }, [error, isFocused, isAppActive, load]);

  const changeReaction = useCallback((id: string, reaction: 'like' | 'dislike') => {
    reactionVersions.current.set(id, (reactionVersions.current.get(id) ?? 0) + 1);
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
    togglePostReaction(id, reaction).catch(() => load(true));
  }, [load]);

  const save = useCallback((id: string) => {
    saveVersions.current.set(id, (saveVersions.current.get(id) ?? 0) + 1);
    setPosts(current => current.map(post => post.id === id ? {
      ...post,
      saved: !post.saved,
      saves: Math.max(0, post.saves + (post.saved ? -1 : 1)),
    } : post));
    toggleSavedPost(id).catch(() => load(true));
  }, [load]);

  const openPostOptions = useCallback((postId: string, authorId: string, anchor: PostOptionsAnchor) => {
    setPostOptions({ postId, authorId, anchor });
  }, []);

  const handlePostOption = useCallback((action: PostOptionAction) => {
    if (!postOptions) return;
    const { postId, authorId } = postOptions;
    if (action === 'manage') {
      if (authorId !== currentUserId) return;
      const ownedPost = posts.find(post => post.id === postId);
      if (ownedPost) setPostToManage(ownedPost);
      return;
    }
    if (action === 'edit') {
      const post = posts.find(item => item.id === postId);
      if (post) setPostToEdit({ id: postId, caption: post.caption, title: post.title || '', locationName: post.locationName || '' });
      return;
    }
    if (action === 'delete') {
      Alert.alert('Delete post?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => {
          const deletedPost = posts.find(item => item.id === postId);
          const deletedIndex = posts.findIndex(item => item.id === postId);
          setPosts(current => current.filter(item => item.id !== postId));
          deletePost(postId).catch(() => {
            if (deletedPost) setPosts(current => {
              if (current.some(item => item.id === postId)) return current;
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
      setPostToReport({ postId, authorId });
      return;
    }
    if (action !== 'block') return;
    Alert.alert('Block user?', 'Their posts and chats will be hidden from you.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => {
        blockUser(authorId)
          .then(() => setPosts(current => current.filter(item => item.authorId !== authorId)))
          .catch(cause => Alert.alert('Could not block user', cause instanceof Error ? cause.message : 'Check your connection and try again.'));
      } },
    ]);
  }, [currentUserId, postOptions, posts]);

  const savePostEdit = useCallback(async (caption: string, title: string, details: { locationName?: string; taggedUserIds?: string[] }) => {
    if (!postToEdit) return;
    await updatePostCaption(postToEdit.id, formatPostCaption(title, caption), details);
    setPosts(current => current.map(post => post.id === postToEdit.id ? { ...post, caption, title, locationName: details.locationName ?? post.locationName } : post));
  }, [postToEdit]);

  const submitPostReport = useCallback((reason: string) => {
    if (!postToReport) return;
    if (reason === 'Block User') {
      blockUser(postToReport.authorId)
        .then(() => setPosts(current => current.filter(post => post.authorId !== postToReport.authorId)))
        .catch(cause => Alert.alert('Could not block user', cause instanceof Error ? cause.message : 'Check your connection and try again.'));
      return;
    }
    submitReport({ targetId: postToReport.postId, targetType: 'post', reason })
      .then(() => Alert.alert('Report submitted', 'Thank you. Our moderation team will review it.'))
      .catch(cause => Alert.alert('Could not submit report', cause instanceof Error ? cause.message : 'Check your connection and try again.'));
  }, [postToReport]);

  const upcomingVideoId = firstVisibleIndex < 0 ? undefined :
    posts.slice(firstVisibleIndex + 1, firstVisibleIndex + 3).find(containsVideo)?.id;
  const warmVideoIds = useMemo(
    () => new Set([activeVideoId, upcomingVideoId].filter((id): id is string => Boolean(id))),
    [activeVideoId, upcomingVideoId],
  );

  const postsRef = useRef(posts);
  postsRef.current = posts;
  const onLike = useCallback((id: string) => changeReaction(id, 'like'), [changeReaction]);
  const onDislike = useCallback((id: string) => changeReaction(id, 'dislike'), [changeReaction]);
  const onComment = useCallback((postId: string) => navigation.navigate('CommentScreen', { postId }), [navigation]);
  const onShare = useCallback((postId: string, caption: string, mediaUrl: string, isVideo: boolean) => {
    setPostToShare({
      postId,
      caption,
      mediaUrl,
      isVideo,
      shareBaseline: postsRef.current.find(post => post.id === postId)?.shares ?? 0,
    });
  }, []);
  const renderPost = useCallback(({ item }: { item: NearbyFeedPost }) => (
    <FeedCard
      navigation={navigation}
      id={item.id}
      authorId={item.authorId}
      currentUserId={currentUserId}
      username={item.username}
      avatarUrl={item.avatarUrl}
      time={item.time}
      locationName={formatPostDistance(item.distanceMeters)}
      images={item.images}
      mediaThumbnails={item.mediaThumbnails}
      mediaFit={item.mediaFit}
      mediaType={item.mediaType}
      mediaTypes={item.mediaTypes}
      videoOverlayText={item.videoOverlayText}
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
      isVisible={isFocused && isAppActive && activeVideoId === item.id}
      mediaVisible={isFocused && isAppActive && visiblePostIds.has(item.id)}
      preloadVideo={isFocused && isAppActive && warmVideoIds.has(item.id)}
      onLike={onLike}
      onDislike={onDislike}
      onComment={onComment}
      onShare={onShare}
      onSave={save}
      onMore={openPostOptions}
    />
  ), [activeVideoId, currentUserId, isAppActive, isFocused, navigation, onComment, onDislike, onLike, onShare, openPostOptions, reduceMotion, save, visiblePostIds, warmVideoIds]);
  const handleScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    onScrollY?.(event.nativeEvent.contentOffset.y);
  }, [onScrollY]);

  const onViewableItemsChanged = useRef(({ viewableItems }: any) => {
    const visibleIds = feedRetryWindowIds(postsRef.current, viewableItems.filter((entry: any) => entry.isViewable).map((entry: any) => entry.index));
    setVisiblePostIds(current => current.size === visibleIds.size && [...visibleIds].every(id => current.has(id)) ? current : visibleIds);
    setFirstVisibleIndex(viewableItems.find((entry: any) => entry.isViewable)?.index ?? -1);
    setActiveVideoId(viewableItems.find((entry: any) => entry.isViewable && containsVideo(entry.item))?.item.id);
  }).current;

  if (loading && !posts.length) {
    return <ContentSkeleton variant="feed" count={2} />;
  }

  return (
    <>
      <FlatList
        ref={listRef}
        style={styles.feedList}
        data={posts}
        keyExtractor={item => item.id}
        renderItem={renderPost}
        ListHeaderComponent={posts.length ? <Text style={styles.context}>Within 20 km</Text> : null}
        ListEmptyComponent={
          <View style={styles.emptyScreen}>
            {!error && <Text style={styles.emptyContext}>Posts near you will appear here</Text>}
            <View style={styles.emptyCenter}>
              {!error && <NearbyEmptyCat activity="search" />}
              <Text style={styles.emptyTitle}>{error ? 'Now Feed unavailable' : 'No posts nearby yet'}</Text>
              {error ? <Text style={styles.emptyText}>{error}</Text> : null}
            </View>
          </View>
        }
        contentContainerStyle={[styles.list, !posts.length && styles.emptyList, { paddingBottom: bottomContentInset }]}
        refreshControl={<MaterialRefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          refreshNearby().finally(() => setRefreshing(false));
        }} />}
        onViewableItemsChanged={onViewableItemsChanged}
        onScroll={handleScroll}
        scrollEventThrottle={32}
        viewabilityConfig={viewabilityConfig}
        initialNumToRender={5}
        maxToRenderPerBatch={5}
        windowSize={7}
        removeClippedSubviews
      />
      <ShareBottomSheet
        visible={Boolean(postToShare)}
        postId={postToShare?.postId}
        caption={postToShare?.caption || ''}
        mediaUrl={postToShare?.mediaUrl || ''}
        isVideo={postToShare?.isVideo}
        onClose={() => setPostToShare(null)}
        onShared={(postId, increment) => setPosts(current => current.map(post => post.id === postId
          ? {
            ...post,
            shares: Math.max(
              post.shares,
              (postToShare?.postId === postId ? postToShare.shareBaseline : 0) + increment,
            ),
          }
          : post))}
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
    </>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  feedList: { flex: 1 },
  list: { paddingBottom: 16 },
  emptyList: { flexGrow: 1 },
  context: { color: palette.onSurfaceVariant, fontSize: 12, fontWeight: '600', paddingHorizontal: 18, paddingVertical: 12 },
  center: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 30, paddingVertical: 54 },
  emptyScreen: { flex: 1 },
  emptyContext: { color: palette.onSurfaceVariant, fontSize: 14, fontWeight: '600', paddingTop: 10, textAlign: 'center' },
  emptyCenter: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 30 },
  emptyTitle: { color: palette.onSurface, fontSize: 17, fontWeight: '800', marginTop: 12, textAlign: 'center' },
  emptyText: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 20, marginTop: 7, textAlign: 'center' },
});
