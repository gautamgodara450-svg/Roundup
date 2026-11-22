import { AppwriteRequestError, appwriteRequest, executeAppwriteFunction } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';
import { readOfflineCache, writeOfflineCache } from './offlineCache';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const PROFILES_TABLE_ID = 'profiles';
const FOLLOWS_TABLE_ID = 'follows';
const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;
const SOCIAL_CACHE_TTL_MS = 45_000;
const APPWRITE_QUERY_VALUE_LIMIT = 100;
let socialCache: { expiresAt: number; userId: string; value: Awaited<ReturnType<typeof fetchSocialData>> } | undefined;
let socialLoadInFlight: {
  promise: Promise<Awaited<ReturnType<typeof fetchSocialData>>>;
  userId: string;
} | undefined;
export type ProfileSummary = {
  followers: number;
  following: number;
  media: number;
  text: number;
  videos: number;
};
export class ProfileSummaryUnavailableError extends Error {}
const profileSummaryInflight = new Map<string, Promise<ProfileSummary>>();
const profileIdentityCache = new Map<string, AppwriteProfileRow>();
const profileIdentityFreshUntil = new Map<string, number>();
const profileIdentityRequests = new Map<string, Promise<AppwriteProfileRow | undefined>>();
const PROFILE_IDENTITY_TTL_MS = 60_000;
let profileCacheOwnerId = '';
let profileCacheWriteTimer: ReturnType<typeof setTimeout> | undefined;
let profileIdentityGeneration = 0;

export function clearSocialDataCache() {
  socialCache = undefined;
  socialLoadInFlight = undefined;
  profileSummaryInflight.clear();
}

export function clearProfileIdentityCache() {
  profileIdentityGeneration += 1;
  profileCacheOwnerId = '';
  profileIdentityCache.clear();
  profileIdentityFreshUntil.clear();
  profileIdentityRequests.clear();
  if (profileCacheWriteTimer) clearTimeout(profileCacheWriteTimer);
  profileCacheWriteTimer = undefined;
}

export type AppwriteProfileRow = {
  $id: string;
  $createdAt?: string;
  avatarUrl?: string;
  bio?: string;
  isPrivate?: boolean;
  name?: string;
  previousUsername?: string;
  username?: string;
};

export type FollowRow = {
  $id: string;
  followerId: string;
  followingId: string;
};

export function getCachedProfile(userId?: string): AppwriteProfileRow | undefined {
  return userId ? profileIdentityCache.get(userId) : undefined;
}

export function cacheProfileIdentity(profile: AppwriteProfileRow) {
  if (!profile.$id) return;
  if (profileCacheOwnerId) cacheProfiles(profileCacheOwnerId, [profile]);
  else {
    profileIdentityCache.set(profile.$id, { ...profileIdentityCache.get(profile.$id), ...profile });
    profileIdentityFreshUntil.set(profile.$id, Date.now() + PROFILE_IDENTITY_TTL_MS);
  }
}

export async function hydrateProfileIdentityCache(ownerId: string | null) {
  if (!ownerId || profileCacheOwnerId === ownerId) return;
  const generation = profileIdentityGeneration;
  const cached = await readOfflineCache<AppwriteProfileRow[]>('profile-identities-v1', ownerId);
  if (generation !== profileIdentityGeneration || (profileCacheOwnerId && profileCacheOwnerId !== ownerId)) return;
  profileCacheOwnerId = ownerId;
  cached?.forEach(profile => {
    if (profile.$id) profileIdentityCache.set(profile.$id, profile);
  });
}

function cacheProfiles(ownerId: string, profiles: AppwriteProfileRow[]) {
  if (profileCacheOwnerId && profileCacheOwnerId !== ownerId) {
    profileIdentityGeneration += 1;
    profileIdentityCache.clear();
    profileIdentityFreshUntil.clear();
    profileIdentityRequests.clear();
  }
  profileCacheOwnerId = ownerId;
  const freshUntil = Date.now() + PROFILE_IDENTITY_TTL_MS;
  profiles.forEach(profile => {
    if (!profile.$id) return;
    profileIdentityCache.set(profile.$id, {
      ...profileIdentityCache.get(profile.$id),
      ...profile,
    });
    profileIdentityFreshUntil.set(profile.$id, freshUntil);
  });
  if (profileCacheWriteTimer) clearTimeout(profileCacheWriteTimer);
  profileCacheWriteTimer = setTimeout(() => {
    profileCacheWriteTimer = undefined;
    const values = [...profileIdentityCache.values()].slice(-300);
    writeOfflineCache('profile-identities-v1', ownerId, values).catch(() => undefined);
  }, 120);
}

