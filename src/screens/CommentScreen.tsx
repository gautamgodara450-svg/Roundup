import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';

import { View, StyleSheet, TouchableOpacity, Image, FlatList, Alert, Keyboard, Platform, Pressable, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import { Text } from '../components/AppText';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, ReduceMotion, runOnJS, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import BottomSheet, {
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { ArrowLeft, Heart, Pin, SendHorizontal, ThumbsDown, X } from 'lucide-react-native';
import {
  createComment,
  deleteComment,
  getCommentEngagement,
  getCommentsByIds,
  getPostById,
  getPostInteractionSettings,
  listFeedPosts,
  listComments,
  toggleCommentReaction,
  togglePinnedComment,
  updateComment,
  type CommentReaction,
  type CommentRow,
  type PostRow,
} from '../services/appwriteContent';
import { getCachedProfile, loadProfileIdentitiesForUsers, loadSocialData, searchProfiles, type AppwriteProfileRow } from '../services/appwriteSocial';
import { useAppProfile } from '../context/AppDataContext';
import CatAvatar from '../components/CatAvatar';
import { realtimeEqual, subscribeToProfileRows, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import ReportBottomSheet from '../components/ReportBottomSheet';
import RoundupLoader from '../components/RoundupLoader';
import ContentSkeleton from '../components/ContentSkeleton';
import NearbyEmptyCat from '../components/NearbyEmptyCat';
import { submitReport } from '../services/appwriteModeration';
import { roundupUri, routeRoundupUri } from '../navigation/uriRouter';
import PostOptionsPopover, { createPostOptionsAnchor, type PostOptionAction, type PostOptionsAnchor } from '../components/PostOptionsPopover';
import { getCurrentAppwriteUser } from '../services/appwriteAuth';
import { listBlockedUserIds } from '../services/appwriteSafety';
import MentionHashtagText from '../components/MentionHashtagText';
import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
import useReducedMotion from '../hooks/useReducedMotion';
import useInputFocusRecovery from '../hooks/useInputFocusRecovery';
import { splitPostCaption } from '../utils/postText';
import { formatPostTime } from '../utils/postTime';
import { showActionFeedback } from '../utils/actionFeedback';

import {
  buildCommentThreadVisuals,
  commentActionError,
  formatCommentTime,
  threadComments,
  transitionCommentReaction,
  type ThreadedComment,
} from '../utils/commentState';

const THREAD_INDENT = 30;
const THREAD_AVATAR_CENTER = 18;
const REPLY_BATCH_SIZE = 3;
const MAX_PINNED_COMMENTS = 4;

function getPinnedCommentIds(post: Pick<PostRow, 'pinnedCommentId' | 'pinnedCommentIds'>) {
  return [...new Set([
    ...(Array.isArray(post.pinnedCommentIds) ? post.pinnedCommentIds : []),
    post.pinnedCommentId,
  ].filter((value): value is string => Boolean(value)))].slice(0, MAX_PINNED_COMMENTS);
}

type Comment = {
  id: string;
  authorId: string;
  name: string;
  username: string;
  avatar: string;
  comment: string;
  time: string;
  createdAt?: string;
  isOwn: boolean;
  parentId?: string;
  likeCount: number;
  dislikeCount: number;
  reaction?: CommentReaction;
  edited?: boolean;
  likedByAuthor?: boolean;
  status?: 'sending' | 'failed';
  failureMessage?: string;
};

const CommentAvatar = React.memo(function CommentAvatarContent({ name, uri }: { name: string; uri?: string }) {
  const { theme } = useAppearance();
  const styles = useMemo(() => createStyles(theme.colors), [theme.colors]);
  const [failed, setFailed] = useState(false);
  const source = useMemo(() => uri ? { uri, cache: 'force-cache' as const } : undefined, [uri]);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  if (!source || failed) {
    return (
      <View style={styles.avatarFallbackWrap}>
        <CatAvatar seed={name} size={36} />
      </View>
    );
  }

  return <Image source={source} style={styles.avatar} onError={() => setFailed(true)} />;
});

export default function CommentScreen({
  navigation,
  route,
}: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = useMemo(() => createStyles(palette), [palette]);

  const { currentUserId, profile } = useAppProfile();
  const reduceMotion = useReducedMotion();
  const sheetAnimationConfigs = useMemo(() => ({
    duration: 180,
    easing: Easing.out(Easing.cubic),
    reduceMotion: reduceMotion ? ReduceMotion.Always : ReduceMotion.System,
  }), [reduceMotion]);
  const { height, width } = useWindowDimensions();
  const { top: statusBarInset } = useSafeAreaInsets();
  const isBriefPost = route?.name === 'BriefPost';

  const [comments, setComments] = useState<Comment[]>([]);
  const [briefPost, setBriefPost] = useState<PostRow | null>(null);
  const [briefAuthor, setBriefAuthor] = useState<AppwriteProfileRow | undefined>();
  const [commentsEnabled, setCommentsEnabled] = useState<boolean | null>(null);
  const [commentsSettingsFailed, setCommentsSettingsFailed] = useState(false);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [sheetContainerHeight, setSheetContainerHeight] = useState(height);
  const [sheetHandleHeight, setSheetHandleHeight] = useState(34);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const largestSheetContainerHeightRef = useRef(0);
  const keyboardOverlap = Math.max(0, keyboardHeight - Math.max(0, largestSheetContainerHeightRef.current - sheetContainerHeight));
  const snapPoints = useMemo(
    () => isBriefPost
      ? [sheetContainerHeight - Math.max(statusBarInset, 0)]
      : ['58%', Math.max(sheetContainerHeight * 0.58 + 1, sheetContainerHeight - Math.max(statusBarInset + 12, 28))],
    [isBriefPost, sheetContainerHeight, statusBarInset],
  );
  const animatedSheetPosition = useSharedValue(height * 0.42);
  const sheetDragY = useSharedValue(0);
  const listAtTop = useSharedValue(true);
  const handleCommentScroll = useAnimatedScrollHandler(event => {
    listAtTop.value = event.contentOffset.y <= 2;
  });
  const dragStartedAtTop = useSharedValue(false);
  const sheetFollowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: sheetDragY.value }],
  }));
  const sheetContentStyle = useAnimatedStyle(() => ({
    height: Math.max(0, Math.min(
      sheetContainerHeight,
      sheetContainerHeight - animatedSheetPosition.value - sheetHandleHeight - keyboardOverlap,
    )),
  }), [sheetContainerHeight, sheetHandleHeight, keyboardOverlap]);

  useEffect(() => {
    const show = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      event => setKeyboardHeight(Math.max(0, event.endCoordinates?.height ?? 0)),
    );
    const hide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const [text, setText] =
    useState('');

  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [commentsInitialLoading, setCommentsInitialLoading] = useState(true);
  const [commentsLoadFailed, setCommentsLoadFailed] = useState(false);
  const [commentToReport, setCommentToReport] = useState<Comment | null>(null);
  const [commentOptions, setCommentOptions] = useState<{ comment: Comment; anchor: PostOptionsAnchor } | null>(null);
  const [canModerateComments, setCanModerateComments] = useState(false);
  const [pinnedCommentIds, setPinnedCommentIds] = useState<string[]>([]);
  const [mentionResults, setMentionResults] = useState<AppwriteProfileRow[]>([]);
  const [mentionSearching, setMentionSearching] = useState(false);
  const [mentionSearchFailed, setMentionSearchFailed] = useState(false);
  const [mentionSearchAttempt, setMentionSearchAttempt] = useState(0);
  const [recentHashtagCaptions, setRecentHashtagCaptions] = useState<string[]>([]);
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string; username: string; comment: string } | null>(null);
  const [editingComment, setEditingComment] = useState<Comment | null>(null);
  const [settingsReloadKey, setSettingsReloadKey] = useState(0);
  const [visibleReplyCounts, setVisibleReplyCounts] = useState<Map<string, number>>(() => new Map());

  const sheetRef = useRef<BottomSheet>(null);
  const flatListRef = useRef<FlatList<ThreadedComment<Comment>>>(null);
  const inputRef = useRef<NonNullable<React.ElementRef<typeof BottomSheetTextInput>>>(null);
  const dismissCommentInput = useInputFocusRecovery([inputRef], undefined, navigation);
  const commentRequestGeneration = useRef(0);
  const loadingMoreRef = useRef(false);
  const sendTapLockRef = useRef(false);
  const commentDeliveryLocksRef = useRef(new Set<string>());
  const reactionLocksRef = useRef(new Set<string>());
  const pendingDeleteIdsRef = useRef(new Set<string>());
  const pinMutationRef = useRef(false);
  const pinnedLoadAttemptRef = useRef('');
  const selectedCommentRef = useRef<Comment | null>(null);
  const dismissingRef = useRef(false);
  const backdropTouchStartYRef = useRef<number | null>(null);
  const activePostIdRef = useRef(route?.params?.postId as string | undefined);
  activePostIdRef.current = route?.params?.postId;
  const focusCommentId = route?.params?.focusCommentId as string | undefined;
  const focusedScrollKeyRef = useRef('');
  const focusScrollRetryRef = useRef(0);

  const mentionMatch = text.match(/(?:^|\s)@([a-z0-9._]{0,32})$/i);
  const mentionActive = Boolean(mentionMatch);
  const mentionQuery = mentionMatch?.[1]?.toLowerCase() || '';
  const hashtagMatch = text.match(/(?:^|\s)#([a-z0-9_]{0,40})$/i);
  const hashtagActive = Boolean(hashtagMatch);
  const hashtagQuery = hashtagMatch?.[1]?.toLowerCase() || '';
  const hashtagSuggestions = useMemo(() => {
    if (!hashtagMatch) return [];
    const counts = new Map<string, number>();
    [briefPost?.caption || '', ...comments.map(comment => comment.comment), ...recentHashtagCaptions].forEach(value => {
      for (const match of value.matchAll(/(?:^|\s)#([a-z0-9_]{1,40})/gi)) {
        const tag = match[1].toLowerCase();
        if (tag.startsWith(hashtagQuery)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    });
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([tag]) => tag);
  }, [briefPost?.caption, comments, hashtagMatch, hashtagQuery, recentHashtagCaptions]);
  const threadedComments = useMemo(() => {
    const byId = new Map(comments.map(comment => [comment.id, comment]));
    const pinned = pinnedCommentIds
      .map(id => byId.get(id))
      .filter((comment): comment is Comment => Boolean(comment && !comment.parentId));
    const pinnedIds = new Set(pinned.map(comment => comment.id));
    return threadComments([...pinned, ...comments.filter(comment => !pinnedIds.has(comment.id))]);
  }, [comments, pinnedCommentIds]);
  const visibleComments = useMemo(() => {
    const seenReplyCounts = new Map<string, number>();
    return threadedComments.filter(comment => {
      if (comment.threadDepth === 0) return true;
      const count = seenReplyCounts.get(comment.rootId) ?? 0;
      seenReplyCounts.set(comment.rootId, count + 1);
      return count < (visibleReplyCounts.get(comment.rootId) ?? 0);
    });
  }, [threadedComments, visibleReplyCounts]);
  const threadVisuals = useMemo(() => buildCommentThreadVisuals(visibleComments), [visibleComments]);
  const replyControlAfterId = useMemo(() => {
    const lastVisibleReplyByRoot = new Map<string, string>();
    visibleComments.forEach(comment => {
      if (comment.threadDepth > 0) lastVisibleReplyByRoot.set(comment.rootId, comment.id);
    });
    const controls = new Map<string, { rootId: string; remaining: number; type: 'view' | 'more' }>();
    threadedComments.forEach(comment => {
      if (comment.threadDepth !== 0 || comment.replyCount <= 0) return;
      const visibleCount = Math.min(visibleReplyCounts.get(comment.id) ?? 0, comment.replyCount);
      if (visibleCount === 0) {
        controls.set(comment.id, {
          rootId: comment.id,
          remaining: comment.replyCount,
          type: 'view',
        });
        return;
      }
      if (visibleCount >= comment.replyCount) return;
      const lastVisibleId = lastVisibleReplyByRoot.get(comment.id);
      if (lastVisibleId) controls.set(lastVisibleId, {
        rootId: comment.id,
        remaining: comment.replyCount - visibleCount,
        type: 'more',
      });
    });
    return controls;
  }, [threadedComments, visibleComments, visibleReplyCounts]);

  useEffect(() => {
    if (!mentionActive) {
      setMentionResults([]);
      setMentionSearching(false);
      setMentionSearchFailed(false);
      return;
    }
    let active = true;
    setMentionSearching(true);
    setMentionSearchFailed(false);
    const timer = setTimeout(() => {
      Promise.all([mentionQuery ? searchProfiles(mentionQuery) : loadSocialData().then(data => data.profiles), getCurrentAppwriteUser(), listBlockedUserIds()])
        .then(([profiles, currentUser, blockedUserIds]) => {
          if (!active) return;
          setMentionResults(profiles
            .filter(item => item.$id !== currentUser.$id && !blockedUserIds.has(item.$id))
            .slice(0, 5));
        })
        .catch(() => {
          if (active) {
            setMentionResults([]);
            setMentionSearchFailed(true);
          }
        })
        .finally(() => { if (active) setMentionSearching(false); });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mentionActive, mentionQuery, mentionSearchAttempt]);

  useEffect(() => {
    if (!hashtagActive) return;
    let active = true;
    listFeedPosts().then(page => {
      if (active) setRecentHashtagCaptions(page.rows.map(row => row.caption || ''));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [hashtagActive]);

  const insertMention = useCallback((username: string) => {
    setText(current => current.replace(/(^|\s)@[a-z0-9._]{0,32}$/i, `$1@${username.replace(/^@/, '')} `));
    setMentionResults([]);
  }, []);

  const insertHashtag = useCallback((tag: string) => {
    setText(current => current.replace(/(^|\s)#[a-z0-9_]{0,40}$/i, `$1#${tag} `));
  }, []);

  const openMention = useCallback((username: string) => {
    searchProfiles(username).then(results => {
      const normalized = username.toLowerCase();
      const match = results.find(item => (item.username || '').toLowerCase() === normalized);
      if (match) navigation.navigate('OtherUserProfile', { uid: match.$id });
    }).catch(() => undefined);
  }, [navigation]);

  const toCommentItems = useCallback(async (rows: CommentRow[]) => {
    const { currentUser, profiles } = await loadProfileIdentitiesForUsers(rows.map(row => row.authorId));
    const profilesById = new Map(profiles.map(profileRow => [profileRow.$id, profileRow]));
    return rows.map(row => {
      const author = profilesById.get(row.authorId);
      return {
        id: row.$id,
        authorId: row.authorId,
        name: author?.name || 'Roundup member',
        username: author?.username || '',
        avatar: author?.avatarUrl || '',
        comment: row.text,
        time: formatCommentTime(row.$createdAt),
        createdAt: row.$createdAt,
        isOwn: row.authorId === currentUser.$id,
        parentId: row.parentId,
        likeCount: Number(row.likeCount || 0),
        dislikeCount: Number(row.dislikeCount || 0),
        edited: Boolean(row.edited),
        likedByAuthor: Boolean(row.likedByAuthor),
      };
    });
  }, []);

  const includeLoadedAncestors = useCallback(async (rows: CommentRow[]) => {
    const combined = [...rows];
    const knownIds = new Set(combined.map(row => row.$id));
    // Reply depth is intentionally bounded for a predictable request cost.
    // Any deeper loaded replies remain visible as safe orphan roots.
    for (let depth = 0; depth < 8; depth += 1) {
      const missingParentIds = [...new Set(combined
        .map(row => row.parentId)
        .filter((parentId): parentId is string => typeof parentId === 'string' && parentId.length > 0 && !knownIds.has(parentId)))];
      if (!missingParentIds.length) break;
      const parents = await getCommentsByIds(missingParentIds).catch(() => []);
      if (!parents.length) break;
      parents.forEach(parent => {
        if (knownIds.has(parent.$id)) return;
        knownIds.add(parent.$id);
        combined.push(parent);
      });
    }
    return combined;
  }, []);

  const loadComments = useCallback(async (preserveExisting = false) => {
    const postId = route?.params?.postId;
    if (!postId) return;
    const requestGeneration = ++commentRequestGeneration.current;
    const [page, blockedUserIds, focusedRows] = await Promise.all([
      listComments(postId),
      listBlockedUserIds(),
      focusCommentId ? getCommentsByIds([focusCommentId]).catch(() => []) : Promise.resolve([]),
    ]);
    const focused = focusedRows.find(row => row.$id === focusCommentId && row.postId === postId);
    const rowsWithAncestors = await includeLoadedAncestors(focused && !page.rows.some(row => row.$id === focused.$id)
      ? [...page.rows, focused]
      : page.rows);
    const mapped = await toCommentItems(rowsWithAncestors.filter(row => !blockedUserIds.has(row.authorId)));
    const reactions = await getCommentEngagement(mapped.map(item => item.id)).catch(() => []);
    const reactionByComment = new Map(reactions.map(item => [item.commentId, item.reaction]));
    const hydrated = mapped.map(item => ({ ...item, reaction: reactionByComment.get(item.id) }));
    if (
      requestGeneration !== commentRequestGeneration.current ||
      postId !== activePostIdRef.current
    ) return;
    setComments(current => {
      const previousById = new Map(current.map(item => [item.id, item]));
      const refreshed = hydrated.filter(item => !pendingDeleteIdsRef.current.has(item.id)).map(item => {
        const previous = previousById.get(item.id);
        if (!previous) return item;
        return {
          ...item,
          ...(previous.status === 'sending'
            ? { comment: previous.comment, edited: previous.edited, status: previous.status }
            : {}),
          ...(reactionLocksRef.current.has(item.id)
            ? { reaction: previous.reaction, likeCount: previous.likeCount, dislikeCount: previous.dislikeCount, likedByAuthor: previous.likedByAuthor }
            : {}),
        };
      });
      if (!preserveExisting) return refreshed;
      const refreshedIds = new Set(refreshed.map(item => item.id));
      return [...refreshed, ...current.filter(item => !refreshedIds.has(item.id) && !pendingDeleteIdsRef.current.has(item.id))];
    });
    if (!preserveExisting) setNextCursor(page.nextCursor);
    setCommentsLoadFailed(false);
  }, [focusCommentId, includeLoadedAncestors, route?.params?.postId, toCommentItems]);

  useEffect(() => {
    const postId = route?.params?.postId;
    let cancelled = false;
    if (!postId) {
      setBriefPost(null);
      setBriefAuthor(undefined);
      setCanModerateComments(false);
      setPinnedCommentIds([]);
      setCommentsEnabled(false);
      setCommentsSettingsFailed(true);
      return;
    }
    setCanModerateComments(false);
    setBriefPost(null);
    setBriefAuthor(undefined);
    setPinnedCommentIds([]);
    setCommentsEnabled(null);
    setCommentsSettingsFailed(false);
    Promise.all([getPostById(postId), getCurrentAppwriteUser()])
      .then(([post, currentUser]) => {
        if (!cancelled) {
          if (isBriefPost) {
            setBriefPost(post);
            setBriefAuthor(getCachedProfile(post.authorId));
            loadProfileIdentitiesForUsers([post.authorId])
              .then(({ profiles }) => {
                if (!cancelled) setBriefAuthor(profiles.find(item => item.$id === post.authorId));
              })
              .catch(() => undefined);
          }
          setCanModerateComments(post.authorId === currentUser.$id);
          setPinnedCommentIds(getPinnedCommentIds(post));
          setCommentsEnabled(getPostInteractionSettings(post).comments);
          setCommentsSettingsFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCanModerateComments(false);
          setCommentsEnabled(false);
          setCommentsSettingsFailed(true);
        }
      });
    return () => { cancelled = true; };
  }, [isBriefPost, route?.params?.postId, settingsReloadKey]);

  useEffect(() => {
    const postId = route?.params?.postId;
    if (!postId) return;
    return subscribeToTableRowsMatching<PostRow>(
      'posts',
      [realtimeEqual('$id', [postId])],
      (post, events) => {
        if (events?.some(event => event.endsWith('.delete'))) {
          setCommentsEnabled(false);
          setCommentsSettingsFailed(true);
          return;
        }
        setCommentsEnabled(getPostInteractionSettings(post).comments);
        setPinnedCommentIds(getPinnedCommentIds(post));
        setCommentsSettingsFailed(false);
      },
    );
  }, [route?.params?.postId]);

  useEffect(() => {
    const postId = route?.params?.postId;
    const missingPinnedIds = pinnedCommentIds.filter(id => !comments.some(item => item.id === id));
    if (!postId || !missingPinnedIds.length || commentsInitialLoading) return;
    const attemptKey = `${postId}:${missingPinnedIds.join(',')}`;
    if (pinnedLoadAttemptRef.current === attemptKey) return;
    pinnedLoadAttemptRef.current = attemptKey;
    let active = true;
    Promise.all([getCommentsByIds(missingPinnedIds), listBlockedUserIds()])
      .then(async ([rows, blockedIds]) => {
        const validRows = rows.filter(item => missingPinnedIds.includes(item.$id) && item.postId === postId && !item.parentId && !blockedIds.has(item.authorId));
        if (!validRows.length) return;
        const mapped = await toCommentItems(validRows);
        if (!active || activePostIdRef.current !== postId) return;
        setComments(current => {
          const currentIds = new Set(current.map(item => item.id));
          return [...current, ...mapped.filter(item => !currentIds.has(item.id))];
        });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [comments, commentsInitialLoading, pinnedCommentIds, route?.params?.postId, toCommentItems]);

  const loadMoreComments = useCallback(async () => {
    const postId = route?.params?.postId;
    if (!postId || !nextCursor || loadingMoreRef.current) return;
    const cursor = nextCursor;
    const requestGeneration = commentRequestGeneration.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const [page, blockedUserIds] = await Promise.all([
        listComments(postId, cursor),
        listBlockedUserIds(),
      ]);
      const rowsWithAncestors = await includeLoadedAncestors(page.rows);
      const incoming = await toCommentItems(rowsWithAncestors.filter(row => !blockedUserIds.has(row.authorId)));
      const reactions = await getCommentEngagement(incoming.map(item => item.id)).catch(() => []);
      const reactionByComment = new Map(reactions.map(item => [item.commentId, item.reaction]));
      const hydratedIncoming = incoming.map(item => ({
        ...item,
        reaction: reactionByComment.get(item.id),
      }));
      if (
        requestGeneration !== commentRequestGeneration.current ||
        postId !== activePostIdRef.current
      ) return;
      setComments(current => {
        const currentIds = new Set(current.map(item => item.id));
        return [...current, ...hydratedIncoming.filter(item => !currentIds.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    } catch {
      if (
        requestGeneration === commentRequestGeneration.current &&
        postId === activePostIdRef.current
      ) setLoadMoreFailed(true);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [includeLoadedAncestors, nextCursor, route?.params?.postId, toCommentItems]);

  const commentAuthorIds = [...new Set(comments.map(comment => comment.authorId).filter(Boolean))].sort().join('|');
  useEffect(() => {
    if (!commentAuthorIds) return;
    return subscribeToProfileRows(commentAuthorIds.split('|'), profileRow => {
      setComments(current => current.map(comment => comment.authorId === profileRow.$id ? {
        ...comment,
        avatar: profileRow.avatarUrl ?? comment.avatar,
        name: profileRow.name || comment.name,
        username: profileRow.username || comment.username,
      } : comment));
    });
  }, [commentAuthorIds]);

  useEffect(() => {
    const postId = route?.params?.postId;
    if (!postId) return;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeToTableRowsMatching<CommentRow>(
      'comments',
      [realtimeEqual('postId', [postId])],
      (row, events) => {
      if (events?.some(event => event.endsWith('.delete'))) {
        setComments(current => current.filter(item => item.id !== row.$id));
        return;
      }
      if (events?.some(event => event.endsWith('.update'))) {
        setComments(current => current.map(item => item.id === row.$id ? {
          ...item,
          comment: item.status === 'sending' ? item.comment : row.text,
          parentId: row.parentId,
          createdAt: row.$createdAt || item.createdAt,
          likeCount: reactionLocksRef.current.has(item.id) ? item.likeCount : Number(row.likeCount || 0),
          dislikeCount: reactionLocksRef.current.has(item.id) ? item.dislikeCount : Number(row.dislikeCount || 0),
          edited: item.status === 'sending' ? item.edited : Boolean(row.edited),
          likedByAuthor: reactionLocksRef.current.has(item.id) ? item.likedByAuthor : Boolean(row.likedByAuthor),
        } : item));
        return;
      }
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        loadComments(true).catch(() => undefined);
      }, 120);
      },
    );
    return () => {
      unsubscribe();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [loadComments, route?.params?.postId]);

  useEffect(() => {
    let active = true;
    commentRequestGeneration.current += 1;
    loadingMoreRef.current = false;
    setComments([]);
    setReplyingTo(null);
    setEditingComment(null);
    setVisibleReplyCounts(new Map());
    setLoadMoreFailed(false);
    setCommentsInitialLoading(true);
    loadComments().catch(() => {
      if (!active) return;
      setComments([]);
      setCommentsLoadFailed(true);
    }).finally(() => {
      if (active) setCommentsInitialLoading(false);
    });

    return () => { active = false; };
  }, [loadComments]);

  const dismissSheet = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    dismissCommentInput();
    if (sheetRef.current) sheetRef.current.close();
    else navigation.goBack();
  }, [dismissCommentInput, navigation]);

  const commentGestures = useMemo(() => {
    const pullDownToClose = Gesture.Pan()
      .enabled(!isBriefPost)
      .activeOffsetY(10)
      .failOffsetX([-24, 24])
      .onBegin(() => {
        dragStartedAtTop.value = listAtTop.value;
      })
      .onUpdate(event => {
        if (dragStartedAtTop.value) {
          sheetDragY.value = Math.max(0, event.translationY);
        }
      })
      .onEnd(event => {
        const pulledDown = event.translationY > 48 || (event.translationY > 20 && event.velocityY > 700);
        if (dragStartedAtTop.value && pulledDown) {
          runOnJS(dismissSheet)();
        } else {
          sheetDragY.value = withTiming(0, sheetAnimationConfigs);
        }
      })
      .onFinalize((_event, success) => {
        if (!success) {
          sheetDragY.value = withTiming(0, sheetAnimationConfigs);
        }
      });
    const scroll = Gesture.Native().simultaneousWithExternalGesture(pullDownToClose);
    pullDownToClose.simultaneousWithExternalGesture(scroll);
    return { scroll, pullDownToClose };
  }, [dismissSheet, dragStartedAtTop, isBriefPost, listAtTop, sheetAnimationConfigs, sheetDragY]);

  const renderCommentsHandle = useCallback(() => (
    <SafeAreaView
      edges={[]}
      style={styles.sheetChrome}
      accessibilityState={{ expanded: sheetIndex === 1 }}
      onLayout={event => {
        const measuredHeight = event.nativeEvent.layout.height;
        if (measuredHeight > 0) {
          setSheetHandleHeight(current => Math.abs(current - measuredHeight) > 1 ? measuredHeight : current);
        }
      }}>
      <View style={[styles.header, !isBriefPost && styles.commentHandle]}>
        {isBriefPost ? (
          <TouchableOpacity
            accessibilityLabel="Go back"
            accessibilityRole="button"
            onPress={dismissSheet}
            style={styles.briefBackButton}>
            <ArrowLeft color={palette.onSurface} size={21} />
          </TouchableOpacity>
        ) : null}
        {isBriefPost ? <Text accessibilityRole="header" style={styles.title}>Post</Text> : <View accessible={false} style={styles.dragPill} />}
      </View>
    </SafeAreaView>
  ), [dismissSheet, isBriefPost, palette, sheetIndex, styles]);

  const settleSheet = useCallback((nextExpanded: boolean) => {
    sheetRef.current?.snapToIndex(isBriefPost ? 0 : nextExpanded ? 1 : 0);
  }, [isBriefPost]);

  useEffect(() => {
    if (!focusCommentId || commentsInitialLoading) return;
    const focused = threadedComments.find(item => item.id === focusCommentId);
    if (!focused) return;
    if (focused.threadDepth > 0 && !visibleComments.some(item => item.id === focusCommentId)) {
      setVisibleReplyCounts(current => new Map(current).set(focused.rootId, focused.replyCount || Number.MAX_SAFE_INTEGER));
      return;
    }
    const index = visibleComments.findIndex(item => item.id === focusCommentId);
    if (index < 0) return;
    const key = `${route?.params?.postId}:${focusCommentId}`;
    if (focusedScrollKeyRef.current === key) return;
    focusedScrollKeyRef.current = key;
    focusScrollRetryRef.current = 0;
    settleSheet(true);
    const timer = setTimeout(() => flatListRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false }), 180);
    return () => clearTimeout(timer);
  }, [commentsInitialLoading, focusCommentId, route?.params?.postId, settleSheet, threadedComments, visibleComments]);

  const deliverComment = async (
    postId: string,
    commentText: string,
    localId: string,
    parentId?: string,
  ) => {
    if (commentDeliveryLocksRef.current.has(localId)) return;
    commentDeliveryLocksRef.current.add(localId);
    setComments(current => current.map(item => item.id === localId ? {
      ...item,
      failureMessage: undefined,
      status: 'sending',
    } : item));
    try {
      const created = await createComment(postId, commentText, parentId, localId) as CommentRow;
      const createdItem = await toCommentItems([created])
        .then(items => items[0])
        .catch(() => ({
          id: created.$id,
          authorId: created.authorId,
          name: profile.name || 'You',
          username: profile.username || '',
          avatar: profile.avatar,
          comment: commentText,
          time: 'Now',
          createdAt: created.$createdAt,
          isOwn: true,
          parentId,
          likeCount: 0,
          dislikeCount: 0,
          edited: false,
        }))
        .then(item => ({ ...item, parentId: item.parentId || parentId }));
      setComments(current => {
        const withoutServerDuplicate = current.filter(item => item.id !== created.$id);
        return withoutServerDuplicate.map(item => item.id === localId ? createdItem : item);
      });
    } catch (error) {
      setComments(current => current.map(item => item.id === localId ? {
        ...item,
        failureMessage: commentActionError(error, 'Could not send'),
        status: 'failed',
      } : item));
    } finally {
      commentDeliveryLocksRef.current.delete(localId);
    }
  };

  const sendComment = async () => {
    if (!commentsEnabled) return;
    if (sendTapLockRef.current) return;
    const commentText = text.trim();
    if (!commentText) return;
    const postId = route?.params?.postId;
    if (!postId) return;
    sendTapLockRef.current = true;
    if (editingComment) {
      const target = editingComment;
      const previousText = target.comment;
      setText('');
      setEditingComment(null);
      setComments(current => current.map(item => item.id === target.id
        ? { ...item, comment: commentText, edited: true, status: 'sending' }
        : item));
      try {
        await updateComment(target.id, commentText);
        setComments(current => current.map(item => item.id === target.id
          ? { ...item, status: undefined }
          : item));
      } catch (error) {
        setComments(current => current.map(item => item.id === target.id
          ? { ...item, comment: previousText, status: undefined }
          : item));
        setText(commentText);
        setEditingComment(target);
        Alert.alert('Could not edit comment', commentActionError(error, 'Please try again.'));
      } finally {
        sendTapLockRef.current = false;
      }
      return;
    }
    const parentId = replyingTo?.id;
    if (parentId) {
      const parentThread = threadedComments.find(item => item.id === parentId);
      const rootId = parentThread?.rootId ?? parentId;
      const loadedReplyCount = threadedComments.find(item => item.id === rootId)?.replyCount ?? 0;
      setVisibleReplyCounts(current => new Map(current).set(rootId, loadedReplyCount + 1));
    }
    const localId = `local-${Date.now()}`;
    setText('');
    setReplyingTo(null);
    requestAnimationFrame(() => {
      sendTapLockRef.current = false;
    });
    setComments(current => [{
      id: localId,
      authorId: '',
      name: profile.name,
      username: profile.username,
      avatar: profile.avatar,
      comment: commentText,
      time: 'Now',
      createdAt: new Date().toISOString(),
      isOwn: true,
      parentId,
      likeCount: 0,
      dislikeCount: 0,
      edited: false,
      status: 'sending',
    }, ...current]);
    if (!parentId) {
      requestAnimationFrame(() => {
        flatListRef.current?.scrollToOffset({
          offset: 0,
          animated: true,
        });
      });
    }
    await deliverComment(postId, commentText, localId, parentId);
  };

  const confirmDeleteComment = (comment: Comment) => {
    if ((!comment.isOwn && !canModerateComments) || comment.status) return;
    Alert.alert('Delete comment?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const previousIndex = comments.findIndex(item => item.id === comment.id);
          const previousPinnedCommentIds = pinnedCommentIds;
          pendingDeleteIdsRef.current.add(comment.id);
          commentRequestGeneration.current += 1;
          setComments(current => current.filter(item => item.id !== comment.id));
          setPinnedCommentIds(current => current.filter(id => id !== comment.id));
          deleteComment(comment.id).then(() => {
            commentRequestGeneration.current += 1;
            pendingDeleteIdsRef.current.delete(comment.id);
          }).catch(error => {
            commentRequestGeneration.current += 1;
            pendingDeleteIdsRef.current.delete(comment.id);
            setPinnedCommentIds(previousPinnedCommentIds);
            setComments(current => {
              if (current.some(item => item.id === comment.id)) return current;
              const next = [...current];
              next.splice(Math.max(0, previousIndex), 0, comment);
              return next;
            });
            Alert.alert('Could not delete comment', commentActionError(error, 'Please try again.'));
          });
        },
      },
    ]);
  };

  const showCommentOptions = (comment: Comment, event: GestureResponderEvent) => {
    if (comment.status) return;
    const { pageX, pageY } = event.nativeEvent;
    selectedCommentRef.current = comment;
    setCommentOptions({
      comment,
      anchor: createPostOptionsAnchor(pageX, pageY, width, height,
        !comment.parentId && canModerateComments ? 170 : comment.isOwn || canModerateComments ? 116 : 60),
    });
  };

  const handleCommentOption = (action: PostOptionAction) => {
    const comment = commentOptions?.comment ?? selectedCommentRef.current;
    if (!comment) return;
    if (action === 'pin_comment' || action === 'unpin_comment') {
      if (!canModerateComments || comment.parentId || pinMutationRef.current) return;
      pinMutationRef.current = true;
      const previous = pinnedCommentIds;
      if (action === 'pin_comment' && previous.length >= MAX_PINNED_COMMENTS) {
        Alert.alert('Pin limit reached', 'You can pin up to 4 comments. Unpin one first.');
        pinMutationRef.current = false;
        return;
      }
      setPinnedCommentIds(action === 'unpin_comment'
        ? previous.filter(id => id !== comment.id)
        : [...previous, comment.id]);
      togglePinnedComment(comment.id)
        .then(result => setPinnedCommentIds(result.pinnedCommentIds ?? (result.pinnedCommentId ? [result.pinnedCommentId] : [])))
        .catch(error => {
          setPinnedCommentIds(previous);
          Alert.alert('Could not update pin', commentActionError(error, 'Please try again.'));
        })
        .finally(() => { pinMutationRef.current = false; });
      return;
    }
    if (action === 'delete_comment') confirmDeleteComment(comment);
    if (action === 'edit_comment') {
      setReplyingTo(null);
      setEditingComment(comment);
      setText(comment.comment);
      settleSheet(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
    if (action === 'report_comment') setCommentToReport(comment);
  };

  const reportComment = (reason: string) => {
    const target = commentToReport;
    setCommentToReport(null);
    if (!target) return;
    submitReport({ targetId: target.id, targetType: 'comment', reason })
      .then(() => showActionFeedback('Report submitted'))
      .catch(error => Alert.alert(
        'Could not submit report',
        error instanceof Error ? error.message : 'Please try again.',
      ));
  };

  const openCommentAuthor = (comment: Comment) => {
    if (comment.status) return;
    if (comment.isOwn) {
      routeRoundupUri(roundupUri('me'));
      return;
    }
    if (comment.authorId) navigation.navigate('OtherUserProfile', { uid: comment.authorId });
  };

  const startReply = useCallback((comment: Comment) => {
    if (comment.status) return;
    const rootId = threadedComments.find(item => item.id === comment.id)?.rootId || comment.id;
    setVisibleReplyCounts(current => {
      const next = new Map(current);
      next.set(rootId, Math.max(next.get(rootId) ?? 0, REPLY_BATCH_SIZE));
      return next;
    });
    const username = comment.username.replace(/^@/, '');
    setEditingComment(null);
    setReplyingTo({ id: comment.id, name: comment.name, username, comment: comment.comment });
    if (username) {
      setText(current => current.trim() ? current : `@${username} `);
    }
    settleSheet(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [settleSheet, threadedComments]);

  const reactToComment = useCallback(async (comment: Comment, reaction: CommentReaction) => {
    if (comment.status || reactionLocksRef.current.has(comment.id)) return;
    reactionLocksRef.current.add(comment.id);
    const previousReaction = comment.reaction;
    const previousLikedByAuthor = comment.likedByAuthor;
    const optimisticReaction = transitionCommentReaction(comment, reaction);
    setComments(current => current.map(item => item.id === comment.id ? {
      ...item,
      ...optimisticReaction,
      likedByAuthor: canModerateComments ? optimisticReaction.reaction === 'like' : item.likedByAuthor,
    } : item));
    try {
      const result = await toggleCommentReaction(comment.id, reaction);
      setComments(current => current.map(item => item.id === comment.id ? {
        ...item,
        reaction: result.reaction ?? undefined,
        likeCount: result.likeCount,
        dislikeCount: result.dislikeCount,
        likedByAuthor: result.likedByAuthor,
      } : item));
    } catch (error) {
      setComments(current => current.map(item => item.id === comment.id ? {
        ...item,
        reaction: previousReaction,
        likeCount: comment.likeCount,
        dislikeCount: comment.dislikeCount,
        likedByAuthor: previousLikedByAuthor,
      } : item));
      Alert.alert('Reaction not saved', commentActionError(error, 'Please try again.'));
    } finally {
      reactionLocksRef.current.delete(comment.id);
    }
  }, [canModerateComments]);

  const briefContent = splitPostCaption(briefPost?.caption?.trim() || '');
  const briefAuthorName = briefAuthor?.name || briefAuthor?.username || 'Member';

  return (<><View
    accessibilityViewIsModal
    style={[styles.overlay, isBriefPost && styles.briefOverlay]}
    testID="comments-overlay"
    onLayout={event => {
      const measuredHeight = event.nativeEvent.layout.height;
      if (measuredHeight > 0) {
        largestSheetContainerHeightRef.current = Math.max(largestSheetContainerHeightRef.current, measuredHeight);
        setSheetContainerHeight(current => Math.abs(current - measuredHeight) > 1 ? measuredHeight : current);
      }
    }}>

    <View
      testID="comments-backdrop"
      style={StyleSheet.absoluteFill}
      onTouchStart={event => {
        backdropTouchStartYRef.current = event.nativeEvent.touches[0]?.pageY ?? null;
      }}
      onTouchEnd={event => {
        const startY = backdropTouchStartYRef.current;
        backdropTouchStartYRef.current = null;
        const endY = event.nativeEvent.changedTouches[0]?.pageY;
        if (startY !== null && typeof endY === 'number' && endY - startY > 50) dismissSheet();
      }}>
      <TouchableOpacity
        accessibilityLabel="Close comments"
        accessibilityRole="button"
        activeOpacity={1}
        style={StyleSheet.absoluteFill}
        onPress={dismissSheet}
      />
    </View>

    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, sheetFollowStyle]}>
    <BottomSheet
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      animatedPosition={animatedSheetPosition}
      animateOnMount={!reduceMotion}
      animationConfigs={sheetAnimationConfigs}
      overrideReduceMotion={reduceMotion ? ReduceMotion.Always : ReduceMotion.System}
      enableOverDrag={false}
      enableDynamicSizing={false}
      enablePanDownToClose={!isBriefPost}
      enableContentPanningGesture={false}
      handleComponent={renderCommentsHandle}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backgroundStyle={[styles.bottomSheetBackground, isBriefPost && styles.briefBottomSheetBackground]}
      style={[styles.bottomSheet, isBriefPost && styles.briefBottomSheet]}
      onChange={index => {
        if (index >= 0) setSheetIndex(index);
      }}
      onClose={() => navigation.goBack()}
    >

        <Animated.View testID="comment-sheet-content" style={sheetContentStyle}>
        <GestureDetector gesture={commentGestures.pullDownToClose}>
        <SafeAreaView
          testID="comments-content"
          style={[
            styles.container,
          ]}
          edges={['bottom']}
        >

          <GestureDetector gesture={commentGestures.scroll}>
          <Animated.FlatList<ThreadedComment<Comment>>
            ref={flatListRef}
            testID="comments-list"
            style={styles.commentList}
            data={visibleComments}
            keyExtractor={item => item.id}
            initialNumToRender={12}
            maxToRenderPerBatch={8}
            windowSize={7}
            nestedScrollEnabled
            scrollEnabled
            scrollEventThrottle={16}
            onScroll={handleCommentScroll}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            onEndReached={() => loadMoreComments().catch(() => undefined)}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              if (focusScrollRetryRef.current >= 2) return;
              focusScrollRetryRef.current += 1;
              flatListRef.current?.scrollToOffset({ offset: Math.max(0, index * averageItemLength), animated: false });
              setTimeout(() => flatListRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false }), 120);
            }}
            onEndReachedThreshold={0.45}
            contentContainerStyle={{
              flexGrow: visibleComments.length ? 0 : 1,
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 48,
            }}
            ListHeaderComponent={isBriefPost ? (
              <View style={styles.briefPostHeader}>
                {briefPost ? (
                  <>
                    <TouchableOpacity
                      accessibilityLabel={`View ${briefAuthorName}'s profile`}
                      accessibilityRole="button"
                      activeOpacity={0.8}
                      onPress={() => briefPost.authorId === currentUserId
                        ? routeRoundupUri(roundupUri('me'))
                        : navigation.navigate('OtherUserProfile', { uid: briefPost.authorId })}
                      style={styles.briefAuthorRow}>
                      <CommentAvatar name={briefAuthorName} uri={briefAuthor?.avatarUrl} />
                      <View style={styles.briefAuthorText}>
                        <Text numberOfLines={1} style={styles.briefAuthorName}>{briefAuthorName}</Text>
                        <Text style={styles.briefPostTime}>{formatPostTime(briefPost.$createdAt)}</Text>
                      </View>
                    </TouchableOpacity>
                    {briefContent.title ? <Text style={styles.briefPostTitle}>{briefContent.title}</Text> : null}
                    {briefContent.body ? <MentionHashtagText style={styles.briefPostBody}>{briefContent.body}</MentionHashtagText> : null}
                  </>
                ) : commentsSettingsFailed ? (
                  <Text style={styles.briefUnavailable}>Post unavailable. Please try again.</Text>
                ) : (
                  <RoundupLoader size="small" style={styles.loadMore} />
                )}
                <View style={styles.briefCommentsDivider} />
                <Text style={styles.briefCommentsLabel}>Comments</Text>
              </View>
            ) : null}
            ListFooterComponent={
              loadingMore ? (
                <RoundupLoader size="small" style={styles.loadMore} />
              ) : loadMoreFailed ? (
                <TouchableOpacity
                  accessibilityLabel="Retry loading more comments"
                  accessibilityRole="button"
                  onPress={() => loadMoreComments().catch(() => undefined)}
                  style={styles.loadMoreRetry}>
                  <Text style={styles.loadMoreRetryText}>Could not load more · Try again</Text>
                </TouchableOpacity>
              ) : null
            }
            ListEmptyComponent={
              <View style={styles.emptyState}>
                {commentsInitialLoading ? (
                  <ContentSkeleton variant="comments" count={3} />
                ) : (
                  <>
                    {!commentsLoadFailed && <NearbyEmptyCat activity="write" compact />}
                    <Text style={styles.emptyTitle}>
                      {commentsLoadFailed ? 'Could not load comments' : 'No comments yet'}
                    </Text>
                    {!commentsLoadFailed ? (
                      <Text style={styles.emptySubtitle}>Start the conversation.</Text>
                    ) : null}
                    {commentsLoadFailed && (
                      <TouchableOpacity style={styles.emptyRetry} onPress={() => {
                        setCommentsInitialLoading(true);
                        loadComments().catch(() => setCommentsLoadFailed(true)).finally(() => setCommentsInitialLoading(false));
                      }}>
                        <Text style={styles.emptyRetryText}>Try again</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            }
            renderItem={({ item }) => {
              const replyControl = replyControlAfterId.get(item.id);
              const showHideReplies = item.threadDepth === 0 && (visibleReplyCounts.get(item.id) ?? 0) > 0;
              const isReply = item.threadDepth > 0;
              // Cap indentation so deeply nested replies remain readable.
              const visualDepth = Math.min(item.threadDepth, 2);
              const isDepthClamped = item.threadDepth > visualDepth;
              const threadVisual = threadVisuals.get(item.id);
              const parentRailLeft = (isDepthClamped ? visualDepth : visualDepth - 1) * THREAD_INDENT + THREAD_AVATAR_CENTER;
              return (

              <TouchableOpacity
                style={[
                  styles.commentRow,
                  item.id === focusCommentId ? styles.focusedCommentRow : null,
                  isReply ? { paddingLeft: visualDepth * THREAD_INDENT } : null,
                ]}
                activeOpacity={0.82}
                accessible={false}
                testID={`comment-row-${item.id}`}
                onLongPress={event => showCommentOptions(item, event)}
                delayLongPress={350}
              >

                {isReply ? (
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    {threadVisual?.continuationDepths
                      .filter(depth => depth < (isDepthClamped ? visualDepth : visualDepth - 1))
                      .map(depth => <View key={depth} style={[styles.threadRail, {
                        left: depth * THREAD_INDENT + THREAD_AVATAR_CENTER,
                        top: 0,
                        bottom: 0,
                      }]} />)}
                    <View style={[styles.threadRail, {
                      left: parentRailLeft,
                      top: 0,
                      height: isDepthClamped ? THREAD_AVATAR_CENTER : THREAD_AVATAR_CENTER - 9,
                    }]} />
                    {!isDepthClamped ? <View style={[styles.threadCorner, { left: parentRailLeft, top: THREAD_AVATAR_CENTER - 9 }]} /> : null}
                    {threadVisual?.hasNextSibling ? <View style={[styles.threadRail, {
                      left: parentRailLeft,
                      top: THREAD_AVATAR_CENTER,
                      bottom: 0,
                    }]} /> : null}
                  </View>
                ) : null}
                {threadVisual?.hasVisibleChildren ? (
                  <View pointerEvents="none" style={[styles.threadRail, {
                    left: visualDepth * THREAD_INDENT + THREAD_AVATAR_CENTER,
                    top: THREAD_AVATAR_CENTER * 2,
                    bottom: 0,
                  }]} />
                ) : null}

                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${item.name}'s profile`}
                  disabled={Boolean(item.status)}
                  onPress={() => openCommentAuthor(item)}
                >
                  <CommentAvatar name={item.name} uri={item.avatar} />
                </TouchableOpacity>

                <View
                  style={
                    styles.commentContainer
                  }
                >

                  <View style={styles.commentAuthorRow}>
                    <Text style={styles.userName} numberOfLines={1}>
                      {item.username ? item.username.replace(/^@/, '') : item.name}
                    </Text>
                    <Text style={styles.headerTime}>
                      {item.status === 'failed' ? (item.failureMessage || 'Could not send') : `${item.time}${item.edited && item.status !== 'sending' ? ' · Edited' : ''}`}
                    </Text>
                  </View>
                  {item.threadDepth > 1 && item.parentComment && !item.comment.trimStart().toLowerCase().startsWith(
                    `@${item.parentComment.username.replace(/^@/, '').toLowerCase()} `,
                  ) ? (
                    <Text style={styles.replyToLabel} numberOfLines={1}>
                      Replying to @{item.parentComment.username.replace(/^@/, '') || item.parentComment.name}
                    </Text>
                  ) : null}
                  <MentionHashtagText
                    onMention={openMention}
                    style={styles.commentText}
                    tokenStyle={styles.commentToken}>
                    {item.comment}
                  </MentionHashtagText>

                  <View
                    style={
                      styles.actionRow
                    }
                  >

                    {pinnedCommentIds.includes(item.id) ? (
                      <View style={styles.pinnedLabel} accessibilityLabel="Pinned comment">
                        <Pin color={palette.onSurface} size={11} />
                        <Text style={styles.pinnedLabelText}>Pinned by author</Text>
                      </View>
                    ) : null}

                    {item.likedByAuthor ? (
                      <View style={styles.authorLikeBadge} accessibilityLabel="Liked by author">
                        <Heart color={palette.onSurface} fill={palette.onSurface} size={10} />
                        <Text style={styles.authorLikeBadgeText}>Liked by author</Text>
                      </View>
                    ) : null}

                    {item.status === 'failed' && (
                      <>
                        <TouchableOpacity
                          accessibilityLabel="Retry sending comment"
                          accessibilityRole="button"
                          onPress={() => {
                            const postId = route?.params?.postId;
                            if (postId) deliverComment(postId, item.comment, item.id, item.parentId);
                          }}>
                          <Text style={styles.retryComment}>Retry</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          accessibilityLabel="Discard failed comment"
                          accessibilityRole="button"
                          onPress={() => setComments(current => current.filter(comment => comment.id !== item.id))}>
                          <Text style={styles.discardComment}>Discard</Text>
                        </TouchableOpacity>
                      </>
                    )}

                    {!item.status ? (
                      <TouchableOpacity
                        accessibilityLabel={`Reply to ${item.name}`}
                        accessibilityRole="button"
                        hitSlop={8}
                        onPress={() => startReply(item)}>
                        <Text style={styles.reply}>Reply</Text>
                      </TouchableOpacity>
                    ) : null}

                    {!item.status ? (
                      <TouchableOpacity
                        accessibilityLabel={item.reaction === 'like' ? 'Remove like from comment' : 'Like comment'}
                        accessibilityRole="button"
                        accessibilityState={{ selected: item.reaction === 'like' }}
                        hitSlop={6}
                        onPress={() => reactToComment(item, 'like')}
                        style={styles.commentReaction}>
                        <Heart
                          color={item.reaction === 'like' ? '#E11D48' : palette.onSurface}
                          fill={item.reaction === 'like' ? '#E11D48' : 'none'}
                          size={15}
                          strokeWidth={2.15}
                        />
                        {item.likeCount > 0 ? <Text style={styles.reactionCount}>{item.likeCount}</Text> : null}
                      </TouchableOpacity>
                    ) : null}

                    {!item.status ? (
                      <TouchableOpacity
                        accessibilityLabel={item.reaction === 'dislike' ? 'Remove dislike from comment' : 'Dislike comment'}
                        accessibilityRole="button"
                        accessibilityState={{ selected: item.reaction === 'dislike' }}
                        hitSlop={6}
                        onPress={() => reactToComment(item, 'dislike')}
                        style={styles.commentReaction}>
                        <ThumbsDown
                          color={palette.onSurface}
                          fill={item.reaction === 'dislike' ? palette.onSurface : 'none'}
                          size={15}
                          strokeWidth={item.reaction === 'dislike' ? 1.6 : 2.15}
                        />
                        {item.dislikeCount > 0 ? <Text style={styles.reactionCount}>{item.dislikeCount}</Text> : null}
                      </TouchableOpacity>
                    ) : null}

                  </View>

                  {showHideReplies ? (
                    <TouchableOpacity
                      accessibilityLabel="Hide replies"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: true }}
                      activeOpacity={0.65}
                      hitSlop={6}
                      onPress={() => setVisibleReplyCounts(current => {
                        const next = new Map(current);
                        next.delete(item.id);
                        return next;
                      })}
                      style={styles.repliesToggle}>
                      <View style={styles.repliesToggleLine} />
                      <Text style={styles.viewReplies}>Hide replies</Text>
                    </TouchableOpacity>
                  ) : null}

                  {replyControl ? (
                    <TouchableOpacity
                      accessibilityLabel={replyControl.type === 'view'
                        ? `View replies (${replyControl.remaining})`
                        : `View more replies (${replyControl.remaining})`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: replyControl.type === 'more' }}
                      activeOpacity={0.65}
                      hitSlop={6}
                      onPress={() => setVisibleReplyCounts(current => {
                        const next = new Map(current);
                        const currentCount = next.get(replyControl.rootId) ?? 0;
                        next.set(replyControl.rootId, currentCount + REPLY_BATCH_SIZE);
                        return next;
                      })}
                      style={styles.repliesToggle}>
                      <View style={styles.repliesToggleLine} />
                      <Text style={styles.viewReplies}>
                        {replyControl.type === 'view'
                          ? `View replies (${replyControl.remaining})`
                          : `View more replies (${replyControl.remaining})`}
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                </View>

              </TouchableOpacity>

              );
            }}
          />
          </GestureDetector>
          {hashtagMatch && hashtagSuggestions.length > 0 && (
            <View style={styles.mentionSuggestions}>
              {hashtagSuggestions.map(tag => (
                <TouchableOpacity key={tag} accessibilityLabel={`Use hashtag ${tag}`} accessibilityRole="button" onPress={() => insertHashtag(tag)} style={styles.mentionRow}>
                  <Text style={styles.mentionName}>#{tag}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          {mentionActive && (mentionSearching || mentionSearchFailed || mentionResults.length > 0) && (
            <View style={styles.mentionSuggestions}>
              {mentionSearching ? (
                <RoundupLoader size="small" style={styles.mentionLoader} />
              ) : mentionSearchFailed ? (
                <View style={styles.mentionErrorRow}>
                  <Text style={styles.mentionErrorText}>Could not search people.</Text>
                  <TouchableOpacity
                    testID="mention-search-retry"
                    accessibilityLabel="Retry mention search"
                    accessibilityRole="button"
                    onPress={() => setMentionSearchAttempt(current => current + 1)}
                    style={styles.mentionRetryButton}>
                    <Text style={styles.mentionRetryText}>Try again</Text>
                  </TouchableOpacity>
                </View>
              ) : mentionResults.map(item => {
                const username = item.username || '';
                const label = item.name || username || 'Roundup member';
                return (
                  <TouchableOpacity
                    accessibilityLabel={`Mention ${username || label}`}
                    accessibilityRole="button"
                    activeOpacity={0.78}
                    key={item.$id}
                    onPress={() => insertMention(username)}
                    style={styles.mentionRow}>
                    <CommentAvatar name={label} uri={item.avatarUrl} />
                    <View style={styles.mentionTextWrap}>
                      <Text numberOfLines={1} style={styles.mentionName}>{label}</Text>
                      <Text numberOfLines={1} style={styles.mentionUsername}>@{username}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          {commentsEnabled !== false ? <View style={styles.composerShell} testID="comment-composer">
            {editingComment ? (
              <View style={styles.replyContext}>
                <Text numberOfLines={1} style={styles.replyContextText}>Editing comment</Text>
                <TouchableOpacity
                  accessibilityLabel="Cancel editing"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => {
                    setText('');
                    setEditingComment(null);
                  }}>
                  <X color={palette.onSurfaceVariant} size={16} />
                </TouchableOpacity>
              </View>
            ) : null}
            {replyingTo ? (
              <View style={[styles.replyContext, styles.replyComposerContext]} testID="comment-reply-context">
                <View style={styles.replyComposerLine} />
                <View style={styles.replyComposerCopy}>
                  <Text numberOfLines={1} style={styles.replyContextText}>
                    Replying to {replyingTo.username ? `@${replyingTo.username}` : replyingTo.name}
                  </Text>
                  <Text numberOfLines={1} style={styles.replyContextComment}>{replyingTo.comment}</Text>
                </View>
                <TouchableOpacity
                  accessibilityLabel="Cancel reply"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => {
                    setText(current => replyingTo.username && current === `@${replyingTo.username} ` ? '' : current);
                    setReplyingTo(null);
                  }}>
                  <X color={palette.onSurfaceVariant} size={16} />
                </TouchableOpacity>
              </View>
            ) : null}
            <View style={styles.inputContainer}>
            <View style={styles.composerAvatar}>
              <CommentAvatar name={profile.name || profile.username || 'You'} uri={profile.avatar} />
            </View>

            <Pressable accessible={false} testID="comment-input-target" style={styles.inputTarget} onPress={() => inputRef.current?.focus()}>
            <BottomSheetTextInput
              ref={inputRef}
              onPressIn={() => inputRef.current?.focus()}
              testID="comment-input"
              accessibilityLabel="Add a comment"
              value={text}
              onChangeText={setText}
              maxLength={1000}
              placeholder="Add a comment..."
              placeholderTextColor={palette.onSurfaceVariant}
              selectionColor={palette.primary}
              underlineColorAndroid="transparent"
              style={styles.input}
              multiline
              returnKeyType="send"
              blurOnSubmit={false}
              onFocus={() => settleSheet(true)}
            />
            </Pressable>

            <TouchableOpacity
              testID="comment-send-button"
              accessibilityRole="button"
              accessibilityLabel={editingComment ? 'Save comment' : 'Post comment'}
              accessibilityState={{ disabled: commentsEnabled !== true || !text.trim() }}
              disabled={commentsEnabled !== true || !text.trim()}
              hitSlop={2}
              onPress={sendComment}
              style={[
                styles.sendButton,
                {
                  opacity: commentsEnabled === true && text.trim()
                    ? 1
                    : 0.5,
                },
              ]}
            >

              <SendHorizontal
                size={20}
                color={palette.onPrimary}
              />

            </TouchableOpacity>
            </View>
            {text.length >= 900 ? (
              <Text accessibilityLiveRegion="polite" style={styles.characterCount}>{text.length}/1000</Text>
            ) : null}
          </View> : <View style={styles.commentsOffContainer}>
            {commentsEnabled === null ? (
              <RoundupLoader size="small" />
            ) : (
              <Text accessibilityLiveRegion="polite" style={styles.commentsOffText}>
                {commentsSettingsFailed
                  ? 'Comments are unavailable right now.'
                  : 'Comments are turned off for this post.'}
              </Text>
            )}
            {commentsEnabled === false && commentsSettingsFailed ? (
              <TouchableOpacity
                accessibilityLabel="Retry loading comment settings"
                accessibilityRole="button"
                onPress={() => setSettingsReloadKey(value => value + 1)}
                style={styles.commentsSettingsRetry}>
                <Text style={styles.commentsSettingsRetryText}>Try again</Text>
              </TouchableOpacity>
            ) : null}
          </View>}

        </SafeAreaView>
        </GestureDetector>
        </Animated.View>

    </BottomSheet>
    </Animated.View>

  </View>
  <ReportBottomSheet
    visible={Boolean(commentToReport)}
    title="Report comment"
    subtitle="Why are you reporting this comment?"
    targetType="comment"
    onClose={() => setCommentToReport(null)}
    onSubmit={reportComment}
  />
  <PostOptionsPopover
    actions={commentOptions?.comment
      ? [
          ...(!commentOptions.comment.parentId && canModerateComments
            ? [pinnedCommentIds.includes(commentOptions.comment.id) ? 'unpin_comment' : 'pin_comment'] as PostOptionAction[]
            : []),
          ...(commentOptions.comment.isOwn ? ['edit_comment'] as PostOptionAction[] : []),
          ...(commentOptions.comment.isOwn || canModerateComments ? ['delete_comment'] as PostOptionAction[] : []),
          ...(!commentOptions.comment.isOwn ? ['report_comment'] as PostOptionAction[] : []),
        ]
      : []}
    anchor={commentOptions?.anchor ?? null}
    isOwner={Boolean(commentOptions?.comment.isOwn)}
    onAction={handleCommentOption}
    onClose={() => setCommentOptions(null)}
  />
</>

);
}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({

  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: palette.backdrop,
  },
  briefOverlay: { backgroundColor: palette.surface },

  bottomSheet: {
    overflow: 'hidden',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  briefBottomSheet: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },

  bottomSheetBackground: {
    backgroundColor: palette.surface,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },
  briefBottomSheetBackground: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },

  container: {
    backgroundColor: palette.surface,
    flex: 1,
    paddingBottom: 2,
  },

  commentList: {
    flex: 1,
  },

  sheetChrome: {
    backgroundColor: palette.surface,
  },

  header: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    borderBottomWidth: 0.5,
    borderBottomColor: palette.outlineVariant,
  },

  title: {
    position: 'absolute',
    left: 64,
    right: 64,
    top: 7,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: palette.onSurface,
  },
  dragPill: { width: 36, height: 4, borderRadius: 2, backgroundColor: palette.onSurfaceVariant, opacity: 0.45 },
  commentHandle: { height: 24, borderBottomWidth: 0 },
  briefBackButton: { position: 'absolute', left: 10, top: 0, width: 40, height: 34, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  briefPostHeader: { paddingTop: 8 },
  briefAuthorRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  briefAuthorText: { flex: 1, marginLeft: 10 },
  briefAuthorName: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  briefPostTime: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },
  briefPostTitle: { color: palette.onSurface, fontSize: 20, fontWeight: '700', lineHeight: 27, marginBottom: 8 },
  briefPostBody: { color: palette.onSurface, fontSize: 16, lineHeight: 24 },
  briefUnavailable: { color: palette.onSurfaceVariant, fontSize: 14, paddingVertical: 16 },
  briefCommentsDivider: { borderBottomColor: palette.outlineVariant, borderBottomWidth: StyleSheet.hairlineWidth, marginTop: 22, marginBottom: 14 },
  briefCommentsLabel: { color: palette.onSurface, fontSize: 15, fontWeight: '700', marginBottom: 18 },

  commentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingBottom: 12,
  },
  focusedCommentRow: {
    backgroundColor: palette.elevation.level1,
    borderRadius: 12,
  },

  threadRail: {
    backgroundColor: palette.outlineVariant,
    position: 'absolute',
    width: 1.5,
  },
  threadCorner: {
    borderBottomColor: palette.outlineVariant,
    borderBottomLeftRadius: 9,
    borderBottomWidth: 1.5,
    borderLeftColor: palette.outlineVariant,
    borderLeftWidth: 1.5,
    height: 9,
    position: 'absolute',
    width: THREAD_INDENT,
  },

  loadMore: {
    marginVertical: 16,
  },

  loadMoreRetry: { alignItems: 'center', paddingVertical: 16 },
  loadMoreRetryText: { color: palette.onSurfaceVariant, fontSize: 12, fontWeight: '700' },

  emptyState: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    paddingVertical: 32,
  },

  emptyTitle: {
    color: palette.onSurfaceVariant,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 12,
  },

  emptySubtitle: { color: palette.onSurfaceVariant, fontSize: 13, marginTop: 5 },

  emptyRetry: {
    marginTop: 12,
  },

  emptyRetryText: {
    color: palette.primary,
    fontSize: 14,
    fontWeight: '800',
  },

  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    marginRight: 10,
  },

  avatarFallbackWrap: {
    borderRadius: 18,
    height: 36,
    marginRight: 10,
    overflow: 'hidden',
    width: 36,
  },

  commentContainer: {
    flex: 1,
  },

  userName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '700',
    color: palette.onSurface,
  },
  commentAuthorRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', minWidth: 0 },
  headerTime: { color: palette.onSurfaceVariant, fontSize: 12, marginLeft: 7, flexShrink: 1 },

  commentText: {
    fontSize: 14,
    color: palette.onSurface,
    lineHeight: 20,
    marginTop: 2,
  },
  commentToken: { color: palette.primary, fontWeight: '700' },
  replyToLabel: { color: palette.onSurfaceVariant, fontSize: 11, marginTop: 2 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: 5,
  },
  pinnedLabel: { alignItems: 'center', flexDirection: 'row', marginRight: 12 },
  pinnedLabelText: { color: palette.onSurface, fontSize: 11, fontWeight: '700', marginLeft: 3 },
  authorLikeBadge: {
    alignItems: 'center',
    backgroundColor: palette.secondaryContainer,
    borderRadius: 10,
    flexDirection: 'row',
    marginRight: 12,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  authorLikeBadgeText: { color: palette.onSecondaryContainer, fontSize: 11, fontWeight: '600', marginLeft: 4 },

  retryComment: {
    color: palette.onSurface,
    fontSize: 12,
    fontWeight: '600',
  },

  discardComment: {
    color: palette.onSurfaceVariant,
    fontSize: 12,
    fontWeight: '600',
    marginLeft: 12,
  },

  reply: {
    fontSize: 12,
    color: palette.onSurfaceVariant,
    fontWeight: '700',
  },

  commentReaction: {
    alignItems: 'center',
    flexDirection: 'row',
    marginLeft: 14,
    minHeight: 22,
  },

  reactionCount: {
    color: palette.onSurfaceVariant,
    fontSize: 11,
    fontWeight: '600',
    marginLeft: 4,
  },

  viewReplies: {
    fontSize: 12,
    color: palette.onSurfaceVariant,
    fontWeight: '600',
  },
  repliesToggle: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    marginTop: 7,
    minHeight: 24,
  },
  repliesToggleLine: {
    backgroundColor: palette.outlineVariant,
    height: StyleSheet.hairlineWidth,
    marginRight: 8,
    width: 22,
  },

  composerShell: {
    backgroundColor: palette.surface,
    borderTopColor: palette.outlineVariant,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingBottom: 4,
  },

  replyContext: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 32,
    paddingHorizontal: 16,
    paddingTop: 6,
  },

  replyContextText: { color: palette.onSurfaceVariant, flex: 1, fontSize: 12, fontWeight: '600' },
  replyComposerContext: { backgroundColor: palette.elevation.level1, paddingBottom: 7, paddingTop: 7 },
  replyComposerLine: { alignSelf: 'stretch', backgroundColor: palette.primary, borderRadius: 2, marginRight: 9, width: 3 },
  replyComposerCopy: { flex: 1, minWidth: 0 },
  replyContextComment: { color: palette.onSurfaceVariant, fontSize: 11, marginTop: 2 },

  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: palette.surface,
  },
  composerAvatar: { height: 40, justifyContent: 'center' },
  characterCount: { color: palette.onSurfaceVariant, fontSize: 11, paddingBottom: 4, paddingRight: 68, textAlign: 'right' },
  commentsOffContainer: {
    alignItems: 'center',
    backgroundColor: palette.elevation.level1,
    borderTopColor: palette.outlineVariant,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  commentsOffText: { color: palette.onSurfaceVariant, fontSize: 13, fontWeight: '600' },
  commentsSettingsRetry: { marginTop: 8, paddingHorizontal: 12, paddingVertical: 4 },
  commentsSettingsRetryText: { color: palette.onSurface, fontSize: 13, fontWeight: '800' },

  mentionSuggestions: {
    backgroundColor: palette.surface,
    borderTopColor: palette.outlineVariant,
    borderTopWidth: StyleSheet.hairlineWidth,
    maxHeight: 270,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },

  mentionLoader: { height: 52 },
  mentionErrorRow: { alignItems: 'center', flexDirection: 'row', minHeight: 48, paddingHorizontal: 4 },
  mentionErrorText: { color: palette.onSurfaceVariant, flex: 1, fontSize: 13 },
  mentionRetryButton: { backgroundColor: palette.secondaryContainer, borderRadius: 16, paddingHorizontal: 11, paddingVertical: 6 },
  mentionRetryText: { color: palette.onSurface, fontSize: 12, fontWeight: '800' },

  mentionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: 54,
    paddingHorizontal: 4,
    paddingVertical: 6,
  },

  mentionTextWrap: { flex: 1, minWidth: 0 },
  mentionName: { color: palette.onSurface, fontSize: 14, fontWeight: '700' },
  mentionUsername: { color: palette.onSurfaceVariant, fontSize: 12, marginTop: 2 },

  inputTarget: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 96,
    backgroundColor: palette.elevation.level2,
    borderRadius: 14,
    borderColor: palette.outline,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 15,
    color: palette.onSurface,
    marginRight: 8,
  },

  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: palette.primary,
    justifyContent: 'center',
    alignItems: 'center',
  },

});
