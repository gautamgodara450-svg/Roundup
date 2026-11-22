import { appwriteRequest, executeAppwriteFunction } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';
import { loadProfileIdentitiesForUsers, type AppwriteProfileRow } from './appwriteSocial';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const BLOCKS_TABLE_ID = 'blocks';
const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;
const HIDDEN_USERS_CACHE_MS = 15_000;
let hiddenUsersCache: { expiresAt: number; userId: string; ids: string[] } | undefined;
let hiddenUsersRequest: { userId: string; promise: Promise<string[]> } | undefined;

export type BlockRow = {
  $id: string;
  blockerId: string;
  blockedUserId: string;
  $createdAt?: string;
};

export type BlockedUser = {
  blockId: string;
  id: string;
  name: string;
  username: string;
  image: string;
};

async function listMyBlocks(): Promise<BlockRow[]> {
  const user = await getCurrentAppwriteUser();
  const collected: BlockRow[] = [];
  let cursor: string | undefined;
  do {
    const params = new URLSearchParams({ total: 'false' });
    params.append('queries[]', `equal("blockerId",${JSON.stringify([user.$id])})`);
    params.append('queries[]', 'orderDesc("$createdAt")');
    params.append('queries[]', 'limit(100)');
    if (cursor) params.append('queries[]', `cursorAfter("${cursor}")`);
    const result = await appwriteRequest<{ rows?: BlockRow[] }>(
      `/tablesdb/${DATABASE_ID}/tables/${BLOCKS_TABLE_ID}/rows?${params.toString()}`,
    );
    const rows = result.rows ?? [];
    collected.push(...rows);
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return collected;
}

export async function listBlockedUserIds() {
  const user = await getCurrentAppwriteUser();
  if (hiddenUsersCache?.userId === user.$id && hiddenUsersCache.expiresAt > Date.now()) {
    return new Set(hiddenUsersCache.ids);
  }
  if (!hiddenUsersRequest || hiddenUsersRequest.userId !== user.$id) {
    const promise = executeAppwriteFunction<{ userIds?: string[] }>(MESSAGE_FUNCTION_ID, {
      action: 'list_hidden_user_ids',
    }).then(result => [...new Set((result.userIds ?? []).filter(Boolean))])
      .catch(async () => {
        // A stale/unavailable Function deployment must not take the feed down.
        // The client is allowed to read its own outgoing blocks, which still
        // provides a safe minimum until the server-side two-way lookup returns.
        const ownBlocks = await listMyBlocks().catch(() => [] as BlockRow[]);
        return [...new Set(ownBlocks.map(row => row.blockedUserId).filter(Boolean))];
      }).then(ids => {
      hiddenUsersCache = { expiresAt: Date.now() + HIDDEN_USERS_CACHE_MS, userId: user.$id, ids };
      return ids;
    });
    hiddenUsersRequest = { userId: user.$id, promise };
    promise.finally(() => {
      if (hiddenUsersRequest?.promise === promise) hiddenUsersRequest = undefined;
    }).catch(() => undefined);
  }
  return new Set(await hiddenUsersRequest.promise);
}

function profileToBlockedUser(row: BlockRow, profile?: AppwriteProfileRow): BlockedUser {
  return {
    blockId: row.$id,
    id: row.blockedUserId,
    name: profile?.name || profile?.username || 'Roundup member',
    username: profile?.username ? `@${profile.username}` : '',
    image: profile?.avatarUrl || '',
  };
}

export async function listBlockedUsers(): Promise<BlockedUser[]> {
  const blocks = await listMyBlocks();
  if (!blocks.length) return [];
  const { profiles } = await loadProfileIdentitiesForUsers(blocks.map(row => row.blockedUserId));
  const profilesById = new Map(profiles.map(profile => [profile.$id, profile]));
  return blocks.map(row => profileToBlockedUser(row, profilesById.get(row.blockedUserId)));
}

export async function blockUser(blockedUserId: string) {
  const user = await getCurrentAppwriteUser();
  if (!blockedUserId || blockedUserId === user.$id) {
    throw new Error('You cannot block this account.');
  }
  const existing = await listMyBlocks();
  if (existing.some(row => row.blockedUserId === blockedUserId)) return;
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'update_block',
    blocked: true,
    blockedUserId,
  });
  hiddenUsersCache = undefined;
}

export async function unblockUser(blockId: string) {
  if (!blockId) return;
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'update_block',
    blocked: false,
    blockId,
  });
  hiddenUsersCache = undefined;
}

export async function isUserBlocked(blockedUserId: string) {
  return (await listMyBlocks()).some(row => row.blockedUserId === blockedUserId);
}
