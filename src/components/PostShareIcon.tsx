import React from 'react';
import { SendHorizontal } from 'lucide-react-native';

/** Original share plane, rotated to point straight right. */
export default function PostShareIcon({ size = 20, color, strokeWidth = 1.9 }: { size?: number; color: string; strokeWidth?: number }) {
  return <SendHorizontal size={size} color={color} strokeWidth={strokeWidth} />;
}