export type SocialConnectionPage = {
  items: Array<AppwriteProfileRow & { following: boolean }>;
  nextCursor?: string;
};

async function listRows<T>(tableId: string, filters: string[] = [], limit?: number): Promise<T[]> {
  const params = new URLSearchParams({ total: 'false' });
  if (limit) params.append('queries[]', `limit(${limit})`);
  filters.forEach(filter => params.append('queries[]', filter));
  const result = await appwriteRequest<{ rows?: T[] }>(
    `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`,
  );
  return result.rows ?? [];
}

function inBatches<T>(values: T[], size = APPWRITE_QUERY_VALUE_LIMIT): T[][] {
  const batches: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    batches.push(values.slice(offset, offset + size));
  }
  return batches;
}

async function fetchSocialData() {
  const currentUser = await getCurrentAppwriteUser();
  // Context needs the signed-in profile and a small relationship cache only.
  // Feed/search/followers use their own paginated targeted queries.
  const [outgoingRows, incomingRows] = await Promise.all([
    listRows<FollowRow>(FOLLOWS_TABLE_ID, [`equal("followerId",${JSON.stringify([currentUser.$id])})`], 100),
    listRows<FollowRow>(FOLLOWS_TABLE_ID, [`equal("followingId",${JSON.stringify([currentUser.$id])})`], 100),
  ]);
  const followRows = Array.from(new Map([...outgoingRows, ...incomingRows]
    .map(follow => [`${follow.followerId}:${follow.followingId}`, follow])).values());
  const relatedUserIds = [...new Set([
    currentUser.$id,
    ...followRows.map(row => row.followerId),
    ...followRows.map(row => row.followingId),
  ])];
  const profileRows = (await Promise.all(inBatches(relatedUserIds).map(ids =>
    listRows<AppwriteProfileRow>(
      PROFILES_TABLE_ID,
      [`equal("$id",${JSON.stringify(ids)})`],
      ids.length,
    ),
  ))).flat();
  const profiles = Array.from(
    new Map(profileRows.map(profile => [profile.$id, profile])).values(),
  );
  cacheProfiles(currentUser.$id, profiles);
  return { currentUser, profiles, follows: followRows };
}

export async function loadSocialData() {
  const currentUser = await getCurrentAppwriteUser();
  if (socialCache && socialCache.userId === currentUser.$id && socialCache.expiresAt > Date.now()) {
    return socialCache.value;
  }
  if (!socialLoadInFlight || socialLoadInFlight.userId !== currentUser.$id) {
    const promise = (async () => {
      const value = await fetchSocialData();
      socialCache = { expiresAt: Date.now() + SOCIAL_CACHE_TTL_MS, userId: value.currentUser.$id, value };
      return value;
    })();
    socialLoadInFlight = { promise, userId: currentUser.$id };
    promise.finally(() => {
      if (socialLoadInFlight?.promise === promise) socialLoadInFlight = undefined;
    }).catch(() => undefined);
  }
  return socialLoadInFlight.promise;
}

/**
 * Feed screens only need the authors currently on screen and the current
 * user's follow rows. Avoid downloading every profile/follow as Roundup grows.
 */
