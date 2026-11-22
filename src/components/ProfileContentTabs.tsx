import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { Grid2x2, MessageSquareText, SquarePlay, SquareUserRound } from 'lucide-react-native';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

export type ProfileContentTab = 'posts' | 'vids' | 'text' | 'tagged';

type Props = {
  activeTab: ProfileContentTab;
  counts: { posts: number; vids: number; text: number; tagged: number };
  countsLoaded: boolean;
  onChange: (tab: ProfileContentTab) => void;
};

const tabs = [
  { key: 'posts', label: 'Posts', Icon: Grid2x2 },
  { key: 'vids', label: 'Vids', Icon: SquarePlay },
  { key: 'text', label: 'Brief posts', Icon: MessageSquareText },
  { key: 'tagged', label: 'Tagged posts', Icon: SquareUserRound },
] as const;

export default function ProfileContentTabs({ activeTab, counts, countsLoaded, onChange }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  return <View style={styles.container}>
    {tabs.map(({ key, label, Icon }) => {
      const selected = activeTab === key;
      const showCount = key === 'tagged' ? counts.tagged > 0 : countsLoaded;
      return <TouchableOpacity
        key={key}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        activeOpacity={0.7}
        onPress={() => onChange(key)}
        style={styles.tab}>
        <Icon size={20} color={selected ? palette.onSurface : palette.onSurfaceVariant} />
        {showCount ? <Text style={[styles.count, selected && styles.selectedCount]}>{counts[key]}</Text> : null}
      </TouchableOpacity>;
    })}
  </View>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: {
    backgroundColor: palette.elevation.level1,
    borderTopColor: palette.outlineVariant,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginTop: 18,
  },
  tab: { alignItems: 'center', flex: 1, flexDirection: 'row', justifyContent: 'center', paddingVertical: 13 },
  count: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '700', marginLeft: 7 },
  selectedCount: { color: palette.onSurface },
});
