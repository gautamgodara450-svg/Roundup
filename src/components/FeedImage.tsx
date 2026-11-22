import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { RefreshCw } from 'lucide-react-native';
import { useAppearance } from '../context/AppearanceContext';
import useVisibleMediaRetry from '../hooks/useVisibleMediaRetry';

const loadingCat = require('../assets/roundup-loader-cat.png');

type Props = {
  onDimensions: (width?: number, height?: number) => void;
  resizeMode?: 'contain' | 'cover';
  uri: string;
  visible?: boolean;
};

/** Network image with a deterministic timeout and an explicit retry state. */
function FeedImage({ onDimensions, resizeMode = 'cover', uri, visible = true }: Props) {
  const { theme } = useAppearance();
  const onDimensionsRef = useRef(onDimensions);
  onDimensionsRef.current = onDimensions;
  const imageSource = useMemo(() => ({ uri, cache: 'force-cache' as const }), [uri]);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  const retryImage = useCallback(() => {
    setFailed(false);
    setLoaded(false);
    setRetryVersion(current => current + 1);
  }, []);
  useVisibleMediaRetry(visible, failed, retryImage, uri);

  const handleFailure = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = undefined;
    setFailed(true);
  }, []);

  useEffect(() => {
    let active = true;
    setFailed(false);
    setLoaded(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      if (!active) return;
      handleFailure();
    }, 15_000);

    return () => {
      active = false;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = undefined;
    };
  }, [handleFailure, retryVersion, uri]);

  if (failed) {
    return (
      <View style={styles.failed}>
        <Text style={styles.failedText}>Image unavailable</Text>
        <TouchableOpacity
          accessibilityLabel="Retry loading image"
          accessibilityRole="button"
          onPress={retryImage}
          style={styles.retryButton}>
          <RefreshCw color="#FFFFFF" size={14} />
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.surface }]}>
      {!loaded ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[styles.loading, { backgroundColor: theme.colors.surface }]}>
          <Image resizeMode="contain" source={loadingCat} style={styles.loadingCat} />
        </View>
      ) : null}
      <Image
        key={`${uri}-${retryVersion}`}
        fadeDuration={0}
        onError={handleFailure}
        onLoad={({ nativeEvent }) => {
          if (timeoutRef.current) clearTimeout(timeoutRef.current);
          timeoutRef.current = undefined;
          setLoaded(true);
          onDimensionsRef.current(nativeEvent.source?.width, nativeEvent.source?.height);
        }}
        progressiveRenderingEnabled
        resizeMethod="resize"
        resizeMode={resizeMode}
        source={imageSource}
        style={[styles.image, !loaded && styles.pending]}
      />
    </View>
  );
}

// Feed cards update viewability, counts and playback state while scrolling.
// None of those changes should make an already-loaded photo render again.
export default memo(FeedImage, (previous, next) =>
  previous.uri === next.uri && previous.resizeMode === next.resizeMode && previous.visible === next.visible);

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  failed: { alignItems: 'center', backgroundColor: '#0B0B0C', flex: 1, justifyContent: 'center' },
  failedText: { color: '#D1D5DB', fontSize: 13, fontWeight: '700' },
  image: { height: '100%', width: '100%' },
  loading: { alignItems: 'center', bottom: 0, justifyContent: 'center', left: 0, position: 'absolute', right: 0, top: 0 },
  loadingCat: { height: 30, width: 30 },
  pending: { opacity: 0 },
  retryButton: { alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: 16, flexDirection: 'row', gap: 6, marginTop: 10, paddingHorizontal: 12, paddingVertical: 7 },
  retryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
});
