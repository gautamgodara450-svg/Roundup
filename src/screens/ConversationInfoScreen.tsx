import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, FlatList, Image, Linking, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Text } from '../components/AppText';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Bell, BellOff, EllipsisVertical, ExternalLink, FileText, Images, Link2, Play, Search, UserRound } from 'lucide-react-native';

import CircularAvatar from '../components/CircularAvatar';
import ReportBottomSheet from '../components/ReportBottomSheet';
import RoundupLoader from '../components/RoundupLoader';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import PostOptionsPopover, { createPostOptionsAnchor, type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import ScreenHeader from '../components/ScreenHeader';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { getConversationById, getOrCreateConversation, getPostById, getPostMediaThumbnailUrls, getPostMediaUrls, isStandaloneVideoPost, listMessagesPage, updateConversationState, type ConversationRow, type MessageRow, type PostRow } from '../services/appwriteContent';
import { getAppwriteFileIdFromViewUrl, getAppwriteRealtimeJwt } from '../services/appwrite';
import { realtimeEqual, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { blockUser, isUserBlocked, listBlockedUsers, unblockUser } from '../services/appwriteSafety';
import { loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import { deletedAccountName, isDeletedAccountId } from '../utils/deletedAccount';
import { submitReport } from '../services/appwriteModeration';
import { appConfig } from '../config/environment';
import { roundupUri, routeRoundupUri } from '../navigation/uriRouter';
import { sharedItemsFromMessages, type SharedItem } from '../utils/conversationSharedItems';
import { splitPostCaption } from '../utils/postText';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { popupMenuHeight } from '../theme/popupMenu';

type SharedTab = 'Media' | 'Links' | 'Posts';

function SharedPostGridCell({ item, mediaHeaders, onPress, size }: {
  item: SharedItem;
  mediaHeaders?: Record<string, string>;
  onPress: (post: PostRow) => void;
  size: number;
}) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [post, setPost] = useState<PostRow | null>();
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setPost(undefined);
    setImageFailed(false);
    getPostById(item.uri)
      .then(row => { if (active) setPost(row || null); })
      .catch(() => { if (active) setPost(null); });
    return () => { active = false; };
  }, [item.uri]);

  const thumbnail = post ? getPostMediaThumbnailUrls(post)[0] || '' : '';
  const isVideo = post ? isStandaloneVideoPost(post) : false;
  const isCarousel = post ? getPostMediaUrls(post).length > 1 : false;
  const previewText = post ? splitPostCaption(post.caption || '') : undefined;
  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={post === null ? 'Shared post unavailable' : 'Open shared post'}
    accessibilityState={{ disabled: !post }}
    disabled={!post}
    onPress={() => { if (post) onPress(post); }}
    activeOpacity={0.86}
    style={[styles.postGridCell, { height: size, width: size }]}>
    {thumbnail && !imageFailed
      ? <Image source={{ uri: thumbnail, headers: getAppwriteFileIdFromViewUrl(thumbnail) ? mediaHeaders : undefined }} resizeMode="cover" onError={() => setImageFailed(true)} style={StyleSheet.absoluteFill} />
      : previewText?.title || previewText?.body ? <Text numberOfLines={5} style={styles.postGridText}>{[previewText.title, previewText.body].filter(Boolean).join('\n')}</Text>
        : post === null ? <FileText size={23} color={palette.onSurfaceVariant} />
          : null}
    {isVideo && <View style={styles.postGridBadge}><Play size={16} fill="#FFFFFF" color="#FFFFFF" /></View>}
    {!isVideo && isCarousel && <View style={styles.postGridBadge}><Images size={16} color="#FFFFFF" /></View>}
  </TouchableOpacity>;
}