export async function loadSocialDataForUsers(userIds: string[]) {
  const currentUser = await getCurrentAppwriteUser();
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (!uniqueIds.length) return { currentUser, profiles: [] as AppwriteProfileRow[], follows: [] as FollowRow[] };
  const batches = inBatches(uniqueIds);
  const profileBatches = await Promise.all(batches.map(ids => listRows<AppwriteProfileRow>(
    PROFILES_TABLE_ID,
    [`equal("$id",${JSON.stringify(ids)})`],
    ids.length,
  )));
  let follows: FollowRow[];
  try {
    follows = (await Promise.all(batches.map(ids => listRows<FollowRow>(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([currentUser.$id])})`,
      `equal("followingId",${JSON.stringify(ids)})`,
    ], ids.length)))).flat();
  } catch (error) {
    if (!(error instanceof AppwriteRequestError) || (error.status !== 400 && error.status !== 422)) {
      throw error;
    }
    // Some projects do not yet have the compound followerId + followingId
    // index. Fall back to the current user's own outgoing rows so a missing
    // index/function deployment can never take the whole feed offline.
    const targetIds = new Set(uniqueIds);
    const matched: FollowRow[] = [];
    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({ total: 'false' });
      params.append('queries[]', `equal("followerId",${JSON.stringify([currentUser.$id])})`);
      params.append('queries[]', 'limit(100)');
      if (cursor) params.append('queries[]', `cursorAfter("${cursor}")`);
      const result = await appwriteRequest<{ rows?: FollowRow[] }>(
        `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows?${params.toString()}`,
      );
      const rows = result.rows ?? [];
      matched.push(...rows.filter(row => targetIds.has(row.followingId)));
      cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
    } while (cursor && matched.length < targetIds.size);
    follows = matched;
  }
  const profiles = profileBatches.flat();
  cacheProfiles(currentUser.$id, profiles);
  return { currentUser, profiles, follows };
}

/**
 * Lightweight identity hydration for feeds that only render author name and
 * avatar. It deliberately skips follow lookups so first paint is not held by
 * relationship data the caller will not use.
 */
export async function loadProfileIdentitiesForUsers(userIds: string[]) {
  const currentUser = await getCurrentAppwriteUser();
  if (profileCacheOwnerId && profileCacheOwnerId !== currentUser.$id) {
    profileIdentityGeneration += 1;
    profileIdentityCache.clear();
    profileIdentityFreshUntil.clear();
    profileIdentityRequests.clear();
  }
  profileCacheOwnerId = currentUser.$id;
  const generation = profileIdentityGeneration;
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  if (!uniqueIds.length) {
    return { currentUser, profiles: [] as AppwriteProfileRow[] };
  }
  const now = Date.now();
  const idsToFetch = uniqueIds.filter(id =>
    (profileIdentityFreshUntil.get(id) ?? 0) <= now && !profileIdentityRequests.has(id));

  // Share one batched request between every screen asking for an overlapping
  // author set. Without this, Home, notifications and chat could request the
  // same avatar/profile three times during the first render.
  inBatches(idsToFetch).forEach(ids => {
    const batchRequest = listRows<AppwriteProfileRow>(
      PROFILES_TABLE_ID,
      [`equal("$id",${JSON.stringify(ids)})`],
      ids.length,
    ).then(rows => {
      if (generation === profileIdentityGeneration && profileCacheOwnerId === currentUser.$id) {
        cacheProfiles(currentUser.$id, rows);
      }
      return rows;
    });
    ids.forEach(id => {
      const request = batchRequest.then(rows => rows.find(profile => profile.$id === id));
      profileIdentityRequests.set(id, request);
      request.finally(() => {
        if (profileIdentityRequests.get(id) === request) profileIdentityRequests.delete(id);
      }).catch(() => undefined);
    });
  });

  await Promise.all(uniqueIds.map(id => profileIdentityRequests.get(id)).filter(Boolean));
  if (generation !== profileIdentityGeneration || profileCacheOwnerId !== currentUser.$id) {
    return { currentUser, profiles: [] as AppwriteProfileRow[] };
  }
  const profiles = uniqueIds.flatMap(id => {
    const profile = profileIdentityCache.get(id);
    return profile ? [profile] : [];
  });
  return { currentUser, profiles };
}

export async function listFollowerIds(userId: string): Promise<Set<string>> {
  const followerIds = new Set<string>();
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ total: 'false' });
    params.append('queries[]', `equal("followingId",${JSON.stringify([userId])})`);
    params.append('queries[]', 'limit(100)');
    if (cursor) params.append('queries[]', `cursorAfter("${cursor}")`);
    const result = await appwriteRequest<{ rows?: FollowRow[] }>(
      `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows?${params.toString()}`,
    );
    if (!Array.isArray(result?.rows)) throw new Error('Could not verify follower list.');
    const rows = result.rows;
    rows.forEach(row => followerIds.add(row.followerId));
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return followerIds;
}

/** Check one reciprocal follow without downloading the viewer's entire follower list. */
export async function followsUser(followerId: string, followingId: string): Promise<boolean> {
  try {
    const rows = await listRows<FollowRow>(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([followerId])})`,
      `equal("followingId",${JSON.stringify([followingId])})`,
    ], 1);
    return rows.length > 0;
  } catch (error) {
    if (!(error instanceof AppwriteRequestError) || (error.status !== 400 && error.status !== 422)) throw error;
    // Older schemas may lack the compound index. The single-column index is
    // already used elsewhere, so page only this account's outgoing follows.
  }
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ total: 'false' });
    params.append('queries[]', `equal("followerId",${JSON.stringify([followerId])})`);
    params.append('queries[]', 'limit(100)');
    if (cursor) params.append('queries[]', `cursorAfter("${cursor}")`);
    const result = await appwriteRequest<{ rows?: FollowRow[] }>(
      `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows?${params.toString()}`,
    );
    const rows = result.rows ?? [];
    if (rows.some(row => row.followingId === followingId)) return true;
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return false;
}

