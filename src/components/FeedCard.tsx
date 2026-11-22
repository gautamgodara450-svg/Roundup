import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Animated, Alert, Dimensions, Image, Modal, Pressable, ScrollView, StyleSheet, TouchableOpacity, type GestureResponderEvent, View } from 'react-native';
import { Text } from './AppText';

import {
  Eye,
  Heart,
  Bookmark,
  MessageCircle,
  ThumbsDown,
  ListFilter,
  MapPin,
  UsersRound,
} from 'lucide-react-native';
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler';

import Colors from '../theme/colors';
import Fonts from '../theme/fonts';
import Spacing from '../theme/spacing';
import Motion from '../theme/motion';
import Radius from '../theme/radius';
import CatAvatar from './CatAvatar';
import FeedImage from './FeedImage';
import FeedVideo from './FeedVideo';
import MediaCornerOverlay from './MediaCornerOverlay';
import PostShareIcon from './PostShareIcon';
import LikedBySheet from './LikedBySheet';
import InlineFollowButton from './InlineFollowButton';
import MentionHashtagText from './MentionHashtagText';
import { createPostOptionsAnchor, type PostOptionsAnchor } from './PostOptionsPopover';
import { roundupUri, routeRoundupUri } from '../navigation/uriRouter';
import { useMediaPlayback } from '../context/MediaPlaybackContext';
import { getProfileByUsername } from '../services/appwriteSocial';
import { removeOwnPostTag, type PostInteractionSettings } from '../services/appwriteContent';
import VideoTextOverlay from './VideoTextOverlay';
import { feedVideoFrameHeight } from '../utils/feedVideoFrame';
import { getFeedVideoAspectRatio, rememberFeedVideoAspectRatio } from '../utils/feedVideoDimensionsCache';
import { feedPhotoFrameHeight } from '../utils/feedPhotoFrame';
import { getCachedFeedPhotoDimensions, rememberFeedPhotoDimensions } from '../utils/feedPhotoDimensionsCache';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

const { width, height: screenHeight } = Dimensions.get('window');
// Feed media follows the three standard portrait/square/landscape frames.
// Photo frames follow each source's actual aspect ratio. A bounded height
// keeps exceptionally tall/wide photos from swallowing the whole feed.
// Video previews are always the 4:5 feed format.
const FEED_VIDEO_ASPECT_RATIO = 4 / 5;
const DEFAULT_MEDIA_HEIGHT = Math.round(width / FEED_VIDEO_ASPECT_RATIO);
// A feed video can use the full navigation-safe viewport. `contain` keeps the
// complete source frame visible without stretching or cropping.
const FEED_VIDEO_HEIGHT = Math.max(DEFAULT_MEDIA_HEIGHT, Math.round(screenHeight - 190));
const LANDSCAPE_VIDEO_HEIGHT = Math.round(width / 1.91);
const ACTION_ICON_SIZE = 21;
const SECONDARY_ACTION_ICON_SIZE = 19;
const mountedVideoFrameRatios = new Map<string, Array<number | undefined>>();

function stableVideoFrameRatios(postId: string, images: string[], ratios?: Array<number | undefined>) {
  // Signed playback URLs can refresh while FlatList recycles the same post.
  // Keep its initial frame choice so a later metadata hit cannot move rows.
  const key = `${postId}:${images.map(image => image.split('?')[0]).join('|')}`;
  const existing = mountedVideoFrameRatios.get(key);
  if (existing?.every(ratio => ratio !== undefined)) return existing;
  const initial = images.map((image, index) => existing?.[index] ?? ratios?.[index] ?? getFeedVideoAspectRatio(image));
  mountedVideoFrameRatios.set(key, initial);
  if (mountedVideoFrameRatios.size > 300) mountedVideoFrameRatios.delete(mountedVideoFrameRatios.keys().next().value!);
  return initial;
}

function getMuxThumbnail(videoUrl: string) {
  const playbackId = videoUrl.match(/^https:\/\/stream\.mux\.com\/([^/?]+)\.m3u8(?:\?|$)/i)?.[1];
  // Mux otherwise returns a thumbnail at the source video's full resolution
  // (potentially 4K), which stalls bitmap uploads while scrolling the feed.
  return playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg?time=1&width=720` : '';
}

function feedSizedThumbnail(url: string) {
  // Signed Mux thumbnail URLs must be used as-is; public ones can request a
  // smaller bitmap without changing their playback authorization.
  if (!/^https:\/\/image\.mux\.com\/[^?]+\/thumbnail\.(?:jpe?g|png)(?:\?|$)/i.test(url) ||
      /[?&](?:token|width)=/i.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}width=720`;
}

function formatMetric(value: number | string) {
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(parsed)) return String(value) || null;
  if (parsed <= 0) return null;
  if (parsed < 1_000) return String(parsed);
  if (parsed < 1_000_000) {
    return `${(parsed / 1_000).toFixed(parsed < 10_000 ? 1 : 0).replace('.0', '')}K`;
  }
  return `${(parsed / 1_000_000).toFixed(parsed < 10_000_000 ? 1 : 0).replace('.0', '')}M`;
}

function TaggedPersonAvatar({ avatarUrl, id, username }: { avatarUrl?: string; id: string; username: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [avatarUrl]);
  return avatarUrl && !failed ? (
    <Image
      onError={() => setFailed(true)}
      source={{ uri: avatarUrl, cache: 'force-cache' }}
      style={tagPersonAvatarStyle}
    />
  ) : <CatAvatar seed={id || username} size={34} />;
}

