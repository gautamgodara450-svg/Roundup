import React, { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { decodeVideoOverlays, videoOverlayBackgroundStyle, videoOverlayFontStyle, type VideoOverlay } from '../utils/videoOverlay';

function PositionedVideoText({ overlay, legacy }: { overlay: VideoOverlay; legacy: boolean }) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  return (
    <View
      onLayout={event => {
        const { width, height } = event.nativeEvent.layout;
        setSize(current => current.width === width && current.height === height ? current : { width, height });
      }}
      style={[styles.position, {
        left: `${overlay.x}%`,
        top: `${overlay.y}%`,
        transform: [{ translateX: -size.width / 2 }, { translateY: -size.height / 2 }],
      }]}>
      <Text numberOfLines={3} style={[
        styles.text,
        !legacy && styles.positionedText,
        videoOverlayFontStyle(overlay.font),
        !legacy && videoOverlayBackgroundStyle(overlay.background || 'none'),
      ]}>{overlay.text}</Text>
    </View>
  );
}

function VideoTextOverlay({ text }: { text?: string }) {
  const overlays = decodeVideoOverlays(text);
  if (!overlays.length) return null;
  const legacy = !/^@v[123][|:]/.test(String(text || ''));
  return (
    <View pointerEvents="none" style={styles.container}>
      {overlays.map((overlay, index) => <PositionedVideoText key={index} legacy={legacy} overlay={overlay} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 4 },
  position: { maxWidth: '80%', position: 'absolute' },
  text: { backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 9, color: '#FFFFFF', overflow: 'hidden', paddingHorizontal: 10, paddingVertical: 5, textAlign: 'center' },
  positionedText: { backgroundColor: 'transparent', paddingHorizontal: 0, paddingVertical: 0, textShadowColor: 'rgba(0,0,0,0.92)', textShadowOffset: { width: 0, height: 2 }, textShadowRadius: 5 },
});

export default memo(VideoTextOverlay);
