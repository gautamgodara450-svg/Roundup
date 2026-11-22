import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, FlatList, KeyboardAvoidingView, Platform, AppState, DeviceEventEmitter, Alert, Modal, Pressable, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused, useScrollToTop } from '@react-navigation/native';
import useActiveTabRefresh from '../hooks/useActiveTabRefresh';
import useNavigationScrollMotion from '../hooks/useNavigationScrollMotion';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  Search,
  MessageCircle,
  Archive,
  Bell,
  BellOff,
  Check,
  ListChecks,
  Trash2,
  X,
} from 'lucide-react-native';

import Colors from '../theme/colors';
import Fonts from '../theme/fonts';
import Spacing from '../theme/spacing';
import { roundupLightTheme } from '../theme/material3';

import TabSwipeNavigation from '../components/TabSwipeNavigation';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialRefreshControl from '../components/MaterialRefreshControl';
import CircularAvatar from '../components/CircularAvatar';
import useOnlineChatUsers from '../hooks/useOnlineChatUsers';
import useChatTypingRooms from '../hooks/useChatTypingRooms';
import {
  getUnreadDirectMessageCounts,
  getLatestVisibleMessage,
  listConversationsPage,
  updateConversationState,
  type ConversationStateOperation,
  type ConversationFolder,
  type ConversationPageCursor,
  type ConversationRow,
  type MessageRow,
} from '../services/appwriteContent';
import { loadProfileIdentitiesForUsers, searchProfiles } from '../services/appwriteSocial';
import { deletedAccountName, isDeletedAccountId } from '../utils/deletedAccount';
import { popupMenuStyles } from '../theme/popupMenu';
import { clearAppwriteReadCache, invalidateAppwriteTableReadCache } from '../services/appwrite';
import { listBlockedUserIds } from '../services/appwriteSafety';
import { getAuthGeneration, getCurrentAppwriteUser, getRememberedUserId } from '../services/appwriteAuth';
import { subscribeToProfileRows, subscribeToTableRows } from '../services/appwriteRealtime';
import { readOfflineCache, writeOfflineCache } from '../services/offlineCache';
import useReducedMotion from '../hooks/useReducedMotion';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import { chatInboxMessagePreview } from '../utils/chatInboxMessagePreview';
import useChatBadgeCounts from '../hooks/useChatBadgeCounts';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';
import { forgetWarmConversation } from '../services/conversationWarmCache';

type Chat = {
  id: string;
  roomId: string;
  folder: ConversationFolder;
  muted: boolean;
  name: string;
  username: string;
  avatar: string;
  lastMessage: string;
  time: string;
  unread: number;
  online: boolean;
  updatedAt: string;
};

type Contact = Pick<Chat, 'id' | 'name' | 'username' | 'avatar' | 'online'>;

const ChatAvatar = React.memo(function ChatAvatarView({ avatar, name }: Pick<Chat, 'avatar' | 'name'>) {
  return <CircularAvatar uri={avatar} name={name} />;
});