type Props = {
  navigation: any;
  id: string;
  authorId: string;
  currentUserId?: string;

  username: string;
  avatarUrl?: string;
  time: string;
  locationName?: string;
  taggedPeople?: Array<{ id: string; name?: string; username: string; avatarUrl?: string }>;

  images: string[];
  mediaThumbnails?: string[];
  mediaAspectRatios?: Array<number | undefined>;
  mediaFit?: 'contain' | 'cover';
  preserveMediaAspectRatio?: boolean;
  stableVideoFrame?: boolean;
  mediaType?: string;
  mediaTypes?: string[];
  videoOverlayText?: string;

  caption: string;
  title?: string;

  likes: number;
  dislikes: number;
  comments: number;
  shares: number;
  saves?: number;
  views: string;

  liked: boolean;
  disliked: boolean;
  saved?: boolean;
  interactionSettings?: PostInteractionSettings;

  onLike(id: string): void;
  onDislike(id: string): void;
  onComment(id: string): void;
  onShare(postId: string, caption: string, mediaUrl: string, isVideo: boolean): void;
  onSave?(postId: string): void;
  onMore?(postId: string, authorId: string, anchor: PostOptionsAnchor): void;
  onMediaUnavailable?(postId: string, mediaUrl: string): void;
  onMediaMeasured?(postId: string): void;
  onVideoRetry?(postId: string, mediaUrl: string): Promise<void>;
  reduceMotion?: boolean;
  isVisible?: boolean;
  mediaVisible?: boolean;
  preloadVideo?: boolean;
  deferCarouselNeighbors?: boolean;
  compactProfileCard?: boolean;
  compactFeedCard?: boolean;
  openStandaloneVideoInVids?: boolean;
  onStandaloneVideoPress?: (postId: string, positionSeconds: number) => void;
};

