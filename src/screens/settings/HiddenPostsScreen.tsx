import React, { useCallback, useEffect, useState } from 'react';
import { Alert, DeviceEventEmitter, FlatList, Image, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import ScreenHeader from '../../components/ScreenHeader';
import RoundupLoader from '../../components/RoundupLoader';
import { getPostById, getPostMediaUrls, getPostThumbnailUrl, type PostRow } from '../../services/appwriteContent';
import { getFeedPreferences, saveFeedPreference } from '../../services/feedPreferences';
import { useAppearance } from '../../context/AppearanceContext';
import { splitPostCaption } from '../../utils/postText';
import { AppwriteRequestError } from '../../services/appwrite';
import { getAuthGeneration } from '../../services/appwriteAuth';

export default function HiddenPostsScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const colors = theme.colors;
  const [posts, setPosts] = useState<PostRow[]>([]);
  const [unavailableIds, setUnavailableIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const generation = getAuthGeneration();
    setLoading(true);
    try {
      const prefs = await getFeedPreferences(true);
      const results: PromiseSettledResult<PostRow>[] = [];
      for (let offset = 0; offset < prefs.hiddenPostIds.length; offset += 8) {
        results.push(...await Promise.allSettled(prefs.hiddenPostIds.slice(offset, offset + 8).map(id => getPostById(id))));
        if (generation !== getAuthGeneration()) return;
      }
      if (generation !== getAuthGeneration()) return;
      setPosts(results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []));
      setUnavailableIds(results.flatMap((result, index) => result.status === 'rejected' && result.reason instanceof AppwriteRequestError && [403, 404].includes(result.reason.status) ? [prefs.hiddenPostIds[index]] : []));
      setFailed(results.some(result => result.status === 'rejected' && !(result.reason instanceof AppwriteRequestError && [403, 404].includes(result.reason.status))));
    } catch { if (generation === getAuthGeneration()) setFailed(true); }
    finally { if (generation === getAuthGeneration()) setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => {
    const clear = () => { setPosts([]); setUnavailableIds([]); };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', clear);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', clear);
    return () => { changed.remove(); expired.remove(); };
  }, []);
  const restore = async (post: PostRow) => {
    const generation = getAuthGeneration();
    try {
      await saveFeedPreference(post.$id, post.authorId, 'undo');
      if (generation === getAuthGeneration()) setPosts(current => current.filter(item => item.$id !== post.$id));
    } catch { if (generation === getAuthGeneration()) Alert.alert('Could not unhide post', 'Please try again.'); }
  };
  const removeUnavailable = async (id: string) => {
    const generation = getAuthGeneration();
    try {
      await saveFeedPreference(id, '', 'undo');
      if (generation === getAuthGeneration()) setUnavailableIds(current => current.filter(item => item !== id));
    } catch { if (generation === getAuthGeneration()) Alert.alert('Could not unhide post', 'Please try again.'); }
  };
  const unavailableRows = unavailableIds.map(id => ({ $id: id, authorId: '', mediaUrl: '', mediaType: 'unavailable', visibility: 'private' } as PostRow));
  const visibleRows = [...posts, ...unavailableRows];
  return <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
    <ScreenHeader title="Hidden posts" onBack={() => navigation.goBack()} />
    {loading ? <RoundupLoader size="medium" style={styles.empty} /> : <FlatList
      data={visibleRows} keyExtractor={post => post.$id} contentContainerStyle={visibleRows.length ? styles.content : styles.empty}
      ListEmptyComponent={<Text style={{ color: colors.onSurfaceVariant }}>{failed ? 'Some hidden posts could not be loaded.' : 'No hidden posts'}</Text>}
      ListFooterComponent={failed ? <TouchableOpacity accessibilityRole="button" onPress={load}><Text style={{ color: colors.onSurface }}>Try again</Text></TouchableOpacity> : null}
      renderItem={({ item }) => {
        if (item.mediaType === 'unavailable') return <View style={styles.row}>
          <View style={[styles.image, { backgroundColor: colors.surfaceVariant }]} />
          <Text style={[styles.text, { color: colors.onSurfaceVariant }]}>Post unavailable</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remove unavailable post" onPress={() => { removeUnavailable(item.$id); }}><Text style={{ color: colors.onSurface, fontWeight: '700' }}>Remove</Text></TouchableOpacity>
        </View>;
        const image = getPostThumbnailUrl(item);
        const caption = splitPostCaption(item.caption);
        return <View style={styles.row}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open hidden post" style={styles.postPreview} onPress={() => getPostMediaUrls(item).length ? navigation.navigate('SharedPost', { postId: item.$id, userId: item.authorId, focusedOnly: true }) : navigation.navigate('BriefPost', { postId: item.$id })}>
            {image ? <Image source={{ uri: image }} style={styles.image} /> : <View style={[styles.image, { backgroundColor: colors.surfaceVariant }]} />}
            <Text numberOfLines={2} style={[styles.text, { color: colors.onSurface }]}>{caption.title || caption.body || 'Post'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Unhide post" onPress={() => { restore(item); }}><Text style={{ color: colors.onSurface, fontWeight: '700' }}>Unhide</Text></TouchableOpacity>
        </View>;
      }} />}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  container: { flex: 1 }, content: { padding: 16 }, empty: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 12 },
  postPreview: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  image: { height: 58, width: 58, borderRadius: 8 }, text: { flex: 1, fontSize: 14 },
});
