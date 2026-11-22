import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, PermissionsAndroid, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './AppText';
import { CameraRoll, type PhotoIdentifier } from '@react-native-camera-roll/camera-roll';
import { createThumbnail } from 'react-native-create-thumbnail';
import { Check, Images, Play } from 'lucide-react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import type { Asset } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import NearbyEmptyCat from './NearbyEmptyCat';
import { thumbnailInputUri } from '../utils/mediaFileUri';

type Filter = 'All' | 'Photos' | 'Videos';
type GalleryItem = { id: string; asset: Asset; isVideo: boolean };

type Props = {
  visible: boolean;
  onClose: () => void;
  onContinue: (assets: Asset[]) => void;
  onUseSystemPicker: () => void;
  videoOnly?: boolean;
  photoOnly?: boolean;
  maxSelection?: number;
  actionLabel?: string;
};

const PAGE_SIZE = 54;
const thumbnailCache = new Map<string, string>();
const thumbnailPending = new Map<string, Promise<string>>();
const thumbnailQueue: Array<() => void> = [];
let thumbnailsRunning = 0;

function runThumbnailQueue() {
  while (thumbnailsRunning < 2 && thumbnailQueue.length) {
    const task = thumbnailQueue.shift();
    if (!task) break;
    thumbnailsRunning += 1;
    task();
  }
}

function loadVideoThumbnail(item: GalleryItem) {
  const cached = thumbnailCache.get(item.id);
  if (cached) return Promise.resolve(cached);
  const pending = thumbnailPending.get(item.id);
  if (pending) return pending;
  const promise = new Promise<string>((resolve, reject) => {
    thumbnailQueue.push(() => {
      const assetUri = item.asset.uri || '';
      const thumbnail = Platform.OS === 'ios' && assetUri.startsWith('ph://')
        ? CameraRoll.getPhotoThumbnail(assetUri.slice(5), {
          allowNetworkAccess: true,
          targetSize: { width: 240, height: 240 },
          quality: 0.7,
        }).then(result => `data:image/jpeg;base64,${result.thumbnailBase64}`)
        : createThumbnail({
          url: thumbnailInputUri(assetUri, Platform.OS),
          timeStamp: 1000,
          maxWidth: 240,
          maxHeight: 240,
          cacheName: `roundup-${item.id.replace(/[^A-Za-z0-9]/g, '').slice(-45)}`,
        }).then(result => result.path.startsWith('file://') ? result.path : `file://${result.path}`);
      thumbnail.then(uri => {
        thumbnailCache.set(item.id, uri);
        if (thumbnailCache.size > 120) thumbnailCache.delete(thumbnailCache.keys().next().value as string);
        resolve(uri);
      }).catch(reject).finally(() => {
        thumbnailPending.delete(item.id);
        thumbnailsRunning -= 1;
        runThumbnailQueue();
      });
    });
    runThumbnailQueue();
  });
  thumbnailPending.set(item.id, promise);
  return promise;
}

async function requestGalleryPermission(videoOnly: boolean, photoOnly: boolean) {
  if (Platform.OS !== 'android') return true;
  const permissions = Platform.Version >= 33
    ? videoOnly
      ? [PermissionsAndroid.PERMISSIONS.READ_MEDIA_VIDEO]
    : photoOnly
      ? [PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES]
      : [PermissionsAndroid.PERMISSIONS.READ_MEDIA_IMAGES, PermissionsAndroid.PERMISSIONS.READ_MEDIA_VIDEO]
    : [PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE];
  if (Platform.Version >= 34) permissions.push(PermissionsAndroid.PERMISSIONS.READ_MEDIA_VISUAL_USER_SELECTED);
  const checked = await Promise.all(permissions.map(permission => PermissionsAndroid.check(permission)));
  if (checked.some(Boolean)) return true;
  const result = await PermissionsAndroid.requestMultiple(permissions);
  return permissions.some(permission => result[permission] === PermissionsAndroid.RESULTS.GRANTED);
}

function toGalleryItem(photo: PhotoIdentifier): GalleryItem | null {
  const image = photo.node.image;
  if (!image.uri) return null;
  const isVideo = photo.node.type.startsWith('video/') || image.playableDuration > 0;
  return {
    id: photo.node.id,
    isVideo,
    asset: {
      uri: image.uri,
      type: photo.node.type,
      fileName: image.filename || undefined,
      fileSize: image.fileSize || undefined,
      duration: isVideo ? image.playableDuration : undefined,
      width: image.width,
      height: image.height,
    },
  };
}

