import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Bell, Bookmark, ChevronLeft, ChevronRight, CircleHelp, EyeOff, IdCard, Info, KeyRound, LogOut, Palette, Shield, ShieldBan, Trash2, User, type LucideIcon } from 'lucide-react-native';
import { signOut } from '../services/appwriteAuth';
import { navigationRef } from '../navigation/navigationRef';
import { useAppActions } from '../context/AppDataContext';
import { APPEARANCE_PALETTES, DARK_MODE_OPTIONS, useAppearance, type AppearancePaletteId } from '../context/AppearanceContext';

type SettingsEntry = { label: string; description: string; icon: LucideIcon; screen?: string; action?: 'appearance' | 'account' | 'logout'; danger?: boolean };
type SettingsSection = { title: string; entries: SettingsEntry[] };

const sections: SettingsSection[] = [
  { title: '', entries: [
    { label: 'Account', description: 'Profile details, password and account management', icon: User, action: 'account' },
    { label: 'Saved posts', description: 'Find posts, vids and briefs you saved', icon: Bookmark, screen: 'SavedPosts' },
    { label: 'Privacy', description: 'Choose who can see and contact you', icon: Shield, screen: 'Privacy' },
    { label: 'Blocked accounts', description: 'Review accounts you have blocked', icon: ShieldBan, screen: 'BlockedUsers' },
    { label: 'Appearance', description: 'Change the app color palette', icon: Palette, action: 'appearance' },
    { label: 'Notifications', description: 'Choose which alerts you receive', icon: Bell, screen: 'NotificationSettings' },
    { label: 'Hidden posts', description: 'Review posts removed from your feed', icon: EyeOff, screen: 'HiddenPosts' },
    { label: 'Help & support', description: 'Get answers or report a problem', icon: CircleHelp, screen: 'HelpSupport' },
    { label: 'About', description: 'App version, terms and privacy policy', icon: Info, screen: 'About' },
    { label: 'Log out', description: 'Sign out of this device', icon: LogOut, action: 'logout', danger: true },
  ] },
];
const accountEntries: SettingsEntry[] = [
  { label: 'Edit profile', description: 'Update your photo, name, bio and username', icon: User, screen: 'EditProfile' },
  { label: 'Personal information', description: 'See the details linked to your account', icon: IdCard, screen: 'PersonalInformation' },
  { label: 'Change password', description: 'Set a new password for your account', icon: KeyRound, screen: 'ChangePassword' },
  { label: 'Delete account', description: 'Permanently remove your account', icon: Trash2, screen: 'DeleteAccount', danger: true },
];

type Props = { visible: boolean; onClose: () => void; navigation: any; onNavigateToScreen?: () => void; appearanceOnly?: boolean; onPaletteSelected?: () => void };

