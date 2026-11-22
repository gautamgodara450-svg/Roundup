import React, { useEffect, useRef, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import Animated, { cancelAnimation, Easing, useAnimatedProps, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import useReducedMotion from '../hooks/useReducedMotion';

const AnimatedWave = Animated.createAnimatedComponent(Path);
const AnimatedTrack = Animated.createAnimatedComponent(Line);
const AnimatedThumb = Animated.createAnimatedComponent(Rect);

type Props = {
  color: string;
  compact?: boolean;
  duration: number;
  immediate?: boolean;
  isPlaying: boolean;
  position: number;
  progressAnimationMs?: number;
  predictPlayback?: boolean;
  playbackRate?: number;
  style?: StyleProp<ViewStyle>;
  trackColor: string;
};

export default function MaterialWaveProgress({
  color,
  compact = false,
  duration,
  immediate = false,
  isPlaying,
  position,
  progressAnimationMs = 250,
  predictPlayback = false,
  playbackRate = 1,
  style,
  trackColor,
}: Props) {
  const reduceMotion = useReducedMotion();
  const [width, setWidth] = useState(0);
  const phase = useSharedValue(0);
  const animatedPosition = useSharedValue(position);
  const previousPosition = useRef(position);

  useEffect(() => {
    // Bridge events arrive in coarse intervals. While playing, move toward
    // the next expected sample instead of continually chasing the old one.
    // Pausing/buffering and scrubbing always use the actual player position.
    const target = predictPlayback && isPlaying
      ? Math.min(duration, position + progressAnimationMs * playbackRate / 1000)
      : position;
    const jumped = position < previousPosition.current - 0.25 ||
      Math.abs(position - previousPosition.current) > Math.max(1, progressAnimationMs * playbackRate * 3 / 1000);
    previousPosition.current = position;
    // Seek/loop discontinuities must not animate backwards through the clip.
    if (predictPlayback && jumped) animatedPosition.value = position;
    animatedPosition.value = immediate || reduceMotion || (predictPlayback && !isPlaying)
      ? position
      : withTiming(target, { duration: progressAnimationMs, easing: Easing.linear });
  }, [animatedPosition, duration, immediate, isPlaying, playbackRate, position, predictPlayback, progressAnimationMs, reduceMotion]);
  useEffect(() => {
    if (isPlaying && !reduceMotion) {
      phase.value = 0;
      phase.value = withRepeat(withTiming(Math.PI * 2, { duration: 1050, easing: Easing.linear }), -1, false);
    } else {
      cancelAnimation(phase);
      phase.value = 0;
    }
    return () => cancelAnimation(phase);
  }, [isPlaying, phase, reduceMotion]);
  useEffect(() => () => cancelAnimation(animatedPosition), [animatedPosition]);

  const height = compact ? 18 : 32;
  const centerY = compact ? 12 : 16;
  const thumbHeight = compact ? 12 : 20;
  const thumbTop = centerY - thumbHeight / 2;
  const trackWidth = Math.max(0, width - 12);
  const animatedWave = useAnimatedProps(() => {
    const playedWidth = Math.max(0, Math.min(trackWidth, trackWidth * animatedPosition.value / Math.max(1, duration)));
    const waveEnd = Math.max(0, playedWidth - 7);
    if (waveEnd <= 0) return { d: '' };
    let d = '';
    // This path is rebuilt on every animation frame. Cap its point count so
    // the waveform does not steal UI-thread time from scrolling or gestures.
    const sampleStep = Math.max(4, Math.ceil(waveEnd / 160));
    for (let x = 0; x < waveEnd; x += sampleStep) {
      const wave = Math.sin(x * (Math.PI * 2 / 40) - phase.value) * 3;
      d += `${x === 0 ? 'M' : 'L'}${6 + x},${centerY + wave} `;
    }
    const endWave = Math.sin(waveEnd * (Math.PI * 2 / 40) - phase.value) * 3;
    return { d: `${d}L${6 + waveEnd},${centerY + endWave}` };
  });
  const animatedTrack = useAnimatedProps(() => ({
    x1: Math.min(width - 6, 13 + Math.max(0, Math.min(trackWidth, trackWidth * animatedPosition.value / Math.max(1, duration)))),
  }));
  const animatedThumb = useAnimatedProps(() => ({
    x: 3 + Math.max(0, Math.min(trackWidth, trackWidth * animatedPosition.value / Math.max(1, duration))),
  }));

  return (
    <View
      pointerEvents="none"
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={[{ height, width: '100%' }, style]}>
      {width > 0 && (
        <Svg width={width} height={height}>
          <AnimatedTrack animatedProps={animatedTrack} y1={centerY} x2={width - 6} y2={centerY} stroke={trackColor} strokeWidth={compact ? 2 : 3} strokeLinecap="round" />
          <AnimatedWave animatedProps={animatedWave} stroke={color} strokeWidth={compact ? 2 : 3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <AnimatedThumb animatedProps={animatedThumb} y={thumbTop} width={6} height={thumbHeight} rx={3} fill={color} />
        </Svg>
      )}
    </View>
  );
}
