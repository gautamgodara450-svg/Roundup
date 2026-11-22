import React, { memo, useEffect, useState } from 'react';
import { Alert, DeviceEventEmitter, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Text } from './AppText';

import { useAppActions, useAppProfile } from '../context/AppDataContext';
import { loadSocialDataForUsers } from '../services/appwriteSocial';
import { cancelFollowRequest, createFollowRequest, listPendingFollowRequestRecipientIds } from '../services/appwriteFollowRequests';

import { useAppearance, type AppearanceColors } from '../context/AppearanceContext';
type FollowStatus = { following: boolean; requested: boolean; privateAccount: boolean };
const statusById = new Map<string, FollowStatus>();
const listeners = new Map<string, Set<(status: FollowStatus | null) => void>>();
const queuedIds = new Set<string>();
const updatingIds = new Set<string>();
const revisions = new Map<string, number>();
let activeViewerId = '';
let loadTimer: ReturnType<typeof setTimeout> | undefined;
let loadGeneration = 0;

function emitStatus(userId: string, status: FollowStatus) {
  revisions.set(userId, (revisions.get(userId) ?? 0) + 1);
  statusById.set(userId, status);
  listeners.get(userId)?.forEach(listener => listener(status));
}

function queueStatus(userId: string) {
  if (!userId || !activeViewerId) return;
  queuedIds.add(userId);
  if (loadTimer) return;
  loadTimer = setTimeout(async () => {
    loadTimer = undefined;
    const ids = [...queuedIds].slice(0, 50);
    ids.forEach(id => queuedIds.delete(id));
    const generation = loadGeneration;
    const requestedRevisions = new Map(ids.map(id => [id, revisions.get(id) ?? 0]));
    try {
      const social = await loadSocialDataForUsers(ids);
      const profiles = new Map(social.profiles.map(profile => [profile.$id, profile]));
      const following = new Set(social.follows.map(follow => follow.followingId));
      const privateIds = ids.filter(id => profiles.get(id)?.isPrivate && !following.has(id));
      const requested = await listPendingFollowRequestRecipientIds(privateIds).catch(() => new Set<string>());
      if (generation !== loadGeneration || social.currentUser.$id !== activeViewerId) return;
      ids.forEach(id => {
        if (updatingIds.has(id) || requestedRevisions.get(id) !== (revisions.get(id) ?? 0)) return;
        emitStatus(id, {
        following: following.has(id),
        requested: requested.has(id),
        privateAccount: Boolean(profiles.get(id)?.isPrivate),
        });
      });
    } catch {
      // Keep the action retryable without showing an incorrect follow state.
      if (generation === loadGeneration) ids.forEach(id => {
        if (!statusById.has(id)) listeners.get(id)?.forEach(listener => listener(null));
      });
    } finally {
      if (queuedIds.size) queueStatus([...queuedIds][0]);
    }
  }, 35);
}

function subscribeStatus(viewerId: string, userId: string, listener: (status: FollowStatus | null) => void) {
  if (activeViewerId !== viewerId) {
    activeViewerId = viewerId;
    loadGeneration += 1;
    statusById.clear();
    queuedIds.clear();
    updatingIds.clear();
    revisions.clear();
    if (loadTimer) clearTimeout(loadTimer);
    loadTimer = undefined;
  }
  const group = listeners.get(userId) ?? new Set();
  group.add(listener);
  listeners.set(userId, group);
  const cached = statusById.get(userId);
  if (cached) listener(cached);
  else queueStatus(userId);
  return () => {
    group.delete(listener);
    if (!group.size) listeners.delete(userId);
  };
}

type Props = { userId: string; name?: string; inverse?: boolean; compact?: boolean; hideWhenFollowing?: boolean };

