import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import Video, { type VideoRef } from 'react-native-video';
import { Play, RefreshCw, Volume2, VolumeX } from 'lucide-react-native';
import { roundupDarkTheme } from '../theme/material3';
import useVisibleMediaRetry from '../hooks/useVisibleMediaRetry';

const loadingCat = require('../assets/roundup-loader-cat.png');
const palette = roundupDarkTheme.colors;
const PLAYER_RELEASE_GRACE_MS = 700;

type Props = {
  active: boolean;
  exactFit?: boolean;
  fillFrame?: boolean;
  letterbox?: boolean;
  muted: boolean;
  paused?: boolean;
  opensInVids?: boolean;
  tapActionLabel?: string;
  onAspectRatio?: (aspectRatio: number) => void;
  onRetryPlayback?: () => Promise<void>;
  onPress: (event: any, positionSeconds: number) => void;
  onLongPress?: (event: any) => void;
  onToggleMuted: () => void;
  preload?: boolean;
  thumbnailUrl?: string;
  uri: string;
};

/**
 * A feed-scoped player: it avoids opening streams before a card becomes
 * visible, autoplays only the active card, and always rewinds when it leaves
 * the viewport.
 */
export default memo(function FeedVideo({ active, exactFit = false, fillFrame = false, letterbox = false, muted, opensInVids = true, tapActionLabel, onAspectRatio, onRetryPlayback, onLongPress, onPress, onToggleMuted, paused = false, preload = false, thumbnailUrl, uri }: Props) {
  const videoRef = useRef<VideoRef>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const longPressAt = useRef(0);
  const playbackPosition = useRef(0);
  const needsRewind = useRef(false);
  const [failed, setFailed] = useState(false);
  const [firstFrameReady, setFirstFrameReady] = useState(false);
  const [loading, setLoading] = useState(active);
  const [retryVersion, setRetryVersion] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [keepPlayer, setKeepPlayer] = useState(active || preload);
  const retryInFlight = useRef(false);
  const retryGeneration = useRef(0);
  const retryPlayback = useCallback(async () => {
    if (retryInFlight.current) return;
    retryInFlight.current = true;
    const generation = retryGeneration.current;
    setRetrying(true);
    try {
      await onRetryPlayback?.();
      if (generation !== retryGeneration.current) return;
      setFailed(false);
      setFirstFrameReady(false);
      setLoading(true);
      setRetryVersion(current => current + 1);
    } catch {
      if (generation === retryGeneration.current) setFailed(true);
    } finally {
      if (generation === retryGeneration.current) {
        retryInFlight.current = false;
        setRetrying(false);
      }
    }
  }, [onRetryPlayback]);
  const videoSource = useMemo(() => ({
    bufferConfig: {
      backBufferDurationMs: 0,
      bufferForPlaybackAfterRebufferMs: 750,
      bufferForPlaybackMs: 250,
      cacheSizeMB: 64,
      initialBitrate: 1_000_000,
      maxBufferMs: 10_000,
      minBufferMs: 1_500,
    },
    minLoadRetryCount: 2,
    uri,
  }), [uri]);
  const thumbnailSource = useMemo(() => thumbnailUrl ? { uri: thumbnailUrl } : undefined, [thumbnailUrl]);
  const mediaResizeMode = fillFrame && !letterbox && !exactFit ? 'cover' as const : 'contain' as const;
  const videoStyle = [styles.video, (fillFrame || letterbox || exactFit) && styles.fillVideo, letterbox && styles.letterboxVideo];

  const clearLoadTimeout = () => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = undefined;
  };

  const startLoadTimeout = () => {
    clearLoadTimeout();
    timeoutRef.current = setTimeout(() => {
      setLoading(false);
      setFailed(true);
    }, 20_000);
  };

  useEffect(() => {
    if (!active) {
      playbackPosition.current = 0;
      // Pausing is immediate. Seeking every player as it leaves the viewport
      // competes with a fast fling on the native/UI thread; rewind only if
      // this same player is reused before its release timer expires.
      needsRewind.current = true;
    } else if (needsRewind.current) {
      needsRewind.current = false;
      videoRef.current?.seek(0);
    }
  }, [active]);

  useEffect(() => {
    retryGeneration.current += 1;
    retryInFlight.current = false;
    setRetrying(false);
    clearLoadTimeout();
    playbackPosition.current = 0;
    needsRewind.current = false;
    setFailed(false);
    setFirstFrameReady(false);
    setRetryVersion(0);
    return () => { retryGeneration.current += 1; };
  }, [uri]);

  // Preloading is not a viewport visit. Retry failures only when the card
  // becomes active, avoiding off-screen network churn and decoder work.
  useVisibleMediaRetry(active, failed, retryPlayback, uri);

  useEffect(() => {
    if (active || preload) return;
    clearLoadTimeout();
    setLoading(false);
  }, [active, preload]);

  useEffect(() => {
    if (active || preload) {
      setKeepPlayer(true);
      return;
    }
    const timer = setTimeout(() => {
      setKeepPlayer(false);
      setFirstFrameReady(false);
    }, PLAYER_RELEASE_GRACE_MS);
    return () => clearTimeout(timer);
  }, [active, preload]);

  useEffect(() => () => clearLoadTimeout(), []);

  const handleLongPress = (event: any) => {
    longPressAt.current = Date.now();
    onLongPress?.(event);
  };
  const handlePress = (event: any) => {
    if (Date.now() - longPressAt.current < 700) return;
    onPress(event, playbackPosition.current);
  };
  const touchLabel = `${tapActionLabel || (opensInVids ? 'Open video in Vids' : 'Pause or play video')}; double tap to like; long press for post options`;

  if (!active && !preload && !keepPlayer) {
    return (
      <View style={[styles.container, letterbox && styles.letterboxContainer]}>
        {thumbnailUrl
          ? <Image resizeMethod="resize" resizeMode={mediaResizeMode} source={thumbnailSource!} style={videoStyle} />
          : <View style={[styles.placeholder, letterbox && styles.letterboxContainer]}><Image resizeMode="contain" source={loadingCat} style={styles.loadingCat} /></View>}
        <Pressable
          accessibilityLabel={touchLabel}
          accessibilityRole="button"
          delayLongPress={420}
          onLongPress={handleLongPress}
          onPress={handlePress}
          style={styles.touchLayer}
        />
      </View>
    );
  }

  if (failed) {
    return (
      <View style={[styles.failed, letterbox && styles.letterboxContainer]}>
        <Text style={styles.failedText}>Video unavailable</Text>
        <TouchableOpacity
          accessibilityLabel="Retry loading video"
          accessibilityRole="button"
          disabled={retrying}
          onPress={retryPlayback}
          style={styles.retryButton}>
          <RefreshCw color={palette.onSurface} size={14} />
          <Text style={styles.retryText}>{retrying ? 'Retrying…' : 'Retry'}</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.container, letterbox && styles.letterboxContainer]}>
      <Video
        key={`${uri}-${retryVersion}`}
        ref={videoRef}
        controls={false}
        muted={muted}
        onBuffer={({ isBuffering }) => setLoading(isBuffering)}
        onError={() => {
          clearLoadTimeout();
          setLoading(false);
          setFailed(true);
        }}
        onLoad={data => {
          clearLoadTimeout();
          setLoading(false);
          const sourceWidth = data.naturalSize?.width;
          const sourceHeight = data.naturalSize?.height;
          if (sourceWidth && sourceHeight) onAspectRatio?.(sourceWidth / sourceHeight);
        }}
        onLoadStart={() => {
          playbackPosition.current = 0;
          setFirstFrameReady(false);
          setLoading(true);
          startLoadTimeout();
        }}
        onReadyForDisplay={() => {
          clearLoadTimeout();
          setFirstFrameReady(true);
          setLoading(false);
        }}
        onProgress={({ currentTime }) => {
          if (Number.isFinite(currentTime) && currentTime >= 0) playbackPosition.current = currentTime;
        }}
        paused={!active || paused}
        playInBackground={false}
        playWhenInactive={false}
        repeat
        resizeMode={mediaResizeMode}
        source={videoSource}
        style={videoStyle}
      />

      {thumbnailUrl && !firstFrameReady ? (
        <Image
          resizeMethod="resize"
          resizeMode={mediaResizeMode}
          source={thumbnailSource!}
          style={[...videoStyle, styles.startupPoster]}
        />
      ) : null}

      <Pressable
        accessibilityLabel={touchLabel}
        accessibilityRole="button"
        delayLongPress={420}
        onLongPress={handleLongPress}
        onPress={handlePress}
        style={styles.touchLayer}
      />

      {paused && active ? (
        <View pointerEvents="none" style={styles.pausedIndicator}>
          <Play size={24} color="#FFFFFF" fill="#FFFFFF" />
        </View>
      ) : null}

      {loading && (!thumbnailUrl || firstFrameReady) ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={styles.loading}>
          <Image resizeMode="contain" source={loadingCat} style={styles.loadingCat} />
        </View>
      ) : null}

      <TouchableOpacity
        accessibilityLabel={muted ? 'Turn video sound on' : 'Mute video'}
        accessibilityRole="button"
        activeOpacity={0.8}
        onPress={event => {
          event.stopPropagation();
          onToggleMuted();
        }}
        style={styles.muteButton}>
        {muted ? <VolumeX color={palette.onSurface} size={17} /> : <Volume2 color={palette.onSurface} size={17} />}
      </TouchableOpacity>
    </View>
  );
});

