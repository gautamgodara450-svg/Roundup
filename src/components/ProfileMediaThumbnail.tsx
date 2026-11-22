import React, { memo, useEffect, useMemo, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Clapperboard } from 'lucide-react-native';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

/** The same cached-source thumbnail and fallback for every profile grid. */
export default memo(function ProfileMediaThumbnail({ uri }: { uri: string }) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [failed, setFailed] = useState(false);
  const source = useMemo(() => ({ uri }), [uri]);
  useEffect(() => setFailed(false), [uri]);

  if (!uri || failed) {
    return <View style={[styles.image, styles.fallback]}>
      <Clapperboard size={20} color={palette.onSurfaceVariant} />
    </View>;
  }
  return <Image source={source} style={styles.image} onError={() => setFailed(true)} />;
});

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  image: { flex: 1 },
  fallback: { alignItems: 'center', backgroundColor: palette.elevation.level2, justifyContent: 'center' },
});
