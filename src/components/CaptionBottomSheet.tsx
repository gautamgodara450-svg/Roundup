import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Alert, FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, TouchableOpacity, useWindowDimensions, View, Image } from 'react-native';
import { Text, TextInput } from './AppText';

import {
  SafeAreaView,
} from 'react-native-safe-area-context';
import RoundupLoader from './RoundupLoader';
import NearbyEmptyCat from './NearbyEmptyCat';
import PostPhotoCropPreview from './PostPhotoCropPreview';
import { centeredPhotoFrame, type PhotoFraming } from '../utils/photoFraming';

import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Eye,
  Heart,
  ImagePlus,
  MapPin,
  MessageCircle,
  Pencil,
  Search,
  Send,
  SlidersHorizontal,
  ThumbsDown,
  UserRoundPlus,
  X,
} from 'lucide-react-native';
import DraggableFlatList, { type RenderItemParams } from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Video, { type VideoRef } from 'react-native-video';
import CatAvatar from './CatAvatar';
import { useAppConnections, useAppProfile } from '../context/AppDataContext';
import { searchProfiles, type AppwriteProfileRow } from '../services/appwriteSocial';
import { listBlockedUserIds } from '../services/appwriteSafety';
import { subscribeToProfileRows } from '../services/appwriteRealtime';
import LocationPicker from './LocationPicker';
import type { SelectedPlace } from '../services/appwriteLocations';
import VideoTextOverlay from './VideoTextOverlay';
import { roundupDarkTheme } from '../theme/material3';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import Colors from '../theme/colors';
import { feedPhotoFrameHeight } from '../utils/feedPhotoFrame';
import { indexAfterMediaReorder } from '../utils/mediaReorder';
import { getVideoPreviewThumbnail } from '../services/videoPreviewThumbnail';
import useReducedMotion from '../hooks/useReducedMotion';
import MotionPressable from './MotionPressable';
import RoundupSwitch from './RoundupSwitch';

const darkPalette = roundupDarkTheme.colors;

type SelectedMedia = { uri: string; type?: string; width?: number; height?: number };
type BriefPostSettings = {
  comments: boolean;
  nowFeed: boolean;
  dislikeCount: boolean;
  likeCount: boolean;
  saveCount: boolean;
  shareCount: boolean;
  viewCount: boolean;
};

type Props = {
  visible: boolean;
  image: string;
  media?: SelectedMedia[];
  videoMuted?: boolean;
  videoOverlayText?: string;
  videoRate?: number;
  videoTrimEnd?: number;
  videoTrimStart?: number;
  textOnly?: boolean;

  onClose: () => void;
  onAddMedia?: () => void;
  onAddAnotherMedia?: () => void;
  onCreateVid?: () => void;
  location?: SelectedPlace;
  onSelectLocation?: (location: SelectedPlace) => void;
  onRemoveLocation?: () => void;
  onRemoveMedia?: (index: number) => void;
  onReorderMedia?: (from: number, to: number) => void;
  onPost: (data: {
    caption: string;
    cropFrameAspect?: number;
    cropOffsets?: number[];
    cropFrames?: PhotoFraming[];
    mediaFit?: 'contain' | 'cover';
    taggedUserIds?: string[];
    title?: string;
    interactionSettings?: BriefPostSettings;
  }) => Promise<void> | void;
};

function TrimmedPreviewVideo({
  muted,
  paused,
  posterUri,
  rate,
  trimEnd,
  trimStart,
  uri,
}: {
  muted: boolean;
  paused: boolean;
  posterUri?: string;
  rate: number;
  trimEnd: number;
  trimStart: number;
  uri: string;
}) {
  const { theme } = useAppearance();
  const styles = React.useMemo(() => createStyles(theme.colors), [theme.colors]);
  const videoRef = useRef<VideoRef>(null);
  return (
    <Video
      muted={muted}
      paused={paused}
      playInBackground={false}
      playWhenInactive={false}
      poster={posterUri ? { source: { uri: posterUri }, resizeMode: 'contain' } : undefined}
      rate={rate}
      repeat
      resizeMode="contain"
      source={{ uri }}
      style={styles.largeVideoPreview}
      ref={videoRef}
      onLoad={() => {
        if (trimStart > 0) videoRef.current?.seek(trimStart);
      }}
      onProgress={event => {
        if (trimEnd > trimStart && event.currentTime >= trimEnd) videoRef.current?.seek(trimStart);
      }}
    />
  );
}

