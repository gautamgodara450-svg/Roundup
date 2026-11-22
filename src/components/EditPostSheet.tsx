import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from './AppText';
import BottomSheet, { BottomSheetScrollView, BottomSheetTextInput } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ReduceMotion } from 'react-native-reanimated';
import { Check, MapPin, UserRoundPlus, X } from 'lucide-react-native';
import RoundupLoader from './RoundupLoader';
import { countWords } from '../utils/postText';
import useReducedMotion from '../hooks/useReducedMotion';
import LocationPicker from './LocationPicker';
import { listPostTags, type PostEditDetails } from '../services/appwriteContent';
import { loadProfileIdentitiesForUsers, searchProfiles, type AppwriteProfileRow } from '../services/appwriteSocial';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';

type Props = {
  caption: string;
  locationName?: string;
  onClose: () => void;
  onSave: (caption: string, title: string, details: PostEditDetails) => Promise<void>;
  postId?: string;
  title?: string;
  visible: boolean;
};

export default function EditPostSheet({ caption, locationName = '', onClose, onSave, postId, title = '', visible }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [nextCaption, setNextCaption] = useState(caption);
  const [nextTitle, setNextTitle] = useState(title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [nextLocationName, setNextLocationName] = useState(locationName);
  const [locationPickerVisible, setLocationPickerVisible] = useState(false);
  const [tagPickerVisible, setTagPickerVisible] = useState(false);
  const [tagQuery, setTagQuery] = useState('');
  const [tagResults, setTagResults] = useState<AppwriteProfileRow[]>([]);
  const [tagSearchError, setTagSearchError] = useState(false);
  const [tagSearching, setTagSearching] = useState(false);
  const [tagProfiles, setTagProfiles] = useState<AppwriteProfileRow[]>([]);
  const [taggedUserIds, setTaggedUserIds] = useState<string[]>([]);
  const [initialTagIds, setInitialTagIds] = useState<string[]>([]);
  const [tagsLoaded, setTagsLoaded] = useState(false);
  const [tagLoadAttempt, setTagLoadAttempt] = useState(0);
  const reduceMotion = useReducedMotion();
  const sheetRef = useRef<BottomSheet>(null);
  const closingRef = useRef(false);
  const completedRef = useRef(false);
  const { bottom, top } = useSafeAreaInsets();
  const snapPoints = useMemo(() => ['62%', '90%'], []);
  const articleMode = Boolean(title);
  const bodyWordCount = useMemo(() => countWords(nextCaption), [nextCaption]);
  const unchanged = nextCaption.trim() === caption.trim() && nextTitle.trim() === title.trim() &&
    nextLocationName === locationName &&
    [...taggedUserIds].sort().join('|') === [...initialTagIds].sort().join('|');
  const invalid = articleMode
    ? !nextTitle.trim() || nextTitle.trim().length > 50 || bodyWordCount > 250
    : nextCaption.trim().length > 500;
  const finishClose = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    closingRef.current = false;
    onClose();
  };
  const closeSheet = () => {
    if (closingRef.current || completedRef.current) return;
    closingRef.current = true;
    if (sheetRef.current) sheetRef.current.close();
    else finishClose();
  };
  const requestClose = () => {
    if (locationPickerVisible) { Keyboard.dismiss(); setLocationPickerVisible(false); return; }
    if (tagPickerVisible) { Keyboard.dismiss(); setTagPickerVisible(false); return; }
    if (!saving) closeSheet();
  };

  useEffect(() => {
    if (!visible) {
      closingRef.current = false;
      completedRef.current = false;
      return;
    }
    setNextCaption(caption);
    setNextTitle(title);
    setNextLocationName(locationName);
    setLocationPickerVisible(false);
    setTagPickerVisible(false);
    setTagQuery('');
    setTagSearchError(false);
    setTagSearching(false);
    setTaggedUserIds([]);
    setInitialTagIds([]);
    setTagsLoaded(false);
    setTagLoadAttempt(0);
    setError('');
    setSaving(false);
  }, [caption, locationName, title, visible]);

  useEffect(() => {
    if (!visible || !postId) return;
    let active = true;
    listPostTags([postId]).then(async rows => {
      const ids = rows.map(row => row.userId);
      const identities = ids.length ? await loadProfileIdentitiesForUsers(ids) : undefined;
      if (!active) return;
      setTaggedUserIds(ids);
      setInitialTagIds(ids);
      setTagProfiles(identities?.profiles ?? []);
      setTagsLoaded(true);
    }).catch(() => { if (active) setError('Could not load tags. Tap Tag people to retry.'); });
    return () => { active = false; };
  }, [postId, tagLoadAttempt, visible]);

  useEffect(() => {
    if (!tagPickerVisible || tagQuery.trim().length < 2) {
      setTagResults([]);
      setTagSearching(false);
      setTagSearchError(false);
      return;
    }
    let active = true;
    setTagSearching(true);
    setTagSearchError(false);
    const timer = setTimeout(() => {
      searchProfiles(tagQuery).then(rows => { if (active) setTagResults(rows.slice(0, 8)); })
        .catch(() => { if (active) { setTagResults([]); setTagSearchError(true); } })
        .finally(() => { if (active) setTagSearching(false); });
    }, 220);
    return () => { active = false; clearTimeout(timer); };
  }, [tagPickerVisible, tagQuery]);

  const save = async () => {
    if (saving || invalid || unchanged) return;
    setSaving(true);
    setError('');
    try {
      await onSave(nextCaption.trim(), nextTitle.trim(), {
        locationName: nextLocationName,
        ...(tagsLoaded ? { taggedUserIds } : {}),
      });
      closeSheet();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update this post.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal animationType={reduceMotion ? 'none' : 'fade'} hardwareAccelerated statusBarTranslucent transparent visible={visible} onRequestClose={requestClose}>
      <GestureHandlerRootView style={styles.modalRoot}>
      <View style={styles.overlay}>
        <Pressable accessibilityLabel="Close edit post" accessibilityRole="button" accessibilityState={{ disabled: saving }} disabled={saving} style={StyleSheet.absoluteFill} onPress={requestClose} />
        <BottomSheet
          ref={sheetRef}
          index={0}
          snapPoints={snapPoints}
          animateOnMount={!reduceMotion}
          overrideReduceMotion={reduceMotion ? ReduceMotion.Always : ReduceMotion.System}
          enableDynamicSizing={false}
          enablePanDownToClose={!saving}
          keyboardBehavior={Platform.OS === 'android' ? 'extend' : 'interactive'}
          keyboardBlurBehavior="restore"
          android_keyboardInputMode="adjustResize"
          topInset={top + 8}
          backgroundStyle={styles.sheetBackground}
          handleIndicatorStyle={styles.handle}
          onClose={finishClose}>
        <BottomSheetScrollView accessibilityViewIsModal keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(bottom, 12) + 20 }]}>
          <View style={styles.header}>
            <TouchableOpacity accessibilityLabel="Cancel editing" accessibilityRole="button" accessibilityState={{ disabled: saving }} disabled={saving} hitSlop={12} onPress={requestClose}>
              <X color={palette.onSurface} size={23} />
            </TouchableOpacity>
            <Text style={styles.heading}>Edit post</Text>
            <TouchableOpacity accessibilityLabel={saving ? 'Saving post' : 'Save post changes'} accessibilityRole="button" accessibilityState={{ busy: saving, disabled: saving || invalid || unchanged }} disabled={saving || invalid || unchanged} onPress={save}>
              <Text style={[styles.save, (invalid || unchanged) && styles.saveDisabled]}>Save</Text>
            </TouchableOpacity>
          </View>

          {articleMode && (
            <View>
              <BottomSheetTextInput
                accessibilityLabel="Article title"
                maxLength={50}
                multiline
                onChangeText={setNextTitle}
                placeholder="Article title"
                placeholderTextColor={palette.onSurfaceVariant}
                style={styles.titleInput}
                value={nextTitle}
              />
              <Text style={styles.counter}>{nextTitle.trim().length}/50 letters</Text>
            </View>
          )}
          <BottomSheetTextInput
            accessibilityLabel={articleMode ? 'Article body' : 'Post caption'}
            maxLength={articleMode ? undefined : 500}
            multiline
            onChangeText={setNextCaption}
            placeholder={articleMode ? 'Write your article...' : 'Write a caption...'}
            placeholderTextColor={palette.onSurfaceVariant}
            style={styles.captionInput}
            textAlignVertical="top"
            value={nextCaption}
          />
          <Text style={[styles.counter, invalid && styles.counterError]}>
            {articleMode ? `${bodyWordCount}/250 words` : `${nextCaption.trim().length}/500`}
          </Text>
          <TouchableOpacity accessibilityLabel="Edit post location" accessibilityRole="button" onPress={() => { Keyboard.dismiss(); setLocationPickerVisible(true); }} style={styles.detailRow}>
            <MapPin color={palette.onSurface} size={19} />
            <Text numberOfLines={1} style={styles.detailText}>{nextLocationName || 'Add location'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityLabel="Edit tagged people" accessibilityRole="button" onPress={() => {
            if (!tagsLoaded && postId) {
              setError('');
              setTagLoadAttempt(current => current + 1);
              return;
            }
            Keyboard.dismiss();
            setTagPickerVisible(true);
          }} style={styles.detailRow}>
            <UserRoundPlus color={palette.onSurface} size={19} />
            <Text style={styles.detailText}>{!tagsLoaded && postId ? 'Tag people (tap to retry if needed)' : taggedUserIds.length ? `${taggedUserIds.length} people tagged` : 'Tag people'}</Text>
          </TouchableOpacity>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        </BottomSheetScrollView>
        </BottomSheet>
        {locationPickerVisible || tagPickerVisible ? (
          <View style={styles.pickerOverlay}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.pickerKeyboard}>
              {locationPickerVisible ? <LocationPicker
                onBack={() => setLocationPickerVisible(false)}
                onRemove={() => { setNextLocationName(''); setLocationPickerVisible(false); }}
                onSelect={place => { setNextLocationName(place.name); setLocationPickerVisible(false); }}
                selectedLocation={nextLocationName ? { name: nextLocationName } : undefined}
                topInset={top}
              /> : <View style={[styles.tagPicker, { paddingTop: top + 8 }]}>
                <View style={styles.tagHeader}>
                  <TouchableOpacity accessibilityLabel="Back to edit post" accessibilityRole="button" hitSlop={10} onPress={() => { Keyboard.dismiss(); setTagPickerVisible(false); }}>
                    <X color={palette.onSurface} size={23} />
                  </TouchableOpacity>
                  <Text style={styles.tagHeading}>Tag people</Text>
                  <TouchableOpacity accessibilityLabel="Done tagging people" accessibilityRole="button" onPress={() => { Keyboard.dismiss(); setTagPickerVisible(false); }}>
                    <Text style={styles.save}>Done</Text>
                  </TouchableOpacity>
                </View>
                <TextInput accessibilityLabel="Search people to tag" autoCapitalize="none" onChangeText={setTagQuery} placeholder="Search people" placeholderTextColor={palette.onSurfaceVariant} style={styles.tagInput} value={tagQuery} />
                <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: Math.max(bottom, 12) + 16 }}>
                  {tagSearching ? <RoundupLoader size="small" /> : null}
                  {tagSearchError ? <Text accessibilityRole="alert" style={styles.tagStatus}>Could not search people. Try again.</Text> : null}
                  {!tagSearching && !tagSearchError && tagQuery.trim().length >= 2 && tagResults.length === 0 ? <Text style={styles.tagStatus}>No people found.</Text> : null}
                  {[...tagProfiles.filter(person => taggedUserIds.includes(person.$id)), ...tagResults.filter(person => !taggedUserIds.includes(person.$id)).slice(0, 12)]
                    .filter((person, index, all) => all.findIndex(candidate => candidate.$id === person.$id) === index)
                    .map(person => {
                      const selected = taggedUserIds.includes(person.$id);
                      return <TouchableOpacity key={person.$id} accessibilityLabel={`${selected ? 'Remove tag for' : 'Tag'} ${person.username || person.name}`} accessibilityRole="checkbox" accessibilityState={{ checked: selected }} onPress={() => {
                        setTagProfiles(current => [...current.filter(item => item.$id !== person.$id), person]);
                        setTaggedUserIds(current => selected ? current.filter(id => id !== person.$id) : [...current, person.$id].slice(0, 20));
                      }} style={styles.tagRow}>
                        <Text numberOfLines={1} style={styles.tagName}>@{person.username || person.name}</Text>
                        {selected ? <Check color={palette.primary} size={18} /> : null}
                      </TouchableOpacity>;
                    })}
                </ScrollView>
              </View>}
            </KeyboardAvoidingView>
          </View>
        ) : null}
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  captionInput: { backgroundColor: palette.elevation.level1, borderRadius: 16, color: palette.onSurface, fontSize: 16, lineHeight: 23, marginTop: 16, minHeight: 104, paddingHorizontal: 14, paddingTop: 12 },
  counter: { alignSelf: 'flex-end', color: palette.onSurfaceVariant, fontSize: 12, marginTop: 6 },
  counterError: { color: palette.error },
  error: { color: palette.error, fontSize: 13, lineHeight: 18, marginTop: 12 },
  detailRow: { alignItems: 'center', flexDirection: 'row', minHeight: 48, paddingHorizontal: 5 },
  detailText: { color: palette.onSurface, flex: 1, fontSize: 15, marginLeft: 12 },
  pickerOverlay: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0, zIndex: 30 },
  pickerKeyboard: { backgroundColor: palette.background, flex: 1 },
  tagPicker: { backgroundColor: palette.background, flex: 1, paddingHorizontal: 16 },
  tagHeader: { alignItems: 'center', flexDirection: 'row', minHeight: 48 },
  tagHeading: { color: palette.onSurface, flex: 1, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  tagInput: { backgroundColor: palette.elevation.level1, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, color: palette.onSurface, fontSize: 15, marginVertical: 12, height: 44, paddingHorizontal: 12, paddingVertical: 0 },
  tagStatus: { color: palette.onSurfaceVariant, fontSize: 14, paddingHorizontal: 10, paddingVertical: 12 },
  tagRow: { alignItems: 'center', flexDirection: 'row', minHeight: 48, paddingHorizontal: 10 },
  tagName: { color: palette.onSurface, flex: 1, fontSize: 14 },
  handle: { backgroundColor: palette.outline, height: 4, width: 36 },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  heading: { color: palette.onSurface, fontSize: 17, fontWeight: '800' },
  modalRoot: { flex: 1 },
  overlay: { backgroundColor: palette.backdrop, flex: 1, justifyContent: 'flex-end' },
  save: { color: palette.primary, fontSize: 15, fontWeight: '800', minWidth: 38, textAlign: 'right' },
  saveDisabled: { color: palette.onSurfaceVariant },
  sheetBackground: { backgroundColor: palette.elevation.level2, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  sheet: { minHeight: 260, paddingHorizontal: 20, paddingTop: 10 },
  titleInput: { backgroundColor: palette.elevation.level1, borderRadius: 16, color: palette.onSurface, fontSize: 21, fontWeight: '800', lineHeight: 27, marginTop: 22, maxHeight: 100, paddingHorizontal: 14, paddingVertical: 12 },
});
