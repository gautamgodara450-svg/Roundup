import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, ScrollView, Share, StyleSheet, Pressable, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';
import BottomSheet, {
  BottomSheetFooter,
  BottomSheetTextInput,
  type BottomSheetFooterProps,
} from '@gorhom/bottom-sheet';
import Clipboard from '@react-native-clipboard/clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Check, Copy, Search, Send, Share2, X } from 'lucide-react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import useReducedMotion from '../hooks/useReducedMotion';

import RoundupLoader from './RoundupLoader';
import NearbyEmptyCat from './NearbyEmptyCat';
import CircularAvatar from './CircularAvatar';
import ShareAppIcon from './ShareAppIcon';
import { EXTERNAL_SHARE_APPS, shareLinkToApp, type ExternalShareApp } from '../services/externalSharing';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { getPostById, isStandaloneVideoPost, listConversationsPage, recordPostShare, sendDirectMessage } from '../services/appwriteContent';
import { listSocialConnectionsPage, loadProfileIdentitiesForUsers, searchProfiles, type AppwriteProfileRow } from '../services/appwriteSocial';
import { listBlockedUserIds } from '../services/appwriteSafety';
import { subscribeToProfileRows } from '../services/appwriteRealtime';
import { createAppwriteId } from '../services/appwrite';
import { createSharedPostMessage, sharedPostDeepLink } from '../utils/postSharing';
import { createSharedProfileMessage, sharedProfileDeepLink } from '../utils/profileSharing';

type Props = {
  visible: boolean;
  postId?: string;
  profileId?: string;
  caption: string;
  mediaUrl: string;
  forwardText?: string;
  forwardOnly?: boolean;
  isVideo?: boolean;
  onClose: () => void;
  onShared?: (postId: string, increment: number) => void;
};

type Recipient = AppwriteProfileRow & { id: string; label: string };

const toRecipient = (profile: AppwriteProfileRow): Recipient => ({
  ...profile,
  id: profile.$id,
  label: profile.username || profile.name || 'Roundup member',
});

// The footer position accounts for the current snap point and the keyboard.
// Use that same boundary for the list viewport, not the tallest sheet height.
function ShareFooter({ animatedFooterPosition, contentHeight, children }: BottomSheetFooterProps & {
  contentHeight: SharedValue<number>;
  children: React.ReactNode;
}) {
  useAnimatedReaction(
    () => animatedFooterPosition.value,
    position => { contentHeight.value = Math.max(0, position); },
    [animatedFooterPosition, contentHeight],
  );
  return <BottomSheetFooter animatedFooterPosition={animatedFooterPosition}>{children}</BottomSheetFooter>;
}

