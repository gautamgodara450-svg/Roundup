import React, { memo, useMemo } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import { Copy, Eye, MessageSquareText } from 'lucide-react-native';
import ProfileMediaThumbnail from './ProfileMediaThumbnail';
import { useAppearance } from '../context/AppearanceContext';
import { getPostMediaThumbnailUrls, getPostMediaUrls, isStandaloneVideoPost, type PostRow } from '../services/appwriteContent';
import { splitPostCaption } from '../utils/postText';

/** Lightweight grid preview: never mounts a video player or reaction listeners. */
export default memo(function ProfilePostGridTile({ post, thumbnail, onPress, portrait = false }: {
  post: PostRow; thumbnail?: string; onPress: () => void; portrait?: boolean;
}) {
  const { theme } = useAppearance();
  const media = getPostMediaUrls(post);
  const video = isStandaloneVideoPost(post);
  const poster = thumbnail || getPostMediaThumbnailUrls(post)[0] || (!video ? media[0] : '');
  const text = useMemo(() => splitPostCaption(post.caption || ''), [post.caption]);
  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={`Open ${video ? 'vid' : media.length ? 'post' : 'brief post'}${text.title ? `: ${text.title}` : ''}`}
    activeOpacity={0.8}
    onPress={onPress}
    style={[styles.tile, portrait && styles.portrait]}>
    {media.length ? <ProfileMediaThumbnail uri={poster} /> : <View style={[styles.textTile, { backgroundColor: theme.colors.secondaryContainer }]}>
      <MessageSquareText size={18} color={theme.colors.onSurfaceVariant} />
      {!!text.title && <Text numberOfLines={2} style={[styles.title, { color: theme.colors.onSurface }]}>{text.title}</Text>}
      <Text numberOfLines={4} style={[styles.body, { color: theme.colors.onSurfaceVariant }]}>{text.body}</Text>
    </View>}
    {media.length > 1 && <Copy size={16} color="#FFFFFF" style={styles.carousel} />}
    {video && Number(post.viewCount) > 0 && <View style={styles.views}>
      <Eye size={12} color="#FFFFFF" />
      <Text style={styles.viewText}>{post.viewCount}</Text>
    </View>}
  </TouchableOpacity>;
});

const styles = StyleSheet.create({
  tile: { width: '33.333333%', aspectRatio: 1, padding: 1 },
  portrait: { aspectRatio: 9 / 16 },
  textTile: { flex: 1, padding: 10, justifyContent: 'center' },
  title: { fontSize: 12, fontWeight: '700', marginTop: 5 },
  body: { fontSize: 11, lineHeight: 15, marginTop: 4 },
  carousel: { position: 'absolute', top: 7, right: 7 },
  views: { position: 'absolute', bottom: 7, left: 7, flexDirection: 'row', alignItems: 'center', gap: 4 },
  viewText: { color: '#FFFFFF', fontSize: 11, fontWeight: '600' },
});
