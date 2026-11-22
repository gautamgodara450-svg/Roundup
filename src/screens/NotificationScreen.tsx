import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { View, FlatList, StyleSheet, Image, type ViewToken } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TouchableRipple } from 'react-native-paper';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';

import {
  FileText,
  ImageIcon,
  Play,
} from 'lucide-react-native';
import { useAppData, type AppNotification } from '../context/AppDataContext';
import CatAvatar from '../components/CatAvatar';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import { openNotificationTarget } from '../navigation/notificationNavigation';
import ScreenHeader from '../components/ScreenHeader';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { notificationPostId, notificationPresentation } from '../utils/notificationPresentation';
import { loadNotificationPostPreviews, type NotificationPostPreview } from '../services/notificationPostPreviews';

const NotificationAvatar = memo(function NotificationAvatarView({ uri, name }: { uri?: string; name: string }) {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  const source = useMemo(() => uri ? { uri } : undefined, [uri]);
  if (source && !failed) return <Image source={source} style={styles.avatar} onError={() => setFailed(true)} />;
  return <CatAvatar seed={name} size={38} />;
});

function notificationTimestamp(item: AppNotification): string {
  if (!item.createdAt) return item.time;
  const created = new Date(item.createdAt);
  if (Number.isNaN(created.getTime())) return item.time;
  const now = new Date();
  const clock = created.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (created.toDateString() === now.toDateString()) return clock;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (created.toDateString() === yesterday.toDateString()) return clock;
  const date = created.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    ...(created.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
  });
  return `${date} · ${clock}`;
}

export const NotificationListItem = memo(function NotificationListItemView({ item, preview, onOpen, showSection = false, first = false, last = false }: {
  item: AppNotification;
  preview?: NotificationPostPreview | null;
  onOpen: (item: AppNotification) => void;
  showSection?: boolean;
  first?: boolean;
  last?: boolean;
}) {
  const { theme, paletteId } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const timestamp = notificationTimestamp(item);
  const presentation = notificationPresentation(item);
  const isPostAction = ['like', 'postTag', 'postMention'].includes(presentation.kind);
  const detail = isPostAction && preview?.kind === 'brief' && preview.excerpt
    ? `“${preview.excerpt}”`
    : presentation.detail || (isPostAction ? preview?.excerpt : undefined);
  const [previewFailed, setPreviewFailed] = useState(false);
  useEffect(() => setPreviewFailed(false), [preview?.thumbnailUrl]);
  return <View style={[styles.groupRow, first && styles.firstRow, last && styles.lastRow]}>
    {showSection && <Text style={styles.sectionTitle}>{item.section}</Text>}
    <TouchableRipple
      accessibilityLabel={`${item.unread ? 'Unread notification. ' : ''}${item.name} ${presentation.action}${detail ? `. ${detail}` : ''}, ${timestamp}`}
      accessibilityHint="Opens the related item"
      accessibilityRole="button"
      style={styles.item}
      rippleColor={palette.elevation.level3}
      onPress={() => onOpen(item)}>
      <View style={styles.itemContent}>
        <View style={styles.avatarWrap}>
          <NotificationAvatar uri={item.image} name={item.name} />
        </View>
        <View style={styles.content}>
          <Text numberOfLines={2} style={styles.text}><Text style={styles.name}>{item.name}</Text>{' '}{presentation.action}</Text>
          {!!detail && <Text numberOfLines={1} style={styles.detail}>{detail}</Text>}
          <Text style={styles.time}>{timestamp}</Text>
        </View>
        {notificationPostId(item) && <View testID={`notification-post-preview-${item.id}`} accessible={false} style={styles.postPreview}>
          {preview?.thumbnailUrl && !previewFailed ? <Image
            source={{ uri: preview.thumbnailUrl }}
            resizeMode="cover"
            onError={() => setPreviewFailed(true)}
            style={styles.postPreviewImage}
          /> : preview?.kind === 'brief' ? <Text numberOfLines={3} style={styles.briefPreview}>{preview.excerpt}</Text>
            : preview?.kind === 'video' ? <Play size={18} color={palette.onSurfaceVariant} />
              : preview === null ? <FileText size={18} color={palette.onSurfaceVariant} /> : <ImageIcon size={18} color={palette.onSurfaceVariant} />}
        </View>}
        {item.unread && <View style={styles.redDot} />}
      </View>
    </TouchableRipple>
  </View>;
});

