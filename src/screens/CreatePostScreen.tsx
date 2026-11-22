import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, DeviceEventEmitter, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { FileText, Images } from 'lucide-react-native';
import { launchCamera, launchImageLibrary, type Asset } from 'react-native-image-picker';
import { Video as VideoCompressor, getVideoMetaData } from 'react-native-compressor';
import ReactNativeBlobUtil from 'react-native-blob-util';
import CaptionBottomSheet from '../components/CaptionBottomSheet';
import RoundupLoader from '../components/RoundupLoader';
import VideoEditor, { type VideoEditSettings } from '../components/VideoEditor';
import { queuePostUpload, releaseTemporaryMedia } from '../services/postUploadQueue';
import { createPost, type PostInteractionSettings } from '../services/appwriteContent';
import { createAppwriteId } from '../services/appwrite';
import { getPostingLocation } from '../services/nearby';
import { formatPostCaption } from '../utils/postText';
import { exportEditedVideo } from '../services/videoEditing';
import { roundupUri, routeRoundupUri } from '../navigation/uriRouter';
import type { SelectedPlace } from '../services/appwriteLocations';
import MotionPressable from '../components/MotionPressable';
import MediaPickerSheet from '../components/MediaPickerSheet';
import { resolveLocalVideoUri } from '../services/localVideoSource';
import { localFilePath } from '../utils/mediaFileUri';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type SelectedMedia = Required<Pick<Asset, 'uri'>> & Pick<Asset, 'duration' | 'fileName' | 'fileSize' | 'originalPath' | 'type' | 'width' | 'height'> & {
  temporaryPath?: string;
};

