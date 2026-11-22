import React, { memo, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { Flag, Hand, Heart, Lightbulb, PawPrint, Plane, Search, Smile, Trophy, Utensils, X } from 'lucide-react-native';
import { getEmojis, type BaseEmoji, type Group } from 'unicode-emoji';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import NearbyEmptyCat from './NearbyEmptyCat';
const emojis = getEmojis();
const columns = 7;
const cellHeight = 46;

const groups: { key: Group; Icon: typeof Smile; label: string }[] = [
  { key: 'smileys-emotion', Icon: Smile, label: 'Smileys' },
  { key: 'people-body', Icon: Hand, label: 'People' },
  { key: 'animals-nature', Icon: PawPrint, label: 'Nature' },
  { key: 'food-drink', Icon: Utensils, label: 'Food' },
  { key: 'travel-places', Icon: Plane, label: 'Travel' },
  { key: 'activities', Icon: Trophy, label: 'Activities' },
  { key: 'objects', Icon: Lightbulb, label: 'Objects' },
  { key: 'symbols', Icon: Heart, label: 'Symbols' },
  { key: 'flags', Icon: Flag, label: 'Flags' },
];

type Props = { onSelect: (emoji: string) => void; onSearchFocusChange: (focused: boolean) => void };

function EmojiPickerPanel({ onSelect, onSearchFocusChange }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const listRef = useRef<FlatList<BaseEmoji>>(null);
  const [group, setGroup] = useState<Group>('smileys-emotion');
  const [search, setSearch] = useState('');
  const [variations, setVariations] = useState<BaseEmoji | null>(null);
  const normalizedSearch = search.trim().toLowerCase();
  const filtered = useMemo(() => {
    const source = normalizedSearch ? emojis : emojis.filter(item => item.group === group);
    if (!normalizedSearch) return source;
    return source.filter(item => item.description.toLowerCase().includes(normalizedSearch)
      || item.keywords.some(keyword => keyword.toLowerCase().includes(normalizedSearch)));
  }, [group, normalizedSearch]);

  const choose = (emoji: string) => {
    setVariations(null);
    onSelect(emoji);
  };

  return (
    <View style={styles.panel}>
      <View style={styles.searchRow}>
        <Search size={18} color={palette.onSurfaceVariant} />
        <TextInput
          accessibilityLabel="Search emoji"
          autoCorrect={false}
          onBlur={() => onSearchFocusChange(false)}
          onChangeText={value => { setSearch(value); setVariations(null); listRef.current?.scrollToOffset({ offset: 0, animated: false }); }}
          onFocus={() => onSearchFocusChange(true)}
          placeholder="Search emoji"
          placeholderTextColor={palette.onSurfaceVariant}
          style={styles.searchInput}
          value={search}
        />
        {search ? (
          <Pressable accessibilityLabel="Clear emoji search" accessibilityRole="button" hitSlop={8} onPress={() => setSearch('')}>
            <X size={18} color={palette.onSurfaceVariant} />
          </Pressable>
        ) : null}
      </View>

      {!normalizedSearch && (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.groupTabs}>
            {groups.map(tab => (
              <Pressable
                key={tab.key}
                accessibilityLabel={`${tab.label} emojis`}
                accessibilityRole="tab"
                accessibilityState={{ selected: group === tab.key }}
                onPress={() => {
                  setGroup(tab.key);
                  setVariations(null);
                  listRef.current?.scrollToOffset({ offset: 0, animated: false });
                }}
                style={[styles.groupTab, group === tab.key && styles.selectedGroupTab]}>
                <tab.Icon size={20} strokeWidth={2} color={group === tab.key ? palette.onSecondaryContainer : palette.onSurfaceVariant} />
              </Pressable>
            ))}
          </ScrollView>
          <View style={styles.groupSeparator} />
        </>
      )}

      {variations?.variations?.length ? (
        <View style={styles.variations}>
          <Text style={styles.variationsLabel}>Skin tone</Text>
          <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}>
            {[variations, ...variations.variations].map(option => (
              <Pressable key={option.emoji} accessibilityRole="button" accessibilityLabel={option.description} onPress={() => choose(option.emoji)} style={styles.variationItem}>
                <Text style={styles.emoji}>{option.emoji}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable accessibilityLabel="Close skin tone options" accessibilityRole="button" hitSlop={8} onPress={() => setVariations(null)}>
            <X size={18} color={palette.onSurfaceVariant} />
          </Pressable>
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        data={filtered}
        keyExtractor={item => item.emoji}
        numColumns={columns}
        keyboardShouldPersistTaps="always"
        initialNumToRender={42}
        maxToRenderPerBatch={42}
        windowSize={5}
        getItemLayout={(_, index) => ({ length: cellHeight, offset: Math.floor(index / columns) * cellHeight, index })}
        ListEmptyComponent={<View style={styles.emptyState}><NearbyEmptyCat activity="search" compact /><Text style={styles.empty}>No matching emoji</Text></View>}
        renderItem={({ item }) => (
          <Pressable
            accessibilityLabel={item.description}
            accessibilityRole="button"
            onLongPress={item.variations?.length ? () => setVariations(item) : undefined}
            onPress={() => choose(item.emoji)}
            style={({ pressed }) => [styles.emojiCell, pressed && styles.pressedEmoji]}>
            <Text style={styles.emoji}>{item.emoji}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

export default memo(EmojiPickerPanel);

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  emptyState: { alignItems: 'center', paddingTop: 8 },
  panel: { backgroundColor: palette.elevation.level1, borderRadius: 22, flex: 1, marginHorizontal: 12, marginBottom: 6, overflow: 'hidden' },
  searchRow: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, flexDirection: 'row', height: 44, marginHorizontal: 10, marginTop: 10, paddingHorizontal: 12 },
  searchInput: { color: palette.onSurface, flex: 1, fontSize: 14, minHeight: 42, paddingHorizontal: 9, paddingVertical: 6 },
  groupTabs: { alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 5 },
  groupTab: { alignItems: 'center', borderRadius: 16, height: 38, justifyContent: 'center', width: 38 },
  selectedGroupTab: { backgroundColor: palette.secondaryContainer },
  groupSeparator: { backgroundColor: palette.outlineVariant, height: StyleSheet.hairlineWidth, marginHorizontal: 14, marginBottom: 4 },
  emojiCell: { alignItems: 'center', flex: 1, height: cellHeight, justifyContent: 'center' },
  pressedEmoji: { backgroundColor: palette.secondaryContainer, borderRadius: 12 },
  emoji: { fontSize: 27 },
  variations: { alignItems: 'center', borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 6, paddingHorizontal: 10, paddingVertical: 4 },
  variationsLabel: { color: palette.onSurfaceVariant, fontSize: 11, fontWeight: '700' },
  variationItem: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  empty: { color: palette.onSurfaceVariant, paddingTop: 35, textAlign: 'center' },
});
