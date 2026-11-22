import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg';
import useReducedMotion from '../hooks/useReducedMotion';
import { useAppearance } from '../context/AppearanceContext';

export type EmptyCatActivity = 'ball' | 'search' | 'message' | 'camera' | 'bell' | 'bookmark' | 'video' | 'write' | 'heart' | 'tag' | 'lock';

const activityLabels: Record<EmptyCatActivity, string> = {
  ball: 'playing with a ball', search: 'looking through a magnifying glass',
  message: 'holding a letter', camera: 'playing with a camera', bell: 'ringing a bell',
  bookmark: 'holding a bookmark', video: 'playing with a video', write: 'writing a note',
  heart: 'holding a heart', tag: 'playing with a tag', lock: 'holding a lock',
};

function ActivityObject({ activity, size }: { activity: EmptyCatActivity; size: number }) {
  return <Svg height={size} viewBox="0 0 44 44" width={size}>
    {activity === 'ball' ? <>
      <Circle cx="22" cy="22" fill="#DA3A73" r="20" />
      <Path d="M7 15c11 3 20 12 25 23M24 3c-3 11 4 20 17 28" fill="none" stroke="#F7B2CC" strokeWidth="2.5" />
      <Circle cx="16" cy="13" fill="#FFFFFF" opacity={0.55} r="3" />
    </> : activity === 'search' ? <>
      <Circle cx="18" cy="18" fill="#F7E8ED" r="13" stroke="#DA3A73" strokeWidth="5" />
      <Path d="m28 28 11 11" stroke="#DA3A73" strokeLinecap="round" strokeWidth="7" />
    </> : activity === 'message' ? <>
      <Rect x="3" y="9" width="38" height="28" rx="5" fill="#E9B2C5" />
      <Path d="m5 12 17 13 17-13" fill="none" stroke="#DA3A73" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" />
    </> : activity === 'camera' ? <>
      <Rect x="3" y="11" width="38" height="28" rx="6" fill="#DA3A73" />
      <Path d="M11 11 15 6h12l4 5" fill="#DA3A73" />
      <Circle cx="22" cy="25" fill="#F7E8ED" r="9" />
      <Circle cx="22" cy="25" fill="#DA3A73" r="5" />
    </> : activity === 'bell' ? <>
      <Path d="M8 31c4-3 5-7 5-13a9 9 0 0 1 18 0c0 6 1 10 5 13Z" fill="#DA3A73" />
      <Path d="M18 35a4 4 0 0 0 8 0" fill="none" stroke="#DA3A73" strokeLinecap="round" strokeWidth="4" />
    </> : activity === 'bookmark' ? <>
      <Path d="M11 5h22v34L22 30 11 39Z" fill="#DA3A73" stroke="#B32C5E" strokeLinejoin="round" strokeWidth="2" />
    </> : activity === 'video' ? <>
      <Rect x="3" y="8" width="38" height="29" rx="5" fill="#DA3A73" />
      <Path d="m18 15 13 8-13 8Z" fill="#FFFFFF" />
      <Path d="M5 13h34" stroke="#F7B2CC" strokeWidth="3" />
    </> : activity === 'write' ? <>
      <Rect x="5" y="5" width="27" height="35" rx="4" fill="#F7E8ED" stroke="#DA3A73" strokeWidth="2" />
      <Path d="M11 14h15M11 20h13M11 26h8" stroke="#DA3A73" strokeLinecap="round" strokeWidth="2" />
      <Path d="m24 35 12-14 4 4-12 14-6 2Z" fill="#DA3A73" />
    </> : activity === 'heart' ? <>
      <Path d="M22 39 5 23C-2 15 4 5 13 7c4 0 7 3 9 7 2-4 5-7 9-7 9-2 15 8 8 16Z" fill="#DA3A73" />
    </> : activity === 'tag' ? <>
      <Path d="M5 5h20l15 17-18 18L5 25Z" fill="#DA3A73" />
      <Circle cx="15" cy="15" fill="#FFFFFF" r="4" />
    </> : <>
      <Rect x="8" y="19" width="28" height="22" rx="4" fill="#DA3A73" />
      <Path d="M14 19v-5a8 8 0 0 1 16 0v5" fill="none" stroke="#DA3A73" strokeWidth="5" />
      <Circle cx="22" cy="29" fill="#FFFFFF" r="3" />
    </>}
  </Svg>;
}

