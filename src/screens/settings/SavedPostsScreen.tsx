import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, FlatList, Image, RefreshControl, Alert, DeviceEventEmitter, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';

import {
  Bookmark,
  Eye,
  Play,
} from 'lucide-react-native';
import { getPostInteractionSettings, getPostThumbnailUrl, isRenderablePost, isStandaloneVideoPost, listSavedPostsPage, toggleSavedPost, type PostRow } from '../../services/appwriteContent';
import RoundupLoader from '../../components/RoundupLoader';
import NearbyEmptyCat from '../../components/NearbyEmptyCat';
import ScreenHeader from '../../components/ScreenHeader';
import PostOptionsPopover, { createPostOptionsAnchor, type PostOptionsAnchor } from '../../components/PostOptionsPopover';
import { subscribeToTableRowIds } from '../../services/appwriteRealtime';
import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';
import { splitPostCaption } from '../../utils/postText';
import { getAuthGeneration } from '../../services/appwriteAuth';

type SavedPost = { id: string; authorId: string; image: string; mediaUrl: string; type: 'image' | 'video' | 'text'; caption: string; views: number; showViews: boolean };

const formatViews = (views: number) =>
  views >= 1000 ? `${(views / 1000).toFixed(views >= 10000 ? 0 : 1)}K` : String(views);

function SavedPostThumbnail({ uri, style }: { uri: string; style: object }) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  if (uri && !failed) return <Image source={{ uri }} style={style} onError={() => setFailed(true)} />;
  return (
    <View style={[style, styles.thumbnailFallback]}>
      <Bookmark size={20} color={palette.onSurfaceVariant} />
    </View>
  );
}

