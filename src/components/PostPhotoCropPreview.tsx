import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { imagePanLimit, imageZoomOffset, zoomLimit } from '../utils/imageZoom';
import type { PhotoFraming } from '../utils/photoFraming';

type Props = {
  editing?: boolean;
  framing: PhotoFraming;
  frameHeight: number;
  frameWidth: number;
  onFramingChange: (framing: PhotoFraming) => void;
  sourceHeight?: number;
  sourceWidth?: number;
  uri: string;
};

export default function PostPhotoCropPreview({ editing = false, framing, frameHeight, frameWidth, onFramingChange, sourceHeight, sourceWidth, uri }: Props) {
  const [dimensions, setDimensions] = useState({ width: sourceWidth || 0, height: sourceHeight || 0 });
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

  useEffect(() => {
    let active = true;
    setDimensions({ width: sourceWidth || 0, height: sourceHeight || 0 });
    Image.getSize(uri, (width, height) => {
      if (active) setDimensions({ width, height });
    }, () => undefined);
    return () => { active = false; };
  }, [sourceHeight, sourceWidth, uri]);

  const fit = dimensions.width && dimensions.height
    ? Math.max(frameWidth / dimensions.width, frameHeight / dimensions.height) : 1;
  const imageWidth = dimensions.width ? dimensions.width * fit : frameWidth;
  const imageHeight = dimensions.height ? dimensions.height * fit : frameHeight;

  useEffect(() => {
    scale.value = Math.max(1, Math.min(5, framing.zoom));
    x.value = (0.5 - framing.focusX) * imagePanLimit(imageWidth, frameWidth, scale.value) * 2;
    y.value = (0.5 - framing.focusY) * imagePanLimit(imageHeight, frameHeight, scale.value) * 2;
  }, [framing.focusX, framing.focusY, framing.zoom, frameHeight, frameWidth, imageHeight, imageWidth, scale, uri, x, y]);

  const commit = () => {
    'worklet';
    const maxX = imagePanLimit(imageWidth, frameWidth, scale.value);
    const maxY = imagePanLimit(imageHeight, frameHeight, scale.value);
    runOnJS(onFramingChange)({
      zoom: scale.value,
      focusX: maxX > 0.01 ? 0.5 - x.value / (2 * maxX) : 0.5,
      focusY: maxY > 0.01 ? 0.5 - y.value / (2 * maxY) : 0.5,
    });
  };
  const pinch = Gesture.Pinch().withTestId('post-photo-pinch').enabled(editing)
    .onStart(event => {
      pinching.value = true;
      panBlocked.value = true;
      pinchPointers.value = event.numberOfPointers;
      pinchScaleOrigin.value = event.scale;
      startScale.value = scale.value;
      startX.value = x.value;
      startY.value = y.value;
      focalX.value = event.focalX - frameWidth / 2;
      focalY.value = event.focalY - frameHeight / 2;
    })
    .onUpdate(event => {
      // Lifting one finger changes the focal point to the remaining finger.
      // Freeze that release sample, then rebase if two fingers return.
      if (event.numberOfPointers < 2) { pinchPointers.value = 0; return; }
      if (event.numberOfPointers !== pinchPointers.value) {
        pinchPointers.value = event.numberOfPointers;
        startScale.value = scale.value;
        pinchScaleOrigin.value = event.scale;
        startX.value = x.value;
        startY.value = y.value;
        focalX.value = event.focalX - frameWidth / 2;
        focalY.value = event.focalY - frameHeight / 2;
        return;
      }
      const next = Math.max(1, Math.min(5, startScale.value * event.scale / pinchScaleOrigin.value));
      scale.value = next;
      x.value = zoomLimit(imageZoomOffset(focalX.value, startX.value, startScale.value, next) + event.focalX - frameWidth / 2 - focalX.value, imagePanLimit(imageWidth, frameWidth, next));
      y.value = zoomLimit(imageZoomOffset(focalY.value, startY.value, startScale.value, next) + event.focalY - frameHeight / 2 - focalY.value, imagePanLimit(imageHeight, frameHeight, next));
    })
    .onFinalize((_event, success) => {
      pinching.value = false;
      if (success) commit();
    });
  const pan = Gesture.Pan().withTestId('post-photo-pan').enabled(editing).maxPointers(1).minDistance(1)
    .onTouchesDown(event => { panBlocked.value = event.numberOfTouches !== 1 || pinching.value; })
    .onStart(() => { panStartX.value = x.value; panStartY.value = y.value; })
    .onUpdate(event => {
      if (pinching.value || panBlocked.value) return;
      x.value = zoomLimit(panStartX.value + event.translationX, imagePanLimit(imageWidth, frameWidth, scale.value));
      y.value = zoomLimit(panStartY.value + event.translationY, imagePanLimit(imageHeight, frameHeight, scale.value));
    })
    .onFinalize((_event, success) => { if (success && !pinching.value && !panBlocked.value) commit(); });
  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return <GestureDetector gesture={Gesture.Simultaneous(pinch, pan)}>
    <View collapsable={false} accessibilityLabel={editing ? 'Pinch to zoom; drag photo to adjust frame' : 'Photo preview'} style={[styles.frame, { height: frameHeight, width: frameWidth }]}>
      <Animated.Image source={{ uri }} style={[{ height: imageHeight, width: imageWidth }, imageStyle]} />
      {editing ? <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {[1, 2].map(part => <React.Fragment key={part}>
          <View style={[styles.gridVertical, { left: frameWidth * part / 3 }]} />
          <View style={[styles.gridHorizontal, { top: frameHeight * part / 3 }]} />
        </React.Fragment>)}
      </View> : null}
    </View>
  </GestureDetector>;
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  gridVertical: { position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(255,255,255,0.55)' },
  gridHorizontal: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.55)' },
});