export default function ConversationInfoScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const { width, height } = useWindowDimensions();
  const userId: string = route?.params?.uid || '';
  const isDeletedUser = isDeletedAccountId(userId);
  const [profile, setProfile] = useState({ name: route?.params?.name || '', avatar: route?.params?.avatar || '', username: '' });
  const [conversation, setConversation] = useState<ConversationRow | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [viewerId, setViewerId] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  const [moreAnchor, setMoreAnchor] = useState<PostOptionsAnchor | null>(null);
  const [tab, setTab] = useState<SharedTab>('Media');
  const [sharedItems, setSharedItems] = useState<SharedItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [mediaHeaders, setMediaHeaders] = useState<Record<string, string>>();
  const loadingRef = useRef<string | null>(null);
  const sharedRequestGeneration = useRef(0);
  const loadedRoomIdRef = useRef('');
  const roomId = conversation?.$id || '';
  const deletedAt = conversation && viewerId
    ? conversation.participantA === viewerId ? conversation.participantADeletedAt : conversation.participantBDeletedAt
    : undefined;
  const muted = viewerId && conversation
    ? (conversation.participantA === viewerId ? conversation.participantAMuted : conversation.participantBMuted) === true
    : false;

  useFocusEffect(useCallback(() => {
    let active = true;
    if (!userId) {
      setInitializing(false);
      return () => { active = false; };
    }
    setInitializing(true);
    loadProfileIdentitiesForUsers([userId]).then(social => {
      if (!active) return;
      const found = social.profiles.find(item => item.$id === userId);
      if (found) setProfile({ name: found.name || found.username || '', avatar: found.avatarUrl || '', username: found.username || '' });
    }).catch(() => undefined);
    isUserBlocked(userId).then(isBlocked => {
      if (active) setBlocked(isBlocked);
    }).catch(() => undefined);
    getAppwriteRealtimeJwt().then(jwt => {
      if (active) setMediaHeaders({ 'X-Appwrite-JWT': jwt, 'X-Appwrite-Project': appConfig.appwriteProjectId });
    }).catch(() => undefined);
    getCurrentAppwriteUser().then(async viewer => {
      if (!active) return;
      setViewerId(viewer.$id);
      const requestedRoomId: string = route?.params?.conversationId || '';
      const row = requestedRoomId
        ? await getConversationById(requestedRoomId).catch(() => getOrCreateConversation(userId))
        : await getOrCreateConversation(userId);
      if (active && row && [row.participantA, row.participantB].includes(viewer.$id) && [row.participantA, row.participantB].includes(userId)) {
        if (loadedRoomIdRef.current !== row.$id) setLoading(true);
        loadedRoomIdRef.current = row.$id;
        setConversation(row);
      }
      if (active) setInitializing(false);
    }).catch(() => {
      if (active) {
        setInitializing(false);
        Alert.alert('Could not load chat details', 'Check your connection and try again.');
      }
    });
    return () => { active = false; };
  }, [route?.params?.conversationId, userId]));

  const loadShared = useCallback(async (cursor?: string) => {
    const scope = `${viewerId}:${roomId}:${deletedAt || ''}`;
    if (!roomId || !viewerId || loadingRef.current === scope) return;
    const generation = ++sharedRequestGeneration.current;
    loadingRef.current = scope;
    setLoading(true);
    setLoadError(false);
    try {
      const [page, hiddenJson] = await Promise.all([
        listMessagesPage(roomId, cursor, deletedAt),
        AsyncStorage.getItem(`roundup:hidden-messages:v1:${viewerId}:${roomId}`),
      ]);
      if (generation !== sharedRequestGeneration.current) return;
      let hiddenIds: string[] = [];
      try {
        const parsed: unknown = JSON.parse(hiddenJson || '[]');
        if (Array.isArray(parsed)) hiddenIds = parsed.filter((id): id is string => typeof id === 'string');
      } catch { /* Ignore invalid local cache data. */ }
      const hidden = new Set(hiddenIds);
      const next = sharedItemsFromMessages(page.rows.filter(row => !hidden.has(row.$id)));
      setSharedItems(current => {
        const existingIds = new Set(current.map(item => item.id));
        return cursor ? [...current, ...next.filter(item => !existingIds.has(item.id))] : next;
      });
      setNextCursor(page.nextCursor === cursor ? undefined : page.nextCursor);
    } catch {
      if (generation === sharedRequestGeneration.current) setLoadError(true);
    } finally {
      if (generation === sharedRequestGeneration.current) {
        loadingRef.current = null;
        setLoading(false);
      }
    }
  }, [deletedAt, roomId, viewerId]);

  useEffect(() => {
    setSharedItems([]);
    setNextCursor(undefined);
    if (roomId && viewerId) loadShared();
  }, [roomId, viewerId, loadShared]);

  useEffect(() => () => { sharedRequestGeneration.current += 1; }, []);

  useFocusEffect(useCallback(() => {
    if (!roomId || !viewerId) return undefined;
    let active = true;
    const unsubscribe = subscribeToTableRowsMatching<MessageRow>('messages', [realtimeEqual('roomId', [roomId])], (row, events) => {
      if (!row.$id || (row.roomId && row.roomId !== roomId)) return;
      const prefix = `${row.$id}:`;
      if (events?.some(event => event.endsWith('.delete'))) {
        setSharedItems(current => current.filter(item => !item.id.startsWith(prefix)));
        return;
      }
      if (deletedAt && Date.parse(row.$createdAt || '') <= Date.parse(deletedAt)) return;
      AsyncStorage.getItem(`roundup:hidden-messages:v1:${viewerId}:${roomId}`)
        .then(hiddenJson => {
          if (!active) return;
          let hiddenIds: string[] = [];
          try {
            const parsed: unknown = JSON.parse(hiddenJson || '[]');
            if (Array.isArray(parsed)) hiddenIds = parsed.filter((id): id is string => typeof id === 'string');
          } catch { /* Ignore invalid local cache data. */ }
          const next = hiddenIds.includes(row.$id) ? [] : sharedItemsFromMessages([row]);
          setSharedItems(current => [...next, ...current.filter(item => !item.id.startsWith(prefix))]);
        })
        .catch(() => undefined);
    });
    return () => { active = false; unsubscribe(); };
  }, [deletedAt, roomId, viewerId]));

  const toggleMute = async () => {
    if (busy || !userId) return;
    setBusy(true);
    try {
      const row = conversation || await getOrCreateConversation(userId);
      if (!row) {
        Alert.alert('No chat to mute yet', 'Send a message first, then you can mute this chat.');
        return;
      }
      await updateConversationState([row.$id], muted ? 'unmute' : 'mute');
      setConversation({ ...row, ...(row.participantA === viewerId ? { participantAMuted: !muted } : { participantBMuted: !muted }) });
    } catch (error) {
      Alert.alert('Could not update notifications', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggleBlock = () => Alert.alert(blocked ? 'Unblock this user?' : 'Block this user?', blocked
    ? 'They will be able to find and message you again.'
    : 'They will no longer be able to message you or see your posts.', [
    { text: 'Cancel', style: 'cancel' },
    { text: blocked ? 'Unblock' : 'Block', style: blocked ? 'default' : 'destructive', onPress: async () => {
      if (busy) return;
      setBusy(true);
      try {
        if (blocked) {
          const row = (await listBlockedUsers()).find(item => item.id === userId);
          if (row) await unblockUser(row.blockId);
          setBlocked(false);
        } else {
          await blockUser(userId);
          setBlocked(true);
          routeRoundupUri(roundupUri('chats'));
        }
      } catch {
        Alert.alert('Could not update block', 'Please check your connection and try again.');
      } finally {
        setBusy(false);
      }
    } },
  ]);

  const changeChatFolder = async (operation: 'archive' | 'delete') => {
    if (!roomId || busy) return;
    setBusy(true);
    try {
      await updateConversationState([roomId], operation);
      routeRoundupUri(roundupUri('chats'));
    } catch (error) {
      Alert.alert('Could not update chat', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const confirmDeleteChat = () => Alert.alert('Delete this chat?', 'This removes the chat from your inbox and hides its old messages for you. The other person keeps their copy.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete for me', style: 'destructive', onPress: () => { changeChatFolder('delete').catch(() => undefined); } },
  ]);

  const handleMoreAction = (action: PostOptionAction) => {
    if (action === 'archive_chat') changeChatFolder('archive').catch(() => undefined);
    if (action === 'delete_chat') confirmDeleteChat();
    if (action === 'report_user') setReportVisible(true);
    if (action === 'block_user' || action === 'unblock_user') toggleBlock();
  };
  const moreActions: PostOptionAction[] = [
    ...(roomId ? ['archive_chat', 'delete_chat'] as PostOptionAction[] : []),
    ...(!isDeletedUser ? ['report_user', blocked ? 'unblock_user' : 'block_user'] as PostOptionAction[] : []),
  ];

  const openItem = (item: SharedItem) => {
    if (item.kind === 'post') {
      getPostById(item.uri).then(post => {
        if (!post) return;
        if (!getPostMediaUrls(post).length) navigation.navigate('BriefPost', { postId: post.$id });
        else if (isStandaloneVideoPost(post)) navigation.navigate('HomeVideoViewer', { focusPostId: post.$id });
        else navigation.navigate('SharedPost', { postId: post.$id, userId: post.authorId, focusedOnly: true });
      }).catch(() => Alert.alert('Post unavailable', 'This post may have been removed.'));
    } else if (item.kind === 'image') {
      navigation.navigate('ImageViewer', { image: item.uri });
    } else if (item.kind === 'video') {
      navigation.navigate('VideoViewer', { video: item.uri });
    } else {
      Linking.openURL(item.uri).catch(() => Alert.alert('Could not open link', 'Please try again.'));
    }
  };
  const visibleItems = sharedItems.filter(item => tab === 'Media' ? item.kind === 'image' || item.kind === 'video' : tab === 'Links' ? item.kind === 'link' : item.kind === 'post');
  // Message pages can contain only text or a different media category. Keep
  // filling the selected tab until it has a scrollable first page or ends.
  useEffect(() => {
    if (!initializing && !loading && !loadError && nextCursor && visibleItems.length < 12) {
      loadShared(nextCursor);
    }
  }, [initializing, loading, loadError, nextCursor, visibleItems.length, loadShared]);
  const postCellSize = (width - 40) / 3;

  return <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
    <ScreenHeader title="Chat details" onBack={() => navigation.goBack()} right={
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="More chat options"
        accessibilityState={{ expanded: Boolean(moreAnchor), disabled: busy || !moreActions.length }}
        disabled={busy || !moreActions.length}
        style={styles.moreIcon}
        onPress={event => setMoreAnchor(createPostOptionsAnchor(event.nativeEvent.pageX, event.nativeEvent.pageY, width, height, popupMenuHeight(moreActions.length)))}>
        <EllipsisVertical size={22} color={palette.onSurface} />
      </TouchableOpacity>
    } />
    <FlatList
      key={tab === 'Posts' ? 'posts-grid' : 'shared-rows'}
      data={visibleItems}
      keyExtractor={item => item.id}
      numColumns={tab === 'Posts' ? 3 : 1}
      columnWrapperStyle={tab === 'Posts' ? styles.postGridRow : undefined}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={5}
      contentContainerStyle={styles.content}
      onEndReached={() => { if (!loadError && nextCursor) loadShared(nextCursor); }}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={<>
        <View testID="chat-details-identity-row" style={styles.identityRow}>
        <View style={styles.identity}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="View profile" disabled={isDeletedUser} onPress={() => navigation.navigate('OtherUserProfile', { uid: userId })}>
            <CircularAvatar uri={profile.avatar} name={profile.name || userId} size={96} />
          </TouchableOpacity>
          <View style={styles.identityCopy}>
          <Text numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75} style={styles.name}>{deletedAccountName(userId, profile.name || 'Roundup member')}</Text>
          {profile.username ? <Text numberOfLines={1} style={styles.username}>@{profile.username}</Text> : null}
          </View>
        </View>
        <View testID="chat-details-actions" style={styles.actions}>
          {!isDeletedUser && <TouchableOpacity accessibilityRole="button" accessibilityLabel="View profile" style={styles.action} onPress={() => navigation.navigate('OtherUserProfile', { uid: userId })}>
            <UserRound size={22} color={palette.onSurface} /><Text style={styles.actionText}>Profile</Text>
          </TouchableOpacity>}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Search this chat" style={styles.action} onPress={() => navigation.navigate('ConversationSearch', { uid: userId, conversationId: roomId || undefined, name: profile.name, avatar: profile.avatar })}>
            <Search size={22} color={palette.onSurface} /><Text style={styles.actionText}>Search</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={muted ? 'Unmute chat' : 'Mute chat'} accessibilityState={{ busy }} disabled={busy} style={styles.action} onPress={toggleMute}>
            {muted ? <Bell size={22} color={palette.onSurface} /> : <BellOff size={22} color={palette.onSurface} />}
            <Text style={styles.actionText}>{muted ? 'Unmute' : 'Mute'}</Text>
          </TouchableOpacity>
        </View>
        </View>
        <View style={styles.sectionTitleRow}><Text style={styles.sectionTitle}>Shared in this chat</Text></View>
        <View style={styles.tabs}>{(['Media', 'Links', 'Posts'] as const).map(value =>
          <TouchableOpacity key={value} accessibilityRole="tab" accessibilityState={{ selected: tab === value }} onPress={() => setTab(value)} style={[styles.tab, tab === value && styles.selectedTab]}>
            <Text style={[styles.tabText, tab === value && styles.selectedTabText]}>{value}</Text>
          </TouchableOpacity>)}</View>
      </>}
      renderItem={({ item }) => tab === 'Posts' ? <SharedPostGridCell item={item} mediaHeaders={mediaHeaders} onPress={post => {
        if (!getPostMediaUrls(post).length) navigation.navigate('BriefPost', { postId: post.$id });
        else if (isStandaloneVideoPost(post)) navigation.navigate('HomeVideoViewer', { focusPostId: post.$id });
        else navigation.navigate('SharedPost', { postId: post.$id, userId: post.authorId, focusedOnly: true });
      }} size={postCellSize} /> : <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.kind === 'link' ? `Open ${item.uri}` : `Open shared ${item.kind}`} style={styles.sharedRow} onPress={() => openItem(item)}>
        <View style={styles.thumbnail}>
          {item.kind === 'image' ? <Image source={{ uri: item.uri, headers: mediaHeaders }} resizeMode="cover" style={styles.thumbnailImage} />
            : item.kind === 'video' ? <Play size={23} color={palette.onSurface} />
              : <Link2 size={23} color={palette.onSurface} />}
        </View>
        <View style={styles.sharedCopy}>
          <Text numberOfLines={2} style={styles.sharedText}>{item.kind === 'post' ? 'Shared post' : item.kind === 'video' ? 'Shared video' : item.kind === 'image' ? 'Shared photo' : item.uri}</Text>
          <Text style={styles.sharedDate}>{item.createdAt ? new Date(item.createdAt).toLocaleDateString() : ''}</Text>
        </View>
        <ExternalLink size={17} color={palette.onSurfaceVariant} />
      </TouchableOpacity>}
      ListEmptyComponent={!initializing && !loading ? <View style={styles.emptyState}>{!loadError && <NearbyEmptyCat activity={tab === 'Media' ? 'camera' : tab === 'Links' ? 'search' : 'message'} compact />}<Text style={styles.empty}>{loadError ? 'Could not load shared items.' : `No shared ${tab.toLowerCase()} yet`}</Text></View> : null}
      ListFooterComponent={initializing || loading ? <View style={styles.loading}><RoundupLoader size="small" /></View> : loadError ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry loading shared items" style={styles.moreButton} onPress={() => loadShared(!sharedItems.length ? undefined : nextCursor)}><Text style={styles.moreText}>Try again</Text></TouchableOpacity> : null}
    />
    <ReportBottomSheet visible={reportVisible} targetType="user" onClose={() => setReportVisible(false)} onSubmit={reason => {
      if (reason === 'Block User') {
        toggleBlock();
        return;
      }
      submitReport({ targetId: userId, targetType: 'user', reason })
        .then(() => Alert.alert('Report submitted', 'Thank you. We will review it.'))
        .catch(() => Alert.alert('Could not submit report', 'Please try again.'));
    }} />
    <PostOptionsPopover
      actions={moreActions}
      anchor={moreAnchor}
      isOwner={false}
      onAction={handleMoreAction}
      onClose={() => setMoreAnchor(null)}
    />
  </SafeAreaView>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  emptyState: { alignItems: 'center', paddingTop: 20 },
  screen: { backgroundColor: palette.background, flex: 1 },
  content: { paddingBottom: 28 },
  moreIcon: { alignItems: 'center', justifyContent: 'center', width: 44, height: 44, borderRadius: 22 },
  identityRow: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingLeft: 20, paddingRight: 12, paddingTop: 8, paddingBottom: 8 },
  identity: { alignItems: 'center', flexDirection: 'row', flex: 1, minWidth: 0, gap: 10, marginTop: 12 },
  identityCopy: { flex: 1, minWidth: 0 },
  name: { color: palette.onSurface, fontSize: 22, fontWeight: '700', textAlign: 'left' },
  username: { color: palette.onSurfaceVariant, fontSize: 13, marginTop: 3, textAlign: 'left' },
  actions: { flexDirection: 'column', gap: 2, width: 112, flexShrink: 0, transform: [{ translateY: 8 }] },
  action: { alignItems: 'center', borderRadius: 14, flexDirection: 'row', gap: 12, minHeight: 44, paddingHorizontal: 10 },
  actionText: { color: palette.onSurface, fontSize: 14, fontWeight: '600' },
  sectionTitleRow: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 12 },
  sectionTitle: { color: palette.onSurface, fontSize: 16, fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 18, paddingBottom: 14 },
  tab: { alignItems: 'center', borderRadius: 20, flex: 1, paddingVertical: 9 },
  selectedTab: { backgroundColor: palette.secondaryContainer },
  tabText: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '600' },
  selectedTabText: { color: palette.onSecondaryContainer },
  sharedRow: { alignItems: 'center', backgroundColor: palette.surface, borderRadius: 16, flexDirection: 'row', gap: 12, marginBottom: 5, marginHorizontal: 18, minHeight: 66, paddingHorizontal: 10 },
  thumbnail: { alignItems: 'center', backgroundColor: palette.surfaceVariant, borderRadius: 10, height: 46, justifyContent: 'center', overflow: 'hidden', width: 46 },
  thumbnailImage: { height: 46, width: 46 },
  sharedCopy: { flex: 1 },
  sharedText: { color: palette.onSurface, fontSize: 14, fontWeight: '600' },
  sharedDate: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },
  postGridRow: { gap: 2, paddingHorizontal: 18, paddingBottom: 2 },
  postGridCell: { alignItems: 'center', backgroundColor: palette.surfaceVariant, justifyContent: 'center', overflow: 'hidden' },
  postGridText: { color: palette.onSurface, fontSize: 13, fontWeight: '600', padding: 10, textAlign: 'left', width: '100%' },
  postGridBadge: { position: 'absolute', right: 7, top: 7 },
  empty: { color: palette.onSurfaceVariant, paddingTop: 32, textAlign: 'center' },
  loading: { alignItems: 'center', padding: 16 },
  moreButton: { alignSelf: 'center', padding: 15 },
  moreText: { color: palette.onSurface, fontWeight: '600' },
});