const isVideo = (asset: Pick<Asset, 'duration' | 'fileName' | 'type' | 'uri'>) =>
  Boolean(
    asset.type?.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm|3gp|avi|mkv|mpeg|mpg|ts)(?:[?#]|$)/i.test(`${asset.fileName || ''} ${asset.uri || ''}`) ||
    (typeof asset.duration === 'number' && asset.duration > 0),
  );

// Android providers are inconsistent: some return milliseconds, others seconds.
const durationInSeconds = (duration?: number) =>
  typeof duration === 'number' ? (duration > 1_000 ? duration / 1_000 : duration) : undefined;

const isOverVideoLimit = (asset: SelectedMedia) =>
  isVideo(asset) && (durationInSeconds(asset.duration) ?? 0) > 30;

const VIDEO_TOO_LONG_ERROR = 'ROUNDUP_VIDEO_TOO_LONG';
const isVideoTooLongError = (error: unknown) =>
  error instanceof Error && error.message === VIDEO_TOO_LONG_ERROR;

async function prepareVideoForEditor(asset: SelectedMedia): Promise<SelectedMedia> {
  if (!isVideo(asset)) return asset;

  // Always normalize a video before mounting its preview. This prevents an
  // UHD/HEVC download from reaching ExoPlayer's decoder uncompressed.
  let sourceUri = await resolveLocalVideoUri(asset.originalPath || asset.uri);
  let copiedPath: string | undefined;
  try {
    if (sourceUri.startsWith('content://')) {
      copiedPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-video-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`;
      await ReactNativeBlobUtil.MediaCollection.copyToInternal(sourceUri, copiedPath);
      sourceUri = `file://${(await ReactNativeBlobUtil.fs.stat(copiedPath)).path}`;
    } else if (!sourceUri.startsWith('file://')) {
      sourceUri = `file://${sourceUri}`;
    }

    // Some Android document providers omit `duration` from the picker result.
    // Read metadata before compression so a long/UHD video cannot exhaust the
    // decoder only for the editor to reject it afterwards.
    const metadata = await getVideoMetaData(sourceUri);
    if (Number(metadata.duration) > 30.05) throw new Error(VIDEO_TOO_LONG_ERROR);

    const uri = await VideoCompressor.compress(sourceUri, {
      compressionMethod: 'manual',
      maxSize: 1080,
      bitrate: 3_500_000,
    });
    const outputPath = localFilePath(uri);
    const inputPath = localFilePath(sourceUri);
    if (copiedPath && outputPath !== inputPath) {
      ReactNativeBlobUtil.fs.unlink(copiedPath).catch(() => undefined);
    }
    const originalPath = localFilePath(asset.originalPath || asset.uri);
    const temporaryPath = copiedPath || outputPath !== originalPath ? outputPath : undefined;
    const sourceWidth = asset.width || metadata.width;
    const sourceHeight = asset.height || metadata.height;
    const scale = sourceHeight && sourceWidth ? Math.min(1, 1080 / Math.max(sourceWidth, sourceHeight)) : 1;
    return {
      ...asset,
      originalPath: undefined,
      fileName: asset.fileName?.replace(/\.[^.]+$/, '.mp4') || `roundup-${Date.now()}.mp4`,
      duration: Number(metadata.duration) || asset.duration,
      height: sourceHeight ? Math.round(sourceHeight * scale) : sourceHeight,
      temporaryPath,
      type: 'video/mp4',
      uri,
      width: sourceWidth ? Math.round(sourceWidth * scale) : sourceWidth,
    };
  } catch (error) {
    if (copiedPath) ReactNativeBlobUtil.fs.unlink(copiedPath).catch(() => undefined);
    throw error;
  }
}

export default function CreatePostScreen({ navigation, route }: any) {
  const isFocused = useIsFocused();
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const requestedMode = route?.params?.mode;
  const creationMode = requestedMode === 'brief' || requestedMode === 'media' || requestedMode === 'vid'
    ? requestedMode
    : undefined;
  const [selectedMedia, setSelectedMedia] = useState<SelectedMedia[]>([]);
  const [isOpeningInitialGallery, setIsOpeningInitialGallery] = useState(creationMode === 'media' || creationMode === 'vid');
  const [isPreparingVideo, setIsPreparingVideo] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerAppend, setPickerAppend] = useState(false);
  const [pickerCloseOnCancel, setPickerCloseOnCancel] = useState(false);
  const [videoEditorVisible, setVideoEditorVisible] = useState(false);
  const [videoSettings, setVideoSettings] = useState<VideoEditSettings>({ duration: 0, muted: false, overlayText: '', rate: 1, trimEnd: 0, trimStart: 0 });
  const [postLocation, setPostLocation] = useState<SelectedPlace | undefined>();
  const selectedMediaRef = useRef<SelectedMedia[]>([]);
  const videoEditGeneration = useRef(0);
  const uploadQueued = useRef(false);
  const [uploadAccepted, setUploadAccepted] = useState(false);
  const postSubmissionInFlight = useRef(false);
  const initialGalleryOpened = useRef(false);
  const closingToOrigin = useRef(false);
  const postRequestId = useRef(createAppwriteId('postreq')).current;

  const closeToOrigin = useCallback(() => {
    if (closingToOrigin.current) return;
    if (navigation.canGoBack()) {
      closingToOrigin.current = true;
      navigation.goBack();
      return;
    }
    // A directly opened composer may be the first screen in its tab stack.
    // Return to that stack's own root, never force a different tab to Home.
    const root = navigation.getState?.()?.routeNames?.[0];
    if (root && root !== route?.name) {
      closingToOrigin.current = true;
      navigation.navigate(root);
    }
  }, [navigation, route?.name]);

  useEffect(() => {
    selectedMediaRef.current = selectedMedia;
  }, [selectedMedia]);

  useEffect(() => () => {
    if (!uploadQueued.current) releaseTemporaryMedia(selectedMediaRef.current);
  }, []);

  const preparePickedAssets = useCallback(async (pickedAssets: SelectedMedia[], append = false) => {
    if (creationMode === 'vid' && pickedAssets.some(asset => !isVideo(asset))) {
      Alert.alert('Choose a video', 'Only videos under 30 seconds can be posted as a Vid.');
      return;
    }
    const tooLongVideos = pickedAssets.filter(isOverVideoLimit);
    const assets = pickedAssets.filter((asset) => !isOverVideoLimit(asset));

    if (!assets.length) {
      if (tooLongVideos.length) {
        Alert.alert('Video is too long', 'Only videos under 30 seconds are allowed.');
        return;
      }
      return;
    }
    if (tooLongVideos.length) {
      Alert.alert(
        'Some videos were removed',
        'Only verified videos under 30 seconds can be posted.',
      );
    }
    const preparedAssets: SelectedMedia[] = [];
    try {
      setIsPreparingVideo(assets.some(isVideo));
      // One-at-a-time prevents a multi-select from exhausting the device heap.
      for (const asset of assets) preparedAssets.push(await prepareVideoForEditor(asset));
      setSelectedMedia(current => {
        if (!append) releaseTemporaryMedia(current);
        const next = append ? [...current, ...preparedAssets] : preparedAssets;
        const retained = next.slice(0, 10);
        releaseTemporaryMedia(next.slice(10));
        return retained;
      });
      if (!append && preparedAssets.length === 1 && isVideo(preparedAssets[0])) setVideoEditorVisible(true);
    } catch (error) {
      releaseTemporaryMedia(preparedAssets);
      Alert.alert(
        isVideoTooLongError(error) ? 'Video is too long' : 'Video could not be prepared',
        isVideoTooLongError(error) ? 'Only videos under 30 seconds are allowed.' : 'Please choose another video.',
      );
    } finally {
      setIsPreparingVideo(false);
    }
  }, [creationMode]);

  const openGallery = useCallback(async (append = false, closeOnCancel = false) => {
    const remainingSlots = Math.max(0, 10 - selectedMediaRef.current.length);
    const result = await launchImageLibrary({
      mediaType: creationMode === 'vid' ? 'video' : 'mixed',
      selectionLimit: creationMode === 'vid' ? 1 : append ? remainingSlots : 10,
      includeExtra: true,
      maxHeight: 2160,
      maxWidth: 2160,
      quality: 0.8,
    });
    if (result.errorCode) throw new Error(result.errorMessage || 'Could not open your gallery.');
    if (result.didCancel) {
      if (closeOnCancel) closeToOrigin();
      return 'cancelled' as const;
    }
    await preparePickedAssets((result.assets || []).filter((asset): asset is SelectedMedia => Boolean(asset.uri)), append);
    return 'selected' as const;
  }, [closeToOrigin, creationMode, preparePickedAssets]);

  const showMediaPicker = useCallback((append = false, closeOnCancel = false) => {
    if (append && selectedMediaRef.current.length >= 10) {
      Alert.alert('Post is full', 'You can add up to 10 photos or videos.');
      return;
    }
    setPickerAppend(append);
    setPickerCloseOnCancel(closeOnCancel);
    setPickerVisible(true);
  }, []);

  const continueWithMedia = (assets: Asset[]) => {
    setPickerVisible(false);
    preparePickedAssets(assets.filter((asset): asset is SelectedMedia => Boolean(asset.uri)), pickerAppend)
      .catch(error => Alert.alert('Could not prepare media', error instanceof Error ? error.message : 'Please try again.'))
      .finally(() => setIsOpeningInitialGallery(false));
  };

  const openSystemGallery = () => {
    setPickerVisible(false);
    setTimeout(() => {
      openGallery(pickerAppend, pickerCloseOnCancel)
        .then(result => { if (result !== 'cancelled') setIsOpeningInitialGallery(false); })
        .catch(error => {
          Alert.alert('Gallery unavailable', error instanceof Error ? error.message : 'Please try again.');
          setIsOpeningInitialGallery(false);
        });
    }, 180);
  };

  const closeMediaPicker = () => {
    if (pickerCloseOnCancel) closeToOrigin();
    setPickerVisible(false);
    if (!pickerCloseOnCancel) setIsOpeningInitialGallery(false);
  };

  useEffect(() => {
    if ((creationMode !== 'media' && creationMode !== 'vid') || initialGalleryOpened.current) return;
    initialGalleryOpened.current = true;
    setIsOpeningInitialGallery(true);
    showMediaPicker(false, true);
  }, [creationMode, showMediaPicker]);

  const createVid = useCallback(async () => {
    const result = await launchCamera({
      durationLimit: 30,
      mediaType: 'video',
      quality: 1,
      videoQuality: 'high',
    });
    const asset = result.assets?.find((item): item is SelectedMedia => Boolean(item.uri));
    if (!asset) return;
    if (isOverVideoLimit(asset)) {
      Alert.alert('Video is too long', 'Only videos under 30 seconds are allowed.');
      return;
    }
    try {
      setIsPreparingVideo(true);
      const preparedAsset = await prepareVideoForEditor(asset);
      setSelectedMedia(current => {
        releaseTemporaryMedia(current);
        return [preparedAsset];
      });
      setVideoEditorVisible(true);
    } catch (error) {
      Alert.alert(
        isVideoTooLongError(error) ? 'Video is too long' : 'Video could not be prepared',
        isVideoTooLongError(error) ? 'Only videos under 30 seconds are allowed.' : 'Please choose another video.',
      );
    } finally {
      setIsPreparingVideo(false);
    }
  }, []);

  const backFromVideoEditor = useCallback(() => {
    videoEditGeneration.current += 1;
    const discarded = selectedMediaRef.current;
    selectedMediaRef.current = [];
    releaseTemporaryMedia(discarded);
    // Keep the composer hidden while the editor closes and the picker returns.
    setIsOpeningInitialGallery(true);
    setIsPreparingVideo(false);
    setVideoEditorVisible(false);
    setSelectedMedia([]);
    showMediaPicker(false, true);
  }, [showMediaPicker]);

  const finishVideoEditing = useCallback(async (settings: VideoEditSettings) => {
    const editGeneration = videoEditGeneration.current;
    const source = selectedMediaRef.current[0];
    if (!source || !isVideo(source)) {
      setVideoEditorVisible(false);
      return;
    }
    try {
      setIsPreparingVideo(true);
      const edited = await exportEditedVideo(source, settings);
      if (editGeneration !== videoEditGeneration.current) {
        if (edited.media.uri !== source.uri) releaseTemporaryMedia([edited.media]);
        return;
      }
      setSelectedMedia(current => {
        if (!current.length || current[0].uri !== source.uri) {
          if (edited.media.temporaryPath && edited.media.temporaryPath !== source.temporaryPath) {
            releaseTemporaryMedia([edited.media]);
          }
          return current;
        }
        if (edited.media.uri !== source.uri) releaseTemporaryMedia([source]);
        return [edited.media, ...current.slice(1)];
      });
      setVideoSettings(edited.settings);
      setVideoEditorVisible(false);
    } catch (error) {
      if (editGeneration !== videoEditGeneration.current) return;
      Alert.alert(
        'Video edit failed',
        error instanceof Error ? error.message : 'The video could not be edited. Please try again.',
      );
    } finally {
      if (editGeneration === videoEditGeneration.current) setIsPreparingVideo(false);
    }
  }, []);

  const handlePost = useCallback(async (data: { caption: string; cropFrameAspect?: number; cropOffsets?: number[]; cropFrames?: import('../utils/photoFraming').PhotoFraming[]; interactionSettings?: PostInteractionSettings; mediaFit?: 'contain' | 'cover'; taggedUserIds?: string[]; title?: string }) => {
    if (postSubmissionInFlight.current) return;
    postSubmissionInFlight.current = true;
    const caption = formatPostCaption(data.title, data.caption.trim());
    try {
      if (!selectedMedia.length) {
        if (!caption) {
          postSubmissionInFlight.current = false;
          Alert.alert('Write something first', 'Add a thought, photo or video before posting.');
          return;
        }
        const postingLocation = await getPostingLocation();
        const post = await createPost({
          caption,
          interactionSettings: JSON.stringify(data.interactionSettings ?? {}),
          latitude: postingLocation?.latitude,
          locationName: postLocation?.name,
          longitude: postingLocation?.longitude,
          mediaType: 'text',
          mediaUrl: '',
          visibility: 'public',
        }, { requestId: postRequestId, taggedUserIds: data.taggedUserIds });
        if (post.tagWarning) Alert.alert('Post shared', post.tagWarning);
        DeviceEventEmitter.emit('roundup:post-created', { post });
        routeRoundupUri(roundupUri('home'));
        return;
      }
      const postDetails = {
        interactionSettings: data.interactionSettings,
        locationName: postLocation?.name,
        taggedUserIds: data.taggedUserIds,
      };
      const mediaWithCrop = selectedMedia.map((item, index) => ({
        ...item,
        cropFocusY: data.cropOffsets?.[index] ?? 0.5,
        cropFraming: data.cropFrames?.[index],
        cropFrameAspect: data.cropFrameAspect,
      }));
      const queued = queuePostUpload(mediaWithCrop, data.caption, data.mediaFit, videoSettings, postDetails, postRequestId);
      if (!queued) {
        postSubmissionInFlight.current = false;
        Alert.alert('Upload in progress', 'Wait for the current post upload to finish before creating another post.');
        return;
      }
      uploadQueued.current = true;
      setUploadAccepted(true);
      routeRoundupUri(roundupUri('home'));
    } catch (error) {
      postSubmissionInFlight.current = false;
      throw error;
    }
  }, [postLocation, postRequestId, selectedMedia, videoSettings]);

  if (!creationMode) {
    return (
      <SafeAreaView style={styles.choiceScreen}>
        <Text style={styles.choiceHeading}>Create a post</Text>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel="Create brief post"
          android_ripple={{ color: palette.surfaceVariant }}
          pressedScale={0.99}
          style={styles.choiceRow}
          onPress={() => navigation.setParams({ mode: 'brief' })}>
          <FileText color={palette.onSecondaryContainer} size={22} />
          <Text style={styles.choiceText}>Brief post</Text>
        </MotionPressable>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel="Create photo or video post"
          android_ripple={{ color: palette.surfaceVariant }}
          pressedScale={0.99}
          style={styles.choiceRow}
          onPress={() => {
            setIsOpeningInitialGallery(true);
            navigation.setParams({ mode: 'media' });
          }}>
          <Images color={palette.onSecondaryContainer} size={22} />
          <Text style={styles.choiceText}>Photo or video</Text>
        </MotionPressable>
      </SafeAreaView>
    );
  }

  if (creationMode !== 'brief' && !selectedMedia.length && !isOpeningInitialGallery && !isPreparingVideo) {
    return (
      <SafeAreaView style={styles.choiceScreen}>
        <Text style={styles.choiceHeading}>No media selected</Text>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel={creationMode === 'vid' ? 'Choose a video' : 'Choose photos or videos'}
          android_ripple={{ color: palette.surfaceVariant }}
          pressedScale={0.99}
          style={styles.choiceRow}
          onPress={() => showMediaPicker(false, true)}>
          <Images color={palette.onSecondaryContainer} size={22} />
          <Text style={styles.choiceText}>{creationMode === 'vid' ? 'Choose a video' : 'Choose photos or videos'}</Text>
        </MotionPressable>
        <MotionPressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          pressedScale={0.99}
          style={styles.backHomeButton}
          onPress={closeToOrigin}>
          <Text style={styles.backHomeText}>Go back</Text>
        </MotionPressable>
        <MediaPickerSheet visible={pickerVisible} videoOnly={creationMode === 'vid'} maxSelection={creationMode === 'vid' ? 1 : 10 - (pickerAppend ? selectedMedia.length : 0)} onClose={closeMediaPicker} onContinue={continueWithMedia} onUseSystemPicker={openSystemGallery} />
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.container}>
        <VideoEditor
          initialAspectRatio={selectedMedia[0]?.width && selectedMedia[0]?.height
            ? selectedMedia[0].width / selectedMedia[0].height : undefined}
          onBack={backFromVideoEditor}
          onNext={settings => { finishVideoEditing(settings).catch(() => undefined); }}
          uri={selectedMedia[0]?.uri || ''}
          visible={videoEditorVisible && isFocused}
        />
        <CaptionBottomSheet
          visible={isFocused && !uploadAccepted && !videoEditorVisible && !isOpeningInitialGallery}
          image={selectedMedia[0]?.uri || ''}
          media={selectedMedia}
          videoMuted={videoSettings.muted}
          videoOverlayText={videoSettings.overlayText}
          videoRate={videoSettings.rate}
          videoTrimEnd={videoSettings.trimEnd}
          videoTrimStart={videoSettings.trimStart}
          textOnly={creationMode === 'brief'}
          onAddMedia={() => showMediaPicker()}
          onAddAnotherMedia={creationMode === 'vid' ? undefined : () => showMediaPicker(true)}
          onCreateVid={() => createVid().catch(() => undefined)}
          location={postLocation}
          onSelectLocation={setPostLocation}
          onRemoveLocation={() => setPostLocation(undefined)}
          onClose={closeToOrigin}
          onPost={handlePost}
          onRemoveMedia={(index) => {
            setSelectedMedia(current => {
              const removed = current[index];
              if (removed) releaseTemporaryMedia([removed]);
              return current.filter((_, currentIndex) => currentIndex !== index);
            });
          }}
          onReorderMedia={(from, to) => {
            setSelectedMedia(current => {
              if (from === to || from < 0 || to < 0 || from >= current.length || to >= current.length) return current;
              const next = [...current];
              const [moved] = next.splice(from, 1);
              next.splice(to, 0, moved);
              return next;
            });
          }}
        />
        {isPreparingVideo ? (
          <View pointerEvents="auto" style={styles.preparingOverlay} testID="post-preparing-overlay">
            <View style={styles.preparingCard}>
              <RoundupLoader label="Preparing video for upload..." size="medium" />
            </View>
          </View>
        ) : null}
        <MediaPickerSheet visible={pickerVisible} videoOnly={creationMode === 'vid'} maxSelection={creationMode === 'vid' ? 1 : 10 - (pickerAppend ? selectedMedia.length : 0)} onClose={closeMediaPicker} onContinue={continueWithMedia} onUseSystemPicker={openSystemGallery} />
    </View>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1 },
  choiceScreen: { backgroundColor: palette.background, flex: 1, justifyContent: 'center', paddingHorizontal: 24 },
  choiceHeading: { color: palette.onSurface, fontSize: 22, fontWeight: '500', marginBottom: 18, textAlign: 'center' },
  choiceRow: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 24, flexDirection: 'row', gap: 14, marginBottom: 10, minHeight: 58, paddingHorizontal: 18 },
  choiceText: { color: palette.onSecondaryContainer, fontSize: 16, fontWeight: '700' },
  backHomeButton: { alignItems: 'center', borderRadius: 24, justifyContent: 'center', minHeight: 48 },
  backHomeText: { color: palette.primary, fontSize: 15, fontWeight: '700' },
  preparingOverlay: {
    alignItems: 'center',
    backgroundColor: palette.backdrop,
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  preparingCard: { backgroundColor: palette.elevation.level3, borderRadius: 28, minWidth: 220, paddingHorizontal: 24, paddingVertical: 22 },
});
