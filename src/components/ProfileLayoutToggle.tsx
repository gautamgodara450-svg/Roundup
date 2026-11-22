import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { LayoutGrid, Rows3 } from 'lucide-react-native';
import { useAppearance } from '../context/AppearanceContext';

export default function ProfileLayoutToggle({ grid, onPress }: { grid: boolean; onPress: () => void }) {
  const { theme } = useAppearance();
  const Icon = grid ? Rows3 : LayoutGrid;
  return <View style={styles.row}>
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={grid ? 'Show scrolling posts' : 'Show posts in grid'}
      accessibilityState={{ selected: grid }}
      onPress={onPress}
      style={styles.button}>
      <Icon size={20} color={theme.colors.onSurface} />
    </TouchableOpacity>
  </View>;
}

const styles = StyleSheet.create({
  row: { alignItems: 'flex-end', paddingRight: 8 },
  button: { alignItems: 'center', justifyContent: 'center', width: 44, height: 36 },
});