const styles = StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1, overflow: 'hidden' },
  failed: { alignItems: 'center', backgroundColor: palette.background, flex: 1, justifyContent: 'center' },
  failedText: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '700' },
  loading: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.14)', bottom: 0, justifyContent: 'center', left: 0, position: 'absolute', right: 0, top: 0 },
  loadingCat: { height: 30, width: 30 },
  muteButton: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.62)', borderRadius: 18, bottom: 12, height: 36, justifyContent: 'center', position: 'absolute', right: 12, width: 36, zIndex: 4 },
  placeholder: { alignItems: 'center', backgroundColor: palette.background, flex: 1, justifyContent: 'center' },
  pausedIndicator: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.46)', borderRadius: 24, height: 48, justifyContent: 'center', left: '50%', marginLeft: -24, marginTop: -24, position: 'absolute', top: '50%', width: 48, zIndex: 3 },
  retryButton: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 16, flexDirection: 'row', gap: 6, marginTop: 10, paddingHorizontal: 12, paddingVertical: 7 },
  retryText: { color: palette.onSurface, fontSize: 12, fontWeight: '800' },
  startupPoster: { left: 0, position: 'absolute', top: 0, zIndex: 1 },
  touchLayer: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 2 },
  video: {
    backgroundColor: palette.background,
    height: '100%',
    transform: [{ scaleX: 1.05 }],
    width: '100%',
  },
  fillVideo: { transform: [{ scaleX: 1 }] },
  letterboxContainer: { backgroundColor: '#000000' },
  letterboxVideo: { backgroundColor: '#000000' },
});