export default function SavedPostsScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const { height, width } = useWindowDimensions();
  const gridView = true;
  const [section, setSection] = useState<'image' | 'video' | 'text'>('image');
  const [savedPosts, setSavedPosts] = useState<SavedPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [postOptions, setPostOptions] = useState<{ post: SavedPost; anchor: PostOptionsAnchor } | null>(null);
  const postLongPressAt = useRef(0);
  const savedPostIds = savedPosts.map(post => post.id).join('|');

  const toSavedPosts = useCallback((posts: PostRow[]) =>
    posts.filter(isRenderablePost).map(post => ({
      id: post.$id,
      authorId: post.authorId,
      image: getPostThumbnailUrl(post),
      mediaUrl: post.mediaUrl,
      type: isStandaloneVideoPost(post) ? ('video' as const) : post.mediaType === 'text' || (!post.mediaUrl && !post.mediaUrls?.length) ? ('text' as const) : ('image' as const),
      caption: [splitPostCaption(post.caption).title, splitPostCaption(post.caption).body].filter(Boolean).join('\n'),
      views: post.viewCount ?? 0,
      showViews: getPostInteractionSettings(post).viewCount,
    })), []);

  const openPostOptions = useCallback((post: SavedPost, event: GestureResponderEvent) => {
    postLongPressAt.current = Date.now();
    const { pageX, pageY } = event.nativeEvent;
    setPostOptions({
      post,
      anchor: createPostOptionsAnchor(pageX, pageY, width, height, 54),
    });
  }, [height, width]);

  const loadSavedPosts = useCallback(async () => {
    const generation = getAuthGeneration();
    try {
      const page = await listSavedPostsPage();
      if (generation !== getAuthGeneration()) return;
      setSavedPosts(toSavedPosts(page.rows));
      setNextCursor(page.nextCursor);
      setLoadFailed(false);
      setLoadMoreFailed(false);
    } catch (error) {
      if (generation === getAuthGeneration()) setLoadFailed(true);
      throw error;
    }
  }, [toSavedPosts]);

  const removeFromSaved = useCallback(() => {
    const post = postOptions?.post;
    if (!post) return;
    const generation = getAuthGeneration();
    setSavedPosts(current => current.filter(item => item.id !== post.id));
    toggleSavedPost(post.id)
      .then(saved => {
        if (generation === getAuthGeneration() && saved) loadSavedPosts().catch(() => undefined);
      })
      .catch(() => {
        if (generation !== getAuthGeneration()) return;
        // A timeout may still have committed the change. Reload instead of
        // putting a potentially stale post back into the saved grid.
        loadSavedPosts().catch(() => undefined);
        Alert.alert('Could not remove saved post', 'Check your connection and try again.');
      });
  }, [loadSavedPosts, postOptions]);

  const loadMoreSavedPosts = useCallback(async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    const generation = getAuthGeneration();
    try {
      const page = await listSavedPostsPage(nextCursor);
      if (generation !== getAuthGeneration()) return;
      const incoming = toSavedPosts(page.rows);
      setSavedPosts(current => {
        const currentIds = new Set(current.map(post => post.id));
        return [...current, ...incoming.filter(post => !currentIds.has(post.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (generation === getAuthGeneration()) setLoadMoreFailed(true);
      throw error;
    } finally {
      if (generation === getAuthGeneration()) setLoadingMore(false);
    }
  }, [loadingMore, nextCursor, toSavedPosts]);

  useFocusEffect(useCallback(() => {
    loadSavedPosts().catch(() => undefined).finally(() => setLoading(false));
  }, [loadSavedPosts]));

  useEffect(() => {
    const clear = () => { setSavedPosts([]); setNextCursor(undefined); setPostOptions(null); setLoadingMore(false); };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', clear);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', clear);
    return () => { changed.remove(); expired.remove(); };
  }, []);

  useEffect(() => {
    const ids = savedPostIds ? savedPostIds.split('|') : [];
    if (!ids.length) return;
    return subscribeToTableRowIds<PostRow>('posts', ids, (row, events) => {
      if (events?.some(event => event.endsWith('.delete'))) {
        setSavedPosts(current => current.filter(post => post.id !== row.$id));
        return;
      }
      setSavedPosts(current => current.map(post => post.id === row.$id ? {
        ...post,
        caption: row.caption === undefined ? post.caption : [splitPostCaption(row.caption).title, splitPostCaption(row.caption).body].filter(Boolean).join('\n'),
        views: row.viewCount ?? post.views,
        showViews: row.interactionSettings === undefined ? post.showViews : getPostInteractionSettings(row).viewCount,
      } : post));
    });
  }, [savedPostIds]);

  const visiblePosts = savedPosts.filter(post => post.type === section);
  useEffect(() => {
    // Saved pages mix media types. An empty selected section must advance
    // automatically even though no FlatList exists yet to reach its end.
    if (!loading && !refreshing && !loadFailed && !loadingMore && !loadMoreFailed && nextCursor && !visiblePosts.length) {
      loadMoreSavedPosts().catch(() => undefined);
    }
  }, [loadFailed, loadMoreFailed, loadMoreSavedPosts, loading, loadingMore, nextCursor, refreshing, visiblePosts.length]);

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        title="Saved Posts"
      />
      <View style={styles.tabs}>{(['image', 'video', 'text'] as const).map(tab => <TouchableOpacity key={tab} accessibilityRole="tab" accessibilityState={{ selected: section === tab }} onPress={() => setSection(tab)} style={[styles.tab, section === tab && { backgroundColor: palette.secondaryContainer }]}><Text style={{ color: palette.onSurface, fontWeight: '600' }}>{tab === 'image' ? 'Posts' : tab === 'video' ? 'Vids' : 'Briefs'}</Text></TouchableOpacity>)}</View>
            {loading ? (
        <View style={styles.emptyContainer}><RoundupLoader label="Loading saved posts..." size="medium" /></View>
      ) : visiblePosts.length === 0 ? (

        <View style={styles.emptyContainer}>

          {!loadFailed && <NearbyEmptyCat activity="bookmark" />}

          <Text style={styles.emptyTitle}>
            {loadFailed ? 'Could not load saved posts' : nextCursor ? 'Looking for your saved posts' : 'No saved posts'}
          </Text>

          <Text style={styles.emptySubtitle}>
            {loadFailed ? 'Check your connection and try again.' : nextCursor ? 'Older saved posts may still be available.' : 'Posts you save will appear here.'}
          </Text>

          {loadFailed ? (
            <TouchableOpacity
              accessibilityLabel="Retry loading saved posts"
              accessibilityRole="button"
              onPress={() => {
                setLoading(true);
                loadSavedPosts().catch(() => undefined).finally(() => setLoading(false));
              }}
              style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          ) : loadMoreFailed ? (
            <TouchableOpacity
              accessibilityLabel="Retry loading saved posts"
              accessibilityRole="button"
              disabled={loadingMore}
              onPress={() => loadMoreSavedPosts().catch(() => undefined)}
              style={styles.retryButton}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          ) : null}

        </View>

      ) : (

        <FlatList
          data={visiblePosts}
          key={gridView ? 'grid' : 'list'}
          keyExtractor={(item) => item.id}
          initialNumToRender={12}
          maxToRenderPerBatch={9}
          windowSize={7}
          numColumns={gridView ? 3 : 1}
          showsVerticalScrollIndicator={false}
          onEndReached={() => { if (!loadMoreFailed) loadMoreSavedPosts().catch(() => undefined); }}
          onEndReachedThreshold={0.5}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => {
            setRefreshing(true);
            loadSavedPosts().catch(() => undefined).finally(() => setRefreshing(false));
          }} colors={[palette.primary]} />}
          contentContainerStyle={styles.listContainer}
          ListHeaderComponent={loadFailed ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry refreshing saved posts" onPress={() => loadSavedPosts().catch(() => undefined)} style={styles.retryButton}><Text style={styles.retryText}>Could not refresh. Try again</Text></TouchableOpacity> : null}
          ListFooterComponent={loadingMore ? <RoundupLoader size="small" style={styles.loadMore} /> : loadMoreFailed ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry loading more saved posts" onPress={() => loadMoreSavedPosts().catch(() => undefined)} style={styles.retryButton}><Text style={styles.retryText}>Try again</Text></TouchableOpacity> : null}
          renderItem={({ item }) => (

            <TouchableOpacity
              accessibilityLabel={`${item.type === 'video' ? 'Video' : item.type === 'text' ? 'Brief' : 'Photo'} saved post`}
              accessibilityHint="Opens the post; long press to remove it from saved posts"
              accessibilityRole="button"
              activeOpacity={0.88}
              delayLongPress={420}
              style={
                gridView
                  ? styles.gridItem
                  : styles.listItem
              }
              onLongPress={event => openPostOptions(item, event)}
              onPress={() => {
                if (Date.now() - postLongPressAt.current < 700) return;
                navigation.navigate('ProfilePosts', { postId: item.id, userId: item.authorId, source: 'saved', section: section === 'image' ? 'posts' : section === 'video' ? 'vids' : 'text' });
              }}>

              {item.type === 'text' ? <View style={[styles.gridImage, styles.thumbnailFallback]}><Text numberOfLines={5} style={{ color: palette.onSurface, padding: 8 }}>{item.caption}</Text></View> : <SavedPostThumbnail
                uri={item.image}
                style={gridView ? styles.gridImage : styles.listImage}
              />}

              {gridView && item.type === 'video' ? (
                <View pointerEvents="none" style={styles.videoOverlay}>
                  <View style={styles.playBadge}><Play size={13} fill="#FFFFFF" color="#FFFFFF" /></View>
                  {item.showViews && item.views > 0 ? (
                    <View accessible accessibilityLabel={`${item.views} views`} style={styles.viewBadge}>
                      <Eye size={13} color="#FFFFFF" />
                      <Text style={styles.viewText}>{formatViews(item.views)}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {!gridView && (

                <View style={styles.listContent}>

                  <Text
                    style={styles.postTitle}
                    numberOfLines={1}>
                    {item.caption || 'Saved post'}
                  </Text>

                  <Text
                    style={styles.postDescription}
                    numberOfLines={2}>
                    {item.type === 'video' ? `Video${item.views > 0 ? ` · ${formatViews(item.views)} views` : ''}` : 'Photo'} saved to your collection.
                  </Text>

                  <Text style={styles.postType}>
                    {item.type === 'video' ? 'Video' : 'Image'}
                  </Text>

                </View>

              )}

            </TouchableOpacity>

          )}
        />

      )}

      <PostOptionsPopover
        actions={['unsave']}
        anchor={postOptions?.anchor ?? null}
        isOwner={false}
        onAction={removeFromSaved}
        onClose={() => setPostOptions(null)}
      />

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  tabs: { flexDirection: 'row', paddingHorizontal: 16, gap: 8, paddingBottom: 8 },
  tab: { flex: 1, alignItems: 'center', borderRadius: 20, paddingVertical: 9 },

  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  iconButton: {
    alignItems: 'center',
    borderRadius: 12,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },

  selectedIconButton: { backgroundColor: palette.secondaryContainer },

  retryButton: { backgroundColor: palette.primary, borderRadius: 999, marginTop: 16, paddingHorizontal: 17, paddingVertical: 9 },
  retryText: { color: palette.onPrimary, fontSize: 13, fontWeight: '700' },

  listContainer: {
    padding: 4,
    paddingBottom: 30,
  },

  loadMore: {
    marginVertical: 16,
  },

  gridItem: {
    width: '31.5%',
    margin: 3,
    aspectRatio: 1,
  },

  gridImage: {
    width: '100%',
    height: '100%',
    borderRadius: 12,
  },

  videoOverlay: { alignItems: 'center', bottom: 7, flexDirection: 'row', justifyContent: 'space-between', left: 7, position: 'absolute', right: 7 },
  playBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
  viewBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.58)', borderRadius: 12, flexDirection: 'row', paddingHorizontal: 7, paddingVertical: 5 },
  viewText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700', marginLeft: 4 },

  thumbnailFallback: {
    alignItems: 'center',
    backgroundColor: palette.secondaryContainer,
    justifyContent: 'center',
  },

  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  listImage: {
    width: 95,
    height: 95,
    borderRadius: 12,
    marginRight: 12,
  },

  listContent: {
    flex: 1,
    justifyContent: 'center',
  },

  postTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: palette.onSurface,
    marginBottom: 6,
  },

  postDescription: {
    fontSize: 13,
    color: palette.onSurfaceVariant,
    lineHeight: 18,
    marginBottom: 8,
  },

  postType: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.onSurface,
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
