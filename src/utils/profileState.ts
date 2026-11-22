/** Keeps follower totals aligned with the server's authoritative follow state. */
export function canViewProfileContent({
  ownerId,
  viewerId,
  isPrivate,
  isFollowing,
}: {
  ownerId: string;
  viewerId: string;
  isPrivate: boolean;
  isFollowing: boolean;
}) {
  if (!ownerId || !viewerId) return false;
  return ownerId === viewerId || !isPrivate || isFollowing;
}

export function reconcileFollowerCount(
  count: number,
  previousFollowing: boolean,
  actualFollowing: boolean,
) {
  if (previousFollowing === actualFollowing) return Math.max(0, count);
  return Math.max(0, count + (actualFollowing ? 1 : -1));
}

export function shouldSyncConnectionTab(
  current: 'Followers' | 'Following',
  requested?: string,
): requested is 'Followers' | 'Following' {
  return (requested === 'Followers' || requested === 'Following') && requested !== current;
}

/**
 * Roll back only optimistic fields that still contain our submitted value.
 * A newer realtime profile update must never be overwritten by a failed save.
 */
export function rollbackOptimisticFields<T extends Record<string, unknown>>(
  current: T,
  previous: T,
  optimistic: Partial<T>,
): T {
  const next = { ...current };
  (Object.keys(optimistic) as Array<keyof T>).forEach(key => {
    if (current[key] === optimistic[key]) next[key] = previous[key];
  });
  return next;
}

export function createProfileShareMessage({
  name,
  userId,
  username,
}: {
  name?: string;
  userId: string;
  username?: string;
}) {
  const normalizedUsername = username?.trim().replace(/^@/, '');
  const label = normalizedUsername ? `@${normalizedUsername}` : name?.trim() || 'this profile';
  const safeUserId = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(userId) ? userId : '';
  return safeUserId
    ? `Follow ${label} on Roundup:\nroundup://profile/${safeUserId}`
    : `Follow ${label} on Roundup.`;
}


