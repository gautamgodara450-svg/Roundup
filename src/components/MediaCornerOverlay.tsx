import React, { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';

/** Four tiny opaque corner cutouts, not a full-frame offscreen alpha mask.
 * SVG antialiases their curves for photos, video surfaces and loading states.
 * The fill must match the card surface behind the media.
 */
function MediaCornerOverlay({ width, height, color, radius = 10 }: {
  width: number; height: number; color: string; radius?: number;
}) {
  if (width <= 0 || height <= 0) return null;
  const r = Math.min(radius, width / 2, height / 2);
  const corner = `M0 0 H${r} A${r} ${r} 0 0 0 0 ${r} Z`;
  return <Svg
    testID="feed-media-corners"
    pointerEvents="none"
    accessible={false}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    width="100%" height="100%"
    viewBox={`0 0 ${width} ${height}`}
    preserveAspectRatio="none"
    style={StyleSheet.absoluteFill}>
    <Path d={corner} fill={color} />
    <Path d={corner} fill={color} transform={`translate(${width} 0) scale(-1 1)`} />
    <Path d={corner} fill={color} transform={`translate(0 ${height}) scale(1 -1)`} />
    <Path d={corner} fill={color} transform={`translate(${width} ${height}) scale(-1 -1)`} />
  </Svg>;
}

export default memo(MediaCornerOverlay);