export default function NotificationScreen({ navigation }: any) {
  const { theme, paletteId } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const isFocused = useIsFocused();
  const [refreshing, setRefreshing] = useState(false);
  const lastMarkedUnreadKey = React.useRef<string | null>(null);
  const olderPagesMarkAttempted = React.useRef(false);
  const openingPostRef = React.useRef<string | null>(null);
  const focusedRef = React.useRef(isFocused);
  focusedRef.current = isFocused;
  const {
    currentUserId,
    markAllNotificationsRead,
    markNotificationRead,
    loadMoreNotifications,
    notificationHasMore,
    notificationError,
    notificationsInitialLoading,
    notificationsLoadingMore,
    reloadSocialData,
    notifications: liveNotifications,
    unreadNotificationCount,
  } = useAppData();

  const notifications = liveNotifications;
  const [postPreviews, setPostPreviews] = useState<Record<string, NotificationPostPreview | null>>({});
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);
  const [previewReloadKey, setPreviewReloadKey] = useState(0);
  const previewAttempts = React.useRef(new Set<string>());
  const previewMounted = React.useRef(true);
  const previewGeneration = React.useRef(0);
  useEffect(() => {
    previewGeneration.current += 1;
    previewAttempts.current.clear();
    setPostPreviews({});
    setVisibleIds(null);
  }, [currentUserId]);
  useEffect(() => {
    previewMounted.current = true;
    return () => { previewMounted.current = false; };
  }, []);
  const visiblePostKey = [...new Set((visibleIds === null ? notifications.slice(0, 12)
    : notifications.filter(item => visibleIds.includes(item.id)))
    .map(notificationPostId).filter((id): id is string => Boolean(id)))].sort().join('|');
  useEffect(() => {
    if (!isFocused || !visiblePostKey) return;
    const ids = visiblePostKey.split('|').filter(id => !previewAttempts.current.has(id));
    if (!ids.length) return;
    ids.forEach(id => previewAttempts.current.add(id));
    const generation = previewGeneration.current;
    loadNotificationPostPreviews(ids).then(previews => {
      if (!previewMounted.current || generation !== previewGeneration.current) return;
      const byId = new Map(previews.map(preview => [preview.postId, preview]));
      setPostPreviews(current => ({ ...current, ...Object.fromEntries(ids.map(id => [id, byId.get(id) ?? null])) }));
    }).catch(() => {
      if (generation === previewGeneration.current) ids.forEach(id => previewAttempts.current.delete(id));
    });
  }, [isFocused, previewReloadKey, visiblePostKey]);
  const onViewableItemsChanged = React.useRef(({ viewableItems }: { viewableItems: ViewToken<AppNotification>[] }) => {
    const ids = viewableItems.filter(token => token.isViewable).map(token => token.item.id);
    setVisibleIds(current => current?.join('|') === ids.join('|') ? current : ids);
  }).current;
  const previewViewability = React.useRef({ itemVisiblePercentThreshold: 10, minimumViewTime: 100 }).current;

  useFocusEffect(
    React.useCallback(() => {
      lastMarkedUnreadKey.current = null;
      olderPagesMarkAttempted.current = false;
      reloadSocialData().catch(() => undefined);
    }, [reloadSocialData]),
  );

  useEffect(() => {
    if (!isFocused || notificationsInitialLoading) return;
    const unreadKey = notifications.filter(item => item.unread).map(item => item.id).sort().join('|');
    if (unreadKey) {
      if (lastMarkedUnreadKey.current === unreadKey) return;
      lastMarkedUnreadKey.current = unreadKey;
      olderPagesMarkAttempted.current = true;
      markAllNotificationsRead();
      return;
    }
    // The current page may be entirely read while older pages still contain
    // unread rows. The server action scans all of this account's pages.
    if ((notificationHasMore || unreadNotificationCount > 0) && !olderPagesMarkAttempted.current) {
      olderPagesMarkAttempted.current = true;
      markAllNotificationsRead();
    }
  }, [isFocused, markAllNotificationsRead, notificationHasMore, notifications, notificationsInitialLoading, unreadNotificationCount]);

  const refreshNotifications = useCallback(async () => {
    previewGeneration.current += 1;
    previewAttempts.current.clear();
    setPreviewReloadKey(value => value + 1);
    lastMarkedUnreadKey.current = null;
    olderPagesMarkAttempted.current = false;
    setRefreshing(true);
    try {
      await reloadSocialData();
    } finally {
      setRefreshing(false);
    }
  }, [reloadSocialData]);

  const openNotification = useCallback(async (item: AppNotification) => {
    if (openingPostRef.current) return;
    openingPostRef.current = item.id;
    markNotificationRead(item.id);
    try { await openNotificationTarget(item, navigation, () => focusedRef.current); }
    finally { openingPostRef.current = null; }
  }, [markNotificationRead, navigation]);
  const renderNotification = useCallback(({ item, index }: { item: AppNotification; index: number }) => (
    <NotificationListItem
      item={item}
      preview={item.resourceId ? postPreviews[item.resourceId] : undefined}
      onOpen={openNotification}
      showSection={index === 0 || notifications[index - 1].section !== item.section}
      first={index === 0 || notifications[index - 1].section !== item.section}
      last={index === notifications.length - 1 || notifications[index + 1].section !== item.section}
    />
  ), [notifications, openNotification, postPreviews]);

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader backgroundColor={palette.background} onBack={() => navigation.goBack()} title="Notifications" />

      <FlatList
        data={notifications}
        extraData={postPreviews}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={previewViewability}
        keyExtractor={(item) => item.id}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        windowSize={7}
        onEndReached={() => {
          if (notificationHasMore) loadMoreNotifications().catch(() => undefined);
        }}
        onEndReachedThreshold={0.35}
        refreshControl={(
          <MaterialRefreshControl
            refreshing={refreshing}
            onRefresh={() => refreshNotifications().catch(() => undefined)}
          />
        )}
        contentContainerStyle={notifications.length ? styles.listContent : [styles.listContent, styles.emptyList]}
        ListFooterComponent={notificationsLoadingMore ? (
          <RoundupLoader size="small" style={styles.loadingMore} />
        ) : null}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            {notificationsInitialLoading ? (
              <>
                <ContentSkeleton variant="notifications" count={5} />
              </>
            ) : (
              <>
                {!notificationError && <NearbyEmptyCat activity="bell" />}
                <Text style={styles.emptyTitle}>
                  {notificationError ? 'Could not load notifications' : 'No notifications yet'}
                </Text>
                <Text style={styles.emptyText}>
                  {notificationError || 'Likes, comments, follows, and nearby friend alerts will appear here.'}
                </Text>
                {notificationError && (
                  <TouchableRipple accessibilityLabel="Retry loading notifications" accessibilityRole="button" style={styles.retryButton} onPress={() => reloadSocialData().catch(() => undefined)}>
                    <Text style={styles.retryText}>Try again</Text>
                  </TouchableRipple>
                )}
              </>
            )}
          </View>
        }
        renderItem={renderNotification}
              />


    </SafeAreaView>

  );

}
const createStyles = (palette: AppearanceColors, isDefault = false) => StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  groupRow: {
    backgroundColor: isDefault ? '#F3F3F3' : palette.surface,
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
    overflow: 'hidden',
  },
  firstRow: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    marginTop: 8,
  },
  lastRow: {
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
    borderBottomWidth: 0,
  },
  sectionTitle: {
    color: palette.onSurface,
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  item: {
    backgroundColor: isDefault ? '#F3F3F3' : palette.surface,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  itemContent: { alignItems: 'center', flexDirection: 'row' },
  avatarWrap: { height: 38, width: 38 },
  avatar: { borderRadius: 19, height: 38, width: 38 },

  content: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  postPreview: { alignItems: 'center', justifyContent: 'center', width: 44, height: 48, borderRadius: 8, overflow: 'hidden', backgroundColor: palette.elevation.level2, marginLeft: 10, flexShrink: 0 },
  postPreviewImage: { width: '100%', height: '100%' },
  briefPreview: { color: palette.onSurface, fontSize: 8, lineHeight: 11, padding: 4 },

  text: {
    color: palette.onSurface,
    fontSize: 14,
    lineHeight: 19,
  },

  name: {
    fontWeight: '700',
    color: palette.onSurface,
  },

  detail: {
    color: palette.onSurfaceVariant,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 2,
  },

  time: {
    marginTop: 2,
    color: palette.onSurfaceVariant,
    fontSize: 12,
  },

  redDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: palette.error,
    marginLeft: 8,
  },

  emptyList: {
    flexGrow: 1,
  },

  listContent: {
    paddingTop: 8,
    paddingBottom: 20,
  },

  loadingMore: {
    marginVertical: 18,
  },

  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    paddingHorizontal: 40,
  },

  emptyTitle: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: '700',
    color: palette.onSurface,
  },

  emptyText: {
    marginTop: 7,
    color: palette.onSurfaceVariant,
    fontSize: 14,
    lineHeight: 20,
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

  retryText: {
    color: palette.onPrimary,
    fontSize: 14,
    fontWeight: '700',
  },

});
