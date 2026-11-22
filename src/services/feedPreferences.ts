import { appwriteRequest } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';

export type FeedPreferences = {
  hiddenPostIds: string[];
  notInterestedAuthors: Record<string, number>;
  notInterestedPostIds?: string[];
};

type AccountPrefs = Record<string, unknown> & { roundupFeed?: unknown };
const KEY = 'roundupFeed';
let cache: { ownerId: string; value: FeedPreferences; expiresAt: number } | undefined;
let pendingWrite: Promise<unknown> = Promise.resolve();

export function clearFeedPreferencesCache() {
  cache = undefined;
}

function normalize(value: unknown): FeedPreferences {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const hiddenPostIds = Array.isArray(record.hiddenPostIds)
    ? [...new Set(record.hiddenPostIds.filter((id): id is string => typeof id === 'string' && id.length <= 64))].slice(-500)
    : [];
  // Older versions suppressed every post by an author after one "Not interested"
  // tap. Ignore that legacy setting so an existing account's feed recovers.
  const notInterestedPostIds = Array.isArray(record.notInterestedPostIds)
    ? [...new Set(record.notInterestedPostIds.filter((id): id is string => typeof id === 'string' && id.length <= 64))].slice(-100) : [];
  return { hiddenPostIds, notInterestedAuthors: {}, ...(notInterestedPostIds.length ? { notInterestedPostIds } : {}) };
}

export async function getFeedPreferences(forceRefresh = false): Promise<FeedPreferences> {
  const ownerId = (await getCurrentAppwriteUser()).$id;
  if (!forceRefresh && cache?.ownerId === ownerId && cache.expiresAt > Date.now()) return cache.value;
  const prefs = await appwriteRequest<AccountPrefs>('/account/prefs');
  if ((await getCurrentAppwriteUser()).$id !== ownerId) {
    throw new Error('Account changed while loading feed preferences.');
  }
  const value = normalize(prefs[KEY]);
  cache = { ownerId, value, expiresAt: Date.now() + 30_000 };
  return value;
}

export function applyFeedPreference(
  current: FeedPreferences,
  postId: string,
  _authorId: string,
  action: 'hide' | 'not_interested' | 'undo',
): FeedPreferences {
  const hiddenPostIds = action === 'undo'
    ? current.hiddenPostIds.filter(id => id !== postId)
    : [...current.hiddenPostIds.filter(id => id !== postId), postId].slice(-500);
  const notInterestedPostIds = action === 'undo'
    ? (current.notInterestedPostIds || []).filter(id => id !== postId)
    : action === 'not_interested'
      ? [...(current.notInterestedPostIds || []).filter(id => id !== postId), postId].slice(-100)
      : current.notInterestedPostIds;
  return normalize({ hiddenPostIds, notInterestedPostIds });
}

/** Appwrite Account prefs sync between devices; no new table or API key. */
export async function saveFeedPreference(postId: string, authorId: string, action: 'hide' | 'not_interested' | 'undo') {
  const ownerId = (await getCurrentAppwriteUser()).$id;
  const write = pendingWrite.catch(() => undefined).then(async () => {
    if ((await getCurrentAppwriteUser()).$id !== ownerId) throw new Error('Account changed while saving feed preferences.');
    const accountPrefs = await appwriteRequest<AccountPrefs>('/account/prefs');
    const next = applyFeedPreference(normalize(accountPrefs[KEY]), postId, authorId, action);
    if ((await getCurrentAppwriteUser()).$id !== ownerId) throw new Error('Account changed while saving feed preferences.');
    await appwriteRequest('/account/prefs', {
      method: 'PATCH',
      body: { prefs: { ...accountPrefs, [KEY]: next } },
    });
    cache = { ownerId, value: next, expiresAt: Date.now() + 30_000 };
    return next;
  });
  pendingWrite = write;
  return write;
}