async function hydrateChats(currentUserId: string, conversations: ConversationRow[]): Promise<Chat[]> {
  const otherUserIds = conversations
    .filter(row => row.participantA === currentUserId || row.participantB === currentUserId)
    .map(row => row.participantA === currentUserId ? row.participantB : row.participantA);
  const [social, unreadByConversation, blockedUserIds, hiddenEntries] = await Promise.all([
    loadProfileIdentitiesForUsers(otherUserIds),
    getUnreadDirectMessageCounts(conversations, currentUserId),
    listBlockedUserIds(),
    Promise.all(conversations.map(async row => {
      const key = `roundup:hidden-messages:v1:${currentUserId}:${row.$id}`;
      return [key, await AsyncStorage.getItem(key)] as [string, string | null];
    })).catch(() => [] as Array<[string, string | null]>),
  ]);
  const profilesById = new Map(social.profiles.map(profile => [profile.$id, profile]));
  const hiddenByRoom = new Map<string, Set<string>>();
  hiddenEntries.forEach(([key, value]) => {
    if (!value) return;
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) hiddenByRoom.set(key.split(':').pop() || '', new Set(parsed.filter((id): id is string => typeof id === 'string')));
    } catch { /* Ignore invalid local visibility data. */ }
  });
  const latestVisibleByRoom = new Map<string, MessageRow | null>();
  await Promise.all(conversations.map(async row => {
    const hiddenIds = hiddenByRoom.get(row.$id);
    if (!hiddenIds?.size) return;
    const deletedAt = row.participantA === currentUserId ? row.participantADeletedAt : row.participantBDeletedAt;
    try {
      latestVisibleByRoom.set(row.$id, await getLatestVisibleMessage(row.$id, hiddenIds, deletedAt) || null);
    } catch { /* Keep the server preview if the optional reconciliation is offline. */ }
  }));
  return Array.from(new Map(conversations
    .filter(row => row.participantA === currentUserId || row.participantB === currentUserId)
    .map(row => {
      const otherUserId = row.participantA === currentUserId ? row.participantB : row.participantA;
      if (blockedUserIds.has(otherUserId)) return undefined;
      const profile = profilesById.get(otherUserId);
      const visibleMessage = latestVisibleByRoom.get(row.$id);
      const lastMessageAt = visibleMessage === undefined ? row.lastMessageAt || row.$updatedAt || '' : visibleMessage?.$createdAt || '';
      const deletedAt = row.participantA === currentUserId ? row.participantADeletedAt : row.participantBDeletedAt;
      // Deleting a chat hides only this participant's history. A newer
      // message makes the conversation visible again without affecting peers.
      if (deletedAt && (!lastMessageAt || Date.parse(lastMessageAt) <= Date.parse(deletedAt))) {
        return undefined;
      }
      const visiblePreview = chatInboxMessagePreview(visibleMessage?.text || '', visibleMessage?.mediaUrl);
      const chat: Chat = {
        id: otherUserId,
        roomId: row.$id,
        folder: (row.participantA === currentUserId ? row.participantAFolder : row.participantBFolder) || 'chats',
        muted: (row.participantA === currentUserId ? row.participantAMuted : row.participantBMuted) === true,
        name: deletedAccountName(otherUserId, profile?.name || profile?.username || 'Roundup member'),
        username: profile?.username || '',
        avatar: profile?.avatarUrl || '',
        lastMessage: visibleMessage === undefined
          ? chatInboxMessagePreview(row.lastMessage || '') || 'Start a conversation'
          : visiblePreview || 'Start a conversation',
        time: lastMessageAt
          ? new Date(lastMessageAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : '',
        unread: unreadByConversation.get(row.$id) ?? 0,
        online: false,
        updatedAt: lastMessageAt,
      };
      return chat;
    })
    .filter((chat): chat is Chat => Boolean(chat))
    .map(chat => [chat.id, chat])).values()).sort((a, b) =>
      Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
}

export default function ChatsScreen({ navigation }: any) {
  const navigationScroll = useNavigationScrollMotion('Chats');
  const { theme, paletteId } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const chatBadges = useChatBadgeCounts();

  const isFocused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [search, setSearch] = useState('');
  const searchInputRef = useRef<TextInput>(null);
  useInputFocusRecovery([searchInputRef], undefined, navigation);
  const [activeFolder, setActiveFolder] = useState<ConversationFolder>('chats');
  const [chatItems, setChatItems] = useState<Chat[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [currentUserId, setCurrentUserId] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const chatsListRef = useRef<FlatList<Chat>>(null);
  useScrollToTop(chatsListRef);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const [chatLoadFailed, setChatLoadFailed] = useState(false);
  const [chatsInitialLoading, setChatsInitialLoading] = useState(true);
  const [hasMoreChats, setHasMoreChats] = useState(false);
  const [loadingMoreChats, setLoadingMoreChats] = useState(false);
  const [searchingPeople, setSearchingPeople] = useState(false);
  const [chatMenu, setChatMenu] = useState<{ chat: Chat; left: number; top: number } | null>(null);
  const [selectedRoomIds, setSelectedRoomIds] = useState<Set<string>>(new Set());
  const [updatingChats, setUpdatingChats] = useState(false);
  const conversationCursor = useRef<ConversationPageCursor | undefined>(undefined);
  const loadMoreRequest = useRef(false);
  const chatRequestGeneration = useRef(0);
  const liveInboxLoaded = useRef(false);
  const loadedFoldersRef = useRef(new Set<ConversationFolder>());
  const inboxOwnerId = useRef('');
  const hasChatsRef = useRef(false);
  const folderChangesInFlight = useRef(new Set<string>());
  const livePreviewMessageIds = useRef(new Set<string>());
  const chatUserIds = [...new Set(chatItems.map(chat => chat.id))].sort().join('|');
  const chatRoomIds = [...new Set(chatItems.map(chat => chat.roomId))].sort().join('|');
  const typingRoomIds = useChatTypingRooms(chatRoomIds, currentUserId, isFocused && isAppActive);
  const onlineChatUserIds = useOnlineChatUsers(chatUserIds.split('|').filter(id => !isDeletedAccountId(id)).join('|'), isFocused && isAppActive && Boolean(currentUserId));
  hasChatsRef.current = chatItems.some(chat => chat.folder === activeFolder);

  useEffect(() => {
    let active = true;
    getRememberedUserId()
      .then(async ownerId => ({ ownerId, cached: await readOfflineCache<Chat[]>('chats-v3', ownerId) }))
      .then(async ({ ownerId, cached }) => {
        if (!active || !ownerId || !cached?.length || liveInboxLoaded.current) return;
        if (inboxOwnerId.current && inboxOwnerId.current !== ownerId) return;
        if (await getRememberedUserId() !== ownerId || !active || liveInboxLoaded.current) return;
        inboxOwnerId.current = ownerId;
        setChatItems(current => current.length ? current : cached.map(chat => ({
          ...chat,
          lastMessage: chatInboxMessagePreview(chat.lastMessage),
        })));
        setChatsInitialLoading(false);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!isFocused) return;
    const ids = chatUserIds ? chatUserIds.split('|') : [];
    const profileUnsubscribe = subscribeToProfileRows(ids, profile => {
      setChatItems(current => {
        let changed = false;
        const next = current.map(chat => {
          if (chat.id !== profile.$id) return chat;
          const avatar = profile.avatarUrl || '';
          const name = profile.name || profile.username || chat.name;
          const username = profile.username || '';
          if (avatar === chat.avatar && name === chat.name && username === chat.username) return chat;
          changed = true;
          return { ...chat, avatar, name, username };
        });
        return changed ? next : current;
      });
    });
    return () => {
      profileUnsubscribe();
    };
  }, [chatUserIds, isFocused]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setIsAppActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('roundup:chat-preview-updated', (event: {
      ownerId: string;
      roomId: string;
      lastMessage: string;
      updatedAt: string;
      lastSender?: 'me' | 'other';
      seen?: boolean;
    }) => {
      if (!event.ownerId || event.ownerId !== inboxOwnerId.current) return;
      setChatItems(current => current.map(chat => chat.roomId === event.roomId ? {
        ...chat,
        lastMessage: chatInboxMessagePreview(event.lastMessage),
        time: event.updatedAt ? new Date(event.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '',
        updatedAt: event.updatedAt,
      } : chat));
    });
    return () => subscription.remove();
  }, []);

  const loadChats = useCallback(async () => {
      const requestGeneration = ++chatRequestGeneration.current;
      const authGeneration = getAuthGeneration();
      loadMoreRequest.current = false;
      conversationCursor.current = undefined;
      setHasMoreChats(false);
      const currentUser = await getCurrentAppwriteUser();
      if (requestGeneration !== chatRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
      const accountChanged = Boolean(inboxOwnerId.current && inboxOwnerId.current !== currentUser.$id);
      // Attach the account's live listeners before profile/unread hydration.
      // Otherwise a message arriving during the first load can be missed.
      inboxOwnerId.current = currentUser.$id;
      setCurrentUserId(currentUser.$id);
      if (accountChanged) {
        inboxOwnerId.current = currentUser.$id;
        loadedFoldersRef.current.clear();
        setChatItems([]);
        setContacts([]);
        setChatsInitialLoading(true);
      }
      const page = await listConversationsPage(currentUser.$id, undefined, 25, activeFolder);
      const uniqueChats = (await hydrateChats(currentUser.$id, page.rows))
        .filter(chat => chat.folder === activeFolder);
      if (requestGeneration !== chatRequestGeneration.current || authGeneration !== getAuthGeneration()) return;
      inboxOwnerId.current = currentUser.$id;
      liveInboxLoaded.current = true;
      loadedFoldersRef.current.add(activeFolder);
      setChatItems(current => {
        const loadedIds = new Set(uniqueChats.map(chat => chat.id));
        const currentByRoom = new Map(current.map(chat => [chat.roomId, chat]));
        const next = [
          ...(accountChanged ? [] : current.filter(chat => chat.folder !== activeFolder && !loadedIds.has(chat.id))),
          ...uniqueChats.map(chat => {
            const live = accountChanged ? undefined : currentByRoom.get(chat.roomId);
            return live && Date.parse(live.updatedAt) > Date.parse(chat.updatedAt || '')
              ? { ...chat, lastMessage: live.lastMessage, updatedAt: live.updatedAt, time: live.time, unread: live.unread }
              : chat;
          }),
        ];
        writeOfflineCache('chats-v3', currentUser.$id, next).catch(() => undefined);
        return next;
      });
      conversationCursor.current = page.nextCursor;
      setHasMoreChats(Boolean(page.nextCursor));
      setChatLoadFailed(false);
  }, [activeFolder]);
  useActiveTabRefresh(navigation, () => {
    setRefreshing(true);
    clearAppwriteReadCache();
    return loadChats().catch(() => setChatLoadFailed(true)).finally(() => setRefreshing(false));
  });

  const loadMoreChats = useCallback(async () => {
    if (loadMoreRequest.current || !hasMoreChats || !conversationCursor.current || search.trim()) return;
    loadMoreRequest.current = true;
    const requestGeneration = chatRequestGeneration.current;
    const authGeneration = getAuthGeneration();
    setLoadingMoreChats(true);
    try {
      const currentUser = await getCurrentAppwriteUser();
      if (requestGeneration !== chatRequestGeneration.current || authGeneration !== getAuthGeneration() || currentUser.$id !== inboxOwnerId.current) return;
      const page = await listConversationsPage(currentUser.$id, conversationCursor.current, 25, activeFolder);
      const nextChats = (await hydrateChats(currentUser.$id, page.rows))
        .filter(chat => chat.folder === activeFolder);
      if (requestGeneration !== chatRequestGeneration.current || authGeneration !== getAuthGeneration() || currentUser.$id !== inboxOwnerId.current) return;
      setChatItems(current => {
        const merged = new Map(current.map(chat => [chat.id, chat]));
        nextChats.forEach(chat => merged.set(chat.id, chat));
        return [...merged.values()].sort((a, b) =>
          Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
      });
      conversationCursor.current = page.nextCursor;
      setHasMoreChats(Boolean(page.nextCursor));
    } catch {
      setChatLoadFailed(true);
    } finally {
      loadMoreRequest.current = false;
      setLoadingMoreChats(false);
    }
  }, [activeFolder, hasMoreChats, search]);

  useEffect(() => {
    const term = search.trim();
    if (!term) {
      setContacts([]);
      setSearchingPeople(false);
      return;
    }
    let active = true;
    const authGeneration = getAuthGeneration();
    setSearchingPeople(true);
    const timer = setTimeout(() => {
      Promise.all([searchProfiles(term), listBlockedUserIds(), getCurrentAppwriteUser()])
        .then(([profiles, blockedUserIds, currentUser]) => {
          if (!active || authGeneration !== getAuthGeneration() || (inboxOwnerId.current && currentUser.$id !== inboxOwnerId.current)) return;
          setCurrentUserId(currentUser.$id);
          const visibleProfiles = profiles
            .filter(profile => profile.$id !== currentUser.$id && !blockedUserIds.has(profile.$id));
          setContacts(visibleProfiles
            .map(profile => ({
              id: profile.$id,
              name: profile.name || profile.username || 'Roundup member',
              username: profile.username || '',
              avatar: profile.avatarUrl || '',
              online: false,
            })));
        })
        .catch(() => { if (active) setContacts([]); })
        .finally(() => { if (active) setSearchingPeople(false); });
    }, 280);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [currentUserId, search]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      // Existing conversations remain interactive while the inbox refreshes.
      const hasExistingChats = hasChatsRef.current || loadedFoldersRef.current.has(activeFolder);
      if (!hasExistingChats) setChatsInitialLoading(true);
      loadChats().catch(() => {
        if (!active) return;
        // Preserve the account-bound inbox cache during a temporary outage.
        if (!loadedFoldersRef.current.has(activeFolder)) setChatLoadFailed(true);
      }).finally(() => {
        if (active) setChatsInitialLoading(false);
      });
      // Push events refresh this instantly. Keep a modest recovery interval
      // only while the inbox is visible, rather than consuming bandwidth in
      // the background.
      const refreshInbox = () => {
        loadChats().catch(() => undefined);
      };
      const interval = isAppActive ? setInterval(refreshInbox, 2 * 60_000) : undefined;
      return () => {
        active = false;
        chatRequestGeneration.current += 1;
        loadMoreRequest.current = false;
        if (interval) clearInterval(interval);
      };
    }, [activeFolder, isAppActive, loadChats]),
  );

  useEffect(() => {
    if (!isFocused || !currentUserId) return;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refreshInbox = () => {
      chatRequestGeneration.current += 1;
      invalidateAppwriteTableReadCache('conversations');
      invalidateAppwriteTableReadCache('messages');
      invalidateAppwriteTableReadCache('message_reads');
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        loadChats().catch(() => {
          if (!loadedFoldersRef.current.has(activeFolder)) setChatLoadFailed(true);
        });
      }, 100);
    };
    const conversationsUnsubscribe = subscribeToTableRows<ConversationRow>('conversations', row => {
      if (row.participantA !== currentUserId && row.participantB !== currentUserId) return;
      if (row.lastMessageAt) setChatItems(current => current.map(chat => {
        if (chat.roomId !== row.$id || Date.parse(row.lastMessageAt!) < Date.parse(chat.updatedAt || '')) return chat;
        return { ...chat, lastMessage: chatInboxMessagePreview(row.lastMessage || ''), updatedAt: row.lastMessageAt!,
          time: new Date(row.lastMessageAt!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
      }).sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '')));
      refreshInbox();
    });
    const pushSubscription = DeviceEventEmitter.addListener('roundup:notification-received', (data?: { type?: string; recipientId?: string }) => {
      if (data?.recipientId && data.recipientId !== currentUserId) return;
      if (data?.type && data.type !== 'message') return;
      refreshInbox();
    });
    const messageSubscription = DeviceEventEmitter.addListener('roundup:direct-message-updated', (event?: { ownerId?: string; row?: MessageRow; events?: string[] }) => {
      if (event?.ownerId && event.ownerId !== currentUserId) return;
      const row = event?.row;
      if (row && event?.events?.some(kind => kind.endsWith('.create'))) {
        const key = `${currentUserId}:${row.$id}`;
        const first = !livePreviewMessageIds.current.has(key);
        livePreviewMessageIds.current.add(key);
        if (livePreviewMessageIds.current.size > 500) livePreviewMessageIds.current.delete(livePreviewMessageIds.current.values().next().value!);
        setChatItems(current => current.map(chat => {
          if (chat.roomId !== row.roomId || !row.$createdAt || Date.parse(row.$createdAt) < Date.parse(chat.updatedAt || '')) return chat;
          return { ...chat, lastMessage: chatInboxMessagePreview(row.text || '', row.mediaUrl),
            updatedAt: row.$createdAt, time: new Date(row.$createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            unread: row.senderId !== currentUserId && first ? chat.unread + 1 : chat.unread };
        }).sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '')));
      }
      refreshInbox();
    });
    const readSubscription = DeviceEventEmitter.addListener('roundup:room-read-settled', refreshInbox);
    const connectedSubscription = DeviceEventEmitter.addListener('roundup:realtime-connected', refreshInbox);
    return () => {
      conversationsUnsubscribe();
      pushSubscription.remove();
      messageSubscription.remove();
      readSubscription.remove();
      connectedSubscription.remove();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [activeFolder, currentUserId, isFocused, loadChats]);

  const chats = useMemo(() => {
    return chatItems.filter(chat => chat.folder === activeFolder && (
      chat.name.toLowerCase().includes(search.toLowerCase()) ||
      chat.username.toLowerCase().includes(search.toLowerCase().replace(/^@/, ''))),
    );
  }, [activeFolder, chatItems, search]);

  const people = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return [];
    const existingChatIds = new Set(chatItems.map(chat => chat.id));
    return contacts.filter(contact =>
      !existingChatIds.has(contact.id) && (
        contact.name.toLowerCase().includes(query) ||
        contact.username.toLowerCase().includes(query.replace(/^@/, ''))
      ),
    );
  }, [chatItems, contacts, search]);

  const openConversation = (chat: Chat) => {
    setChatItems(current =>
      current.map(item =>
        item.id === chat.id ? { ...item, unread: 0 } : item,
      ),
    );
    navigation.navigate('Conversation', {
      uid: chat.id,
      roomId: chat.roomId,
      ownerId: inboxOwnerId.current || currentUserId,
      name: chat.name,
      avatar: chat.avatar,
      online: chat.online,
      folder: chat.folder,
    });
  };

  const toggleSelection = (roomId: string) => {
    setSelectedRoomIds(current => {
      const next = new Set(current);
      if (next.has(roomId)) next.delete(roomId);
      else next.add(roomId);
      return next;
    });
  };

  const showChatMenu = (chat: Chat, event: GestureResponderEvent) => {
    if (selectedRoomIds.size || updatingChats) return;
    const { pageX, pageY } = event.nativeEvent;
    setChatMenu({
      chat,
      left: Math.max(12, Math.min(pageX - 85, screenWidth - 196)),
      top: Math.max(52, Math.min(pageY - 30, screenHeight - 214)),
    });
  };

  const applyOperation = async (targetChats: Chat[], operation: ConversationStateOperation) => {
    const ids = [...new Set(targetChats.map(chat => chat.roomId).filter(Boolean))];
    if (!ids.length || updatingChats || ids.some(id => folderChangesInFlight.current.has(id))) return;
    ids.forEach(id => folderChangesInFlight.current.add(id));
    setUpdatingChats(true);
    setChatMenu(null);
    setSelectedRoomIds(new Set());
    const previous = new Map(targetChats.map(chat => [chat.roomId, chat]));
    setChatItems(current => operation === 'delete'
      ? current.filter(chat => !previous.has(chat.roomId))
      : current.map(chat => previous.has(chat.roomId) ? {
        ...chat,
        ...(operation === 'archive' ? { folder: 'archived' as const } : {}),
        ...(operation === 'restore' ? { folder: 'chats' as const } : {}),
        ...(operation === 'mute' ? { muted: true } : {}),
        ...(operation === 'unmute' ? { muted: false } : {}),
      } : chat));
    try {
      // The Function accepts up to 20 rooms and verifies every participant
      // before mutating any row. The UI may select more than one batch.
      for (let index = 0; index < ids.length; index += 20) {
        await updateConversationState(ids.slice(index, index + 20), operation);
      }
      if (operation === 'delete') targetChats.forEach(chat => forgetWarmConversation(currentUserId, chat.id));
      clearAppwriteReadCache();
      await loadChats().catch(() => undefined);
    } catch (error) {
      setChatItems(current => {
        const withoutTargets = current.filter(chat => !previous.has(chat.roomId));
        return [...withoutTargets, ...previous.values()]
          .sort((a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || ''));
      });
      clearAppwriteReadCache();
      loadChats().catch(() => undefined);
      Alert.alert('Could not update chats', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      ids.forEach(id => folderChangesInFlight.current.delete(id));
      setUpdatingChats(false);
    }
  };

  const confirmDelete = (targetChats: Chat[]) => { applyOperation(targetChats, 'delete').catch(() => undefined); };

  const selectedChats = chatItems.filter(chat => selectedRoomIds.has(chat.roomId));
  const selectedAllMuted = selectedChats.length > 0 && selectedChats.every(chat => chat.muted);

  return (

    <TabSwipeNavigation activeTab="Chats" navigation={navigation}>
    <KeyboardAvoidingView
      style={styles.keyboardAvoiding}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <SafeAreaView edges={['top']} style={styles.container}>

      {/* Header */}

      <View style={styles.header}>

        {selectedRoomIds.size > 0 && (
          <TouchableOpacity
            accessibilityLabel="Cancel chat selection"
            accessibilityRole="button"
            onPress={() => setSelectedRoomIds(new Set())}
            style={styles.cancelSelection}>
            <Text style={styles.cancelSelectionText}>Cancel</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.headerTitle}>
          {selectedRoomIds.size ? `${selectedRoomIds.size} selected` : 'Messages'}
        </Text>

      </View>

      {selectedRoomIds.size > 0 && (
        <View style={styles.selectionBar}>
          <TouchableOpacity activeOpacity={1}
            accessibilityLabel={selectedAllMuted ? 'Unmute selected chats' : 'Mute selected chats'}
            accessibilityRole="button"
            disabled={updatingChats}
            onPress={() => { applyOperation(selectedChats, selectedAllMuted ? 'unmute' : 'mute').catch(() => undefined); }}
            style={styles.selectionAction}>
            <View style={styles.selectionActionContent}>
              {selectedAllMuted ? <Bell size={17} color={palette.onSurface} /> : <BellOff size={17} color={palette.onSurface} />}
              <Text style={styles.selectionActionText}>{selectedAllMuted ? 'Unmute' : 'Mute'}</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={1}
            accessibilityLabel={activeFolder === 'archived' ? 'Restore selected chats' : 'Archive selected chats'}
            accessibilityRole="button"
            disabled={updatingChats}
            onPress={() => { applyOperation(selectedChats, activeFolder === 'archived' ? 'restore' : 'archive').catch(() => undefined); }}
            style={styles.selectionAction}>
            <View style={styles.selectionActionContent}>
              <Archive size={17} color={palette.onSurface} />
              <Text style={styles.selectionActionText}>{activeFolder === 'archived' ? 'Restore' : 'Archive'}</Text>
            </View>
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={1}
            accessibilityLabel="Delete selected chats for me"
            accessibilityRole="button"
            disabled={updatingChats}
            onPress={() => confirmDelete(selectedChats)}
            style={styles.selectionAction}>
            <View style={styles.selectionActionContent}>
              <Trash2 size={17} color={palette.error} />
              <Text style={[styles.selectionActionText, styles.selectionDeleteText]}>Delete</Text>
            </View>
          </TouchableOpacity>
        </View>
      )}

      <FlatList
        onScroll={navigationScroll.onScroll}
        scrollEventThrottle={32}
        ref={chatsListRef}
        data={chats}
        keyExtractor={(item) => item.id}
        initialNumToRender={12}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={32}
        windowSize={7}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="always"
        onEndReached={() => loadMoreChats().catch(() => undefined)}
        onEndReachedThreshold={0.35}
        refreshControl={<MaterialRefreshControl refreshing={refreshing} onRefresh={() => {
          setRefreshing(true);
          clearAppwriteReadCache();
          loadChats().catch(() => setChatLoadFailed(true)).finally(() => setRefreshing(false));
        }} />}
        contentContainerStyle={styles.scrollContent}
        ListHeaderComponent={(
          <>
            <Pressable accessible={false} style={styles.searchBox} onPress={() => searchInputRef.current?.focus()}>
              <Search size={18} color={palette.onSurfaceVariant} />
              <TextInput
                ref={searchInputRef}
                accessibilityLabel="Search chats and people"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                value={search}
                onChangeText={setSearch}
                onPressIn={() => searchInputRef.current?.focus()}
                placeholder="Search chats and people"
                placeholderTextColor={palette.onSurfaceVariant}
                style={styles.searchInput}
              />
              {search.length ? (
                <TouchableOpacity activeOpacity={1}
                  accessibilityLabel="Clear chat search"
                  accessibilityRole="button"
                  hitSlop={5}
                  onPress={() => setSearch('')}
                  style={styles.clearSearchButton}>
                  <X color={palette.onSurfaceVariant} size={17} />
                </TouchableOpacity>
              ) : null}
            </Pressable>
            <View accessibilityRole="tablist" style={styles.folderTabs}>
              {([
                ['chats', 'Chats'],
                ['requests', 'Requests'],
                ['archived', 'Archived'],
              ] as const).map(([folder, label]) => {
                const count = folder === 'chats' ? chatBadges.chats : folder === 'requests' ? chatBadges.requests : 0;
                return (
                  <TouchableOpacity activeOpacity={1}
                    key={folder}
                    accessibilityLabel={count > 0 ? `${label}, ${count} unread messages` : label}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeFolder === folder }}
                    onPress={() => {
                      setSelectedRoomIds(new Set());
                      setChatMenu(null);
                      setActiveFolder(folder);
                    }}
                    style={[styles.folderTab, activeFolder === folder && styles.folderTabActive]}>
                    <Text style={[styles.folderTabText, activeFolder === folder && styles.folderTabTextActive]}>{label}</Text>
                    {count > 0 ? <View style={styles.folderBadge}><Text style={styles.folderBadgeText}>{count > 99 ? '99+' : count}</Text></View> : null}
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}
        renderItem={({ item, index }) => (

          <View style={[
            styles.chatRow,
            styles.chatGroupRow,
            index === 0 && styles.chatGroupFirst,
            index === chats.length - 1 && styles.chatGroupLast,
          ]}>

            {selectedRoomIds.size > 0 && (
              <View style={[styles.selectionCircle, selectedRoomIds.has(item.roomId) && styles.selectionCircleSelected]}>
                {selectedRoomIds.has(item.roomId) && <Check size={13} color={palette.onPrimary} />}
              </View>
            )}

            <TouchableOpacity
              accessibilityLabel={selectedRoomIds.size ? `Select chat with ${item.name}` : isDeletedAccountId(item.id) ? `Open chat with ${item.name}` : `Open ${item.name}'s profile`}
              accessibilityRole="button"
              activeOpacity={0.2}
              onPress={() => selectedRoomIds.size
                ? toggleSelection(item.roomId)
                : isDeletedAccountId(item.id) ? openConversation(item) : navigation.navigate('OtherUserProfile', { uid: item.id })}
              onLongPress={event => showChatMenu(item, event)}>

              <View>

                <ChatAvatar avatar={item.avatar} name={item.name} />

                {onlineChatUserIds.has(item.id) && (
                  <View pointerEvents="none" accessibilityLabel="Online" style={styles.onlineDot} />
                )}

              </View>

            </TouchableOpacity>

            <TouchableOpacity
              accessibilityLabel={`${item.name}. ${typingRoomIds.has(item.roomId) ? 'Typing' : chatInboxMessagePreview(item.lastMessage)}${item.unread ? `. ${item.unread} unread messages` : ''}`}
              accessibilityRole="button"
              activeOpacity={0.2}
              onPress={() => selectedRoomIds.size ? toggleSelection(item.roomId) : openConversation(item)}
              onLongPress={event => showChatMenu(item, event)}
              style={styles.chatTapArea}>

            <View style={styles.chatInfo}>

              <View style={styles.chatNameRow}>
                <Text numberOfLines={1} style={styles.chatName}>{item.name}</Text>
                {item.muted && <BellOff accessibilityLabel="Muted" size={14} color={palette.onSurfaceVariant} style={styles.mutedIcon} />}
              </View>

              <View style={styles.messageRow}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.lastMessage,
                    typingRoomIds.has(item.roomId) &&
                      styles.typing,
                  ]}>

                  {typingRoomIds.has(item.roomId) ? 'Typing...' : chatInboxMessagePreview(item.lastMessage)}

                </Text>

              </View>

            </View>

            <View style={styles.rightSide}>

              <Text style={styles.time}>
                {item.time}
              </Text>

              {item.unread > 0 && (

                <View style={styles.chatBadge}>

                  <Text style={styles.chatBadgeText}>
                    {item.unread > 99 ? '99+' : item.unread}
                  </Text>

                </View>

              )}

              {activeFolder === 'archived' && selectedRoomIds.size === 0 && (
                <TouchableOpacity
                  accessibilityLabel={`Restore chat with ${item.name}`}
                  accessibilityRole="button"
                  onPress={event => {
                    event.stopPropagation();
                    applyOperation([item], 'restore').catch(() => undefined);
                  }}
                  style={styles.folderAction}>
                  <Text style={styles.folderActionText}>Restore</Text>
                </TouchableOpacity>
              )}

            </View>

            </TouchableOpacity>

          </View>

        )}
        ListEmptyComponent={(activeFolder === 'chats' && people.length) ? null : (chatsInitialLoading && !search.trim()) ? (
          <View style={styles.emptyState}>
            <ContentSkeleton variant="inbox" count={5} />
          </View>
        ) : searchingPeople ? (
          <View style={styles.emptyState}>
            <RoundupLoader label="Searching people..." size="medium" />
          </View>
        ) : (
          <View style={styles.emptyState}>
            {!chatLoadFailed && <NearbyEmptyCat activity={activeFolder === 'archived' ? 'bookmark' : 'message'} />}
            <Text style={styles.emptyTitle}>{chatLoadFailed ? 'Could not load chats' : activeFolder === 'requests' ? 'No message requests' : activeFolder === 'archived' ? 'No archived chats' : 'No conversations found'}</Text>
            <Text style={styles.emptyText}>
              {chatLoadFailed ? 'Check your connection and try again.' : activeFolder === 'requests' ? 'New messages from people you do not follow appear here.' : activeFolder === 'archived' ? 'Chats you archive appear here.' : 'Try a different name or start a new chat.'}
            </Text>
            {chatLoadFailed && (
              <TouchableOpacity accessibilityLabel="Retry loading chats" accessibilityRole="button" style={styles.retryButton} onPress={() => {
                setChatsInitialLoading(true);
                loadChats().catch(() => setChatLoadFailed(true)).finally(() => setChatsInitialLoading(false));
              }}>
                <Text style={styles.retryText}>Try again</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        ListFooterComponent={((activeFolder === 'chats' && people.length > 0) || loadingMoreChats) ? (
          <>
            {activeFolder === 'chats' && people.length > 0 && (
              <>
                <Text style={styles.sectionTitle}>People</Text>
                {people.map(person => (
                  <TouchableOpacity
                    accessibilityLabel={`Start a conversation with ${person.name}`}
                    accessibilityRole="button"
                    key={`people-${person.id}`}
                    style={styles.chatRow}
                    activeOpacity={0.85}
                    onPress={() => openConversation({
                      ...person,
                      roomId: '',
                      folder: 'chats',
                      muted: false,
                      lastMessage: 'Start a conversation',
                      time: '',
                      unread: 0,
                      updatedAt: '',
                    })}>
                    <ChatAvatar avatar={person.avatar} name={person.name} />
                    <View style={styles.chatInfo}>
                      <Text style={styles.chatName}>{person.name}</Text>
                      <Text style={styles.lastMessage}>Start a conversation</Text>
                    </View>
                    <MessageCircle size={21} color={palette.primary} />
                  </TouchableOpacity>
                ))}
              </>
            )}
            {loadingMoreChats && (
              <RoundupLoader size="small" style={styles.loadingMore} />
            )}
          </>
        ) : null}
      />

      <Modal
        visible={Boolean(chatMenu)}
        transparent
        animationType={reduceMotion ? 'none' : 'fade'}
        statusBarTranslucent
        onRequestClose={() => setChatMenu(null)}>
        <View style={styles.chatMenuBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setChatMenu(null)} />
          {chatMenu && (
            <View style={[styles.chatMenu, { left: chatMenu.left, top: chatMenu.top }]}>
              <TouchableOpacity activeOpacity={1} accessibilityRole="button" accessibilityLabel="Select chat" style={styles.chatMenuItem} onPress={() => {
                setSelectedRoomIds(new Set([chatMenu.chat.roomId]));
                setChatMenu(null);
              }}>
                <View style={styles.chatMenuItemContent}><ListChecks size={18} color={palette.onSurface} /><Text style={styles.chatMenuText}>Select</Text></View>
              </TouchableOpacity>
              <TouchableOpacity activeOpacity={1} accessibilityRole="button" accessibilityLabel={chatMenu.chat.muted ? 'Unmute chat' : 'Mute chat'} style={styles.chatMenuItem} onPress={() => {
                applyOperation([chatMenu.chat], chatMenu.chat.muted ? 'unmute' : 'mute').catch(() => undefined);
              }}>
                <View style={styles.chatMenuItemContent}>{chatMenu.chat.muted ? <Bell size={18} color={palette.onSurface} /> : <BellOff size={18} color={palette.onSurface} />}<Text style={styles.chatMenuText}>{chatMenu.chat.muted ? 'Unmute' : 'Mute'}</Text></View>
              </TouchableOpacity>
              <TouchableOpacity activeOpacity={1} accessibilityRole="button" accessibilityLabel={chatMenu.chat.folder === 'archived' ? 'Restore chat' : 'Archive chat'} style={styles.chatMenuItem} onPress={() => {
                applyOperation([chatMenu.chat], chatMenu.chat.folder === 'archived' ? 'restore' : 'archive').catch(() => undefined);
              }}>
                <View style={styles.chatMenuItemContent}><Archive size={18} color={palette.onSurface} /><Text style={styles.chatMenuText}>{chatMenu.chat.folder === 'archived' ? 'Restore' : 'Archive'}</Text></View>
              </TouchableOpacity>
              <View style={styles.chatMenuDivider} />
              <TouchableOpacity activeOpacity={1} accessibilityRole="button" accessibilityLabel="Delete chat for me" style={styles.chatMenuItem} onPress={() => {
                const selected = chatMenu.chat;
                setChatMenu(null);
                confirmDelete([selected]);
              }}>
                <View style={styles.chatMenuItemContent}><Trash2 size={18} color={palette.error} /><Text style={[styles.chatMenuText, styles.selectionDeleteText]}>Delete</Text></View>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>

    </SafeAreaView>
    </KeyboardAvoidingView>
    </TabSwipeNavigation>

  );

}
const createStyles = (palette: AppearanceColors, isDefault = false) => {
  const menu = popupMenuStyles(palette);
  return StyleSheet.create({

  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  header: {
    height: 64,

    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',

    paddingHorizontal: Spacing.md,

    backgroundColor: palette.background,
  },

  headerTitle: {
    fontSize: roundupLightTheme.fonts.titleLarge.fontSize,
    fontWeight: '800',
    letterSpacing: roundupLightTheme.fonts.titleLarge.letterSpacing,
    lineHeight: roundupLightTheme.fonts.titleLarge.lineHeight,
    textAlign: 'center',
    color: palette.onSurface,
  },

  cancelSelection: { position: 'absolute', left: 16, zIndex: 1, paddingVertical: 8 },
  cancelSelectionText: { color: palette.onSurface, fontSize: 14, fontWeight: '700' },
  selectionBar: { flexDirection: 'row', justifyContent: 'space-evenly', paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.outlineVariant },
  selectionAction: { borderRadius: 14, minWidth: 74, overflow: 'hidden' },
  selectionActionContent: { alignItems: 'center', gap: 4, minHeight: 42, paddingHorizontal: 6, paddingVertical: 3 },
  selectionActionText: { color: palette.onSurface, fontSize: 11, fontWeight: '700' },
  selectionDeleteText: { color: palette.error },
  selectionCircle: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: palette.outline, marginRight: 10, alignItems: 'center', justifyContent: 'center' },
  selectionCircleSelected: { backgroundColor: palette.primary, borderColor: palette.primary },
  mutedIcon: { flexShrink: 0 },
  chatMenuBackdrop: { flex: 1 },
  chatMenu: menu.menu,
  chatMenuItem: { minHeight: 43 },
  chatMenuItemContent: menu.item,
  chatMenuText: menu.label,
  chatMenuDivider: menu.divider,

  clearSearchButton: { alignItems: 'center', borderRadius: 17, height: 34, justifyContent: 'center', overflow: 'hidden', width: 34 },

  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',

    height: 44,

    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 4,

    paddingHorizontal: 14,

    borderRadius: 12,
    backgroundColor: palette.elevation.level2,
    borderColor: palette.searchOutline,
    borderWidth: 1,
  },

  searchInput: {
    flex: 1,
    paddingVertical: 0,
    marginLeft: 8,
    fontSize: Fonts.body,
    color: palette.onSurface,
  },

  folderTabs: {
    flexDirection: 'row',
    gap: 3,
    marginHorizontal: 16,
    marginBottom: 8,
    padding: 2,
    borderRadius: 20,
    backgroundColor: palette.elevation.level2,
  },

  folderTab: {
    alignItems: 'center',
    borderRadius: 17,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    minHeight: 34,
    overflow: 'hidden',
    paddingHorizontal: 4,
  },

  folderTabActive: { backgroundColor: palette.primary },
  folderTabText: { color: palette.onSurfaceVariant, fontSize: 11.5, fontWeight: '700', textAlign: 'center' },
  folderTabTextActive: { color: palette.onPrimary },
  folderBadge: { alignItems: 'center', backgroundColor: palette.error, borderRadius: 9, justifyContent: 'center', minHeight: 17, minWidth: 17, paddingHorizontal: 3 },
  folderBadgeText: { color: palette.onError, fontSize: 10, fontWeight: '800' },
  folderAction: { marginTop: 5, paddingVertical: 3, paddingHorizontal: 5 },
  folderActionText: { color: palette.onSurface, fontSize: 12, fontWeight: '700' },

  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.1,

    color: palette.onSurface,

    marginHorizontal: 16,
    marginBottom: 8,
  },

  chatRow: {
    backgroundColor: isDefault ? '#F3F3F3' : palette.surface,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    marginHorizontal: 12,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chatGroupRow: {
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: 0,
    marginBottom: 0,
    overflow: 'hidden',
  },
  chatGroupFirst: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  chatGroupLast: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18, borderBottomWidth: 0, marginBottom: 4 },

  chatTapArea: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    minHeight: 50,
  },

  onlineDot: {
    position: 'absolute',

    left: 2,
    top: 2,

    width: 13,
    height: 13,

    borderRadius: 7,

    backgroundColor: Colors.success,

    borderWidth: 2,
    borderColor: palette.surface,
  },

  chatInfo: {
    flex: 1,
    marginLeft: 12,
  },

  chatName: {
    fontSize: 16,
    fontWeight: '700',
    color: palette.onSurface,
    flexShrink: 1,
  },
  chatNameRow: { alignItems: 'center', flexDirection: 'row', gap: 6 },

  messageRow: {
    flexDirection: 'row',
    alignItems: 'center',

    marginTop: 2,
  },

  lastMessage: {
    flexShrink: 1,

    color: palette.onSurfaceVariant,

    fontSize: 13,
  },

  typing: {
    color: palette.onSurface,
    fontWeight: '600',
  },

  rightSide: {
    alignItems: 'flex-end',
  },

  time: {
    fontSize: 12,
    color: palette.onSurfaceVariant,
  },

  chatBadge: {
    marginTop: 8,

    minWidth: 22,
    height: 22,

    borderRadius: 11,

    backgroundColor: palette.primary,

    justifyContent: 'center',
    alignItems: 'center',
  },

  chatBadgeText: {
    color: palette.onPrimary,
    fontWeight: '700',
    fontSize: 11,
  },

  keyboardAvoiding: { flex: 1 },

  scrollContent: { flexGrow: 1, paddingBottom: 132 },

  loadingMore: {
    marginVertical: 18,
  },

  emptyState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingVertical: 36,
  },

  emptyTitle: {
    color: palette.onSurface,
    fontSize: 16,
    fontWeight: '800',
    marginTop: 12,
  },

  emptyText: {
    color: palette.onSurfaceVariant,
    marginTop: 4,
    textAlign: 'center',
  },

  retryButton: {
    marginTop: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },

  retryText: {
    color: palette.primary,
    fontSize: 14,
    fontWeight: '800',
  },

});
};