export async function getProfileSummary(userId: string): Promise<ProfileSummary> {
  const existing = profileSummaryInflight.get(userId);
  if (existing) return existing;
  const request = executeAppwriteFunction<Partial<ProfileSummary>>(
    MESSAGE_FUNCTION_ID,
    { action: 'get_profile_summary', userId },
  ).then(result => {
    const values = [result.followers, result.following, result.media, result.text, result.videos];
    if (values.some(value => typeof value !== 'number')) {
      throw new ProfileSummaryUnavailableError('The profile summary is unavailable on the current backend deployment.');
    }
    return result as ProfileSummary;
  });
  profileSummaryInflight.set(userId, request);
  try {
    return await request;
  } finally {
    if (profileSummaryInflight.get(userId) === request) profileSummaryInflight.delete(userId);
  }
}

export async function getFollowCounts(userId: string) {
  // Client row permissions expose only relationships involving the viewer.
  // A direct table count silently undercounts other accounts.
  const result = await getProfileSummary(userId);
  return { followers: result.followers, following: result.following };
}

/**
 * Reads only one page of a user's relationships. This deliberately avoids
 * loading every profile/follow row as the app grows.
 */
export async function listSocialConnectionsPage(
  userId: string,
  tab: 'Followers' | 'Following',
  cursor?: string,
  pageSize = 20,
  query = '',
): Promise<SocialConnectionPage> {
  const result = await executeAppwriteFunction<{
    items?: Array<AppwriteProfileRow & { following: boolean }>;
    nextCursor?: string | null;
  }>(MESSAGE_FUNCTION_ID, {
    action: 'list_social_connections',
    cursor: cursor || undefined,
    limit: pageSize,
    query: query.trim() || undefined,
    tab: tab.toLowerCase(),
    userId,
  });
  if (!Array.isArray(result.items)) {
    throw new Error('Connections could not be loaded from the backend.');
  }
  return { items: result.items, nextCursor: result.nextCursor || undefined };
}

export async function searchProfiles(query: string): Promise<AppwriteProfileRow[]> {
  const term = query.trim().replace(/^@/, '').toLowerCase();
  if (!term) return [];
  // Full-text search tokenizes names and does not reliably match an unfinished
  // @username. Prefix search keeps comment mentions responsive while typing.
  const [nameResult, usernameResult] = await Promise.allSettled([
    listRows<AppwriteProfileRow>(PROFILES_TABLE_ID, [
      `search("name",${JSON.stringify(term)})`,
      'limit(20)',
    ]),
    listRows<AppwriteProfileRow>(PROFILES_TABLE_ID, [
      `startsWith("username",${JSON.stringify(term)})`,
      'limit(20)',
    ]),
  ]);
  if (nameResult.status === 'rejected' && usernameResult.status === 'rejected') throw usernameResult.reason;
  const byName = nameResult.status === 'fulfilled' ? nameResult.value : [];
  const byUsername = usernameResult.status === 'fulfilled' ? usernameResult.value : [];
  const matches = Array.from(new Map([...byName, ...byUsername].map(profile => [profile.$id, profile])).values());
  if (profileCacheOwnerId) cacheProfiles(profileCacheOwnerId, matches);
  const rank = (profile: AppwriteProfileRow) => {
    const username = (profile.username || '').toLowerCase();
    const name = (profile.name || '').toLowerCase();
    if (username === term) return 0;
    if (username.startsWith(term)) return 1;
    if (name.startsWith(term)) return 2;
    return 3;
  };
  return matches.sort((left, right) => rank(left) - rank(right) ||
    (left.username || left.name || '').localeCompare(right.username || right.name || ''));
}

export async function getProfileByUsername(username: string): Promise<AppwriteProfileRow | undefined> {
  const normalized = username.trim().replace(/^@/, '').toLowerCase();
  if (!normalized) return undefined;
  const results = await searchProfiles(normalized);
  return results.find(profile => (profile.username || '').toLowerCase() === normalized);
}

export async function toggleAppwriteFollow(targetUserId: string) {
  const currentUser = await getCurrentAppwriteUser();
  if (targetUserId === currentUser.$id) return false;
  const result = await executeAppwriteFunction<{ following?: boolean }>(MESSAGE_FUNCTION_ID, {
    action: 'toggle_public_follow',
    followingId: targetUserId,
  });
  clearSocialDataCache();
  return Boolean(result.following);
}

export async function updateAppwriteProfile(
  userId: string,
  changes: Partial<Pick<AppwriteProfileRow, 'avatarUrl' | 'bio' | 'isPrivate' | 'name' | 'username'>>,
) {
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'upsert_profile',
    ...changes,
  });
  cacheProfileIdentity({ $id: userId, ...changes });
  clearSocialDataCache();
}
