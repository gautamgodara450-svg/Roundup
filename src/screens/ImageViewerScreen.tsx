import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, BackHandler, Easing, FlatList, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RefreshCw } from 'lucide-react-native';
import type { RootStackParamList } from '../navigation/types';
import RoundupStatusBar from '../components/RoundupStatusBar';
import ZoomablePhoto from '../components/ZoomablePhoto';
import { getAppwriteFileIdFromViewUrl, getAppwriteRealtimeJwt } from '../services/appwrite';
import { appConfig } from '../config/environment';
import useReducedMotion from '../hooks/useReducedMotion';

type Props = NativeStackScreenProps<RootStackParamList, 'ImageViewer'>;

export default function ImageViewerScreen({ navigation, route }: Props) {
  const images = useMemo(() => {
    const provided = route.params?.images?.filter(Boolean) ?? [];
    return provided.length ? provided : route.params?.image ? [route.params.image] : [];
  }, [route.params?.image, route.params?.images]);
  const initialIndex = Math.max(0, Math.min(route.params?.initialIndex ?? 0, Math.max(0, images.length - 1)));
  const { width } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [retryVersion, setRetryVersion] = useState(0);
  const [headers, setHeaders] = useState<Record<string, string>>();
  const needsAuthorization = images.some(image => Boolean(getAppwriteFileIdFromViewUrl(image)));
  const [authorized, setAuthorized] = useState(!needsAuthorization);
  const generation = useRef(0);
  const closing = useRef(false);
  const reduceMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  useEffect(() => {
    const animation = Animated.timing(opacity, {
      toValue: 1, duration: reduceMotion ? 0 : 190,
      easing: Easing.out(Easing.cubic), useNativeDriver: true, isInteraction: false,
    });
    animation.start();
    return () => { opacity.stopAnimation(); };
  }, [opacity, reduceMotion]);

  const listGesture = useMemo(() => Gesture.Native(), []);
  const dismiss = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    opacity.stopAnimation();
    if (reduceMotion) {
      navigation.goBack();
      return;
    }
    Animated.timing(opacity, {
      toValue: 0, duration: 110,
      easing: Easing.in(Easing.quad), useNativeDriver: true, isInteraction: false,
    }).start(({ finished }) => {
      if (finished) navigation.goBack();
      else closing.current = false;
    });
  }, [navigation, opacity, reduceMotion]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigation.isFocused?.() === false) return false;
      dismiss();
      return true;
    });
    return () => subscription.remove();
  }, [dismiss, navigation]);

  useEffect(() => {
    setIndex(initialIndex);
    setZoomed(false);
  }, [images, initialIndex]);

  useEffect(() => {
    const request = ++generation.current;
    setZoomed(false);
    setFailed(new Set());
    setAuthorized(!needsAuthorization);
    if (needsAuthorization) getAppwriteRealtimeJwt().then(jwt => {
      if (request !== generation.current) return;
      setHeaders({ 'X-Appwrite-JWT': jwt, 'X-Appwrite-Project': appConfig.appwriteProjectId });
      setAuthorized(true);
    }).catch(() => {
      // Public images can still load if refreshing the session fails.
      if (request === generation.current) setAuthorized(true);
    });
    return () => { generation.current += 1; };
  }, [images, needsAuthorization, retryVersion]);

  return <Animated.View style={[styles.fadeLayer, { opacity }]}>
    <SafeAreaView style={styles.container}>
    <RoundupStatusBar backgroundColor="#000000" barStyle="light-content" translucent={false} />
    <View testID="image-viewer-viewport" style={styles.viewport} onLayout={event => setHeight(event.nativeEvent.layout.height)}>
      {authorized && height > 0 ? <GestureDetector gesture={listGesture}>
        <FlatList
          data={images}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed && images.length > 1}
          initialScrollIndex={index}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          windowSize={3}
          removeClippedSubviews={false}
          bounces={false}
          extraData={`${index}:${retryVersion}:${[...failed].join('|')}`}
          keyExtractor={(uri, itemIndex) => `${uri}-${itemIndex}`}
          showsHorizontalScrollIndicator={false}
          getItemLayout={(_, itemIndex) => ({ length: width, offset: width * itemIndex, index: itemIndex })}
          onMomentumScrollEnd={event => {
            setIndex(Math.max(0, Math.min(images.length - 1, Math.round(event.nativeEvent.contentOffset.x / width))));
            setZoomed(false);
          }}
          renderItem={({ item, index: itemIndex }) => failed.has(item) ? (
            <View style={[styles.failed, { width, height }]}>
              <Pressable accessibilityLabel="Retry loading image" accessibilityRole="button"
                style={styles.retry} onPress={() => setRetryVersion(current => current + 1)}>
                <RefreshCw color="#FFFFFF" size={24} />
              </Pressable>
            </View>
          ) : <ZoomablePhoto
            key={`${item}:${retryVersion}`}
            uri={item}
            headers={getAppwriteFileIdFromViewUrl(item) ? headers : undefined}
            width={width}
            height={height}
            active={index === itemIndex}
            reduceMotion={reduceMotion}
            listGesture={listGesture}
            onDismiss={dismiss}
            onZoomChange={setZoomed}
            onError={() => setFailed(current => new Set(current).add(item))}
          />}
        />
      </GestureDetector> : null}
    </View>
    </SafeAreaView>
  </Animated.View>;
}

const styles = StyleSheet.create({
  fadeLayer: { flex: 1 },
  container: { flex: 1, backgroundColor: '#000000' },
  viewport: { flex: 1 },
  failed: { alignItems: 'center', justifyContent: 'center', flex: 1 },
  retry: { alignItems: 'center', justifyContent: 'center', width: 48, height: 48, borderRadius: 24, backgroundColor: '#222222' },
});
