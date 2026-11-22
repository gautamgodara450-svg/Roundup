import React, { memo, useEffect, useMemo, useState } from 'react';
import { FlatList, Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './AppText';
import { ArrowLeft, Check, MapPin, Search, X } from 'lucide-react-native';
import { TouchableRipple } from 'react-native-paper';
import RoundupLoader from './RoundupLoader';
import { displayLocation, listSavedLocationNames, normalizeLocationName, type SelectedPlace } from '../services/appwriteLocations';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = {
  onBack: () => void;
  onRemove?: () => void;
  onSelect: (place: SelectedPlace) => void;
  selectedLocation?: { id?: string; name: string };
  topInset?: number;
};

function LocationPicker({ onBack, onRemove, onSelect, selectedLocation, topInset = 0 }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [query, setQuery] = useState('');
  const [savedNames, setSavedNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const typedName = normalizeLocationName(query);
  const suggestions = useMemo(() => {
    if (!typedName) return savedNames.slice(0, 12);
    const term = typedName.toLocaleLowerCase();
    return savedNames.filter(name => name.toLocaleLowerCase().includes(term)).slice(0, 12);
  }, [savedNames, typedName]);
  const canUseTypedName = Boolean(typedName) && !suggestions.some(name => name.toLocaleLowerCase() === typedName.toLocaleLowerCase());

  useEffect(() => {
    let active = true;
    listSavedLocationNames()
      .then(names => { if (active) setSavedNames(names); })
      .catch(() => { if (active) setHistoryUnavailable(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const chooseName = (name: string) => {
    const normalized = normalizeLocationName(name);
    if (!normalized) return;
    Keyboard.dismiss();
    onSelect(displayLocation(normalized));
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, topInset > 0 && { paddingTop: topInset + 8 }]}>
        <Pressable accessibilityLabel="Back to post" accessibilityRole="button" hitSlop={10} onPress={() => { Keyboard.dismiss(); onBack(); }} style={styles.headerAction}>
          <ArrowLeft color={palette.onSurface} size={24} />
        </Pressable>
        <Text style={styles.title}>Add location</Text>
        {selectedLocation ? (
          <Pressable accessibilityLabel="Remove location" accessibilityRole="button" hitSlop={10} onPress={() => { Keyboard.dismiss(); onRemove?.(); }} style={styles.headerAction}>
            <Text style={styles.remove}>Remove</Text>
          </Pressable>
        ) : <View style={styles.headerSpacer} />}
      </View>

      <View style={styles.searchBar}>
        <Search color={palette.onSurfaceVariant} size={18} />
        <TextInput
          accessibilityLabel="Enter location name"
          autoCapitalize="words"
          maxLength={120}
          onChangeText={setQuery}
          onSubmitEditing={() => chooseName(typedName)}
          placeholder="Search or add a location"
          placeholderTextColor={palette.onSurfaceVariant}
          returnKeyType="done"
          style={styles.searchInput}
          value={query}
        />
        {query.length ? (
          <Pressable accessibilityLabel="Clear location name" accessibilityRole="button" hitSlop={8} onPress={() => setQuery('')} style={styles.clearSearch}>
            <X color={palette.onSurfaceVariant} size={17} />
          </Pressable>
        ) : null}
      </View>
      <FlatList
        contentContainerStyle={styles.list}
        data={suggestions}
        initialNumToRender={12}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={name => name.toLocaleLowerCase()}
        ListHeaderComponent={canUseTypedName ? (
          <TouchableRipple accessibilityLabel={`Add location ${typedName}`} accessibilityRole="button" onPress={() => chooseName(typedName)} rippleColor={palette.primary + '18'} style={styles.placeRow}>
            <View style={styles.placeRowContent}>
              <View style={styles.placeIcon}><MapPin color={palette.onSecondaryContainer} size={19} /></View>
              <View style={styles.placeCopy}>
                <Text numberOfLines={1} style={styles.placeName}>Add “{typedName}”</Text>
                <Text style={styles.placeHint}>New location</Text>
              </View>
            </View>
          </TouchableRipple>
        ) : null}
        ListEmptyComponent={!typedName && !loading ? (
          <Text style={styles.emptyText}>{historyUnavailable ? 'Recent locations unavailable. You can still add a new one.' : 'Type a location to add it to your post.'}</Text>
        ) : null}
        ListFooterComponent={loading ? <View style={styles.loading}><RoundupLoader size="small" /></View> : null}
        renderItem={({ item }) => {
          const selected = item.toLocaleLowerCase() === selectedLocation?.name.toLocaleLowerCase();
          return <TouchableRipple accessibilityLabel={`Select ${item}`} accessibilityRole="button" accessibilityState={{ selected }} onPress={() => chooseName(item)} rippleColor={palette.primary + '18'} style={[styles.placeRow, selected && styles.selectedRow]}>
            <View style={styles.placeRowContent}>
              <View style={styles.placeIcon}><MapPin color={palette.onSecondaryContainer} size={19} /></View>
              <View style={styles.placeCopy}>
                <Text numberOfLines={1} style={styles.placeName}>{item}</Text>
                <Text style={styles.placeHint}>Recent location</Text>
              </View>
              {selected ? <Check color={palette.primary} size={19} strokeWidth={3} /> : null}
            </View>
          </TouchableRipple>;
        }}
      />
    </View>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  container: { backgroundColor: palette.background, bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 30 },
  header: { alignItems: 'center', backgroundColor: palette.background, flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 8 },
  headerAction: { alignItems: 'center', justifyContent: 'center', minHeight: 48, width: 64 },
  title: { color: palette.onSurface, flex: 1, fontSize: 20, fontWeight: '600', textAlign: 'center' },
  headerSpacer: { width: 64 },
  remove: { color: palette.error, fontSize: 14, fontWeight: '700' },
  searchBar: { alignItems: 'center', backgroundColor: palette.elevation.level2, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, flexDirection: 'row', height: 44, marginHorizontal: 16, marginTop: 14, paddingHorizontal: 16 },
  searchInput: { color: palette.onSurface, flex: 1, fontSize: 15, marginLeft: 9, paddingVertical: 0 },
  clearSearch: { alignItems: 'center', height: 32, justifyContent: 'center', width: 32 },
  list: { paddingBottom: 30, paddingTop: 10 },
  placeRow: { backgroundColor: palette.elevation.level1, borderRadius: 20, marginHorizontal: 12, marginVertical: 3 },
  placeRowContent: { alignItems: 'center', flexDirection: 'row', minHeight: 66, paddingHorizontal: 18, paddingVertical: 9 },
  selectedRow: { backgroundColor: palette.secondaryContainer },
  placeIcon: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  placeCopy: { flex: 1, marginLeft: 12 },
  placeName: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  placeHint: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 3 },
  emptyText: { color: palette.onSurfaceVariant, fontSize: 14, marginHorizontal: 24, marginTop: 22, textAlign: 'center' },
  loading: { alignItems: 'center', padding: 20 },
});

export default memo(LocationPicker);