export default memo(function FeedCard({

  navigation,
  id,
  authorId,
  currentUserId,

  username,
  avatarUrl,
  time,
  locationName,
  taggedPeople = [],

  images,
  mediaThumbnails,
  mediaAspectRatios,
  preserveMediaAspectRatio = false,
  stableVideoFrame = false,
  mediaType,
  mediaTypes,
  videoOverlayText,

  caption,
  title,

  likes,
  dislikes,
  comments,
  shares,
  saves = 0,
  views,

  liked,
  disliked,
  saved = false,
  interactionSettings,

  onLike,
  onDislike,
  onComment,
  onShare,
  onSave,
  onMore,
  onMediaMeasured,
  onVideoRetry,
  reduceMotion = false,
  isVisible = false,
  mediaVisible = isVisible,
  preloadVideo = false,
  deferCarouselNeighbors = false,
  compactProfileCard = false,
  compactFeedCard = true,
  openStandaloneVideoInVids = true,
  onStandaloneVideoPress,

}: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => getStyles(palette), [palette]);
  const { feedMuted, setFeedMuted } = useMediaPlayback();

  const [expanded, setExpanded] =
    useState(false);
  const [captionNeedsExpansion, setCaptionNeedsExpansion] = useState(false);
  const [articleNeedsExpansion, setArticleNeedsExpansion] = useState(false);

  const [currentImage, setCurrentImage] =
    useState(0);
  const [videoPaused, setVideoPaused] = useState(false);
  const [showCarouselCount, setShowCarouselCount] = useState(false);
  const carouselCountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideCarouselCountSoon = useCallback(() => {
    if (carouselCountTimer.current) clearTimeout(carouselCountTimer.current);
    carouselCountTimer.current = setTimeout(() => {
      setShowCarouselCount(false);
      carouselCountTimer.current = null;
    }, 1400);
  }, []);

  useEffect(() => () => {
    if (carouselCountTimer.current) clearTimeout(carouselCountTimer.current);
  }, []);

  const [mediaWidth, setMediaWidth] = useState(width - (compactProfileCard ? 28 : compactFeedCard ? 12 : 0));
  const [photoDimensions, setPhotoDimensions] = useState<Record<string, { width: number; height: number }>>(
    () => getCachedFeedPhotoDimensions(images),
  );
  // Home resolves dimensions before insertion and keeps that frame stable.
  // Other feeds retain their existing natural-size discovery behavior.
  const [initialVideoRatios] = useState(() => stableVideoFrame ? stableVideoFrameRatios(id, images, mediaAspectRatios) : []);
  const [measuredVideoRatios, setMeasuredVideoRatios] = useState<Record<string, number>>({});
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [likedByOpen, setLikedByOpen] = useState(false);
  const [tagListAnchor, setTagListAnchor] = useState<{ right: number; top: number } | null>(null);
  const [removedOwnTag, setRemovedOwnTag] = useState(false);
  const visibleTaggedPeople = removedOwnTag ? taggedPeople.filter(person => person.id !== currentUserId) : taggedPeople;
  useEffect(() => { setRemovedOwnTag(false); }, [id]);
  const tagButtonRef = useRef<any>(null);
  const moreButtonRef = useRef<any>(null);
  const cardRef = useRef<any>(null);
  const likeButtonRef = useRef<any>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  useEffect(() => {
    setExpanded(false);
    setCaptionNeedsExpansion(caption.trim().length > 42);
    setArticleNeedsExpansion(false);
  }, [caption, title]);

  const [heartScale] = useState(() => new Animated.Value(0));
  const [heartOpacity] = useState(() => new Animated.Value(0));
  const [heartPosition] = useState(() => new Animated.ValueXY({ x: width / 2 - 38, y: 100 }));
  const [likeScale] = useState(() => new Animated.Value(1));
  const [dislikeScale] = useState(() => new Animated.Value(1));
  const [saveScale] = useState(() => new Animated.Value(1));

  const lastTap =
    useRef(0);
  const mediaLongPressAt = useRef(0);
  const videoTapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const imageTapTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const animateHeart = useCallback((x: number, y: number, targetX: number, targetY: number) => {

    if (reduceMotion) return;

    heartScale.setValue(0.65);

    heartOpacity.setValue(1);

    heartPosition.setValue({ x: x - 38, y: y - 38 });

    Animated.parallel([

      Animated.sequence([
        Animated.spring(heartScale, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true }),
        Animated.timing(heartScale, { toValue: 0.48, duration: 330, useNativeDriver: true }),
      ]),

      Animated.timing(heartPosition, {
        toValue: { x: targetX - 38, y: targetY - 38 },
        duration: 650,
        useNativeDriver: true,
      }),

      Animated.sequence([

        Animated.delay(500),

        Animated.timing(
          heartOpacity,
          {
            toValue: 0,
          duration: 220,
            useNativeDriver: true,
          },
        ),

      ]),

    ]).start();

  }, [heartOpacity, heartPosition, heartScale, reduceMotion]);

  const animateLikeButton =
    useCallback(() => {

      if (reduceMotion) return;

      Animated.sequence([

        Animated.timing(
          likeScale,
          {
            toValue: 0.92,
            duration: 65,
            useNativeDriver: true,
          },
        ),

        Animated.timing(
          likeScale,
          {
            toValue: 1,
            duration: 130,
            useNativeDriver: true,
          },
        ),

      ]).start();

    }, [likeScale, reduceMotion]);

  const animateDislikeButton = useCallback(() => {
    if (reduceMotion) return;
    Animated.sequence([
      Animated.timing(dislikeScale, { toValue: 0.9, duration: 65, useNativeDriver: true }),
      Animated.timing(dislikeScale, { toValue: 1, duration: 130, useNativeDriver: true }),
    ]).start();
  }, [dislikeScale, reduceMotion]);

  const animateSaveButton = useCallback(() => {
    if (reduceMotion) return;
    Animated.sequence([
      Animated.timing(saveScale, {
        toValue: 0.82,
        duration: Motion.instant,
        useNativeDriver: true,
      }),
      Animated.spring(saveScale, {
        toValue: 1,
        ...Motion.spring,
        useNativeDriver: true,
      }),
    ]).start();
  }, [reduceMotion, saveScale]);

  useEffect(() => {
    setCurrentImage(current => Math.min(current, Math.max(0, images.length - 1)));
  }, [images]);

  useEffect(() => {
    if (!isVisible) setVideoPaused(false);
  }, [isVisible]);

  useEffect(() => () => {
    if (videoTapTimer.current) clearTimeout(videoTapTimer.current);
    if (imageTapTimer.current) clearTimeout(imageTapTimer.current);
  }, [id, images]);

  const handleDoubleTap =
    useCallback((event: any) => {

      const now = Date.now();

      const isDoubleTap = now - lastTap.current < 300;

      if (isDoubleTap) {

        if (!liked) {

          onLike(id);

          animateLikeButton();

        }

        const { pageX, pageY, locationX, locationY } = event.nativeEvent;
        cardRef.current?.measureInWindow((cardX: number, cardY: number) => {
          likeButtonRef.current?.measureInWindow((likeX: number, likeY: number, likeWidth: number, likeHeight: number) => {
            animateHeart(
              Number.isFinite(pageX) ? pageX - cardX : locationX,
              Number.isFinite(pageY) ? pageY - cardY : locationY,
              likeX - cardX + likeWidth / 2,
              likeY - cardY + likeHeight / 2,
            );
          });
        });

      }

      lastTap.current = now;

      return isDoubleTap;

    }, [
      liked,
      id,
      onLike,
      animateHeart,
      animateLikeButton,
    ]);

  const handleVideoTap = useCallback((event: any, positionSeconds = 0) => {
    const isDoubleTap = handleDoubleTap(event);
    if (isDoubleTap) {
      if (videoTapTimer.current) clearTimeout(videoTapTimer.current);
      videoTapTimer.current = undefined;
      return;
    }

    if (videoTapTimer.current) clearTimeout(videoTapTimer.current);
    // Only a standalone video is a Vid. A video inside a carousel stays in
    // its parent post so the user never lands on an unavailable Vids item.
    if (images.length === 1 && onStandaloneVideoPress) {
      videoTapTimer.current = setTimeout(() => {
        onStandaloneVideoPress(id, positionSeconds);
        videoTapTimer.current = undefined;
      }, 300);
    } else if (images.length === 1 && openStandaloneVideoInVids) {
      videoTapTimer.current = setTimeout(() => {
        const position = Number.isFinite(positionSeconds) && positionSeconds > 0
          ? `?t=${Math.round(positionSeconds * 10) / 10}`
          : '';
        routeRoundupUri(`${roundupUri('vid', id)}${position}`);
        videoTapTimer.current = undefined;
      }, 300);
    } else {
      videoTapTimer.current = setTimeout(() => {
        setVideoPaused(current => !current);
        videoTapTimer.current = undefined;
      }, 300);
    }
  }, [handleDoubleTap, id, images.length, onStandaloneVideoPress, openStandaloneVideoInVids]);

  const dots = useMemo(
    () => images.map((_, i) => i),
    [images],
  );
  const isVideoAt = useCallback((index: number) =>
    mediaTypes?.[index] === 'video' || mediaTypes?.[index] === 'video_landscape' ||
    (!mediaTypes?.length && (mediaType === 'video' || mediaType === 'video_landscape')),
  [mediaType, mediaTypes]);
  const hasMedia = images.length > 0 && Boolean(images[0]);
  const hasCarousel = images.length > 1;
  const photoHeightFor = (sourceWidth?: number, sourceHeight?: number) =>
    feedPhotoFrameHeight(mediaWidth, sourceWidth, sourceHeight);
  // Keep one frame for the entire carousel, anchored to its first photo.
  // Videos (and photos with a different ratio) fit inside that frame instead
  // of being cropped to a hard-coded 4:5 rectangle.
  const firstPhotoIndex = images.findIndex((_, index) => !isVideoAt(index));
  const firstPhoto = firstPhotoIndex >= 0 ? photoDimensions[images[firstPhotoIndex]] : undefined;
  const carouselMediaHeight = photoHeightFor(firstPhoto?.width, firstPhoto?.height);
  const aspectRatioFor = (index: number) => stableVideoFrame ? initialVideoRatios[index] :
    mediaAspectRatios?.[index] ?? measuredVideoRatios[images[index]] ?? getFeedVideoAspectRatio(images[index]);
  const firstVideoAspectRatio = aspectRatioFor(0);
  const portraitVideoHeight = (compactProfileCard || compactFeedCard)
    ? Math.round(mediaWidth / FEED_VIDEO_ASPECT_RATIO)
    : DEFAULT_MEDIA_HEIGHT;
  const maxVideoHeight = (compactProfileCard || compactFeedCard)
    ? Math.round(FEED_VIDEO_HEIGHT * mediaWidth / width)
    : FEED_VIDEO_HEIGHT;
  const landscapeVideoHeight = (compactProfileCard || compactFeedCard)
    ? Math.round(mediaWidth / 1.91)
    : LANDSCAPE_VIDEO_HEIGHT;
  const isPortraitVideoPost = hasMedia && !hasCarousel && isVideoAt(0) &&
    mediaType !== 'video_landscape' &&
    (firstVideoAspectRatio === undefined || firstVideoAspectRatio < 1);
  const videoHeightFor = (index: number) => {
    const aspectRatio = aspectRatioFor(index);
    if (preserveMediaAspectRatio) {
      return aspectRatio || mediaType === 'video_landscape'
        ? feedVideoFrameHeight(mediaWidth, mediaWidth * 2, landscapeVideoHeight, mediaType === 'video_landscape', aspectRatio)
        : portraitVideoHeight;
    }
    return isPortraitVideoPost && index === 0
      ? portraitVideoHeight
      : feedVideoFrameHeight(
        mediaWidth,
        maxVideoHeight,
        landscapeVideoHeight,
        mediaType === 'video_landscape',
        aspectRatio,
      );
  };
  const activeMediaHeight = hasCarousel
    ? carouselMediaHeight
    : isVideoAt(currentImage)
      ? videoHeightFor(currentImage)
      : photoHeightFor(photoDimensions[images[currentImage]]?.width, photoDimensions[images[currentImage]]?.height);
  // A selected reaction itself is proof of at least one reaction. Historical
  // rows can temporarily outlive a stale denormalized post counter, but the
  // feed must never render a filled reaction with a hidden zero count.
  const likeMetric = interactionSettings?.likeCount === false ? null : formatMetric(Math.max(likes, liked ? 1 : 0));
  const dislikeMetric = interactionSettings?.dislikeCount === false ? null : formatMetric(Math.max(dislikes, disliked ? 1 : 0));
  const commentMetric = formatMetric(comments);
  const shareMetric = interactionSettings?.shareCount === false ? null : formatMetric(shares);
  const saveMetric = interactionSettings?.saveCount === false ? null : formatMetric(saves);
  const viewMetric = interactionSettings?.viewCount === false ? null : formatMetric(views);

  const openTagList = useCallback(() => {
    tagButtonRef.current?.measureInWindow((x: number, y: number, buttonWidth: number, buttonHeight: number) => {
      const estimatedHeight = Math.min(56 + visibleTaggedPeople.length * 62, 320);
      setTagListAnchor({
        right: Math.max(12, width - x - buttonWidth),
        top: Math.min(y + buttonHeight + 6, screenHeight - estimatedHeight - 16),
      });
    });
  }, [visibleTaggedPeople.length]);

  const openPostOptions = useCallback(() => {
    if (!onMore) return;
    moreButtonRef.current?.measureInWindow((x: number, y: number, buttonWidth: number, buttonHeight: number) => {
      onMore(id, authorId, {
        right: Math.max(12, width - x - buttonWidth),
        top: Math.max(12, Math.min(y + buttonHeight + 6, screenHeight - 190 - 16)),
      });
    });
  }, [authorId, id, onMore]);

  const openPostOptionsAt = useCallback((event: GestureResponderEvent) => {
    if (imageTapTimer.current) clearTimeout(imageTapTimer.current);
    imageTapTimer.current = undefined;
    if (!onMore) return;
    mediaLongPressAt.current = Date.now();
    const { pageX, pageY } = event.nativeEvent;
    onMore(id, authorId, createPostOptionsAnchor(pageX, pageY, width, screenHeight));
  }, [authorId, id, onMore]);

  const handleImagePress = useCallback((event: GestureResponderEvent, mediaIndex: number) => {
    if (Date.now() - mediaLongPressAt.current < 700) return;
    if (imageTapTimer.current) clearTimeout(imageTapTimer.current);
    imageTapTimer.current = undefined;
    if (handleDoubleTap(event)) return;
    const photos = images.filter((_, index) => !isVideoAt(index));
    const photoIndex = images.slice(0, mediaIndex).filter((_, index) => !isVideoAt(index)).length;
    imageTapTimer.current = setTimeout(() => {
      imageTapTimer.current = undefined;
      navigation.navigate('ImageViewer', { images: photos, initialIndex: photoIndex, username, time });
    }, 300);
  }, [handleDoubleTap, images, isVideoAt, navigation, time, username]);

  const openBriefPost = useCallback(() => {
    if (Date.now() - mediaLongPressAt.current < 700) return;
    navigation.navigate('BriefPost', { postId: id });
  }, [id, navigation]);

  const openProfile = useCallback((userId: string) => {
    if (!userId) return;
    if (userId === currentUserId) {
      routeRoundupUri(roundupUri('me'));
      return;
    }
    navigation.navigate('OtherUserProfile', { uid: userId });
  }, [currentUserId, navigation]);

  const openMention = useCallback((usernameValue: string) => {
    getProfileByUsername(usernameValue)
      .then(mentionedProfile => {
        if (mentionedProfile) openProfile(mentionedProfile.$id);
      })
      .catch(() => undefined);
  }, [openProfile]);

  const postHeader = (
      <View style={styles.header}>

        <View style={styles.left}>

          <TouchableOpacity
            accessibilityLabel={`Open ${username}'s profile`}
            accessibilityRole="button"
            activeOpacity={0.8}
            style={styles.avatar}
            onPress={() => openProfile(authorId)}>

            {avatarUrl && !avatarFailed ? (
              <Image source={{ uri: avatarUrl }} resizeMode="cover" style={styles.avatarImage} onError={() => setAvatarFailed(true)} />
            ) : (
              <CatAvatar seed={authorId || username} size={34} />
            )}

          </TouchableOpacity>

          <View style={styles.userInfo}>

            <TouchableOpacity
              accessibilityLabel={`Open ${username}'s profile`}
              accessibilityRole="button"
              activeOpacity={0.7}
              style={styles.profileTextButton}
              onPress={() => openProfile(authorId)}>

              <Text numberOfLines={1} style={styles.username}>
                {username}
              </Text>

            </TouchableOpacity>

            <View style={styles.metaRow}>
              {locationName ? (
                <View style={styles.locationRow}>
                  <MapPin color={palette.onSurfaceVariant} size={12} />
                  <Text numberOfLines={1} style={styles.locationText}>{locationName}</Text>
                  <Text style={styles.metaSeparator}>·</Text>
                </View>
              ) : null}
              <Text numberOfLines={1} style={styles.info}>{time}</Text>
            </View>
          </View>

        </View>

        <View style={styles.headerActions}>
          <InlineFollowButton userId={authorId} name={username} compact hideWhenFollowing />
          {visibleTaggedPeople.length ? (
            <TouchableOpacity
              ref={tagButtonRef}
              accessibilityLabel={`Show ${visibleTaggedPeople.length} tagged ${visibleTaggedPeople.length === 1 ? 'person' : 'people'}`}
              accessibilityRole="button"
              hitSlop={8}
              onPress={openTagList}
              style={styles.headerIconButton}>
              <UsersRound size={18} color={palette.onSurface} strokeWidth={2} />
            </TouchableOpacity>
          ) : null}
          {onMore ? <TouchableOpacity
            ref={moreButtonRef}
            accessibilityLabel="Post options"
            accessibilityRole="button"
            hitSlop={10}
            onPress={openPostOptions}
            style={styles.headerIconButton}>
            <ListFilter size={18} color={palette.onSurface} strokeWidth={2} />
          </TouchableOpacity> : null}
        </View>

      </View>

  );

  const mediaCaption = hasMedia && caption.trim() ? (
    <View testID="feed-media-caption" style={styles.captionContainer}>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.captionMeasure}>
      <MentionHashtagText
        onTextLayout={event => {
          const needsExpansion = event.nativeEvent.lines.length > 3;
          setCaptionNeedsExpansion(current => current === needsExpansion ? current : needsExpansion);
        }}
        tokenStyle={styles.captionToken}
        style={styles.caption}>
        {caption.trim()}
      </MentionHashtagText>
      </View>
      {expanded ? (
        <MentionHashtagText onMention={openMention} style={styles.caption} tokenStyle={styles.captionToken}>
          {caption.trim()}
        </MentionHashtagText>
      ) : (
        <View style={styles.collapsedCaptionRow}>
          <MentionHashtagText
            numberOfLines={3}
            onMention={openMention}
            style={[styles.caption, styles.collapsedCaptionText]}
            tokenStyle={styles.captionToken}>
            {caption.trim()}
          </MentionHashtagText>
          {captionNeedsExpansion ? (
            <TouchableOpacity
              accessibilityLabel="Expand caption"
              accessibilityRole="button"
              activeOpacity={0.75}
              hitSlop={6}
              onPress={() => setExpanded(true)}>
              <Text style={styles.seeMoreText}>see more</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}
      {expanded && captionNeedsExpansion ? (
        <TouchableOpacity
          accessibilityLabel="Collapse caption"
          accessibilityRole="button"
          activeOpacity={0.8}
          onPress={() => setExpanded(false)}>
          <Text style={styles.moreText}>See less</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  ) : null;

  const renderMediaItem = ({ item, index }: { item: string; index: number }) => {
    const itemIsVideo = isVideoAt(index);
    const itemHeight = hasCarousel
      ? carouselMediaHeight
      : itemIsVideo
        ? videoHeightFor(index)
        : photoHeightFor(photoDimensions[item]?.width, photoDimensions[item]?.height);
    const thumbnailUrl = itemIsVideo
      ? feedSizedThumbnail(mediaThumbnails?.[index] || getMuxThumbnail(item))
      : item;
    return (
      <TouchableOpacity
        key={`${id}-${index}`}
        testID={`feed-media-frame-${index}`}
        accessible={!itemIsVideo}
        accessibilityHint={itemIsVideo ? undefined : 'Tap to view photo, double tap to like or long press for post options'}
        accessibilityLabel={itemIsVideo ? undefined : `Post image ${index + 1} of ${images.length}`}
        accessibilityRole={itemIsVideo ? undefined : 'button'}
        style={[
          styles.mediaFrame,
          itemIsVideo ? styles.videoMediaFrame : styles.photoMediaFrame,
          { width: mediaWidth, height: itemHeight },
        ]}
        activeOpacity={1}
        delayLongPress={420}
        onLongPress={openPostOptionsAt}
        onPress={itemIsVideo ? undefined : event => handleImagePress(event, index)}>
        <View style={styles.mediaContainer}>
          {itemIsVideo ? (
            <FeedVideo
              active={isVisible && currentImage === index}
              opensInVids={!hasCarousel && openStandaloneVideoInVids}
              tapActionLabel={!hasCarousel && onStandaloneVideoPress ? 'Open full-screen videos' : undefined}
              exactFit={preserveMediaAspectRatio}
              fillFrame={isPortraitVideoPost && index === 0}
              letterbox={hasCarousel}
              muted={feedMuted}
              paused={videoPaused}
              preload={preloadVideo && currentImage === index}
              onAspectRatio={aspectRatio => {
                if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return;
                rememberFeedVideoAspectRatio(item, aspectRatio);
                if (!stableVideoFrame && !hasCarousel) {
                  setMeasuredVideoRatios(current => current[item] === aspectRatio ? current : { ...current, [item]: aspectRatio });
                }
                // Stable Home rows use this cache on their next mount.
              }}
              onRetryPlayback={onVideoRetry ? () => onVideoRetry(id, item) : undefined}
              onPress={handleVideoTap}
              onLongPress={openPostOptionsAt}
              onToggleMuted={() => setFeedMuted(current => !current)}
              thumbnailUrl={thumbnailUrl}
              uri={item}
            />
          ) : thumbnailUrl ? (
            <FeedImage
              visible={mediaVisible && currentImage === index}
              onDimensions={(sourceWidth, sourceHeight) => {
                if (!sourceWidth || !sourceHeight) return;
                rememberFeedPhotoDimensions(item, sourceWidth, sourceHeight);
                // Every slide shares one frame. Only the anchor photo can
                // change its height; other slide loads must not rerender the
                // entire feed card (and its nested list) during a fast fling.
                // Keep Home rows stable while photos decode during a fling;
                // the natural dimensions are cached for their next mount.
                if (!stableVideoFrame && (!hasCarousel || index === firstPhotoIndex)) {
                  setPhotoDimensions(current => {
                    const previous = current[item];
                    return previous?.width === sourceWidth && previous.height === sourceHeight
                      ? current
                      : { ...current, [item]: { width: sourceWidth, height: sourceHeight } };
                  });
                }
                if (index === 0) onMediaMeasured?.(id);
              }}
              resizeMode="cover"
              uri={thumbnailUrl}
            />
          ) : (
            <View style={styles.unavailableMedia}>
              <Text style={styles.unavailableMediaText}>Image unavailable</Text>
            </View>
          )}
          {itemIsVideo ? <VideoTextOverlay text={videoOverlayText} /> : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (

    <View ref={cardRef} style={[styles.container, compactFeedCard && styles.compactFeedCard, compactProfileCard && styles.compactProfileCard]}>
      {/* ---------- Header ---------- */}
      {postHeader}

      {mediaCaption}

      {/* ---------- Images ---------- */}

      {hasMedia && <>
      <View
        onLayout={event => {
          const nextWidth = Math.round(event.nativeEvent.layout.width);
          if (nextWidth > 0) setMediaWidth(current => current === nextWidth ? current : nextWidth);
        }}
        style={[styles.mediaStage, { height: activeMediaHeight }]}> 
      {hasCarousel ? <GestureScrollView
        testID="feed-media-carousel"
        horizontal
        pagingEnabled
        bounces={false}
        decelerationRate="fast"
        disableIntervalMomentum
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => {
          if (imageTapTimer.current) clearTimeout(imageTapTimer.current);
          imageTapTimer.current = undefined;
          if (carouselCountTimer.current) clearTimeout(carouselCountTimer.current);
          setShowCarouselCount(true);
        }}
        onScrollEndDrag={hideCarouselCountSoon}
        style={[styles.mediaList, { height: activeMediaHeight }, !isVideoAt(currentImage) && styles.photoMediaList]}
        onMomentumScrollEnd={(e) => {

          const index = Math.round(
            e.nativeEvent.contentOffset.x /
              mediaWidth,
          );

          setCurrentImage(current => current === index ? current : index);
          hideCarouselCountSoon();

        }}
      >
        {images.map((item, index) => (index === currentImage ||
          (!deferCarouselNeighbors && Math.abs(index - currentImage) <= 1))
          ? renderMediaItem({ item, index })
          : <View key={`${id}-${index}`} style={{ width: mediaWidth, height: carouselMediaHeight }} />)}
      </GestureScrollView> : renderMediaItem({ item: images[0], index: 0 })}

      {hasCarousel && showCarouselCount ? (
        <View pointerEvents="none" style={styles.mediaCountBadge}>
          <Text style={styles.mediaCountText}>{currentImage + 1} / {images.length}</Text>
        </View>
      ) : null}
      <MediaCornerOverlay width={mediaWidth} height={activeMediaHeight} color={palette.surface} />
      </View>

      {images.length > 1 && (

        <View style={styles.dotContainer}>

          {dots.map(index => <View
            key={index}
            style={[styles.dot, index === currentImage ? styles.selectedDot : styles.unselectedDot]}
          />)}

        </View>

      )}
      </>}

      {/* ---------- Caption ---------- */}

     

      {!hasMedia && (title || caption.trim()) ? <Pressable
        accessible={false}
        delayLongPress={420}
        onLongPress={openPostOptionsAt}
        onPress={openBriefPost}
        style={styles.articleContainer}>

          {title ? <Text style={styles.articleTitle}>{title}</Text> : null}
          {caption.trim() ? <>
            <Text
              onTextLayout={event => {
                const needsExpansion = event.nativeEvent.lines.length > 8;
                setArticleNeedsExpansion(current => current === needsExpansion ? current : needsExpansion);
              }}
              pointerEvents="none"
              style={[styles.articleBody, styles.articleMeasure]}>
              {caption}
            </Text>
            <Text numberOfLines={8} style={styles.articleBody}>{caption}</Text>
            {articleNeedsExpansion ? (
              <TouchableOpacity
                accessibilityLabel="Read full brief post"
                accessibilityRole="button"
                activeOpacity={0.75}
                onPress={event => { event.stopPropagation(); openBriefPost(); }}
                style={styles.articleMoreButton}>
                <Text style={styles.moreText}>See more</Text>
              </TouchableOpacity>
            ) : null}
          </> : null}

        </Pressable> : null}

      {/* Interactions intentionally follow the complete content. This keeps
          text/article posts readable before the action row. */}
      <View style={[styles.actions, hasCarousel && styles.carouselActions]}>
        <View style={styles.viewMetricSlot}>
          <View accessible accessibilityLabel={viewMetric ? `${viewMetric} views` : 'No views yet'} style={styles.headerMetric}>
            <Eye size={21} color={palette.onSurface} />
            {viewMetric ? <Text style={styles.headerMetricText}>{viewMetric}</Text> : null}
          </View>
        </View>
        <View style={[styles.actionCluster, styles.leftActions]}>
          <Animated.View style={{ transform: [{ scale: likeScale }] }}>
            <TouchableOpacity
              accessibilityLabel={liked ? 'Unlike post' : 'Like post'}
              accessibilityRole="button"
              accessibilityState={{ selected: liked }}
              hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
              style={styles.actionButton}
              activeOpacity={0.75}
              delayLongPress={400}
              onLongPress={() => setLikedByOpen(true)}
              onPress={() => {
                animateLikeButton();
                onLike(id);
              }}>
              <View ref={likeButtonRef} style={styles.actionIconWell}>
                <Heart
                  color={liked ? Colors.like : palette.onSurface}
                  fill={liked ? Colors.like : 'none'}
                  size={ACTION_ICON_SIZE}
                  strokeWidth={2.15}
                />
              </View>
              {likeMetric ? <Text style={styles.actionText}>{likeMetric}</Text> : null}
            </TouchableOpacity>
          </Animated.View>
          <Animated.View style={{ transform: [{ scale: dislikeScale }] }}>
            <TouchableOpacity
              accessibilityLabel={disliked ? 'Remove dislike' : 'Dislike post'}
              accessibilityRole="button"
              accessibilityState={{ selected: disliked }}
              hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
              style={styles.actionButton}
              activeOpacity={0.75}
              onPress={() => {
                animateDislikeButton();
                onDislike(id);
              }}>
              <View style={styles.actionIconWell}>
                <ThumbsDown
                  color={palette.onSurface}
                  fill={disliked ? palette.onSurface : 'none'}
                  size={SECONDARY_ACTION_ICON_SIZE}
                  strokeWidth={disliked ? 1.6 : 2.15}
                />
              </View>
              {dislikeMetric ? <Text style={styles.actionText}>{dislikeMetric}</Text> : null}
            </TouchableOpacity>
          </Animated.View>
        </View>

        <View style={[styles.actionCluster, styles.centerActions]}>
          <TouchableOpacity
            accessibilityLabel={commentMetric ? `Open comments, ${commentMetric}` : 'Open comments'}
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
            style={styles.actionButton}
            activeOpacity={0.75}
            onPress={() => hasMedia ? onComment(id) : openBriefPost()}>
            <View style={styles.actionIconWell}>
              <MessageCircle size={SECONDARY_ACTION_ICON_SIZE} color={palette.onSurface} strokeWidth={2.15} />
            </View>
            {commentMetric ? <Text style={styles.actionText}>{commentMetric}</Text> : null}
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityLabel={shareMetric ? `Share post, ${shareMetric} shares` : 'Share post'}
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4, left: 1, right: 1 }}
            style={styles.actionButton}
            activeOpacity={0.75}
            onPress={() => onShare(
              id,
              [title?.trim(), caption.trim()].filter(Boolean).join('\n'),
              images[currentImage] || '',
              !hasCarousel && Boolean(
                (mediaTypes?.[currentImage] || mediaType || '').includes('video') ||
                /(^https:\/\/stream\.mux\.com\/)|\.m3u8(?:\?|$)/i.test(images[currentImage] || ''),
              ),
            )}>
            <View style={styles.actionIconWell}>
              <PostShareIcon size={SECONDARY_ACTION_ICON_SIZE} color={palette.onSurface} />
            </View>
            {shareMetric ? <Text style={styles.actionText}>{shareMetric}</Text> : null}
          </TouchableOpacity>
        </View>

        <Animated.View style={[styles.rightActions, { transform: [{ scale: saveScale }] }]}>
          <TouchableOpacity
            accessibilityLabel={saved
              ? `Remove saved post${saves > 0 ? `, ${saves} saves` : ''}`
              : `Save post${saves > 0 ? `, ${saves} saves` : ''}`}
            accessibilityRole="button"
            accessibilityState={{ selected: saved }}
            hitSlop={8}
            style={styles.saveButton}
            activeOpacity={0.75}
            onPress={() => {
              animateSaveButton();
              onSave?.(id);
            }}>
            <View style={styles.actionIconWell}>
              <Bookmark size={ACTION_ICON_SIZE} color={palette.onSurface} fill={saved ? palette.onSurface : 'none'} strokeWidth={2.15} />
            </View>
            {saveMetric ? <Text style={styles.actionText}>{saveMetric}</Text> : null}
          </TouchableOpacity>
        </Animated.View>
      </View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.heartContainer,
          {
            opacity: heartOpacity,
            transform: [
              { translateX: heartPosition.x },
              { translateY: heartPosition.y },
              { scale: heartScale },
            ],
          },
        ]}>
        <Heart size={76} color="#FF2D55" fill="#FF2D55" />
      </Animated.View>

      {likedByOpen ? (
        <LikedBySheet
          visible
          postId={id}
          onClose={() => setLikedByOpen(false)}
          onOpenProfile={openProfile}
        />
      ) : null}

      <Modal
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={() => setTagListAnchor(null)}
        transparent
        visible={Boolean(tagListAnchor)}>
        <Pressable
          accessibilityLabel="Close tagged people list"
          accessibilityRole="button"
          onPress={() => setTagListAnchor(null)}
          style={styles.tagOverlay}>
          {tagListAnchor ? (
            <Pressable
              accessibilityViewIsModal
              onPress={event => event.stopPropagation()}
              style={[styles.tagPopover, { right: tagListAnchor.right, top: tagListAnchor.top }]}>
              <Text style={styles.tagPopoverTitle}>Tagged people</Text>
              <ScrollView bounces={false} showsVerticalScrollIndicator={false}>
                {visibleTaggedPeople.map(person => (
                  <TouchableOpacity
                    accessibilityLabel={`Open @${person.username.replace(/^@/, '')}'s profile`}
                    accessibilityRole="button"
                    activeOpacity={0.72}
                    key={person.id}
                    onPress={() => {
                      setTagListAnchor(null);
                      openProfile(person.id);
                    }}
                    style={styles.tagPersonRow}>
                    <TaggedPersonAvatar avatarUrl={person.avatarUrl} id={person.id} username={person.username} />
                    <View style={styles.tagPersonText}>
                      <Text numberOfLines={1} style={styles.tagPersonName}>{person.name || person.username}</Text>
                      <Text numberOfLines={1} style={styles.tagPersonUsername}>@{person.username.replace(/^@/, '')}</Text>
                    </View>
                    {person.id === currentUserId && authorId !== currentUserId ? (
                      <TouchableOpacity accessibilityLabel="Remove me from this post" accessibilityRole="button" onPress={event => {
                        event.stopPropagation();
                        Alert.alert('Remove your tag?', 'This post will no longer appear in your tagged posts.', [
                          { text: 'Cancel', style: 'cancel' },
                          { text: 'Remove', style: 'destructive', onPress: () => {
                            removeOwnPostTag(id).then(() => {
                              setRemovedOwnTag(true);
                              setTagListAnchor(null);
                            }).catch(() => Alert.alert('Could not remove tag', 'Please try again.'));
                          } },
                        ]);
                      }}><Text style={styles.removeOwnTag}>Remove me</Text></TouchableOpacity>
                    ) : null}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

    </View>

  );

});
const tagPersonAvatarStyle = { borderRadius: 17, height: 34, width: 34 } as const;

const createStyles = (palette: AppearanceColors) => StyleSheet.create({

  container: {
    backgroundColor: palette.surface,
    borderRadius: Radius.lg,
    marginBottom: 0.5,
    overflow: 'hidden',
  },
  compactProfileCard: { marginHorizontal: 14 },
  compactFeedCard: { marginHorizontal: 6 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 6,
  },

  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },

  userInfo: {
    flex: 1,
    minWidth: 0,
  },

  profileTextButton: { alignSelf: 'flex-start', maxWidth: '100%' },

  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    marginLeft: 8,
  },

  headerIconButton: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 36,
  },

  headerMetric: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },

  headerMetricText: {
    color: palette.onSurface,
    fontSize: Fonts.tiny,
    fontWeight: '600',
  },

  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    overflow: 'hidden',
    flexShrink: 0,
    backgroundColor: 'transparent',

    justifyContent: 'center',
    alignItems: 'center',

    marginRight: 8,
  },

  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 17,
  },

  username: {
    fontSize: Fonts.body,
    fontWeight: '700',
    color: palette.onSurface,
  },

  info: {
    fontSize: Fonts.small,
    color: palette.onSurfaceVariant,
  },
  locationRow: { alignItems: 'center', flexDirection: 'row', flexShrink: 1 },
  locationText: { color: palette.onSurfaceVariant, flexShrink: 1, fontSize: Fonts.small, marginLeft: 2 },
  metaRow: { alignItems: 'center', flexDirection: 'row', marginTop: 2 },
  metaSeparator: { color: palette.onSurfaceVariant, fontSize: Fonts.small, marginHorizontal: 3 },
  tagOverlay: { backgroundColor: 'rgba(0,0,0,0.16)', flex: 1 },
  tagPopover: {
    backgroundColor: palette.elevation.level3,
    borderColor: palette.outlineVariant,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    maxHeight: 320,
    paddingBottom: 8,
    position: 'absolute',
    width: 232,
  },
  tagPopoverTitle: { color: palette.onSurface, fontSize: Fonts.label, fontWeight: '700', paddingHorizontal: 14, paddingVertical: 12 },
  tagPersonRow: { alignItems: 'center', flexDirection: 'row', minHeight: 62, paddingHorizontal: 12 },
  tagPersonAvatar: { borderRadius: 17, height: 34, width: 34 },
  tagPersonText: { flex: 1, marginLeft: 10 },
  tagPersonName: { color: palette.onSurface, fontSize: Fonts.label, fontWeight: '700' },
  tagPersonUsername: { color: palette.onSurfaceVariant, fontSize: Fonts.small, marginTop: 2 },
  removeOwnTag: { color: palette.error, fontSize: Fonts.small, fontWeight: '700' },

  // Clip rectangular overflow once; the stage's antialiased corner overlay
  // supplies the visual rounding without stacking two hard rounded clips.
  mediaFrame: { overflow: 'hidden' },
  mediaStage: { overflow: 'hidden', position: 'relative' },
  videoMediaFrame: { backgroundColor: '#0B0B0C' },
  photoMediaFrame: { backgroundColor: palette.surface },

  mediaContainer: {
    flex: 1,
    overflow: 'hidden',
  },
  mediaCountBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.58)',
    borderRadius: 12,
    bottom: 10,
    justifyContent: 'center',
    left: 12,
    minHeight: 24,
    paddingHorizontal: 9,
    position: 'absolute',
  },
  mediaCountText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.15,
  },

  mediaList: {
    backgroundColor: '#0B0B0C',
  },
  photoMediaList: { backgroundColor: palette.surface },

  unavailableMedia: {
    alignItems: 'center',
    flex: 1,
    backgroundColor: '#0B0B0C',
    justifyContent: 'center',
  },
  unavailableMediaText: { color: palette.inverseOnSurface, fontSize: 13, fontWeight: '700' },
  heartContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    zIndex: 12,
  },

  dotContainer: {
    alignSelf: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 0,
    marginTop: 5,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 1,
  },

  dot: {
    width: 5,
    height: 5,
    borderRadius: 999,
    backgroundColor: palette.onSurface,
    marginHorizontal: 2,
  },
  selectedDot: { opacity: 1 },
  unselectedDot: { opacity: 0.28 },

  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    paddingHorizontal: 12,
    paddingBottom: 4,
    paddingTop: 4,
  },
  carouselActions: { paddingTop: 0 },

  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
  },

  actionIconWell: {
    alignItems: 'center',
    borderRadius: 17,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },

  actionCluster: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 1,
  },

  leftActions: { justifyContent: 'flex-start' },
  centerActions: { justifyContent: 'flex-start', marginLeft: 3 },
  viewMetricSlot: { alignItems: 'flex-start', bottom: 4, justifyContent: 'center', left: 12, minHeight: 44, position: 'absolute' },
  rightActions: { alignItems: 'flex-end', bottom: 4, position: 'absolute', right: 12 },

  saveButton: { alignItems: 'center', flexDirection: 'row', minHeight: 44, justifyContent: 'center' },

  actionText: {
    marginLeft: 3,

    color: palette.onSurface,

    fontSize: Fonts.tiny,
    fontWeight: '600',
  },

  captionContainer: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 12,
    paddingTop: 2,
  },
  captionMeasure: { left: Spacing.md, opacity: 0, position: 'absolute', right: Spacing.md },
  collapsedCaptionRow: { alignItems: 'flex-start' },
  collapsedCaptionText: { alignSelf: 'stretch', minWidth: 0 },
  seeMoreText: { color: palette.onSurfaceVariant, fontSize: 15, fontWeight: '600', lineHeight: 21, marginLeft: 3 },
  articleContainer: {
    backgroundColor: palette.elevation.level1,
    borderRadius: 18,
    marginBottom: 4,
    marginHorizontal: 12,
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  articleTitle: { color: palette.onSurface, fontSize: 20, fontWeight: '800', letterSpacing: -0.35, lineHeight: 26 },
  articleBody: { color: palette.onSurface, fontSize: 16, lineHeight: 24, marginTop: 8 },
  articleMeasure: { left: 14, opacity: 0, position: 'absolute', right: 14 },
  articleMoreButton: { alignSelf: 'flex-start', minHeight: 36, paddingTop: 6 },

  caption: {
    color: palette.onSurface,

    fontSize: 15,
    lineHeight: 21,
  },
  captionToken: { color: palette.onSurface, fontWeight: '700' },

  moreText: {
    marginTop: 4,

    color: palette.onSurfaceVariant,

    fontWeight: '700',

    fontSize: Fonts.small,
  },

});

const stylesByPalette = new WeakMap<AppearanceColors, ReturnType<typeof createStyles>>();

function getStyles(palette: AppearanceColors): ReturnType<typeof createStyles> {
  let styles = stylesByPalette.get(palette);
  if (!styles) {
    styles = createStyles(palette);
    stylesByPalette.set(palette, styles);
  }
  return styles;
}
