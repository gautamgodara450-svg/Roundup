import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import {
  cacheProfileIdentity,
  clearProfileIdentityCache,
  clearSocialDataCache,
  hydrateProfileIdentityCache,
  loadProfileIdentitiesForUsers,
  loadSocialData,
  toggleAppwriteFollow,
  updateAppwriteProfile,
  type AppwriteProfileRow,
} from '../services/appwriteSocial';
import {
  getUnreadActivityCount,
  invalidatePostPlayback,
  listNotificationsPage,
  markAllNotificationsRead as markAllAppwriteNotificationsRead,
  markNotificationRead as markAppwriteNotificationRead,
  type NotificationRow,
} from '../services/appwriteContent';
import { getCurrentAppwriteUser, getRememberedUserId } from '../services/appwriteAuth';
import { invalidateAppwriteTableReadCache } from '../services/appwrite';
import { realtimeEqual, realtimeOr, subscribeToProfileRows, subscribeToTableRows, subscribeToTableRowsMatching } from '../services/appwriteRealtime';
import { resumePushNavigationAfterAuthenticatedRefresh } from '../navigation/navigationRef';
import { clearOfflineCache, readOfflineCache, writeOfflineCache } from '../services/offlineCache';
import { refreshFeatureFlags, subscribeToFeatureFlagUpdates } from '../services/featureFlags';
import { rollbackOptimisticFields } from '../utils/profileState';
import { startAppPresence } from '../services/appwritePresence';
import { syncForegroundNearbyPresence } from '../services/foregroundNearbyPresence';
import { acknowledgeMessageDelivery } from '../services/messageDelivery';

export type ProfileData = {
  avatar: string;
  bio: string;
  name: string;
  username: string;
};

export type Connection = {
  followsYou: boolean;
  following: boolean;
  id: string;
  image: string;
  name: string;
  online: boolean;
  username: string;
};

export type AppNotification = {
  actorId?: string;
  id: string;
  resourceId?: string;
  targetType?: string;
  commentId?: string;
  image: string;
  name: string;
  createdAt?: string;
  section: 'Today' | 'Yesterday' | 'Earlier';
  text: string;
  time: string;
  type: 'like' | 'comment' | 'follow' | 'follow_request' | 'mention' | 'dislike' | 'trending' | 'nearby' | 'message' | 'notification' | 'new_post';
  unread: boolean;
};

type AppDataContextValue = {
  connections: Connection[];
  currentUserId: string;
  markAllNotificationsRead: () => void;
  markNotificationRead: (id: string) => void;
  loadMoreNotifications: () => Promise<void>;
  notificationHasMore: boolean;
  notificationsInitialLoading: boolean;
  notificationsLoadingMore: boolean;
  notificationError: string | null;
  notifications: AppNotification[];
  profile: ProfileData;
  resetAppData: () => void;
  reloadSocialData: () => Promise<void>;
  toggleFollowing: (id: string) => Promise<boolean>;
  updateProfile: (changes: Partial<ProfileData>) => Promise<void>;
  unreadNotificationCount: number;
};

const INITIAL_PROFILE: ProfileData = {
  avatar: '',
  bio: '',
  name: '',
  username: '',
};

const INITIAL_CONNECTIONS: Connection[] = [];

const INITIAL_NOTIFICATIONS: AppNotification[] = [];
const sameProfile = (left: ProfileData, right: ProfileData) =>
  left.avatar === right.avatar && left.bio === right.bio && left.name === right.name && left.username === right.username;
const sameConnections = (left: Connection[], right: Connection[]) =>
  left.length === right.length && left.every((item, index) => {
    const other = right[index];
    return item.id === other.id && item.name === other.name && item.username === other.username &&
      item.image === other.image && item.following === other.following &&
      item.followsYou === other.followsYou && item.online === other.online;
  });
const sameNotifications = (left: AppNotification[], right: AppNotification[]) =>
  left.length === right.length && left.every((item, index) => {
    const other = right[index];
    return item.id === other.id && item.actorId === other.actorId && item.resourceId === other.resourceId &&
      item.targetType === other.targetType && item.commentId === other.commentId &&
      item.image === other.image && item.name === other.name && item.createdAt === other.createdAt &&
      item.section === other.section && item.text === other.text && item.time === other.time &&
      item.type === other.type && item.unread === other.unread;
  });
// Push events update immediately. This is only a recovery poll for a dropped
// FCM event, deliberately infrequent to avoid repeatedly reading the same
// social graph and notifications on every active device.
const FOREGROUND_SYNC_INTERVAL_MS = 2 * 60_000;
const NOTIFICATION_PAGE_SIZE = 30;

function notificationSection(createdAt?: string): AppNotification['section'] {
  const timestamp = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(timestamp)) return 'Today';
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (timestamp >= today.getTime()) return 'Today';
  if (timestamp >= yesterday.getTime()) return 'Yesterday';
  return 'Earlier';
}

