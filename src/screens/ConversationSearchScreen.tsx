import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Search, X } from 'lucide-react-native';

import RoundupLoader from '../components/RoundupLoader';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import ScreenHeader from '../components/ScreenHeader';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { getConversationById, getOrCreateConversation, searchMessagesPage, type ConversationRow, type MessageRow } from '../services/appwriteContent';
import { stripSharedPostMarker } from '../utils/postSharing';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';

function previewText(row: MessageRow) {
  const text = stripSharedPostMarker((row.text || '').replace(/^\[roundup-reply:[A-Za-z0-9_.-]{1,64}\]\s*/, ''));
  return text.replace(/^\[video\]\s*/, '') || (row.mediaUrl ? 'Shared media' : 'Message');
}

export default function ConversationSearchScreen({ navigation, route }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);
  const recipientId: string = route?.params?.uid || '';
  const [room, setRoom] = useState<ConversationRow | null>(null);
  const [viewerId, setViewerId] = useState('');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [initializing, setInitializing] = useState(true);
  const [roomLoadError, setRoomLoadError] = useState(false);
  const [roomRetry, setRoomRetry] = useState(0);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<TextInput>(null);
  useInputFocusRecovery([searchInputRef], undefined, navigation);
  const [results, setResults] = useState<MessageRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const searchGeneration = useRef(0);
  const loadingMoreRef = useRef(false);
  const roomId = room?.$id || '';
  const deletedAt = room && viewerId
    ? room.participantA === viewerId ? room.participantADeletedAt : room.participantBDeletedAt
    : undefined;

  useEffect(() => {
    let active = true;
    if (!recipientId) {
      setInitializing(false);
      return () => { active = false; };
    }
    setInitializing(true);
    setRoomLoadError(false);
    setRoom(null);
    setViewerId('');
    setHiddenIds(new Set());
    getCurrentAppwriteUser().then(async viewer => {
      const requestedRoomId: string = route?.params?.conversationId || '';
      const found = requestedRoomId
        ? await getConversationById(requestedRoomId).catch(() => getOrCreateConversation(recipientId))
        : await getOrCreateConversation(recipientId);
      if (!active) return;
      if (found && [found.participantA, found.participantB].includes(viewer.$id) && [found.participantA, found.participantB].includes(recipientId)) {
        const hiddenJson = await AsyncStorage.getItem(`roundup:hidden-messages:v1:${viewer.$id}:${found.$id}`).catch(() => null);
        if (!active) return;
        try {
          const parsed: unknown = JSON.parse(hiddenJson || '[]');
          setHiddenIds(new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []));
        } catch { setHiddenIds(new Set()); }
        setRoom(found);
      }
      setViewerId(viewer.$id);
      setInitializing(false);
    }).catch(() => {
      if (!active) return;
      setInitializing(false);
      setRoomLoadError(true);
    });
    return () => { active = false; searchGeneration.current += 1; };
  }, [recipientId, roomRetry, route?.params?.conversationId]);

  const fetchResults = useCallback(async (term: string, cursor: string | undefined, generation: number) => {
    if (!roomId || term.length < 3) return;
    setLoading(true);
    setLoadError(false);
    try {
      const page = await searchMessagesPage(roomId, term, cursor, deletedAt);
      if (generation !== searchGeneration.current) return;
      setResults(current => cursor
        ? [...current, ...page.rows.filter(row => !hiddenIds.has(row.$id))]
        : page.rows.filter(row => !hiddenIds.has(row.$id)));
      setNextCursor(page.nextCursor === cursor ? undefined : page.nextCursor);
    } catch {
      if (generation === searchGeneration.current) setLoadError(true);
    } finally {
      if (generation === searchGeneration.current) setLoading(false);
      loadingMoreRef.current = false;
    }
  }, [deletedAt, hiddenIds, roomId]);

  useEffect(() => {
    const generation = ++searchGeneration.current;
    setResults([]);
    setNextCursor(undefined);
    setLoadError(false);
    setLoading(false);
    const term = query.trim();
    if (!roomId || term.length < 3) return undefined;
    const timer = setTimeout(() => fetchResults(term, undefined, generation), 280);
    return () => clearTimeout(timer);
  }, [fetchResults, query, roomId]);

  const loadMore = () => {
    if (!nextCursor || loading || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    fetchResults(query.trim(), nextCursor, searchGeneration.current);
  };

  useEffect(() => {
    if (!initializing && !loading && !roomLoadError && !loadError && !results.length && nextCursor && !loadingMoreRef.current) {
      loadingMoreRef.current = true;
      fetchResults(query.trim(), nextCursor, searchGeneration.current);
    }
  }, [fetchResults, initializing, loadError, loading, nextCursor, query, results.length, roomLoadError]);

  const openResult = (item: MessageRow) => {
    if (!recipientId || !roomId) return;
    navigation.navigate('Conversation', {
      uid: recipientId,
      name: route?.params?.name,
      avatar: route?.params?.avatar,
      focusMessageId: item.$id,
    });
  };

  return <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <SafeAreaView edges={['top', 'bottom']} style={styles.root}>
      <ScreenHeader title="Search chat" onBack={() => navigation.goBack()} />
      <Pressable accessible={false} style={styles.searchBox} onPress={() => searchInputRef.current?.focus()}>
        <Search color={palette.onSurfaceVariant} size={19} />
        <TextInput
          ref={searchInputRef}
          accessibilityLabel="Search messages in this chat"
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          maxLength={100}
          onChangeText={setQuery}
          onPressIn={() => searchInputRef.current?.focus()}
          placeholder="Search messages"
          placeholderTextColor={palette.onSurfaceVariant}
          returnKeyType="search"
          style={styles.input}
          value={query}
        />
        {query ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')}><X color={palette.onSurfaceVariant} size={19} /></TouchableOpacity> : null}
      </Pressable>
      <FlatList
        contentContainerStyle={styles.results}
        data={results}
        keyboardShouldPersistTaps="always"
        keyExtractor={item => item.$id}
        onEndReached={() => { if (!initializing && !roomLoadError && !loadError) loadMore(); }}
        onEndReachedThreshold={0.5}
        renderItem={({ item }) => <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Open message: ${previewText(item)}`} onPress={() => openResult(item)} style={styles.result}>
          <Text numberOfLines={2} style={styles.resultText}>{previewText(item)}</Text>
          <Text style={styles.resultMeta}>{item.senderId === viewerId ? 'You' : route?.params?.name || 'Roundup member'} · {item.$createdAt ? new Date(item.$createdAt).toLocaleString() : ''}</Text>
        </TouchableOpacity>}
        ListEmptyComponent={!loading && !initializing ? <View style={styles.emptyState}>{!roomLoadError && !loadError && <NearbyEmptyCat activity="search" compact />}<Text style={styles.empty}>{roomLoadError ? 'Could not load this chat.' : loadError ? 'Could not search messages. Try again.' : query.trim().length < 3 ? 'Type at least 3 characters to search this chat.' : !roomId ? 'No messages in this chat yet.' : 'No matching messages'}</Text></View> : null}
        ListFooterComponent={initializing || loading ? <View style={styles.loader}><RoundupLoader size="small" /></View> : roomLoadError || loadError ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry message search" onPress={() => {
          if (roomLoadError) setRoomRetry(current => current + 1);
          else if (loadError && !results.length) fetchResults(query.trim(), undefined, searchGeneration.current);
          else loadMore();
        }} style={styles.loadMore}><Text style={styles.loadMoreText}>Try again</Text></TouchableOpacity> : null}
      />
    </SafeAreaView>
  </KeyboardAvoidingView>;
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  emptyState: { alignItems: 'center', paddingTop: 24 },
  root: { backgroundColor: palette.background, flex: 1 },
  searchBox: { alignItems: 'center', backgroundColor: palette.surface, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, flexDirection: 'row', gap: 10, marginHorizontal: 16, marginVertical: 10, height: 44, paddingHorizontal: 14 },
  input: { color: palette.onSurface, flex: 1, fontSize: 15, paddingVertical: 8 },
  results: { flexGrow: 1, paddingBottom: 24 },
  result: { backgroundColor: palette.surface, borderRadius: 15, marginBottom: 6, marginHorizontal: 16, paddingHorizontal: 16, paddingVertical: 13 },
  resultText: { color: palette.onSurface, fontSize: 15, lineHeight: 21 },
  resultMeta: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 5 },
  empty: { color: palette.onSurfaceVariant, paddingHorizontal: 25, paddingTop: 48, textAlign: 'center' },
  loader: { alignItems: 'center', paddingVertical: 20 },
  loadMore: { alignSelf: 'center', padding: 16 },
  loadMoreText: { color: palette.onSurface, fontWeight: '600' },
});
