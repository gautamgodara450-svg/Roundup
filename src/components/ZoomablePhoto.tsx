import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withDecay, withTiming } from 'react-native-reanimated';
import { imagePanLimit, imageZoomOffset, zoomLimit } from '../utils/imageZoom';

type Props = {
  uri: string;
  headers?: Record<string, string>;
  width: number;
  height: number;
  active: boolean;
  reduceMotion: boolean;
  listGesture: ReturnType<typeof Gesture.Native>;
  onZoomChange: (zoomed: boolean) => void;
  onDismiss: () => void;
  onError: () => void;
};

/** Pinch focal point and panning stay on the UI thread, not React renders. */
export default function ZoomablePhoto({ uri, headers, width, height, active, reduceMotion, listGesture, onZoomChange, onDismiss, onError }: Props) {
  const [naturalSize, setNaturalSize] = useState({ width, height });
  const fit = Math.min(width / naturalSize.width, height / naturalSize.height);
  const imageWidth = naturalSize.width * fit;
  const imageHeight = naturalSize.height * fit;
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const pinching = useSharedValue(false);
  const pinchPointers = useSharedValue(0);
  const pinchScaleOrigin = useSharedValue(1);
  const panBlocked = useSharedValue(false);
  const panStartX = useSharedValue(0);
  const panStartY = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const dismissing = useSharedValue(false);
  const duration = reduceMotion ? 0 : 180;
  const source = useMemo(() => ({ uri, headers }), [headers, uri]);

  useEffect(() => {
    if (!active) {
      scale.value = 1;
      x.value = 0;
      y.value = 0;
      dismissY.value = 0;
    }
    return () => {
      cancelAnimation(scale);
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(dismissY);
    };
  }, [active, dismissY, scale, x, y]);

  const pinch = Gesture.Pinch().withTestId('viewer-photo-pinch').blocksExternalGesture(listGesture)
    .onStart(event => {
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(scale);
      pinching.value = true;
      panBlocked.value = true;
      pinchPointers.value = event.numberOfPointers;
      pinchScaleOrigin.value = event.scale;
      startScale.value = scale.value;
      startX.value = x.value;
      startY.value = y.value;
      focalX.value = event.focalX - width / 2;
      focalY.value = event.focalY - height / 2;
      runOnJS(onZoomChange)(true);
    })
    .onUpdate(event => {
      if (event.numberOfPointers < 2) { pinchPointers.value = 0; return; }
      if (event.numberOfPointers !== pinchPointers.value) {
        pinchPointers.value = event.numberOfPointers;
        startScale.value = scale.value;
        pinchScaleOrigin.value = event.scale;
        startX.value = x.value;
        startY.value = y.value;
        focalX.value = event.focalX - width / 2;
        focalY.value = event.focalY - height / 2;
        return;
      }
      const next = Math.max(1, Math.min(6, startScale.value * event.scale / pinchScaleOrigin.value));
      scale.value = next;
      x.value = zoomLimit(imageZoomOffset(focalX.value, startX.value, startScale.value, next) + event.focalX - width / 2 - focalX.value, imagePanLimit(imageWidth, width, next));
      y.value = zoomLimit(imageZoomOffset(focalY.value, startY.value, startScale.value, next) + event.focalY - height / 2 - focalY.value, imagePanLimit(imageHeight, height, next));
    })
    .onFinalize(() => {
      pinching.value = false;
      runOnJS(onZoomChange)(scale.value > 1.01);
    });

  const pan = Gesture.Pan().withTestId('viewer-photo-pan').maxPointers(1).manualActivation(true).blocksExternalGesture(listGesture)
    .onTouchesDown(event => { panBlocked.value = event.numberOfTouches !== 1 || pinching.value; })
    .onTouchesMove((_event, manager) => {
      if (scale.value > 1.01 && !pinching.value && !panBlocked.value) manager.activate();
      else manager.fail();
    })
    .onStart(() => {
      cancelAnimation(x);
      cancelAnimation(y);
      panStartX.value = x.value;
      panStartY.value = y.value;
    })
    .onUpdate(event => {
      if (pinching.value || panBlocked.value) return;
      x.value = zoomLimit(panStartX.value + event.translationX, imagePanLimit(imageWidth, width, scale.value));
      y.value = zoomLimit(panStartY.value + event.translationY, imagePanLimit(imageHeight, height, scale.value));
    })
    .onEnd(event => {
      if (pinching.value || panBlocked.value) return;
      const maxX = imagePanLimit(imageWidth, width, scale.value);
      const maxY = imagePanLimit(imageHeight, height, scale.value);
      if (!reduceMotion) {
        x.value = withDecay({ velocity: event.velocityX, clamp: [-maxX, maxX] });
        y.value = withDecay({ velocity: event.velocityY, clamp: [-maxY, maxY] });
      }
    });

  const dismiss = Gesture.Pan().maxPointers(1).activeOffsetY([-14, 14]).failOffsetX([-20, 20]).blocksExternalGesture(listGesture)
    .onTouchesDown((_event, manager) => { if (scale.value > 1.01) manager.fail(); })
    .onStart(() => { dismissing.value = false; })
    .onUpdate(event => { if (scale.value <= 1.01) dismissY.value = event.translationY; })
    .onEnd(event => {
      if (scale.value <= 1.01 && (Math.abs(dismissY.value) > 70 || Math.abs(event.velocityY) > 750)) {
        dismissing.value = true;
        runOnJS(onDismiss)();
      }
      else dismissY.value = withTiming(0, { duration });
    })
    .onFinalize(() => { if (!dismissing.value) dismissY.value = withTiming(0, { duration }); });

  const doubleTap = Gesture.Tap().numberOfTaps(2).maxDelay(260)
    .onEnd((event, success) => {
      if (!success) return;
      const next = scale.value > 1.01 ? 1 : 3;
      x.value = withTiming(zoomLimit(imageZoomOffset(event.x - width / 2, x.value, scale.value, next), imagePanLimit(imageWidth, width, next)), { duration });
      y.value = withTiming(zoomLimit(imageZoomOffset(event.y - height / 2, y.value, scale.value, next), imagePanLimit(imageHeight, height, next)), { duration });
      scale.value = withTiming(next, { duration });
      runOnJS(onZoomChange)(next > 1);
    });

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value + dismissY.value }, { scale: scale.value }],
    opacity: 1 - Math.min(0.4, Math.abs(dismissY.value) / height),
  }));

  return <GestureDetector gesture={Gesture.Simultaneous(pinch, pan, dismiss, doubleTap)}>
    <View collapsable={false} style={[styles.page, { width, height }]}>
      <Animated.Image
        accessibilityLabel="Photo; pinch to zoom, drag to move, swipe down to close"
        onError={onError}
        onLoad={event => {
          const size = event.nativeEvent.source;
          if (size?.width > 0 && size?.height > 0) setNaturalSize({ width: size.width, height: size.height });
        }}
        resizeMode="contain"
        source={source}
        style={[{ width: imageWidth, height: imageHeight }, imageStyle]}
      />
    </View>
  </GestureDetector>;
}

const styles = StyleSheet.create({ page: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' } });