function mapNotificationRows(
  rows: NotificationRow[],
  profiles: AppwriteProfileRow[],
): AppNotification[] {
  const profilesById = new Map(profiles.map(profileRow => [profileRow.$id, profileRow]));
  const allowedTypes: AppNotification['type'][] = ['like', 'comment', 'follow', 'follow_request', 'mention', 'dislike', 'trending', 'nearby', 'message', 'new_post'];
  return rows.filter(row => row.type !== 'message' && row.type !== 'dislike').map(row => {
    const actor = row.actorId ? profilesById.get(row.actorId) : undefined;
    return {
      id: row.$id,
      actorId: row.actorId,
      resourceId: row.resourceId,
      targetType: row.targetType,
      commentId: row.commentId,
      createdAt: row.$createdAt,
      section: notificationSection(row.$createdAt),
      type: allowedTypes.includes(row.type as AppNotification['type'])
        ? row.type as AppNotification['type']
        : 'notification',
      name: actor?.name || 'Roundup',
      text: row.text,
      time: row.$createdAt
        ? new Date(row.$createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : 'Now',
      unread: !row.read,
      image: actor?.avatarUrl || '',
    };
  });
}

const AppDataContext = createContext<AppDataContextValue | null>(null);
type AppActions = Pick<AppDataContextValue, 'reloadSocialData' | 'resetAppData' | 'toggleFollowing' | 'updateProfile'>;
type AppProfile = Pick<AppDataContextValue, 'currentUserId' | 'profile'>;
type AppConnections = Pick<AppDataContextValue, 'connections' | 'currentUserId'>;
const AppActionsContext = createContext<AppActions | null>(null);
const AppProfileContext = createContext<AppProfile | null>(null);
const AppConnectionsContext = createContext<AppConnections | null>(null);
const UnreadNotificationCountContext = createContext<number | null>(null);

export function AppDataProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState(INITIAL_PROFILE);
  const [connections, setConnections] = useState(INITIAL_CONNECTIONS);
  const [notifications, setNotifications] = useState(INITIAL_NOTIFICATIONS);
  const notificationsRef = useRef(notifications);
  notificationsRef.current = notifications;
  const [serverUnreadNotificationCount, setServerUnreadNotificationCount] = useState<number | null>(null);
  const serverUnreadCountRef = useRef(serverUnreadNotificationCount);
  serverUnreadCountRef.current = serverUnreadNotificationCount;
  const notificationReadVersion = useRef(0);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [notificationHasMore, setNotificationHasMore] = useState(false);
  const [notificationsInitialLoading, setNotificationsInitialLoading] = useState(true);
  const [notificationsLoadingMore, setNotificationsLoadingMore] = useState(false);
  const [realtimeUserId, setRealtimeUserId] = useState('');
  const followRequests = useRef(new Set<string>());
  const connectionsRef = useRef(connections);
  const profileRef = useRef(profile);
  connectionsRef.current = connections;
  profileRef.current = profile;
  const notificationCursor = useRef<string | undefined>(undefined);
  const notificationsLoaded = useRef(false);
  const notificationPageRequest = useRef(false);
  const dataEpoch = useRef(0);
  const reloadGeneration = useRef(0);
  const activityRefreshGeneration = useRef(0);
  const mediaCleanupUsers = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    const requestEpoch = dataEpoch.current;
    getRememberedUserId()
      .then(ownerId => Promise.all([
        hydrateProfileIdentityCache(ownerId),
        readOfflineCache<ProfileData>('profile-header-v1', ownerId),
        readOfflineCache<AppNotification[]>('notifications-v1', ownerId),
        Promise.resolve(ownerId),
      ]))
      .then(([, cached, cachedNotifications, ownerId]) => {
        if (!active || requestEpoch !== dataEpoch.current) return;
        if (cached?.name || cached?.username || cached?.avatar || cached?.bio) {
          setProfile(current => current.name || current.username || current.avatar || current.bio ? current : cached);
        }
        if (ownerId && cachedNotifications?.length && !notificationsLoaded.current) {
          getRememberedUserId().then(currentOwnerId => {
            if (!active || requestEpoch !== dataEpoch.current || currentOwnerId !== ownerId || notificationsLoaded.current) return;
            setNotifications(current => current.length ? current : cachedNotifications);
            setNotificationsInitialLoading(false);
          }).catch(() => undefined);
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!realtimeUserId || notificationsInitialLoading) return;
    const timer = setTimeout(() => {
      writeOfflineCache('notifications-v1', realtimeUserId, notifications.slice(0, 60)).catch(() => undefined);
    }, 350);
    return () => clearTimeout(timer);
  }, [notifications, notificationsInitialLoading, realtimeUserId]);

  useEffect(() => {
    if (!realtimeUserId || (!profile.name && !profile.username)) return;
    writeOfflineCache('profile-header-v1', realtimeUserId, profile).catch(() => undefined);
  }, [profile, realtimeUserId]);

  useEffect(() => {
    // v1 could persist personalized rows and short-lived signed video URLs.
    // v2 stores only public non-tokenized content, so remove the legacy files
    // once on startup even when the user has not logged out since upgrading.
    Promise.all([
      clearOfflineCache('feed'),
      clearOfflineCache('vids'),
    ]).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!realtimeUserId) return;
    refreshFeatureFlags().catch(() => undefined);
    return subscribeToFeatureFlagUpdates();
  }, [realtimeUserId]);

  useEffect(() => startAppPresence(realtimeUserId), [realtimeUserId]);

  useEffect(() => {
    // Stop a legacy ongoing service, then restore only consented periodic work.
    import('../services/backgroundNearbyPresence')
      .then(module => module.stopLegacyNearbyPresence())
      .catch(() => undefined);
    if (!realtimeUserId) return;
    let active = true;
    const refresh = () => {
      if (active && AppState.currentState === 'active') {
        syncForegroundNearbyPresence().catch(() => undefined);
        import('../services/backgroundNearbyPresence')
          .then(module => module.startBackgroundNearbyPresence())
          .catch(() => undefined);
      }
    };
    // Keep the first feed frame free of a location/function round trip.
    const startup = setTimeout(refresh, 1_500);
    const interval = setInterval(refresh, 2 * 60_000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => {
      active = false;
      clearTimeout(startup);
      clearInterval(interval);
      subscription.remove();
    };
  }, [realtimeUserId]);


  const resetAppData = useCallback(() => {
    dataEpoch.current += 1;
    reloadGeneration.current += 1;
    clearSocialDataCache();
    clearProfileIdentityCache();
    invalidatePostPlayback();
    setProfile(INITIAL_PROFILE);
    setConnections(INITIAL_CONNECTIONS);
    setNotifications(INITIAL_NOTIFICATIONS);
    notificationsRef.current = INITIAL_NOTIFICATIONS;
    notificationReadVersion.current += 1;
    serverUnreadCountRef.current = null;
    setServerUnreadNotificationCount(null);
    setNotificationError(null);
    setNotificationHasMore(false);
    setNotificationsInitialLoading(true);
    setNotificationsLoadingMore(false);
    setRealtimeUserId('');
    notificationCursor.current = undefined;
    notificationsLoaded.current = false;
    notificationPageRequest.current = false;
    followRequests.current.clear();
  }, []);

  const reloadSocialData = useCallback(async () => {
    const requestEpoch = dataEpoch.current;
    const requestGeneration = ++reloadGeneration.current;
    const requestReadVersion = notificationReadVersion.current;
    const activityVersion = activityRefreshGeneration.current;
    const isCurrentRequest = () =>
      requestEpoch === dataEpoch.current && requestGeneration === reloadGeneration.current;
    if (!notificationsLoaded.current) setNotificationsInitialLoading(true);
    try {
    const notificationUserPromise = getCurrentAppwriteUser();
    const unreadCountVersion = notificationReadVersion.current;
    notificationUserPromise
      .then(user => {
        if (isCurrentRequest()) setRealtimeUserId(user.$id);
        return getUnreadActivityCount(user.$id);
      })
      .then(count => {
        if (!isCurrentRequest() || activityVersion !== activityRefreshGeneration.current || unreadCountVersion !== notificationReadVersion.current) return;
        const nextCount = typeof count === 'number' ? count : null;
        serverUnreadCountRef.current = nextCount;
        setServerUnreadNotificationCount(nextCount);
      })
      .catch(() => undefined);
    const notificationPromise = notificationUserPromise
      .then(user => listNotificationsPage(user.$id, undefined, NOTIFICATION_PAGE_SIZE))
      .then(value => ({ status: 'fulfilled' as const, value }), reason => ({ status: 'rejected' as const, reason }));
    const { currentUser, follows, profiles: socialProfiles } = await loadSocialData();
    if (!isCurrentRequest()) return;

    resumePushNavigationAfterAuthenticatedRefresh();
    setRealtimeUserId(currentUser.$id);
    // These maintenance calls do not contribute to the first visible frame.
    // Run them after initial navigation/feed work so they cannot compete with
    // avatars and media for JS/native/network resources during startup.
    setTimeout(() => {
      if (requestEpoch !== dataEpoch.current) return;
      import('../services/pushNotifications')
        .then(({ registerPushTokenForCurrentUser }) => registerPushTokenForCurrentUser())
        .catch(() => undefined);
      import('../services/appwriteMediaAccess')
        .then(({ syncOwnedMediaAccessOnce }) => syncOwnedMediaAccessOnce())
        .catch(() => undefined);
      if (!mediaCleanupUsers.current.has(currentUser.$id)) {
        mediaCleanupUsers.current.add(currentUser.$id);
        import('../services/postUploadQueue')
          .then(({ cleanupAbandonedPostUploadsForCurrentUser }) =>
            cleanupAbandonedPostUploadsForCurrentUser(currentUser.$id))
          .catch(() => { mediaCleanupUsers.current.delete(currentUser.$id); });
      }
    }, 500);
    const ownProfile = socialProfiles.find(item => item.$id === currentUser.$id);
    const followingIds = new Set(
      follows.filter(item => item.followerId === currentUser.$id).map(item => item.followingId),
    );
    const followerIds = new Set(
      follows.filter(item => item.followingId === currentUser.$id).map(item => item.followerId),
    );

    const nextProfile = {
      avatar: ownProfile?.avatarUrl || '',
      bio: ownProfile?.bio || '',
      name: ownProfile?.name || currentUser.name || currentUser.email,
      username: ownProfile?.username || currentUser.email.split('@')[0],
    };
    setProfile(current => sameProfile(current, nextProfile) ? current : nextProfile);

    const mapConnections = (profiles: AppwriteProfileRow[]) =>
      profiles
        .filter(item => item.$id !== currentUser.$id)
        .map(item => ({
          id: item.$id,
          name: item.name || 'Roundup member',
          username: `@${item.username || 'roundup'}`,
          image: item.avatarUrl || '',
          following: followingIds.has(item.$id),
          followsYou: followerIds.has(item.$id),
          online: false,
        }));
    setConnections(current => {
      const next = mapConnections(socialProfiles);
      return sameConnections(current, next) ? current : next;
    });

    // The signed-in profile and follow state no longer wait on the separate
    // notification actor lookup. Keep fetching notifications concurrently.
    const notificationResult = await notificationPromise;
    if (!isCurrentRequest() || activityVersion !== activityRefreshGeneration.current) return;
    const notificationRows = notificationResult.status === 'fulfilled' ? notificationResult.value.rows : [];
    const notificationProfiles = notificationRows.length
      ? await loadProfileIdentitiesForUsers(notificationRows.map(row => row.actorId || '')).then(result => result.profiles).catch(() => [])
      : [];
    if (!isCurrentRequest() || activityVersion !== activityRefreshGeneration.current) return;
    const profiles = Array.from(new Map([...socialProfiles, ...notificationProfiles].map(profileRow => [profileRow.$id, profileRow])).values());
    if (notificationProfiles.length) setConnections(current => {
      const next = mapConnections(profiles);
      return sameConnections(current, next) ? current : next;
    });

    if (notificationResult.status === 'rejected') {
      setNotificationError(
        notificationResult.reason instanceof Error
          ? notificationResult.reason.message
          : 'Notifications could not be loaded.',
      );
      return;
    }

    setNotificationError(null);
    const mappedNotifications = mapNotificationRows(
      notificationRows
      .filter(row => row.recipientId === currentUser.$id)
      .sort((a, b) => Date.parse(b.$createdAt || '') - Date.parse(a.$createdAt || '')),
      profiles,
    );
    if (!notificationsLoaded.current) {
      notificationsLoaded.current = true;
      notificationCursor.current = notificationResult.value.nextCursor ?? notificationRows.at(-1)?.$id;
      setNotificationHasMore(Boolean(notificationResult.value.nextCursor));
      setNotifications(current => {
        const currentById = new Map(current.map(item => [item.id, item]));
        const next = requestReadVersion === notificationReadVersion.current
          ? mappedNotifications
          : mappedNotifications.map(item => ({ ...item, unread: currentById.get(item.id)?.unread ?? item.unread }));
        return sameNotifications(current, next) ? current : next;
      });
    } else {
      setNotifications(current => {
        const merged = new Map(current.map(item => [item.id, item]));
        mappedNotifications.forEach(item => merged.set(item.id,
          requestReadVersion !== notificationReadVersion.current && merged.has(item.id)
            ? { ...item, unread: merged.get(item.id)!.unread }
            : item));
        const next = [...merged.values()].sort((a, b) =>
          Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return sameNotifications(current, next) ? current : next;
      });
    }
    } finally {
      if (isCurrentRequest()) setNotificationsInitialLoading(false);
    }
  }, []);

  // Live activity is independent of profile/follow graph hydration. A new
  // notification must not wait for every social-data request to finish.
  const refreshActivity = useCallback(async () => {
    const epoch = dataEpoch.current;
    const generation = ++activityRefreshGeneration.current;
    const readVersion = notificationReadVersion.current;
    const valid = () => epoch === dataEpoch.current && generation === activityRefreshGeneration.current;
    try {
      const user = await getCurrentAppwriteUser();
      if (!valid()) return;
      const countPromise = getUnreadActivityCount(user.$id).then(count => {
        if (!valid() || readVersion !== notificationReadVersion.current) return;
        serverUnreadCountRef.current = typeof count === 'number' ? count : null;
        setServerUnreadNotificationCount(serverUnreadCountRef.current);
      }).catch(() => undefined);
      const page = await listNotificationsPage(user.$id, undefined, NOTIFICATION_PAGE_SIZE);
      if (!valid()) return;
      const identities = page.rows.length
        ? await loadProfileIdentitiesForUsers(page.rows.map(row => row.actorId || '')).then(result => result.profiles).catch(() => [])
        : [];
      if (!valid()) return;
      const mapped = mapNotificationRows(page.rows.filter(row => row.recipientId === user.$id), identities);
      if (!notificationsLoaded.current) {
        notificationsLoaded.current = true;
        notificationCursor.current = page.nextCursor ?? page.rows.at(-1)?.$id;
        setNotificationHasMore(Boolean(page.nextCursor));
      }
      setNotifications(current => {
        const merged = new Map(current.map(item => [item.id, item]));
        mapped.forEach(item => merged.set(item.id, readVersion !== notificationReadVersion.current && merged.has(item.id)
          ? { ...item, unread: merged.get(item.id)!.unread } : item));
        const next = [...merged.values()].sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return sameNotifications(current, next) ? current : next;
      });
      setNotificationError(null);
      await countPromise;
    } finally {
      if (valid()) setNotificationsInitialLoading(false);
    }
  }, []);

  const loadMoreNotifications = useCallback(async () => {
    if (notificationPageRequest.current || !notificationHasMore || !notificationCursor.current) return;
    notificationPageRequest.current = true;
    setNotificationsLoadingMore(true);
    const requestEpoch = dataEpoch.current;
    const requestGeneration = reloadGeneration.current;
    const activityVersion = activityRefreshGeneration.current;
    const requestReadVersion = notificationReadVersion.current;
    try {
      const currentUser = await getCurrentAppwriteUser();
      const page = await listNotificationsPage(
        currentUser.$id,
        notificationCursor.current,
        NOTIFICATION_PAGE_SIZE,
      );
      const profileResult = page.rows.length
        ? await loadProfileIdentitiesForUsers(page.rows.map(row => row.actorId || ''))
        : { profiles: [] as AppwriteProfileRow[] };
      if (
        requestEpoch !== dataEpoch.current ||
        requestGeneration !== reloadGeneration.current ||
        activityVersion !== activityRefreshGeneration.current
      ) return;
      const mapped = mapNotificationRows(page.rows, profileResult.profiles);
      setNotifications(current => {
        const merged = new Map(current.map(item => [item.id, item]));
        mapped.forEach(item => merged.set(item.id,
          requestReadVersion !== notificationReadVersion.current && merged.has(item.id)
            ? { ...item, unread: merged.get(item.id)!.unread }
            : item));
        const next = [...merged.values()].sort((a, b) =>
          Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
        return sameNotifications(current, next) ? current : next;
      });
      notificationCursor.current = page.nextCursor ?? page.rows.at(-1)?.$id ?? notificationCursor.current;
      setNotificationHasMore(Boolean(page.nextCursor));
      setNotificationError(null);
    } catch (cause) {
      if (
        requestEpoch === dataEpoch.current &&
        requestGeneration === reloadGeneration.current
      ) {
        setNotificationError(cause instanceof Error ? cause.message : 'Older notifications could not be loaded.');
      }
    } finally {
      notificationPageRequest.current = false;
      if (
        requestEpoch === dataEpoch.current &&
        requestGeneration === reloadGeneration.current
      ) setNotificationsLoadingMore(false);
    }
  }, [notificationHasMore]);

  const applyRealtimeProfile = useCallback((incoming: AppwriteProfileRow) => {
    clearSocialDataCache();
    cacheProfileIdentity(incoming);
    if (incoming.$id === realtimeUserId) {
      setProfile(current => {
        const next = {
          avatar: incoming.avatarUrl ?? current.avatar,
          bio: incoming.bio ?? current.bio,
          name: incoming.name ?? current.name,
          username: incoming.username ?? current.username,
        };
        return sameProfile(current, next) ? current : next;
      });
    }
    setConnections(current => {
      const next = current.map(connection => connection.id === incoming.$id ? {
        ...connection,
        image: incoming.avatarUrl ?? connection.image,
        name: incoming.name ?? connection.name,
        username: incoming.username ? `@${incoming.username.replace(/^@/, '')}` : connection.username,
      } : connection);
      return sameConnections(current, next) ? current : next;
    });
    setNotifications(current => {
      const next = current.map(notification => notification.actorId === incoming.$id ? {
        ...notification,
        image: incoming.avatarUrl ?? notification.image,
        name: incoming.name || incoming.username || notification.name,
      } : notification);
      return sameNotifications(current, next) ? current : next;
    });
  }, [realtimeUserId]);

  const realtimeProfileIdKey = useMemo(
    () => Array.from(new Set([
      realtimeUserId,
      ...connections.map(connection => connection.id),
      ...notifications.map(notification => notification.actorId || ''),
    ].filter(Boolean))).slice(0, 80).sort().join('|'),
    [connections, notifications, realtimeUserId],
  );
  useEffect(() => subscribeToProfileRows(
    realtimeProfileIdKey ? realtimeProfileIdKey.split('|') : [],
    applyRealtimeProfile,
  ), [applyRealtimeProfile, realtimeProfileIdKey]);

  useEffect(() => {
    if (!realtimeUserId) return;
    const epoch = dataEpoch.current;
    const rowRevisions = new Map<string, object>();
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const queueSocialRefresh = () => {
      if (refreshTimer) return;
      clearSocialDataCache();
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        reloadSocialData().catch(() => undefined);
      }, 120);
    };
    const notificationUnsubscribe = subscribeToTableRowsMatching<NotificationRow>('notifications', [realtimeEqual('recipientId', [realtimeUserId])], (row, events) => {
      if (!active || epoch !== dataEpoch.current) return;
      if (row.recipientId !== realtimeUserId) return;
      if (row.type === 'message' || row.type === 'dislike') return;
      if (!row.$id) return;
      const revision = {};
      rowRevisions.set(row.$id, revision);
      const previous = notificationsRef.current.find(item => item.id === row.$id);
      const deleted = events?.some(event => event.endsWith('.delete'));
      const connection = connectionsRef.current.find(item => item.id === row.actorId);
      const mapped = mapNotificationRows([row], connection ? [{
        $id: connection.id, name: connection.name, avatarUrl: connection.image,
      }] : [])[0];
      const incoming = previous && !connection ? { ...mapped, name: previous.name, image: previous.image } : mapped;
      const next = deleted
        ? notificationsRef.current.filter(item => item.id !== row.$id)
        : [incoming, ...notificationsRef.current.filter(item => item.id !== row.$id)]
          .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
      // Invalidate older HTTP snapshots before applying the row. Realtime is
      // already authoritative: neither the row nor its badge needs a refetch.
      activityRefreshGeneration.current += 1;
      notificationReadVersion.current += 1;
      notificationsRef.current = next;
      setNotifications(current => sameNotifications(current, next) ? current : next);
      const delta = Number(!deleted && !row.read) - Number(Boolean(previous?.unread));
      const isKnownDelta = Boolean(previous) || Boolean(events?.some(event => event.endsWith('.create')));
      if (isKnownDelta && serverUnreadCountRef.current !== null) {
        serverUnreadCountRef.current = Math.max(0, serverUnreadCountRef.current + delta);
        setServerUnreadNotificationCount(serverUnreadCountRef.current);
      }
      if (!deleted && row.actorId) {
        loadProfileIdentitiesForUsers([row.actorId]).then(({ profiles }) => {
          if (!active || epoch !== dataEpoch.current || rowRevisions.get(row.$id) !== revision) return;
          profiles.forEach(applyRealtimeProfile);
        }).catch(() => undefined).finally(() => {
          if (rowRevisions.get(row.$id) === revision) rowRevisions.delete(row.$id);
        });
      } else rowRevisions.delete(row.$id);
      // The app-level device event has one refresh owner below. Do not also
      // queue a social refresh here or every notification performs duplicate
      // profile/follow/notification requests.
      DeviceEventEmitter.emit('roundup:notification-received', row);
    });
    const messageUnsubscribe = subscribeToTableRows<any>('messages', (row, events) => {
      if (row.senderId && row.senderId !== realtimeUserId && !row.deliveredAt && !events?.some(event => event.endsWith('.delete'))) {
        acknowledgeMessageDelivery([row.$id], realtimeUserId).catch(() => undefined);
      }
      DeviceEventEmitter.emit('roundup:direct-message-updated', { conversationId: row.roomId, ownerId: realtimeUserId, row, events });
    });
    const followUnsubscribe = subscribeToTableRowsMatching<any>('follows', [realtimeOr([
      realtimeEqual('followerId', [realtimeUserId]),
      realtimeEqual('followingId', [realtimeUserId]),
    ])], row => {
      if (row.followerId === realtimeUserId || row.followingId === realtimeUserId) {
        DeviceEventEmitter.emit('roundup:social-graph-updated', {
          userIds: [row.followerId, row.followingId].filter(Boolean),
        });
        queueSocialRefresh();
      }
    });
    const followRequestUnsubscribe = subscribeToTableRowsMatching<any>('follow_requests', [realtimeOr([
      realtimeEqual('requesterId', [realtimeUserId]),
      realtimeEqual('recipientId', [realtimeUserId]),
    ])], row => {
      if (row.requesterId === realtimeUserId || row.recipientId === realtimeUserId) {
        DeviceEventEmitter.emit('roundup:follow-request-updated', {
          recipientId: row.recipientId,
          requesterId: row.requesterId,
        });
      }
    });
    return () => {
      active = false;
      rowRevisions.clear();
      notificationUnsubscribe();
      messageUnsubscribe();
      followUnsubscribe();
      followRequestUnsubscribe();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [applyRealtimeProfile, realtimeUserId, reloadSocialData]);

  useEffect(() => {
    reloadSocialData().catch(() => undefined);
  }, [reloadSocialData]);

  useEffect(() => {
    let notificationRefreshTimer: ReturnType<typeof setTimeout> | undefined;
    const queueNotificationRefresh = () => {
      invalidateAppwriteTableReadCache('notifications');
      if (notificationRefreshTimer) return;
      notificationRefreshTimer = setTimeout(() => {
        notificationRefreshTimer = undefined;
        refreshActivity().catch(() => undefined);
      }, 100);
    };
    const notificationSubscription = DeviceEventEmitter.addListener(
      'roundup:notification-received',
      (data?: { type?: string; recipientId?: string }) => {
        if (data?.recipientId && data.recipientId !== realtimeUserId) return;
        if (data?.type === 'message') return;
        queueNotificationRefresh();
      },
    );
    const realtimeConnected = DeviceEventEmitter.addListener('roundup:realtime-connected', queueNotificationRefresh);
    const notificationOpenedSubscription = DeviceEventEmitter.addListener(
      'roundup:notification-opened',
      ({ notificationId }: { notificationId?: string } = {}) => {
        if (!notificationId) return;
        const requestEpoch = dataEpoch.current;
        const wasUnread = notificationsRef.current.some(item => item.id === notificationId && item.unread);
        const readVersion = ++notificationReadVersion.current;
        const previousServerCount = serverUnreadCountRef.current;
        if (wasUnread && previousServerCount !== null) {
          const nextCount = Math.max(0, previousServerCount - 1);
          serverUnreadCountRef.current = nextCount;
          setServerUnreadNotificationCount(nextCount);
        }
        setNotifications(current => current.map(item =>
          item.id === notificationId ? { ...item, unread: false } : item));
        markAppwriteNotificationRead(notificationId)
          .then(() => {
            getCurrentAppwriteUser()
              .then(user => getUnreadActivityCount(user.$id))
              .then(count => {
                if (requestEpoch !== dataEpoch.current || readVersion !== notificationReadVersion.current || typeof count !== 'number') return;
                serverUnreadCountRef.current = count;
                setServerUnreadNotificationCount(count);
              })
              .catch(() => undefined);
          })
          .catch(() => {
            if (requestEpoch !== dataEpoch.current) return;
            if (wasUnread) {
              setNotifications(current => current.map(item => item.id === notificationId && !item.unread
                ? { ...item, unread: true }
                : item));
            }
            if (readVersion === notificationReadVersion.current) {
              serverUnreadCountRef.current = previousServerCount;
              setServerUnreadNotificationCount(previousServerCount);
            }
          });
      },
    );
    let interval: ReturnType<typeof setInterval> | undefined;
    const startForegroundSync = () => {
      if (interval) return;
      interval = setInterval(() => reloadSocialData().catch(() => undefined), FOREGROUND_SYNC_INTERVAL_MS);
    };
    const stopForegroundSync = () => {
      if (!interval) return;
      clearInterval(interval);
      interval = undefined;
    };
    if (AppState.currentState === 'active') startForegroundSync();
    const appStateSubscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        invalidateAppwriteTableReadCache('notifications');
        reloadSocialData().catch(() => undefined);
        startForegroundSync();
      } else {
        stopForegroundSync();
      }
    });
    return () => {
      notificationSubscription.remove();
      notificationOpenedSubscription.remove();
      realtimeConnected.remove();
      appStateSubscription.remove();
      if (notificationRefreshTimer) clearTimeout(notificationRefreshTimer);
      stopForegroundSync();
    };
  }, [refreshActivity, realtimeUserId, reloadSocialData]);

  const markAllNotificationsRead = useCallback(() => {
    const unreadIds = notificationsRef.current.filter(item => item.unread).map(item => item.id);
    const requestEpoch = dataEpoch.current;
    const readVersion = ++notificationReadVersion.current;
    const previousServerCount = serverUnreadCountRef.current;
    const unreadIdSet = new Set(unreadIds);
    serverUnreadCountRef.current = 0;
    setServerUnreadNotificationCount(0);
    if (unreadIds.length) {
      setNotifications(current => current.map(item => item.unread ? { ...item, unread: false } : item));
    }
    markAllAppwriteNotificationsRead(unreadIds).then(result => {
      if (result !== 'loaded' || requestEpoch !== dataEpoch.current) return;
      getCurrentAppwriteUser()
        .then(user => getUnreadActivityCount(user.$id))
        .then(count => {
          if (readVersion !== notificationReadVersion.current || requestEpoch !== dataEpoch.current) return;
          // The legacy write only marks the rows loaded on this device. When
          // an exact count query is unavailable, do not resurrect those rows
          // in the badge (or hide unread rows on older pages).
          const nextCount = typeof count === 'number'
            ? count
            : previousServerCount === null
              ? null
              : Math.max(0, previousServerCount - unreadIds.length);
          serverUnreadCountRef.current = nextCount;
          setServerUnreadNotificationCount(nextCount);
        })
        .catch(() => {
          if (readVersion !== notificationReadVersion.current || requestEpoch !== dataEpoch.current) return;
          serverUnreadCountRef.current = previousServerCount;
          setServerUnreadNotificationCount(previousServerCount);
        });
    }).catch(() => {
      if (requestEpoch !== dataEpoch.current) return;
      if (readVersion === notificationReadVersion.current) {
        serverUnreadCountRef.current = previousServerCount;
        setServerUnreadNotificationCount(previousServerCount);
      }
      setNotifications(current => current.map(item => unreadIdSet.has(item.id) && !item.unread
        ? { ...item, unread: true }
        : item));
    });
  }, []);

  const markNotificationRead = useCallback((id: string) => {
    const requestEpoch = dataEpoch.current;
    const wasUnread = notificationsRef.current.some(item => item.id === id && item.unread);
    const readVersion = wasUnread ? ++notificationReadVersion.current : notificationReadVersion.current;
    const previousServerCount = serverUnreadCountRef.current;
    if (wasUnread && previousServerCount !== null) {
      const nextCount = Math.max(0, previousServerCount - 1);
      serverUnreadCountRef.current = nextCount;
      setServerUnreadNotificationCount(nextCount);
    }
    markAppwriteNotificationRead(id).catch(() => {
      if (requestEpoch !== dataEpoch.current) return;
      if (wasUnread && readVersion === notificationReadVersion.current) {
        serverUnreadCountRef.current = previousServerCount;
        setServerUnreadNotificationCount(previousServerCount);
      }
      setNotifications(current => current.map(item => item.id === id && !item.unread
        ? { ...item, unread: true }
        : item));
    });
    setNotifications(current => current.map(item => item.id === id && item.unread
      ? { ...item, unread: false }
      : item));
  }, []);

  const toggleFollowing = useCallback(async (id: string) => {
    const wasFollowing = connectionsRef.current.find(item => item.id === id)?.following ?? false;
    if (followRequests.current.has(id)) return wasFollowing;
    followRequests.current.add(id);
    setConnections(current => current.map(item => item.id === id ? { ...item, following: !wasFollowing } : item));
    try {
      const following = await toggleAppwriteFollow(id);
      DeviceEventEmitter.emit('roundup:follow-state-changed', { userId: id, following });
      return following;
    } catch (error) {
      setConnections(current => current.map(item => item.id === id ? { ...item, following: wasFollowing } : item));
      throw error;
    } finally {
      followRequests.current.delete(id);
    }
  }, []);

  const updateProfile = useCallback(async (changes: Partial<ProfileData>) => {
    const previousProfile = profileRef.current;
    setProfile(current => ({ ...current, ...changes }));
    try {
      const { currentUser } = await loadSocialData();
      await updateAppwriteProfile(currentUser.$id, {
        avatarUrl: changes.avatar,
        bio: changes.bio,
        name: changes.name,
        username: changes.username,
      });
    } catch (error) {
      setProfile(current => rollbackOptimisticFields(current, previousProfile, changes));
      throw error;
    }
  }, []);

  const unreadNotificationCount = useMemo(() => Math.max(
    notifications.filter(item => item.unread).length,
    serverUnreadNotificationCount ?? 0,
  ), [notifications, serverUnreadNotificationCount]);
  const actions = useMemo<AppActions>(() => ({ reloadSocialData, resetAppData, toggleFollowing, updateProfile }),
    [reloadSocialData, resetAppData, toggleFollowing, updateProfile]);
  const profileValue = useMemo<AppProfile>(() => ({ currentUserId: realtimeUserId, profile }), [profile, realtimeUserId]);
  const connectionsValue = useMemo<AppConnections>(() => ({ connections, currentUserId: realtimeUserId }),
    [connections, realtimeUserId]);

  const value = useMemo<AppDataContextValue>(
    () => ({
      connections,
      currentUserId: realtimeUserId,
      notificationError,
      notifications,
      profile,
      resetAppData,
      unreadNotificationCount,
      markNotificationRead,
      loadMoreNotifications,
      markAllNotificationsRead,
      notificationHasMore,
      notificationsInitialLoading,
      notificationsLoadingMore,
      reloadSocialData,
      toggleFollowing,
      updateProfile,
    }),
    [connections, loadMoreNotifications, markAllNotificationsRead, markNotificationRead, notificationError, notificationHasMore, notifications, notificationsInitialLoading, notificationsLoadingMore, profile, realtimeUserId, reloadSocialData, resetAppData, toggleFollowing, unreadNotificationCount, updateProfile],
  );

  return (
    <AppActionsContext.Provider value={actions}>
      <AppProfileContext.Provider value={profileValue}>
        <AppConnectionsContext.Provider value={connectionsValue}>
          <UnreadNotificationCountContext.Provider value={unreadNotificationCount}>
            <AppDataContext.Provider value={value}>{children}</AppDataContext.Provider>
          </UnreadNotificationCountContext.Provider>
        </AppConnectionsContext.Provider>
      </AppProfileContext.Provider>
    </AppActionsContext.Provider>
  );
}

export function useAppData() {
  const value = useContext(AppDataContext);
  if (!value) throw new Error('useAppData must be used inside AppDataProvider');
  return value;
}

export function useAppActions() {
  const value = useContext(AppActionsContext);
  if (!value) throw new Error('useAppActions must be used inside AppDataProvider');
  return value;
}

export function useAppProfile() {
  const value = useContext(AppProfileContext);
  if (!value) throw new Error('useAppProfile must be used inside AppDataProvider');
  return value;
}

export function useAppConnections() {
  const value = useContext(AppConnectionsContext);
  if (!value) throw new Error('useAppConnections must be used inside AppDataProvider');
  return value;
}

export function useUnreadNotificationCount() {
  const value = useContext(UnreadNotificationCountContext);
  if (value === null) throw new Error('useUnreadNotificationCount must be used inside AppDataProvider');
  return value;
}