function VideoThumbnail({ item }: { item: GalleryItem }) {
  const { theme } = useAppearance();
  const styles = React.useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [thumbnail, setThumbnail] = useState(thumbnailCache.get(item.id));
  useEffect(() => {
    if (thumbnail || !item.asset.uri) return;
    let active = true;
    loadVideoThumbnail(item).then(uri => { if (active) setThumbnail(uri); }).catch(() => undefined);
    return () => { active = false; };
  }, [item, thumbnail]);
  return thumbnail ? <Image source={{ uri: thumbnail }} resizeMode="cover" style={StyleSheet.absoluteFill} /> : <View style={[StyleSheet.absoluteFill, styles.videoFallback]} />;
}

export default function MediaPickerSheet({ visible, onClose, onContinue, onUseSystemPicker, videoOnly = false, photoOnly = false, maxSelection = 1, actionLabel = 'Next' }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [filter, setFilter] = useState<Filter>(videoOnly ? 'Videos' : photoOnly ? 'Photos' : 'All');
  const [access, setAccess] = useState<'checking' | 'granted' | 'unavailable'>('checking');
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [selected, setSelected] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const requestGeneration = useRef(0);
  const pageLock = useRef(false);
  const closing = useRef(false);
  const tileSize = (width - 40) / 3;
  const sheetDragY = useSharedValue(height);
  const backdropOpacity = useSharedValue(0);
  const listAtTop = useSharedValue(true);
  const handleGalleryScroll = useAnimatedScrollHandler(event => {
    listAtTop.value = event.contentOffset.y <= 2;
  });
  const dragStartedAtTop = useSharedValue(false);
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetDragY.value }] }));
  const dimStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }));
  const dismissSheet = useCallback((afterClose: () => void = onClose) => {
    if (closing.current) return;
    closing.current = true;
    backdropOpacity.value = withTiming(0, { duration: 170 });
    sheetDragY.value = withTiming(height, { duration: 190 }, finished => {
      if (finished) runOnJS(afterClose)();
    });
  }, [backdropOpacity, height, onClose, sheetDragY]);
  const pullDownToClose = Gesture.Pan()
    .activeOffsetY(10)
    .failOffsetX([-24, 24])
    .onBegin(() => { dragStartedAtTop.value = listAtTop.value; })
    .onUpdate(event => {
      if (dragStartedAtTop.value) sheetDragY.value = Math.max(0, event.translationY);
    })
    .onEnd(event => {
      const shouldClose = dragStartedAtTop.value && (event.translationY > 48 || (event.translationY > 20 && event.velocityY > 700));
      if (shouldClose) runOnJS(dismissSheet)();
      else sheetDragY.value = withSpring(0, { damping: 24, stiffness: 280 });
    })
    .onFinalize((_event, success) => {
      if (!success) sheetDragY.value = withSpring(0, { damping: 24, stiffness: 280 });
    });
  const listGesture = Gesture.Native().simultaneousWithExternalGesture(pullDownToClose);
  pullDownToClose.simultaneousWithExternalGesture(listGesture);

  useEffect(() => {
    if (!visible) return;
    closing.current = false;
    sheetDragY.value = height;
    backdropOpacity.value = 0;
    const frame = requestAnimationFrame(() => {
      sheetDragY.value = withTiming(0, { duration: 220 });
      backdropOpacity.value = withTiming(1, { duration: 180 });
    });
    return () => cancelAnimationFrame(frame);
  }, [backdropOpacity, height, sheetDragY, visible]);

  useEffect(() => {
    if (!visible) return;
    listAtTop.value = true;
    let active = true;
    setFilter(videoOnly ? 'Videos' : photoOnly ? 'Photos' : 'All');
    setSelected([]);
    setAccess('checking');
    requestGalleryPermission(videoOnly, photoOnly)
      .then(granted => { if (active) setAccess(granted ? 'granted' : 'unavailable'); })
      .catch(() => { if (active) setAccess('unavailable'); });
    return () => { active = false; requestGeneration.current += 1; };
  }, [visible, videoOnly, photoOnly, listAtTop]);

  useEffect(() => {
    if (!visible || access !== 'granted') return;
    const generation = ++requestGeneration.current;
    pageLock.current = true;
    listAtTop.value = true;
    setItems([]);
    setCursor(undefined);
    setLoading(true);
    CameraRoll.getPhotos({ first: PAGE_SIZE, assetType: filter, include: ['filename', 'playableDuration'] })
      .then(page => {
        if (generation !== requestGeneration.current) return;
        setItems(page.edges.map(toGalleryItem).filter((item): item is GalleryItem => Boolean(item)));
        setCursor(page.page_info.has_next_page ? page.page_info.end_cursor : undefined);
      })
      .catch(() => { if (generation === requestGeneration.current) setAccess('unavailable'); })
      .finally(() => {
        if (generation === requestGeneration.current) {
          pageLock.current = false;
          setLoading(false);
        }
      });
  }, [access, filter, visible, listAtTop]);

  const loadMore = useCallback(async () => {
    if (!visible || !cursor || pageLock.current || access !== 'granted') return;
    pageLock.current = true;
    setLoadingMore(true);
    const generation = requestGeneration.current;
    try {
      const page = await CameraRoll.getPhotos({ first: PAGE_SIZE, after: cursor, assetType: filter, include: ['filename', 'playableDuration'] });
      if (generation !== requestGeneration.current) return;
      setItems(current => {
        const known = new Set(current.map(item => item.id));
        return [...current, ...page.edges.map(toGalleryItem).filter((item): item is GalleryItem => Boolean(item) && !known.has(item!.id))];
      });
      setCursor(page.page_info.has_next_page ? page.page_info.end_cursor : undefined);
    } catch {
      if (generation === requestGeneration.current) setCursor(undefined);
    } finally {
      if (generation === requestGeneration.current) {
        pageLock.current = false;
        setLoadingMore(false);
      }
    }
  }, [access, cursor, filter, visible]);

  const toggleSelected = (item: GalleryItem) => {
    setSelected(current => {
      if (current.some(picked => picked.id === item.id)) return current.filter(picked => picked.id !== item.id);
      if (Number.isFinite(maxSelection) && current.length >= maxSelection) {
        Alert.alert('Selection limit', maxSelection === 1 ? 'Choose one photo or video.' : `You can choose up to ${maxSelection} items.`);
        return current;
      }
      return [...current, item];
    });
  };

  return <Modal animationType="none" onRequestClose={() => dismissSheet()} statusBarTranslucent transparent visible={visible}>
    <GestureHandlerRootView style={styles.modalRoot}>
    <View style={styles.backdrop}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.dim, dimStyle]} />
      <Pressable accessibilityLabel="Close gallery" accessibilityRole="button" onPress={() => dismissSheet()} style={StyleSheet.absoluteFill} />
      <GestureDetector gesture={pullDownToClose}>
      <Animated.View style={[styles.sheet, sheetStyle, { paddingBottom: Math.max(10, insets.bottom + 4) }]}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text style={styles.title}>Recent</Text>
        </View>
        {!videoOnly && !photoOnly && <View style={styles.tabs}>{(['All', 'Photos', 'Videos'] as const).map(tab =>
          <Pressable key={tab} accessibilityRole="tab" accessibilityState={{ selected: filter === tab }} onPress={() => setFilter(tab)} style={[styles.tab, filter === tab && styles.activeTab]}>
            <Text style={[styles.tabText, filter === tab && styles.activeTabText]}>{tab}</Text>
          </Pressable>)}</View>}
        {access === 'unavailable' ? <View style={styles.messageArea}>
          <Images color={palette.onSurfaceVariant} size={36} />
          <Text style={styles.messageTitle}>Gallery access unavailable</Text>
          <Text style={styles.messageBody}>You can still choose media with your phone's photo picker.</Text>
          <Pressable accessibilityRole="button" onPress={() => dismissSheet(onUseSystemPicker)} style={styles.fallbackButton}><Text style={styles.fallbackText}>Open device gallery</Text></Pressable>
        </View> : access === 'checking' || loading ? <View style={styles.messageArea}><ActivityIndicator color={palette.onSurface} size="large" /></View>
          : <GestureDetector gesture={listGesture}><Animated.FlatList
            data={items}
            keyExtractor={item => item.id}
            numColumns={3}
            contentContainerStyle={styles.grid}
            onEndReached={loadMore}
            onEndReachedThreshold={0.4}
            scrollEventThrottle={16}
            onScroll={handleGalleryScroll}
            initialNumToRender={18}
            maxToRenderPerBatch={18}
            windowSize={5}
            ListEmptyComponent={<View style={styles.messageArea}><NearbyEmptyCat activity="camera" compact /><Text style={styles.messageBody}>No media found here.</Text><Pressable accessibilityRole="button" onPress={() => dismissSheet(onUseSystemPicker)}><Text style={styles.fallbackText}>Open device gallery</Text></Pressable></View>}
            ListFooterComponent={loadingMore ? <ActivityIndicator color={palette.onSurface} style={styles.listLoader} /> : null}
            renderItem={({ item }) => {
              const order = selected.findIndex(picked => picked.id === item.id);
              return <Pressable accessibilityRole="button" accessibilityLabel={`${item.isVideo ? 'Video' : 'Photo'}${order >= 0 ? ` selected ${order + 1}` : ''}`} onPress={() => toggleSelected(item)} style={[styles.tile, { height: tileSize, width: tileSize }]}>
                {item.isVideo ? <VideoThumbnail item={item} /> : <Image source={{ uri: item.asset.uri }} resizeMode="cover" style={StyleSheet.absoluteFill} />}
                {item.isVideo && <View style={styles.videoBadge}><Play color="#FFFFFF" fill="#FFFFFF" size={12} /><Text style={styles.duration}>{Math.floor((item.asset.duration || 0) / 60)}:{String(Math.floor((item.asset.duration || 0) % 60)).padStart(2, '0')}</Text></View>}
                <View style={[styles.selectionCircle, order >= 0 && styles.selectionCircleActive]}>{order >= 0 ? maxSelection === 1 ? <Check color="#FFFFFF" size={14} /> : <Text style={styles.selectionNumber}>{order + 1}</Text> : null}</View>
              </Pressable>;
            }}
          /></GestureDetector>}
        <View style={styles.footer}>
          <Text style={styles.selectionLabel}>{selected.length ? `${selected.length} selected` : photoOnly ? 'Select a photo' : 'Select photo or video'}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`${actionLabel} with selected media`} accessibilityState={{ disabled: !selected.length }} disabled={!selected.length} onPress={() => {
            const assets = selected.map(item => item.asset);
            dismissSheet(() => onContinue(assets));
          }} style={[styles.continueButton, !selected.length && styles.continueDisabled]}>
            <Text style={[styles.continueText, !selected.length && styles.continueDisabledText]}>{actionLabel}</Text>
          </Pressable>
        </View>
      </Animated.View>
      </GestureDetector>
    </View>
    </GestureHandlerRootView>
  </Modal>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  modalRoot: { flex: 1 },
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  dim: { backgroundColor: 'rgba(19, 21, 25, 0.35)' },
  sheet: { backgroundColor: palette.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, height: '87%', overflow: 'hidden' },
  handle: { alignSelf: 'center', backgroundColor: palette.outlineVariant, borderRadius: 3, height: 4, marginTop: 10, width: 34 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'center', paddingHorizontal: 20, paddingTop: 15 },
  title: { color: palette.onSurface, fontSize: 21, fontWeight: '700' },
  tabs: { flexDirection: 'row', gap: 7, paddingHorizontal: 17, paddingVertical: 14 },
  tab: { alignItems: 'center', borderRadius: 18, minWidth: 70, paddingHorizontal: 13, paddingVertical: 8 },
  activeTab: { backgroundColor: palette.secondaryContainer },
  tabText: { color: palette.onSurfaceVariant, fontSize: 14, fontWeight: '600' },
  activeTabText: { color: palette.onSecondaryContainer },
  grid: { paddingHorizontal: 17 },
  tile: { backgroundColor: palette.surfaceVariant, margin: 1, overflow: 'hidden' },
  videoFallback: { backgroundColor: palette.inverseSurface },
  videoBadge: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 5, bottom: 6, flexDirection: 'row', gap: 4, paddingHorizontal: 5, paddingVertical: 3, position: 'absolute', right: 6 },
  duration: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  selectionCircle: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.25)', borderColor: '#FFFFFF', borderRadius: 11, borderWidth: 1.5, height: 22, justifyContent: 'center', position: 'absolute', right: 7, top: 7, width: 22 },
  selectionCircleActive: { backgroundColor: palette.primary, borderColor: '#FFFFFF' },
  selectionNumber: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  messageArea: { alignItems: 'center', flex: 1, justifyContent: 'center', paddingHorizontal: 30 },
  messageTitle: { color: palette.onSurface, fontSize: 18, fontWeight: '700', marginTop: 12 },
  messageBody: { color: palette.onSurfaceVariant, fontSize: 14, marginTop: 8, textAlign: 'center' },
  fallbackButton: { backgroundColor: palette.secondaryContainer, borderRadius: 20, marginTop: 18, paddingHorizontal: 20, paddingVertical: 11 },
  fallbackText: { color: palette.onSecondaryContainer, fontSize: 14, fontWeight: '700', marginTop: 8 },
  listLoader: { padding: 14 },
  footer: { alignItems: 'center', borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', minHeight: 62, paddingHorizontal: 20 },
  selectionLabel: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '600' },
  continueButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 20, minWidth: 88, paddingHorizontal: 19, paddingVertical: 10 },
  continueDisabled: { backgroundColor: palette.surfaceVariant },
  continueText: { color: palette.onPrimary, fontSize: 15, fontWeight: '700' },
  continueDisabledText: { color: palette.onSurfaceVariant },
});
