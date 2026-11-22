import React, { useEffect, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

const COLLAPSED_LINES = 3;

export default function ProfileBio({ bio, inline = false }: { bio?: string | null; inline?: boolean }) {
  const { theme } = useAppearance();
  const styles = React.useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const content = bio?.trim() || '';

  useEffect(() => {
    setExpanded(false);
    setCanExpand(false);
  }, [content]);

  if (!content) return null;

  return <View style={[styles.container, inline && styles.inlineContainer]}>
    <Text
      accessible={false}
      onTextLayout={event => {
        const overflows = event.nativeEvent.lines.length > COLLAPSED_LINES;
        setCanExpand(current => current === overflows ? current : overflows);
      }}
      pointerEvents="none"
      style={[styles.bio, styles.measurement, inline && styles.inlineMeasurement]}>
      {content}
    </Text>
    <TouchableOpacity
      accessibilityRole={canExpand ? 'button' : undefined}
      accessibilityLabel={canExpand ? expanded ? 'Show less bio' : 'Expand bio' : undefined}
      activeOpacity={canExpand ? 0.7 : 1}
      disabled={!canExpand}
      onPress={() => setExpanded(current => !current)}>
      <Text numberOfLines={expanded ? undefined : COLLAPSED_LINES} style={styles.bio}>{content}</Text>
    </TouchableOpacity>
    {canExpand ? <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={expanded ? 'Show less bio' : 'Expand bio'}
      hitSlop={8}
      onPress={() => setExpanded(current => !current)}
      style={styles.moreButton}>
      <Text style={styles.moreText}>{expanded ? 'See less' : 'See more'}</Text>
    </TouchableOpacity> : null}
  </View>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { marginTop: 12, paddingHorizontal: 20, position: 'relative', width: '100%' },
  inlineContainer: { marginTop: 8, paddingHorizontal: 0 },
  bio: { color: palette.onSecondaryContainer, fontSize: 14, fontWeight: '500', lineHeight: 20 },
  measurement: { left: 20, opacity: 0, position: 'absolute', right: 20, top: 0 },
  inlineMeasurement: { left: 0, right: 0 },
  moreButton: { alignSelf: 'flex-start', paddingTop: 4 },
  moreText: { color: palette.onSurface, fontSize: 13, fontWeight: '700' },
});
