import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './AppText';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import RoundupSwitch from './RoundupSwitch';
import { DEFAULT_POST_INTERACTION_SETTINGS, type PostInteractionSettings } from '../services/appwriteContent';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
const options: { key: keyof PostInteractionSettings; label: string }[] = [
  { key: 'comments', label: 'Allow comments' },
  { key: 'nowFeed', label: 'Show in Now Feed' },
  { key: 'viewCount', label: 'Show view count' },
  { key: 'likeCount', label: 'Show like count' },
  { key: 'dislikeCount', label: 'Show dislike count' },
  { key: 'shareCount', label: 'Show share count' },
  { key: 'saveCount', label: 'Show save count' },
];

type Props = {
  visible: boolean;
  settings?: PostInteractionSettings;
  onClose: () => void;
  onSave: (settings: PostInteractionSettings) => Promise<void>;
};

export default function ManagePostSheet({ visible, settings, onClose, onSave }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const [draft, setDraft] = useState<PostInteractionSettings>(settings ?? DEFAULT_POST_INTERACTION_SETTINGS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { bottom } = useSafeAreaInsets();

  useEffect(() => {
    if (visible) {
      setDraft({ ...(settings ?? DEFAULT_POST_INTERACTION_SETTINGS) });
      setError('');
    }
  }, [settings, visible]);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave(draft);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save post settings.');
    } finally {
      setSaving(false);
    }
  };

  return <Modal animationType="slide" onRequestClose={() => !saving && onClose()} statusBarTranslucent transparent visible={visible}>
    <View style={styles.overlay}>
      <Pressable accessibilityLabel="Close manage post" disabled={saving} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View style={[styles.sheet, { paddingBottom: Math.max(bottom, 16) + 12 }]}>
        <View style={styles.handle} />
        <Text style={styles.title}>Manage post</Text>
        <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
          {options.map(({ key, label }) => <View key={key} style={styles.row}>
            <Text style={styles.label}>{label}</Text>
            <RoundupSwitch accessibilityLabel={label} disabled={saving} value={draft[key]} onValueChange={value => setDraft(current => ({ ...current, [key]: value }))} />
          </View>)}
        </ScrollView>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={saving} onPress={onClose} style={styles.action}><Text style={styles.actionText}>Cancel</Text></Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ busy: saving }} disabled={saving} onPress={save} style={[styles.action, styles.save]}>
            <Text style={[styles.actionText, styles.saveText]}>Save</Text>
          </Pressable>
        </View>
      </View>
    </View>
  </Modal>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: palette.backdrop },
  sheet: { backgroundColor: palette.elevation.level2, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 20, paddingTop: 10 },
  handle: { alignSelf: 'center', backgroundColor: palette.outline, borderRadius: 3, height: 4, width: 36 },
  title: { color: palette.onSurface, fontSize: 18, fontWeight: '700', marginBottom: 14, marginTop: 12, textAlign: 'center' },
  scroll: { maxHeight: 360 },
  row: { alignItems: 'center', borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', minHeight: 52 },
  label: { color: palette.onSurface, fontSize: 15 },
  error: { color: palette.error, marginTop: 12 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  action: { alignItems: 'center', borderRadius: 16, flex: 1, justifyContent: 'center', minHeight: 48 },
  actionText: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  save: { backgroundColor: palette.primary },
  saveText: { color: palette.onPrimary },
});