/** A lightweight, reusable two-dimensional Roundup cat empty-state illustration. */
export default function NearbyEmptyCat({ activity = 'ball', compact = false }: { activity?: EmptyCatActivity; compact?: boolean }) {
  const ballPosition = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotion();
  const { theme } = useAppearance();
  const catOutline = theme.dark ? '#95889E' : 'none';

  useEffect(() => {
    if (reduceMotion) {
      ballPosition.setValue(0);
      return;
    }

    const animation = Animated.loop(Animated.sequence([
      Animated.timing(ballPosition, { toValue: 1, duration: 850, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false }),
      Animated.timing(ballPosition, { toValue: 0, duration: 850, easing: Easing.inOut(Easing.quad), useNativeDriver: true, isInteraction: false }),
      Animated.delay(450),
    ]));
    animation.start();
    return () => animation.stop();
  }, [ballPosition, reduceMotion]);

  const ballX = ballPosition.interpolate({ inputRange: [0, 1], outputRange: [0, activity === 'ball' ? 24 : 5] });
  const ballY = ballPosition.interpolate({ inputRange: [0, 1], outputRange: [0, -5] });
  const scale = compact ? 0.7 : 1;

  return (
    <View accessibilityLabel={`Black cat ${activityLabels[activity]}`} accessibilityRole="image" style={{ height: 156 * scale, width: 220 * scale }}>
      <Svg height={156 * scale} viewBox="0 0 220 156" width={220 * scale}>
        <Ellipse cx="113" cy="146" fill="#EDEEF0" rx="94" ry="5" />
        <Path d="M56 128C34 132 22 118 30 101" fill="none" stroke="#171717" strokeLinecap="round" strokeWidth="11" />
        <Path d="M55 135c-5-25 3-45 28-49h26c23 4 30 26 28 49Z" fill="#171717" stroke={catOutline} strokeWidth="1.5" />
        <Path d="M42 66 45 23l27 19c13-6 28-6 41 0l28-19-2 43c1 28-17 47-48 47S41 94 42 66Z" fill="#171717" stroke={catOutline} strokeWidth="1.5" />
        <Path d="m52 37 2 17 14-10Zm77 0-2 17-14-10Z" fill="#373737" />
        <Ellipse cx="73" cy="75" fill="#FFFFFF" rx="14" ry="16" />
        <Ellipse cx="111" cy="75" fill="#FFFFFF" rx="14" ry="16" />
        <Circle cx="78" cy="78" fill="#171717" r="7" />
        <Circle cx="115" cy="78" fill="#171717" r="7" />
        <Circle cx="80" cy="75" fill="#FFFFFF" r="2" />
        <Circle cx="117" cy="75" fill="#FFFFFF" r="2" />
        <Path d="m87 94 5 4 5-4Z" fill="#F6A6B6" />
        <Path d="M92 98c0 6-4 8-9 7m9-7c0 6 4 8 9 7M56 96l-18-3m17 8-18 3m92-8 18-3m-17 8 18 3" fill="none" stroke="#F2F2F2" strokeLinecap="round" strokeWidth="2" />
        <Ellipse cx="68" cy="133" fill="#202020" rx="17" ry="11" />
        <Path d="M114 123c11-5 20-5 30 3 5 4 6 10 1 13-6 4-17 1-27 0-9-1-11-11-4-16Z" fill="#202020" />
        <Path d="M136 137v-5m-7 6v-5" stroke="#353535" strokeLinecap="round" strokeWidth="2" />
      </Svg>
      <Animated.View style={{ left: 143 * scale, position: 'absolute', top: (activity === 'ball' ? 109 : 104) * scale, transform: [{ translateX: ballX }, { translateY: ballY }] }}>
        <ActivityObject activity={activity} size={40 * scale} />
      </Animated.View>
    </View>
  );
}
