import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, FlatList, TouchableOpacity, Pressable, Image, KeyboardAvoidingView, Platform, StyleSheet, Alert, AppState, DeviceEventEmitter, Keyboard, PermissionsAndroid, Modal, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { Text, TextInput } from '../components/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { launchImageLibrary } from 'react-native-image-picker';
import { Video as VideoCompressor } from 'react-native-compressor';
import { resolveLocalVideoUri } from '../services/localVideoSource';
import { localFilePath } from '../utils/mediaFileUri';
import Video from 'react-native-video';
import { createSound } from 'react-native-nitro-sound';
import ReactNativeBlobUtil from 'react-native-blob-util';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Clipboard from '@react-native-clipboard/clipboard';

import {
  Paperclip,
  Send,
  FileText,
  Play,
  Trash2,
  X,
  Mic,
  Smile,
  Pause,
} from 'lucide-react-native';
import { getAuthGeneration, getCurrentAppwriteUser } from '../services/appwriteAuth';
import { getMessageById, getPostById, getPostMediaThumbnailUrls, getPostMediaUrls, isStandaloneVideoPost, listMessageReactions, listMessageReads, listMessagesBeforeCursor, listMessagesPage, resolveConversationForPair, sendDirectMessage, setTypingStatus, toggleMessageReaction, unsendDirectMessage, type MessageReactionRow, type MessageReadRow, type PostRow, type MessageRow } from '../services/appwriteContent';
import { appwriteRequest, APPWRITE_MEDIA_BUCKET_ID, clearAppwriteReadCache, deleteAppwriteFile, getAppwriteFileIdFromViewUrl, getAppwriteFileViewUrl, getAppwriteRealtimeJwt, uploadAppwriteFile } from '../services/appwrite';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import MaterialWaveProgress from '../components/MaterialWaveProgress';
import SwipeReplyBubble from '../components/SwipeReplyBubble';
import EmojiPickerPanel from '../components/EmojiPickerPanel';
import CatAvatar from '../components/CatAvatar';
import SunAvatarPhoto from '../components/SunAvatarPhoto';
import { optimizeImageForUpload, releaseOptimizedImage } from '../services/mediaOptimization';
import ReportBottomSheet from '../components/ReportBottomSheet';
import ShareBottomSheet from '../components/ShareBottomSheet';
import { submitReport } from '../services/appwriteModeration';
import { forgetPendingStorageUpload, rememberPendingStorageUpload } from '../services/postUploadQueue';
import { getCachedProfile, loadProfileIdentitiesForUsers } from '../services/appwriteSocial';
import { deletedAccountName, isDeletedAccountId } from '../utils/deletedAccount';
import { realtimeEqual, subscribeToAppwriteChannels, subscribeToProfileRows, subscribeToTableRows, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { isSentMessageSeen } from '../utils/messageReadStatus';
import { acknowledgeMessageDelivery } from '../services/messageDelivery';
import useVisibleMessageReads from '../hooks/useVisibleMessageReads';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';
import useConversationTyping from '../hooks/useConversationTyping';
import TypingBubble from '../components/TypingBubble';
import ChatRequestControls, { ChatRequestWarning } from '../components/ChatRequestControls';
import SharedProfileMessageCard from '../components/SharedProfileMessageCard';
import { getSharedProfileId, sharedProfileDeepLink } from '../utils/profileSharing';
import { updateConversationState, type ConversationFolder } from '../services/appwriteContent';
import { blockUser } from '../services/appwriteSafety';
import { formatLastActive, getUserPresence, isOnlinePresence, presenceLastActiveAt, type AppPresence } from '../services/appwritePresence';
import { getUserSettings } from '../services/appwriteUserSettings';
import { getChatToneUri, type ChatTone } from '../services/chatTones';
import { setForegroundConversation } from '../services/pushNotifications';
import { showActionFeedback } from '../utils/actionFeedback';
import { appConfig } from '../config/environment';
import PostOptionsPopover, { createPostOptionsAnchor, type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import { POPUP_MENU_WIDTH, popupMenuHeight } from '../theme/popupMenu';
import { getSharedPostId, sharedPostDeepLink, stripSharedPostMarker } from '../utils/postSharing';
import { splitPostCaption } from '../utils/postText';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import Colors from '../theme/colors';
import MediaPickerSheet from '../components/MediaPickerSheet';
import type { Asset } from 'react-native-image-picker';
import { parseChatMediaGroup, stripChatMediaGroup, type ChatMediaItem } from '../utils/chatMediaGroup';
import { describeChatMedia } from '../utils/chatInboxMessagePreview';
import { forgetWarmConversation, readWarmConversation, rememberWarmConversation } from '../services/conversationWarmCache';


type PendingMedia = {
  duration?: number;
  fileName?: string;
  fileSize?: number;
  originalPath?: string;
  type?: string;
  uploadedFileId?: string;
  uploadedMediaUrl?: string;
  uri: string;
};

type MessageItem = {
  id: string;
  type: 'date' | 'message';
  text: string;
  createdAt?: string;
  sender?: 'me' | 'other';
  time?: string;
  status?: 'read' | 'delivered' | 'sent' | 'sending' | 'failed';
  image?: string;
  deviceVideoUrl?: string;
  audioUrl?: string;
  audioDuration?: number;
  replyToId?: string;
  pendingMedia?: PendingMedia;
  pendingMediaGroup?: PendingMedia[];
  mediaGroup?: ChatMediaItem[];
  sharedPostId?: string;
  sharedProfileId?: string;
  sharedVideoUrl?: string;
};

const getMessageDayKey = (date: Date) =>
  `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;

function getMessageDateLabel(date: Date) {
  const today = new Date();
  if (getMessageDayKey(date) === getMessageDayKey(today)) return 'Today';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (getMessageDayKey(date) === getMessageDayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}

const getSharedVideoUrl = (text: string) =>
  text.match(/https:\/\/stream\.mux\.com\/[^\s]+\.m3u8(?:\?[^\s]*)?/i)?.[0];

const voiceMessagePattern = /^Voice message · (\d+)s$/;
const replyMarkerPattern = /^\[roundup-reply:([A-Za-z0-9_.-]{1,64})\]\s*/;
const withReplyMarker = (text: string, replyToId?: string) => replyToId ? `[roundup-reply:${replyToId}] ${text}` : text;
const messageReactionChoices = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
const messageSummary = (item?: MessageItem) => !item ? 'Original message' : item.audioUrl ? 'Voice message'
  : item.mediaGroup?.length ? describeChatMedia(item.mediaGroup.length, item.mediaGroup.filter(media => media.isVideo).length)
  : item.sharedProfileId ? 'Shared a profile' : item.sharedPostId ? 'Shared a post' : item.deviceVideoUrl || item.sharedVideoUrl ? 'Video'
    : item.image ? 'Photo' : item.text || 'Message';
const formatVoiceDuration = (seconds: number) => {
  const wholeSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
};
const getMuxThumbnailUrl = (videoUrl: string) => {
  const playbackId = videoUrl.match(/https:\/\/stream\.mux\.com\/([^/?]+)\.m3u8/i)?.[1];
  return playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg?time=1` : '';
};

function SharedPostMessageCard({
  appwriteMediaHeaders,
  mine,
  onLongPress,
  onOpenPost,
  onSelect,
  postId,
}: {
  appwriteMediaHeaders?: Record<string, string>;
  mine: boolean;
  onLongPress?: (event: GestureResponderEvent) => void;
  onOpenPost: (post: PostRow) => void;
  onSelect?: () => void;
  postId: string;
}) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);
  const [post, setPost] = useState<PostRow | null | undefined>();
  const [authorLabel, setAuthorLabel] = useState('Roundup member');
  const [mediaLayout, setMediaLayout] = useState<{ uri: string; height: number; width: number; portrait: boolean } | null>(null);

  useEffect(() => {
    let active = true;
    setPost(undefined);
    getPostById(postId)
      .then(row => { if (active) setPost(row || null); })
      .catch(() => { if (active) setPost(null); });
    const unsubscribe = subscribeToTableRowsMatching<PostRow>(
      'posts',
      [realtimeEqual('$id', [postId])],
      (row, events) => {
        if (!active) return;
        if (events?.some(event => event.endsWith('.delete'))) setPost(null);
        else setPost(current => current ? { ...current, ...row } : row);
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [postId]);

  useEffect(() => {
    const authorId = post?.authorId;
    if (!authorId) {
      setAuthorLabel('Roundup member');
      return;
    }
    let active = true;
    const applyProfile = (profile?: { name?: string; username?: string }) => {
      if (!active || !profile) return;
      setAuthorLabel(profile.username ? `@${profile.username.replace(/^@/, '')}` : profile.name || 'Roundup member');
    };
    loadProfileIdentitiesForUsers([authorId])
      .then(result => applyProfile(result.profiles.find(profile => profile.$id === authorId)))
      .catch(() => undefined);
    const unsubscribe = subscribeToProfileRows([authorId], applyProfile);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [post?.authorId]);

  if (post === undefined) {
    return <View style={[styles.sharedPostCard, mine ? styles.sharedPostCardMine : styles.sharedPostCardOther]}><RoundupLoader size="small" /></View>;
  }
  if (!post) {
    return (
      <View style={[styles.sharedPostCard, mine ? styles.sharedPostCardMine : styles.sharedPostCardOther]}>
        <FileText size={18} color={palette.onSurfaceVariant} />
        <Text style={[styles.sharedPostLabel, mine ? styles.sharedPostLabelMine : styles.sharedPostLabelOther]}>Post unavailable</Text>
      </View>
    );
  }

  const opensInVids = isStandaloneVideoPost(post);
  const thumbnail = getPostMediaThumbnailUrls(post)[0] || '';
  const isPortraitVid = opensInVids && (mediaLayout?.uri === thumbnail
    ? mediaLayout.portrait
    : post.mediaType !== 'video_landscape');
  const previewWidth = mediaLayout?.uri === thumbnail ? mediaLayout.width : isPortraitVid ? 203 : 230;
  const previewHeight = mediaLayout?.uri === thumbnail ? mediaLayout.height : isPortraitVid ? 360 : 230;
  const postText = splitPostCaption(post.caption || '');
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={opensInVids ? 'Open shared Roundup vid' : 'Open shared Roundup post'}
      activeOpacity={0.86}
      onLongPress={onLongPress}
      delayLongPress={350}
      onPress={() => onSelect ? onSelect() : onOpenPost(post)}
      style={[styles.sharedPostPreview, mine ? styles.sharedPostCardMine : styles.sharedPostCardOther, { width: previewWidth }]}>
      {thumbnail ? (
        <View style={[styles.sharedPostMediaWrap, { height: previewHeight }]}>
          <Image
            source={{
              uri: thumbnail,
              headers: getAppwriteFileIdFromViewUrl(thumbnail) ? appwriteMediaHeaders : undefined,
            }}
            onLoad={event => {
              const { width, height } = event.nativeEvent.source;
              if (width > 0 && height > 0) {
                const nextWidth = Math.min(230, Math.round(360 * width / height));
                const nextHeight = Math.min(360, Math.round(nextWidth * height / width));
                const portrait = height > width;
                setMediaLayout(current => current?.uri === thumbnail && current.height === nextHeight && current.width === nextWidth
                  ? current : { uri: thumbnail, height: nextHeight, width: nextWidth, portrait });
              }
            }}
            resizeMode="contain"
            style={styles.sharedPostThumbnail}
          />
          {opensInVids ? (
            <View style={styles.sharedPostPlayOverlay}>
              <View style={styles.sharedVideoPlay}><Play size={16} color="#FFFFFF" fill="#FFFFFF" /></View>
            </View>
          ) : null}
        </View>
      ) : null}
      <View pointerEvents="none" style={[styles.sharedPostPreviewHeader, thumbnail && styles.sharedPostPreviewHeaderOverlay]}>
        <Text numberOfLines={1} style={[styles.sharedPostPreviewUsername, thumbnail && styles.sharedPostPreviewUsernameOverlay]}>
          {authorLabel}
        </Text>
      </View>
      {!thumbnail && (
        <View style={styles.sharedBriefPreview}>
          {postText.title ? <Text numberOfLines={2} style={styles.sharedBriefTitle}>{postText.title}</Text> : null}
          <Text numberOfLines={4} style={styles.sharedBriefBody}>{postText.body || 'View post'}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

function toMessageItems(
  rows: MessageRow[],
  reads: MessageReadRow[],
  currentUserId: string,
  recipientId: string,
  recipientReadAt?: string,
): MessageItem[] {
  const readMessageIds = new Set(reads
    .filter(read => read.userId === recipientId)
    .map(read => read.messageId));
  return rows.map(row => {
    const rawText = row.text || '';
    const replyToId = rawText.match(replyMarkerPattern)?.[1];
    const displayText = rawText.replace(replyMarkerPattern, '');
    const mediaGroup = parseChatMediaGroup(displayText);
    const sharedVideoUrl = getSharedVideoUrl(displayText);
    const sharedPostId = getSharedPostId(displayText);
    const sharedProfileId = !sharedPostId ? getSharedProfileId(displayText) : undefined;
    const deviceVideoUrl = displayText.startsWith('[video]') ? row.mediaUrl || undefined : undefined;
    const audioDuration = row.mediaUrl ? Number(displayText.match(voiceMessagePattern)?.[1]) : NaN;
    const audioUrl = Number.isFinite(audioDuration) ? row.mediaUrl || undefined : undefined;
    const withoutPostMarker = stripSharedPostMarker(displayText);
    return {
      id: row.$id,
      type: 'message',
      createdAt: row.$createdAt,
      sender: row.senderId === currentUserId ? 'me' : 'other',
      text: mediaGroup.length ? '' : audioUrl ? '' : sharedProfileId ? 'Shared a profile' : sharedPostId ? 'Shared a post' : sharedVideoUrl
        ? withoutPostMarker.replace(sharedVideoUrl, '').trim()
        : stripChatMediaGroup(withoutPostMarker.replace(/^\[video\]\s*/, '')).trim(),
      image: mediaGroup.length || deviceVideoUrl || audioUrl ? undefined : row.mediaUrl || undefined,
      deviceVideoUrl: mediaGroup.length ? undefined : deviceVideoUrl,
      mediaGroup: mediaGroup.length ? mediaGroup : undefined,
      audioUrl,
      audioDuration: audioUrl ? audioDuration : undefined,
      replyToId,
      sharedPostId,
      sharedProfileId,
      sharedVideoUrl,
      time: row.$createdAt
        ? new Date(row.$createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Now',
      status: isSentMessageSeen(row.senderId, currentUserId, row.$id, row.$createdAt, recipientReadAt, readMessageIds)
        ? 'read'
        : row.deliveredAt ? 'delivered' : 'sent',
    };
  });
}

const isVideoAttachment = (media: PendingMedia) =>
  Boolean(
    !media.type?.startsWith('audio/') && (
    media.type?.startsWith('video/') ||
    /\.(mp4|mov|m4v|webm|3gp|avi|mkv|mpeg|mpg|ts)(?:[?#]|$)/i.test(`${media.fileName || ''} ${media.uri}`) ||
    (typeof media.duration === 'number' && media.duration > 0)),
  );

async function prepareChatVideo(media: PendingMedia) {
  const cleanupPaths: string[] = [];
  let sourceUri = await resolveLocalVideoUri(media.originalPath || media.uri);
  if (sourceUri.startsWith('content://')) {
    const copiedPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-chat-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`;
    await ReactNativeBlobUtil.MediaCollection.copyToInternal(sourceUri, copiedPath);
    cleanupPaths.push(copiedPath);
    sourceUri = `file://${(await ReactNativeBlobUtil.fs.stat(copiedPath)).path}`;
  } else if (!sourceUri.startsWith('file://')) {
    sourceUri = `file://${sourceUri}`;
  }
  const durationSeconds = typeof media.duration === 'number' && media.duration > 0
    ? media.duration
    : 30;
  // The Appwrite chat bucket intentionally stays capped at 10 MB to protect
  // bandwidth. Target about 8.5 MB so multipart/container overhead does not
  // make an otherwise valid compressed clip fail at the bucket boundary.
  const targetBitrate = Math.min(
    2_000_000,
    Math.max(350_000, Math.floor((8.5 * 1024 * 1024 * 8) / Math.max(1, durationSeconds))),
  );
  const uri = await VideoCompressor.compress(sourceUri, {
    bitrate: targetBitrate,
    compressionMethod: 'manual',
    maxSize: 720,
  });
  const path = localFilePath(uri);
  const sourcePath = localFilePath(sourceUri);
  if (path !== sourcePath && !cleanupPaths.includes(path)) cleanupPaths.push(path);
  const stat = await ReactNativeBlobUtil.fs.stat(path);
  const fileSize = Number(stat.size || 0);
  if (fileSize > 9.5 * 1024 * 1024) {
    await Promise.all(cleanupPaths.map(item => ReactNativeBlobUtil.fs.unlink(item).catch(() => undefined)));
    throw new Error('This video is too long to send in chat after compression. Choose a shorter video.');
  }
  return {
    cleanupPaths,
    media: {
      ...media,
      fileName: media.fileName?.replace(/\.[^.]+$/, '.mp4') || `roundup-chat-${Date.now()}.mp4`,
      fileSize,
      originalPath: path,
      type: 'video/mp4',
      uri,
    },
  };
}

export default function ConversationScreen({ navigation, route }: any) {
  const { paletteId, theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [message, setMessage] = useState('');
  const recipientId = route?.params?.uid ?? '';
  const [conversationFolder, setConversationFolder] = useState<ConversationFolder | 'checking'>(route?.params?.folder === 'requests' ? 'requests' : 'checking');
  const isMessageRequest = conversationFolder === 'requests';
  const canCompose = conversationFolder !== 'checking' && !isMessageRequest;
  const [requestActionBusy, setRequestActionBusy] = useState(false);
  const requestActionToken = useRef<symbol | null>(null);
  const isDeletedRecipient = isDeletedAccountId(recipientId);
  const [recipientProfile, setRecipientProfile] = useState(() => {
    const cached = getCachedProfile(recipientId);
    return {
      avatar: cached?.avatarUrl || route?.params?.avatar || '',
      name: cached?.name || cached?.username || route?.params?.name || '',
      username: cached?.username || '',
    };
  });
  const recipient = {
    id: recipientId,
    name: deletedAccountName(recipientId, recipientProfile.name),
    avatar: recipientProfile.avatar,
    username: recipientProfile.username,
  };

  const flatListRef = useRef<FlatList>(null);
  const jumpRetryRef = useRef(0);
  const bubbleRefs = useRef<Record<string, { measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => void } | null>>({});
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentAt = useRef(0);
  const orphanedUploadIds = useRef(new Set<string>());
  const screenMountedRef = useRef(true);
  const conversationRequestGeneration = useRef(0);
  const recipientReadAtRef = useRef<string | undefined>(undefined);
  const olderMessagesRequest = useRef(false);
  const deletedAtRef = useRef<string | undefined>(undefined);
  const hiddenMessageIdsRef = useRef(new Set<string>());
  const hiddenMessageKeyRef = useRef('');
  const knownMessageIdsRef = useRef(new Set<string>());
  const conversationLoadedRef = useRef(false);
  const searchContextRef = useRef(false);
  const isFocusedRef = useRef(false);
  const isAppActiveRef = useRef(AppState.currentState === 'active');
  const isFocused = useIsFocused();
  const soundEnabledRef = useRef(true);
  const toneSequenceRef = useRef(0);
  const voicePlaybackRequestRef = useRef(0);
  const recipientIdRef = useRef(recipientId);
  const sendTapLockRef = useRef(false);
  const mediaSendInFlightRef = useRef(false);
  const recorderRef = useRef<ReturnType<typeof createSound> | null>(null);
  const recordingPathRef = useRef('');
  const recordingStartedAtRef = useRef(0);
  const recordingLockRef = useRef(false);
  const voicePressActiveRef = useRef(false);
  const voiceReleasedBeforeStartRef = useRef(false);
  const voicePressStartXRef = useRef(0);
  const voiceSlideCancelledRef = useRef(false);
  const voicePathsRef = useRef(new Set<string>());
  const activeVoiceUploadsRef = useRef(new Set<string>());
  const inputRef = useRef<TextInput>(null);
  useInputFocusRecovery([inputRef], undefined, navigation);
  const emojiSearchFocusedRef = useRef(false);
  recipientIdRef.current = recipientId;

  const [messages, setMessages] = useState<MessageItem[]>(() =>
    readWarmConversation<MessageItem>(route?.params?.ownerId || '', recipientId)?.messages || []);
  const [conversationInitialLoading, setConversationInitialLoading] = useState(() =>
    !readWarmConversation<MessageItem>(route?.params?.ownerId || '', recipientId)?.messages.length);
  const [viewingSearchResult, setViewingSearchResult] = useState(false);
  const [emojiTrayOpen, setEmojiTrayOpen] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [messageSelection, setMessageSelection] = useState({ start: 0, end: 0 });
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceSlideCancelled, setVoiceSlideCancelled] = useState(false);
  const [playingVoice, setPlayingVoice] = useState<{ id: string; uri: string; sourceUri: string; localPath?: string } | null>(null);
  const [voicePosition, setVoicePosition] = useState(0);
  const [voiceDurationSeconds, setVoiceDurationSeconds] = useState(0);
  useEffect(() => {
    setVoicePosition(0);
    setVoiceDurationSeconds(0);
    return () => {
      if (playingVoice?.localPath) {
        ReactNativeBlobUtil.fs.unlink(playingVoice.localPath).catch(() => undefined);
      }
    };
  }, [playingVoice?.id, playingVoice?.localPath]);
  const insertEmoji = (emoji: string) => {
    const start = Math.min(messageSelection.start, message.length);
    const end = Math.min(messageSelection.end, message.length);
    const next = `${message.slice(0, start)}${emoji}${message.slice(end)}`;
    setMessage(next);
    const cursor = start + emoji.length;
    setMessageSelection({ start: cursor, end: cursor });
  };
  const playVoiceMessage = async (item: MessageItem) => {
    if (!item.audioUrl) return;
    const request = ++voicePlaybackRequestRef.current;
    if (playingVoice?.id === item.id) {
      setPlayingVoice(null);
      return;
    }
    try {
      const fileId = getAppwriteFileIdFromViewUrl(item.audioUrl);
      let localPath: string | undefined;
      if (fileId) {
        const jwt = await getAppwriteRealtimeJwt();
        localPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-play-voice-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`;
        // Native downloaders and video players may attach a stale WebView
        // cookie, causing Appwrite to reject the request as dual-auth. Fetch
        // without cookies using the current user's short-lived JWT, then play
        // the private recording from app-local cache.
        const response = await fetch(item.audioUrl, {
          credentials: 'omit',
          headers: {
            'X-Appwrite-Project': appConfig.appwriteProjectId,
            'X-Appwrite-JWT': jwt,
          },
        });
        if (!response.ok) {
          const body = await response.json().catch(() => undefined);
          throw new Error(`Audio download failed (${response.status}): ${body?.message || 'Unknown response'}`);
        }
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read voice message.'));
          reader.readAsDataURL(blob);
        });
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        await ReactNativeBlobUtil.fs.writeFile(localPath, base64, 'base64');
      }
      if (request !== voicePlaybackRequestRef.current || !screenMountedRef.current) {
        if (localPath) await ReactNativeBlobUtil.fs.unlink(localPath).catch(() => undefined);
        return;
      }
      setPlayingVoice({ id: item.id, uri: localPath ? `file://${localPath}` : item.audioUrl, sourceUri: item.audioUrl, localPath });
    } catch (error) {
      if (__DEV__) console.warn('[Voice playback] Download failed:', error instanceof Error ? error.message : 'unknown error');
      Alert.alert('Could not play voice message', 'This recording could not be loaded. Please try again.');
    }
  };
  const handleVoicePlaybackError = async (uri: string) => {
    setPlayingVoice(null);
    const fileId = getAppwriteFileIdFromViewUrl(uri);
    if (fileId) {
      try {
        await appwriteRequest(`/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files/${encodeURIComponent(fileId)}`);
        if (__DEV__) console.warn('[Voice playback] File metadata readable, audio stream rejected.');
      } catch (error) {
        if (__DEV__) console.warn('[Voice playback] File metadata rejected:', error instanceof Error ? error.message : 'unknown error');
      }
    }
    Alert.alert('Could not play voice message', 'This recording could not be loaded. Please try again.');
  };
  const [playingTone, setPlayingTone] = useState<{ id: number; uri: string } | null>(null);
  const playChatTone = useCallback(async (kind: ChatTone) => {
    if (!isFocusedRef.current || !isAppActiveRef.current || !soundEnabledRef.current) return;
    try {
      const uri = await getChatToneUri(kind);
      if (screenMountedRef.current && isFocusedRef.current && isAppActiveRef.current && soundEnabledRef.current) {
        setPlayingTone({ id: ++toneSequenceRef.current, uri });
      }
    } catch {
      // Message delivery must never depend on optional audio playback.
    }
  }, []);

  useEffect(() => {
    if (!playingTone) return;
    const timeout = setTimeout(() => {
      setPlayingTone(current => current?.id === playingTone.id ? null : current);
    }, 10_000);
    return () => clearTimeout(timeout);
  }, [playingTone]);
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
      if (!emojiSearchFocusedRef.current) setEmojiTrayOpen(false);
      // The inverted list's offset 0 is the newest message. Keep it visible
      // after Android finishes resizing the window above the keyboard.
      if (inputRef.current?.isFocused()) {
        requestAnimationFrame(() => flatListRef.current?.scrollToOffset({ offset: 0, animated: false }));
      }
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardVisible(false);
    });
    return () => {
      subscription.remove();
      hideSubscription.remove();
    };
  }, []);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
  const [messageReactions, setMessageReactions] = useState<Record<string, MessageReactionRow[]>>({});
  const [replyingTo, setReplyingTo] = useState<MessageItem | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState('');
  const [jumpTargetId, setJumpTargetId] = useState('');
  const selectedMessages = useMemo(
    () => messages.filter(item => selectedMessageIds.has(item.id)),
    [messages, selectedMessageIds],
  );
  const canUnsendSelected = selectedMessages.length > 0
    && selectedMessages.every(item => item.sender === 'me' && !item.id.startsWith('local-'));
  const datedMessages = useMemo(() => {
    const items: MessageItem[] = [];
    let previousDay = '';
    for (const item of messages) {
      const date = item.createdAt ? new Date(item.createdAt) : null;
      if (date && !Number.isNaN(date.getTime())) {
        const day = getMessageDayKey(date);
        if (day !== previousDay) {
          items.push({ id: `date-${day}`, type: 'date', text: getMessageDateLabel(date) });
          previousDay = day;
        }
      }
      items.push(item);
    }
    return items;
  }, [messages]);
  // Inverted FlatList renders index 0 at the bottom, so the latest message is
  // visible on the first frame without a post-render scroll or animation.
  const newestFirstMessages = useMemo(() => [...datedMessages].reverse(), [datedMessages]);
  const lastOutgoingMessageId = useMemo(() => newestFirstMessages.find(item => item.type === 'message' && item.sender === 'me')?.id, [newestFirstMessages]);
  const latestIncomingAt = useMemo(() => newestFirstMessages.find(item => item.type === 'message' && item.sender !== 'me')?.createdAt, [newestFirstMessages]);
  const messageById = useMemo(() => new Map(messages.map(item => [item.id, item])), [messages]);

  useEffect(() => {
    if (!jumpTargetId) return;
    const index = newestFirstMessages.findIndex(item => item.id === jumpTargetId);
    if (index < 0) return;
    jumpRetryRef.current = 0;
    setHighlightedMessageId(jumpTargetId);
    requestAnimationFrame(() => flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.45 }));
    setJumpTargetId('');
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => setHighlightedMessageId(''), 1800);
  }, [newestFirstMessages, jumpTargetId]);

  const refreshMessageReactions = useCallback(async (ids: string[]) => {
    const messageIds = [...new Set(ids.filter(id => id && !id.startsWith('local-')))];
    if (!messageIds.length) return;
    try {
      const rows = await listMessageReactions(messageIds);
      setMessageReactions(current => {
        const next = { ...current };
        messageIds.forEach(id => { next[id] = []; });
        rows.forEach(row => { (next[row.messageId] ??= []).push(row); });
        return next;
      });
    } catch {
      // An older deployment can omit the optional reactions table.
    }
  }, []);

  useEffect(() => {
    screenMountedRef.current = true;
    const orphanedUploads = orphanedUploadIds.current;
    const voicePaths = voicePathsRef.current;
    const activeVoiceUploads = activeVoiceUploadsRef.current;
    return () => {
      screenMountedRef.current = false;
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      // Failed optimistic messages are intentionally local-only. If the user
      // leaves without retrying, remove their uploaded attachment instead of
      // leaking an unreachable Storage file.
      orphanedUploads.forEach(fileId => {
        deleteAppwriteFile(fileId).catch(() => undefined);
      });
      orphanedUploads.clear();
      if (recorderRef.current) {
        recorderRef.current.stopRecorder().catch(() => undefined);
        recorderRef.current.removeRecordBackListener();
        recorderRef.current = null;
      }
      voicePaths.forEach(path => {
        if (!activeVoiceUploads.has(path)) {
          ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
          voicePaths.delete(path);
        }
      });
      conversationRequestGeneration.current += 1;
    };
  }, []);

  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState('');
  const [nextMessageCursor, setNextMessageCursor] = useState<string>();
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [olderMessagesFailed, setOlderMessagesFailed] = useState(false);
  const [conversationLoadFailed, setConversationLoadFailed] = useState(false);
  const [recipientPresence, setRecipientPresence] = useState<'checking' | 'online' | 'offline' | 'unavailable'>('checking');
  const [recipientLastActiveAt, setRecipientLastActiveAt] = useState<number>();
  const [presenceClock, setPresenceClock] = useState(Date.now);
  const recipientIsOnline = recipientPresence === 'online' && recipientLastActiveAt !== undefined
    && presenceClock - recipientLastActiveAt < 55_000;
  const recipientStatusLabel = isDeletedRecipient ? 'Account deleted'
    : recipientIsOnline ? 'Online' : formatLastActive(recipientLastActiveAt, presenceClock);
  const [recipientAvatarFailed, setRecipientAvatarFailed] = useState(false);
  const conversationRecipientRef = useRef<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [mediaPickerVisible, setMediaPickerVisible] = useState(false);
  const [previewMedia, setPreviewMedia] = useState<PendingMedia[]>([]);
  const [previewMediaIndex, setPreviewMediaIndex] = useState(0);
  const activePreviewMedia = previewMedia[previewMediaIndex];
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [isAppActive, setIsAppActive] = useState(AppState.currentState === 'active');
  const receivePeerActivity = useCallback((timestamp: number) => {
    setRecipientLastActiveAt(current => Math.max(current || 0, timestamp));
    setPresenceClock(Date.now());
    if (Date.now() - timestamp < 8_000) setRecipientPresence('online');
  }, []);
  const recipientTyping = useConversationTyping(conversationId, recipientId, isFocused && isAppActive && !isDeletedRecipient, latestIncomingAt, receivePeerActivity);
  const messageVisibility = useVisibleMessageReads(conversationId, currentUserId, isFocused && isAppActive && canCompose);
  const [appwriteMediaHeaders, setAppwriteMediaHeaders] = useState<Record<string, string>>();
  const [messageToReport, setMessageToReport] = useState<MessageItem | null>(null);
  const [messageOptions, setMessageOptions] = useState<{ message: MessageItem; anchor: PostOptionsAnchor } | null>(null);
  const [messageToForward, setMessageToForward] = useState<MessageItem | null>(null);
  const chatImageUrls = useMemo(
    () => messages.flatMap(item => item.type === 'message'
      ? [...(item.image ? [item.image] : []), ...(item.mediaGroup || []).filter(media => !media.isVideo).map(media => media.uri)]
      : []),
    [messages],
  );

  useEffect(() => {
    if (!conversationLoadedRef.current || !conversationId || !currentUserId || !recipientId ||
      conversationRecipientRef.current !== recipientId || conversationIdRef.current !== conversationId ||
      searchContextRef.current) return;
    const confirmed = messages.filter(item => item.type === 'message' && !item.id.startsWith('local-')).slice(-40);
    if (!confirmed.length) {
      forgetWarmConversation(currentUserId, recipientId);
      return;
    }
    rememberWarmConversation(currentUserId, recipientId, {
      roomId: conversationId,
      messages: confirmed,
      nextCursor: nextMessageCursor,
    });
  }, [conversationId, currentUserId, messages, nextMessageCursor, recipientId]);

  useEffect(() => {
    if (!isAppActive) return;
    let cancelled = false;
    getAppwriteRealtimeJwt().then(jwt => {
      if (!cancelled) {
        setAppwriteMediaHeaders({
          'X-Appwrite-JWT': jwt,
          'X-Appwrite-Project': appConfig.appwriteProjectId,
        });
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [isAppActive]);

  useEffect(() => {
    if (!recipientId) return;
    let active = true;
    loadProfileIdentitiesForUsers([recipientId]).then(social => {
      if (!active) return;
      const profile = social.profiles.find(item => item.$id === recipientId);
      if (profile) {
        setRecipientProfile({
          avatar: profile.avatarUrl || '',
          name: profile.name || profile.username || '',
          username: profile.username || '',
        });
      }
    }).catch(() => undefined);
    const profileUnsubscribe = subscribeToProfileRows([recipientId], profile => {
      setRecipientProfile({
        avatar: profile.avatarUrl || '',
        name: profile.name || profile.username || '',
        username: profile.username || '',
      });
    });
    return () => {
      active = false;
      profileUnsubscribe();
    };
  }, [recipientId]);

  useEffect(() => {
    setRecipientAvatarFailed(false);
  }, [recipient.avatar]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      const active = state === 'active';
      isAppActiveRef.current = active;
      setIsAppActive(active);
      if (!active) setPlayingTone(null);
      if (!active && recordingPathRef.current) {
        const path = recordingPathRef.current;
        recorderRef.current?.removeRecordBackListener();
        recorderRef.current?.stopRecorder().finally(() => {
          ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
        }).catch(() => undefined);
        recorderRef.current = null;
        recordingPathRef.current = '';
        voicePathsRef.current.delete(path);
        setRecording(false);
      }
    });
    return () => subscription.remove();
  }, []);

  useFocusEffect(useCallback(() => {
    let active = true;
    isFocusedRef.current = true;
    getUserSettings().then(settings => {
      if (!active) return;
      soundEnabledRef.current = settings.soundVibration;
      if (settings.soundVibration) {
        Promise.all([getChatToneUri('send'), getChatToneUri('receive')]).catch(() => undefined);
      }
    }).catch(() => undefined);
    return () => {
      active = false;
      isFocusedRef.current = false;
      setPlayingTone(null);
      setPlayingVoice(null);
    };
  }, []));

  useEffect(() => {
    if (!isFocused || !isAppActive) return;
    setForegroundConversation(conversationId || '', recipientId);
    return () => setForegroundConversation('', '');
  }, [conversationId, recipientId, isFocused, isAppActive]);

  useFocusEffect(useCallback(() => () => {
    if (!recordingPathRef.current) return;
    const path = recordingPathRef.current;
    recordingPathRef.current = '';
    recorderRef.current?.removeRecordBackListener();
    recorderRef.current?.stopRecorder().finally(() => {
      ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
    }).catch(() => undefined);
    recorderRef.current = null;
    voicePathsRef.current.delete(path);
    setRecording(false);
  }, []));


  useEffect(() => {
    if (!recipientId || !isAppActive || !isFocused) return;
    let active = true;
    let realtimeVersion = 0;
    setRecipientPresence('checking');
    setRecipientLastActiveAt(undefined);
    const receivePresence = (presence?: AppPresence, deleted = false) => {
      if (!active) return;
      setPresenceClock(Date.now());
      const timestamp = presenceLastActiveAt(presence);
      if (timestamp !== undefined) setRecipientLastActiveAt(current => Math.max(current || 0, timestamp));
      setRecipientPresence(!deleted && isOnlinePresence(presence) ? 'online' : 'offline');
    };
    const refresh = () => {
      const version = realtimeVersion;
      getUserPresence(recipientId)
        .then(presence => { if (version === realtimeVersion) receivePresence(presence); })
        .catch(() => { if (active && version === realtimeVersion) setRecipientPresence('unavailable'); });
    };
    refresh();
    const unsubscribe = subscribeToAppwriteChannels<AppPresence>([`presences.${recipientId}`], (presence, events) => {
      if (!active || presence.userId !== recipientId) return;
      realtimeVersion += 1;
      receivePresence(presence, events?.some(event => event.endsWith('.delete')));
    });
    const interval = setInterval(refresh, 30_000);
    const reconnected = DeviceEventEmitter.addListener('roundup:realtime-connected', refresh);
    return () => {
      active = false;
      clearInterval(interval);
      reconnected.remove();
      unsubscribe();
    };
  }, [recipientId, isAppActive, isFocused]);

  useEffect(() => {
    if (!isAppActive || !isFocused || recipientLastActiveAt === undefined) return;
    const remaining = recipientLastActiveAt + 55_000 - Date.now();
    if (remaining <= 0) return;
    const expiry = setTimeout(() => setPresenceClock(Date.now()), remaining + 1);
    return () => clearTimeout(expiry);
  }, [isAppActive, isFocused, recipientLastActiveAt]);

  useEffect(() => {
    conversationRequestGeneration.current += 1;
    setConversationFolder(route?.params?.folder === 'requests' ? 'requests' : 'checking');
    requestActionToken.current = null;
    setRequestActionBusy(false);
    olderMessagesRequest.current = false;
    setOlderMessagesFailed(false);
    conversationRecipientRef.current = '';
    conversationIdRef.current = null;
    recipientReadAtRef.current = undefined;
    hiddenMessageIdsRef.current = new Set();
    hiddenMessageKeyRef.current = '';
    knownMessageIdsRef.current = new Set();
    conversationLoadedRef.current = false;
    searchContextRef.current = false;
    setConversationId(null);
    const warmMessages = readWarmConversation<MessageItem>(route?.params?.ownerId || '', recipientId)?.messages || [];
    setMessages(warmMessages);
    setConversationInitialLoading(warmMessages.length === 0);
    setViewingSearchResult(false);
    setSelectedMessageIds(new Set());
    setMessageReactions({});
    setReplyingTo(null);
    setHighlightedMessageId('');
    setNextMessageCursor(undefined);
    deletedAtRef.current = undefined;
    setConversationLoadFailed(false);
  }, [recipientId, route?.params?.ownerId, route?.params?.folder]);

  const loadConversation = useCallback(async () => {
    const requestedRecipientId = recipient.id;
    const requestGeneration = ++conversationRequestGeneration.current;
    const authGeneration = getAuthGeneration();
    const isCurrentRequest = () =>
      screenMountedRef.current &&
      authGeneration === getAuthGeneration() &&
      requestGeneration === conversationRequestGeneration.current &&
      requestedRecipientId === recipientIdRef.current;

    if (!requestedRecipientId) {
      if (isCurrentRequest()) {
        setMessages([]);
        conversationIdRef.current = null;
        setConversationId(null);
        setNextMessageCursor(undefined);
        setConversationLoadFailed(false);
        setConversationInitialLoading(false);
      }
      return;
    }

    try {
      const user = await getCurrentAppwriteUser();
      if (!isCurrentRequest()) return;
      const canReuseConversation = Boolean(
        conversationIdRef.current && conversationRecipientRef.current === requestedRecipientId,
      );
      const routeRoomId = route?.params?.ownerId === user.$id ? route?.params?.roomId : null;
      const conversation = await resolveConversationForPair(
        canReuseConversation ? conversationIdRef.current : routeRoomId || null,
        user.$id,
        requestedRecipientId,
      );
      if (!isCurrentRequest()) return;
      if (!conversation) {
        setConversationFolder('chats');
        setCurrentUserId(user.$id);
        conversationIdRef.current = null;
        recipientReadAtRef.current = undefined;
        setConversationId(null);
        setMessages([]);
        setNextMessageCursor(undefined);
        deletedAtRef.current = undefined;
        setConversationLoadFailed(false);
        setConversationInitialLoading(false);
        conversationLoadedRef.current = true;
        forgetWarmConversation(user.$id, requestedRecipientId);
        return;
      }
      setConversationFolder((conversation.participantA === user.$id ? conversation.participantAFolder : conversation.participantBFolder) || 'chats');
      const deletedAt = conversation.participantA === user.$id
        ? conversation.participantADeletedAt
        : conversation.participantBDeletedAt;
      recipientReadAtRef.current = conversation.participantA === user.$id
        ? conversation.participantBReadAt
        : conversation.participantAReadAt;
      const hiddenKey = `roundup:hidden-messages:v1:${user.$id}:${conversation.$id}`;
      if (hiddenMessageKeyRef.current !== hiddenKey) {
        const storedIds = await AsyncStorage.getItem(hiddenKey).catch(() => null);
        if (!isCurrentRequest()) return;
        let hiddenIds: string[] = [];
        try {
          const parsed: unknown = JSON.parse(storedIds || '[]');
          if (Array.isArray(parsed)) hiddenIds = parsed.filter((id): id is string => typeof id === 'string');
        } catch {
          // Invalid local data must not block a conversation from loading.
        }
        hiddenMessageIdsRef.current = new Set(hiddenIds);
        hiddenMessageKeyRef.current = hiddenKey;
      }
      const canReuseMessages = canReuseConversation && deletedAtRef.current === deletedAt;
      const page = await listMessagesPage(conversation.$id, undefined, deletedAt);
      const rows = page.rows;
      if (!isCurrentRequest()) return;

      // Show actual messages as soon as their page arrives. Read receipts are
      // supplementary and may take another round trip or be unavailable.
      const nextMessages = toMessageItems(rows, [], user.$id, requestedRecipientId, recipientReadAtRef.current)
        .filter(item => !hiddenMessageIdsRef.current.has(item.id));
      refreshMessageReactions(nextMessages.map(item => item.id)).catch(() => undefined);
      const hasNewIncomingMessage = conversationLoadedRef.current && nextMessages.some(item =>
        item.sender === 'other' && !knownMessageIdsRef.current.has(item.id));
      nextMessages.forEach(item => knownMessageIdsRef.current.add(item.id));
      conversationLoadedRef.current = true;
      if (hasNewIncomingMessage) playChatTone('receive');
      setCurrentUserId(user.$id);
      conversationIdRef.current = conversation.$id;
      setConversationId(conversation.$id);
      deletedAtRef.current = deletedAt;
      conversationRecipientRef.current = requestedRecipientId;
      if (!searchContextRef.current) {
        setMessages(current => {
          const nextIds = new Set(nextMessages.map(item => item.id));
          const unsentMessages = current.filter(item =>
            item.id.startsWith('local-') && !nextIds.has(item.id) && (item.status === 'sending' || item.status === 'failed'));
          const previouslyRead = new Set(current.filter(item => item.sender === 'me' && item.status === 'read').map(item => item.id));
          const visibleMessages = nextMessages.map(item => previouslyRead.has(item.id) ? { ...item, status: 'read' as const } : item);
          if (!canReuseMessages) return [...visibleMessages, ...unsentMessages];
          const olderMessages = current.filter(item =>
            !item.id.startsWith('local-') && !nextIds.has(item.id) && !hiddenMessageIdsRef.current.has(item.id));
          return [...olderMessages, ...visibleMessages, ...unsentMessages];
        });
        setNextMessageCursor(page.nextCursor);
      }
      setConversationLoadFailed(false);
      setConversationInitialLoading(false);

      const incomingRows = rows.filter(row => row.senderId !== user.$id);
      const incomingIds = incomingRows.map(row => row.$id);
      if (incomingIds.length) acknowledgeMessageDelivery(incomingIds, user.$id).catch(() => undefined);

      listMessageReads(rows.map(row => row.$id)).catch(() => []).then(reads => {
        if (!isCurrentRequest()) return;
        const readByRecipient = new Set(reads
          .filter(read => read.userId === requestedRecipientId)
          .map(read => read.messageId));
        setMessages(current => current.map(item => item.sender === 'me' && readByRecipient.has(item.id) && item.status !== 'read'
          ? { ...item, status: 'read' }
          : item));
      });
    } catch {
      if (isCurrentRequest()) {
        setConversationLoadFailed(true);
        setConversationInitialLoading(false);
      }
    }
  }, [playChatTone, recipient.id, refreshMessageReactions, route?.params?.ownerId, route?.params?.roomId]);

  const loadOlderMessages = useCallback(async () => {
    if (!conversationId || !nextMessageCursor || olderMessagesRequest.current) return;
    const requestedConversationId = conversationId;
    const requestedCursor = nextMessageCursor;
    const requestGeneration = conversationRequestGeneration.current;
    olderMessagesRequest.current = true;
    setLoadingOlderMessages(true);
    setOlderMessagesFailed(false);
    try {
      const [user, page] = await Promise.all([
        getCurrentAppwriteUser(),
        listMessagesPage(requestedConversationId, requestedCursor, deletedAtRef.current),
      ]);
      const reads = await listMessageReads(page.rows.map(row => row.$id)).catch(() => []);
      if (
        requestGeneration !== conversationRequestGeneration.current ||
        recipient.id !== recipientIdRef.current
      ) return;
      const incoming = toMessageItems(page.rows, reads, user.$id, recipient.id, recipientReadAtRef.current)
        .filter(item => !hiddenMessageIdsRef.current.has(item.id));
      acknowledgeMessageDelivery(page.rows.filter(row => row.senderId !== user.$id && !row.deliveredAt).map(row => row.$id), user.$id).catch(() => undefined);
      refreshMessageReactions(incoming.map(item => item.id)).catch(() => undefined);
      setMessages(current => {
        const existingIds = new Set(current.map(item => item.id));
        return [...incoming.filter(item => !existingIds.has(item.id)), ...current];
      });
      setNextMessageCursor(page.nextCursor === requestedCursor ? undefined : page.nextCursor);
    } catch {
      if (requestGeneration === conversationRequestGeneration.current) {
        setOlderMessagesFailed(true);
      }
    } finally {
      if (requestGeneration === conversationRequestGeneration.current) {
        olderMessagesRequest.current = false;
        if (screenMountedRef.current) setLoadingOlderMessages(false);
      }
    }
  }, [conversationId, nextMessageCursor, recipient.id, refreshMessageReactions]);

  const jumpToMessage = async (messageId: string) => {
    if (messages.some(item => item.id === messageId)) {
      setJumpTargetId(messageId);
      return;
    }
    if (!conversationId || olderMessagesRequest.current) {
      Alert.alert('Original message unavailable', 'It may have been deleted or hidden.');
      return;
    }
    olderMessagesRequest.current = true;
    setLoadingOlderMessages(true);
    const requestGeneration = conversationRequestGeneration.current;
    try {
      const [user, target] = await Promise.all([getCurrentAppwriteUser(), getMessageById(messageId)]);
      if (target.roomId !== conversationId || hiddenMessageIdsRef.current.has(messageId) ||
        (deletedAtRef.current && Date.parse(target.$createdAt || '') <= Date.parse(deletedAtRef.current))) {
        Alert.alert('Original message unavailable', 'It may have been deleted or hidden.');
        return;
      }
      const [older, newer] = await Promise.all([
        listMessagesPage(conversationId, messageId, deletedAtRef.current),
        listMessagesBeforeCursor(conversationId, messageId, deletedAtRef.current),
      ]);
      const rows = [...older.rows, target, ...newer]
        .filter(row => !hiddenMessageIdsRef.current.has(row.$id))
        .sort((a, b) => Date.parse(a.$createdAt || '') - Date.parse(b.$createdAt || ''));
      const reads = await listMessageReads(rows.map(row => row.$id)).catch(() => []);
      if (requestGeneration !== conversationRequestGeneration.current) return;
      searchContextRef.current = true;
      setViewingSearchResult(true);
      setReplyingTo(null);
      setEmojiTrayOpen(false);
      Keyboard.dismiss();
      const contextItems = toMessageItems(rows, reads, user.$id, recipient.id, recipientReadAtRef.current);
      setMessages(contextItems);
      setNextMessageCursor(older.nextCursor);
      refreshMessageReactions(contextItems.map(item => item.id)).catch(() => undefined);
      setJumpTargetId(messageId);
    } catch {
      Alert.alert('Could not open original message', 'Check your connection and try again.');
    } finally {
      olderMessagesRequest.current = false;
      if (screenMountedRef.current) setLoadingOlderMessages(false);
    }
  };

  useEffect(() => {
    const targetId: string | undefined = route?.params?.focusMessageId;
    if (!targetId || !conversationId) return;
    jumpToMessage(targetId).finally(() => navigation.setParams({ focusMessageId: undefined }));
  // Only a new route target or newly resolved conversation starts a jump.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, route?.params?.focusMessageId]);

  const returnToLatest = () => {
    searchContextRef.current = false;
    setViewingSearchResult(false);
    setMessages([]);
    setNextMessageCursor(undefined);
    loadConversation().catch(() => setConversationLoadFailed(true));
  };

  const startReplyTo = (item: MessageItem) => {
    if (!canCompose) return;
    if (searchContextRef.current) returnToLatest();
    setReplyingTo(item);
    requestAnimationFrame(() => requestAnimationFrame(() => inputRef.current?.focus()));
  };

  useEffect(() => {
    if (!conversationId) return;
    return subscribeToTableRowsMatching<MessageReactionRow>(
      'message_reactions',
      [realtimeEqual('roomId', [conversationId])],
      row => {
        if (row.messageId) refreshMessageReactions([row.messageId]).catch(() => undefined);
      },
    );
  }, [conversationId, refreshMessageReactions]);

  useEffect(() => {
    loadConversation().catch(() => {
      setConversationLoadFailed(true);
      setConversationInitialLoading(false);
    });
  }, [loadConversation]);

  const previousFocusRef = useRef(isFocused);
  const previousActiveRef = useRef(isAppActive);
  useEffect(() => {
    const returnedToChat = isFocused && !previousFocusRef.current;
    const returnedToApp = isFocused && isAppActive && !previousActiveRef.current;
    previousFocusRef.current = isFocused;
    previousActiveRef.current = isAppActive;
    if (conversationLoadedRef.current && conversationId && isAppActive && (returnedToChat || returnedToApp)) {
      clearAppwriteReadCache();
      loadConversation().catch(() => undefined);
    }
  }, [conversationId, isAppActive, isFocused, loadConversation]);

  useFocusEffect(
    useCallback(() => {
      // FCM refreshes the conversation immediately. This bounded fallback
      // protects delivery if a push is delayed without continuously polling.
      if (!conversationId || !isAppActive) return undefined;
      const interval = setInterval(() => {
        clearAppwriteReadCache();
        loadConversation().catch(() => undefined);
      }, 60_000);
      return () => clearInterval(interval);
    }, [conversationId, isAppActive, loadConversation]),
  );

  useEffect(() => {
    const pushSubscription = DeviceEventEmitter.addListener('roundup:notification-received', (data?: { type?: string; recipientId?: string; resourceId?: string }) => {
      if (data?.recipientId && data.recipientId !== currentUserId) return;
      if (data?.type && data.type !== 'message') return;
      if (data?.resourceId && conversationId && data.resourceId !== conversationId) return;
      clearAppwriteReadCache();
      loadConversation().catch(() => undefined);
    });
    return () => pushSubscription.remove();
  }, [conversationId, currentUserId, loadConversation]);

  useEffect(() => {
    if (!currentUserId || !recipient.id || conversationId) return;
    const discoverConversation = (row: { $id?: string; participantA?: string; participantB?: string }) => {
      const matchesPair = (row.participantA === currentUserId && row.participantB === recipient.id) ||
        (row.participantB === currentUserId && row.participantA === recipient.id);
      if (matchesPair && row.$id) {
        conversationIdRef.current = row.$id;
        conversationRecipientRef.current = recipient.id;
        setConversationId(row.$id);
        loadConversation().catch(() => setConversationLoadFailed(true));
      }
    };
    return subscribeToTableRows('conversations', discoverConversation);
  }, [conversationId, currentUserId, loadConversation, recipient.id]);

  useEffect(() => {
    if (!conversationId || !currentUserId) return;
    const authGeneration = getAuthGeneration();
    const readUnsubscribe = subscribeToTableRowsMatching<MessageReadRow>(
      'message_reads', [realtimeEqual('userId', [recipient.id])], (row, events) => {
        if (authGeneration !== getAuthGeneration() || row.userId !== recipient.id || !row.readAt || events?.some(event => event.endsWith('.delete'))) return;
        setMessages(current => current.map(item => item.id === row.messageId && item.sender === 'me' ? { ...item, status: 'read' } : item));
      },
    );
    const incomingUnsubscribe = subscribeToTableRowsMatching<MessageRow>(
      'messages',
      [realtimeEqual('roomId', [conversationId])],
      (row, events) => {
        if (authGeneration !== getAuthGeneration() || row.roomId !== conversationId) return;
        if (events?.some(event => event.endsWith('.delete'))) {
          setMessages(current => current.filter(item => item.id !== row.$id));
          return;
        }
        if (row.senderId === currentUserId && row.deliveredAt) {
          setMessages(current => current.map(item => item.id === row.$id && item.status !== 'read'
            ? { ...item, status: 'delivered' } : item));
          return;
        }
        if (row.senderId !== recipient.id) return;
        if (hiddenMessageIdsRef.current.has(row.$id) || searchContextRef.current ||
            (deletedAtRef.current && Date.parse(row.$createdAt || '') <= Date.parse(deletedAtRef.current))) return;
        const item = toMessageItems([row], [], currentUserId, recipient.id, recipientReadAtRef.current)[0];
        const isNew = !knownMessageIdsRef.current.has(row.$id);
        knownMessageIdsRef.current.add(row.$id);
        // Render the authorized event immediately, without fetching the full
        // conversation, profiles, reactions and read receipts first.
        setMessages(current => {
          if (current.some(existingMessage => existingMessage.id === item.id)) return current.map(existingMessage => existingMessage.id === item.id ? item : existingMessage);
          const index = current.findIndex(existingMessage => Date.parse(existingMessage.createdAt || '') > Date.parse(item.createdAt || ''));
          return index < 0 ? [...current, item] : [...current.slice(0, index), item, ...current.slice(index)];
        });
        if (isNew) playChatTone('receive');
        if (!row.deliveredAt) acknowledgeMessageDelivery([row.$id], currentUserId).catch(() => undefined);
      },
    );
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        clearAppwriteReadCache();
        loadConversation().catch(() => undefined);
      }, 80);
    };
    const subscription = DeviceEventEmitter.addListener('roundup:direct-message-updated', event => {
      if (event?.conversationId !== conversationId) return;
      if (event?.row && event?.events?.length) return; // Already applied by the room's row listener.
      refresh();
    });
    const conversationUnsubscribe = subscribeToTableRows(
      'conversations',
      row => { if (row.$id === conversationId) refresh(); },
    );
    return () => {
      readUnsubscribe();
      incomingUnsubscribe();
      subscription.remove();
      conversationUnsubscribe();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [conversationId, currentUserId, loadConversation, playChatTone, recipient.id]);

  const deliverMessage = async (text: string, optimisticId: string, replyToId?: string) => {
    setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'sending' } : item));
    try {
      const result = await sendDirectMessage(recipient.id, withReplyMarker(text, replyToId), '', optimisticId);
      if (result?.conversationId) {
        conversationIdRef.current = result.conversationId;
        conversationRecipientRef.current = recipient.id;
        setConversationId(result.conversationId);
      }
      setMessages(current => current.map(item => item.id === optimisticId
        ? { ...item, status: 'sent' }
        : item));
      if (result?.created !== false) playChatTone('send');
      loadConversation().catch(() => setConversationLoadFailed(true));
    } catch {
      setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'failed' } : item));
    }
  };

  const sendMessage = async () => {
    if (!canCompose) return;
    if (sendTapLockRef.current) return;
    const text = message.trim();
    if (!text) return;
    if (isDeletedRecipient) {
      Alert.alert('Message not sent', 'This account has been deleted. You can still read your chat history.');
      return;
    }
    if (!recipient.id) {
      Alert.alert('Message not sent', 'This conversation does not have a valid recipient.');
      return;
    }

    sendTapLockRef.current = true;
    const optimisticId = `local-${Date.now()}`;
    const optimisticMessage: MessageItem = {
      id: optimisticId,
      type: 'message',
      sender: 'me',
      text,
      replyToId: replyingTo?.id,
      createdAt: new Date().toISOString(),
      time: 'Now',
      status: 'sending',
    };
    setMessage('');
    setReplyingTo(null);
    requestAnimationFrame(() => {
      sendTapLockRef.current = false;
    });
    setMessages(current => [...current, optimisticMessage]);
    await deliverMessage(text, optimisticId, optimisticMessage.replyToId);
  };

  const deliverMedia = async (media: PendingMedia, optimisticId: string, replyToId?: string) => {
    if (!recipient.id || !media.uri) return;
    const isVideo = isVideoAttachment(media);
    const isAudio = media.type?.startsWith('audio/') === true;
    const voicePath = isAudio ? media.uri.replace(/^file:\/\//, '') : '';
    if (voicePath) activeVoiceUploadsRef.current.add(voicePath);
    let uploadOwnerId = '';
    let uploadedFileId = media.uploadedFileId;
    let messageDelivered = false;
    let temporaryVideoPaths: string[] = [];
    let optimizedImage: Awaited<ReturnType<typeof optimizeImageForUpload>> | undefined;
    setUploadingImage(true);
    setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'sending' } : item));
    try {
      uploadOwnerId = (await getCurrentAppwriteUser()).$id;
      let uploadedMediaUrl = media.uploadedMediaUrl;
      if (!uploadedMediaUrl) {
        const preparedVideo = isVideo ? await prepareChatVideo(media) : undefined;
        temporaryVideoPaths = preparedVideo?.cleanupPaths ?? [];
        optimizedImage = preparedVideo || isAudio ? undefined : await optimizeImageForUpload(media);
        const uploadMedia = preparedVideo?.media ?? optimizedImage ?? media;
        const file = await uploadAppwriteFile({
          // Android AAC recordings use an .mp4 container; the upload guard
          // otherwise mistakes that extension for a feed video.
          allowVideo: isVideo || isAudio,
          fileSize: uploadMedia.fileSize,
          uri: uploadMedia.uri,
          originalPath: uploadMedia.originalPath,
          name: uploadMedia.fileName,
          type: uploadMedia.type,
        });
        uploadedFileId = file.$id;
        uploadedMediaUrl = getAppwriteFileViewUrl(file.$id);
        try {
          await rememberPendingStorageUpload(uploadOwnerId, optimisticId, uploadedMediaUrl);
        } catch (journalError) {
          await deleteAppwriteFile(file.$id).catch(() => undefined);
          throw journalError;
        }
        const retryMedia = { ...media, uploadedFileId, uploadedMediaUrl };
        setMessages(current => current.map(item => item.id === optimisticId
          ? { ...item, pendingMedia: retryMedia }
          : item));
      }
      const result = await sendDirectMessage(recipient.id,
        withReplyMarker(isVideo ? '[video]' : isAudio ? `Voice message · ${Math.ceil(media.duration || 0)}s` : '', replyToId),
        uploadedMediaUrl, optimisticId);
      messageDelivered = true;
      if (uploadedFileId) orphanedUploadIds.current.delete(uploadedFileId);
      await forgetPendingStorageUpload(uploadOwnerId, optimisticId);
      setMessages(current => current.map(item => item.id === optimisticId
        ? { ...item, status: 'sent' }
        : item));
      if (result?.created !== false) playChatTone('send');
      loadConversation().catch(() => setConversationLoadFailed(true));
    } catch (error) {
      if (uploadedFileId && !messageDelivered) {
        if (screenMountedRef.current) orphanedUploadIds.current.add(uploadedFileId);
        else deleteAppwriteFile(uploadedFileId).catch(() => undefined);
      }
      setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'failed' } : item));
      Alert.alert(isAudio ? 'Voice message not sent' : 'Media not sent', `${error instanceof Error ? error.message : 'Please try again.'} You can retry from the message.`);
    } finally {
      await Promise.all(temporaryVideoPaths.map(path => ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined)));
      await releaseOptimizedImage(optimizedImage);
      if (voicePath) {
        activeVoiceUploadsRef.current.delete(voicePath);
        if (!screenMountedRef.current) {
          voicePathsRef.current.delete(voicePath);
          ReactNativeBlobUtil.fs.unlink(voicePath).catch(() => undefined);
        }
      }
      setUploadingImage(false);
    }
  };

  const deliverMediaGroup = async (selected: PendingMedia[], optimisticId: string, replyToId?: string) => {
    if (!recipient.id || selected.length < 2) return;
    setUploadingImage(true);
    setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'sending' } : item));
    let ownerId = '';
    const uploaded = [...selected];
    try {
      ownerId = (await getCurrentAppwriteUser()).$id;
      for (const [index, media] of selected.entries()) {
        if (media.uploadedMediaUrl) continue;
        const isVideo = isVideoAttachment(media);
        const preparedVideo = isVideo ? await prepareChatVideo(media) : undefined;
        const optimized = isVideo ? undefined : await optimizeImageForUpload(media);
        try {
          const uploadMedia = preparedVideo?.media ?? optimized ?? media;
          const file = await uploadAppwriteFile({
            allowVideo: isVideo,
            fileSize: uploadMedia.fileSize,
            uri: uploadMedia.uri,
            originalPath: uploadMedia.originalPath,
            name: uploadMedia.fileName,
            type: uploadMedia.type,
          });
          const url = getAppwriteFileViewUrl(file.$id);
          try {
            await rememberPendingStorageUpload(ownerId, `${optimisticId}-${index}`, url);
          } catch (error) {
            await deleteAppwriteFile(file.$id).catch(() => undefined);
            throw error;
          }
          uploaded[index] = { ...media, uploadedFileId: file.$id, uploadedMediaUrl: url };
          setMessages(current => current.map(item => item.id === optimisticId
            ? { ...item, pendingMediaGroup: [...uploaded] }
            : item));
        } finally {
          await Promise.all((preparedVideo?.cleanupPaths ?? []).map(path => ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined)));
          await releaseOptimizedImage(optimized);
        }
      }
      const items = uploaded.map(media => ({ url: media.uploadedMediaUrl as string, isVideo: isVideoAttachment(media) }));
      const result = await sendDirectMessage(recipient.id, withReplyMarker('', replyToId), items[0].url, optimisticId, items);
      if (result?.conversationId) {
        conversationIdRef.current = result.conversationId;
        conversationRecipientRef.current = recipient.id;
        setConversationId(result.conversationId);
      }
      await Promise.all(uploaded.map(async (media, index) => {
        if (media.uploadedFileId) orphanedUploadIds.current.delete(media.uploadedFileId);
        await forgetPendingStorageUpload(ownerId, `${optimisticId}-${index}`);
      }));
      setMessages(current => current.map(item => item.id === optimisticId ? { ...item, status: 'sent' } : item));
      if (result?.created !== false) playChatTone('send');
      loadConversation().catch(() => setConversationLoadFailed(true));
    } catch (error) {
      uploaded.forEach(media => { if (media.uploadedFileId) orphanedUploadIds.current.add(media.uploadedFileId); });
      setMessages(current => current.map(item => item.id === optimisticId
        ? { ...item, status: 'failed', pendingMediaGroup: uploaded }
        : item));
      Alert.alert('Media not sent', `${error instanceof Error ? error.message : 'Please try again.'} You can retry from the message.`);
    } finally {
      setUploadingImage(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!recipient.id || recordingLockRef.current || recording || uploadingImage) return;
    recordingLockRef.current = true;
    let path = '';
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert('Microphone access needed', 'Allow microphone access to send a voice message.');
          return;
        }
      }
      Keyboard.dismiss();
      setEmojiTrayOpen(false);
      const extension = Platform.OS === 'android' ? 'mp4' : 'm4a';
      path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-voice-${Date.now()}.${extension}`;
      const recorder = createSound();
      recorderRef.current = recorder;
      await recorder.startRecorder(path, { AudioChannels: 1, AudioSamplingRate: 44100, AudioEncodingBitRate: 64000 });
      if (!isAppActiveRef.current || !isFocusedRef.current) {
        await recorder.stopRecorder();
        recorderRef.current = null;
        await ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
        return;
      }
      recordingPathRef.current = path;
      voicePathsRef.current.add(path);
      recordingStartedAtRef.current = Date.now();
      setRecordSeconds(0);
      setRecording(true);
      recorder.addRecordBackListener(meta => {
        const seconds = Math.floor((meta.currentPosition || 0) / 1000);
        setRecordSeconds(current => current === seconds ? current : seconds);
        if (seconds >= 90 && !recordingLockRef.current) {
          finishVoiceRecording(true).catch(() => undefined);
        }
      });
    } catch (error) {
      await recorderRef.current?.stopRecorder().catch(() => undefined);
      recorderRef.current = null;
      if (path) await ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
      Alert.alert('Could not record', error instanceof Error ? error.message : 'Try again.');
    } finally {
      recordingLockRef.current = false;
    }
  };

  const finishVoiceRecording = async (send: boolean) => {
    if (!recordingPathRef.current || recordingLockRef.current) return;
    recordingLockRef.current = true;
    const path = recordingPathRef.current;
    recordingPathRef.current = '';
    if (send) activeVoiceUploadsRef.current.add(path);
    const duration = Math.min(90, Math.ceil((Date.now() - recordingStartedAtRef.current) / 1000));
    setRecording(false);
    try {
      const recorder = recorderRef.current;
      recorder?.removeRecordBackListener();
      await recorder?.stopRecorder();
      recorderRef.current = null;
      if (!send || duration < 1) {
        activeVoiceUploadsRef.current.delete(path);
        voicePathsRef.current.delete(path);
        await ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
        return;
      }
      const stat = await ReactNativeBlobUtil.fs.stat(path);
      if (!stat.size) throw new Error('The recording was empty. Please try again.');
      const media: PendingMedia = {
        uri: `file://${path}`,
        originalPath: path,
        fileName: `voice-${Date.now()}.${Platform.OS === 'android' ? 'mp4' : 'm4a'}`,
        fileSize: stat.size,
        duration,
        type: 'audio/mp4',
      };
      const optimisticId = `local-voice-${Date.now()}`;
      const replyToId = replyingTo?.id;
      setReplyingTo(null);
      setMessages(current => [...current, {
        id: optimisticId, type: 'message', sender: 'me', text: '',
        createdAt: new Date().toISOString(), time: 'Now', status: 'sending',
        audioUrl: media.uri, audioDuration: duration, pendingMedia: media,
        replyToId,
      }]);
      deliverMedia(media, optimisticId, replyToId).catch(() => undefined);
    } catch (error) {
      activeVoiceUploadsRef.current.delete(path);
      voicePathsRef.current.delete(path);
      ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
      Alert.alert('Could not send recording', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      recordingLockRef.current = false;
      setRecordSeconds(0);
    }
  };

  const handleVoiceHold = async () => {
    if (!canCompose) return;
    voicePressActiveRef.current = true;
    voiceReleasedBeforeStartRef.current = false;
    await startVoiceRecording();
    // Permission dialogs and recorder startup are asynchronous. If the user
    // released before recording actually began, discard the empty take.
    if (!voicePressActiveRef.current && recordingPathRef.current) {
      finishVoiceRecording(!voiceReleasedBeforeStartRef.current && !voiceSlideCancelledRef.current).catch(() => undefined);
    }
  };

  const handleVoiceSlide = (event: GestureResponderEvent) => {
    if (!voicePressActiveRef.current || voiceSlideCancelledRef.current) return;
    if (voicePressStartXRef.current - event.nativeEvent.pageX >= 64) {
      voiceSlideCancelledRef.current = true;
      setVoiceSlideCancelled(true);
    }
  };

  const handleVoiceRelease = () => {
    if (!voicePressActiveRef.current) return;
    voicePressActiveRef.current = false;
    setVoiceSlideCancelled(false);
    if (!recordingPathRef.current) {
      voiceReleasedBeforeStartRef.current = true;
      return;
    }
    if (!recordingLockRef.current) {
      finishVoiceRecording(!voiceSlideCancelledRef.current).catch(() => undefined);
    }
  };

  const acceptChatMedia = (assets: Asset[]) => {
    const selected = assets.filter((media): media is Asset & { uri: string } => Boolean(media.uri));
    if (!selected.length) return;
    setMediaPickerVisible(false);
    setPreviewPlaying(false);
    setPreviewMediaIndex(0);
    setPreviewMedia(selected.map(media => ({
      uri: media.uri,
      duration: media.duration,
      fileName: media.fileName || undefined,
      fileSize: media.fileSize,
      originalPath: media.originalPath || undefined,
      type: media.type || undefined,
    })));
  };

  const openSystemGallery = async () => {
    setMediaPickerVisible(false);
    if (!recipient.id || uploadingImage || mediaSendInFlightRef.current) return;
    try {
      await new Promise<void>(resolve => setTimeout(resolve, 180));
      const result = await launchImageLibrary({ mediaType: 'mixed', selectionLimit: 0, quality: 0.8, maxHeight: 1920, maxWidth: 1920 });
      if (result.errorCode) throw new Error(result.errorMessage || 'Could not open your gallery.');
      acceptChatMedia(result.assets || []);
    } catch (error) {
      Alert.alert('Gallery unavailable', error instanceof Error ? error.message : 'Please try again.');
    }
  };

  const sendSelectedMedia = async () => {
    const selectedMedia = previewMedia;
    if (!recipient.id || !selectedMedia.length || uploadingImage || mediaSendInFlightRef.current) return;
    mediaSendInFlightRef.current = true;
    setPreviewMedia([]);
    setPreviewPlaying(false);
    try {
      const replyToId = replyingTo?.id;
      setReplyingTo(null);
      // Keep gallery selection unlimited; very large selections are delivered
      // as bounded albums to fit the message payload and avoid a huge bubble.
      for (let offset = 0; offset < selectedMedia.length; offset += 10) {
        const album = selectedMedia.slice(offset, offset + 10);
        const optimisticId = `local-media-${Date.now()}-${offset}`;
        const first = album[0];
        const multiple = album.length > 1;
        const albumReplyToId = offset === 0 ? replyToId : undefined;
        setMessages(current => [...current, {
          id: optimisticId,
          type: 'message', sender: 'me', text: '',
          createdAt: new Date().toISOString(), time: 'Now', status: 'sending', replyToId: albumReplyToId,
          ...(multiple
            ? { mediaGroup: album.map(media => ({ uri: media.uri, isVideo: isVideoAttachment(media) })), pendingMediaGroup: album }
            : { image: isVideoAttachment(first) ? undefined : first.uri, deviceVideoUrl: isVideoAttachment(first) ? first.uri : undefined, pendingMedia: first }),
        }]);
        if (multiple) await deliverMediaGroup(album, optimisticId, albumReplyToId);
        else await deliverMedia(first, optimisticId, albumReplyToId);
      }
    } finally {
      mediaSendInFlightRef.current = false;
    }
  };

  const publishChatPreview = (excludedIds: Set<string>) => {
    if (!conversationId) return;
    const latest = [...messages].reverse().find(item => item.type === 'message' && !excludedIds.has(item.id));
    DeviceEventEmitter.emit('roundup:chat-preview-updated', {
      ownerId: currentUserId,
      roomId: conversationId,
      lastMessage: latest ? messageSummary(latest) : 'Start a conversation',
      updatedAt: latest?.createdAt || '',
      lastSender: latest?.sender,
      seen: latest?.status === 'read',
    });
  };

  const confirmUnsendMessages = async (items: MessageItem[]) => {
    if (!items.length || items.some(item => item.sender !== 'me' || item.id.startsWith('local-'))) return;
    const ids = new Set(items.map(item => item.id));
    setSelectedMessageIds(new Set());
    setMessages(current => current.filter(item => !ids.has(item.id)));
    const results = await Promise.allSettled(items.map(item => unsendDirectMessage(item.id)));
    const removedIds = items.filter((_item, index) => results[index].status === 'fulfilled').map(item => item.id);
    if (removedIds.length && hiddenMessageKeyRef.current) {
      const nextIds = new Set([...hiddenMessageIdsRef.current, ...removedIds]);
      hiddenMessageIdsRef.current = nextIds;
      await AsyncStorage.setItem(hiddenMessageKeyRef.current, JSON.stringify([...nextIds])).catch(() => undefined);
    }
    if (removedIds.length) publishChatPreview(new Set(removedIds));
    const failures = results.filter(result => result.status === 'rejected').length;
    loadConversation().catch(() => setConversationLoadFailed(true));
    if (failures) Alert.alert('Could not unsend', `${failures} message${failures === 1 ? '' : 's'} could not be unsent. Check your connection and try again.`);
  };

  const confirmDeleteForMe = async (items: MessageItem[]) => {
    const ids = items.map(item => item.id).filter(id => !id.startsWith('local-'));
    const hiddenKey = hiddenMessageKeyRef.current;
    if (!ids.length || !hiddenKey) return;
    const previousIds = hiddenMessageIdsRef.current;
    const nextIds = new Set([...previousIds, ...ids]);
    hiddenMessageIdsRef.current = nextIds;
    setSelectedMessageIds(new Set());
    setMessages(current => current.filter(item => !nextIds.has(item.id)));
    try {
      await AsyncStorage.setItem(hiddenKey, JSON.stringify([...nextIds]));
      publishChatPreview(nextIds);
    } catch {
      if (hiddenMessageKeyRef.current === hiddenKey) {
        hiddenMessageIdsRef.current = previousIds;
        loadConversation().catch(() => setConversationLoadFailed(true));
      }
      Alert.alert('Could not delete for me', 'Local storage is unavailable. Try again.');
    }
  };

  const toggleMessageSelection = (id: string) => {
    if (id.startsWith('local-')) return;
    if (selectedMessageIds.size >= 30 && !selectedMessageIds.has(id)) {
      Alert.alert('Selection limit', 'Select up to 30 messages at a time.');
      return;
    }
    setSelectedMessageIds(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const canCopyOrForward = (item: MessageItem) => Boolean(
    item.sharedPostId || (item.text && !item.image && !item.deviceVideoUrl && !item.sharedVideoUrl),
  );

  const copyMessage = async (item: MessageItem) => {
    try {
      if (item.sharedPostId) {
        const post = await getPostById(item.sharedPostId);
        if (!post) throw new Error('This post is no longer available.');
        Clipboard.setString(sharedPostDeepLink(item.sharedPostId, isStandaloneVideoPost(post)));
      } else if (item.sharedProfileId) {
        Clipboard.setString(sharedProfileDeepLink(item.sharedProfileId));
      } else if (canCopyOrForward(item)) {
        Clipboard.setString(item.text);
      } else return;
      showActionFeedback('Copied');
    } catch (error) {
      Alert.alert('Could not copy', error instanceof Error ? error.message : 'Try again.');
    }
  };

  const showMessageOptions = (item: MessageItem, event: GestureResponderEvent) => {
    if (item.id.startsWith('local-') || item.status === 'sending' || item.status === 'failed') return;
    if (selectedMessageIds.size) {
      toggleMessageSelection(item.id);
      return;
    }
    const estimatedHeight = popupMenuHeight((canCopyOrForward(item) ? 6 : 4) + (item.sender === 'me' ? 1 : 0)) + 48;
    const bubble = bubbleRefs.current[item.id];
    if (bubble) {
      bubble.measureInWindow((x, y, bubbleWidth, bubbleHeight) => {
        setMessageOptions({
          message: item,
          anchor: {
            right: Math.max(12, Math.min(width - POPUP_MENU_WIDTH - 12, width - x - bubbleWidth)),
            top: y + bubbleHeight + estimatedHeight < height - 12
              ? y + bubbleHeight - 4
              : Math.max(12, y - estimatedHeight + 4),
          },
        });
      });
      return;
    }
    const { pageX, pageY } = event.nativeEvent;
    setMessageOptions({ message: item, anchor: createPostOptionsAnchor(pageX, pageY, width, height, estimatedHeight) });
  };

  const reactToMessage = async (item: MessageItem, emoji: string) => {
    if (!canCompose) return;
    if (!currentUserId) return;
    const previous = messageReactions[item.id] || [];
    const mine = previous.find(reaction => reaction.userId === currentUserId);
    const nextEmoji = mine?.emoji === emoji ? null : emoji;
    setMessageReactions(current => ({
      ...current,
      [item.id]: [
        ...(current[item.id] || []).filter(reaction => reaction.userId !== currentUserId),
        ...(nextEmoji ? [{ $id: `local-reaction-${item.id}`, roomId: conversationId || '', messageId: item.id, userId: currentUserId, emoji: nextEmoji }] : []),
      ],
    }));
    try {
      await toggleMessageReaction(item.id, emoji);
      await refreshMessageReactions([item.id]);
    } catch (error) {
      setMessageReactions(current => ({ ...current, [item.id]: previous }));
      Alert.alert('Reaction not saved', error instanceof Error ? error.message : 'Try again.');
    }
  };

  const handleMessageOption = (action: PostOptionAction) => {
    const selectedMessage = messageOptions?.message;
    if (!selectedMessage) return;
    if (action === 'unsend_message') confirmUnsendMessages([selectedMessage]);
    if (action === 'delete_for_me') confirmDeleteForMe([selectedMessage]);
    if (action === 'select_message') toggleMessageSelection(selectedMessage.id);
    if (action === 'copy_message') copyMessage(selectedMessage);
    if (action === 'forward_message' && canCopyOrForward(selectedMessage)) setMessageToForward(selectedMessage);
    if (action === 'message_info' && selectedMessage.sender === 'me') {
      listMessageReads([selectedMessage.id]).then(reads => {
        const sent = selectedMessage.createdAt ? new Date(selectedMessage.createdAt).toLocaleString() : 'Time unavailable';
        const receipt = reads.find(row => row.userId === recipient.id);
        const seen = receipt?.readAt ? new Date(receipt.readAt).toLocaleString() : 'Not seen yet';
        Alert.alert('Message info', `Sent · ${sent}\nSeen · ${seen}`);
      }).catch(() => Alert.alert('Could not load message info', 'Check your connection and try again.'));
    }
    if (action === 'report_message') setMessageToReport(selectedMessage);
    if (action === 'reply_message') {
      startReplyTo(selectedMessage);
    }
  };

  const optionMessage = messageOptions?.message;
  const messageOptionActions: PostOptionAction[] = optionMessage ? [
    'reply_message',
    'select_message',
    ...(canCopyOrForward(optionMessage) ? ['copy_message', 'forward_message'] as PostOptionAction[] : []),
    ...(optionMessage.sender === 'me' ? ['message_info'] as PostOptionAction[] : []),
    'delete_for_me',
    optionMessage.sender === 'me' ? 'unsend_message' : 'report_message',
  ] : [];

  const reportMessage = (reason: string) => {
    const target = messageToReport;
    setMessageToReport(null);
    if (!target) return;
    submitReport({ targetId: target.id, targetType: 'message', reason })
      .then(() => showActionFeedback('Report submitted'))
      .catch(error => Alert.alert(
        'Could not submit report',
        error instanceof Error ? error.message : 'Please try again.',
      ));
  };

  const handleRequestAction = async (action: 'accept' | 'block') => {
    if (requestActionToken.current || !isMessageRequest || !conversationId || !currentUserId) return;
    const token = Symbol(action);
    requestActionToken.current = token;
    setRequestActionBusy(true);
    const ownerGeneration = getAuthGeneration();
    const peer = recipientId;
    const room = conversationId;
    const isCurrent = () => screenMountedRef.current && requestActionToken.current === token &&
      ownerGeneration === getAuthGeneration() && recipientIdRef.current === peer && conversationIdRef.current === room;
    try {
      if (action === 'accept') await updateConversationState([room], 'restore');
      else await blockUser(peer);
      if (!isCurrent()) return;
      clearAppwriteReadCache();
      if (action === 'accept') {
        setConversationFolder('chats');
        loadConversation().catch(() => undefined);
      } else {
        DeviceEventEmitter.emit('roundup:direct-message-updated');
        navigation.goBack();
      }
    } catch (error) {
      if (isCurrent()) Alert.alert(action === 'accept' ? 'Could not accept request' : 'Could not block account', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      if (isCurrent()) {
        requestActionToken.current = null;
        setRequestActionBusy(false);
      }
    }
  };

  return (<>

    <KeyboardAvoidingView
      style={styles.screenRoot}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>

      <SafeAreaView
        edges={keyboardVisible ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}
        style={styles.container}>
        {selectedMessageIds.size ? (
          <View style={styles.selectionHeader}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel selection" onPress={() => setSelectedMessageIds(new Set())} style={styles.selectionIconButton}>
              <X size={19} color={palette.onSurface} />
            </TouchableOpacity>
            <Text style={styles.selectionCount}>{selectedMessageIds.size} selected</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Delete selected messages for me" onPress={() => confirmDeleteForMe(selectedMessages)} style={styles.selectionAction}>
              <Trash2 size={17} color={palette.onSurface} />
              <Text style={styles.selectionActionText}>Delete</Text>
            </TouchableOpacity>
            {canUnsendSelected && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Unsend selected messages for everyone" onPress={() => confirmUnsendMessages(selectedMessages)} style={styles.selectionAction}>
                <Text style={styles.selectionActionText}>Unsend</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : <View pointerEvents="box-none" style={[styles.chatHeader, { top: insets.top + 8 }]}>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Open chat details for ${recipient.name || 'this user'}`}
            disabled={!recipient.id}
            onPress={() => navigation.navigate('ConversationInfo', {
              uid: recipient.id,
              conversationId: conversationId || undefined,
              name: recipient.name,
              avatar: recipient.avatar,
            })}
            style={styles.headerIdentity}>
            {recipient.avatar && !recipientAvatarFailed ? (
              <SunAvatarPhoto source={{ uri: recipient.avatar }} size={36} shape="circle" backgroundColor={palette.surface} onError={() => setRecipientAvatarFailed(true)} />
            ) : (
              <CatAvatar seed={recipient.id || recipient.name} size={36} sunShape />
            )}
            <View style={styles.headerText}>
              <Text numberOfLines={1} style={styles.headerName}>{recipient.name || 'Roundup member'}</Text>
              {recipientStatusLabel ? <Text style={[styles.headerStatus, recipientIsOnline && styles.headerStatusOnline]}>
                {recipientStatusLabel}
              </Text> : null}
            </View>
          </TouchableOpacity>
        </View>}
        {isMessageRequest && !isDeletedRecipient && <ChatRequestWarning />}
        <FlatList<MessageItem>
          ref={flatListRef}
          style={styles.messageList}
          onViewableItemsChanged={messageVisibility.onViewableItemsChanged}
          viewabilityConfig={messageVisibility.viewabilityConfig}
          onScrollToIndexFailed={({ index, averageItemLength }) => {
            if (jumpRetryRef.current++ >= 3) return;
            flatListRef.current?.scrollToOffset({ offset: Math.max(0, averageItemLength * index), animated: false });
            setTimeout(() => flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.45 }), 160);
          }}
          data={newestFirstMessages}
          inverted
          extraData={selectedMessageIds}
          keyExtractor={(item) => item.id}
          initialNumToRender={20}
          maxToRenderPerBatch={12}
          windowSize={9}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.chatContainer}
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
          onEndReached={() => { if (!olderMessagesFailed && !viewingSearchResult) loadOlderMessages(); }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={loadingOlderMessages ? <View style={styles.loadOlderButton}><RoundupLoader size="small" /></View> : olderMessagesFailed ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Retry loading earlier messages"
              onPress={loadOlderMessages}
              style={styles.loadOlderButton}>
              <Text style={styles.loadOlderText}>Try again</Text>
            </TouchableOpacity>
          ) : null}

          ListEmptyComponent={
            conversationInitialLoading ? <ContentSkeleton variant="conversation" count={4} /> : <View style={styles.emptyMessages}>
              {!conversationLoadFailed && <NearbyEmptyCat activity="message" compact />}
              <Text style={styles.emptyMessagesText}>
                {conversationLoadFailed ? 'Could not load this conversation' : 'No messages yet'}
              </Text>
              {conversationLoadFailed && (
                <TouchableOpacity onPress={() => loadConversation().catch(() => setConversationLoadFailed(true))}>
                  <Text style={styles.emptyMessagesRetry}>Try again</Text>
                </TouchableOpacity>
              )}
            </View>
          }

          renderItem={({ item }) => {

            if (item.type === 'date') {

              return (

                <View style={styles.dateContainer}>

                  <Text style={styles.dateText}>
                    {item.text}
                  </Text>

                </View>

              );

            }

            const hasAttachment = Boolean(item.image || item.mediaGroup?.length || item.sharedVideoUrl || item.deviceVideoUrl || item.audioUrl || item.sharedPostId || item.sharedProfileId);
            const replyTarget = item.replyToId ? messageById.get(item.replyToId) : undefined;
            const itemReactions = messageReactions[item.id] || [];
            const reactionEmojis = [...new Set(itemReactions.map(reaction => reaction.emoji))];
            const showDeliveryStatus = item.id === lastOutgoingMessageId && item.status !== 'sending';
            const messageMeta = (
              <View style={styles.messageMeta}>
                <Text style={styles.time}>{item.time}</Text>
                {showDeliveryStatus && (
                  <Text style={[
                    styles.deliveryStatus,
                    item.status === 'sent' && { color: theme.dark ? '#FACC15' : '#927000' },
                    item.status === 'delivered' && { color: theme.dark ? '#4ADE80' : '#16803C' },
                    item.status === 'read' && { color: theme.dark ? '#60A5FA' : '#2563EB' },
                    item.status === 'failed' && styles.retryText,
                  ]}>
                    {item.status === 'read' ? 'Seen' : item.status === 'delivered' ? 'Received' : item.status === 'sent' ? 'Sent' : 'Failed · Tap to retry'}
                  </Text>
                )}
              </View>
            );

            return (

              <View
                style={[
                  styles.messageRow,
                  reactionEmojis.length > 0 && styles.reactedMessageRow,

                  item.sender === 'me'
                    ? styles.myRow
                    : styles.otherRow,
                ]}>
                <SwipeReplyBubble
                  disabled={item.id.startsWith('local-') || Boolean(selectedMessageIds.size)}
                  onReply={() => startReplyTo(item)}>
                <TouchableOpacity
                  ref={node => { bubbleRefs.current[item.id] = node; }}
                  activeOpacity={item.status === 'failed' ? 0.78 : 1}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  disabled={item.id.startsWith('local-') && item.status !== 'failed' && !selectedMessageIds.size}
                  accessibilityRole="button"
                  accessibilityLabel={selectedMessageIds.size ? (selectedMessageIds.has(item.id) ? 'Deselect message' : 'Select message') : item.status === 'failed' ? 'Retry sending message' : 'Message options'}
                  accessibilityHint="Long press for message options"
                  onPress={() => {
                    if (selectedMessageIds.size) toggleMessageSelection(item.id);
                    else if (item.status === 'failed') {
                      if (item.pendingMediaGroup) deliverMediaGroup(item.pendingMediaGroup, item.id, item.replyToId);
                      else if (item.pendingMedia) deliverMedia(item.pendingMedia, item.id, item.replyToId);
                      else deliverMessage(item.text, item.id, item.replyToId);
                    }
                  }}
                  onLongPress={event => showMessageOptions(item, event)}
                  delayLongPress={350}
                  style={[
                    styles.bubble,

                    item.sender === 'me'
                      ? styles.myBubble
                      : styles.otherBubble,
                    selectedMessageIds.has(item.id) && styles.selectedBubble,
                    highlightedMessageId === item.id && styles.highlightedBubble,
                ]}>

                  {item.replyToId && (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel="Jump to original message"
                      onPress={() => jumpToMessage(item.replyToId as string)}
                      style={styles.replyPreview}>
                      <Text style={styles.replyPreviewAuthor}>{replyTarget?.sender === 'me' ? 'You' : recipient.name || 'Message'}</Text>
                      <Text numberOfLines={1} style={styles.replyPreviewText}>{messageSummary(replyTarget)}</Text>
                    </TouchableOpacity>
                  )}

                  {hasAttachment ? (
                    Boolean(item.text) && <Text style={styles.messageText}>{item.text}</Text>
                  ) : (
                    <Text style={styles.messageText}>{item.text}</Text>
                  )}

                  {item.image && !item.sharedPostId && (
                    <TouchableOpacity
                      onLongPress={event => showMessageOptions(item, event)}
                      delayLongPress={350}
                      accessibilityRole="button"
                      accessibilityLabel="Open shared photo"
                      activeOpacity={0.9}
                      onPress={() => selectedMessageIds.size
                        ? toggleMessageSelection(item.id)
                        : navigation.navigate('ImageViewer', {
                          images: chatImageUrls,
                          initialIndex: chatImageUrls.indexOf(item.image || ''),
                          username: recipient.name,
                          time: item.time,
                        })}>
                      <Image
                        source={{
                          uri: item.image,
                          headers: getAppwriteFileIdFromViewUrl(item.image) ? appwriteMediaHeaders : undefined,
                        }}
                        style={styles.messageImage}
                      />
                    </TouchableOpacity>
                  )}

                  {item.mediaGroup && item.mediaGroup.length > 0 && (
                    <View style={[styles.mediaCollage, { height: Math.ceil(item.mediaGroup.length / 2) * 106 }]}>
                      {item.mediaGroup.map((media: ChatMediaItem, mediaIndex: number) => (
                        <TouchableOpacity
                          key={`${media.uri}-${mediaIndex}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Open attachment ${mediaIndex + 1} of ${item.mediaGroup?.length}`}
                          style={styles.mediaCollageCell}
                          onPress={() => {
                            if (selectedMessageIds.size) { toggleMessageSelection(item.id); return; }
                            if (media.isVideo) navigation.navigate('VideoViewer', { video: media.uri, title: 'Shared video' });
                            else navigation.navigate('ImageViewer', {
                              images: item.mediaGroup?.filter((entry: ChatMediaItem) => !entry.isVideo).map((entry: ChatMediaItem) => entry.uri),
                              initialIndex: item.mediaGroup?.filter((entry: ChatMediaItem) => !entry.isVideo).findIndex((entry: ChatMediaItem) => entry.uri === media.uri),
                              username: recipient.name,
                              time: item.time,
                            });
                          }}>
                          {media.isVideo
                            ? <View style={styles.mediaCollageVideo}><Play size={25} color="#FFFFFF" fill="#FFFFFF" /></View>
                            : <Image source={{ uri: media.uri, headers: getAppwriteFileIdFromViewUrl(media.uri) ? appwriteMediaHeaders : undefined }} style={styles.mediaCollageImage} />}
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}

                  {item.sharedVideoUrl && !item.sharedPostId && (
                    <TouchableOpacity
                      onLongPress={event => showMessageOptions(item, event)}
                      delayLongPress={350}
                      accessibilityRole="button"
                      accessibilityLabel="Play shared video"
                      activeOpacity={0.88}
                      onPress={() => selectedMessageIds.size
                        ? toggleMessageSelection(item.id)
                        : navigation.navigate('VideoViewer', { video: item.sharedVideoUrl, title: 'Shared video' })}
                      style={styles.sharedVideoCard}>
                      <Image
                        source={{ uri: getMuxThumbnailUrl(item.sharedVideoUrl) }}
                        style={styles.sharedVideoThumbnail}
                      />
                      <View style={styles.sharedVideoOverlay}>
                        <View style={styles.sharedVideoPlay}><Play size={16} color="#FFFFFF" fill="#FFFFFF" /></View>
                        <Text style={styles.sharedVideoLabel}>Shared video</Text>
                      </View>
                    </TouchableOpacity>
                  )}

                  {item.deviceVideoUrl && !item.sharedPostId && (
                    <TouchableOpacity
                      onLongPress={event => showMessageOptions(item, event)}
                      delayLongPress={350}
                      accessibilityRole="button"
                      accessibilityLabel="Play shared video"
                      activeOpacity={0.88}
                      onPress={() => selectedMessageIds.size
                        ? toggleMessageSelection(item.id)
                        : navigation.navigate('VideoViewer', {
                          video: item.deviceVideoUrl,
                          title: 'Shared video',
                        })}
                      style={styles.deviceVideoCard}>
                      <View style={styles.sharedVideoPlay}><Play size={20} color="#FFFFFF" fill="#FFFFFF" /></View>
                      <Text style={styles.sharedVideoLabel}>Video attachment</Text>
                    </TouchableOpacity>
                  )}

                  {item.audioUrl && (
                    <View style={styles.voiceBubble}>
                      <TouchableOpacity
                        onLongPress={event => showMessageOptions(item, event)}
                        delayLongPress={350}
                        accessibilityRole="button"
                        accessibilityLabel={playingVoice?.id === item.id ? 'Pause voice message' : 'Play voice message'}
                        onPress={() => selectedMessageIds.size
                          ? toggleMessageSelection(item.id)
                          : playVoiceMessage(item)}>
                        {playingVoice?.id === item.id
                          ? <Pause size={19} color={palette.onSurface} fill={palette.onSurface} />
                          : <Play size={19} color={palette.onSurface} fill={palette.onSurface} />}
                      </TouchableOpacity>
                      <View style={styles.voiceProgressColumn}>
                        <MaterialWaveProgress
                          color={palette.onSurface}
                          isPlaying={playingVoice?.id === item.id}
                          position={playingVoice?.id === item.id ? voicePosition : 0}
                          duration={playingVoice?.id === item.id && voiceDurationSeconds > 0 ? voiceDurationSeconds : item.audioDuration || 0}
                          progressAnimationMs={500}
                          trackColor={palette.outlineVariant}
                        />
                        <View style={styles.voiceTimeRow}>
                          <Text style={styles.voiceDuration}>{formatVoiceDuration(playingVoice?.id === item.id ? voicePosition : 0)}</Text>
                          <Text style={styles.voiceDuration}>{formatVoiceDuration(playingVoice?.id === item.id && voiceDurationSeconds > 0 ? voiceDurationSeconds : item.audioDuration || 0)}</Text>
                        </View>
                      </View>
                    </View>
                  )}

                  {item.sharedProfileId && <SharedProfileMessageCard
                    userId={item.sharedProfileId}
                    onOpen={() => navigation.navigate('OtherUserProfile', { uid: item.sharedProfileId })}
                    onLongPress={event => showMessageOptions(item, event)}
                  />}
                  {item.sharedPostId && (
                    <SharedPostMessageCard
                      appwriteMediaHeaders={appwriteMediaHeaders}
                      mine={item.sender === 'me'}
                      onLongPress={event => showMessageOptions(item, event)}
                      onOpenPost={post => {
                        if (!getPostMediaUrls(post).length) {
                          navigation.navigate('BriefPost', { postId: post.$id });
                          return;
                        }
                        if (isStandaloneVideoPost(post)) {
                          navigation.navigate('HomeVideoViewer', { focusPostId: post.$id });
                          return;
                        }
                        navigation.navigate('SharedPost', { postId: post.$id, userId: post.authorId, focusedOnly: true });
                      }}
                      onSelect={selectedMessageIds.size ? () => toggleMessageSelection(item.id) : undefined}
                      postId={item.sharedPostId}
                    />
                  )}

                </TouchableOpacity>
                </SwipeReplyBubble>

                {reactionEmojis.length > 0 && (
                  <View style={[styles.messageReactionRow, item.sender === 'me' ? styles.myMessageReactionRow : styles.otherMessageReactionRow]}>
                    {reactionEmojis.map(emoji => (
                      <TouchableOpacity
                        key={emoji}
                        accessibilityRole="button"
                        accessibilityLabel={`React with ${emoji}`}
                        onPress={() => reactToMessage(item, emoji)}
                        style={[styles.messageReactionChip, itemReactions.some(reaction => reaction.userId === currentUserId && reaction.emoji === emoji) && styles.myMessageReactionChip]}>
                        <Text style={styles.messageReactionText}>{emoji}{itemReactions.filter(reaction => reaction.emoji === emoji).length > 1 ? ` ${itemReactions.filter(reaction => reaction.emoji === emoji).length}` : ''}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {messageMeta}

              </View>

            );

          }}
        />
        {viewingSearchResult && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Jump to latest messages" onPress={returnToLatest} style={styles.jumpToLatest}>
          <Text style={styles.jumpToLatestText}>Jump to latest messages</Text>
        </TouchableOpacity>}
        {recipientTyping && !viewingSearchResult && <View pointerEvents="none" style={{ paddingHorizontal: 14 }}><TypingBubble /></View>}
        {canCompose && !isDeletedRecipient && !viewingSearchResult && emojiTrayOpen && !recording && (
          <View style={[styles.emojiTray, { height: keyboardVisible ? 160 : Math.min(height * 0.41, 340) }]}>
            <EmojiPickerPanel onSelect={insertEmoji} onSearchFocusChange={focused => { emojiSearchFocusedRef.current = focused; }} />
          </View>
        )}

        {canCompose && !isDeletedRecipient && !viewingSearchResult && replyingTo && !recording && (
          <View style={styles.replyComposerBanner}>
            <View style={styles.replyComposerText}>
              <Text style={styles.replyPreviewAuthor}>Replying to {replyingTo.sender === 'me' ? 'yourself' : recipient.name || 'message'}</Text>
              <Text numberOfLines={1} style={styles.replyPreviewText}>{messageSummary(replyingTo)}</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel reply" onPress={() => setReplyingTo(null)}>
              <X size={18} color={palette.onSurfaceVariant} />
            </TouchableOpacity>
          </View>
        )}

        {!viewingSearchResult && (isDeletedRecipient
          ? <View style={styles.inputContainer}><Text style={styles.recordingText}>This account has been deleted</Text></View>
          : isMessageRequest ? <ChatRequestControls
            busy={requestActionBusy || !conversationId}
            onAccept={() => { handleRequestAction('accept').catch(() => undefined); }}
            onBlock={() => { handleRequestAction('block').catch(() => undefined); }}
            onProfile={() => navigation.navigate('OtherUserProfile', { uid: recipientId })}
          />
          : <View style={styles.inputContainer} testID="message-composer">
          {recording ? <>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel voice recording" onPress={() => finishVoiceRecording(false)} style={styles.attachmentButton}>
              <X size={21} color={palette.error} />
            </TouchableOpacity>
            <View style={styles.recordingContent}>
              <View style={styles.recordingDot} />
              <Text style={styles.recordingText}>{voiceSlideCancelled ? 'Release to cancel' : `Recording ${formatVoiceDuration(recordSeconds)}`}</Text>
              <Text style={styles.recordingLimit}>{voiceSlideCancelled ? '' : '← Slide to cancel'}</Text>
            </View>
          </> : <>

          <TouchableOpacity
            style={styles.attachmentButton}
            disabled={!canCompose || uploadingImage}
            accessibilityRole="button"
            accessibilityLabel={uploadingImage ? 'Uploading media' : 'Attach a photo or video'}
            accessibilityState={{ busy: uploadingImage, disabled: !canCompose || uploadingImage }}
            onPress={() => setMediaPickerVisible(true)}>
            <Paperclip size={21} color={uploadingImage ? palette.outline : palette.onSurfaceVariant} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.attachmentButton}
            accessibilityRole="button"
            accessibilityLabel={emojiTrayOpen ? 'Close emoji picker' : 'Open emoji picker'}
            disabled={!canCompose}
            onPress={() => {
              if (!emojiTrayOpen) Keyboard.dismiss();
              setEmojiTrayOpen(current => !current);
            }}>
            <Smile size={21} color={palette.onSurfaceVariant} />
          </TouchableOpacity>

          <Pressable accessible={false} testID="message-input-target" style={styles.inputTarget} onPress={() => inputRef.current?.focus()}>
          <TextInput
            ref={inputRef}
            onPressIn={() => inputRef.current?.focus()}
            accessibilityLabel="Message"
            style={styles.input}
            placeholder="Message..."
            placeholderTextColor={palette.onSurfaceVariant}
            value={message}
            selection={messageSelection}
            onSelectionChange={event => {
              const { start, end } = event.nativeEvent.selection;
              setMessageSelection(current => current.start === start && current.end === end ? current : { start, end });
            }}
            maxLength={4000}
            onChangeText={value => {
              setMessage(value);
              const now = Date.now();
              // Presence is intentionally throttled—typing should feel live
              // without creating a write for every single key press.
              if (conversationId && value.trim() && now - lastTypingSentAt.current > 2_500) {
                lastTypingSentAt.current = now;
                setTypingStatus(conversationId).catch(() => undefined);
              }
            }}
            onSubmitEditing={sendMessage}
            onFocus={() => setEmojiTrayOpen(false)}
            multiline
            autoCorrect
            returnKeyType="send"
            submitBehavior="submit"
            textAlignVertical="center"
          />
          </Pressable>

          </>}

          {!recording && message.trim().length > 0 ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Send message"
              disabled={!canCompose}
              accessibilityState={{ disabled: !canCompose }}
              style={styles.sendButton}
              onPress={sendMessage}>
              <Send size={20} color={palette.onPrimary} />
            </TouchableOpacity>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hold to record a voice message"
              accessibilityHint="Release to send, or slide left and release to cancel."
              disabled={!canCompose || uploadingImage}
              delayLongPress={250}
              pressRetentionOffset={{ left: 120, right: 20, top: 20, bottom: 20 }}
              onPressIn={event => {
                voicePressStartXRef.current = event.nativeEvent.pageX;
                voiceSlideCancelledRef.current = false;
                setVoiceSlideCancelled(false);
              }}
              onLongPress={() => handleVoiceHold().catch(() => undefined)}
              onPressMove={handleVoiceSlide}
              onPressOut={handleVoiceRelease}
              style={styles.attachmentButton}>
              <Mic size={21} color={recording && voiceSlideCancelled ? palette.outline : recording ? palette.error : uploadingImage ? palette.outline : palette.onSurfaceVariant} />
            </Pressable>
          )}

        </View>)}

      </SafeAreaView>

    </KeyboardAvoidingView>
    <MediaPickerSheet visible={mediaPickerVisible} maxSelection={Infinity} onClose={() => setMediaPickerVisible(false)} onContinue={acceptChatMedia} onUseSystemPicker={() => openSystemGallery().catch(() => undefined)} />
    <Modal animationType="fade" onRequestClose={() => setPreviewMedia([])} statusBarTranslucent transparent visible={previewMedia.length > 0}>
      <SafeAreaView edges={['top', 'bottom']} style={styles.mediaPreviewScreen}>
        <View style={styles.mediaPreviewHeader}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Discard selected media" onPress={() => setPreviewMedia([])} style={styles.mediaPreviewClose}><X color={palette.onSurface} size={23} /></TouchableOpacity>
          <Text style={styles.mediaPreviewTitle}>{previewMedia.length > 1 ? `${previewMediaIndex + 1} / ${previewMedia.length}` : 'Preview'}</Text>
          <View style={styles.mediaPreviewClose} />
        </View>
        <View style={styles.mediaPreviewStage}>
          {activePreviewMedia && (isVideoAttachment(activePreviewMedia)
            ? <Pressable accessibilityRole="button" accessibilityLabel={previewPlaying ? 'Pause video preview' : 'Play video preview'} onPress={() => setPreviewPlaying(current => !current)} style={styles.mediaPreviewStage}>
                <Video source={{ uri: activePreviewMedia.uri }} paused={!previewPlaying} repeat resizeMode="contain" style={StyleSheet.absoluteFill} />
                {!previewPlaying && <View style={styles.mediaPreviewPlay}><Play color="#FFFFFF" fill="#FFFFFF" size={26} /></View>}
              </Pressable>
            : <Image source={{ uri: activePreviewMedia.uri }} resizeMode="contain" style={styles.mediaPreviewImage} />)}
        </View>
        {previewMedia.length > 1 && <View style={styles.mediaPreviewPager}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous selected media" disabled={previewMediaIndex === 0} onPress={() => { setPreviewPlaying(false); setPreviewMediaIndex(index => index - 1); }} style={styles.mediaPreviewPageButton}><Text style={styles.mediaPreviewPageText}>Previous</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Next selected media" disabled={previewMediaIndex === previewMedia.length - 1} onPress={() => { setPreviewPlaying(false); setPreviewMediaIndex(index => index + 1); }} style={styles.mediaPreviewPageButton}><Text style={styles.mediaPreviewPageText}>Next</Text></TouchableOpacity>
        </View>}
        <View style={styles.mediaPreviewFooter}>
          <Text numberOfLines={1} style={styles.mediaPreviewFileName}>{activePreviewMedia?.fileName || (activePreviewMedia && isVideoAttachment(activePreviewMedia) ? 'Video' : 'Photo')}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send selected media" onPress={() => sendSelectedMedia().catch(() => undefined)} style={styles.mediaPreviewSend}>
            <Text style={styles.mediaPreviewSendText}>{previewMedia.length > 1 ? `Send ${previewMedia.length}` : 'Send'}</Text><Send color={palette.onPrimary} size={19} />
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
    {playingTone && (
      <Video
        key={playingTone.id}
        source={{ uri: playingTone.uri, type: 'audio/wav' }}
        style={styles.tonePlayer}
        pointerEvents="none"
        paused={false}
        volume={1}
        playInBackground={false}
        playWhenInactive={false}
        disableFocus
        ignoreSilentSwitch="obey"
        mixWithOthers="mix"
        onEnd={() => setPlayingTone(current => current?.id === playingTone.id ? null : current)}
        onError={() => setPlayingTone(current => current?.id === playingTone.id ? null : current)}
      />
    )}
    {playingVoice && (
      <Video
        key={playingVoice.id}
        source={{
          uri: playingVoice.uri,
          type: 'mp4',
        }}
        style={styles.tonePlayer}
        pointerEvents="none"
        playInBackground={false}
        playWhenInactive={false}
        progressUpdateInterval={500}
        onLoad={data => setVoiceDurationSeconds(data.duration)}
        onProgress={progress => setVoicePosition(progress.currentTime)}
        onEnd={() => setPlayingVoice(null)}
        onError={() => handleVoicePlaybackError(playingVoice.sourceUri)}
      />
    )}
    <ReportBottomSheet
      visible={Boolean(messageToReport)}
      title="Report message"
      subtitle="Why are you reporting this message?"
      targetType="message"
      onClose={() => setMessageToReport(null)}
      onSubmit={reportMessage}
    />
    <PostOptionsPopover
      actions={messageOptionActions}
      anchor={messageOptions?.anchor ?? null}
      isOwner={messageOptions?.message.sender === 'me'}
      reactions={messageOptions ? messageReactionChoices : undefined}
      onReaction={emoji => { if (messageOptions) reactToMessage(messageOptions.message, emoji); }}
      onAction={handleMessageOption}
      onClose={() => setMessageOptions(null)}
    />
    <ShareBottomSheet
      visible={Boolean(messageToForward)}
      forwardOnly
      forwardText={messageToForward?.sharedPostId || messageToForward?.sharedProfileId ? '' : messageToForward?.text || ''}
      profileId={messageToForward?.sharedProfileId}
      postId={messageToForward?.sharedPostId}
      caption=""
      mediaUrl=""
      onClose={() => setMessageToForward(null)}
    />
    </>

  );
}
const createStyles = (palette: AppearanceColors, isDefault = false) => StyleSheet.create({

  screenRoot: {
    backgroundColor: isDefault ? '#ECECEC' : palette.background,
    flex: 1,
  },
  tonePlayer: { height: 1, left: -2, opacity: 0, position: 'absolute', top: -2, width: 1 },

  container:{
    flex:1,
    backgroundColor: isDefault ? '#ECECEC' : palette.background,
  },
  messageList: { flex: 1, minHeight: 0 },

  chatHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 2,
  },
  headerIdentity: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderRadius: 999,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    maxWidth: '72%',
    minHeight: 50,
    paddingHorizontal: 12,
  },
  headerText: { alignItems: 'center', flexShrink: 1, justifyContent: 'center' },
  headerName: { color: palette.onSurface, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  headerStatus: { color: palette.onSurfaceVariant, fontSize: 10, marginTop: 1, textAlign: 'center' },
  headerStatusOnline: { color: Colors.success },
  selectionHeader: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: palette.surface,
    borderRadius: 28,
    flexDirection: 'row',
    gap: 5,
    marginBottom: 8,
    marginTop: 8,
    minHeight: 56,
    paddingHorizontal: 8,
    width: '92%',
  },
  selectionIconButton: { alignItems: 'center', height: 38, justifyContent: 'center', width: 34 },
  selectionCount: { color: palette.onSurface, flex: 1, fontSize: 13, fontWeight: '700' },
  selectionAction: { alignItems: 'center', flexDirection: 'row', gap: 3, minHeight: 38, paddingHorizontal: 5 },
  selectionActionText: { color: palette.onSurface, fontSize: 12, fontWeight: '700' },

  emptyMessages: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 32,
  },

  emptyMessagesText: {
    color: palette.onSurfaceVariant,
    fontSize: 14,
    fontWeight: '700',
  },

  emptyMessagesRetry: {
    color: palette.primary,
    fontSize: 14,
    fontWeight: '800',
    marginTop: 10,
  },

  loadOlderButton: {
    alignItems: 'center',
    alignSelf: 'center',
    minHeight: 36,
    justifyContent: 'center',
    marginBottom: 16,
    paddingHorizontal: 18,
  },

  loadOlderText: {
    color: palette.onSurfaceVariant,
    fontSize: 13,
    fontWeight: '700',
  },

  chatContainer:{
    flexGrow:1,
    paddingHorizontal:14,
    paddingTop:18,
    paddingBottom:66,
  },
  jumpToLatest: { alignItems: 'center', alignSelf: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 18, marginBottom: 6, paddingHorizontal: 16, paddingVertical: 9 },
  jumpToLatestText: { color: palette.onSecondaryContainer, fontSize: 12, fontWeight: '700' },

  dateContainer:{
    alignItems:'center',

    marginBottom:20,
  },

  dateText:{
    backgroundColor: palette.elevation.level2,

    color: palette.onSurfaceVariant,

    paddingHorizontal:14,
    paddingVertical:5,

    borderRadius:15,

    fontSize:12,

    fontWeight:'600',
  },

  messageRow:{
    marginBottom:6,
  },
  reactedMessageRow: { marginBottom: 12 },

  myRow:{
    alignItems:'flex-end',
  },

  otherRow:{
    alignItems:'flex-start',
  },

  bubble:{
    maxWidth:'100%',

    borderRadius:20,

    paddingHorizontal:11,
    paddingVertical:10,
    minHeight:48,
    minWidth:48,
  },

  myBubble:{
    backgroundColor: palette.chatOutgoing,

    borderTopRightRadius:5,
  },

  otherBubble:{
    backgroundColor: isDefault ? '#FFFFFF' : palette.chatIncoming,

    borderTopLeftRadius:5,
  },
  selectedBubble: { borderColor: palette.onSurface, borderWidth: 1 },
  highlightedBubble: { borderColor: palette.onSurface, borderWidth: 2 },
  replyPreview: { borderLeftColor: palette.onSurfaceVariant, borderLeftWidth: 3, marginBottom: 7, paddingLeft: 8, paddingVertical: 2 },
  replyPreviewAuthor: { color: palette.onSurface, fontSize: 12, fontWeight: '800' },
  replyPreviewText: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },
  replyComposerBanner: { alignItems: 'center', backgroundColor: palette.elevation.level2, borderLeftColor: palette.onSurface, borderLeftWidth: 3, flexDirection: 'row', marginHorizontal: 14, paddingHorizontal: 11, paddingVertical: 7 },
  replyComposerText: { flex: 1, marginRight: 10 },
  messageReactionRow: { flexDirection: 'row', marginTop: -7, zIndex: 2 },
  myMessageReactionRow: { alignSelf: 'flex-end', marginRight: 9 },
  otherMessageReactionRow: { alignSelf: 'flex-start', marginLeft: 9 },
  messageReactionChip: { backgroundColor: palette.elevation.level3, borderColor: palette.outlineVariant, borderRadius: 13, borderWidth: 1, marginRight: 3, paddingHorizontal: 6, paddingVertical: 2 },
  myMessageReactionChip: { borderColor: palette.onSurfaceVariant },
  messageReactionText: { fontSize: 13 },

  messageText:{
    color:palette.onSurface,
    fontSize:15,

    lineHeight:21,
  },

  retryText: { color: palette.error, fontWeight: '700' },

  messageImage: {
    borderRadius: 14,
    height: 190,
    marginTop: 4,
    width: 190,
  },
  mediaCollage: { borderRadius: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 2, marginTop: 4, overflow: 'hidden', width: 210 },
  mediaCollageCell: { backgroundColor: palette.surfaceVariant, height: 104, overflow: 'hidden', width: 104 },
  mediaCollageImage: { height: '100%', width: '100%' },
  mediaCollageVideo: { alignItems: 'center', backgroundColor: '#17171B', flex: 1, justifyContent: 'center' },
  voiceBubble: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    minHeight: 50,
    width: 205,
  },
  voiceProgressColumn: { flex: 1 },
  voiceTimeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -1 },
  voiceDuration: { color: palette.onSurfaceVariant, fontSize: 10, fontWeight: '600' },

  sharedVideoCard: {
    borderRadius: 14,
    height: 118,
    marginTop: 7,
    overflow: 'hidden',
    width: 190,
  },

  deviceVideoCard: {
    alignItems: 'center',
    backgroundColor: palette.primary,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 9,
    marginTop: 7,
    padding: 12,
    width: 190,
  },

  sharedVideoThumbnail: {
    height: '100%',
    width: '100%',
  },

  sharedVideoOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.24)',
    bottom: 0,
    flexDirection: 'row',
    gap: 7,
    left: 0,
    padding: 9,
    position: 'absolute',
    right: 0,
  },

  sharedVideoPlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderRadius: 15,
    height: 30,
    justifyContent: 'center',
    width: 30,
  },

  sharedVideoLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },

  sharedPostCard: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 9,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },

  sharedPostCardMine: {
    backgroundColor: palette.surface,
    borderColor: palette.outlineVariant,
    borderWidth: StyleSheet.hairlineWidth,
  },

  sharedPostCardOther: { backgroundColor: palette.elevation.level2 },
  sharedPostLabel: { fontSize: 13, fontWeight: '800' },
  sharedPostLabelMine: { color: palette.onSurface },
  sharedPostLabelOther: { color: palette.onSurface },
  sharedPostPreview: {
    borderRadius: 14,
    marginTop: 7,
    overflow: 'hidden',
    width: 230,
  },
  sharedPostMediaWrap: { backgroundColor: palette.elevation.level2, width: '100%' },
  sharedPostThumbnail: { height: '100%', width: '100%' },
  sharedPostPlayOverlay: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.12)',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  sharedPostPreviewHeader: { paddingHorizontal: 11, paddingVertical: 9 },
  sharedPostPreviewHeaderOverlay: { left: 0, position: 'absolute', right: 0, top: 0 },
  sharedPostPreviewUsername: { color: palette.onSurface, fontSize: 13, fontWeight: '700' },
  sharedPostPreviewUsernameOverlay: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  sharedBriefPreview: { paddingBottom: 14, paddingHorizontal: 11 },
  sharedBriefTitle: { color: palette.onSurface, fontSize: 15, fontWeight: '700', marginBottom: 4 },
  sharedBriefBody: { color: palette.onSurface, fontSize: 13, lineHeight: 19 },

  messageMeta: { alignItems: 'center', flexDirection: 'row', gap: 5, marginTop: 3, paddingHorizontal: 4 },
  deliveryStatus: { color: palette.onSurfaceVariant, fontSize: 11, lineHeight: 14 },
  time: { color: palette.onSurfaceVariant, fontSize: 11, lineHeight: 14 },

  inputContainer:{
    flexDirection:'row',
    alignItems:'center',
    backgroundColor:palette.elevation.level1,
    borderRadius:28,
    marginHorizontal:12,
    marginBottom:8,
    paddingHorizontal:9,
    paddingVertical:6,
  },
  recordingContent: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 7, paddingHorizontal: 9 },
  recordingDot: { backgroundColor: palette.error, borderRadius: 5, height: 9, width: 9 },
  recordingText: { color: palette.onSurface, fontSize: 14, fontWeight: '700' },
  recordingLimit: { color: palette.onSurfaceVariant, fontSize: 11, marginLeft: 'auto' },
  emojiTray: { backgroundColor: palette.elevation.level1, marginBottom: 5 },

  inputTarget: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  input:{
    flex:1,

    minHeight:36,
    maxHeight:110,

    marginHorizontal:8,

    backgroundColor:palette.elevation.level2,

    borderRadius:18,

    paddingHorizontal:14,
    paddingVertical:7,

    fontSize:15,

    color:palette.onSurface,
  },

  sendButton:{
    width:38,
    height:38,

    borderRadius:19,

    backgroundColor:palette.primary,

    justifyContent:'center',
    alignItems:'center',
  },

  attachmentButton: {
    alignItems: 'center',
    height: 38,
    justifyContent: 'center',
    width: 34,
  },

  mediaPreviewScreen: { backgroundColor: palette.background, flex: 1 },
  mediaPreviewHeader: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 12 },
  mediaPreviewClose: { alignItems: 'center', height: 38, justifyContent: 'center', width: 38 },
  mediaPreviewTitle: { color: palette.onSurface, fontSize: 18, fontWeight: '700' },
  mediaPreviewStage: { alignItems: 'center', flex: 1, justifyContent: 'center', overflow: 'hidden' },
  mediaPreviewImage: { height: '100%', width: '100%' },
  mediaPreviewPlay: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 35, height: 70, justifyContent: 'center', width: 70 },
  mediaPreviewFooter: { alignItems: 'center', flexDirection: 'row', gap: 12, paddingHorizontal: 20, paddingVertical: 16 },
  mediaPreviewFileName: { color: palette.onSurfaceVariant, flex: 1, fontSize: 14 },
  mediaPreviewPager: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20 },
  mediaPreviewPageButton: { paddingHorizontal: 12, paddingVertical: 9 },
  mediaPreviewPageText: { color: palette.primary, fontSize: 14, fontWeight: '600' },
  mediaPreviewSend: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 22, flexDirection: 'row', gap: 9, justifyContent: 'center', minHeight: 44, paddingHorizontal: 18 },
  mediaPreviewSendText: { color: palette.onPrimary, fontSize: 15, fontWeight: '700' },

});