export default function SettingsDrawer({ visible, onClose, navigation, onNavigateToScreen, appearanceOnly = false, onPaletteSelected }: Props) {
  const insets = useSafeAreaInsets();
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['58%', '92%'], []);
  const afterCloseRef = useRef<(() => void) | undefined>(undefined);
  const closingRef = useRef(false);
  const returningFromScreen = useRef(false);
  const [page, setPage] = useState<'menu' | 'appearance' | 'account'>(appearanceOnly ? 'appearance' : 'menu');
  const [loggingOut, setLoggingOut] = useState(false);
  const { resetAppData } = useAppActions();
  const { paletteId, setPaletteId, darkMode, setDarkMode, theme } = useAppearance();
  const colors = theme.colors;

  useEffect(() => {
    if (!visible) return;
    closingRef.current = false;
    if (!returningFromScreen.current) setPage(appearanceOnly ? 'appearance' : 'menu');
    returningFromScreen.current = false;
  }, [visible, appearanceOnly]);

  const close = useCallback((next?: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    afterCloseRef.current = next;
    if (sheetRef.current) sheetRef.current.close();
    else { onClose(); afterCloseRef.current = undefined; next?.(); }
  }, [onClose]);

  const handleSheetClose = useCallback(() => {
    const next = afterCloseRef.current;
    afterCloseRef.current = undefined;
    onClose();
    next?.();
  }, [onClose]);

  const logout = () => {
    Alert.alert('Log out?', 'You will need to sign in again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: async () => {
        if (loggingOut) return;
        setLoggingOut(true);
        try {
          await signOut();
          resetAppData();
          onClose();
          navigationRef.resetRoot({ index: 0, routes: [{ name: 'Login' }] });
        } catch (error) {
          Alert.alert('Unable to log out', error instanceof Error ? error.message : 'Please try again.');
        } finally {
          setLoggingOut(false);
        }
      } },
    ]);
  };

  const choose = (entry: SettingsEntry) => {
    if (entry.action === 'appearance') { setPage('appearance'); return; }
    if (entry.action === 'account') { setPage('account'); return; }
    if (entry.action === 'logout') { logout(); return; }
    if (entry.screen) close(() => { returningFromScreen.current = true; onNavigateToScreen?.(); navigation.navigate(entry.screen); });
  };

  return (
    <Modal animationType="none" onRequestClose={() => !appearanceOnly && page !== 'menu' ? setPage('menu') : close()} statusBarTranslucent transparent visible={visible}>
      {visible ? <GestureHandlerRootView style={styles.overlay}>
        <Pressable accessibilityLabel="Close settings menu" onPress={() => close()} style={styles.backdrop} />
        <BottomSheet ref={sheetRef} index={0} snapPoints={snapPoints} topInset={insets.top}
          enableDynamicSizing={false} enablePanDownToClose enableContentPanningGesture
          backgroundStyle={[styles.sheetBackground, { backgroundColor: colors.background }]}
          handleComponent={null} onClose={handleSheetClose}>
          <View style={[styles.dragHandle, { backgroundColor: colors.outlineVariant }]} />
          <View style={styles.header}>
            {!appearanceOnly && page !== 'menu' ? (
              <TouchableOpacity accessibilityLabel="Back to settings" accessibilityRole="button" onPress={() => setPage('menu')} style={styles.headerButton}>
                <ChevronLeft size={24} color={colors.onSurface} />
              </TouchableOpacity>
            ) : <View style={styles.headerButton} />}
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.onSurface }]}>{page === 'menu' ? 'Settings' : page === 'account' ? 'Account' : 'Appearance'}</Text>
            <View style={styles.headerButton} />
          </View>

          <BottomSheetScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 12) + 28 }]} showsVerticalScrollIndicator={false} nestedScrollEnabled>
            {page !== 'appearance' ? (page === 'account' ? [{ title: '', entries: accountEntries }] : sections).map(section => (
              <View key={section.title} style={styles.section}>
                {!!section.title && <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}>{section.title}</Text>}
                {section.entries.map((entry, index) => {
                  const Icon = entry.icon;
                  return (
                    <View key={entry.label}>
                      <TouchableOpacity
                        accessibilityLabel={`${entry.label}. ${entry.description}`}
                        accessibilityRole="button"
                        activeOpacity={0.65}
                        disabled={entry.action === 'logout' && loggingOut}
                        onPress={() => choose(entry)}
                        style={styles.row}>
                        <Icon size={21} color={entry.danger ? colors.error : colors.onSurfaceVariant} strokeWidth={1.9} />
                        <View style={styles.rowCopy}>
                          <Text style={[styles.rowLabel, { color: entry.danger ? colors.error : colors.onSurface }]}>
                            {entry.action === 'logout' && loggingOut ? 'Logging out…' : entry.label}
                          </Text>
                          <Text style={[styles.rowDescription, { color: colors.onSurfaceVariant }]}>{entry.description}</Text>
                        </View>
                        {entry.screen || entry.action === 'appearance' || entry.action === 'account' ? <ChevronRight size={19} color={colors.onSurfaceVariant} /> : null}
                      </TouchableOpacity>
                      {index < section.entries.length - 1 ? <View style={[styles.divider, { backgroundColor: colors.outlineVariant }]} /> : null}
                    </View>
                  );
                })}
              </View>
            )) : (
              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: colors.onSurfaceVariant, marginTop: 10 }]}>Dark mode</Text>
                <View accessibilityRole="radiogroup" style={[styles.modeOptions, { backgroundColor: colors.secondaryContainer }]}>
                  {DARK_MODE_OPTIONS.map(option => <TouchableOpacity
                    key={option.id}
                    accessibilityRole="radio"
                    accessibilityLabel={`${option.label} dark mode`}
                    accessibilityState={{ selected: darkMode === option.id }}
                    onPress={() => setDarkMode(option.id)}
                    style={[styles.modeOption, darkMode === option.id && { backgroundColor: colors.surface }]}>
                    <Text style={{ color: colors.onSurface, fontWeight: darkMode === option.id ? '700' : '400' }}>{option.label}</Text>
                  </TouchableOpacity>)}
                </View>
                <Text style={[styles.modeDescription, { color: colors.onSurfaceVariant }]}>Auto follows your device settings.</Text>
                {(Object.entries(APPEARANCE_PALETTES) as Array<[AppearancePaletteId, typeof APPEARANCE_PALETTES[AppearancePaletteId]]>).map(([id, option]) => (
                  <TouchableOpacity
                    key={id}
                    accessibilityLabel={`${option.label} palette`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: paletteId === id }}
                    activeOpacity={0.7}
                    onPress={() => { setPaletteId(id); onPaletteSelected?.(); }}
                    style={[styles.paletteRow, { borderBottomColor: colors.outlineVariant }]}>
                    <View style={[styles.swatch, { backgroundColor: option.background, borderColor: option.outline }]}>
                      <View style={[styles.swatchInner, { backgroundColor: option.surface }]} />
                    </View>
                    <Text style={[styles.rowText, { color: colors.onSurface }]}>{option.label}</Text>
                    <View style={[styles.radio, { borderColor: paletteId === id ? colors.onSurface : colors.outline }]}>
                      {paletteId === id ? <View style={[styles.radioDot, { backgroundColor: colors.onSurface }]} /> : null}
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </BottomSheetScrollView>
        </BottomSheet>
      </GestureHandlerRootView> : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.38)' },
  sheetBackground: { borderTopLeftRadius: 28, borderTopRightRadius: 28, elevation: 0, shadowOpacity: 0, shadowColor: 'transparent' },
  dragHandle: { alignSelf: 'center', borderRadius: 2, height: 4, marginTop: 10, width: 32 },
  header: { alignItems: 'center', flexDirection: 'row', height: 58, paddingHorizontal: 16 },
  headerButton: { alignItems: 'center', height: 44, justifyContent: 'center', width: 44 },
  heading: { flex: 1, fontSize: 21, fontWeight: '600', textAlign: 'center' },
  scrollContent: { paddingBottom: 28 },
  section: { marginTop: 4, paddingHorizontal: 16 },
  sectionTitle: { fontSize: 12, fontWeight: '700', letterSpacing: 0.3, marginBottom: 6, paddingHorizontal: 12, textTransform: 'uppercase' },
  row: { alignItems: 'center', flexDirection: 'row', minHeight: 69, paddingHorizontal: 12, paddingVertical: 9 },
  rowCopy: { flex: 1, marginLeft: 17, marginRight: 8 },
  rowLabel: { fontSize: 15, fontWeight: '600' },
  rowDescription: { fontSize: 12, lineHeight: 17, marginTop: 3 },
  rowText: { flex: 1, fontSize: 15, fontWeight: '500', marginLeft: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 50, opacity: 0.8 },
  paletteRow: { alignItems: 'center', flexDirection: 'row', minHeight: 66, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  modeOptions: { borderRadius: 24, flexDirection: 'row', marginTop: 6, padding: 4 },
  modeOption: { alignItems: 'center', borderRadius: 20, flex: 1, paddingVertical: 11 },
  modeDescription: { fontSize: 12, marginBottom: 12, marginTop: 8, paddingHorizontal: 12 },
  swatch: { alignItems: 'center', borderRadius: 18, borderWidth: 1, height: 42, justifyContent: 'center', width: 42 },
  swatchInner: { borderRadius: 10, height: 23, width: 23 },
  radio: { alignItems: 'center', borderRadius: 10, borderWidth: 2, height: 20, justifyContent: 'center', width: 20 },
  radioDot: { borderRadius: 5, height: 10, width: 10 },
});
