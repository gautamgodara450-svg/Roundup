import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Alert, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TouchableRipple } from 'react-native-paper';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import Video from 'react-native-video';
import { ArrowLeft, Download, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react-native';
import type { RootStackParamList } from '../navigation/types';
import RoundupLoader from '../components/RoundupLoader';
import RoundupStatusBar from '../components/RoundupStatusBar';
import { getAppwriteFileIdFromViewUrl, getAppwriteRealtimeJwt } from '../services/appwrite';
import { appConfig } from '../config/environment';
import { roundupDarkTheme } from '../theme/material3';
import { saveChatMediaToDevice } from '../services/saveChatMedia';
import { showActionFeedback } from '../utils/actionFeedback';

type Props = NativeStackScreenProps<RootStackParamList, 'VideoViewer'>;
const palette = roundupDarkTheme.colors;

export default function VideoViewerScreen({ navigation, route }: Props) {
  const isFocused = useIsFocused();
  const videoUrl = route?.params?.video ?? '';
  const canSaveVideo = Boolean(videoUrl) && !/\.m3u8(?:\?|$)/i.test(videoUrl);
  const title = route?.params?.title ?? '';
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(Boolean(videoUrl));
  const [failed, setFailed] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [requestHeaders, setRequestHeaders] = useState<Record<string, string>>();
  const [authorizationReady, setAuthorizationReady] = useState(!getAppwriteFileIdFromViewUrl(videoUrl));
  const authorizationGeneration = useRef(0);

  const authorizeVideo = useCallback(async () => {
    const requestGeneration = ++authorizationGeneration.current;
    if (!getAppwriteFileIdFromViewUrl(videoUrl)) {
      setRequestHeaders(undefined);
      setAuthorizationReady(true);
      return;
    }
    setAuthorizationReady(false);
    try {
      const jwt = await getAppwriteRealtimeJwt();
      if (requestGeneration !== authorizationGeneration.current) return;
      setRequestHeaders({
        'X-Appwrite-JWT': jwt,
        'X-Appwrite-Project': appConfig.appwriteProjectId,
      });
      setAuthorizationReady(true);
    } catch {
      if (requestGeneration !== authorizationGeneration.current) return;
      setLoading(false);
      setFailed(true);
    }
  }, [videoUrl]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    setPaused(false);
    setMuted(true);
    setFailed(false);
    setLoading(Boolean(videoUrl));
    authorizeVideo().catch(() => undefined);
    return () => { authorizationGeneration.current += 1; };
  }, [authorizeVideo, videoUrl]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <RoundupStatusBar backgroundColor={palette.background} barStyle="light-content" translucent={false} />
      <View style={styles.header}>
        <TouchableRipple
          accessibilityLabel="Go back"
          accessibilityRole="button"
          borderless
          rippleColor={palette.secondaryContainer}
          onPress={() => navigation.goBack()}
          style={styles.headerButton}>
          <ArrowLeft size={25} color={palette.onSurface} />
        </TouchableRipple>
        <Text numberOfLines={1} style={styles.title}>{title || 'Video'}</Text>
        {canSaveVideo ? <TouchableRipple
          accessibilityLabel="Save video to device"
          accessibilityRole="button"
          borderless
          rippleColor={palette.secondaryContainer}
          style={styles.headerButton}
          onPress={() => saveChatMediaToDevice(videoUrl, 'video')
            .then(() => showActionFeedback('Video saved to your device'))
            .catch(error => Alert.alert('Could not save video', error instanceof Error ? error.message : 'Please try again.'))}>
          <Download size={22} color={palette.onSurface} />
        </TouchableRipple> : <View style={styles.headerSpacer} />}
      </View>

      {videoUrl && authorizationReady ? (
        <Pressable
          accessibilityLabel={paused ? 'Play video' : 'Pause video'}
          accessibilityRole="button"
          style={styles.player}
          onPress={() => setPaused(current => !current)}>
          <Video
            key={`${videoUrl}-${retryVersion}`}
            source={{ uri: videoUrl, headers: requestHeaders }}
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
            repeat
            paused={paused || failed || !isFocused || !isAppActive}
            muted={muted}
            controls={false}
            onLoadStart={() => setLoading(true)}
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
          />
          {loading && !failed && <RoundupLoader size="medium" style={styles.loader} tone="dark" />}
          {failed && (
            <TouchableRipple
              accessibilityRole="button"
              accessibilityLabel="Retry loading video"
              style={styles.retryButton}
              onPress={event => {
                event.stopPropagation();
                setFailed(false);
                setLoading(true);
                setRetryVersion(current => current + 1);
                authorizeVideo().catch(() => undefined);
              }}>
              <View style={styles.retryContent}>
                <RotateCcw size={17} color={palette.onSecondaryContainer} />
                <Text style={styles.retryText}>Retry video</Text>
              </View>
            </TouchableRipple>
          )}
          {!loading && !failed && paused && (
            <View pointerEvents="none" style={styles.playOverlay}><Play size={36} color={palette.onSurface} fill={palette.onSurface} /></View>
          )}
        </Pressable>
      ) : failed || !videoUrl ? (
        <View style={styles.player}>
          <Text style={styles.errorText}>Video unavailable</Text>
          {videoUrl ? (
            <TouchableRipple
              accessibilityRole="button"
              accessibilityLabel="Retry loading video"
              style={[styles.retryButton, styles.outerRetryButton]}
              onPress={() => {
                setFailed(false);
                setLoading(true);
                setRetryVersion(current => current + 1);
                authorizeVideo().catch(() => undefined);
              }}>
              <View style={styles.retryContent}>
                <RotateCcw size={17} color={palette.onSecondaryContainer} />
                <Text style={styles.retryText}>Retry video</Text>
              </View>
            </TouchableRipple>
          ) : null}
        </View>
      ) : (
        <View style={styles.player}><RoundupLoader size="medium" tone="dark" /></View>
      )}

      <View style={styles.controls}>
        <TouchableRipple accessibilityLabel={muted ? 'Unmute video' : 'Mute video'} accessibilityRole="button" borderless style={styles.controlButton} onPress={() => setMuted(current => !current)}>
          {muted ? <VolumeX size={20} color={palette.onSecondaryContainer} /> : <Volume2 size={20} color={palette.onSecondaryContainer} />}
        </TouchableRipple>
        <TouchableRipple accessibilityLabel={paused ? 'Play video' : 'Pause video'} accessibilityRole="button" borderless style={styles.controlButton} onPress={() => setPaused(current => !current)}>
          {paused ? <Play size={20} color={palette.onSecondaryContainer} fill={palette.onSecondaryContainer} /> : <Pause size={20} color={palette.onSecondaryContainer} fill={palette.onSecondaryContainer} />}
        </TouchableRipple>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { backgroundColor: palette.background, flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', height: 64, justifyContent: 'space-between', paddingHorizontal: 18 },
  headerButton: { alignItems: 'center', borderRadius: 22, height: 44, justifyContent: 'center', overflow: 'hidden', width: 44 },
  title: { color: palette.onSurface, flex: 1, fontSize: 16, fontWeight: '800', marginHorizontal: 18, textAlign: 'center' },
  headerSpacer: { width: 44 },
  player: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  loader: { position: 'absolute' },
  playOverlay: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.48)', borderRadius: 32, height: 64, justifyContent: 'center', width: 64 },
  errorText: { color: palette.onSurfaceVariant, fontSize: 15, fontWeight: '700' },
  retryButton: { backgroundColor: palette.secondaryContainer, borderRadius: 18, overflow: 'hidden' },
  retryContent: { alignItems: 'center', flexDirection: 'row', gap: 7, paddingHorizontal: 15, paddingVertical: 10 },
  outerRetryButton: { marginTop: 16 },
  retryText: { color: palette.onSecondaryContainer, fontSize: 14, fontWeight: '800' },
  controls: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'center', paddingBottom: 16, paddingTop: 10 },
  controlButton: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 22, height: 44, justifyContent: 'center', overflow: 'hidden', width: 44 },
});
