import { appwriteRequest, executeAppwriteFunction } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';
import { loadProfileIdentitiesForUsers, type AppwriteProfileRow } from './appwriteSocial';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const FOLLOW_REQUESTS_TABLE_ID = 'follow_requests';
const FOLLOW_FUNCTION_ID = appConfig.appwriteMessageFunctionId;

export type FollowRequestRow = {
  $id: string;
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'approved' | 'declined';
  $createdAt?: string;
};

export type IncomingFollowRequest = FollowRequestRow & {
  profile?: AppwriteProfileRow;
};

export type FollowRequestPage = {
  nextCursor?: string;
  rows: FollowRequestRow[];
};

function queryPath(queries: string[]) {
  const params = new URLSearchParams({ total: 'false' });
  queries.forEach(query => params.append('queries[]', query));
  return `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows?${params.toString()}`;
}

/** Private follows must go through the Function: a caller cannot approve their own request. */
export async function createFollowRequest(recipientId: string) {
  return executeAppwriteFunction<{ requested: boolean }>(FOLLOW_FUNCTION_ID, {
    action: 'create_follow_request',
    recipientId,
  });
}

export async function cancelFollowRequest(recipientId: string) {
  return executeAppwriteFunction<{ requested: false }>(FOLLOW_FUNCTION_ID, {
    action: 'cancel_follow_request',
    recipientId,
  });
}

export async function decideFollowRequest(requestId: string, approve: boolean) {
  return executeAppwriteFunction<{ status: FollowRequestRow['status'] }>(FOLLOW_FUNCTION_ID, {
    action: 'decide_follow_request',
    requestId,
    approve,
  });
}

export async function listIncomingFollowRequestsPage(
  cursor?: string,
  pageSize = 25,
): Promise<FollowRequestPage> {
  const user = await getCurrentAppwriteUser();
  const limit = Math.max(1, Math.min(50, pageSize));
  const result = await appwriteRequest<{ rows?: FollowRequestRow[] }>(queryPath([
    `equal("recipientId",${JSON.stringify([user.$id])})`,
    'equal("status",["pending"])',
    'orderDesc("$createdAt")',
    `limit(${limit})`,
    ...(cursor ? [`cursorAfter("${cursor}")`] : []),
  ]));
  const rows = result.rows ?? [];
  return {
    rows,
    nextCursor: rows.length === limit ? rows.at(-1)?.$id : undefined,
  };
}

/** Loads request senders in one targeted profile request, never the full user list. */
export async function listIncomingFollowRequestsWithProfilesPage(
  cursor?: string,
  pageSize = 25,
): Promise<{ items: IncomingFollowRequest[]; nextCursor?: string }> {
  const page = await listIncomingFollowRequestsPage(cursor, pageSize);
  const requests = page.rows;
  if (!requests.length) return { items: [], nextCursor: undefined };
  const { profiles } = await loadProfileIdentitiesForUsers(requests.map(request => request.requesterId));
  const byId = new Map(profiles.map(profile => [profile.$id, profile]));
  return {
    items: requests.map(request => ({ ...request, profile: byId.get(request.requesterId) })),
    nextCursor: page.nextCursor,
  };
}

export async function getIncomingFollowRequestFromRequester(requesterId: string): Promise<IncomingFollowRequest | undefined> {
  if (!requesterId) return undefined;
  const user = await getCurrentAppwriteUser();
  const result = await appwriteRequest<{ rows?: FollowRequestRow[] }>(queryPath([
    `equal("requesterId",${JSON.stringify([requesterId])})`,
    `equal("recipientId",${JSON.stringify([user.$id])})`,
    'equal("status",["pending"])',
    'limit(1)',
  ]));
  const request = result.rows?.[0];
  if (!request) return undefined;
  const { profiles } = await loadProfileIdentitiesForUsers([requesterId]);
  return { ...request, profile: profiles[0] };
}

export async function hasPendingFollowRequest(recipientId: string): Promise<boolean> {
  const user = await getCurrentAppwriteUser();
  const result = await appwriteRequest<{ rows?: FollowRequestRow[] }>(queryPath([
    `equal("requesterId",${JSON.stringify([user.$id])})`,
    `equal("recipientId",${JSON.stringify([recipientId])})`,
    'equal("status",["pending"])',
    'limit(1)',
  ]));
  return Boolean(result.rows?.length);
}

/**
 * Returns pending private-follow requests sent by the signed-in user for a
 * visible page of profiles. Keeping this batched prevents one request per row
 * on Nearby, Vids and connection lists.
 */
export async function listPendingFollowRequestRecipientIds(
  recipientIds: string[],
): Promise<Set<string>> {
  const user = await getCurrentAppwriteUser();
  const uniqueIds = [...new Set(recipientIds.filter(Boolean))];
  if (!uniqueIds.length) return new Set();

  const pending = new Set<string>();
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    const batch = uniqueIds.slice(offset, offset + 100);
    const result = await appwriteRequest<{ rows?: FollowRequestRow[] }>(queryPath([
      `equal("requesterId",${JSON.stringify([user.$id])})`,
      `equal("recipientId",${JSON.stringify(batch)})`,
      'equal("status",["pending"])',
      `limit(${batch.length})`,
    ]));
    result.rows?.forEach(row => pending.add(row.recipientId));
  }
  return pending;
}