export default memo(function InlineFollowButton({ userId, name = 'user', inverse = false, compact = false, hideWhenFollowing = false }: Props) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => getStyles(palette), [palette]);
  const { currentUserId } = useAppProfile();
  const { toggleFollowing } = useAppActions();
  const [snapshot, setSnapshot] = useState(() => ({ viewerId: currentUserId, userId,
    status: (activeViewerId === currentUserId ? statusById.get(userId) : undefined) as FollowStatus | null | undefined }));
  const status = snapshot.viewerId === currentUserId && snapshot.userId === userId ? snapshot.status : undefined;
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const setStatus = (next: FollowStatus | null | undefined) => setSnapshot({ viewerId: currentUserId, userId, status: next });
    setStatus(activeViewerId === currentUserId ? statusById.get(userId) : undefined);
    if (!currentUserId || !userId || userId === currentUserId) return undefined;
    const unsubscribe = subscribeStatus(currentUserId, userId, setStatus);
    const socialUpdate = DeviceEventEmitter.addListener('roundup:social-graph-updated', event => {
      if (event?.userIds?.includes(userId)) queueStatus(userId);
    });
    const followUpdate = DeviceEventEmitter.addListener('roundup:follow-state-changed', event => {
      if (event?.userId !== userId || typeof event.following !== 'boolean') return;
      const current = statusById.get(userId);
      if (current) emitStatus(userId, { ...current, following: event.following, requested: false });
      else queueStatus(userId);
    });
    const requestUpdate = DeviceEventEmitter.addListener('roundup:follow-request-updated', event => {
      if (event?.recipientId === userId) queueStatus(userId);
    });
    return () => { unsubscribe(); socialUpdate.remove(); followUpdate.remove(); requestUpdate.remove(); };
  }, [currentUserId, userId]);

  if (!currentUserId || !userId || userId === currentUserId || (hideWhenFollowing && status?.following)) return null;
  if (status === undefined) return <View pointerEvents="none" style={[styles.placeholder, compact && styles.compact]} />;
  const selected = Boolean(status?.following || status?.requested);
  const label = status === null ? 'Retry' : status.following ? 'Following' : status.requested ? 'Requested' : 'Follow';
  return (
    <TouchableOpacity
      accessibilityLabel={status === undefined ? `Loading follow status for ${name}` : status === null ? `Retry follow status for ${name}` : `${status.following ? 'Unfollow' : status.requested ? 'Cancel follow request to' : 'Follow'} ${name}`}
      accessibilityRole="button"
      accessibilityState={{ busy: updating || status === undefined, disabled: updating || status === undefined, selected }}
      activeOpacity={0.75}
      disabled={updating || status === undefined}
      onPress={event => {
        event.stopPropagation();
        if (status === null) { setSnapshot({ viewerId: currentUserId, userId, status: undefined }); queueStatus(userId); return; }
        if (!status || updatingIds.has(userId)) return;
        updatingIds.add(userId);
        const mutationGeneration = loadGeneration;
        setUpdating(true);
        const previous = status;
        const optimistic = status.following
          ? { ...status, following: false, requested: false }
          : status.privateAccount
            ? { ...status, requested: !status.requested }
            : { ...status, following: true, requested: false };
        emitStatus(userId, optimistic);
        const request = status.following || !status.privateAccount
          ? toggleFollowing(userId).then(following => ({ ...status, following, requested: false }))
          : status.requested
            ? cancelFollowRequest(userId).then(() => ({ ...status, requested: false }))
            : createFollowRequest(userId).then(() => ({ ...status, requested: true }));
        request.then(next => {
          if (mutationGeneration === loadGeneration) emitStatus(userId, next);
        }).catch(error => {
          if (mutationGeneration !== loadGeneration) return;
          emitStatus(userId, previous);
          Alert.alert('Could not update follow', error instanceof Error ? error.message : 'Please try again.');
        }).finally(() => {
          if (mutationGeneration === loadGeneration) updatingIds.delete(userId);
          setUpdating(false);
        });
      }}
      style={[styles.button, compact && styles.compact, selected && styles.selected, inverse && styles.inverse]}>
      <Text style={[styles.label, selected && styles.selectedLabel, inverse && styles.inverseLabel]}>
        {label}
      </Text>
    </TouchableOpacity>
  );
});

const createStyles = (palette: AppearanceColors) => StyleSheet.create({
  button: { alignItems: 'center', backgroundColor: palette.onSurface, borderRadius: 14, justifyContent: 'center', minHeight: 30, minWidth: 70, paddingHorizontal: 10 },
  compact: { minHeight: 27, minWidth: 62, paddingHorizontal: 7 },
  placeholder: { minHeight: 30, minWidth: 70 },
  selected: { backgroundColor: palette.secondaryContainer },
  inverse: { backgroundColor: 'rgba(255,255,255,0.22)' },
  label: { color: palette.surface, fontSize: 11, fontWeight: '700' },
  selectedLabel: { color: palette.onSurface },
  inverseLabel: { color: '#FFFFFF' },
});

const stylesByPalette = new WeakMap<AppearanceColors, ReturnType<typeof createStyles>>();

function getStyles(palette: AppearanceColors): ReturnType<typeof createStyles> {
  let styles = stylesByPalette.get(palette);
  if (!styles) {
    styles = createStyles(palette);
    stylesByPalette.set(palette, styles);
  }
  return styles;
}
