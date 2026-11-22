import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import BottomSheet, { BottomSheetFlatList } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import CatAvatar from './CatAvatar';
import RoundupLoader from './RoundupLoader';
import NearbyEmptyCat from './NearbyEmptyCat';
import InlineFollowButton from './InlineFollowButton';
import { listPostLikesPage } from '../services/appwriteContent';
import { loadProfileIdentitiesForUsers, type AppwriteProfileRow } from '../services/appwriteSocial';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
function LikedByHandle() {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  return (
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.title}>Liked by</Text>
    </View>
  );
}

type Props = {
  visible: boolean;
  postId: string;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
};

function LikerAvatar({ profile }: { profile: AppwriteProfileRow }) {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [profile.avatarUrl]);
  return profile.avatarUrl && !failed ? (
    <Image
      onError={() => setFailed(true)}
      source={{ uri: profile.avatarUrl, cache: 'force-cache' }}
      style={styles.avatar}
    />
  ) : <CatAvatar seed={profile.$id} size={42} />;
}

export default function LikedBySheet({ visible, postId, onClose, onOpenProfile }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const insets = useSafeAreaInsets();
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['58%', '92%'], []);
  const [people, setPeople] = useState<AppwriteProfileRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const loadingRef = useRef(false);
  const generationRef = useRef(0);

  const loadPage = useCallback(async (cursor?: string) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    const generation = generationRef.current;
    setLoading(true);
    setError(false);
    try {
      const page = await listPostLikesPage(postId, cursor);
      const identities = await loadProfileIdentitiesForUsers(page.userIds);
      if (generation !== generationRef.current) return;
      setPeople(current => {
        const next = cursor ? [...current, ...identities.profiles] : identities.profiles;
        return Array.from(new Map(next.map(person => [person.$id, person])).values());
      });
      setNextCursor(page.nextCursor);
    } catch {
      if (generation === generationRef.current) setError(true);
    } finally {
      if (generation === generationRef.current) {
        loadingRef.current = false;
        setLoading(false);
      }
    }
  }, [postId]);

  useEffect(() => {
    generationRef.current += 1;
    loadingRef.current = false;
    if (visible) {
      setPeople([]);
      setNextCursor(undefined);
      loadPage();
    }
    return () => { generationRef.current += 1; };
  }, [loadPage, visible]);

  const dismiss = useCallback(() => {
    if (sheetRef.current) sheetRef.current.close();
    else onClose();
  }, [onClose]);

  return (
    <Modal animationType="none" onRequestClose={dismiss} statusBarTranslucent transparent visible={visible}>
      <GestureHandlerRootView style={styles.root}>
        <Pressable accessibilityLabel="Close liked by list" onPress={dismiss} style={StyleSheet.absoluteFill} />
        <BottomSheet
          ref={sheetRef}
          index={0}
          snapPoints={snapPoints}
          animateOnMount
          enableDynamicSizing={false}
          enablePanDownToClose
          enableContentPanningGesture
          backgroundStyle={styles.sheetBackground}
          handleComponent={LikedByHandle}
          onClose={onClose}>
          <BottomSheetFlatList
            data={people}
            keyExtractor={person => person.$id}
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 12) }}
            onEndReached={() => { if (nextCursor && !loading) loadPage(nextCursor); }}
            onEndReachedThreshold={0.4}
            renderItem={({ item }) => (
              <TouchableOpacity
                accessibilityLabel={`Open ${item.username || item.name || 'user'}'s profile`}
                accessibilityRole="button"
                activeOpacity={0.7}
                onPress={() => { onClose(); onOpenProfile(item.$id); }}
                style={styles.person}>
                <LikerAvatar profile={item} />
                <View style={styles.personCopy}>
                  <Text numberOfLines={1} style={styles.name}>{item.name || item.username || 'Roundup member'}</Text>
                  {item.username ? <Text numberOfLines={1} style={styles.username}>@{item.username.replace(/^@/, '')}</Text> : null}
                </View>
                <InlineFollowButton userId={item.$id} name={item.name || item.username} compact />
              </TouchableOpacity>
            )}
            ListEmptyComponent={loading ? null : (
              <View style={styles.empty}>
                {!error && <NearbyEmptyCat activity="heart" compact />}
                <Text style={styles.emptyText}>{error ? 'Could not load likes.' : 'No likes yet'}</Text>
                {error ? <TouchableOpacity accessibilityRole="button" onPress={() => loadPage()}>
                  <Text style={styles.retry}>Try again</Text>
                </TouchableOpacity> : null}
              </View>
            )}
            ListFooterComponent={loading ? <View style={styles.loading}><RoundupLoader size="small" /></View> : error && people.length ? (
              <TouchableOpacity accessibilityRole="button" onPress={() => loadPage(nextCursor)} style={styles.loading}>
                <Text style={styles.retry}>Try again</Text>
              </TouchableOpacity>
            ) : null}
          />
        </BottomSheet>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  root: { backgroundColor: 'rgba(0,0,0,0.25)', flex: 1 },
  sheetBackground: { backgroundColor: palette.surface, borderTopLeftRadius: 26, borderTopRightRadius: 26 },
  header: { alignItems: 'center', justifyContent: 'center', minHeight: 46, paddingHorizontal: 20 },
  title: { color: palette.onSurface, fontSize: 17, fontWeight: '700' },
  person: { alignItems: 'center', flexDirection: 'row', minHeight: 64, paddingHorizontal: 18 },
  avatar: { borderRadius: 21, height: 42, width: 42 },
  personCopy: { flex: 1, marginLeft: 12 },
  name: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  username: { color: palette.onSurfaceVariant, fontSize: 13, marginTop: 2 },
  empty: { alignItems: 'center', paddingTop: 45 },
  emptyText: { color: palette.onSurfaceVariant, fontSize: 14 },
  retry: { color: palette.onSurface, fontSize: 14, fontWeight: '700', marginTop: 12 },
  loading: { alignItems: 'center', paddingVertical: 14 },
});