export default function ShareBottomSheet({
  visible,
  postId,
  profileId,
  caption,
  mediaUrl,
  forwardText = '',
  forwardOnly = false,
  isVideo = false,
  onClose,
  onShared,
}: Props) {
  const { theme, paletteId } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette, paletteId === 'white' && !theme.dark), [palette, paletteId, theme.dark]);
  const [recentRecipients, setRecentRecipients] = useState<Recipient[]>([]);
  const [searchResults, setSearchResults] = useState<Recipient[]>([]);
  const [search, setSearch] = useState('');
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [recentLoadFailed, setRecentLoadFailed] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<Set<string>>(new Set());
  const [selectedRecipients, setSelectedRecipients] = useState<Recipient[]>([]);
  const [sending, setSending] = useState(false);
  const [systemSharing, setSystemSharing] = useState(false);
  const [copied, setCopied] = useState(false);
  const reduceMotion = useReducedMotion();
  const sheetAnimationConfigs = useMemo(() => ({
    duration: 180,
    easing: Easing.out(Easing.cubic),
    reduceMotion: reduceMotion ? ReduceMotion.Always : ReduceMotion.System,
  }), [reduceMotion]);
  const insets = useSafeAreaInsets();
  const snapPoints = useMemo(() => ['58%', '100%'], []);
  const sheetRef = useRef<BottomSheet>(null);
  const searchInputRef = useRef<React.ComponentRef<typeof BottomSheetTextInput>>(null);
  const dismissingRef = useRef(false);
  const shareRecordedRef = useRef(false);
  const reportedShareIncrementRef = useRef(0);
  const chatShareRequestIdsRef = useRef(new Map<string, string>());
  const chatSendLockRef = useRef(false);
  const systemShareLockRef = useRef(false);
  const copyLinkLockRef = useRef(false);
  const copiedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recentLoadGeneration = useRef(0);
  const shareOwnerIdRef = useRef('');
  const sheetDragY = useSharedValue(0);
  const sheetIndex = useSharedValue(0);
  const listAtTop = useSharedValue(true);
  const listTouchActive = useSharedValue(false);
  const contentHeight = useSharedValue(0);
  const contentHeightStyle = useAnimatedStyle(() => ({ height: contentHeight.value }));
  const dragStartedAtTop = useSharedValue(false);
  const sheetFollowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetDragY.value }],
  }));

  useEffect(() => {
    if (!visible) return;
    dismissingRef.current = false;
    shareRecordedRef.current = false;
    reportedShareIncrementRef.current = 0;
    chatShareRequestIdsRef.current.clear();
    chatSendLockRef.current = false;
    systemShareLockRef.current = false;
    copyLinkLockRef.current = false;
    if (copiedResetTimerRef.current) clearTimeout(copiedResetTimerRef.current);
    copiedResetTimerRef.current = null;
    setCopied(false);
    setSystemSharing(false);
    setSelectedRecipientIds(new Set());
    setSelectedRecipients([]);
    sheetDragY.value = 0;
    sheetIndex.value = 0;
    listAtTop.value = true;
    listTouchActive.value = false;
  }, [listAtTop, listTouchActive, sheetDragY, sheetIndex, visible]);

  useEffect(() => () => {
    if (copiedResetTimerRef.current) clearTimeout(copiedResetTimerRef.current);
  }, []);

  const dismiss = useCallback(() => {
    if (sending || dismissingRef.current) return;
    dismissingRef.current = true;
    if (sheetRef.current) sheetRef.current.close();
    else onClose();
  }, [onClose, sending]);

  const expandSheet = useCallback(() => sheetRef.current?.snapToIndex(1), []);
  const collapseSheet = useCallback(() => sheetRef.current?.snapToIndex(0), []);

  const shareGestures = useMemo(() => {
    const sheetPan = Gesture.Pan()
      .enabled(!sending && !systemSharing)
      .activeOffsetY([-10, 10])
      .failOffsetX([-24, 24])
      .onBegin(() => {
        dragStartedAtTop.value = listAtTop.value;
      })
      .onUpdate(event => {
        if (dragStartedAtTop.value && event.translationY > 0) {
          sheetDragY.value = Math.max(0, event.translationY);
        }
      })
      .onEnd(event => {
        const pushedUp = event.translationY < -48
          || (event.translationY < -20 && event.velocityY < -700);
        const pulledDown = event.translationY > 48
          || (event.translationY > 20 && event.velocityY > 700);
        if (pushedUp && sheetIndex.value === 0 && !listTouchActive.value) {
          runOnJS(expandSheet)();
        } else if (dragStartedAtTop.value && pulledDown) {
          if (sheetIndex.value === 1) runOnJS(collapseSheet)();
          else runOnJS(dismiss)();
        }
        // Keep the drag offset during dismissal; resetting it would visibly
        // pull the sheet back up while its own close animation moves down.
        if (!(dragStartedAtTop.value && pulledDown && sheetIndex.value === 0)) {
          sheetDragY.value = withTiming(0, sheetAnimationConfigs);
        }
      })
      .onFinalize((_event, success) => {
        if (!success) {
          sheetDragY.value = withTiming(0, sheetAnimationConfigs);
        }
      });
    const scroll = Gesture.Native().simultaneousWithExternalGesture(sheetPan);
    sheetPan.simultaneousWithExternalGesture(scroll);
    return { sheetPan, scroll };
  }, [collapseSheet, dismiss, dragStartedAtTop, expandSheet, listAtTop, listTouchActive, sheetAnimationConfigs, sending, sheetDragY, sheetIndex, systemSharing]);

  const renderShareHandle = useCallback(() => (
    <View style={styles.sheetChrome}>
      <View accessible={false} style={styles.dragPill} />
    </View>
  ), [styles]);

  const loadRecentRecipients = useCallback(async () => {
    const generation = ++recentLoadGeneration.current;
    setLoadingRecent(true);
    setRecentLoadFailed(false);
    try {
      const user = await getCurrentAppwriteUser();
      shareOwnerIdRef.current = user.$id;
      const [conversationPage, followingPage, hiddenUserIds] = await Promise.all([
        listConversationsPage(user.$id),
        listSocialConnectionsPage(user.$id, 'Following').catch(() => ({ items: [] })),
        listBlockedUserIds(),
      ]);
      const conversations = conversationPage.rows;
      const participantIds = conversations.map(conversation =>
        conversation.participantA === user.$id
          ? conversation.participantB
          : conversation.participantA,
      );
      const { profiles } = await loadProfileIdentitiesForUsers(participantIds);
      const profilesById = new Map(profiles.map(profile => [profile.$id, profile]));
      const recentChatRecipients = participantIds
        .filter(id => !hiddenUserIds.has(id))
        .map(id => profilesById.get(id))
        .filter((profile): profile is AppwriteProfileRow => Boolean(profile))
        .map(toRecipient);
      const suggestedRecipients = followingPage.items
        .filter(profile => profile.$id !== user.$id && !hiddenUserIds.has(profile.$id))
        .map(toRecipient);
      const savedRecentIds = await AsyncStorage.getItem(`roundup:recent-share:${user.$id}`)
        .then(value => {
          const parsed: unknown = JSON.parse(value || '[]');
          return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string').slice(0, 20) : [];
        })
        .catch(() => [] as string[]);
      if (generation !== recentLoadGeneration.current) return;
      const available = new Map([...recentChatRecipients, ...suggestedRecipients].map(item => [item.id, item]));
      setRecentRecipients([
        ...savedRecentIds.flatMap(id => available.get(id) ?? []),
        ...[...available.values()].filter(item => !savedRecentIds.includes(item.id)),
      ]);
    } catch {
      if (generation === recentLoadGeneration.current) {
        setRecentRecipients([]);
        setRecentLoadFailed(true);
      }
    } finally {
      if (generation === recentLoadGeneration.current) setLoadingRecent(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    setSearch('');
    setSearchResults([]);
    loadRecentRecipients();
    return () => { recentLoadGeneration.current += 1; };
  }, [loadRecentRecipients, visible]);

  useEffect(() => {
    const term = search.trim();
    if (!visible || !term) {
      setSearchResults([]);
      setSearching(false);
      setSearchFailed(false);
      return;
    }
    let active = true;
    setSearching(true);
    setSearchFailed(false);
    const timer = setTimeout(() => {
      Promise.all([searchProfiles(term), getCurrentAppwriteUser(), listBlockedUserIds()])
        .then(([profiles, user, hiddenUserIds]) => {
          if (!active) return;
          setSearchResults(profiles
            .filter(profile => profile.$id !== user.$id && !hiddenUserIds.has(profile.$id))
            .map(toRecipient));
        })
        .catch(() => {
          if (active) {
            setSearchResults([]);
            setSearchFailed(true);
          }
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 260);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, searchAttempt, visible]);

  const recipientIds = Array.from(new Set([
    ...recentRecipients.map(recipient => recipient.id),
    ...searchResults.map(recipient => recipient.id),
    ...selectedRecipients.map(recipient => recipient.id),
  ])).sort().join('|');

  useEffect(() => {
    if (!visible || !recipientIds) return;
    return subscribeToProfileRows(recipientIds.split('|'), profile => {
      const mergeProfile = (recipient: Recipient) => recipient.id === profile.$id
        ? toRecipient({ ...recipient, ...profile })
        : recipient;
      setRecentRecipients(current => current.some(item => item.id === profile.$id) ? current.map(mergeProfile) : current);
      setSearchResults(current => current.some(item => item.id === profile.$id) ? current.map(mergeProfile) : current);
      setSelectedRecipients(current => current.some(item => item.id === profile.$id) ? current.map(mergeProfile) : current);
    });
  }, [recipientIds, visible]);

  const sharedPostLabel = 'Shared a post';
  const isVideoPost = isVideo;
  const postDeepLink = postId ? sharedPostDeepLink(postId, isVideoPost) : '';
  // A Roundup post is shared by its stable deep link. Never copy an
  // authenticated Appwrite file URL or short-lived Mux JWT into another app.
  const systemShareMessage = [caption.trim(), mediaUrl].filter(Boolean).join('\n');
  const shareLink = (profileId ? sharedProfileDeepLink(profileId) : '') || postDeepLink || mediaUrl || caption.trim();
  const resolveShareLink = useCallback(async () => {
    if (!postId) return shareLink;
    const post = await getPostById(postId);
    if (!post) throw new Error('Post unavailable');
    return sharedPostDeepLink(postId, isStandaloneVideoPost(post));
  }, [postId, shareLink]);

  const reportSuccessfulShares = useCallback((increment: number) => {
    if (!postId || increment <= 0) return;
    reportedShareIncrementRef.current += increment;
    onShared?.(postId, reportedShareIncrementRef.current);
  }, [onShared, postId]);

  const recordSuccessfulShare = useCallback(async () => {
    if (!postId || shareRecordedRef.current) return;
    const recorded = await recordPostShare(postId).catch(() => false);
    if (!recorded) return;
    shareRecordedRef.current = true;
    reportSuccessfulShares(1);
  }, [postId, reportSuccessfulShares]);

  const toggleRecipient = useCallback((recipient: Recipient) => {
    if (sending) return;
    setSelectedRecipientIds(current => {
      const next = new Set(current);
      if (next.has(recipient.id)) next.delete(recipient.id);
      else next.add(recipient.id);
      return next;
    });
    setSelectedRecipients(current => current.some(item => item.id === recipient.id)
      ? current.filter(item => item.id !== recipient.id)
      : [...current, recipient]);
  }, [sending]);

  const shareToSelectedChats = useCallback(async () => {
    if ((!mediaUrl && !postId && !profileId && !forwardText.trim()) || sending || systemShareLockRef.current || chatSendLockRef.current || !selectedRecipientIds.size) return;
    const recipientIdsToSend = [...selectedRecipientIds];
    chatSendLockRef.current = true;
    setSending(true);
    try {
      const results = await Promise.allSettled(recipientIdsToSend.map(recipientId => sendDirectMessage(
        recipientId,
        profileId ? createSharedProfileMessage(profileId) : postId ? createSharedPostMessage(postId) : forwardText.trim() || sharedPostLabel,
        postId || profileId ? '' : mediaUrl,
        chatShareRequestIdsRef.current.get(recipientId) || (() => {
          const requestId = createAppwriteId('share');
          chatShareRequestIdsRef.current.set(recipientId, requestId);
          return requestId;
        })(),
      )));
      const sentCount = results.filter(result => result.status === 'fulfilled').length;
      const failedCount = results.length - sentCount;
      const uniqueShareRecorded = results.some(result =>
        result.status === 'fulfilled' && result.value?.shareRecorded === true);
      if (uniqueShareRecorded) reportSuccessfulShares(1);
      recipientIdsToSend.forEach((recipientId, index) => {
        if (results[index].status === 'fulfilled') chatShareRequestIdsRef.current.delete(recipientId);
      });
      if (!sentCount) throw new Error('Could not send this post to the selected chats.');
      const successfulIds = recipientIdsToSend.filter((_, index) => results[index].status === 'fulfilled');
      const shareOwnerId = shareOwnerIdRef.current;
      if (shareOwnerId) {
        const key = `roundup:recent-share:${shareOwnerId}`;
        AsyncStorage.getItem(key).then(value => {
          const saved: unknown = JSON.parse(value || '[]');
          const previous = Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
          return AsyncStorage.setItem(key, JSON.stringify([...new Set([...successfulIds, ...previous])].slice(0, 20)));
        }).catch(() => undefined);
      }
      if (failedCount) {
        const failedIds = new Set(recipientIdsToSend.filter((_, index) => results[index].status === 'rejected'));
        setSelectedRecipientIds(failedIds);
        setSelectedRecipients(current => current.filter(recipient => failedIds.has(recipient.id)));
        Alert.alert('Partially shared', `Sent to ${sentCount}. ${failedCount} could not be sent—tap Send to retry.`);
        return;
      }
      onClose();
    } catch (error) {
      Alert.alert('Share failed', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      chatSendLockRef.current = false;
      setSending(false);
    }
  }, [forwardText, mediaUrl, onClose, postId, profileId, reportSuccessfulShares, selectedRecipientIds, sending, sharedPostLabel]);

  const openSystemShare = useCallback(async () => {
    if (systemShareLockRef.current) return;
    systemShareLockRef.current = true;
    setSystemSharing(true);
    try {
      const link = await resolveShareLink();
      const result = await Share.share({ message: postId
        ? ['Check out this post on Roundup', link].join('\n')
        : profileId ? ['Check out this profile on Roundup', link].join('\n') : systemShareMessage });
      if (result.action === Share.sharedAction) await recordSuccessfulShare();
      if (result.action === Share.sharedAction) onClose();
    } catch {
      Alert.alert('Could not open sharing options', 'Please try again.');
    } finally {
      systemShareLockRef.current = false;
      setSystemSharing(false);
    }
  }, [onClose, postId, profileId, recordSuccessfulShare, resolveShareLink, systemShareMessage]);

  const copyShareLink = useCallback(async () => {
    if (!shareLink || copyLinkLockRef.current || sending || systemSharing) return;
    copyLinkLockRef.current = true;
    try {
      Clipboard.setString(await resolveShareLink());
      setCopied(true);
      if (copiedResetTimerRef.current) clearTimeout(copiedResetTimerRef.current);
      copiedResetTimerRef.current = setTimeout(() => {
        setCopied(false);
        copiedResetTimerRef.current = null;
      }, 1800);
      await recordSuccessfulShare();
    } catch {
      Alert.alert('Could not copy link', 'Please try again.');
    } finally {
      copyLinkLockRef.current = false;
    }
  }, [recordSuccessfulShare, resolveShareLink, sending, shareLink, systemSharing]);

  const openAppShare = useCallback(async (app: ExternalShareApp) => {
    if (systemShareLockRef.current || chatSendLockRef.current || sending) return;
    systemShareLockRef.current = true;
    setSystemSharing(true);
    try {
      const link = await resolveShareLink();
      const result = await shareLinkToApp(app, postId || profileId ? link : '', profileId ? 'Check out this profile on Roundup' : postId ? 'Check out this post on Roundup' : systemShareMessage);
      if (result === 'shared') await recordSuccessfulShare();
      if (result !== 'dismissed') onClose();
    } catch {
      Alert.alert('Could not open sharing options', 'Please try again.');
    } finally {
      systemShareLockRef.current = false;
      setSystemSharing(false);
    }
  }, [onClose, postId, profileId, recordSuccessfulShare, resolveShareLink, sending, systemShareMessage]);

  const recipients = search.trim() ? searchResults : recentRecipients;
  const isLoading = search.trim() ? searching : loadingRecent;
  const updateListTop = useAnimatedScrollHandler(event => {
    listAtTop.value = event.contentOffset.y <= 2;
  });
  const selectedSummary = selectedRecipients
    .slice(0, 2)
    .map(item => item.label)
    .join(', ');

  const renderShareFooter = ({ animatedFooterPosition }: BottomSheetFooterProps) => (
    <ShareFooter animatedFooterPosition={animatedFooterPosition} contentHeight={contentHeight}>
      <View testID="share-footer" style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        {!forwardOnly && <ScrollView
          testID="share-external-actions"
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.externalActions}
          contentContainerStyle={styles.externalActionsContent}>
          <TouchableOpacity
            testID="share-copy-link-button"
            accessibilityLabel={copied ? 'Link copied' : 'Copy link'}
            accessibilityRole="button"
            accessibilityState={{ disabled: sending || systemSharing }}
            disabled={sending || systemSharing || !shareLink}
            activeOpacity={0.76}
            style={[styles.externalAction, (sending || systemSharing || !shareLink) && styles.disabledAction]}
            onPress={copyShareLink}>
            <View style={[styles.externalActionIcon, copied && styles.copiedIcon]}>
              {copied
                ? <Check size={20} color={palette.onPrimary} strokeWidth={2.7} />
                : <Copy size={20} color={palette.onSurface} />}
            </View>
          </TouchableOpacity>

          {EXTERNAL_SHARE_APPS.map(app => (
            <TouchableOpacity
              key={app.id}
              testID={`share-app-${app.id}`}
              accessibilityLabel={`Share to ${app.name}`}
              accessibilityRole="button"
              accessibilityState={{ disabled: sending || systemSharing }}
              disabled={sending || systemSharing}
              activeOpacity={0.76}
              style={[styles.externalAction, (sending || systemSharing) && styles.disabledAction]}
              onPress={() => openAppShare(app.id)}>
              <View style={styles.externalActionIcon}>
                <ShareAppIcon app={app.id} color={palette.onSurface} />
              </View>
            </TouchableOpacity>
          ))}

          <TouchableOpacity
            testID="share-native-button"
            accessibilityLabel="Share to another app"
            accessibilityRole="button"
            accessibilityState={{ busy: systemSharing, disabled: sending || systemSharing }}
            disabled={sending || systemSharing}
            activeOpacity={0.76}
            style={[styles.externalAction, (sending || systemSharing) && styles.disabledAction]}
            onPress={openSystemShare}>
            <View style={styles.externalActionIcon}>
              <Share2 size={20} color={palette.onSurface} />
            </View>
          </TouchableOpacity>
        </ScrollView>}
        {selectedRecipientIds.size > 0 && (
          <TouchableOpacity
            testID="share-send-button"
            accessibilityLabel={`${forwardOnly ? 'Forward message' : 'Send post'} to ${selectedRecipientIds.size} selected ${selectedRecipientIds.size === 1 ? 'person' : 'people'}`}
            accessibilityRole="button"
            accessibilityState={{ busy: sending, disabled: sending || systemSharing }}
            disabled={sending || systemSharing}
            activeOpacity={0.82}
            style={styles.sendSelectedButton}
            onPress={shareToSelectedChats}>
            <Send size={18} color={palette.onPrimary} />
            <Text style={styles.sendSelectedText}>{forwardOnly ? 'Forward' : 'Send'} to {selectedRecipientIds.size}</Text>
          </TouchableOpacity>
        )}
      </View>
    </ShareFooter>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      hardwareAccelerated
      statusBarTranslucent
      onRequestClose={dismiss}>
      <GestureHandlerRootView style={styles.modalRoot}>
      <View style={styles.overlay}>
        <TouchableOpacity accessibilityLabel="Close share" accessibilityRole="button" activeOpacity={1} style={StyleSheet.absoluteFill} onPress={dismiss} />
        <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, sheetFollowStyle]}>
        <BottomSheet
          ref={sheetRef}
          index={0}
          snapPoints={snapPoints}
          onChange={index => { sheetIndex.value = index; }}
          topInset={insets.top}
          animateOnMount={!reduceMotion}
          animationConfigs={sheetAnimationConfigs}
          overrideReduceMotion={reduceMotion ? ReduceMotion.Always : ReduceMotion.System}
          enableDynamicSizing={false}
          enableOverDrag={false}
          enablePanDownToClose={!sending}
          enableContentPanningGesture={false}
          handleComponent={renderShareHandle}
          footerComponent={renderShareFooter}
          keyboardBehavior="interactive"
          keyboardBlurBehavior="restore"
          android_keyboardInputMode="adjustResize"
          backgroundStyle={styles.bottomSheetBackground}
          style={styles.bottomSheet}
          onClose={() => {
            dismissingRef.current = false;
            onClose();
          }}>
        <GestureDetector gesture={shareGestures.sheetPan}>
        <Animated.View
          testID="share-sheet-content"
          accessibilityViewIsModal
          onAccessibilityEscape={dismiss}
          style={[styles.sheetContent, contentHeightStyle]}>
          <Pressable accessible={false} style={styles.searchBox} onPress={() => {
            listTouchActive.value = false;
            expandSheet();
            searchInputRef.current?.focus();
          }}>
            <Search size={18} color={palette.onSurfaceVariant} />
            <BottomSheetTextInput
              ref={searchInputRef}
              testID="share-search-input"
              accessibilityLabel="Search people to share with"
              value={search}
              onChangeText={setSearch}
              placeholder="Search people"
              placeholderTextColor={palette.onSurfaceVariant}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onFocus={expandSheet}
              onPressIn={() => searchInputRef.current?.focus()}
              style={styles.searchInput}
            />
            {searching ? <RoundupLoader size="small" /> : search.length ? (
              <TouchableOpacity
                accessibilityLabel="Clear people search"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setSearch('')}>
                <X size={17} color={palette.onSurfaceVariant} />
              </TouchableOpacity>
            ) : null}
          </Pressable>

          {selectedRecipients.length > 0 ? (
            <View style={styles.selectionBar} onTouchStart={() => { listTouchActive.value = false; }}>
              <View style={styles.selectionTextWrap}>
                <Text style={styles.selectionCount}>
                  {selectedRecipients.length} selected
                </Text>
                <Text numberOfLines={1} style={styles.selectionNames}>
                  {selectedSummary}{selectedRecipients.length > 2 ? ` +${selectedRecipients.length - 2}` : ''}
                </Text>
              </View>
              <TouchableOpacity
                accessibilityLabel="Clear selected people"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  setSelectedRecipientIds(new Set());
                  setSelectedRecipients([]);
                }}>
                <Text style={styles.clearSelection}>Clear</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {isLoading ? (
            <View style={styles.loadingRow}>
              <RoundupLoader size="medium" />
            </View>
          ) : recipients.length ? (
            <GestureDetector gesture={shareGestures.scroll}>
            <Animated.FlatList
              testID="share-recipient-list"
              data={recipients}
              horizontal={false}
              style={styles.recipientScroller}
              keyExtractor={item => item.id}
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              onTouchStart={() => { listTouchActive.value = true; }}
              scrollEventThrottle={16}
              onScroll={updateListTop}
              contentContainerStyle={styles.recipientList}
              renderItem={({ item, index }) => (
                <TouchableOpacity
                  accessibilityLabel={`${selectedRecipientIds.has(item.id) ? 'Deselect' : 'Select'} ${item.label}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedRecipientIds.has(item.id), disabled: sending }}
                  disabled={sending}
                  style={[
                    styles.recipient,
                    index === 0 && styles.recipientFirst,
                    index === recipients.length - 1 && styles.recipientLast,
                    selectedRecipientIds.has(item.id) && styles.recipientSelected,
                  ]}
                  onPress={() => toggleRecipient(item)}>
                  <View>
                    <CircularAvatar uri={item.avatarUrl} name={item.name || item.label} />
                  </View>
                  <View style={styles.recipientText}>
                    <Text numberOfLines={1} style={styles.recipientName}>{item.name || item.label}</Text>
                    {item.username && <Text numberOfLines={1} style={styles.recipientSubtext}>@{item.username}</Text>}
                  </View>
                  <View style={[styles.selectionCircle, selectedRecipientIds.has(item.id) && styles.selectionCircleSelected]}>
                    {selectedRecipientIds.has(item.id) && <Check size={13} color={palette.onPrimary} strokeWidth={3} />}
                  </View>
                </TouchableOpacity>
              )}
            />
            </GestureDetector>
          ) : (
            <View style={styles.emptyState} onTouchStart={() => { listTouchActive.value = false; }}>
              {!searchFailed && !recentLoadFailed && <NearbyEmptyCat activity={search.trim() ? 'search' : 'message'} compact />}
              <Text style={styles.emptyText}>
                {search.trim()
                  ? searchFailed
                    ? 'Could not search people. Check your connection and try again.'
                    : 'No people found.'
                  : recentLoadFailed
                    ? 'Could not load people.'
                    : forwardOnly
                      ? 'No recent chats yet. Search for someone to forward this message to.'
                      : 'No recent chats yet. Search for someone to share this post with.'}
              </Text>
              {!search.trim() && recentLoadFailed ? (
                <TouchableOpacity
                  accessibilityLabel="Retry loading people"
                  accessibilityRole="button"
                  onPress={loadRecentRecipients}
                  style={styles.retryButton}>
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              ) : null}
              {search.trim() && searchFailed ? (
                <TouchableOpacity
                  testID="share-search-retry"
                  accessibilityLabel="Retry searching people"
                  accessibilityRole="button"
                  onPress={() => setSearchAttempt(current => current + 1)}
                  style={styles.retryButton}>
                  <Text style={styles.retryText}>Try again</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}

        </Animated.View>
        </GestureDetector>
        </BottomSheet>
        </Animated.View>
      </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const createStyles = (palette: AppearanceColors, isDefault = false) => StyleSheet.create({
  modalRoot: { flex: 1 },
  overlay: { flex: 1, backgroundColor: palette.backdrop, justifyContent: 'flex-end' },
  bottomSheet: { borderTopLeftRadius: 26, borderTopRightRadius: 26, overflow: 'hidden' },
  bottomSheetBackground: { backgroundColor: palette.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  sheetContent: { backgroundColor: palette.surface, overflow: 'hidden', paddingHorizontal: 20, paddingTop: 4 },
  sheetChrome: { alignItems: 'center', backgroundColor: palette.surface, height: 24, justifyContent: 'center' },
  dragPill: { width: 36, height: 4, borderRadius: 2, backgroundColor: palette.onSurfaceVariant, opacity: 0.45 },
  searchBox: { height: 44, flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 9, borderColor: palette.searchOutline, borderRadius: 12, borderWidth: 1, backgroundColor: palette.elevation.level2, paddingHorizontal: 16, marginBottom: 14 },
  searchInput: { flex: 1, color: palette.onSurface, fontSize: 15, paddingVertical: 0 },
  selectionBar: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 16, flexDirection: 'row', marginBottom: 12, minHeight: 46, paddingHorizontal: 13, paddingVertical: 8 },
  selectionTextWrap: { flex: 1, minWidth: 0 },
  selectionCount: { color: palette.onSecondaryContainer, fontSize: 12, fontWeight: '800' },
  selectionNames: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },
  clearSelection: { color: palette.onSecondaryContainer, fontSize: 12, fontWeight: '800', marginLeft: 12 },
  loadingRow: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  recipientList: { paddingBottom: 12 },
  recipientScroller: { flex: 1, minHeight: 0 },
  recipient: { alignItems: 'center', backgroundColor: isDefault ? '#F3F3F3' : palette.surface, borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 12, minHeight: 66, paddingHorizontal: 12, paddingVertical: 8 },
  recipientFirst: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  recipientLast: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18, borderBottomWidth: 0 },
  recipientText: { flex: 1 },
  recipientSelected: { opacity: 1 },
  selectionCircle: { alignItems: 'center', borderColor: palette.outline, borderRadius: 11, borderWidth: 1.5, height: 22, justifyContent: 'center', width: 22 },
  selectionCircleSelected: { backgroundColor: palette.primary, borderColor: palette.primary },
  recipientName: { color: palette.onSurface, fontSize: 16, fontWeight: '700' },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  emptyText: { color: palette.onSurfaceVariant, fontSize: 14, lineHeight: 20 },
  retryButton: { backgroundColor: palette.secondaryContainer, borderRadius: 15, marginTop: 10, paddingHorizontal: 13, paddingVertical: 7 },
  retryText: { color: palette.onSecondaryContainer, fontSize: 12, fontWeight: '800' },
  recipientSubtext: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },
  sendSelectedButton: { alignItems: 'center', backgroundColor: palette.primary, borderRadius: 16, flexDirection: 'row', gap: 8, justifyContent: 'center', marginBottom: 10, minHeight: 46, paddingHorizontal: 16 },
  sendSelectedText: { color: palette.onPrimary, fontSize: 14, fontWeight: '800' },
  footer: { backgroundColor: palette.surface, flexShrink: 0, flexDirection: 'column-reverse', paddingHorizontal: 20 },
  externalActions: { borderTopColor: palette.outlineVariant, borderTopWidth: StyleSheet.hairlineWidth, height: 64, flexGrow: 0, flexShrink: 0 },
  externalActionsContent: { alignItems: 'center', flexGrow: 1, justifyContent: 'space-between', gap: 12, paddingTop: 12, paddingBottom: 2 },
  externalAction: { alignItems: 'center', borderRadius: 24, justifyContent: 'center', height: 48, width: 48 },
  externalActionIcon: { alignItems: 'center', backgroundColor: palette.secondaryContainer, borderRadius: 21, height: 42, justifyContent: 'center', width: 42 },
  copiedIcon: { backgroundColor: palette.primary },
  disabledAction: { opacity: 0.48 },
});
