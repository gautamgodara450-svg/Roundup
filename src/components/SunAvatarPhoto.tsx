import React from 'react';
import { Image, View, type ImageSourcePropType } from 'react-native';
import Svg, { Path } from 'react-native-svg';

// Eight broad, rounded lobes traced from the reference silhouette (not pointed rays).
const flowerPoints = Array.from({ length: 64 }, (_, index) => {
  const angle = (index * 2 * Math.PI) / 64 - Math.PI / 2;
  const radius = 30 - 4 * Math.sin(4 * angle) ** 4;
  return { x: 32 + Math.cos(angle) * radius, y: 32 + Math.sin(angle) * radius };
});

const coordinate = (value: number) => value.toFixed(2);

export const SUN_AVATAR_PATH = `M${coordinate(flowerPoints[0].x)} ${coordinate(flowerPoints[0].y)} ${flowerPoints.map((point, index) => {
  const previous = flowerPoints[(index + 63) % 64];
  const next = flowerPoints[(index + 1) % 64];
  const afterNext = flowerPoints[(index + 2) % 64];
  return `C${coordinate(point.x + (next.x - previous.x) / 6)} ${coordinate(point.y + (next.y - previous.y) / 6)} ${coordinate(next.x - (afterNext.x - point.x) / 6)} ${coordinate(next.y - (afterNext.y - point.y) / 6)} ${coordinate(next.x)} ${coordinate(next.y)}`;
}).join(' ')} Z`;

type Props = {
  backgroundColor: string;
  onError?: () => void;
  shape?: 'sun' | 'circle';
  size: number;
  source: ImageSourcePropType;
};

export default function SunAvatarPhoto({ backgroundColor, onError, shape = 'sun', size, source }: Props) {
  if (shape === 'circle') {
    return <Image onError={onError} resizeMode="cover" source={source} style={{ borderRadius: size / 2, height: size, width: size }} />;
  }
  return (
    <View style={{ height: size, width: size }}>
      <Image onError={onError} resizeMode="cover" source={source} style={{ height: size, width: size }} />
      <Svg height={size + 4} pointerEvents="none" style={{ left: -2, position: 'absolute', top: -2 }} viewBox="-2 -2 68 68" width={size + 4}>
        <Path d={`M-2 -2 H66 V66 H-2 Z ${SUN_AVATAR_PATH}`} fill={backgroundColor} fillRule="evenodd" />
      </Svg>
    </View>
  );
}
