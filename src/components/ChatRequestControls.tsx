import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { ShieldCheck } from 'lucide-react-native';
import { useAppearance } from '../context/AppearanceContext';

export function ChatRequestWarning() {
  const { theme: { colors } } = useAppearance();
  return <View style={[styles.warning, { backgroundColor: colors.secondaryContainer }]}>
    <ShieldCheck size={18} color={colors.onSecondaryContainer} />
    <View style={styles.warningContent}>
      <Text style={[styles.warningTitle, { color: colors.onSecondaryContainer }]}>Take a moment before accepting</Text>
      <Text style={[styles.warningText, { color: colors.onSecondaryContainer }]}>Check who is messaging you. Be careful with links, money requests and personal information. They won&apos;t see that you&apos;ve read this until you accept.</Text>
    </View>
  </View>;
}

export default function ChatRequestControls({ busy, onAccept, onBlock, onProfile }: {
  busy: boolean; onAccept: () => void; onBlock: () => void; onProfile: () => void;
}) {
  const { theme: { colors } } = useAppearance();
  return <View style={styles.actions}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Accept message request" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={onAccept} style={[styles.action, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}>
      <Text style={[styles.label, { color: colors.onPrimary }]}>Accept</Text>
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Block this account" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onBlock} style={[styles.action, { backgroundColor: colors.elevation.level1 }]}>
      <Text style={[styles.label, { color: colors.error }]}>Block</Text>
    </TouchableOpacity>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="View sender profile" disabled={busy} onPress={onProfile} style={[styles.action, { backgroundColor: colors.elevation.level1 }]}>
      <Text style={[styles.label, { color: colors.onSurface }]}>Profile</Text>
    </TouchableOpacity>
  </View>;
}

const styles = StyleSheet.create({
  warning: { flexDirection: 'row', gap: 9, marginTop: 66, marginHorizontal: 14, marginBottom: 8, padding: 12, borderRadius: 16 },
  warningContent: { flex: 1 },
  warningTitle: { fontSize: 13, fontWeight: '700', marginBottom: 4 },
  warningText: { fontSize: 12, lineHeight: 17 },
  actions: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8 },
  action: { flex: 1, borderRadius: 22, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 14, fontWeight: '600' },
});
