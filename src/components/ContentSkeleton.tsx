import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useAppearance } from '../context/AppearanceContext';
import useReducedMotion from '../hooks/useReducedMotion';

type Variant = 'conversation' | 'comments' | 'notifications' | 'inbox' | 'feed';

type Props = {
  count?: number;
  variant: Variant;
};

/** Only shown before the first page arrives; empty states remain separate. */
export default memo(function ContentSkeleton({ count = 3, variant }: Props) {
  const { theme } = useAppearance();
  const reduceMotion = useReducedMotion();
  const opacity = useRef(new Animated.Value(0.6)).current;
  const styles = useMemo(() => createStyles(theme.colors.outlineVariant, theme.colors.background), [theme.colors]);

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(0.85);
      return;
    }
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 1, duration: 850, useNativeDriver: true, isInteraction: false }),
      Animated.timing(opacity, { toValue: 0.6, duration: 850, useNativeDriver: true, isInteraction: false }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [opacity, reduceMotion]);

  return <Animated.View
    accessibilityLabel="Loading content"
    accessibilityRole="progressbar"
    style={[styles.container, { opacity }]}>
    {Array.from({ length: count }, (_, index) => variant === 'conversation' ? (
      <View key={index} style={[styles.bubble, index % 2 === 0 ? styles.incoming : styles.outgoing]}>
        <View style={[styles.bar, styles.bubbleLine]} />
        <View style={[styles.bar, styles.bubbleShortLine]} />
      </View>
    ) : variant === 'feed' ? (
      <View key={index} style={styles.feedRow}>
        <View style={styles.row}><View style={styles.avatar} /><View style={styles.textColumn}>
          <View style={[styles.bar, styles.nameLine]} />
          <View style={[styles.bar, styles.metaLine]} />
        </View></View>
        <View style={styles.media} />
      </View>
    ) : (
      <View key={index} style={[styles.row, variant === 'comments' && styles.commentRow]}>
        <View style={styles.avatar} />
        <View style={styles.textColumn}>
          <View style={[styles.bar, styles.nameLine]} />
          <View style={[styles.bar, styles.bodyLine]} />
          <View style={[styles.bar, styles.metaLine]} />
        </View>
      </View>
    ))}
  </Animated.View>;
});

const createStyles = (fill: string, background: string) => StyleSheet.create({
  container: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 12, width: '100%' },
  row: { alignItems: 'flex-start', flexDirection: 'row', marginBottom: 22 },
  commentRow: { marginBottom: 26 },
  avatar: { backgroundColor: fill, borderRadius: 22, height: 42, width: 42 },
  textColumn: { flex: 1, marginLeft: 12, paddingTop: 3 },
  bar: { backgroundColor: fill, borderRadius: 8, height: 11 },
  nameLine: { marginBottom: 11, width: '43%' },
  bodyLine: { marginBottom: 10, width: '84%' },
  metaLine: { height: 9, width: '28%' },
  bubble: { backgroundColor: fill, borderRadius: 19, marginBottom: 16, padding: 14, width: '67%' },
  incoming: { alignSelf: 'flex-start' },
  outgoing: { alignSelf: 'flex-end' },
  bubbleLine: { backgroundColor: background, height: 9, marginBottom: 9, opacity: 0.55, width: '88%' },
  bubbleShortLine: { backgroundColor: background, height: 9, opacity: 0.55, width: '48%' },
  feedRow: { marginBottom: 18 },
  media: { backgroundColor: fill, borderRadius: 12, height: 240, marginTop: 10 },
});