function CaptionBottomSheet({
  visible,
  media = [],
  videoMuted = false,
  videoOverlayText = '',
  videoRate = 1,
  videoTrimEnd = 0,
  videoTrimStart = 0,
  textOnly = false,
  onClose,
  onAddMedia,
  onAddAnotherMedia,
  onCreateVid,
  location,
  onSelectLocation,
  onRemoveLocation,
  onRemoveMedia,
  onReorderMedia,
  onPost,
}: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const { connections } = useAppConnections();
  const { profile } = useAppProfile();
  const { width: screenWidth } = useWindowDimensions();
  const reduceMotion = useReducedMotion();

  const [caption, setCaption] =
    useState('');
  const [title, setTitle] = useState('');
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [photoFrames, setPhotoFrames] = useState<Record<string, PhotoFraming>>({});
  const [editingPhotoUri, setEditingPhotoUri] = useState<string>();
  const [videoThumbnails, setVideoThumbnails] = useState<Record<string, string>>({});
  const [tagPickerVisible, setTagPickerVisible] = useState(false);
  const [locationPickerVisible, setLocationPickerVisible] = useState(false);
  const [tagSearch, setTagSearch] = useState('');
  const [tagSearchResults, setTagSearchResults] = useState<AppwriteProfileRow[]>([]);
  const [tagSearchLoading, setTagSearchLoading] = useState(false);
  const [tagSafetyLoading, setTagSafetyLoading] = useState(false);
  const [tagSafetyFailed, setTagSafetyFailed] = useState(false);
  const [tagSafetyRetry, setTagSafetyRetry] = useState(0);
  const [hiddenUserIds, setHiddenUserIds] = useState<Set<string>>(() => new Set());
  const [taggedPeople, setTaggedPeople] = useState<Array<{ id: string; image: string; name: string; username: string }>>([]);
  const [managePostVisible, setManagePostVisible] = useState(false);
  const [briefSettings, setBriefSettings] = useState<BriefPostSettings>({
    comments: true,
    nowFeed: true,
    dislikeCount: true,
    likeCount: true,
    saveCount: true,
    shareCount: true,
    viewCount: true,
  });

  const [loading, setLoading] =
    useState(false);

  useEffect(() => {
    if (!visible) {
      setCaption('');
      setTitle('');
      setActiveMediaIndex(0);
      setEditingPhotoUri(undefined);
      setVideoThumbnails({});
      setTagPickerVisible(false);
      setLocationPickerVisible(false);
      setTagSearch('');
      setTagSearchResults([]);
      setTaggedPeople([]);
      setHiddenUserIds(new Set());
      setTagSafetyFailed(false);
      setTagSafetyRetry(0);
      setManagePostVisible(false);
      setBriefSettings({ comments: true, nowFeed: true, dislikeCount: true, likeCount: true, saveCount: true, shareCount: true, viewCount: true });

      setLoading(false);

    }

  }, [visible]);

  useEffect(() => {
    if (!media.length) setPhotoFrames({});
  }, [media.length]);

  useEffect(() => {
    setActiveMediaIndex(current => Math.min(current, Math.max(0, media.length - 1)));
  }, [media.length]);

  useEffect(() => {
    if (editingPhotoUri && media[activeMediaIndex]?.uri !== editingPhotoUri) {
      setEditingPhotoUri(undefined);
    }
  }, [activeMediaIndex, editingPhotoUri, media]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    media.filter(item => item.type?.startsWith('video/')).forEach(item => {
      getVideoPreviewThumbnail(item.uri).then(uri => {
        if (active) setVideoThumbnails(current => current[item.uri] === uri ? current : { ...current, [item.uri]: uri });
      }).catch(() => undefined);
    });
    return () => { active = false; };
  }, [media, visible]);

  const articleMode = Boolean(title.trim());
  const isMediaPost = media.length > 0;
  const previewPhoto = media.find(item => !item.type?.startsWith('video/'));
  const mediaPreviewHeight = previewPhoto
    ? feedPhotoFrameHeight(screenWidth, previewPhoto.width, previewPhoto.height)
    : 330;
  const locationAdded = Boolean(location);

  const handlePost =
    useCallback(async () => {

      if (loading || (!title.trim() && !caption.trim() && !media.length)) {
        return;
      }

      try {

        setLoading(true);

        await onPost({

          caption: caption.trim(),
          cropFrameAspect: isMediaPost ? screenWidth / mediaPreviewHeight : undefined,
          cropOffsets: media.map(item => photoFrames[item.uri]?.focusY ?? 0.5),
          cropFrames: media.map(item => photoFrames[item.uri] ?? centeredPhotoFrame),
          mediaFit: isMediaPost ? 'cover' : undefined,
          taggedUserIds: taggedPeople.map(person => person.id),
          title: title.trim() || undefined,
          interactionSettings: (textOnly || isMediaPost) ? briefSettings : undefined,
        });

        setCaption('');

      } catch (error) {

        Alert.alert(
          'Post not shared',
          error instanceof Error ? error.message : 'Check your connection and try again.',
        );

      } finally {

        setLoading(false);

      }

    }, [
      loading,
      caption,
      isMediaPost,
      mediaPreviewHeight,
      media,
      photoFrames,
      taggedPeople,
      title,
      textOnly,
      briefSettings,
      onPost,
      screenWidth,
  ]);

  const wordsIn = (value: string) => value.trim().match(/\S+/g) ?? [];
  const textPostMode = !isMediaPost && (articleMode || Boolean(caption.trim()));
  const articleWordCount = wordsIn(caption).length;
  const cannotPost = !title.trim() && !caption.trim() && !media.length;
  const closeTagPicker = () => {
    Keyboard.dismiss();
    setTagPickerVisible(false);
  };
  const closeLocationPicker = () => {
    Keyboard.dismiss();
    setLocationPickerVisible(false);
  };
  const requestClose = () => {
    if (editingPhotoUri) { setEditingPhotoUri(undefined); return; }
    if (locationPickerVisible) { closeLocationPicker(); return; }
    if (tagPickerVisible) { closeTagPicker(); return; }
    if (!loading) onClose();
  };
  const updateTitle = (value: string) => {
    setTitle(value.slice(0, 50));
  };
  const updateCaption = (value: string) => {
    if (!articleMode) {
      setCaption(value);
      return;
    }
    const words = wordsIn(value);
    setCaption(words.length <= 250 ? value : words.slice(0, 250).join(' '));
  };
  const updateBriefSetting = (key: keyof BriefPostSettings, value: boolean) => {
    setBriefSettings(current => ({ ...current, [key]: value }));
  };
  useEffect(() => {
    if (!tagPickerVisible || !tagSearch.trim()) {
      setTagSearchResults([]);
      setTagSearchLoading(false);
      return;
    }
    let cancelled = false;
    setTagSearchLoading(true);
    const timer = setTimeout(() => {
      searchProfiles(tagSearch.trim())
        .then(results => { if (!cancelled) setTagSearchResults(results); })
        .catch(() => { if (!cancelled) setTagSearchResults([]); })
        .finally(() => { if (!cancelled) setTagSearchLoading(false); });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [tagPickerVisible, tagSearch]);

  const liveTagProfileIds = useMemo(() => Array.from(new Set([
    ...tagSearchResults.map(person => person.$id),
    ...taggedPeople.map(person => person.id),
  ])).slice(0, 40).sort().join('|'), [tagSearchResults, taggedPeople]);

  useEffect(() => {
    if (!tagPickerVisible || !liveTagProfileIds) return;
    return subscribeToProfileRows(liveTagProfileIds.split('|'), incoming => {
      setTagSearchResults(current => current.map(person => person.$id === incoming.$id
        ? { ...person, ...incoming }
        : person));
      setTaggedPeople(current => current.map(person => person.id === incoming.$id ? {
        ...person,
        image: incoming.avatarUrl ?? person.image,
        name: incoming.name || incoming.username || person.name,
        username: incoming.username ? `@${incoming.username.replace(/^@/, '')}` : person.username,
      } : person));
    });
  }, [liveTagProfileIds, tagPickerVisible]);

  useEffect(() => {
    if (!tagPickerVisible) return;
    let cancelled = false;
    setTagSafetyLoading(true);
    setTagSafetyFailed(false);
    listBlockedUserIds()
      .then(ids => {
        if (cancelled) return;
        setHiddenUserIds(ids);
        setTaggedPeople(current => current.filter(person => !ids.has(person.id)));
      })
      .catch(() => {
        if (!cancelled) setTagSafetyFailed(true);
      })
      .finally(() => {
        if (!cancelled) setTagSafetyLoading(false);
      });
    return () => { cancelled = true; };
  }, [tagPickerVisible, tagSafetyRetry]);

  const tagOptions = useMemo(() => {
    if (tagSafetyLoading || tagSafetyFailed) return [];
    const source = tagSearch.trim()
      ? tagSearchResults.map(person => ({
        id: person.$id,
        image: person.avatarUrl || '',
        name: person.name || person.username || 'Roundup member',
        username: `@${person.username || 'roundup'}`,
      }))
      : connections.map(person => ({
        id: person.id,
        image: person.image,
        name: person.name,
        username: person.username,
      }));
    const ownUsername = profile.username.replace(/^@/, '').toLowerCase();
    return source.filter((person, index) =>
      source.findIndex(item => item.id === person.id) === index &&
      !hiddenUserIds.has(person.id) &&
      (!ownUsername || person.username.replace(/^@/, '').toLowerCase() !== ownUsername),
    );
  }, [connections, hiddenUserIds, profile.username, tagSafetyFailed, tagSafetyLoading, tagSearch, tagSearchResults]);
  const toggleTaggedPerson = useCallback((person: { id: string; image: string; name: string; username: string }) => {
    setTaggedPeople(current => current.some(item => item.id === person.id)
      ? current.filter(item => item.id !== person.id)
      : [...current, person].slice(0, 20));
  }, []);
  const mediaPagerRef = useRef<ScrollView>(null);
  const [reorderingMedia, setReorderingMedia] = useState(false);
  const mediaKeysRef = useRef(new WeakMap<SelectedMedia, string>());
  const nextMediaKeyRef = useRef(0);
  const mediaKey = useCallback((item: SelectedMedia) => {
    let key = mediaKeysRef.current.get(item);
    if (!key) {
      key = `media-${++nextMediaKeyRef.current}`;
      mediaKeysRef.current.set(item, key);
    }
    return key;
  }, []);
  const selectThumbnail = useCallback((index: number) => {
    setActiveMediaIndex(index);
    mediaPagerRef.current?.scrollTo({ animated: true, x: screenWidth * index });
  }, [screenWidth]);
  const handleThumbnailReorder = useCallback(({ from, to }: { from: number; to: number }) => {
    setReorderingMedia(false);
    onReorderMedia?.(from, to);
    const next = indexAfterMediaReorder(activeMediaIndex, from, to);
    setActiveMediaIndex(next);
    requestAnimationFrame(() => mediaPagerRef.current?.scrollTo({ animated: false, x: screenWidth * next }));
  }, [activeMediaIndex, onReorderMedia, screenWidth]);
  const renderThumbnail = useCallback(({ item, drag, isActive, getIndex }: RenderItemParams<SelectedMedia>) => {
    const index = getIndex() ?? 0;
    return (
      <View style={[styles.previewItem, activeMediaIndex === index && styles.activePreviewItem, isActive && styles.draggingPreviewItem]}>
        <TouchableOpacity
          activeOpacity={0.86}
          delayLongPress={140}
          onLongPress={drag}
          onPress={() => selectThumbnail(index)}
          style={styles.thumbnailPressTarget}>
          {item.type?.startsWith('video/') ? videoThumbnails[item.uri] ? (
            <View style={styles.videoThumbnailPlaceholder}>
              <Image source={{ uri: videoThumbnails[item.uri] }} style={styles.previewImage} />
              <View style={styles.videoThumbnailIcon}><Clapperboard color="#FFFFFF" size={17} /></View>
            </View>
          ) : (
            <View style={styles.videoThumbnailPlaceholder}>
              <Clapperboard color="#FFFFFF" size={24} />
              <Text style={styles.videoThumbnailText}>Video</Text>
            </View>
          ) : (
            <Image source={{ uri: item.uri }} style={styles.previewImage} />
          )}
        </TouchableOpacity>
        <TouchableOpacity
          accessibilityLabel="Remove selected media"
          accessibilityRole="button"
          disabled={loading}
          hitSlop={8}
          onPress={() => onRemoveMedia?.(index)}
          style={styles.removeMediaButton}>
          <X size={13} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
    );
  }, [activeMediaIndex, loading, onRemoveMedia, selectThumbnail, styles, videoThumbnails]);

  const captionField = (
    <View style={[styles.captionContainer, isMediaPost && styles.mediaCaptionContainer]}>
      <TextInput
        accessibilityLabel={isMediaPost ? 'Post caption' : articleMode ? 'Article body' : 'Brief post text'}
        value={caption}
        onChangeText={updateCaption}
        editable={!loading}
        placeholder={isMediaPost ? 'Write a caption...' : articleMode ? 'Write your article...' : "What's new?"}
        placeholderTextColor={palette.onSurfaceVariant}
        multiline
        maxLength={articleMode ? 5000 : 500}
        textAlignVertical="top"
        style={[styles.caption, isMediaPost && styles.mediaCaption]}
      />
      <Text style={styles.counter}>
        {articleMode ? `${articleWordCount}/250 (words)` : `${caption.length}/500`}
      </Text>
    </View>
  );

  return (

    <Modal
      visible={visible}
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={requestClose}>

      <GestureHandlerRootView style={{ flex: 1 }} unstable_forceActive>
      <SafeAreaView
        accessibilityViewIsModal
        style={styles.container}>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={
            Platform.OS === 'ios'
              ? 'padding'
              : 'height'
          }>

          <View style={styles.composerContent}>
            <View style={styles.header}>

              <MotionPressable
                accessibilityLabel="Close post composer"
                accessibilityRole="button"
                accessibilityState={{ disabled: loading }}
                disabled={loading}
                onPress={requestClose}>

                <ArrowLeft
                  size={24}
                  color={palette.onSurface}
                />

              </MotionPressable>

              <Text style={styles.title}>
                New Post
              </Text>

              <MotionPressable
                accessibilityLabel={loading ? 'Posting' : 'Publish post'}
                accessibilityRole="button"
                accessibilityState={{ busy: loading, disabled: loading || cannotPost }}
                disabled={
                  loading ||
                  cannotPost
                }
                onPress={handlePost}>

                  <Text
                    style={[
                      styles.post,
                      {
                        opacity: 1,
                      },
                    ]}>

                    Post

                  </Text>

              </MotionPressable>

            </View>

            <ScrollView
              scrollEnabled={!reorderingMedia && !editingPhotoUri}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingBottom: 24,
              }}>

              {!isMediaPost && <>
              <View style={styles.writerRow}>
                {profile.avatar ? (
                  <Image source={{ uri: profile.avatar }} style={styles.writerAvatar} />
                ) : (
                  <CatAvatar seed={profile.username || profile.name} size={42} />
                )}
                <View style={styles.writerCopy}>
                  <Text style={styles.writerName}>{profile.name || profile.username || 'You'}</Text>
                </View>
              </View>

              <View style={styles.titleContainer}>
                <TextInput
                  accessibilityLabel="Post title"
                  value={title}
                  editable={!media.length && !loading}
                  onChangeText={updateTitle}
                  placeholder={media.length ? 'Remove media to add a title' : 'Title'}
                  placeholderTextColor={palette.onSurfaceVariant}
                  maxLength={50}
                  style={styles.titleInput}
                />
                <Text style={styles.titleCounter}>{title.length}/50 (letters)</Text>
              </View>
              </>}

              {isMediaPost ? captionField : null}

              {isMediaPost ? <View style={[styles.mediaPostPreview, { height: mediaPreviewHeight }]}>
                <ScrollView
                  ref={mediaPagerRef}
                  horizontal
                  pagingEnabled
                  scrollEnabled={!editingPhotoUri}
                  showsHorizontalScrollIndicator={false}
                  onMomentumScrollEnd={event => {
                    const index = Math.round(event.nativeEvent.contentOffset.x / screenWidth);
                    setActiveMediaIndex(current => current === index ? current : index);
                  }}>
                  {media.map((item, index) => (
                    <View key={`${item.uri}-large-${index}`} style={{ height: '100%', width: screenWidth }}>
                      {item.type?.startsWith('video/') && index === activeMediaIndex ? (
                        <TrimmedPreviewVideo
                          muted={videoMuted}
                          paused={!visible || loading}
                          posterUri={videoThumbnails[item.uri]}
                          rate={videoRate}
                          trimEnd={videoTrimEnd}
                          trimStart={videoTrimStart}
                          uri={item.uri}
                        />
                      ) : item.type?.startsWith('video/') ? videoThumbnails[item.uri] ? (
                        <Image resizeMode="contain" source={{ uri: videoThumbnails[item.uri] }} style={styles.largeImagePreview} />
                      ) : (
                        <View style={styles.inactiveVideoPlaceholder}>
                          <Clapperboard color="#FFFFFF" size={30} />
                          <Text style={styles.inactiveVideoText}>Video preview</Text>
                        </View>
                      ) : Math.abs(index - activeMediaIndex) <= 1 ? (
                        <PostPhotoCropPreview
                          editing={editingPhotoUri === item.uri && index === activeMediaIndex}
                          framing={photoFrames[item.uri] ?? centeredPhotoFrame}
                          frameHeight={mediaPreviewHeight}
                          frameWidth={screenWidth}
                          onFramingChange={framing => setPhotoFrames(current => ({ ...current, [item.uri]: framing }))}
                          sourceHeight={item.height}
                          sourceWidth={item.width}
                          uri={item.uri}
                        />
                      ) : (
                        <View style={styles.largeImagePlaceholder} />
                      )}
                      {item.type?.startsWith('video/') ? <VideoTextOverlay text={videoOverlayText} /> : null}
                    </View>
                  ))}
                </ScrollView>
                {editingPhotoUri ? <View pointerEvents="none" style={styles.photoFrameHint}>
                  <Text style={styles.photoFrameHintText}>Pinch to zoom · Drag to adjust</Text>
                </View> : null}
                {media[activeMediaIndex] && !media[activeMediaIndex].type?.startsWith('video/') ? <>
                  <TouchableOpacity
                    accessibilityLabel={editingPhotoUri ? 'Apply photo frame' : 'Edit photo frame'}
                    accessibilityRole="button"
                    accessibilityState={{ expanded: Boolean(editingPhotoUri), disabled: loading }}
                    disabled={loading}
                    onPress={() => {
                      Keyboard.dismiss();
                      setEditingPhotoUri(current => current ? undefined : media[activeMediaIndex].uri);
                    }}
                    style={styles.photoFrameEditButton}>
                    {editingPhotoUri ? <Check size={17} color="#FFFFFF" /> : <Pencil size={15} color="#FFFFFF" />}
                  </TouchableOpacity>
                  {editingPhotoUri ? <TouchableOpacity
                    accessibilityLabel="Reset photo frame"
                    accessibilityRole="button"
                    disabled={loading}
                    onPress={() => setPhotoFrames(current => ({ ...current, [editingPhotoUri]: centeredPhotoFrame }))}
                    style={styles.photoFrameResetButton}>
                    <Text style={styles.photoFrameResetText}>Reset</Text>
                  </TouchableOpacity> : null}
                </> : null}
                {onRemoveMedia ? <TouchableOpacity
                  accessibilityLabel="Remove selected media"
                  accessibilityRole="button"
                  disabled={loading}
                  onPress={() => onRemoveMedia(activeMediaIndex)}
                  style={styles.largeRemoveMediaButton}>
                  <X size={13} color="#FFFFFF" />
                </TouchableOpacity> : null}
                {media.length > 1 ? <View style={styles.mediaCount}><Text style={styles.mediaCountText}>{activeMediaIndex + 1}/{media.length}</Text></View> : null}
              </View> : null}

              {media.length > 1 ? <>
                <Text style={styles.reorderHint}>Hold and drag to reorder</Text>
                <DraggableFlatList
                activationDistance={8}
                contentContainerStyle={styles.previewList}
                data={media}
                dragItemOverflow
                horizontal
                keyExtractor={mediaKey}
                onDragBegin={() => setReorderingMedia(true)}
                onDragEnd={handleThumbnailReorder}
                renderItem={renderThumbnail}
                scrollEnabled
                showsHorizontalScrollIndicator={false}
              />
              </> : null}

              {!isMediaPost ? captionField : null}

              {isMediaPost ? <View style={styles.mediaDetails}>
                {onAddAnotherMedia ? <MotionPressable accessibilityLabel="Add another photo or video" accessibilityRole="button" disabled={loading} onPress={onAddAnotherMedia} pressedScale={0.99} style={styles.detailRow}>
                  <ImagePlus size={20} color={palette.onSurface} />
                  <Text style={styles.detailRowText}>Add another photo or video</Text>
                </MotionPressable> : null}
                <MotionPressable accessibilityLabel="Tag people" accessibilityRole="button" disabled={loading} onPress={() => setTagPickerVisible(true)} pressedScale={0.99} style={styles.detailRow}>
                  <UserRoundPlus size={20} color={palette.onSurface} />
                  <Text style={styles.detailRowText}>{taggedPeople.length ? `${taggedPeople.length} people tagged` : 'Tag people'}</Text>
                </MotionPressable>
                <MotionPressable accessibilityLabel={locationAdded ? 'Change location' : 'Add location'} accessibilityRole="button" disabled={loading} onPress={() => setLocationPickerVisible(true)} pressedScale={0.99} style={styles.detailRow}>
                  <MapPin size={20} color={palette.onSurface} />
                  <View style={styles.locationRowCopy}>
                    <Text numberOfLines={1} style={styles.detailRowText}>{location?.name || 'Add location'}</Text>
                    {location?.address ? <Text numberOfLines={1} style={styles.locationAddress}>{location.address}</Text> : null}
                  </View>
                  {locationAdded ? <Check size={18} color={Colors.success} /> : null}
                </MotionPressable>
                <View style={styles.briefOptionRow}>
                  <MessageCircle size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Comments</Text>
                  <RoundupSwitch accessibilityLabel="Allow comments" disabled={loading} onValueChange={value => updateBriefSetting('comments', value)} value={briefSettings.comments} />
                </View>
                <View style={styles.briefOptionRow}>
                  <MapPin size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Now Feed</Text>
                  <RoundupSwitch accessibilityLabel="Show post in Now Feed" disabled={loading} onValueChange={value => updateBriefSetting('nowFeed', value)} value={briefSettings.nowFeed} />
                </View>
                <MotionPressable accessibilityLabel="Manage post" accessibilityRole="button" accessibilityState={{ expanded: managePostVisible }} onPress={() => setManagePostVisible(current => !current)} pressedScale={0.99} style={styles.briefOptionRow}>
                  <SlidersHorizontal size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Manage post</Text>
                  {managePostVisible ? <ChevronUp size={19} color={palette.onSurfaceVariant} /> : <ChevronDown size={19} color={palette.onSurfaceVariant} />}
                </MotionPressable>
                {managePostVisible ? <View style={styles.managePostOptions}>
                  {([
                    ['viewCount', 'View count', Eye],
                    ['likeCount', 'Like count', Heart],
                    ['dislikeCount', 'Dislike count', ThumbsDown],
                    ['shareCount', 'Share count', Send],
                    ['saveCount', 'Save count', Bookmark],
                  ] as const).map(([key, label, Icon]) => (
                    <View key={key} style={styles.managePostRow}>
                      <Icon size={18} color={palette.onSurfaceVariant} />
                      <Text style={styles.managePostText}>{label}</Text>
                      <RoundupSwitch accessibilityLabel={`Show ${label.toLowerCase()}`} disabled={loading} onValueChange={value => updateBriefSetting(key, value)} value={briefSettings[key]} />
                    </View>
                  ))}
                </View> : null}
              </View> : textOnly ? <View style={styles.briefOptions}>
                <MotionPressable accessibilityLabel="Tag people" accessibilityRole="button" disabled={loading} onPress={() => setTagPickerVisible(true)} pressedScale={0.99} style={styles.briefOptionRow}>
                  <UserRoundPlus size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Tag people</Text>
                  <Text style={styles.briefOptionValue}>{taggedPeople.length ? `${taggedPeople.length} selected` : 'Add'}</Text>
                </MotionPressable>
                <MotionPressable accessibilityLabel={locationAdded ? 'Change location' : 'Add location'} accessibilityRole="button" disabled={loading} onPress={() => setLocationPickerVisible(true)} pressedScale={0.99} style={styles.briefOptionRow}>
                  <MapPin size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Location</Text>
                  <Text numberOfLines={1} style={[styles.briefOptionValue, styles.briefLocationValue, locationAdded && styles.briefOptionValueActive]}>{location?.name || 'Add'}</Text>
                </MotionPressable>
                <View style={styles.briefOptionRow}>
                  <MessageCircle size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Comments</Text>
                  <RoundupSwitch accessibilityLabel="Allow comments" disabled={loading} onValueChange={value => updateBriefSetting('comments', value)} value={briefSettings.comments} />
                </View>
                <View style={styles.briefOptionRow}>
                  <MapPin size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Now Feed</Text>
                  <RoundupSwitch accessibilityLabel="Show post in Now Feed" disabled={loading} onValueChange={value => updateBriefSetting('nowFeed', value)} value={briefSettings.nowFeed} />
                </View>
                <MotionPressable accessibilityLabel="Manage post counts" accessibilityRole="button" accessibilityState={{ expanded: managePostVisible }} onPress={() => setManagePostVisible(current => !current)} pressedScale={0.99} style={styles.briefOptionRow}>
                  <SlidersHorizontal size={20} color={palette.onSurface} />
                  <Text style={styles.briefOptionText}>Manage post</Text>
                  {managePostVisible ? <ChevronUp size={19} color={palette.onSurfaceVariant} /> : <ChevronDown size={19} color={palette.onSurfaceVariant} />}
                </MotionPressable>
                {managePostVisible ? <View style={styles.managePostOptions}>
                  {([
                    ['viewCount', 'View count', Eye],
                    ['likeCount', 'Like count', Heart],
                    ['dislikeCount', 'Dislike count', ThumbsDown],
                    ['shareCount', 'Share count', Send],
                    ['saveCount', 'Save count', Bookmark],
                  ] as const).map(([key, label, Icon]) => (
                    <View key={key} style={styles.managePostRow}>
                      <Icon size={18} color={palette.onSurfaceVariant} />
                      <Text style={styles.managePostText}>{label}</Text>
                      <RoundupSwitch accessibilityLabel={`Show ${label.toLowerCase()}`} disabled={loading} onValueChange={value => updateBriefSetting(key, value)} value={briefSettings[key]} />
                    </View>
                  ))}
                </View> : null}
              </View> : <View style={styles.composerActions}>
                <>
                  <MotionPressable accessibilityLabel="Add photo or video" accessibilityRole="button" disabled={loading || textPostMode} onPress={onAddMedia} style={[styles.composerAction, textPostMode && styles.disabledComposerAction]}>
                    <ImagePlus size={21} color={palette.onSurface} />
                  </MotionPressable>
                  <MotionPressable accessibilityLabel="Create a Vid up to 30 seconds" accessibilityRole="button" disabled={loading || textPostMode} onPress={onCreateVid} style={[styles.composerAction, textPostMode && styles.disabledComposerAction]}>
                    <Clapperboard size={21} color={palette.onSurface} />
                  </MotionPressable>
                </>
                <MotionPressable accessibilityLabel="Tag people" accessibilityRole="button" disabled={loading} onPress={() => setTagPickerVisible(true)} style={styles.composerAction}>
                  <UserRoundPlus size={21} color={palette.onSurface} />
                  {taggedPeople.length ? <View style={styles.tagCountBadge}><Text style={styles.tagCountText}>{taggedPeople.length}</Text></View> : null}
                </MotionPressable>
                <MotionPressable accessibilityLabel={locationAdded ? 'Change location' : 'Add location'} accessibilityRole="button" disabled={loading} onPress={() => setLocationPickerVisible(true)} style={[styles.composerAction, locationAdded && styles.composerActionSelected]}>
                  <MapPin size={21} color={palette.onSurface} />
                  {locationAdded ? <View style={styles.locationBadge}><Check size={9} color="#FFFFFF" strokeWidth={3} /></View> : null}
                </MotionPressable>
              </View>}
              {!textOnly && textPostMode ? <Text style={styles.articleHint}>Text posts can’t include photos or videos.</Text> : null}

             

            </ScrollView>

          </View>

          {tagPickerVisible ? (
            <View style={styles.tagPickerOverlay}>
              <View style={styles.tagPickerHeader}>
                <TouchableOpacity accessibilityLabel="Back to post" accessibilityRole="button" hitSlop={10} onPress={closeTagPicker}>
                  <ArrowLeft size={24} color={palette.onSurface} />
                </TouchableOpacity>
                <Text style={styles.tagPickerTitle}>Tag people</Text>
                <TouchableOpacity accessibilityLabel="Finish tagging people" accessibilityRole="button" hitSlop={10} onPress={closeTagPicker}>
                  <Text style={styles.tagPickerDone}>Done</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.tagSearchBar}>
                <Search size={18} color={palette.onSurfaceVariant} />
                <TextInput
                  accessibilityLabel="Search people to tag"
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Search people"
                  placeholderTextColor={palette.onSurfaceVariant}
                  style={styles.tagSearchInput}
                  value={tagSearch}
                  onChangeText={setTagSearch}
                />
                {tagSearchLoading || tagSafetyLoading ? <RoundupLoader size="small" /> : tagSearch.length ? (
                  <TouchableOpacity
                    accessibilityLabel="Clear tag search"
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setTagSearch('')}>
                    <X color={palette.onSurfaceVariant} size={17} />
                  </TouchableOpacity>
                ) : null}
              </View>
              <FlatList
                data={tagOptions}
                keyExtractor={item => item.id}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={tagOptions.length ? styles.tagList : styles.tagEmptyList}
                renderItem={({ item }) => {
                  const selected = taggedPeople.some(person => person.id === item.id);
                  return (
                    <TouchableOpacity
                      accessibilityLabel={`${selected ? 'Remove' : 'Tag'} @${item.username || 'roundup'}`}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      activeOpacity={0.72}
                      onPress={() => toggleTaggedPerson(item)}
                      style={styles.tagPersonRow}>
                      {item.image ? <Image source={{ uri: item.image }} style={styles.tagAvatar} /> : <CatAvatar seed={item.username || item.name} size={44} />}
                      <View style={styles.tagPersonCopy}>
                        <Text numberOfLines={1} style={styles.tagPersonName}>{item.name}</Text>
                        <Text numberOfLines={1} style={styles.tagPersonUsername}>{item.username}</Text>
                      </View>
                      <View style={[styles.tagCheckbox, selected && styles.tagCheckboxSelected]}>
                        {selected ? <Check color="#FFFFFF" size={15} strokeWidth={3} /> : null}
                      </View>
                    </TouchableOpacity>
                  );
                }}
                ListEmptyComponent={
                  <View style={styles.tagEmptyState}>
                    {!tagSafetyLoading && !tagSearchLoading && !tagSafetyFailed && <NearbyEmptyCat activity={tagSearch.trim() ? 'search' : 'tag'} compact />}
                    {!tagSafetyLoading && !tagSearchLoading ? <Text style={styles.tagEmptyText}>{tagSafetyFailed ? 'People are unavailable.' : tagSearch.trim() ? 'No people found' : 'Search for someone to tag'}</Text> : null}
                    {tagSafetyFailed ? (
                      <TouchableOpacity
                        accessibilityLabel="Retry loading people"
                        accessibilityRole="button"
                        onPress={() => setTagSafetyRetry(current => current + 1)}>
                        <Text style={styles.tagRetryText}>Try again</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                }
              />
            </View>
          ) : null}

          {locationPickerVisible ? (
            <LocationPicker
              onBack={closeLocationPicker}
              onRemove={() => {
                onRemoveLocation?.();
                setLocationPickerVisible(false);
              }}
              onSelect={place => {
                onSelectLocation?.(place);
                setLocationPickerVisible(false);
              }}
              selectedLocation={location}
            />
          ) : null}

        </KeyboardAvoidingView>

      </SafeAreaView>
      </GestureHandlerRootView>

    </Modal>

  );

}
const createStyles = (palette: AppearanceColors) => StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },
  composerContent: { flex: 1 },
  previewList: { paddingHorizontal: 16, paddingTop: 16 },
  previewItem: { height: 92, marginRight: 10, overflow: 'hidden', width: 92 },
  thumbnailPressTarget: { height: '100%', width: '100%' },
  activePreviewItem: { borderColor: palette.primary, borderWidth: 2 },
  draggingPreviewItem: { opacity: 0.55 },
  previewImage: { height: '100%', width: '100%' },
  videoThumbnailPlaceholder: { alignItems: 'center', backgroundColor: darkPalette.background, flex: 1, justifyContent: 'center' },
  videoThumbnailIcon: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 11, bottom: 5, height: 22, justifyContent: 'center', position: 'absolute', right: 5, width: 22 },
  videoThumbnailText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700', marginTop: 5 },
  inactiveVideoPlaceholder: { alignItems: 'center', backgroundColor: darkPalette.background, flex: 1, justifyContent: 'center' },
  inactiveVideoText: { color: darkPalette.onSurfaceVariant, fontSize: 12, fontWeight: '700', marginTop: 7 },
  mediaPostPreview: { backgroundColor: darkPalette.background, overflow: 'hidden', position: 'relative', width: '100%' },
  largeImagePreview: { height: '100%', width: '100%' },
  largeImagePlaceholder: { backgroundColor: palette.elevation.level2, flex: 1 },
  largeVideoPreview: { backgroundColor: darkPalette.background, height: '100%', width: '100%' },
  largeRemoveMediaButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.68)', borderRadius: 14, height: 28, justifyContent: 'center', position: 'absolute', right: 12, top: 12, width: 28 },
  photoFrameEditButton: { alignItems: 'center', justifyContent: 'center', position: 'absolute', bottom: 12, right: 12, height: 32, width: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.68)' },
  photoFrameResetButton: { position: 'absolute', bottom: 12, alignSelf: 'center', minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.68)' },
  photoFrameResetText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  photoFrameHint: { alignSelf: 'center', position: 'absolute', top: 12, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.68)' },
  photoFrameHintText: { color: '#FFFFFF', fontSize: 11 },
  mediaCount: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.68)', borderRadius: 14, bottom: 12, height: 28, justifyContent: 'center', paddingHorizontal: 8, position: 'absolute', left: 12 },
  mediaCountText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  removeMediaButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 12, height: 24, justifyContent: 'center', position: 'absolute', right: 5, top: 5, width: 24 },

  header: {
    backgroundColor: palette.background,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingHorizontal: 18,
    paddingVertical: 14,

  },

  title: {
    fontSize: 22,
    fontWeight: '500',
    color: palette.onSurface,
  },

  post: {
    fontSize: 17,
    fontWeight: '700',
    color: palette.primary,
  },

  captionContainer: {
    paddingHorizontal: 18,
    paddingTop: 18,
  },

  caption: {
    minHeight: 180,

    fontSize: 16,
    lineHeight: 24,

    color: palette.onSurface,

    textAlignVertical: 'top',
  },

  counter: {
    alignSelf: 'flex-end',

    marginTop: 8,

    fontSize: 12,
    color: palette.onSurfaceVariant,
  },
  mediaCaptionContainer: { paddingTop: 6 },
  mediaCaption: { minHeight: 40, paddingVertical: 6 },
  writerRow: { alignItems: 'center', flexDirection: 'row', paddingHorizontal: 18, paddingTop: 16 },
  writerAvatar: { borderRadius: 21, height: 42, width: 42 },
  writerCopy: { marginLeft: 10 },
  writerName: { color: palette.onSurface, fontSize: 15, fontWeight: '800' },
  titleContainer: { borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', marginHorizontal: 18, marginTop: 16, paddingBottom: 8 },
  titleInput: { color: palette.onSurface, flex: 1, fontSize: 18, fontWeight: '800', padding: 0 },
  titleCounter: { alignSelf: 'center', color: palette.onSurfaceVariant, fontSize: 11, marginLeft: 8 },
  briefOptions: { backgroundColor: palette.elevation.level1, borderRadius: 24, marginHorizontal: 16, marginTop: 14, overflow: 'hidden' },
  briefOptionRow: { alignItems: 'center', flexDirection: 'row', minHeight: 52, paddingHorizontal: 16 },
  briefOptionText: { color: palette.onSurface, flex: 1, fontSize: 15, fontWeight: '600', marginLeft: 12 },
  briefOptionValue: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '600' },
  briefOptionValueActive: { color: Colors.success },
  managePostOptions: { backgroundColor: palette.elevation.level1, paddingVertical: 3 },
  managePostRow: { alignItems: 'center', flexDirection: 'row', minHeight: 46, paddingLeft: 50, paddingRight: 14 },
  managePostText: { color: palette.onSurfaceVariant, flex: 1, fontSize: 14, fontWeight: '500', marginLeft: 11 },
  composerActions: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-around', marginTop: 12, paddingHorizontal: 30, paddingTop: 14 },
  composerAction: { alignItems: 'center', height: 42, justifyContent: 'center', width: 42 },
  composerActionSelected: { backgroundColor: palette.secondaryContainer, borderRadius: 21 },
  disabledComposerAction: { opacity: 0.32 },
  locationBadge: { alignItems: 'center', backgroundColor: Colors.success, borderRadius: 7, height: 14, justifyContent: 'center', position: 'absolute', right: 1, top: 1, width: 14 },
  tagCountBadge: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 8, height: 16, justifyContent: 'center', position: 'absolute', right: 1, top: 1, width: 16 },
  tagCountText: { color: palette.onPrimary, fontSize: 9, fontWeight: '800' },
  articleHint: { color: palette.onSurfaceVariant, fontSize: 12, marginHorizontal: 18, marginTop: 4 },
  mediaDetails: { backgroundColor: palette.elevation.level1, borderRadius: 24, marginHorizontal: 16, marginTop: 10, overflow: 'hidden' },
  detailRow: { alignItems: 'center', flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 15 },
  detailRowText: { color: palette.onSurface, fontSize: 15, fontWeight: '600', marginLeft: 12 },
  locationRowCopy: { flex: 1 },
  locationAddress: { color: palette.onSurfaceVariant, fontSize: 12, marginLeft: 12, marginTop: 2 },
  briefLocationValue: { flexShrink: 1, marginLeft: 16, maxWidth: '46%' },
  tagPickerOverlay: { backgroundColor: palette.surface, bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 20 },
  tagPickerHeader: { alignItems: 'center', borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14 },
  tagPickerTitle: { color: palette.onSurface, fontSize: 18, fontWeight: '800' },
  tagPickerDone: { color: palette.primary, fontSize: 15, fontWeight: '800' },
  tagSearchBar: { alignItems: 'center', backgroundColor: palette.elevation.level2, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, flexDirection: 'row', height: 44, marginHorizontal: 16, marginTop: 14, paddingHorizontal: 16 },
  tagSearchInput: { color: palette.onSurface, flex: 1, fontSize: 15, marginLeft: 9, paddingVertical: 0 },
  tagList: { paddingBottom: 24, paddingTop: 10 },
  tagEmptyList: { flexGrow: 1, justifyContent: 'center' },
  tagPersonRow: { alignItems: 'center', flexDirection: 'row', minHeight: 64, paddingHorizontal: 18, paddingVertical: 8 },
  tagAvatar: { borderRadius: 22, height: 44, width: 44 },
  tagPersonCopy: { flex: 1, marginLeft: 12 },
  tagPersonName: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  tagPersonUsername: { color: palette.onSurfaceVariant, fontSize: 13, marginTop: 2 },
  tagCheckbox: { alignItems: 'center', borderColor: palette.outline, borderRadius: 11, borderWidth: 1.5, height: 22, justifyContent: 'center', width: 22 },
  tagCheckboxSelected: { backgroundColor: palette.primary, borderColor: palette.primary },
  tagEmptyState: { alignItems: 'center', justifyContent: 'center' },
  tagEmptyText: { alignSelf: 'center', color: palette.onSurfaceVariant, fontSize: 14 },
  tagRetryText: { color: palette.primary, fontSize: 14, fontWeight: '800', marginTop: 12 },
  reorderHint: { alignSelf: 'center', color: palette.onSurface, fontSize: 12, fontWeight: '700', marginTop: 6 },



});

export default memo(CaptionBottomSheet);
