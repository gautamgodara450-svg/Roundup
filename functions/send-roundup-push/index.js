/* eslint-env node */
import { createHash, createSign, timingSafeEqual } from 'node:crypto';
import { createRecommendationHandler, invalidateRecommendationCache } from './recommendations.mjs';
import { createContentSafety, ownContentPreferences } from './content-safety.mjs';

// Configure this in the Function environment. The fallback keeps the
// existing deployment working until the variable is added in Appwrite.
const DATABASE_ID = process.env.APPWRITE_DATABASE_ID || 'roundup';
const MEDIA_BUCKET_ID = process.env.APPWRITE_MEDIA_BUCKET_ID;
const NOTIFICATIONS_TABLE_ID = 'notifications';
const PUSH_TOKENS_TABLE_ID = 'push_tokens';
const CONVERSATIONS_TABLE_ID = 'conversations';
const MESSAGES_TABLE_ID = 'messages';
const MESSAGE_READS_TABLE_ID = 'message_reads';
const MESSAGE_REACTIONS_TABLE_ID = 'message_reactions';
const TYPING_STATUS_TABLE_ID = 'typing_status';
const MEDIA_UPLOADS_TABLE_ID = 'media_uploads';
const FOLLOWS_TABLE_ID = 'follows';
const PRESENCE_TABLE_ID = 'nearby_presence';
const NEARBY_ALERT_STATE_TABLE_ID = 'nearby_alert_state';
const USER_SETTINGS_TABLE_ID = 'user_settings';
const USER_SETTING_DEFAULTS = Object.freeze({
  privateAccount: false,
  showOnlineStatus: true,
  allowMessages: true,
  showLocation: false,
  showActivity: true,
  pushNotifications: true,
  messageNotifications: true,
  likeNotifications: true,
  commentNotifications: true,
  mentionNotifications: true,
  nearbyNotifications: true,
  followNotifications: true,
  postNotifications: true,
  soundVibration: true,
});
const BLOCKS_TABLE_ID = 'blocks';
const POSTS_TABLE_ID = 'posts';
const CONTENT_MODERATION_TABLE_ID = 'post_moderation';
const COMMENTS_TABLE_ID = 'comments';
const COMMENT_REACTIONS_TABLE_ID = 'comment_reactions';
// These identifiers must mirror the mobile client. Keeping the cascade in
// the Function prevents owner-only table permissions from leaving reaction
// and view rows behind when a post is deleted.
const REACTIONS_TABLE_ID = 'post_reactions';
const VIEWS_TABLE_ID = 'post_views';
const SHARES_TABLE_ID = 'post_shares';
const SAVED_POSTS_TABLE_ID = 'saved_posts';
const POST_TAGS_TABLE_ID = '6aaf73a5002a552202b2';
const FOLLOW_REQUESTS_TABLE_ID = 'follow_requests';
const PROFILES_TABLE_ID = 'profiles';
const REPORTS_TABLE_ID = 'reports';
const SUPPORT_REQUESTS_TABLE_ID = 'support_requests';
const RATE_LIMITS_TABLE_ID = 'rate_limits';
const FOLLOWER_RADIUS_METERS = 1_000;
const PUBLIC_NEARBY_RADIUS_METERS = 100;
const NOW_FEED_RADIUS_METERS = 20_000;
const PRESENCE_FRESHNESS_MS = 10 * 60 * 1000;
const PEOPLE_LAST_KNOWN_MS = 24 * 60 * 60 * 1000;
const presenceLastSeenAt = row => Date.parse(row?.lastSeenAt || row?.$updatedAt || '');
const NEARBY_TARGET_BATCH_SIZE = 20;

const json = value => {
  if (typeof value === 'object' && value !== null) return value;
  return JSON.parse(value || '{}');
};

// Current TablesDB events carry custom columns under `data`; REST requests
// can still return the legacy flat shape. Keep trusted row metadata intact.
export const normalizeAppwriteRow = row => row && typeof row === 'object' && row.$tableId &&
  row.data && typeof row.data === 'object' && !Array.isArray(row.data)
  ? { ...row.data, ...row }
  : row;

const safelyMatchesSecret = (providedValue, expectedValue) => {
  const provided = Buffer.from(String(providedValue || ''), 'utf8');
  const expected = Buffer.from(String(expectedValue || ''), 'utf8');
  return provided.length > 0 &&
    provided.length === expected.length &&
    timingSafeEqual(provided, expected);
};

const rowId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const toAppwriteQuery = query => {
  const match = String(query).match(/^([A-Za-z]+)\((.*)\)$/);
  if (!match) throw new Error(`Unsupported Appwrite query: ${query}`);
  const [, method, rawArguments] = match;
  const args = rawArguments.trim();
  if (!args) return { method };
  if (method === 'cursorAfter' || method === 'cursorBefore') {
    return { method, values: [JSON.parse(args)] };
  }
  if (method === 'select') {
    const selected = JSON.parse(args);
    return { method, values: Array.isArray(selected) ? selected : [selected] };
  }
  if (!args.startsWith('"')) return { method, values: [JSON.parse(args)] };

  const attributeEnd = args.indexOf('"', 1);
  if (attributeEnd < 0) throw new Error(`Unsupported Appwrite query: ${query}`);
  const attribute = JSON.parse(args.slice(0, attributeEnd + 1));
  const remaining = args.slice(attributeEnd + 1).replace(/^\s*,\s*/, '');
  const parsedValues = remaining ? JSON.parse(remaining) : undefined;
  return {
    attribute,
    method,
    ...(remaining ? { values: Array.isArray(parsedValues) ? parsedValues : [parsedValues] } : {}),
  };
};

// Appwrite Cloud's REST API expects the structured query payload. All
// existing calls below can stay readable using the SDK-like string syntax.
const serializeTableQueries = path => {
  if (!path.startsWith('/tablesdb/') || !path.includes('?')) return path;
  const [pathname, rawSearch] = path.split('?');
  const params = new URLSearchParams(rawSearch);
  const queries = params.getAll('queries[]');
  if (!queries.length) return path;
  params.delete('queries[]');
  queries.forEach(query => params.append('queries[]', JSON.stringify(toAppwriteQuery(query))));
  return `${pathname}?${params.toString()}`;
};

const tableRowsPath = (tableId, queries = []) => {
  const params = new URLSearchParams({ total: 'false' });
  queries.forEach(query => params.append('queries[]', query));
  return `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`;
};
const readPermissions = userIds => userIds.map(userId =>
  `read("user:${userId}")`,
);
const notificationPermissions = userIds => userIds.flatMap(userId => [
  `read("user:${userId}")`,
  `update("user:${userId}")`,
]);
const messagePermissions = (senderId, recipientId) => readPermissions([senderId, recipientId]);
const followPermissions = (followerId, followingId) => readPermissions([followerId, followingId]);
const directConversationId = (userA, userB) => `dm_${createHash('sha256')
  .update([userA, userB].sort().join(':'))
  .digest('hex')
  .slice(0, 32)}`;
const directMessageRowId = (senderId, requestId) => `msg_${createHash('sha256')
  .update(`${senderId}:${requestId}`)
  .digest('hex')
  .slice(0, 32)}`;
const commentRequestRowId = (authorId, requestId) => `comment_${createHash('sha256')
  .update(`${authorId}:${requestId}`)
  .digest('hex')
  .slice(0, 28)}`;
const messageNotificationRowId = messageId => `mn_${createHash('sha256')
  .update(messageId)
  .digest('hex')
  .slice(0, 32)}`;
const directMessagePreview = (textValue, mediaUrl = '') => {
  const text = String(textValue || '').replace(/^\[roundup-reply:[A-Za-z0-9_.-]{1,64}\]\s*/, '').trim();
  const mediaGroup = text.match(/\[roundup-media:([A-Za-z0-9_.,-]+)\]/)?.[1];
  if (mediaGroup) {
    const items = mediaGroup.split(',');
    const videos = items.filter(item => item.endsWith('.v')).length;
    const photos = items.length - videos;
    if (!photos) return `Sent ${videos} video${videos === 1 ? '' : 's'}`;
    if (!videos) return `Sent ${photos} photo${photos === 1 ? '' : 's'}`;
    return `Sent ${photos} photo${photos === 1 ? '' : 's'} and ${videos} video${videos === 1 ? '' : 's'}`;
  }
  if (/\[roundup-post:[A-Za-z0-9_-]+\]/.test(text)) return 'Shared a post';
  if (text.startsWith('[video]')) return 'Sent a video';
  if (!text && mediaUrl) return 'Sent a photo';
  return text.slice(0, 180);
};
const nearbyAlertStateId = (moverId, recipientId) => `near_${createHash('sha256')
  .update(`${moverId}:${recipientId}`)
  .digest('hex')
  .slice(0, 31)}`;
const nearbyNotificationId = (moverId, recipientId, entryVersion) => `near_${createHash('sha256')
  .update(`${moverId}:${recipientId}:${entryVersion}`)
  .digest('hex')
  .slice(0, 31)}`;
const followRequestPermissions = (requesterId, recipientId) => [
  `read("user:${requesterId}")`,
  `read("user:${recipientId}")`,
];

function storageFileIdFromViewUrl(endpoint, url) {
  if (!MEDIA_BUCKET_ID || !url) return undefined;
  const prefix = `${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/`;
  if (!url.startsWith(prefix)) return undefined;
  const encodedId = url.slice(prefix.length).split('/')[0];
  if (!encodedId || !/\/view(?:\?|$)/.test(url.slice(prefix.length + encodedId.length))) return undefined;
  try {
    return decodeURIComponent(encodedId);
  } catch {
    return undefined;
  }
}

function storageFileOwnedBy(file, userId) {
  const permissions = Array.isArray(file?.$permissions) ? file.$permissions : [];
  return permissions.includes(`update("user:${userId}")`) || permissions.includes(`delete("user:${userId}")`);
}

async function getOwnedStorageFile(endpoint, projectId, functionKey, userId, url) {
  const fileId = storageFileIdFromViewUrl(endpoint, url);
  if (!fileId) return undefined;
  const file = await appwriteRequest(endpoint, projectId, functionKey,
    `/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(fileId)}`)
    .catch(() => undefined);
  return storageFileOwnedBy(file, userId) ? { file, fileId } : undefined;
}

function chatAttachmentUrls(endpoint, projectId, message) {
  const encoded = String(message.text || '').match(/\[roundup-media:([A-Za-z0-9_.,-]+)\]/)?.[1];
  if (!encoded) return [String(message.mediaUrl || '')].filter(Boolean);
  return encoded.split(',').map(part => part.match(/^([A-Za-z0-9_.-]{1,64})\.[iv]$/)?.[1])
    .filter(Boolean).map(id => `${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(id)}/view?project=${encodeURIComponent(projectId)}`);
}

const storageFilePermissions = (readAccess, ownerId) => [...new Set([
  ...readAccess,
  `update("user:${ownerId}")`,
  `delete("user:${ownerId}")`,
])];

async function updateStorageFilePermissions(endpoint, projectId, functionKey, fileId, permissions) {
  if (!MEDIA_BUCKET_ID || !fileId) return;
  await appwriteRequest(endpoint, projectId, functionKey,
    `/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(fileId)}`, {
      method: 'PUT',
      body: { permissions },
    });
}

export const pushAllowedFor = (settings, type) => {
  if (settings?.pushNotifications === false) return false;
  if (type === 'new_post' && settings?.postNotifications === false) return false;
  if ((type === 'message') && settings?.messageNotifications === false) return false;
  if (['like', 'dislike', 'trending'].includes(type) && settings?.likeNotifications === false) return false;
  if (type === 'comment' && (settings?.commentNotifications ?? settings?.likeNotifications) === false) return false;
  if (type === 'mention' && (settings?.mentionNotifications ?? settings?.likeNotifications) === false) return false;
  if (type === 'nearby' && settings?.nearbyNotifications === false) return false;
  if (['follow', 'follow_request'].includes(type) && settings?.followNotifications === false) return false;
  return true;
};

const distanceMeters = (from, to) => {
  const radians = value => (value * Math.PI) / 180;
  const earthRadius = 6_371_000;
  const latitudeDelta = radians(to.latitude - from.latitude);
  const longitudeDelta = radians(to.longitude - from.longitude);
  const a = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) *
    Math.sin(longitudeDelta / 2) ** 2;
  return earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

async function appwriteRequest(endpoint, projectId, functionKey, path, options = {}) {
  const response = await fetch(`${endpoint}${serializeTableQueries(path)}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Appwrite-Project': projectId,
      'X-Appwrite-Key': functionKey,
      'X-Appwrite-Response-Format': '1.9.5',
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const body = await response.text();
  const payload = body ? json(body) : undefined;
  if (!response.ok) {
    const failure = new Error(payload?.message || 'Appwrite request failed.');
    failure.status = response.status;
    throw failure;
  }
  // TablesDB's current REST response keeps custom columns under `data`.
  // The function's row consumers use the SDK-style flat row shape, so
  // normalize both single-row and list responses at the API boundary.
  if (Array.isArray(payload?.rows)) {
    return { ...payload, rows: payload.rows.map(normalizeAppwriteRow) };
  }
  return normalizeAppwriteRow(payload);
}

async function recipientSettings(endpoint, projectId, functionKey, userId, options = {}) {
  try {
    const result = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(USER_SETTINGS_TABLE_ID, [
        `equal("userId",${JSON.stringify([userId])})`,
        'limit(1)',
      ]),
    );
    return result.rows?.[0] || {};
  } catch (cause) {
    // Push delivery must not override a user's disabled preferences when the
    // settings service is unavailable. Do not send until they can be checked.
    if (options.requireAvailable) throw cause;
    // Settings are optional. New posts and notifications must continue with
    // secure defaults while a project has not created this table yet.
    return {};
  }
}

async function updateUserSettings({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const changes = payload.changes;
  if (!userId) return res.json({ error: 'Sign in to update settings.' }, 401);
  if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
      !Object.keys(changes).length || Object.keys(changes).some(key =>
        !Object.hasOwn(USER_SETTING_DEFAULTS, key) || typeof changes[key] !== 'boolean')) {
    return res.json({ error: 'Invalid settings.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  const path = `/tablesdb/${DATABASE_ID}/tables/${USER_SETTINGS_TABLE_ID}/rows/${encodeURIComponent(userId)}`;
  let existing;
  try {
    existing = await appwriteRequest(endpoint, projectId, functionKey, path);
  } catch (cause) {
    if (cause.status !== 404) throw cause;
  }
  const previous = existing || {};
  const updates = { ...changes };
  // Split the former combined setting without changing other categories when
  // a legacy user adjusts Likes for the first time.
  if (Object.hasOwn(changes, 'likeNotifications')) {
    if (previous.commentNotifications == null && !Object.hasOwn(changes, 'commentNotifications')) {
      updates.commentNotifications = previous.likeNotifications ?? true;
    }
    if (previous.mentionNotifications == null && !Object.hasOwn(changes, 'mentionNotifications')) {
      updates.mentionNotifications = previous.likeNotifications ?? true;
    }
  }
  const settings = { ...USER_SETTING_DEFAULTS, ...previous,
    commentNotifications: previous.commentNotifications ?? previous.likeNotifications ?? true,
    mentionNotifications: previous.mentionNotifications ?? previous.likeNotifications ?? true,
    nearbyNotifications: previous.nearbyNotifications ?? true,
    ...updates };
  if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey, path, {
      method: 'PATCH', body: { data: updates },
    });
  } else {
    try {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${USER_SETTINGS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: userId,
            data: { userId, ...settings },
            permissions: [`read("user:${userId}")`],
          },
        });
    } catch (cause) {
      if (cause.status !== 409) throw cause;
      await appwriteRequest(endpoint, projectId, functionKey, path, {
        method: 'PATCH', body: { data: updates },
      });
    }
  }
  return res.json({ settings: Object.fromEntries(
    Object.keys(USER_SETTING_DEFAULTS).map(key => [key, settings[key]]),
  ) });
}

async function directMessageBlocked(endpoint, projectId, functionKey, senderId, recipientId) {
  const queriesFor = (blockerId, blockedUserId) => tableRowsPath(BLOCKS_TABLE_ID, [
    `equal("blockerId",${JSON.stringify([blockerId])})`,
    `equal("blockedUserId",${JSON.stringify([blockedUserId])})`,
    'limit(1)',
  ]);
  const [senderBlocksRecipient, recipientBlocksSender] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, queriesFor(senderId, recipientId)),
    appwriteRequest(endpoint, projectId, functionKey, queriesFor(recipientId, senderId)),
  ]);
  return Boolean(senderBlocksRecipient.rows?.length || recipientBlocksSender.rows?.length);
}

async function canAccessPost(endpoint, projectId, functionKey, userId, post) {
  if (!post?.authorId) return false;
  if (await directMessageBlocked(endpoint, projectId, functionKey, userId, post.authorId)) return false;
  if (post.authorId === userId || post.visibility === 'public') return true;
  if (post.visibility !== 'followers') return false;
  const follows = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([userId])})`,
      `equal("followingId",${JSON.stringify([post.authorId])})`,
      'limit(1)',
    ]),
  );
  return Boolean((follows.rows ?? []).length);
}

async function listPostLikes({ req, res }) {
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const payload = req.bodyJson ?? json(req.bodyText);
  const postId = String(payload.postId || '');
  const cursorAfter = String(payload.cursorAfter || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId) return res.json({ error: 'Sign in is required.' }, 401);
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(postId) || (cursorAfter && !/^[A-Za-z0-9_-]{8,64}$/.test(cursorAfter))) {
    return res.json({ error: 'Invalid post or cursor.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'post_likes_read', 120, 60_000))) {
    return res.json({ error: 'Please wait before refreshing likes again.' }, 429);
  }
  const post = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`).catch(() => undefined);
  if (!post || !(await canAccessPost(endpoint, projectId, functionKey, viewerId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 404);
  }
  const pageSize = 20;
  const result = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(REACTIONS_TABLE_ID, [
    `equal("postId",${JSON.stringify([postId])})`,
    'equal("reaction",["like"])',
    `limit(${pageSize})`,
    ...(cursorAfter ? [`cursorAfter(${JSON.stringify(cursorAfter)})`] : []),
  ]));
  const rows = result.rows ?? [];
  const likerIds = rows.map(row => row.userId).filter(Boolean);
  const [outgoingBlocks, incomingBlocks] = likerIds.length ? await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
      `equal("blockedUserId",${JSON.stringify(likerIds)})`,
      `limit(${pageSize})`,
    ])),
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
      `equal("blockerId",${JSON.stringify(likerIds)})`,
      `limit(${pageSize})`,
    ])),
  ]) : [{ rows: [] }, { rows: [] }];
  const blockedIds = new Set([
    ...(outgoingBlocks.rows ?? []).map(row => row.blockedUserId),
    ...(incomingBlocks.rows ?? []).map(row => row.blockerId),
  ]);
  return res.json({
    userIds: likerIds.filter(id => !blockedIds.has(id)),
    nextCursor: rows.length === pageSize ? rows[rows.length - 1].$id : null,
  });
}

const postAudienceReadPermissions = post => post.visibility === 'public'
  ? ['read("users")']
  : (Array.isArray(post.$permissions) ? post.$permissions.filter(permission => permission.startsWith('read(')) : []);

const collectAllRows = async (endpoint, projectId, functionKey, tableId, filters = []) => {
  const collected = [];
  let cursor;
  do {
    const response = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(tableId, [
      ...filters,
      'limit(100)',
      ...(cursor ? [`cursorAfter("${cursor}")`] : []),
    ]));
    if (!Array.isArray(response?.rows)) throw new Error(`Could not verify ${tableId} rows.`);
    const rows = response.rows;
    collected.push(...rows);
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return collected;
};

async function deleteOwnedStorageFileIfUnreferenced(endpoint, projectId, functionKey, ownerId, url) {
  const ownedFile = await getOwnedStorageFile(endpoint, projectId, functionKey, ownerId, url);
  if (!ownedFile) return false;
  const [primaryPosts, carouselPosts, messages] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(POSTS_TABLE_ID, [
      `equal("mediaUrl",${JSON.stringify([url])})`,
      'limit(1)',
    ])),
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(POSTS_TABLE_ID, [
      `equal("mediaUrls",${JSON.stringify([url])})`,
      'limit(1)',
    ])),
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(MESSAGES_TABLE_ID, [
      `equal("mediaUrl",${JSON.stringify([url])})`,
      'limit(1)',
    ])),
  ]);
  if (primaryPosts.rows?.length || carouselPosts.rows?.length || messages.rows?.length) return false;
  await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(ownedFile.fileId)}`,
    { method: 'DELETE' },
  );
  return true;
}

const postRequestRowId = (userId, requestId) => `post_${createHash('sha256')
  .update(`${userId}:${requestId}`)
  .digest('hex')
  .slice(0, 31)}`;

const postTagRowId = (postId, userId) => `tag_${createHash('sha256')
  .update(`${postId}:${userId}`)
  .digest('hex')
  .slice(0, 32)}`;

const followRowId = (followerId, followingId) => `follow_${createHash('sha256')
  .update(`${followerId}:${followingId}`)
  .digest('hex')
  .slice(0, 29)}`;

const blockRowId = (blockerId, blockedUserId) => `block_${createHash('sha256')
  .update(`${blockerId}:${blockedUserId}`)
  .digest('hex')
  .slice(0, 30)}`;

const reportRowId = (reporterId, targetType, targetId) => `report_${createHash('sha256')
  .update(`${reporterId}:${targetType}:${targetId}`)
  .digest('hex')
  .slice(0, 29)}`;

const messageReadRowId = (messageId, userId) => `read_${createHash('sha256')
  .update(`${messageId}:${userId}`)
  .digest('hex')
  .slice(0, 31)}`;

const typingRowId = (roomId, userId) => `typing_${createHash('sha256')
  .update(`${roomId}:${userId}`)
  .digest('hex')
  .slice(0, 29)}`;

const rateLimitRowId = (userId, action) => `rate_${createHash('sha256')
  .update(`${userId}:${action}`)
  .digest('hex')
  .slice(0, 31)}`;

const engagementRowId = (prefix, postId, userId) => `${prefix}_${createHash('sha256')
  .update(`${postId}:${userId}`)
  .digest('hex')
  .slice(0, 35 - prefix.length)}`;

async function recordUniquePostShare(endpoint, projectId, functionKey, postId, userId) {
  const shareRowId = engagementRowId('share', postId, userId);
  try {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${SHARES_TABLE_ID}/rows`, {
        method: 'POST',
        body: { rowId: shareRowId, data: { postId, userId } },
      });
  } catch (cause) {
    if (cause?.status === 409) return false;
    throw cause;
  }
  try {
    await changePostCounter(endpoint, projectId, functionKey, postId, 'shareCount', 1);
  } catch (cause) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${SHARES_TABLE_ID}/rows/${encodeURIComponent(shareRowId)}`,
      { method: 'DELETE' }).catch(() => undefined);
    throw cause;
  }
  return true;
}

async function changePostCounter(endpoint, projectId, functionKey, postId, column, delta) {
  if (!delta) return;
  const operation = delta > 0 ? 'increment' : 'decrement';
  try {
    return await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}/${encodeURIComponent(column)}/${operation}`,
      {
        method: 'PATCH',
        body: {
          value: Math.abs(delta),
          ...(delta < 0 ? { min: 0 } : {}),
        },
      });
  } catch (cause) {
    // Old rows can contain a reaction while the denormalized post counter is
    // already zero. Appwrite's `min` is a validation boundary, not a clamp,
    // so decrementing that stale zero throws. The reaction row is the source
    // of truth: treating this specific underflow as an already-clamped zero
    // lets the toggle complete and repairs future counter updates.
    const message = cause instanceof Error ? cause.message : String(cause);
    if (delta < 0 && /minimum value of 0|reached the minimum value/i.test(message)) return undefined;
    throw cause;
  }
}

async function changeCommentCounter(endpoint, projectId, functionKey, commentId, column, delta) {
  if (!delta) return;
  const operation = delta > 0 ? 'increment' : 'decrement';
  try {
    return await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}/${encodeURIComponent(column)}/${operation}`,
      {
        method: 'PATCH',
        body: {
          value: Math.abs(delta),
          ...(delta < 0 ? { min: 0 } : {}),
        },
      });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (delta < 0 && /minimum value of 0|reached the minimum value/i.test(message)) return undefined;
    throw cause;
  }
}

async function consumeRateLimit(endpoint, projectId, functionKey, userId, action, limit, windowMs) {
  const id = rateLimitRowId(userId, action);
  const path = `/tablesdb/${DATABASE_ID}/tables/${RATE_LIMITS_TABLE_ID}/rows/${id}`;
  const now = Date.now();
  const existing = await appwriteRequest(endpoint, projectId, functionKey, path).catch(() => undefined);
  if (!existing) {
    try {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${RATE_LIMITS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: id,
            data: { userId, action, windowStart: new Date(now).toISOString(), count: 1 },
            permissions: [],
          },
        });
      return true;
    } catch (cause) {
      const racedRow = await appwriteRequest(endpoint, projectId, functionKey, path).catch(() => undefined);
      if (!racedRow) throw cause;
      return consumeRateLimit(endpoint, projectId, functionKey, userId, action, limit, windowMs);
    }
  }
  const windowStart = Date.parse(existing.windowStart || '');
  if (!Number.isFinite(windowStart) || now - windowStart >= windowMs) {
    await appwriteRequest(endpoint, projectId, functionKey, path, {
      method: 'PATCH',
      body: { data: { windowStart: new Date(now).toISOString(), count: 1 } },
    });
    return true;
  }
  if (Number(existing.count || 0) >= limit) return false;
  try {
    await appwriteRequest(endpoint, projectId, functionKey,
      `${path}/count/increment`, {
        method: 'PATCH',
        body: { value: 1, max: limit },
      });
    return true;
  } catch (cause) {
    const latest = await appwriteRequest(endpoint, projectId, functionKey, path).catch(() => undefined);
    if (Number(latest?.count || 0) >= limit) return false;
    throw cause;
  }
}

async function deletePostAndRelatedRows({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const postId = String(payload.postId || '');
  const userId = req.headers['x-appwrite-user-id'];
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!postId || !userId) return res.json({ error: 'Invalid post deletion request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'post_delete', 30, 60 * 60_000))) {
    return res.json({ error: 'Post deletions are temporarily limited.' }, 429);
  }

  let post;
  try {
    post = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
    );
  } catch (cause) {
    // A successful delete can lose its response on a flaky connection.
    // Treat only a confirmed missing row as an idempotent retry.
    if (cause.status === 404) return res.json({ deleted: true });
    throw cause;
  }
  if (post.authorId !== userId) return res.json({ error: 'Only the post owner can delete it.' }, 403);

  const relatedTables = [COMMENTS_TABLE_ID, REACTIONS_TABLE_ID, VIEWS_TABLE_ID, SHARES_TABLE_ID, SAVED_POSTS_TABLE_ID, POST_TAGS_TABLE_ID];
  await Promise.all(relatedTables.map(async tableId => {
    let hasMore = true;
    while (hasMore) {
      const rows = (await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(tableId, [`equal("postId",${JSON.stringify([postId])})`, 'limit(100)']),
      )).rows ?? [];
      await Promise.all(rows.map(async row => {
        if (tableId === COMMENTS_TABLE_ID) {
          // Removing the comment first would strand its Function-only reaction
          // rows. A failed reaction cleanup must keep the source row retryable.
          let reactions;
          do {
            reactions = (await appwriteRequest(endpoint, projectId, functionKey,
              tableRowsPath(COMMENT_REACTIONS_TABLE_ID, [
                `equal("commentId",${JSON.stringify([row.$id])})`, 'limit(100)',
              ]))).rows ?? [];
            await Promise.all(reactions.map(reaction => appwriteRequest(endpoint, projectId, functionKey,
              `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reaction.$id)}`,
              { method: 'DELETE' })));
          } while (reactions.length === 100);
        }
        await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows/${encodeURIComponent(row.$id)}`,
          { method: 'DELETE' });
      }));
      hasMore = rows.length === 100;
    }
  }));
  // Reaction/comment/mention notifications use the post ID as resourceId.
  // Remove them before the post so a stale notification cannot open dead content.
  let postNotifications;
  do {
    postNotifications = (await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(NOTIFICATIONS_TABLE_ID, [
        `equal("resourceId",${JSON.stringify([postId])})`, 'limit(100)',
      ]))).rows ?? [];
    await Promise.all(postNotifications.map(row => appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
      { method: 'DELETE' })));
  } while (postNotifications.length === 100);
  // A carousel may contain several Mux videos even when its first item is an
  // image. Clean every video asset, but only after confirming no other post
  // still references the same playback URL.
  const mediaUrls = Array.isArray(post.mediaUrls) && post.mediaUrls.length
    ? post.mediaUrls
    : [post.mediaUrl].filter(Boolean);
  const mediaTypes = Array.isArray(post.mediaTypes) && post.mediaTypes.length
    ? post.mediaTypes
    : mediaUrls.map(() => post.mediaType);
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
    .catch(() => undefined);
  const imageUrls = [...new Set(mediaUrls.filter((url, index) => mediaTypes[index] === 'image'))];
  for (const imageUrl of imageUrls) {
    try {
      if (profile?.avatarUrl === imageUrl) continue;
      const ownedFile = await getOwnedStorageFile(endpoint, projectId, functionKey, userId, imageUrl);
      if (!ownedFile) continue;
      const primaryMatches = (await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(POSTS_TABLE_ID, [
          `equal("mediaUrl",${JSON.stringify([imageUrl])})`,
          'limit(2)',
        ]),
      )).rows ?? [];
      let carouselMatches = [];
      let carouselLookupSucceeded = false;
      try {
        carouselMatches = (await appwriteRequest(
          endpoint,
          projectId,
          functionKey,
          tableRowsPath(POSTS_TABLE_ID, [
            `equal("mediaUrls",${JSON.stringify([imageUrl])})`,
            'limit(2)',
          ]),
        )).rows ?? [];
        carouselLookupSucceeded = true;
      } catch {
        // Never delete a file when the carousel reference check is unavailable.
      }
      if (!carouselLookupSucceeded) continue;
      const referencingPostIds = new Set([...primaryMatches, ...carouselMatches].map(row => row.$id));
      if (referencingPostIds.size > 1) continue;
      await appwriteRequest(endpoint, projectId, functionKey,
        `/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(ownedFile.fileId)}`,
        { method: 'DELETE' });
    } catch {
      // Post deletion remains available if storage cleanup is temporarily down.
    }
  }
  const videoUrls = [...new Set(mediaUrls.filter((url, index) =>
    mediaTypes[index] === 'video' && /^https:\/\/stream\.mux\.com\/.+\.m3u8(?:\?|$)/.test(url),
  ))];
  for (const playbackUrl of videoUrls) {
    try {
      const primaryMatches = (await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(POSTS_TABLE_ID, [
          `equal("mediaUrl",${JSON.stringify([playbackUrl])})`,
          'limit(2)',
        ]),
      )).rows ?? [];
      let carouselMatches = [];
      let carouselLookupSucceeded = false;
      try {
        carouselMatches = (await appwriteRequest(
          endpoint,
          projectId,
          functionKey,
          tableRowsPath(POSTS_TABLE_ID, [
            `equal("mediaUrls",${JSON.stringify([playbackUrl])})`,
            'limit(2)',
          ]),
        )).rows ?? [];
        carouselLookupSucceeded = true;
      } catch {
        // Older schemas may not have the carousel column/index yet.
      }
      // Never delete an asset when all possible references could not be
      // verified. A harmless orphan is safer than breaking another post.
      if (!carouselLookupSucceeded) continue;
      const referencingPostIds = new Set([...primaryMatches, ...carouselMatches].map(row => row.$id));
      if (referencingPostIds.size > 1) continue;
      const uploadRows = (await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(MEDIA_UPLOADS_TABLE_ID, [
          `equal("playbackUrl",${JSON.stringify([playbackUrl])})`,
          'limit(1)',
        ]),
      )).rows ?? [];
      const upload = uploadRows[0];
      if (upload?.assetId) {
        await muxRequest(`/assets/${encodeURIComponent(upload.assetId)}`, { method: 'DELETE' });
        await appwriteRequest(
          endpoint,
          projectId,
          functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(upload.$id)}`,
          { method: 'DELETE' },
        ).catch(() => undefined);
      }
    } catch {
      // A post deletion must not fail simply because an old upload row has no
      // asset id or Mux has already removed that asset.
    }
  }
  await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
    { method: 'DELETE' },
  );
  return res.json({ deleted: true });
}

async function updatePostCaption({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const postId = String(payload.postId || '');
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const caption = String(payload.caption ?? '').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!postId || !userId) return res.json({ error: 'Invalid post update request.' }, 400);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'post_update', 120, 60 * 60_000))) {
    return res.json({ error: 'Post edits are temporarily limited.' }, 429);
  }
  const post = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`);
  if (post.authorId !== userId) return res.json({ error: 'Only the post owner can edit it.' }, 403);
  const hasLocationChange = Object.prototype.hasOwnProperty.call(payload, 'locationName');
  const locationName = hasLocationChange ? String(payload.locationName || '').trim() : undefined;
  if (locationName !== undefined && locationName.length > 120) {
    return res.json({ error: 'The location name is too long.' }, 400);
  }
  const hasTagChange = Object.prototype.hasOwnProperty.call(payload, 'taggedUserIds');
  if (hasTagChange && (!Array.isArray(payload.taggedUserIds) || payload.taggedUserIds.length > 20)) {
    return res.json({ error: 'Select up to 20 people to tag.' }, 400);
  }
  const requestedTagIds = hasTagChange
    ? [...new Set(payload.taggedUserIds.map(value => String(value || '')).filter(id => id && id !== userId))]
    : [];

  const articlePrefix = '__roundup_article_title__:';
  if (caption.startsWith(articlePrefix)) {
    const lineBreak = caption.indexOf('\n');
    let title = '';
    try {
      title = decodeURIComponent(caption.slice(articlePrefix.length, lineBreak < 0 ? undefined : lineBreak));
    } catch {
      return res.json({ error: 'The article title is invalid.' }, 400);
    }
    const body = lineBreak < 0 ? '' : caption.slice(lineBreak + 1).trim();
    const wordCount = body ? body.split(/\s+/).length : 0;
    if (post.mediaType !== 'text' || !title.trim() || title.length > 50 || wordCount > 250) {
      return res.json({ error: 'Article titles allow 50 characters and optional bodies allow 250 words.' }, 400);
    }
  } else if ((post.mediaType === 'text' && !caption) || caption.length > 500) {
    return res.json({ error: 'A caption or thought of 500 characters or fewer is required.' }, 400);
  }

  if (caption !== post.caption) {
    const reviewed = await contentSafety.requireScan({ ...post, caption }, req, url => signedMuxUrls(url).playbackUrl);
    if (!reviewed) return res.json({ moderationPending: true }, 202);
  }
  let currentTags = [];
  let postReadPermissions = [];
  if (hasTagChange) {
    currentTags = await collectAllRows(endpoint, projectId, functionKey, POST_TAGS_TABLE_ID, [
      `equal("postId",${JSON.stringify([postId])})`,
    ]);
    const currentTagIds = new Set(currentTags.map(row => row.userId));
    postReadPermissions = (Array.isArray(post.$permissions) ? post.$permissions : [])
      .filter(permission => permission.startsWith('read('));
    for (const taggedUserId of requestedTagIds.filter(id => !currentTagIds.has(id))) {
      if (await directMessageBlocked(endpoint, projectId, functionKey, userId, taggedUserId)) {
        return res.json({ error: 'You cannot tag this account.' }, 403);
      }
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(taggedUserId)}`);
      if (post.visibility === 'followers' && !postReadPermissions.includes(`read("user:${taggedUserId}")`)) {
        return res.json({ error: 'This account cannot view your private post.' }, 403);
      }
    }
  }
  const updated = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      body: { data: { caption, ...(hasLocationChange ? { locationName } : {}) } },
    });
  if (hasTagChange) {
    const currentTagIds = new Set(currentTags.map(row => row.userId));
    for (const row of currentTags.filter(tag => !requestedTagIds.includes(tag.userId))) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${POST_TAGS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
        { method: 'DELETE' });
    }
    for (const taggedUserId of requestedTagIds.filter(id => !currentTagIds.has(id))) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${POST_TAGS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: postTagRowId(postId, taggedUserId),
            data: { postId, userId: taggedUserId },
            permissions: postReadPermissions,
          },
        });
      await createPushNotification({
        endpoint, projectId, functionKey, recipientId: taggedUserId, actorId: userId,
        type: 'mention', text: `tagged you in a post${notificationExcerpt(caption)}`,
        resourceId: postId, targetType: postNotificationTarget(post),
      }).catch(() => undefined);
    }
  }
  return res.json({ caption: updated.caption, updated: true });
}

async function removeOwnPostTag({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const postId = String(payload.postId || '');
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!postId || !userId) return res.json({ error: 'Sign in to remove your tag.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  const tagId = postTagRowId(postId, userId);
  const tag = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POST_TAGS_TABLE_ID}/rows/${encodeURIComponent(tagId)}`)
    .catch(cause => { if (cause?.status === 404) return undefined; throw cause; });
  if (!tag) return res.json({ removed: true });
  if (tag.userId !== userId || tag.postId !== postId) return res.json({ error: 'This tag is unavailable.' }, 403);
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POST_TAGS_TABLE_ID}/rows/${encodeURIComponent(tagId)}`,
    { method: 'DELETE' });
  return res.json({ removed: true });
}

async function sendDirectMessage({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const senderId = req.headers['x-appwrite-user-id'];
  const recipientId = String(payload.recipientId || '');
  const text = String(payload.text || '').trim();
  const mediaUrl = String(payload.mediaUrl || '');
  const mediaUrls = Array.isArray(payload.mediaUrls) ? payload.mediaUrls.map(String) : [];
  const mediaTypes = Array.isArray(payload.mediaTypes) ? payload.mediaTypes.map(String) : [];
  const requestId = String(payload.requestId || '');
  const replyToId = text.match(/^\[roundup-reply:([A-Za-z0-9_.-]{1,64})\]\s*/)?.[1];
  const sharedPostId = text.match(/\[roundup-post:([A-Za-z0-9_-]+)\]/)?.[1];
  let validatedSharedPost;
  let ownedAttachment;
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];

  if (
    !senderId ||
    !recipientId ||
    senderId === recipientId ||
    (!text && !mediaUrl) ||
    requestId.length > 128 ||
    text.length > 4_000 ||
    mediaUrl.length > 2_048 ||
    text.includes('[roundup-media:') ||
    (mediaUrl && !/^https:\/\//i.test(mediaUrl)) ||
    mediaUrls.length > 10 ||
    (mediaUrls.length > 0 && (sharedPostId || mediaUrls.length < 2 || mediaUrls.length !== mediaTypes.length || mediaUrls[0] !== mediaUrl ||
      new Set(mediaUrls).size !== mediaUrls.length || mediaTypes.some(type => !['image', 'video'].includes(type))))
  ) {
    return res.json({ error: 'Invalid message request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, senderId, 'direct_message', 60, 60_000))) {
    return res.json({ error: 'You are sending messages too quickly. Try again in a minute.' }, 429);
  }
  try {
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(recipientId)}`,
    );
  } catch {
    return res.json({ error: 'The recipient account is unavailable.' }, 404);
  }
  if (await directMessageBlocked(endpoint, projectId, functionKey, senderId, recipientId)) {
    return res.json({ error: 'This conversation is unavailable.' }, 403);
  }
  const recipientPreferences = await recipientSettings(endpoint, projectId, functionKey, recipientId);
  if (recipientPreferences.allowMessages === false) {
    return res.json({ error: 'This user is not accepting direct messages.' }, 403);
  }
  if (sharedPostId) {
    validatedSharedPost = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(sharedPostId)}`)
      .catch(() => undefined);
    const canShare = validatedSharedPost &&
      await canAccessPost(endpoint, projectId, functionKey, senderId, validatedSharedPost) &&
      await canAccessPost(endpoint, projectId, functionKey, recipientId, validatedSharedPost);
    if (!canShare) return res.json({ error: 'This post is no longer available to share.' }, 403);
  } else if (mediaUrl) {
    const urlsToCheck = mediaUrls.length ? mediaUrls : [mediaUrl];
    ownedAttachment = await Promise.all(urlsToCheck.map(url => getOwnedStorageFile(endpoint, projectId, functionKey, senderId, url)));
    if (ownedAttachment.some(attachment => !attachment)) return res.json({ error: 'An attachment does not belong to your account.' }, 403);
  }

  const [outgoing, incoming] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(CONVERSATIONS_TABLE_ID, [
      `equal("participantA",${JSON.stringify([senderId])})`,
      `equal("participantB",${JSON.stringify([recipientId])})`,
      'limit(10)',
    ])),
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(CONVERSATIONS_TABLE_ID, [
      `equal("participantA",${JSON.stringify([recipientId])})`,
      `equal("participantB",${JSON.stringify([senderId])})`,
      'limit(10)',
    ])),
  ]);
  // Legacy clients could create two rooms for the same pair with reversed
  // participant order. Resolve one canonical room regardless of sender.
  let conversation = [...(outgoing.rows || []), ...(incoming.rows || [])]
    .sort((left, right) => {
      const leftCanonical = left.$id.startsWith('dm_') ? 0 : 1;
      const rightCanonical = right.$id.startsWith('dm_') ? 0 : 1;
      if (leftCanonical !== rightCanonical) return leftCanonical - rightCanonical;
      return String(left.$createdAt || '').localeCompare(String(right.$createdAt || '')) ||
        left.$id.localeCompare(right.$id);
    })[0];
  if (replyToId) {
    const original = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(replyToId)}`)
      .catch(() => undefined);
    if (!original || original.roomId !== (conversation?.$id || directConversationId(senderId, recipientId))) {
      return res.json({ error: 'The original message is no longer available in this conversation.' }, 400);
    }
  }
  const permissions = readPermissions([senderId, recipientId]);
  if (ownedAttachment) {
    await Promise.all(ownedAttachment.map(attachment => updateStorageFilePermissions(
      endpoint, projectId, functionKey, attachment.fileId, storageFilePermissions(permissions, senderId),
    )));
  }
  if (!conversation) {
    const conversationId = directConversationId(senderId, recipientId);
    // New inbound messages from people the recipient does not follow belong
    // in Requests. The sender always sees their outgoing conversation in Chats.
    const recipientFollowsSender = (await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(FOLLOWS_TABLE_ID, [
        `equal("followerId",${JSON.stringify([recipientId])})`,
        `equal("followingId",${JSON.stringify([senderId])})`,
        'limit(1)',
      ]))).rows?.length > 0;
    try {
      conversation = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: conversationId,
            data: {
              participantA: senderId,
              participantB: recipientId,
              participantAFolder: 'chats',
              participantBFolder: recipientFollowsSender ? 'chats' : 'requests',
              lastMessage: '',
            },
            permissions,
          },
        });
    } catch {
      // Two devices may send the first message at the same instant. The
      // deterministic row id makes the loser reuse the room created by the
      // winner instead of creating a duplicate conversation.
      conversation = await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${conversationId}`,
      );
    }
  }

  // Conversation previews are user-facing. Never expose transport markers or
  // internal post ids that are embedded in the stored message payload.
  const mediaMarker = mediaUrls.length
    ? `[roundup-media:${ownedAttachment.map((attachment, index) => `${attachment.fileId}.${mediaTypes[index] === 'video' ? 'v' : 'i'}`).join(',')}]`
    : '';
  const storedText = mediaMarker ? `${text} ${mediaMarker}`.trim() : text;
  const lastMessage = directMessagePreview(storedText, mediaUrl);
  const senderReadColumn = conversation.participantA === senderId ? 'participantAReadAt' : 'participantBReadAt';
  const messageId = requestId ? directMessageRowId(senderId, requestId) : rowId('message');
  let messageCreated = false;
  let deliveredMessage;
  try {
    deliveredMessage = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: messageId,
          data: { roomId: conversation.$id, roomType: 'direct', senderId, text: storedText, mediaUrl },
          permissions: messagePermissions(senderId, recipientId),
        },
      });
    messageCreated = true;
  } catch (cause) {
    const existing = requestId
      ? await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${messageId}`).catch(() => undefined)
      : undefined;
    if (
      !existing ||
      existing.senderId !== senderId ||
      existing.roomId !== conversation.$id ||
      String(existing.text || '') !== storedText ||
      String(existing.mediaUrl || '') !== mediaUrl
    ) throw cause;
    deliveredMessage = existing;
  }
  // A retry with the same request id must retain the original message time;
  // otherwise a lost response can make an old conversation jump to the top.
  const sentAt = String(deliveredMessage?.$createdAt || new Date().toISOString());
  const conversationPath = `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${conversation.$id}`;
  const recipientFolderColumn = conversation.participantA === senderId ? 'participantBFolder' : 'participantAFolder';
  const senderFolderColumn = conversation.participantA === senderId ? 'participantAFolder' : 'participantBFolder';
  const recipientFolder = conversation[recipientFolderColumn] === 'archived'
    ? 'chats'
    : conversation[recipientFolderColumn] || 'chats';
  try {
    await appwriteRequest(endpoint, projectId, functionKey, conversationPath, {
      method: 'PATCH',
      body: {
        data: {
          lastMessage,
          lastMessageAt: sentAt,
          lastSenderId: senderId,
          [senderReadColumn]: sentAt,
          [senderFolderColumn]: 'chats',
          [recipientFolderColumn]: recipientFolder,
        },
        permissions,
      },
    });
  } catch {
    // Backward-compatible until the optional inbox-order columns are added.
    await appwriteRequest(endpoint, projectId, functionKey, conversationPath, {
      method: 'PATCH',
      body: { data: { lastMessage, [senderReadColumn]: sentAt }, permissions },
    });
  }
  let shareRecorded = false;
  if (sharedPostId && messageCreated) {
    try {
      if (validatedSharedPost && await canAccessPost(endpoint, projectId, functionKey, senderId, validatedSharedPost)) {
        shareRecorded = await recordUniquePostShare(endpoint, projectId, functionKey, sharedPostId, senderId);
      }
    } catch (cause) {
      // The message is already delivered; analytics must never turn a valid
      // share into a failed/duplicated send retry.
      log(`Share counter skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  const messageNotificationId = messageNotificationRowId(messageId);
  let notificationExists = false;
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: messageNotificationId,
        data: {
          recipientId,
          actorId: senderId,
          type: 'message',
          text: 'sent you a message',
          messageId,
          resourceId: conversation.$id,
          read: false,
        },
        permissions: notificationPermissions([recipientId]),
      },
    }).then(() => { notificationExists = true; }).catch(cause => {
      // A retry may find the notification written by the original request.
      notificationExists = cause?.status === 409;
      if (!notificationExists) log(`Message notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    });
  if (notificationExists) {
    try {
      // The recipient can read the realtime message before its notification
      // row exists. Reconcile after insertion so an open chat cannot retain a
      // stale unread badge. Concurrent read requests are idempotent here.
      const latestConversation = await appwriteRequest(endpoint, projectId, functionKey, conversationPath);
      const recipientReadColumn = conversation.participantA === recipientId ? 'participantAReadAt' : 'participantBReadAt';
      const recipientReadAt = Date.parse(String(latestConversation?.[recipientReadColumn] || ''));
      const explicitlyRead = Number.isFinite(recipientReadAt) && recipientReadAt >= Date.parse(sentAt);
      const visibleReceipt = explicitlyRead ? undefined : await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_READS_TABLE_ID}/rows/${messageReadRowId(messageId, recipientId)}`)
        .catch(() => undefined);
      if (explicitlyRead || visibleReceipt?.readAt) {
        await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(messageNotificationId)}`,
          { method: 'PATCH', body: { data: { read: true } } });
      }
    } catch (cause) {
      log(`Message read reconciliation skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  log(`Direct message created for ${recipientId}.`);
  return res.json({ conversationId: conversation.$id, created: messageCreated, mediaUrl, shareRecorded });
}

async function setConversationFolder({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const conversationId = String(payload.conversationId || '');
  const folder = String(payload.folder || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !/^[A-Za-z0-9_.-]{1,36}$/.test(conversationId) || !['chats', 'archived'].includes(folder)) {
    return res.json({ error: 'Choose a valid conversation and folder.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'conversation_folder', 120, 60 * 60_000))) {
    return res.json({ error: 'Too many conversation changes. Try again later.' }, 429);
  }
  const path = `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(conversationId)}`;
  const conversation = await appwriteRequest(endpoint, projectId, functionKey, path)
    .catch(cause => {
      if (cause.status === 404) return undefined;
      throw cause;
    });
  if (!conversation || (conversation.participantA !== userId && conversation.participantB !== userId)) {
    return res.json({ error: 'This conversation is unavailable.' }, 404);
  }
  const column = conversation.participantA === userId ? 'participantAFolder' : 'participantBFolder';
  if (conversation[column] !== folder) {
    await appwriteRequest(endpoint, projectId, functionKey, path, {
      method: 'PATCH', body: { data: { [column]: folder } },
    });
  }
  return res.json({ folder });
}

async function updateConversationState({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const rawIds = payload.conversationIds;
  const conversationIds = Array.isArray(rawIds) ? [...new Set(rawIds.map(String))] : [];
  const operation = String(payload.operation || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (
    !userId || !Array.isArray(rawIds) || conversationIds.length < 1 || conversationIds.length > 20 ||
    conversationIds.length !== rawIds.length ||
    conversationIds.some(id => !/^[A-Za-z0-9_.-]{1,36}$/.test(id)) ||
    !['archive', 'restore', 'mute', 'unmute', 'delete'].includes(operation)
  ) return res.json({ error: 'Choose up to 20 valid conversations and an action.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'conversation_state', 120, 60 * 60_000))) {
    return res.json({ error: 'Too many conversation changes. Try again later.' }, 429);
  }
  // Validate every room before the first write, so a mixed batch cannot
  // mutate one user's room while probing another person's conversation.
  const conversations = await Promise.all(conversationIds.map(async id => {
    const row = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(id)}`)
      .catch(cause => {
        if (cause.status === 404) return undefined;
        throw cause;
      });
    return row;
  }));
  if (conversations.some(row => !row || (row.participantA !== userId && row.participantB !== userId))) {
    return res.json({ error: 'One or more conversations are unavailable.' }, 404);
  }
  const now = new Date().toISOString();
  for (let index = 0; index < conversations.length; index += 4) {
    const batch = conversations.slice(index, index + 4);
    await Promise.all(batch.map(async conversation => {
      const side = conversation.participantA === userId ? 'participantA' : 'participantB';
      const data = operation === 'archive' ? { [`${side}Folder`]: 'archived' }
        : operation === 'restore' ? { [`${side}Folder`]: 'chats' }
          : operation === 'mute' ? { [`${side}Muted`]: true }
            : operation === 'unmute' ? { [`${side}Muted`]: false }
              : { [`${side}DeletedAt`]: now, [`${side}ReadAt`]: now, [`${side}Folder`]: 'chats' };
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(conversation.$id)}`, {
          method: 'PATCH', body: { data },
        });
      if (operation === 'delete') {
        let notifications;
        do {
          notifications = (await appwriteRequest(endpoint, projectId, functionKey,
            tableRowsPath(NOTIFICATIONS_TABLE_ID, [
              `equal("recipientId",${JSON.stringify([userId])})`,
              'equal("type",["message"])',
              `equal("resourceId",${JSON.stringify([conversation.$id])})`,
              'limit(100)',
            ]))).rows ?? [];
          await Promise.all(notifications.map(row => appwriteRequest(endpoint, projectId, functionKey,
            `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
            { method: 'DELETE' })));
        } while (notifications.length === 100);
      }
    }));
  }
  return res.json({ updatedIds: conversationIds });
}

async function unsendDirectMessage({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = req.headers['x-appwrite-user-id'];
  const messageId = String(payload.messageId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !messageId) return res.json({ error: 'Invalid message deletion request.' }, 400);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'message_unsend', 60, 60_000))) {
    return res.json({ error: 'Too many message changes. Try again shortly.' }, 429);
  }

  const message = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(messageId)}`,
  );
  if (message.senderId !== userId) {
    return res.json({ error: 'Only the sender can unsend this message.' }, 403);
  }
  const conversation = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(message.roomId)}`,
  );
  if (conversation.participantA !== userId && conversation.participantB !== userId) {
    return res.json({ error: 'This conversation is unavailable.' }, 403);
  }

  // Remove read receipts first so a deleted message never leaves invisible
  // relationship rows behind.
  let hasMoreReads = true;
  while (hasMoreReads) {
    const reads = (await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath('message_reads', [
        `equal("messageId",${JSON.stringify([messageId])})`,
        'limit(100)',
      ]),
    )).rows ?? [];
    await Promise.all(reads.map(read => appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/message_reads/rows/${encodeURIComponent(read.$id)}`,
      { method: 'DELETE' },
    )));
    hasMoreReads = reads.length === 100;
  }

  let hasMoreReactions = true;
  while (hasMoreReactions) {
    const reactions = (await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(MESSAGE_REACTIONS_TABLE_ID, [
        `equal("messageId",${JSON.stringify([messageId])})`,
        'limit(100)',
      ]))).rows ?? [];
    await Promise.all(reactions.map(reaction => appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reaction.$id)}`,
      { method: 'DELETE' })));
    hasMoreReactions = reactions.length === 100;
  }

  await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' },
  );

  // Only a device attachment belongs to this message. A shared post also has
  // a mediaUrl, but unsending the share must never delete the original post's
  // file. Legacy rows are ownership-checked before cleanup as well.
  const isSharedPostMessage = /\[roundup-post:[A-Za-z0-9_-]+\]/.test(String(message.text || ''));
  if (!isSharedPostMessage && message.mediaUrl) {
    for (const url of chatAttachmentUrls(endpoint, projectId, message)) {
    const ownedFile = await getOwnedStorageFile(
      endpoint,
      projectId,
      functionKey,
      userId,
      url,
    );
    if (ownedFile) {
      await appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        `/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(ownedFile.fileId)}`,
        { method: 'DELETE' },
      ).catch(() => undefined);
    }
    }
  }

  const newest = (await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(MESSAGES_TABLE_ID, [
      `equal("roomId",${JSON.stringify([message.roomId])})`,
      'orderDesc("$createdAt")',
      'limit(1)',
    ]),
  )).rows?.[0];
  const lastMessage = newest ? directMessagePreview(newest.text, newest.mediaUrl) : '';
  const conversationPath = `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(message.roomId)}`;
  try {
    await appwriteRequest(endpoint, projectId, functionKey, conversationPath, {
      method: 'PATCH',
      body: {
        data: {
          lastMessage,
          lastMessageAt: newest?.$createdAt || null,
          lastSenderId: newest?.senderId || '',
        },
      },
    });
  } catch {
    // Backward-compatible until the optional inbox-order columns are added.
    await appwriteRequest(endpoint, projectId, functionKey, conversationPath, {
      method: 'PATCH',
      body: { data: { lastMessage } },
    });
  }
  await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(messageNotificationRowId(messageId))}`,
    { method: 'DELETE' },
  ).catch(() => undefined);
  log(`Direct message ${messageId} unsent by its sender.`);
  return res.json({ conversationId: message.roomId, deleted: true });
}

async function toggleMessageReaction({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const messageId = String(payload.messageId || '');
  const emoji = String(payload.emoji || '');
  const allowedEmoji = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !/^[A-Za-z0-9_.-]{1,64}$/.test(messageId) || !allowedEmoji.includes(emoji)) {
    return res.json({ error: 'Invalid message reaction.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'message_reaction', 120, 60_000))) {
    return res.json({ error: 'Too many reactions. Try again shortly.' }, 429);
  }
  const message = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(messageId)}`)
    .catch(() => undefined);
  if (!message) return res.json({ error: 'Message is unavailable.' }, 404);
  const conversation = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(message.roomId)}`)
    .catch(() => undefined);
  if (!conversation || (conversation.participantA !== userId && conversation.participantB !== userId)) {
    return res.json({ error: 'This conversation is unavailable.' }, 403);
  }
  const reactionId = engagementRowId('mreact', messageId, userId);
  const path = `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reactionId)}`;
  const existing = await appwriteRequest(endpoint, projectId, functionKey, path)
    .catch(cause => { if (cause.status === 404) return undefined; throw cause; });
  if (existing?.emoji === emoji) {
    await appwriteRequest(endpoint, projectId, functionKey, path, { method: 'DELETE' });
    return res.json({ messageId, emoji: null });
  }
  if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey, path, { method: 'PATCH', body: { data: { emoji } } });
  } else {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_REACTIONS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: reactionId,
          data: { roomId: message.roomId, messageId, userId, emoji },
          permissions: messagePermissions(conversation.participantA, conversation.participantB),
        },
      });
  }
  return res.json({ messageId, emoji });
}

async function acknowledgeMessageDelivery({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const ids = [...new Set((Array.isArray(payload.messageIds) ? payload.messageIds : [])
    .map(value => String(value || '')).filter(id => /^[A-Za-z0-9_.-]{1,36}$/.test(id)))].slice(0, 100);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const key = req.headers['x-appwrite-key'];
  if (!userId || !ids.length) return res.json({ error: 'Invalid delivery acknowledgement.' }, 400);
  if (!endpoint || !projectId || !key) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, key, userId, 'message_delivery', 240, 60_000))) {
    return res.json({ error: 'Too many delivery updates.' }, 429);
  }
  const messages = (await appwriteRequest(endpoint, projectId, key, tableRowsPath(MESSAGES_TABLE_ID, [
    `equal("$id",${JSON.stringify(ids)})`, `limit(${ids.length})`,
  ]))).rows ?? [];
  const rooms = new Map();
  for (const roomId of new Set(messages.map(row => row.roomId))) {
    const room = await appwriteRequest(endpoint, projectId, key,
      `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(roomId)}`)
      .catch(() => undefined);
    if (room) rooms.set(roomId, room);
  }
  // Validate the whole batch before writing. A sender or unrelated account
  // cannot manufacture a receipt, even with a known message ID.
  if (messages.length !== ids.length || messages.some(message => {
    const room = rooms.get(message.roomId);
    return !room || message.senderId === userId ||
      ![room.participantA, room.participantB].includes(userId) ||
      ![room.participantA, room.participantB].includes(message.senderId);
  })) return res.json({ error: 'Messages are unavailable to this recipient.' }, 403);
  const deliveredAt = new Date().toISOString();
  await Promise.all(messages.filter(message => !message.deliveredAt).map(message =>
    appwriteRequest(endpoint, projectId, key,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(message.$id)}`,
      { method: 'PATCH', body: { data: { deliveredAt } } })));
  return res.json({ acknowledgedIds: ids });
}

async function markRoomMessagesRead({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const roomId = String(payload.roomId || '');
  const messageIds = [...new Set((Array.isArray(payload.messageIds) ? payload.messageIds : [])
    .map(value => String(value || ''))
    .filter(Boolean))].slice(0, 100);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !roomId) return res.json({ error: 'Invalid read request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'message_reads', 120, 60_000))) {
    return res.json({ error: 'Too many read updates. Try again shortly.' }, 429);
  }
  const conversation = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(roomId)}`)
    .catch(() => undefined);
  const participants = conversation ? [conversation.participantA, conversation.participantB] : [];
  if (!conversation || !participants.includes(userId)) return res.json({ error: 'This conversation is unavailable.' }, 403);
  const readAt = new Date().toISOString();
  const readColumn = conversation.participantA === userId ? 'participantAReadAt' : 'participantBReadAt';
  if (!messageIds.length) await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(roomId)}`, {
      method: 'PATCH',
      body: { data: { [readColumn]: readAt } },
    });
  let notificationUpdates = 0;
  let hasMoreNotifications = !messageIds.length;
  while (hasMoreNotifications) {
    const rows = (await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(NOTIFICATIONS_TABLE_ID, [
        `equal("recipientId",${JSON.stringify([userId])})`,
        'equal("type",["message"])',
        `equal("resourceId",${JSON.stringify([roomId])})`,
        'equal("read",[false])',
        'limit(100)',
      ]))).rows ?? [];
    await Promise.all(rows.map(row => appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
      { method: 'PATCH', body: { data: { read: true } } })));
    notificationUpdates += rows.length;
    hasMoreNotifications = rows.length === 100;
  }
  if (!messageIds.length) return res.json({ created: 0, notificationUpdates, readAt });
  const messages = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(MESSAGES_TABLE_ID, [
      `equal("$id",${JSON.stringify(messageIds)})`,
      `equal("roomId",${JSON.stringify([roomId])})`,
      `limit(${messageIds.length})`,
    ]))).rows ?? [];
  const incoming = messages.filter(message => message.senderId !== userId);
  if (!incoming.length) return res.json({ created: 0 });
  // Targeted screen visibility must not advance a whole-room cursor or clear
  // alerts for messages that are still off screen. Empty IDs remain the
  // explicit notification-shade "Mark as read" action above.
  await Promise.all(incoming.map(message => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(messageNotificationRowId(message.$id))}`,
    { method: 'PATCH', body: { data: { read: true } } })
    .catch(cause => { if (cause?.status !== 404) throw cause; })));
  const incomingIds = incoming.map(message => message.$id);
  const existing = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(MESSAGE_READS_TABLE_ID, [
      `equal("messageId",${JSON.stringify(incomingIds)})`,
      `equal("userId",${JSON.stringify([userId])})`,
      `limit(${incomingIds.length})`,
    ]))).rows ?? [];
  const existingIds = new Set(existing.map(row => row.messageId));
  let created = 0;
  await Promise.all(incoming.filter(message => !existingIds.has(message.$id)).map(async message => {
    const id = messageReadRowId(message.$id, userId);
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_READS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: id,
          data: { messageId: message.$id, userId, readAt },
          permissions: readPermissions(participants),
        },
      }).then(() => { created += 1; }).catch(async cause => {
        const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${MESSAGE_READS_TABLE_ID}/rows/${id}`).catch(() => undefined);
        if (!racedRow) throw cause;
      });
  }));
  return res.json({ created, notificationUpdates, readAt });
}

async function updateTypingStatus({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const roomId = String(payload.roomId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !roomId) return res.json({ error: 'Invalid typing request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'typing', 60, 60_000))) {
    return res.json({ error: 'Typing updates are temporarily limited.' }, 429);
  }
  const conversation = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(roomId)}`)
    .catch(() => undefined);
  const participants = conversation ? [conversation.participantA, conversation.participantB] : [];
  if (!conversation || !participants.includes(userId)) return res.json({ error: 'This conversation is unavailable.' }, 403);
  const existingRows = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(TYPING_STATUS_TABLE_ID, [
      `equal("roomId",${JSON.stringify([roomId])})`,
      `equal("userId",${JSON.stringify([userId])})`,
      'limit(1)',
    ]))).rows ?? [];
  const existing = existingRows[0];
  const updatedAt = new Date().toISOString();
  if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${TYPING_STATUS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
      { method: 'PATCH', body: { data: { updatedAt } } });
  } else {
    const id = typingRowId(roomId, userId);
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${TYPING_STATUS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: id,
          data: { roomId, userId, updatedAt },
          permissions: readPermissions(participants),
        },
      }).catch(async cause => {
        const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${TYPING_STATUS_TABLE_ID}/rows/${id}`).catch(() => undefined);
        if (!racedRow) throw cause;
        await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${TYPING_STATUS_TABLE_ID}/rows/${id}`,
          { method: 'PATCH', body: { data: { updatedAt } } });
      });
  }
  return res.json({ updated: true });
}

async function markAllNotificationsRead({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'notification_read', 30, 60_000))) {
    return res.json({ error: 'Notifications are being updated too frequently.' }, 429);
  }

  let updated = 0;
  let hasMore = true;
  while (hasMore) {
    const rows = (await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(NOTIFICATIONS_TABLE_ID, [
        `equal("recipientId",${JSON.stringify([userId])})`,
        'equal("read",[false])',
        'limit(100)',
      ]),
    )).rows ?? [];
    await Promise.all(rows.map(row => appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
      { method: 'PATCH', body: { data: { read: true } } },
    )));
    updated += rows.length;
    hasMore = rows.length === 100;
  }
  return res.json({ updated });
}

async function listNearbyUsers({ req, res }) {
  // Old app versions cannot label stale locations. Only explicitly capable
  // clients receive last-known profiles instead of treating them as live.
  const includeLastKnown = (req.bodyJson ?? json(req.bodyText)).includeLastKnown === true;
  const userId = req.headers['x-appwrite-user-id'];
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'nearby_list', 60, 60_000))) {
    return res.json({ error: 'Nearby refresh is temporarily limited.' }, 429);
  }
  const [settings, origin] = await Promise.all([
    recipientSettings(endpoint, projectId, functionKey, userId),
    appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PRESENCE_TABLE_ID}/rows/${encodeURIComponent(userId)}`).catch(cause => {
        if (cause.status === 404) return undefined;
        throw cause;
      }),
  ]);
  if (!origin) return res.json({ error: 'Your nearby presence is missing. Refresh your location.' }, 409);
  const latitude = Number(origin.latitude);
  const longitude = Number(origin.longitude);
  const originUpdatedAt = presenceLastSeenAt(origin);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(originUpdatedAt) ||
    Date.now() - originUpdatedAt > PRESENCE_FRESHNESS_MS
  ) {
    return res.json({ error: 'Your nearby presence is stale. Refresh your location.' }, 409);
  }

  const latitudeDelta = PUBLIC_NEARBY_RADIUS_METERS / 111_111;
  const longitudeDelta = latitudeDelta / Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const candidates = [];
  let presenceCursor;
  do {
    const rows = (await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(PRESENCE_TABLE_ID, [
        `greaterThan("latitude",${latitude - latitudeDelta})`,
        `lessThan("latitude",${latitude + latitudeDelta})`,
        `greaterThan("longitude",${longitude - longitudeDelta})`,
        `lessThan("longitude",${longitude + longitudeDelta})`,
        'limit(100)',
        ...(presenceCursor ? [`cursorAfter("${presenceCursor}")`] : []),
      ]),
    )).rows ?? [];
    candidates.push(...rows.filter(row => row.$id !== userId));
    presenceCursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (presenceCursor);

  const now = Date.now();
  const oldestAllowed = now - (includeLastKnown ? PEOPLE_LAST_KNOWN_MS : PRESENCE_FRESHNESS_MS);
  const nearbyCandidates = candidates.flatMap(row => {
    const updatedAt = presenceLastSeenAt(row);
    const candidateLatitude = Number(row.latitude);
    const candidateLongitude = Number(row.longitude);
    if (!Number.isFinite(updatedAt) || updatedAt < oldestAllowed ||
        !Number.isFinite(candidateLatitude) || !Number.isFinite(candidateLongitude)) return [];
    const distance = distanceMeters(
      { latitude, longitude },
      { latitude: candidateLatitude, longitude: candidateLongitude },
    );
    return distance <= PUBLIC_NEARBY_RADIUS_METERS ? [{
      ...row, distanceMeters: Math.round(distance),
      locationUpdatedAt: new Date(updatedAt).toISOString(),
      isLocationStale: now - updatedAt > PRESENCE_FRESHNESS_MS,
    }] : [];
  });
  const candidateIds = nearbyCandidates.map(row => row.$id).filter(Boolean);
  if (!candidateIds.length) {
    // Most viewers have no one within 100 m. Avoid reading their entire
    // follower and block graphs on every automatic refresh in that case.
    const ownProfile = settings.showLocation === true
      ? await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
        .catch(() => undefined)
      : undefined;
    return res.json({ users: ownProfile ? [{
      id: userId,
      isSelf: true,
      name: ownProfile.name || 'You',
      username: `@${ownProfile.username || 'roundup'}`,
      image: ownProfile.avatarUrl || '',
      isFollower: false,
      distanceMeters: 0,
    }] : [] });
  }
  const relationsPromise = Promise.all([
    collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID,
      [`equal("followingId",${JSON.stringify([userId])})`]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID,
      [`equal("blockerId",${JSON.stringify([userId])})`]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID,
      [`equal("blockedUserId",${JSON.stringify([userId])})`]),
    appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
      .catch(() => undefined),
  ]).then(value => ({ value }), error => ({ error }));
  const relationsResult = await relationsPromise;
  if (relationsResult.error) throw relationsResult.error;
  const [follows, outgoingBlocks, incomingBlocks, ownProfile] = relationsResult.value;
  const followerIds = new Set(follows.map(row => row.followerId));
  const blockedIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const visibleLocationIds = new Set();
  const profilesById = new Map();
  for (let offset = 0; offset < candidateIds.length; offset += 100) {
    const batch = candidateIds.slice(offset, offset + 100);
    const [visibleResult, profilesResult] = await Promise.all([
      appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(USER_SETTINGS_TABLE_ID, [
          `equal("userId",${JSON.stringify(batch)})`,
          'equal("showLocation",[true])',
          'limit(100)',
        ]),
      ),
      appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        tableRowsPath(PROFILES_TABLE_ID, [
          `equal("$id",${JSON.stringify(batch)})`,
          'limit(100)',
        ]),
      ),
    ]);
    const visible = visibleResult.rows ?? [];
    visible.forEach(row => visibleLocationIds.add(row.userId));
    (profilesResult.rows ?? []).forEach(profile => profilesById.set(profile.$id, profile));
  }

  const users = nearbyCandidates
    .map(row => {
      if (blockedIds.has(row.$id) || !visibleLocationIds.has(row.$id)) return null;
      const isFollower = followerIds.has(row.$id);
      const profile = profilesById.get(row.$id);
      if (!profile) return null;
      return {
        id: row.$id,
        name: profile.name || 'Roundup member',
        username: `@${profile.username || 'roundup'}`,
        image: profile.avatarUrl || '',
        isFollower,
        distanceMeters: row.distanceMeters,
        locationUpdatedAt: row.locationUpdatedAt,
        isLocationStale: row.isLocationStale,
      };
    })
    .filter(Boolean)
    .sort((left, right) => {
      if (left.isFollower !== right.isFollower) return left.isFollower ? -1 : 1;
      return left.distanceMeters - right.distanceMeters;
    });
  if (settings.showLocation === true && ownProfile) {
    users.unshift({
      id: userId,
      isSelf: true,
      name: ownProfile.name || 'You',
      username: `@${ownProfile.username || 'roundup'}`,
      image: ownProfile.avatarUrl || '',
      isFollower: false,
      distanceMeters: 0,
    });
  }
  return res.json({ users });
}

async function listNearbyPosts({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'nearby_posts', 60, 60_000))) {
    return res.json({ error: 'Nearby feed refresh is temporarily limited.' }, 429);
  }

  const origin = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PRESENCE_TABLE_ID}/rows/${encodeURIComponent(userId)}`,
  ).catch(cause => {
    if (cause.status === 404) return undefined;
    throw cause;
  });
  if (!origin) return res.json({ error: 'Your nearby presence is missing. Refresh your location.' }, 409);
  const latitude = Number(origin.latitude);
  const longitude = Number(origin.longitude);
  const originUpdatedAt = presenceLastSeenAt(origin);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(originUpdatedAt) ||
    Date.now() - originUpdatedAt > PRESENCE_FRESHNESS_MS
  ) {
    return res.json({ error: 'Your nearby presence is stale. Refresh your location.' }, 409);
  }

  const latitudeDelta = NOW_FEED_RADIUS_METERS / 111_111;
  const longitudeDelta = latitudeDelta / Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);
  const postFilters = [
    `greaterThan("latitude",${latitude - latitudeDelta})`,
    `lessThan("latitude",${latitude + latitudeDelta})`,
    `greaterThan("longitude",${longitude - longitudeDelta})`,
    `lessThan("longitude",${longitude + longitudeDelta})`,
  ];
  const loadPostPage = async cursor => (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(POSTS_TABLE_ID, [
      ...postFilters,
      'orderDesc("$createdAt")',
      'limit(100)',
      ...(cursor ? [`cursorAfter("${cursor}")`] : []),
    ]))).rows ?? [];
  const [firstPostPage, outgoingBlocks, incomingBlocks, following] = await Promise.all([
    loadPostPage().catch(cause => {
      // Only a missing ordering index/column warrants the legacy scan.
      // Scanning every matching row during an outage multiplies bandwidth
      // and hides the original backend error from the app.
      if (cause?.status === 400 || cause?.status === 422) return undefined;
      throw cause;
    }),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([userId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([userId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([userId])})`,
    ]),
  ]);
  const blockedIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const followingIds = new Set(following.map(row => row.followingId));
  const nearbyPosts = [];
  const addEligiblePosts = rows => {
    rows.forEach(post => {
      if (!post?.authorId || blockedIds.has(post.authorId)) return;
      if (!parsePostInteractionSettings(post.interactionSettings).nowFeed) return;
      if (post.authorId !== userId && post.visibility !== 'public' &&
          !(post.visibility === 'followers' && followingIds.has(post.authorId))) return;
      if (typeof post.latitude !== 'number' || !Number.isFinite(post.latitude) ||
          typeof post.longitude !== 'number' || !Number.isFinite(post.longitude)) return;
      const distance = Math.round(distanceMeters(
        { latitude, longitude },
        { latitude: Number(post.latitude), longitude: Number(post.longitude) },
      ));
      if (distance <= NOW_FEED_RADIUS_METERS) nearbyPosts.push({ ...post, distanceMeters: distance });
    });
  };
  if (firstPostPage) {
    let page = firstPostPage;
    const visitedCursors = new Set();
    while (page.length) {
      addEligiblePosts(page);
      if (page.length < 100) break;
      if (nearbyPosts.length >= 60) {
        const cutoff = [...nearbyPosts]
          .sort((left, right) => Date.parse(right.$createdAt || '') - Date.parse(left.$createdAt || '') ||
            left.distanceMeters - right.distanceMeters)[59];
        const cutoffTime = Date.parse(cutoff.$createdAt || '');
        const lastPageTime = Date.parse(page[page.length - 1].$createdAt || '');
        if (Number.isFinite(cutoffTime) && Number.isFinite(lastPageTime) && lastPageTime < cutoffTime) break;
      }
      const cursor = page[page.length - 1].$id;
      if (!cursor || visitedCursors.has(cursor)) break;
      visitedCursors.add(cursor);
      page = await loadPostPage(cursor);
    }
  } else {
    // Projects without the newer ordering index still return correct results.
    addEligiblePosts(await collectAllRows(endpoint, projectId, functionKey, POSTS_TABLE_ID, postFilters));
  }
  const posts = await contentSafety.filterPosts(nearbyPosts
    .sort((left, right) => Date.parse(right.$createdAt || '') - Date.parse(left.$createdAt || '') ||
      left.distanceMeters - right.distanceMeters)
    .slice(0, 60), req);
  return res.json({ posts, radiusMeters: NOW_FEED_RADIUS_METERS });
}

async function updateNearbyPresence({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const latitude = Number(payload.latitude);
  const longitude = Number(payload.longitude);
  const remove = payload.remove === true;
  const background = payload.background === true;
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || (!remove && (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180))) {
    return res.json({ error: 'Invalid nearby presence request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (payload.expectedUserId && payload.expectedUserId !== userId) {
    return res.json({ error: 'Nearby account changed.' }, 409);
  }
  // New foreground clients send the same quality metadata as background jobs.
  // Invalid fixes must not overwrite a valid last-known location or heartbeat.
  if (!remove && !background && (payload.accuracy !== undefined || payload.sampledAt !== undefined) &&
      (!Number.isFinite(payload.accuracy) || payload.accuracy <= 0 || payload.accuracy > 50 ||
       !Number.isFinite(payload.sampledAt) || Date.now() - payload.sampledAt > 90_000 ||
       payload.sampledAt - Date.now() > 5_000)) {
    return res.json({ error: 'A fresh, precise nearby location is required.' }, 400);
  }
  if (background && (payload.expectedUserId !== userId ||
      !Number.isFinite(payload.sampledAt) || Date.now() - payload.sampledAt > 90_000 ||
      payload.sampledAt - Date.now() > 5_000 || !Number.isFinite(payload.accuracy) ||
      payload.accuracy <= 0 || payload.accuracy > 50)) {
    return res.json({ error: 'A fresh, precise nearby location is required.' }, 400);
  }
  if (background && (await recipientSettings(endpoint, projectId, functionKey, userId)).showLocation !== true) {
    return res.json({ error: 'Nearby profile sharing is hidden.' }, 403);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'nearby_presence', 360, 60 * 60_000))) {
    return res.json({ error: 'Nearby location is updating too frequently. Try again shortly.' }, 429);
  }
  const rowPath = `/tablesdb/${DATABASE_ID}/tables/${PRESENCE_TABLE_ID}/rows/${encodeURIComponent(userId)}`;
  if (remove) {
    await appwriteRequest(endpoint, projectId, functionKey, rowPath, { method: 'DELETE' }).catch(() => undefined);
    return res.json({ removed: true });
  }
  const [profile, existing] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
      .catch(() => ({})),
    appwriteRequest(endpoint, projectId, functionKey, rowPath).catch(() => undefined),
  ]);
  if (!remove && Number.isFinite(payload.sampledAt) && existing && presenceLastSeenAt(existing) >= payload.sampledAt) {
    return res.json({ updated: false, reason: 'A newer location is already stored.' });
  }
  const data = {
    name: String(profile.name || 'Roundup member').slice(0, 80),
    username: String(profile.username || `user_${userId.slice(-6)}`).slice(0, 32),
    avatarUrl: String(profile.avatarUrl || '').slice(0, 2048),
    latitude,
    longitude,
    // Appwrite may treat a PATCH with unchanged coordinates/profile fields as
    // a no-op, leaving system $updatedAt stale. Explicit heartbeat prevents
    // a stationary user's own People/Now Feed from failing after 10 minutes.
    lastSeenAt: new Date(Number.isFinite(payload.sampledAt) ? payload.sampledAt : Date.now()).toISOString(),
  };
  if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey, rowPath, { method: 'PATCH', body: { data } });
  } else {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PRESENCE_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: userId,
          data,
          permissions: readPermissions([userId]),
        },
      }).catch(async cause => {
        const racedRow = await appwriteRequest(endpoint, projectId, functionKey, rowPath).catch(() => undefined);
        if (!racedRow) throw cause;
        await appwriteRequest(endpoint, projectId, functionKey, rowPath, { method: 'PATCH', body: { data } });
      });
  }
  return res.json({ updated: true });
}

const functionRowId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

// Function-originated social events still use the notifications table. The
// table-create event then delivers FCM through this same Function, keeping
// in-app and phone notifications consistent without trusting a client to
// notify another account.
const postNotificationTarget = post => {
  if (post.mediaType === 'text') return 'brief';
  const mediaCount = Array.isArray(post.mediaUrls) && post.mediaUrls.length
    ? post.mediaUrls.length
    : post.mediaUrl ? 1 : 0;
  const containsVideo = post.mediaType === 'video' || post.mediaType === 'video_landscape' ||
    (Array.isArray(post.mediaTypes) && post.mediaTypes.some(type => type === 'video' || type === 'video_landscape'));
  return containsVideo && mediaCount === 1 ? 'vid' : 'post';
};

const notificationExcerpt = value => {
  let content = String(value || '');
  const prefix = '__roundup_article_title__:';
  if (content.startsWith(prefix)) {
    const lineBreak = content.indexOf('\n');
    try {
      content = decodeURIComponent(content.slice(prefix.length, lineBreak < 0 ? undefined : lineBreak));
    } catch { content = lineBreak < 0 ? '' : content.slice(lineBreak + 1); }
  }
  const normalized = content.replace(/\s+/g, ' ').trim();
  return normalized ? ` — “${normalized.slice(0, 110)}${normalized.length > 110 ? '…' : ''}”` : '';
};

export async function createPushNotification({ endpoint, projectId, functionKey, recipientId, actorId, type, text, resourceId = '', targetType, commentId }) {
  // Reset repeat-action suppression daily; comments and published posts keep
  // permanent IDs so retried events never create another notification.
  const repeatWindow = commentId || type === 'new_post' ? '' : Math.floor(Date.now() / 86_400_000);
  const notificationRowId = `activity_${createHash('sha256').update(JSON.stringify([
    recipientId, actorId, type, resourceId, targetType || '', commentId || '', repeatWindow,
  ])).digest('hex').slice(0, 27)}`;
  try {
    await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: notificationRowId,
        data: {
          recipientId, actorId, type, text, resourceId, read: false,
          ...(targetType ? { targetType } : {}),
          ...(commentId ? { commentId } : {}),
        },
        permissions: notificationPermissions([recipientId]),
      },
    });
  } catch (cause) {
    if (cause.status !== 409) throw cause;
  }
}

const DEFAULT_POST_INTERACTION_SETTINGS = Object.freeze({
  comments: true,
  nowFeed: true,
  dislikeCount: true,
  likeCount: true,
  saveCount: true,
  shareCount: true,
  viewCount: true,
});

function parsePostInteractionSettings(value) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value || '{}') : (value || {});
    return Object.fromEntries(Object.entries(DEFAULT_POST_INTERACTION_SETTINGS).map(([key, fallback]) => [
      key,
      typeof parsed[key] === 'boolean' ? parsed[key] : fallback,
    ]));
  } catch {
    return { ...DEFAULT_POST_INTERACTION_SETTINGS };
  }
}

async function createComment({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const authorId = req.headers['x-appwrite-user-id'];
  const postId = String(payload.postId || '');
  const text = String(payload.text || '').trim();
  const parentId = String(payload.parentId || '').trim();
  const requestId = String(payload.requestId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!authorId || !postId || !text || text.length > 1_000 || requestId.length > 128) {
    return res.json({ error: 'A valid comment of 1000 characters or fewer is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, authorId, 'comment', 30, 60_000))) {
    return res.json({ error: 'You are commenting too quickly. Try again in a minute.' }, 429);
  }
  const post = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
  ).catch(() => undefined);
  if (!post) return res.json({ error: 'This post is unavailable.' }, 404);
  if (!(await canAccessPost(endpoint, projectId, functionKey, authorId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 403);
  }
  if (!parsePostInteractionSettings(post.interactionSettings).comments) {
    return res.json({ error: 'Comments are turned off for this post.' }, 403);
  }
  let parentComment;
  if (parentId) {
    parentComment = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(parentId)}`)
      .catch(() => undefined);
    if (!parentComment || parentComment.postId !== postId) {
      return res.json({ error: 'The comment you are replying to is unavailable.' }, 404);
    }
  }
  const postReadPermissions = postAudienceReadPermissions(post);
  if (!postReadPermissions.length) return res.json({ error: 'This post has invalid audience permissions.' }, 409);
  const commentId = requestId ? commentRequestRowId(authorId, requestId) : rowId('comment');
  let comment;
  try {
    comment = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows`,
      {
        method: 'POST',
        body: {
          rowId: commentId,
          data: {
            postId,
            authorId,
            text,
            ...(parentId ? { parentId } : {}),
            likeCount: 0,
            dislikeCount: 0,
            edited: false,
          },
          permissions: postReadPermissions,
        },
      },
    );
  } catch (cause) {
    const existing = requestId
      ? await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`)
        .catch(() => undefined)
      : undefined;
    if (
      !existing ||
      existing.authorId !== authorId ||
      existing.postId !== postId ||
      String(existing.parentId || '') !== parentId ||
      String(existing.text || '') !== text
    ) throw cause;
    // The original request already completed. Returning the existing row
    // avoids duplicate comments, counters and push notifications.
    return res.json(existing);
  }
  try {
    await changePostCounter(endpoint, projectId, functionKey, postId, 'commentCount', 1);
  } catch (cause) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(comment.$id)}`,
      { method: 'DELETE' }).catch(() => undefined);
    throw cause;
  }
  const mentionedUsernames = [...new Set(
    [...text.matchAll(/(?:^|\s)@([a-z0-9._]{3,32})\b/gi)].map(match => match[1].toLowerCase()),
  )].slice(0, 10);
  const mentionedUserIds = new Set();
  const parentAuthorId = String(parentComment?.authorId || '');
  if (mentionedUsernames.length) {
    const mentionedProfiles = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(PROFILES_TABLE_ID, [
        `equal("username",${JSON.stringify(mentionedUsernames)})`,
        'limit(10)',
      ]),
    ).then(result => result.rows || []).catch(() => []);
    for (const mentionedProfile of mentionedProfiles) {
      const recipientId = String(mentionedProfile.$id || '');
      // A reply to an @mentioned parent is still a reply, not two alerts or
      // a generic mention that hides the more specific reply action.
      if (!recipientId || recipientId === authorId || recipientId === parentAuthorId || mentionedUserIds.has(recipientId)) continue;
      try {
        if (!(await canAccessPost(endpoint, projectId, functionKey, recipientId, post))) continue;
        if (await directMessageBlocked(endpoint, projectId, functionKey, authorId, recipientId)) continue;
        mentionedUserIds.add(recipientId);
        await createPushNotification({
          endpoint,
          projectId,
          functionKey,
          recipientId,
          actorId: authorId,
          type: 'mention',
          text: `mentioned you in a comment${notificationExcerpt(text)}`,
          resourceId: postId,
          targetType: post.mediaType === 'text' ? 'brief' : 'comments',
          commentId: comment.$id,
        });
      } catch (cause) {
        log(`Comment mention notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
      }
    }
  }
  if (parentAuthorId && parentAuthorId !== authorId && !mentionedUserIds.has(parentAuthorId)) {
    try {
      if (!(await directMessageBlocked(endpoint, projectId, functionKey, authorId, parentAuthorId))) {
        mentionedUserIds.add(parentAuthorId);
        await createPushNotification({
          endpoint,
          projectId,
          functionKey,
          recipientId: parentAuthorId,
          actorId: authorId,
          type: 'comment',
          text: `replied to your comment${notificationExcerpt(text)}`,
          resourceId: postId,
          targetType: post.mediaType === 'text' ? 'brief' : 'comments',
          commentId: comment.$id,
        });
      }
    } catch (cause) {
      log(`Comment reply notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  if (post.authorId !== authorId && !mentionedUserIds.has(post.authorId)) {
    await createPushNotification({
      endpoint,
      projectId,
      functionKey,
      recipientId: post.authorId,
      actorId: authorId,
      type: 'comment',
      text: `commented on your post${notificationExcerpt(text)}`,
      resourceId: postId,
      targetType: post.mediaType === 'text' ? 'brief' : 'comments',
      commentId: comment.$id,
    }).catch(cause => log(`Comment notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  }
  return res.json(comment);
}

async function deleteComment({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const commentId = String(payload.commentId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !commentId) return res.json({ error: 'Invalid comment deletion request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'comment_delete', 60, 60 * 60_000))) {
    return res.json({ error: 'Comment changes are temporarily limited.' }, 429);
  }
  const comment = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`)
    .catch(() => undefined);
  if (!comment) return res.json({ deleted: true });
  const post = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(comment.postId)}`)
    .catch(() => undefined);
  if (comment.authorId !== userId && post?.authorId !== userId) {
    return res.json({ error: 'Only the comment or post owner can delete this comment.' }, 403);
  }
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`,
    { method: 'DELETE' });
  const directReplies = await collectAllRows(endpoint, projectId, functionKey, COMMENTS_TABLE_ID, [
    `equal("parentId",${JSON.stringify([commentId])})`,
  ]).catch(() => []);
  await Promise.all(directReplies.map(reply => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(reply.$id)}`,
    { method: 'PATCH', body: { data: { parentId: '' } } }).catch(() => undefined)));
  const reactionRows = await collectAllRows(
    endpoint,
    projectId,
    functionKey,
    COMMENT_REACTIONS_TABLE_ID,
    [`equal("commentId",${JSON.stringify([commentId])})`],
  ).catch(() => []);
  await Promise.all(reactionRows.map(row => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
    { method: 'DELETE' }).catch(() => undefined)));
  // Once the source row is deleted the user operation succeeded. A stale
  // denormalized post counter must not turn that success into a client-side
  // failure that restores a phantom comment; reconciliation can repair it.
  if (post) {
    const currentPinnedCommentIds = [...new Set([
      ...(Array.isArray(post.pinnedCommentIds) ? post.pinnedCommentIds : []),
      post.pinnedCommentId,
    ].map(value => String(value || '')).filter(Boolean))].slice(0, 4);
    if (currentPinnedCommentIds.includes(commentId)) {
      const pinnedCommentIds = currentPinnedCommentIds.filter(id => id !== commentId);
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(post.$id)}`,
        { method: 'PATCH', body: { data: { pinnedCommentId: pinnedCommentIds[0] || '', pinnedCommentIds } } })
        .catch(cause => log(`Pinned comment cleanup skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
    }
    await changePostCounter(endpoint, projectId, functionKey, post.$id, 'commentCount', -1)
      .catch(cause => log(`Comment counter cleanup skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  }
  return res.json({ deleted: true });
}

async function togglePinnedComment({ req, res, log = () => {} }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const commentId = String(payload.commentId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !/^[A-Za-z0-9_.-]{1,36}$/.test(commentId)) {
    return res.json({ error: 'Choose a valid comment.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'comment_pin', 30, 60 * 60_000))) {
    return res.json({ error: 'Comment changes are temporarily limited.' }, 429);
  }
  const comment = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`)
    .catch(() => undefined);
  if (!comment) return res.json({ error: 'This comment is unavailable.' }, 404);
  if (comment.parentId) return res.json({ error: 'Only top-level comments can be pinned.' }, 400);
  const post = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(comment.postId)}`)
    .catch(() => undefined);
  if (!post) return res.json({ error: 'This post is unavailable.' }, 404);
  if (post.authorId !== userId) return res.json({ error: 'Only the post owner can pin comments.' }, 403);
  const currentPinnedCommentIds = [...new Set([
    ...(Array.isArray(post.pinnedCommentIds) ? post.pinnedCommentIds : []),
    post.pinnedCommentId,
  ].map(value => String(value || '')).filter(Boolean))].slice(0, 4);
  const isPinned = currentPinnedCommentIds.includes(commentId);
  if (!isPinned && currentPinnedCommentIds.length >= 4) {
    return res.json({ error: 'You can pin up to 4 comments.' }, 409);
  }
  const pinnedCommentIds = isPinned
    ? currentPinnedCommentIds.filter(id => id !== commentId)
    : [...currentPinnedCommentIds, commentId];
  const pinnedCommentId = pinnedCommentIds[0] || '';
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(post.$id)}`,
    { method: 'PATCH', body: { data: { pinnedCommentId, pinnedCommentIds } } });
  if (!isPinned && comment.authorId !== userId) {
    try {
      if (!(await directMessageBlocked(endpoint, projectId, functionKey, userId, comment.authorId))) {
        await createPushNotification({
          endpoint, projectId, functionKey, recipientId: comment.authorId, actorId: userId,
          type: 'comment', text: `pinned your comment${notificationExcerpt(comment.text)}`,
          resourceId: post.$id, targetType: post.mediaType === 'text' ? 'brief' : 'comments', commentId,
        });
      }
    } catch (cause) {
      log(`Pinned comment notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  return res.json({ pinnedCommentId, pinnedCommentIds });
}

async function updateComment({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const commentId = String(payload.commentId || '');
  const text = String(payload.text || '').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !commentId || !text || text.length > 1_000) {
    return res.json({ error: 'A valid comment of 1000 characters or fewer is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'comment_edit', 60, 60 * 60_000))) {
    return res.json({ error: 'Comment changes are temporarily limited.' }, 429);
  }
  const comment = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`)
    .catch(() => undefined);
  if (!comment) return res.json({ error: 'This comment is unavailable.' }, 404);
  if (comment.authorId !== userId) return res.json({ error: 'Only the comment owner can edit it.' }, 403);
  const updated = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`, {
      method: 'PATCH',
      body: { data: { text, edited: true } },
    });
  return res.json(updated);
}

async function getCommentEngagement({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const commentIds = [...new Set((Array.isArray(payload.commentIds) ? payload.commentIds : [])
    .map(value => String(value || ''))
    .filter(value => /^[A-Za-z0-9_.-]{1,36}$/.test(value)))]
    .slice(0, 100);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Sign in to view comment reactions.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!commentIds.length) return res.json({ reactions: [] });
  const reactions = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(COMMENT_REACTIONS_TABLE_ID, [
      `equal("commentId",${JSON.stringify(commentIds)})`,
      `equal("userId",${JSON.stringify([userId])})`,
      `limit(${commentIds.length})`,
    ]))).rows ?? [];
  return res.json({ reactions: reactions.map(row => ({ commentId: row.commentId, reaction: row.reaction })) });
}

async function toggleCommentReaction({ req, res, log = () => {} }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const commentId = String(payload.commentId || '');
  const reaction = String(payload.reaction || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !commentId || !['like', 'dislike'].includes(reaction)) {
    return res.json({ error: 'Invalid comment reaction request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'comment_reaction', 180, 60_000))) {
    return res.json({ error: 'You are reacting too quickly. Try again shortly.' }, 429);
  }
  const comment = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`)
    .catch(() => undefined);
  if (!comment) return res.json({ error: 'This comment is unavailable.' }, 404);
  const post = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(comment.postId)}`)
    .catch(() => undefined);
  if (!post || !(await canAccessPost(endpoint, projectId, functionKey, userId, post))) {
    return res.json({ error: 'This comment is unavailable.' }, 403);
  }
  const reactionId = engagementRowId('creact', commentId, userId);
  const existing = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reactionId)}`)
    .catch(() => undefined);
  let nextReaction = reaction;
  if (existing?.reaction === reaction) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reactionId)}`,
      { method: 'DELETE' });
    await changeCommentCounter(endpoint, projectId, functionKey, commentId, `${reaction}Count`, -1);
    nextReaction = null;
  } else if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows/${encodeURIComponent(reactionId)}`,
      { method: 'PATCH', body: { data: { reaction } } });
    await changeCommentCounter(endpoint, projectId, functionKey, commentId, `${existing.reaction}Count`, -1);
    await changeCommentCounter(endpoint, projectId, functionKey, commentId, `${reaction}Count`, 1);
  } else {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENT_REACTIONS_TABLE_ID}/rows`, {
        method: 'POST',
        body: { rowId: reactionId, data: { commentId, userId, reaction }, permissions: [] },
      });
    await changeCommentCounter(endpoint, projectId, functionKey, commentId, `${reaction}Count`, 1);
  }
  if (post.authorId === userId) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`,
      { method: 'PATCH', body: { data: { likedByAuthor: nextReaction === 'like' } } });
  }
  const updated = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(commentId)}`);
  if (nextReaction === 'like' && comment.authorId !== userId) {
    try {
      if (!(await directMessageBlocked(endpoint, projectId, functionKey, userId, comment.authorId))) {
        await createPushNotification({
          endpoint, projectId, functionKey, recipientId: comment.authorId, actorId: userId,
          type: 'like', text: `liked your comment${notificationExcerpt(comment.text)}`,
          resourceId: post.$id, targetType: post.mediaType === 'text' ? 'brief' : 'comments', commentId,
        });
      }
    } catch (cause) {
      log(`Comment like notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  return res.json({
    reaction: nextReaction,
    likeCount: Number(updated.likeCount || 0),
    dislikeCount: Number(updated.dislikeCount || 0),
    likedByAuthor: Boolean(updated.likedByAuthor),
  });
}

export async function notifyFollowersOfPost({ post, req, res }) {
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!post?.$id || !post.authorId || !endpoint || !projectId || !functionKey) {
    return res.json({ skipped: true });
  }
  // Confirm the post still exists before notifying from a delayed event.
  const current = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(post.$id)}`)
    .catch(cause => { if (cause.status === 404) return undefined; throw cause; });
  if (!current || current.authorId !== post.authorId) return res.json({ skipped: true });
  const [followers, outgoingBlocks, incomingBlocks] = await Promise.all([
    collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID, [`equal("followingId",${JSON.stringify([current.authorId])})`]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [`equal("blockerId",${JSON.stringify([current.authorId])})`]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [`equal("blockedUserId",${JSON.stringify([current.authorId])})`]),
  ]);
  const blocked = new Set([...outgoingBlocks.map(row => row.blockedUserId), ...incomingBlocks.map(row => row.blockerId)]);
  const recipients = [...new Set(followers.map(row => row.followerId))]
    .filter(id => id && id !== current.authorId && !blocked.has(id));
  for (let offset = 0; offset < recipients.length; offset += 8) {
    await Promise.all(recipients.slice(offset, offset + 8).map(recipientId => createPushNotification({
      endpoint, projectId, functionKey, recipientId, actorId: current.authorId,
      type: 'new_post', text: `just posted${notificationExcerpt(current.caption)}`,
      resourceId: current.$id, targetType: postNotificationTarget(current),
    })));
  }
  return res.json({ notified: recipients.length });
}

async function createPost({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const authorId = String(req.headers['x-appwrite-user-id'] || '');
  const requestId = String(payload.requestId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!authorId || !/^[A-Za-z0-9_-]{8,64}$/.test(requestId)) {
    return res.json({ error: 'Invalid post request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }

  const mediaUrls = Array.isArray(payload.mediaUrls)
    ? payload.mediaUrls.map(value => String(value || '').trim()).filter(Boolean)
    : String(payload.mediaUrl || '').trim() ? [String(payload.mediaUrl).trim()] : [];
  const mediaTypes = Array.isArray(payload.mediaTypes)
    ? payload.mediaTypes.map(value => String(value || ''))
    : mediaUrls.length ? [String(payload.mediaType || '')] : [];
  const mediaFingerprints = Array.isArray(payload.mediaFingerprints)
    ? payload.mediaFingerprints.map(value => String(value || '').trim())
    : [];
  // A carousel stays a post, even if one or more slides are videos.
  // mediaTypes remains authoritative for rendering individual slides.
  const mediaType = mediaUrls.length
    ? (mediaUrls.length === 1 && mediaTypes[0] === 'video' ? 'video' : 'image')
    : 'text';
  const caption = String(payload.caption || '').trim();
  const interactionSettings = parsePostInteractionSettings(payload.interactionSettings);
  const serializedInteractionSettings = JSON.stringify(interactionSettings);
  if (mediaUrls.length > 10 || mediaUrls.length !== mediaTypes.length || mediaTypes.some(type => !['image', 'video'].includes(type))) {
    return res.json({ error: 'A post can contain up to 10 valid photos or videos.' }, 400);
  }
  const imagePrefix = MEDIA_BUCKET_ID
    ? `${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/`
    : '';
  const validMedia = mediaUrls.every((url, index) => mediaTypes[index] === 'video'
    ? /^https:\/\/stream\.mux\.com\/[A-Za-z0-9_-]+\.m3u8(?:\?.*)?$/.test(url)
    : Boolean(imagePrefix) && url.startsWith(imagePrefix) && /\/view(?:\?|$)/.test(url));
  if (!validMedia) return res.json({ error: 'One or more media URLs are invalid.' }, 400);
  const normalizePlaybackUrl = value => String(value || '').split('?')[0];
  const mediaOwnership = await Promise.all(mediaUrls.map(async (url, index) => {
    if (mediaTypes[index] === 'image') {
      return Boolean(await getOwnedStorageFile(endpoint, projectId, functionKey, authorId, url).catch(() => undefined));
    }
    const fingerprint = mediaFingerprints[index];
    const upload = /^[a-f0-9]{64}$/i.test(fingerprint)
      ? await findUploadRow(endpoint, projectId, functionKey, authorId, fingerprint).catch(() => undefined)
      : await findUploadByPlaybackUrl(
        endpoint,
        projectId,
        functionKey,
        authorId,
        normalizePlaybackUrl(url),
      ).catch(() => undefined);
    return Boolean(
      upload &&
      upload.status === 'ready' &&
      normalizePlaybackUrl(upload.playbackUrl) === normalizePlaybackUrl(url),
    );
  }));
  const unownedMediaIndex = mediaOwnership.findIndex(owned => !owned);
  if (unownedMediaIndex >= 0) {
    const mediaLabel = mediaTypes[unownedMediaIndex] === 'video' ? 'Video' : 'Photo';
    return res.json({ error: `${mediaLabel} ${unownedMediaIndex + 1} could not be verified. Please select it again.` }, 403);
  }

  const articlePrefix = '__roundup_article_title__:';
  if (!mediaUrls.length && caption.startsWith(articlePrefix)) {
    const lineBreak = caption.indexOf('\n');
    let title = '';
    try {
      title = decodeURIComponent(caption.slice(articlePrefix.length, lineBreak < 0 ? undefined : lineBreak));
    } catch {
      return res.json({ error: 'The article title is invalid.' }, 400);
    }
    const body = lineBreak < 0 ? '' : caption.slice(lineBreak + 1).trim();
    const wordCount = body ? body.split(/\s+/).length : 0;
    if (!title.trim() || title.length > 50 || wordCount > 250) {
      return res.json({ error: 'Article titles allow 50 characters and optional bodies allow 250 words.' }, 400);
    }
  } else if ((!mediaUrls.length && !caption) || caption.length > 500) {
    return res.json({ error: 'A caption or thought of 500 characters or fewer is required.' }, 400);
  }

  const latitude = payload.latitude === undefined || payload.latitude === null ? undefined : Number(payload.latitude);
  const longitude = payload.longitude === undefined || payload.longitude === null ? undefined : Number(payload.longitude);
  const hasLocation = latitude !== undefined || longitude !== undefined;
  if (hasLocation && (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180)) {
    return res.json({ error: 'The selected location is invalid.' }, 400);
  }
  // Nearby needs approximate posting coordinates, not a device's exact GPS
  // fix. Post rows can be read by their audience, so store only ~100 m cells.
  const postLatitude = hasLocation ? Math.round(latitude * 1_000) / 1_000 : undefined;
  const postLongitude = hasLocation ? Math.round(longitude * 1_000) / 1_000 : undefined;
  const locationName = String(payload.locationName || '').trim();
  if (locationName.length > 120) return res.json({ error: 'The location name is too long.' }, 400);
  const playbackRate = payload.playbackRate === undefined ? undefined : Number(payload.playbackRate);
  if (playbackRate !== undefined && (!Number.isFinite(playbackRate) || playbackRate < 0.5 || playbackRate > 2)) {
    return res.json({ error: 'Invalid video playback rate.' }, 400);
  }
  const videoOverlayText = String(payload.videoOverlayText || '').trim();
  if (videoOverlayText.length > 80) return res.json({ error: 'Video text allows up to 80 characters.' }, 400);
  const thumbnailUrl = String(payload.thumbnailUrl || '').trim();
  if (thumbnailUrl && thumbnailUrl !== '__roundup_fit_cover__' && !/^https:\/\/image\.mux\.com\/[A-Za-z0-9_-]+\//.test(thumbnailUrl)) {
    return res.json({ error: 'Invalid thumbnail.' }, 400);
  }

  const postId = postRequestRowId(authorId, requestId);
  const existing = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${postId}`).catch(() => undefined);
  const reviewed = await contentSafety.requireScan({ $id: postId, mediaUrls, mediaTypes, mediaType, caption, videoOverlayText }, req,
    url => signedMuxUrls(url).playbackUrl);
  if (!reviewed) return res.json({ moderationPending: true }, 202);
  if (!existing && !(await consumeRateLimit(endpoint, projectId, functionKey, authorId, 'post', 10, 60 * 60_000))) {
    return res.json({ error: 'Post limit reached. Try again later.' }, 429);
  }

  const [settings, authorProfile] = await Promise.all([
    recipientSettings(endpoint, projectId, functionKey, authorId),
    appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(authorId)}`),
  ]);
  // Profile privacy drives follow requests and profile visibility everywhere
  // else in the app, so it is authoritative for new post permissions too.
  // The settings value remains a compatibility fallback for older accounts.
  const privateAccount = authorProfile?.isPrivate === true ||
    (authorProfile?.isPrivate === undefined && settings.privateAccount === true);
  const followerRows = privateAccount
    ? await collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID, [
      `equal("followingId",${JSON.stringify([authorId])})`,
    ])
    : [];
  const followerIds = [...new Set(followerRows.map(row => row.followerId).filter(Boolean))];
  const postReadPermissions = privateAccount
    ? [`read("user:${authorId}")`, ...followerIds.map(userId => `read("user:${userId}")`)]
    : ['read("users")'];
  const ownedImageFileIds = mediaUrls
    .map((url, index) => mediaTypes[index] === 'image' ? storageFileIdFromViewUrl(endpoint, url) : undefined)
    .filter(Boolean);
  await Promise.all(ownedImageFileIds.map(fileId => updateStorageFilePermissions(
    endpoint,
    projectId,
    functionKey,
    fileId,
    storageFilePermissions(postReadPermissions, authorId),
  )));
  const createPostRow = () => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: postId,
        data: {
          authorId,
          caption,
          mediaUrl: mediaUrls[0] || '',
          mediaUrls,
          mediaType,
          mediaTypes,
          visibility: privateAccount ? 'followers' : 'public',
          likeCount: 0,
          dislikeCount: 0,
          commentCount: 0,
          saveCount: 0,
          viewCount: 0,
          shareCount: 0,
          interactionSettings: serializedInteractionSettings,
          ...(hasLocation ? { latitude: postLatitude, longitude: postLongitude } : {}),
          ...(locationName ? { locationName } : {}),
          ...(playbackRate !== undefined ? { playbackRate } : {}),
          ...(thumbnailUrl ? { thumbnailUrl } : {}),
          ...(payload.videoMuted !== undefined ? { videoMuted: payload.videoMuted === true } : {}),
          ...(mediaType === 'video' && videoOverlayText ? { videoOverlayText } : {}),
        },
        permissions: [
          ...postReadPermissions,
          `update("user:${authorId}")`,
          `delete("user:${authorId}")`,
        ],
      },
    });
  const post = existing || await createPostRow().catch(async cause => {
    // Two devices may retry the same request simultaneously. The deterministic
    // row id turns that race into one post instead of a duplicate.
    const racedPost = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${postId}`).catch(() => undefined);
    if (racedPost) return racedPost;
    throw cause;
  });

  const taggedUserIds = [...new Set((Array.isArray(payload.taggedUserIds) ? payload.taggedUserIds : [])
    .map(value => String(value || ''))
    .filter(userId => userId && userId !== authorId))].slice(0, 20);
  let skippedTags = 0;
  for (const taggedUserId of taggedUserIds) {
    try {
      if (await directMessageBlocked(endpoint, projectId, functionKey, authorId, taggedUserId)) {
        skippedTags += 1;
        continue;
      }
      if (privateAccount && !followerIds.includes(taggedUserId)) {
        skippedTags += 1;
        continue;
      }
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(taggedUserId)}`);
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${POST_TAGS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: postTagRowId(postId, taggedUserId),
            data: { postId, userId: taggedUserId },
            permissions: postReadPermissions,
          },
        });
      await createPushNotification({
        endpoint,
        projectId,
        functionKey,
        recipientId: taggedUserId,
        actorId: authorId,
        type: 'mention',
        text: `tagged you in a post${notificationExcerpt(post.caption)}`,
        resourceId: postId,
        targetType: postNotificationTarget(post),
      }).catch(cause => log(`Tag notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
    } catch (cause) {
      skippedTags += 1;
      log(`Post tag skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
    }
  }
  return res.json({ ...post, ...(skippedTags ? { tagWarning: `${skippedTags} tag(s) could not be added.` } : {}) });
}

async function upsertProfile({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Sign in is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'profile', 20, 60 * 60_000))) {
    return res.json({ error: 'Profile is being updated too frequently. Try again later.' }, 429);
  }
  const rowPath = `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`;
  const existing = await appwriteRequest(endpoint, projectId, functionKey, rowPath).catch(() => undefined);
  const has = key => Object.prototype.hasOwnProperty.call(payload, key);
  const name = has('name') ? String(payload.name || '').trim() : undefined;
  const username = has('username') ? String(payload.username || '').trim().toLowerCase() : undefined;
  const bio = has('bio') ? String(payload.bio || '').trim() : undefined;
  const avatarUrl = has('avatarUrl') ? String(payload.avatarUrl || '').trim() : undefined;
  if (name !== undefined && (name.length < 2 || name.length > 80)) {
    return res.json({ error: 'Name must contain 2-80 characters.' }, 400);
  }
  if (username !== undefined && !/^[a-z0-9._]{3,32}$/.test(username)) {
    return res.json({ error: 'Username must be 3-32 characters: letters, numbers, dots, or underscore.' }, 400);
  }
  if (bio !== undefined && bio.length > 150) return res.json({ error: 'Bio must be 150 characters or fewer.' }, 400);
  let ownedAvatar;
  if (avatarUrl !== undefined && avatarUrl) {
    const imagePrefix = MEDIA_BUCKET_ID
      ? `${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/`
      : '';
    if (!imagePrefix || !avatarUrl.startsWith(imagePrefix) || !/\/view(?:\?|$)/.test(avatarUrl)) {
      return res.json({ error: 'Invalid profile photo URL.' }, 400);
    }
    ownedAvatar = await getOwnedStorageFile(endpoint, projectId, functionKey, userId, avatarUrl);
    if (!ownedAvatar) {
      return res.json({ error: 'This profile photo does not belong to your account.' }, 403);
    }
  }
  if (!existing && (!name || !username)) return res.json({ error: 'Name and username are required.' }, 400);
  if (username !== undefined) {
    const matches = (await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(PROFILES_TABLE_ID, [
        `equal("username",${JSON.stringify([username])})`,
        'limit(2)',
      ]))).rows ?? [];
    if (matches.some(row => row.$id !== userId)) return res.json({ error: 'This username is already taken. Try another one.' }, 409);
  }
  const data = {
    ...(name !== undefined ? { name } : {}),
    ...(username !== undefined ? { username } : {}),
    ...(bio !== undefined ? { bio } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(existing && username !== undefined && username !== existing.username && existing.username
      ? { previousUsername: String(existing.username).slice(0, 32) }
      : {}),
    ...(has('isPrivate') ? { isPrivate: payload.isPrivate === true } : {}),
  };
  if (ownedAvatar) {
    await updateStorageFilePermissions(
      endpoint,
      projectId,
      functionKey,
      ownedAvatar.fileId,
      storageFilePermissions(['read("users")'], userId),
    );
  }
  if (existing) {
    const updated = await appwriteRequest(endpoint, projectId, functionKey, rowPath, {
      method: 'PATCH',
      body: { data, permissions: ['read("users")'] },
    });
    if (avatarUrl !== undefined && existing.avatarUrl && existing.avatarUrl !== avatarUrl) {
      await deleteOwnedStorageFileIfUnreferenced(
        endpoint,
        projectId,
        functionKey,
        userId,
        existing.avatarUrl,
      ).catch(() => undefined);
    }
    return res.json(updated);
  }
  return res.json(await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: userId,
        data: {
          name,
          username,
          bio: bio || '',
          avatarUrl: avatarUrl || '',
          isPrivate: payload.isPrivate === true,
        },
        permissions: ['read("users")'],
      },
    }));
}

/**
 * One-time per-account migration for legacy files created while the media
 * bucket had a broad authenticated-read grant. New writes already set these
 * permissions inline; this makes existing avatars, posts and direct-message
 * attachments safe before that bucket-wide read permission is removed.
 */
async function syncOwnedMediaAccess({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Sign in is required.' }, 401);
  if (!endpoint || !projectId || !functionKey || !MEDIA_BUCKET_ID) {
    return res.json({ error: 'Function media configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'media_access_sync', 3, 24 * 60 * 60_000))) {
    return res.json({ error: 'Media access was already synchronized recently.' }, 429);
  }

  let updated = 0;
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
    .catch(() => undefined);
  if (profile?.avatarUrl) {
    const avatar = await getOwnedStorageFile(endpoint, projectId, functionKey, userId, profile.avatarUrl);
    if (avatar) {
      await updateStorageFilePermissions(endpoint, projectId, functionKey, avatar.fileId,
        storageFilePermissions(['read("users")'], userId));
      updated += 1;
    }
  }

  const posts = await collectAllRows(endpoint, projectId, functionKey, POSTS_TABLE_ID, [
    `equal("authorId",${JSON.stringify([userId])})`,
  ]);
  for (const post of posts) {
    const readAccess = (Array.isArray(post.$permissions) ? post.$permissions : [])
      .filter(permission => String(permission).startsWith('read('));
    if (!readAccess.length) continue;
    const mediaUrls = Array.isArray(post.mediaUrls) && post.mediaUrls.length
      ? post.mediaUrls
      : [post.mediaUrl].filter(Boolean);
    for (const url of mediaUrls) {
      const fileId = storageFileIdFromViewUrl(endpoint, String(url || ''));
      if (!fileId) continue;
      const owned = await getOwnedStorageFile(endpoint, projectId, functionKey, userId, String(url));
      if (!owned) continue;
      await updateStorageFilePermissions(endpoint, projectId, functionKey, fileId,
        storageFilePermissions(readAccess, userId));
      updated += 1;
    }
  }

  const messages = await collectAllRows(endpoint, projectId, functionKey, MESSAGES_TABLE_ID, [
    `equal("senderId",${JSON.stringify([userId])})`,
  ]);
  const conversationCache = new Map();
  for (const message of messages) {
    if (!message.mediaUrl || String(message.text || '').includes('[roundup-post:')) continue;
    const owned = await getOwnedStorageFile(endpoint, projectId, functionKey, userId, String(message.mediaUrl));
    if (!owned) continue;
    let conversation = conversationCache.get(message.roomId);
    if (!conversation) {
      conversation = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(message.roomId)}`)
        .catch(() => undefined);
      if (conversation) conversationCache.set(message.roomId, conversation);
    }
    if (!conversation) continue;
    const readAccess = readPermissions([conversation.participantA, conversation.participantB].filter(Boolean));
    await updateStorageFilePermissions(endpoint, projectId, functionKey, owned.fileId,
      storageFilePermissions(readAccess, userId));
    updated += 1;
  }
  return res.json({ updated });
}

// Reconcile post file permissions after an account privacy change. File IDs
// can also be used by a chat or the avatar, so collect every legitimate read
// grant before changing a file instead of overwriting access per reference.
async function syncOwnedPostMediaPrivacy({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Sign in is required.' }, 401);
  if (!endpoint || !projectId || !functionKey || !MEDIA_BUCKET_ID) return res.json({ error: 'Function media configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'privacy_media_sync', 20, 24 * 60 * 60_000))) {
    return res.json({ error: 'Too many privacy updates. Try again later.' }, 429);
  }
  const [posts, messages, profile] = await Promise.all([
    collectAllRows(endpoint, projectId, functionKey, POSTS_TABLE_ID, [`equal("authorId",${JSON.stringify([userId])})`]),
    collectAllRows(endpoint, projectId, functionKey, MESSAGES_TABLE_ID, [`equal("senderId",${JSON.stringify([userId])})`]),
    appwriteRequest(endpoint, projectId, functionKey, `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`),
  ]);
  const desired = new Map();
  const privateMuxUrls = new Set();
  const collect = (url, permissions, create, privatePost = false) => {
    const id = storageFileIdFromViewUrl(endpoint, String(url || ''));
    if (!id || (!create && !desired.has(id))) return;
    const entry = desired.get(id) || { url, reads: new Set(), privatePost: false };
    entry.privatePost ||= privatePost;
    for (const permission of permissions || []) {
      if (String(permission).startsWith('read(')) entry.reads.add(permission);
    }
    desired.set(id, entry);
  };
  for (const post of posts) {
    const urls = Array.isArray(post.mediaUrls) && post.mediaUrls.length ? post.mediaUrls : [post.mediaUrl].filter(Boolean);
    const readAccess = (post.$permissions || []).filter(permission => String(permission).startsWith('read('));
    if (!readAccess.length || (post.visibility !== 'public' && readAccess.includes('read("users")'))) {
      throw new Error('Post audience could not be verified.');
    }
    for (const url of urls) {
      if (storageFileIdFromViewUrl(endpoint, String(url || ''))) collect(url, readAccess, true, post.visibility !== 'public');
      else if (muxPlaybackIdFromUrl(String(url || ''))) {
        if (post.visibility !== 'public') privateMuxUrls.add(String(url).split('?')[0]);
      } else {
        throw new Error('Post media location requires privacy review.');
      }
    }
  }
  if (privateMuxUrls.size) {
    const trackers = await collectAllRows(endpoint, projectId, functionKey, MEDIA_UPLOADS_TABLE_ID, [`equal("ownerId",${JSON.stringify([userId])})`]);
    const verifiedAssets = new Map();
    for (const url of privateMuxUrls) {
      const tracker = trackers.find(item => item.ownerId === userId && String(item.playbackUrl || '').split('?')[0] === url && item.playbackPolicy === 'signed');
      if (!tracker) {
        throw new Error('Private video playback requires a verified signed asset.');
      }
      let assetId = tracker.assetId;
      if (!assetId && tracker.uploadId && !String(tracker.uploadId).startsWith('clip_')) {
        assetId = (await muxRequest(`/uploads/${encodeURIComponent(tracker.uploadId)}`))?.asset_id;
      }
      if (!assetId) throw new Error('Private video asset ownership could not be verified.');
      if (!verifiedAssets.has(assetId)) verifiedAssets.set(assetId, await muxRequest(`/assets/${encodeURIComponent(assetId)}`));
      const playbackIds = verifiedAssets.get(assetId)?.playback_ids;
      const targetId = muxPlaybackIdFromUrl(url);
      if (!Array.isArray(playbackIds) || !playbackIds.some(item => item.id === targetId && item.policy === 'signed') || playbackIds.some(item => item.policy === 'public')) {
        throw new Error('Private video has an unsafe playback policy.');
      }
    }
  }
  if (profile?.avatarUrl) collect(profile.avatarUrl, ['read("users")'], false);
  for (const message of messages) {
    if (String(message.text || '').includes('[roundup-post:')) continue;
    const text = String(message.text || '');
    if (text.includes('[roundup-media:')) {
      const group = text.match(/\[roundup-media:([A-Za-z0-9_.,-]+)\]/)?.[1];
      if (!group || group.split(',').some(part => !/^[A-Za-z0-9_.-]{1,64}\.[iv]$/.test(part))) {
        throw new Error('Chat media references could not be verified.');
      }
    }
    for (const url of chatAttachmentUrls(endpoint, projectId, message)) {
      const id = storageFileIdFromViewUrl(endpoint, String(url || ''));
      if (id && desired.has(id) && !(message.$permissions || []).some(permission => String(permission).startsWith('read('))) {
        throw new Error('Chat media access could not be verified.');
      }
      collect(url, message.$permissions, false);
    }
  }
  const entries = [...desired];
  for (const [, entry] of entries) {
    if (entry.privatePost && (entry.reads.has('read("users")') || entry.reads.has('read("any")'))) {
      throw new Error('A private post shares media with a public item.');
    }
  }
  // Verify every file before the first write. Bounded concurrency reduces
  // timeout risk without producing a burst proportional to account size.
  const batchSize = 5;
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    const batch = entries.slice(offset, offset + batchSize);
    const owned = await Promise.all(batch.map(([, entry]) => getOwnedStorageFile(endpoint, projectId, functionKey, userId, entry.url)));
    if (owned.some(file => !file)) throw new Error('Post media ownership could not be verified.');
  }
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    const batch = entries.slice(offset, offset + batchSize);
    // Wait for every in-flight request before reporting an error so a client
    // rollback cannot race a still-running permission update from this batch.
    const results = await Promise.allSettled(batch.map(([fileId, entry]) => updateStorageFilePermissions(
      endpoint, projectId, functionKey, fileId, storageFilePermissions([...entry.reads], userId),
    )));
    if (results.some(result => result.status === 'rejected')) throw new Error('Post media permissions could not be updated.');
  }
  return res.json({ updated: entries.length });
}

async function togglePostReaction({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = req.headers['x-appwrite-user-id'];
  const postId = String(payload.postId || '');
  const reaction = String(payload.reaction || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !postId || !['like', 'dislike'].includes(reaction)) {
    return res.json({ error: 'Invalid reaction request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'reaction', 120, 60_000))) {
    return res.json({ error: 'You are reacting too quickly. Try again shortly.' }, 429);
  }
  const post = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
  ).catch(() => undefined);
  if (!post) return res.json({ error: 'This post is unavailable.' }, 404);
  if (!(await canAccessPost(endpoint, projectId, functionKey, userId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 403);
  }
  const existingRows = (await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(REACTIONS_TABLE_ID, [
      `equal("postId",${JSON.stringify([postId])})`,
      `equal("userId",${JSON.stringify([userId])})`,
      'limit(2)',
    ]),
  )).rows ?? [];
  const existing = existingRows[0];
  if (existing?.reaction === reaction) {
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
      { method: 'DELETE' },
    );
    try {
      await changePostCounter(endpoint, projectId, functionKey, postId, `${reaction}Count`, -1);
    } catch (cause) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: existing.$id,
            data: { postId, userId, reaction },
            permissions: existing.$permissions,
          },
        }).catch(() => undefined);
      throw cause;
    }
    return res.json({ reaction: null });
  }
  if (existing) {
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
      { method: 'PATCH', body: { data: { reaction } } },
    );
    let oldCounterDecremented = false;
    try {
      await changePostCounter(endpoint, projectId, functionKey, postId, `${existing.reaction}Count`, -1);
      oldCounterDecremented = true;
      await changePostCounter(endpoint, projectId, functionKey, postId, `${reaction}Count`, 1);
    } catch (cause) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
        { method: 'PATCH', body: { data: { reaction: existing.reaction } } }).catch(() => undefined);
      if (oldCounterDecremented) {
        await changePostCounter(endpoint, projectId, functionKey, postId, `${existing.reaction}Count`, 1).catch(() => undefined);
      }
      throw cause;
    }
  } else {
    const createdReaction = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows`,
      {
        method: 'POST',
        body: {
          rowId: engagementRowId('reaction', postId, userId),
          data: { postId, userId, reaction },
          permissions: readPermissions([userId]),
        },
      },
    );
    try {
      await changePostCounter(endpoint, projectId, functionKey, postId, `${reaction}Count`, 1);
    } catch (cause) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${REACTIONS_TABLE_ID}/rows/${encodeURIComponent(createdReaction.$id)}`,
        { method: 'DELETE' }).catch(() => undefined);
      throw cause;
    }
  }
  if (reaction === 'like' && post.authorId !== userId) {
    await createPushNotification({
      endpoint,
      projectId,
      functionKey,
      recipientId: post.authorId,
      actorId: userId,
      type: reaction,
      text: `${reaction}d your post${notificationExcerpt(post.caption)}`,
      resourceId: postId,
      targetType: postNotificationTarget(post),
    }).catch(cause => log(`Reaction notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  }
  return res.json({ reaction });
}

async function toggleSavedPost({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const postId = String(payload.postId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !postId) return res.json({ error: 'Invalid saved-post request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'saved_post', 120, 60_000))) {
    return res.json({ error: 'You are updating saved posts too quickly. Try again shortly.' }, 429);
  }

  const post = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
  );
  if (!(await canAccessPost(endpoint, projectId, functionKey, userId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 403);
  }

  const existingRows = (await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(SAVED_POSTS_TABLE_ID, [
      `equal("postId",${JSON.stringify([postId])})`,
      `equal("userId",${JSON.stringify([userId])})`,
      'limit(100)',
    ]),
  )).rows ?? [];
  if (existingRows.length) {
    await changePostCounter(endpoint, projectId, functionKey, postId, 'saveCount', -1);
    try {
      await Promise.all(existingRows.map(row => appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${SAVED_POSTS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
        { method: 'DELETE' },
      )));
    } catch (cause) {
      await changePostCounter(endpoint, projectId, functionKey, postId, 'saveCount', 1).catch(() => undefined);
      throw cause;
    }
    return res.json({ saved: false });
  }

  const savedId = engagementRowId('save', postId, userId);
  const createdSave = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${SAVED_POSTS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: savedId,
        data: { postId, userId },
        permissions: readPermissions([userId]),
      },
    }).then(row => ({ created: true, row })).catch(async cause => {
      const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${SAVED_POSTS_TABLE_ID}/rows/${savedId}`).catch(() => undefined);
      if (!racedRow) throw cause;
      return { created: false, row: racedRow };
    });
  if (createdSave.created) {
    try {
      await changePostCounter(endpoint, projectId, functionKey, postId, 'saveCount', 1);
    } catch (cause) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${SAVED_POSTS_TABLE_ID}/rows/${encodeURIComponent(createdSave.row.$id)}`,
        { method: 'DELETE' }).catch(() => undefined);
      throw cause;
    }
  }
  return res.json({ saved: true });
}

async function getPostSaveCounts({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  const postIds = [...new Set((Array.isArray(payload.postIds) ? payload.postIds : [])
    .map(value => String(value || '').trim())
    .filter(Boolean))].slice(0, 50);
  if (!userId) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!postIds.length) return res.json({ counts: {} });
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'save_counts', 180, 60_000))) {
    return res.json({ error: 'Save counts are temporarily limited. Try again shortly.' }, 429);
  }

  const response = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(POSTS_TABLE_ID, [
      `equal("$id",${JSON.stringify(postIds)})`,
      `limit(${postIds.length})`,
    ]),
  );
  const counts = Object.fromEntries(postIds.map(postId => [postId, 0]));
  (response.rows ?? []).forEach(post => {
    counts[post.$id] = Math.max(0, Number(post.saveCount ?? 0));
  });
  return res.json({ counts });
}

async function recordPostView({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = req.headers['x-appwrite-user-id'];
  const postId = String(payload.postId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !postId) return res.json({ error: 'Invalid post view request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'post_view', 500, 60 * 60_000))) {
    return res.json({ error: 'Post views are temporarily limited.' }, 429);
  }
  const post = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
  );
  if (!(await canAccessPost(endpoint, projectId, functionKey, userId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 403);
  }
  if (post.authorId === userId) return res.json({ created: false });
  const viewRowId = engagementRowId('view', postId, userId);
  try {
    const createdView = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${VIEWS_TABLE_ID}/rows`,
      {
        method: 'POST',
        body: {
          rowId: viewRowId,
          data: { postId, userId },
          permissions: readPermissions([userId]),
        },
      },
    );
    try {
      await changePostCounter(endpoint, projectId, functionKey, postId, 'viewCount', 1);
    } catch (counterCause) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${VIEWS_TABLE_ID}/rows/${encodeURIComponent(createdView.$id)}`,
        { method: 'DELETE' }).catch(() => undefined);
      throw counterCause;
    }
    return res.json({ created: true });
  } catch (cause) {
    const existing = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${VIEWS_TABLE_ID}/rows/${viewRowId}`,
    ).catch(() => undefined);
    if (existing) return res.json({ created: false });
    throw cause;
  }
}

async function recordPostShare({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const postId = String(payload.postId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !postId) return res.json({ error: 'Invalid post share request.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'post_share', 120, 60 * 60_000))) {
    return res.json({ error: 'Post shares are temporarily limited.' }, 429);
  }
  const post = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(postId)}`,
  ).catch(() => undefined);
  if (!post) return res.json({ error: 'This post is unavailable.' }, 404);
  if (!(await canAccessPost(endpoint, projectId, functionKey, userId, post))) {
    return res.json({ error: 'This post is unavailable.' }, 403);
  }
  const recorded = await recordUniquePostShare(endpoint, projectId, functionKey, postId, userId);
  return res.json({ recorded });
}

async function rebuildPostCounters({ req, res }) {
  // Migration-only action. Reject end-user executions and require a separate
  // secret even when Function execute access or a domain is misconfigured.
  if (req.headers['x-appwrite-user-id']) return res.json({ error: 'Console execution is required.' }, 403);
  const maintenanceToken = process.env.ROUNDUP_MAINTENANCE_TOKEN;
  if (!maintenanceToken) {
    return res.json({ error: 'Maintenance access is not configured.' }, 503);
  }
  if (!safelyMatchesSecret(req.headers['x-roundup-maintenance-token'], maintenanceToken)) {
    return res.json({ error: 'Maintenance access denied.' }, 403);
  }
  const payload = req.bodyJson ?? json(req.bodyText);
  const cursor = String(payload.cursor || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  const posts = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(POSTS_TABLE_ID, [
      'limit(25)',
      'orderAsc("$id")',
      ...(cursor ? [`cursorAfter("${cursor}")`] : []),
    ]))).rows ?? [];
  const countRows = async (tableId, queries) => {
    const params = new URLSearchParams({ total: 'true' });
    queries.forEach(query => params.append('queries[]', query));
    params.append('queries[]', 'limit(1)');
    const result = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`);
    return Number(result.total || 0);
  };
  for (const post of posts) {
    const postFilter = `equal("postId",${JSON.stringify([post.$id])})`;
    const [likeCount, dislikeCount, commentCount, viewCount, shareCount] = await Promise.all([
      countRows(REACTIONS_TABLE_ID, [postFilter, 'equal("reaction",["like"])']),
      countRows(REACTIONS_TABLE_ID, [postFilter, 'equal("reaction",["dislike"])']),
      countRows(COMMENTS_TABLE_ID, [postFilter]),
      countRows(VIEWS_TABLE_ID, [postFilter, `notEqual("userId",${JSON.stringify([post.authorId])})`]),
      countRows(SHARES_TABLE_ID, [postFilter]),
    ]);
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(post.$id)}`,
      { method: 'PATCH', body: { data: { likeCount, dislikeCount, commentCount, viewCount, shareCount } } });
  }
  return res.json({
    processed: posts.length,
    nextCursor: posts.length === 25 ? posts[posts.length - 1].$id : null,
  });
}

async function updateBlock({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const blockerId = String(req.headers['x-appwrite-user-id'] || '');
  const blockedUserId = String(payload.blockedUserId || '');
  const blockId = String(payload.blockId || '');
  const shouldBlock = payload.blocked !== false;
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!blockerId || (shouldBlock ? (!blockedUserId || blockedUserId === blockerId) : !blockId)) {
    return res.json({ error: 'Invalid block request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, blockerId, 'block', 30, 60 * 60_000))) {
    return res.json({ error: 'Block changes are temporarily limited.' }, 429);
  }
  if (!shouldBlock) {
    const row = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${BLOCKS_TABLE_ID}/rows/${encodeURIComponent(blockId)}`)
      .catch(() => undefined);
    if (!row) return res.json({ blocked: false });
    if (row.blockerId !== blockerId) return res.json({ error: 'You cannot change this block.' }, 403);
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${BLOCKS_TABLE_ID}/rows/${encodeURIComponent(blockId)}`,
      { method: 'DELETE' });
    return res.json({ blocked: false });
  }
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(blockedUserId)}`)
    .catch(() => undefined);
  if (!profile) return res.json({ error: 'This account is unavailable.' }, 404);
  const id = blockRowId(blockerId, blockedUserId);
  const existingRows = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([blockerId])})`,
      `equal("blockedUserId",${JSON.stringify([blockedUserId])})`,
      'limit(1)',
    ]))).rows ?? [];
  const existing = existingRows[0];
  if (!existing) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${BLOCKS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: id,
          data: { blockerId, blockedUserId },
          permissions: readPermissions([blockerId]),
        },
      }).catch(async cause => {
        const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${BLOCKS_TABLE_ID}/rows/${id}`).catch(() => undefined);
        if (!racedRow) throw cause;
      });
  }
  const [outgoing, incoming, sentRequests, receivedRequests] = await Promise.all([
    collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([blockerId])})`,
      `equal("followingId",${JSON.stringify([blockedUserId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([blockedUserId])})`,
      `equal("followingId",${JSON.stringify([blockerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, FOLLOW_REQUESTS_TABLE_ID, [
      `equal("requesterId",${JSON.stringify([blockerId])})`,
      `equal("recipientId",${JSON.stringify([blockedUserId])})`,
      'equal("status",["pending"])',
    ]),
    collectAllRows(endpoint, projectId, functionKey, FOLLOW_REQUESTS_TABLE_ID, [
      `equal("requesterId",${JSON.stringify([blockedUserId])})`,
      `equal("recipientId",${JSON.stringify([blockerId])})`,
      'equal("status",["pending"])',
    ]),
  ]);
  await Promise.all([
    ...outgoing,
    ...incoming,
  ].map(row => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
    { method: 'DELETE' })));
  await Promise.all([
    ...sentRequests,
    ...receivedRequests,
  ].map(row => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
    { method: 'DELETE' })));
  return res.json({ blockId: existing?.$id || id, blocked: true });
}

async function listHiddenUserIds({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'hidden_users', 120, 60_000))) {
    return res.json({ error: 'Safety data is being refreshed too frequently.' }, 429);
  }
  const [outgoing, incoming] = await Promise.all([
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([userId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([userId])})`,
    ]),
  ]);
  return res.json({
    userIds: [...new Set([
      ...outgoing.map(row => row.blockedUserId),
      ...incoming.map(row => row.blockerId),
    ].filter(Boolean))],
  });
}

async function getProfileSummary({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const userId = String(payload.userId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId || !userId) return res.json({ error: 'A valid account is required.' }, 400);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'profile_summary', 120, 60_000))) {
    return res.json({ error: 'Profile details are being refreshed too frequently.' }, 429);
  }
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
    .catch(() => undefined);
  if (!profile || (viewerId !== userId && await directMessageBlocked(endpoint, projectId, functionKey, viewerId, userId))) {
    return res.json({ error: 'This account is unavailable.' }, 404);
  }
  const count = async (tableId, filters) => {
    const params = new URLSearchParams({ total: 'true' });
    filters.forEach(filter => params.append('queries[]', filter));
    params.append('queries[]', 'limit(1)');
    const result = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`);
    return Number(result.total || 0);
  };
  const authorFilter = `equal("authorId",${JSON.stringify([userId])})`;
  const [followers, following, totalPosts, text, videoCandidates] = await Promise.all([
    count(FOLLOWS_TABLE_ID, [`equal("followingId",${JSON.stringify([userId])})`]),
    count(FOLLOWS_TABLE_ID, [`equal("followerId",${JSON.stringify([userId])})`]),
    count(POSTS_TABLE_ID, [authorFilter]),
    count(POSTS_TABLE_ID, [authorFilter, 'equal("mediaType",["text"])']),
    collectAllRows(endpoint, projectId, functionKey, POSTS_TABLE_ID, [
      authorFilter, 'equal("mediaType",["video","video_landscape"])',
    ]),
  ]);
  const videos = videoCandidates.filter(post =>
    (Array.isArray(post.mediaUrls) && post.mediaUrls.length > 0 ? post.mediaUrls.length : 1) === 1,
  ).length;
  return res.json({
    followers,
    following,
    media: Math.max(0, totalPosts - text - videos),
    text,
    videos,
  });
}

async function getViewerRelationships({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const requestedIds = Array.isArray(payload.userIds) ? payload.userIds : [];
  const userIds = [...new Set(requestedIds.map(value => String(value || '')).filter(Boolean))];
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId || !userIds.length || userIds.length > 100 || userIds.some(id => id.length > 64)) {
    return res.json({ error: 'A valid list of accounts is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'viewer_relationships', 120, 60_000))) {
    return res.json({ error: 'Relationship data is being refreshed too frequently.' }, 429);
  }
  const [followsResult, outgoingBlocks, incomingBlocks] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([viewerId])})`,
      `equal("followingId",${JSON.stringify(userIds)})`,
      `limit(${userIds.length})`,
    ])),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
    ]),
  ]);
  const hiddenIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  return res.json({
    followingIds: (followsResult.rows ?? [])
      .map(row => row.followingId)
      .filter(id => id && !hiddenIds.has(id)),
  });
}

async function listSocialConnections({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const userId = String(payload.userId || '');
  const tab = String(payload.tab || '').toLowerCase();
  const cursor = String(payload.cursor || '');
  const query = String(payload.query || '').trim().replace(/^@+/, '');
  const requestedLimit = Number(payload.limit || 20);
  const limit = Math.min(30, Math.max(1, Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : 20));
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (
    !viewerId ||
    !userId ||
    !['followers', 'following'].includes(tab) ||
    query.length > 64 ||
    (cursor && !/^[A-Za-z0-9_-]{1,64}$/.test(cursor))
  ) {
    return res.json({ error: 'Invalid connections request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'social_connections', 120, 60_000))) {
    return res.json({ error: 'Connections are being refreshed too frequently.' }, 429);
  }
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(userId)}`)
    .catch(() => undefined);
  if (!profile || (viewerId !== userId && await directMessageBlocked(endpoint, projectId, functionKey, viewerId, userId))) {
    return res.json({ error: 'This account is unavailable.' }, 404);
  }
  if (viewerId !== userId && profile.isPrivate === true) {
    const approved = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([viewerId])})`,
      `equal("followingId",${JSON.stringify([userId])})`,
      'limit(1)',
    ]));
    if (!(approved.rows ?? []).length) {
      return res.json({ error: 'Follow this account to view its connections.' }, 403);
    }
  }

  const relationColumn = tab === 'followers' ? 'followingId' : 'followerId';
  const relatedProfileColumn = tab === 'followers' ? 'followerId' : 'followingId';
  // Search within this account's relationships, not the first N matching
  // profiles across the entire app. Scan a bounded number of relation pages
  // per request and return a cursor so large follow graphs remain searchable.
  let scanCursor = cursor || undefined;
  let hasMore = false;
  let relations = [];
  const matchedProfiles = new Map();
  for (let pageIndex = 0; pageIndex < (query ? 5 : 1); pageIndex++) {
    const relationQueries = [
      `equal("${relationColumn}",${JSON.stringify([userId])})`,
      'orderDesc("$createdAt")',
      `limit(${limit})`,
      ...(scanCursor ? [`cursorAfter("${scanCursor}")`] : []),
    ];
    let page;
    try {
      page = (await appwriteRequest(endpoint, projectId, functionKey,
        tableRowsPath(FOLLOWS_TABLE_ID, relationQueries))).rows ?? [];
    } catch (cause) {
      // Only missing-index errors can use unordered compatibility paging.
      if (!/index/i.test(String(cause?.message || ''))) throw cause;
      page = (await appwriteRequest(endpoint, projectId, functionKey,
        tableRowsPath(FOLLOWS_TABLE_ID, relationQueries.filter(value => !value.startsWith('orderDesc('))))).rows ?? [];
    }
    hasMore = page.length === limit;
    scanCursor = hasMore ? page[page.length - 1].$id : undefined;
    if (!query) {
      relations = page;
      break;
    }
    const pageIds = [...new Set(page.map(row => row[relatedProfileColumn]).filter(Boolean))];
    if (pageIds.length) {
      const profiles = (await appwriteRequest(endpoint, projectId, functionKey,
        tableRowsPath(PROFILES_TABLE_ID, [
          `equal("$id",${JSON.stringify(pageIds)})`,
          `limit(${pageIds.length})`,
        ]))).rows ?? [];
      profiles.forEach(profileRow => matchedProfiles.set(profileRow.$id, profileRow));
      const term = query.toLocaleLowerCase();
      relations.push(...page.filter(row => {
        const profileRow = matchedProfiles.get(row[relatedProfileColumn]);
        return profileRow && [profileRow.name, profileRow.username].some(value =>
          String(value || '').toLocaleLowerCase().includes(term));
      }));
    }
    if (!hasMore || relations.length >= limit) break;
  }
  const profileIds = relations.map(relation =>
    tab === 'followers' ? relation.followerId : relation.followingId,
  ).filter(Boolean);
  if (!profileIds.length) return res.json({ items: [], nextCursor: hasMore ? scanCursor : null });

  const [profilesResult, viewerFollows, outgoingBlocks, incomingBlocks] = await Promise.all([
    query ? Promise.resolve({ rows: profileIds.map(id => matchedProfiles.get(id)).filter(Boolean) }) :
      appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(PROFILES_TABLE_ID, [
        `equal("$id",${JSON.stringify(profileIds)})`,
        `limit(${profileIds.length})`,
      ])),
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([viewerId])})`,
      `equal("followingId",${JSON.stringify(profileIds)})`,
      `limit(${profileIds.length})`,
    ])),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
    ]),
  ]);
  const hiddenIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const followingIds = new Set((viewerFollows.rows ?? []).map(row => row.followingId));
  const profilesById = new Map((profilesResult.rows ?? []).map(item => [item.$id, item]));
  const items = profileIds.flatMap(id => {
    const item = profilesById.get(id);
    if (!item || hiddenIds.has(id)) return [];
    return [{
      $id: item.$id,
      avatarUrl: item.avatarUrl || '',
      isPrivate: Boolean(item.isPrivate),
      name: item.name || 'Roundup member',
      username: item.username || 'roundup',
      following: followingIds.has(item.$id),
    }];
  });
  return res.json({
    items,
    nextCursor: hasMore ? scanCursor : null,
  });
}

async function submitReport({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const reporterId = String(req.headers['x-appwrite-user-id'] || '');
  const targetId = String(payload.targetId || '');
  const targetType = String(payload.targetType || '');
  const reason = String(payload.reason || '').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!reporterId || !targetId || !['user', 'post', 'comment', 'message'].includes(targetType) || !reason || reason.length > 500) {
    return res.json({ error: 'A valid report reason of 500 characters or fewer is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (targetType === 'user') {
    if (targetId === reporterId) return res.json({ error: 'You cannot report your own account.' }, 400);
    const profile = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(targetId)}`)
      .catch(() => undefined);
    if (!profile) return res.json({ error: 'The reported account is unavailable.' }, 404);
  } else if (targetType === 'post') {
    const post = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(targetId)}`)
      .catch(() => undefined);
    if (!post || !(await canAccessPost(endpoint, projectId, functionKey, reporterId, post)) || post.authorId === reporterId) {
      return res.json({ error: 'The reported post is unavailable.' }, 404);
    }
  } else if (targetType === 'comment') {
    const comment = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${COMMENTS_TABLE_ID}/rows/${encodeURIComponent(targetId)}`)
      .catch(() => undefined);
    const post = comment ? await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(comment.postId)}`)
      .catch(() => undefined) : undefined;
    if (!comment || !post || comment.authorId === reporterId || !(await canAccessPost(endpoint, projectId, functionKey, reporterId, post))) {
      return res.json({ error: 'The reported comment is unavailable.' }, 404);
    }
  } else {
    const message = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MESSAGES_TABLE_ID}/rows/${encodeURIComponent(targetId)}`)
      .catch(() => undefined);
    const conversation = message ? await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(message.roomId)}`)
      .catch(() => undefined) : undefined;
    const participant = conversation && [conversation.participantA, conversation.participantB].includes(reporterId);
    if (!message || !participant || message.senderId === reporterId) {
      return res.json({ error: 'The reported message is unavailable.' }, 404);
    }
  }
  const id = reportRowId(reporterId, targetType, targetId);
  const existing = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${REPORTS_TABLE_ID}/rows/${id}`).catch(() => undefined);
  if (existing?.status === 'open') return res.json({ reportId: id, submitted: true });
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, reporterId, 'report', 10, 60 * 60_000))) {
    return res.json({ error: 'Report limit reached. Try again later.' }, 429);
  }
  const data = { reporterId, targetId, targetType, reason, status: 'open' };
  if (existing) {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${REPORTS_TABLE_ID}/rows/${id}`,
      { method: 'PATCH', body: { data } });
  } else {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${REPORTS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: id,
          data,
          permissions: [`read("user:${reporterId}")`],
        },
      });
  }
  return res.json({ reportId: id, submitted: true });
}

function maintenanceAccessError(req) {
  if (req.headers['x-appwrite-user-id']) return { status: 403, message: 'Console execution is required.' };
  const maintenanceToken = process.env.ROUNDUP_MAINTENANCE_TOKEN;
  if (!maintenanceToken) return { status: 503, message: 'Maintenance access is not configured.' };
  if (!safelyMatchesSecret(req.headers['x-roundup-maintenance-token'], maintenanceToken)) {
    return { status: 403, message: 'Maintenance access denied.' };
  }
  return undefined;
}

async function moderateReports({ req, res, update, log }) {
  const accessError = maintenanceAccessError(req);
  if (accessError) return res.json({ error: accessError.message }, accessError.status);
  const payload = req.bodyJson ?? json(req.bodyText);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (update) {
    const reportId = String(payload.reportId || '');
    const status = String(payload.status || '');
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(reportId) ||
      !['reviewing', 'resolved', 'dismissed'].includes(status)) {
      return res.json({ error: 'A valid report ID and moderation status are required.' }, 400);
    }
    const path = `/tablesdb/${DATABASE_ID}/tables/${REPORTS_TABLE_ID}/rows/${encodeURIComponent(reportId)}`;
    const report = await appwriteRequest(endpoint, projectId, functionKey, path).catch(cause => {
      if (cause.status === 404) return undefined;
      throw cause;
    });
    if (!report) return res.json({ error: 'Report not found.' }, 404);
    if (report.status === status) return res.json({ reportId, status });
    await appwriteRequest(endpoint, projectId, functionKey, path,
      { method: 'PATCH', body: { data: { status } } });
    log(`Moderation status changed for report ${reportId}: ${report.status} -> ${status}`);
    return res.json({ reportId, status });
  }
  const status = String(payload.status || 'open');
  const limit = Number(payload.limit ?? 25);
  const cursor = String(payload.cursor || '');
  if (!['open', 'reviewing', 'resolved', 'dismissed'].includes(status) ||
    !Number.isInteger(limit) || limit < 1 || limit > 50 ||
    (cursor && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(cursor))) {
    return res.json({ error: 'Invalid moderation list filters.' }, 400);
  }
  const rows = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(REPORTS_TABLE_ID, [
      `equal("status",${JSON.stringify([status])})`,
      'orderDesc("$createdAt")',
      `limit(${limit})`,
      ...(cursor ? [`cursorAfter(${JSON.stringify(cursor)})`] : []),
    ]))).rows ?? [];
  return res.json({
    reports: rows.map(row => ({
      id: row.$id,
      reporterId: row.reporterId,
      targetId: row.targetId,
      targetType: row.targetType,
      reason: row.reason,
      status: row.status,
      createdAt: row.$createdAt,
    })),
    nextCursor: rows.length === limit ? rows[rows.length - 1].$id : null,
  });
}

async function createSupportRequest({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const category = String(payload.category || '').trim().toLowerCase();
  const subject = String(payload.subject || '').trim();
  const message = String(payload.message || '').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (
    !userId ||
    !['contact', 'bug', 'feature'].includes(category) ||
    subject.length < 3 || subject.length > 100 ||
    message.length < 10 || message.length > 2000
  ) {
    return res.json({ error: 'Add a valid subject and a message between 10 and 2000 characters.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'support', 5, 24 * 60 * 60_000))) {
    return res.json({ error: 'Support request limit reached. Try again tomorrow.' }, 429);
  }
  const created = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${SUPPORT_REQUESTS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: rowId('support'),
        data: { category, message, status: 'open', subject, userId },
        permissions: [`read("user:${userId}")`],
      },
    });
  return res.json({ requestId: created.$id, submitted: true });
}

const accountDeletionRequestId = userId => `del_${createHash('sha256')
  .update(userId)
  .digest('hex')
  .slice(0, 32)}`;

async function accountDeletionRequest({ req, res, create, automatic = false }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId) return res.json({ error: 'Sign in to request account deletion.' }, 401);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (automatic) {
    const payload = req.bodyJson ?? json(req.bodyText);
    if (payload.confirmDeletion !== true) return res.json({ error: 'Confirm permanent account deletion.' }, 400);
    if (process.env.ROUNDUP_DELETION_ENABLED !== 'true') {
      return res.json({ error: 'Automatic account deletion is not available yet. Your account has not been deleted.' }, 503);
    }
  }
  const requestId = accountDeletionRequestId(userId);
  const path = `/tablesdb/${DATABASE_ID}/tables/${SUPPORT_REQUESTS_TABLE_ID}/rows/${requestId}`;
  let existing;
  try {
    existing = await appwriteRequest(endpoint, projectId, functionKey, path);
  } catch (cause) {
    if (cause.status !== 404) throw cause;
  }
  if (automatic && existing) {
    if (existing.category !== 'deletion' || existing.userId !== userId) return res.json({ error: 'Deletion ownership could not be verified.' }, 409);
    if (!['queued', 'processing'].includes(existing.status)) {
      await appwriteRequest(endpoint, projectId, functionKey, path, {
        method: 'PATCH', body: { data: { status: 'queued', message: JSON.stringify({ attempts: 0, kind: 'automatic_deletion' }) } },
      });
    }
    return res.json({ requested: true, deleting: true, requestId, status: ['queued', 'processing'].includes(existing.status) ? existing.status : 'queued' });
  }
  if (existing || !create) {
    return res.json({ requested: Boolean(existing), requestId: existing?.$id, status: existing?.status });
  }
  try {
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${SUPPORT_REQUESTS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: requestId,
          data: {
            category: 'deletion',
            message: 'I request permanent deletion of my Roundup account and associated data.',
            status: automatic ? 'queued' : 'open',
            subject: 'Account deletion request',
            userId,
          },
          permissions: [`read("user:${userId}")`],
        },
      });
  } catch (cause) {
    if (cause.status !== 409) throw cause;
  }
  return res.json({ requested: true, requestId, status: automatic ? 'queued' : 'open', ...(automatic ? { deleting: true } : {}) });
}

// The isolated deletion worker delegates only owned Mux cleanup here, keeping
// Mux credentials in their existing server environment, never in the app.
async function accountDeletionMux({ req, res }) {
  if (req.headers['x-appwrite-user-id'] || !safelyMatchesSecret(req.headers['x-roundup-delete-token'], process.env.ROUNDUP_DELETION_OPERATOR_TOKEN)) {
    return res.json({ error: 'Restricted cleanup action.' }, 403);
  }
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(payload.userId || '');
  const trackerId = String(payload.trackerId || '');
  const path = String(payload.path || '');
  const method = String(payload.method || 'GET');
  const match = path.match(/^\/(uploads|assets)\/([A-Za-z0-9_-]+)(\/cancel)?$/);
  if (!userId || !trackerId || !match || !(
    (match[1] === 'uploads' && ((!match[3] && method === 'GET') || (match[3] === '/cancel' && method === 'PUT')))
    || (match[1] === 'assets' && !match[3] && method === 'DELETE')
  )) return res.json({ error: 'Invalid cleanup operation.' }, 400);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const key = req.headers['x-appwrite-key'];
  const [deletion, tracker] = await Promise.all([
    appwriteRequest(endpoint, projectId, key, `/tablesdb/${DATABASE_ID}/tables/${SUPPORT_REQUESTS_TABLE_ID}/rows/${accountDeletionRequestId(userId)}`),
    appwriteRequest(endpoint, projectId, key, `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(trackerId)}`),
  ]);
  if (deletion.userId !== userId || deletion.category !== 'deletion' || deletion.status !== 'processing' || tracker.ownerId !== userId) {
    return res.json({ error: 'Cleanup ownership could not be verified.' }, 403);
  }
  if (match[1] === 'uploads' && tracker.uploadId !== match[2]) return res.json({ error: 'Upload ownership mismatch.' }, 403);
  if (match[1] === 'assets') {
    let assetId = tracker.assetId;
    if (!assetId && tracker.uploadId && !String(tracker.uploadId).startsWith('clip_')) {
      assetId = (await muxRequest(`/uploads/${encodeURIComponent(tracker.uploadId)}`))?.asset_id;
    }
    if (assetId !== match[2]) return res.json({ error: 'Asset ownership mismatch.' }, 403);
    const owners = await collectAllRows(endpoint, projectId, key, MEDIA_UPLOADS_TABLE_ID, [`equal("assetId",${JSON.stringify([assetId])})`]);
    if (owners.some(owner => owner.ownerId !== userId)) return res.json({ error: 'Shared asset requires ownership review.' }, 409);
  }
  try {
    const data = await muxRequest(path, { method });
    return res.json({ data });
  } catch (cause) {
    const status = Number(cause.status) || 502;
    return res.json({ error: 'Media cleanup failed.', status }, status);
  }
}

const ACCOUNT_DELETION_RELATIONS = [
  [POSTS_TABLE_ID, 'authorId'], [COMMENTS_TABLE_ID, 'authorId'],
  [COMMENT_REACTIONS_TABLE_ID, 'userId'], [REACTIONS_TABLE_ID, 'userId'],
  [VIEWS_TABLE_ID, 'userId'], [SHARES_TABLE_ID, 'userId'], [SAVED_POSTS_TABLE_ID, 'userId'],
  [POST_TAGS_TABLE_ID, 'userId'], [FOLLOWS_TABLE_ID, 'followerId'],
  [FOLLOWS_TABLE_ID, 'followingId'], [FOLLOW_REQUESTS_TABLE_ID, 'requesterId'],
  [FOLLOW_REQUESTS_TABLE_ID, 'recipientId'], [BLOCKS_TABLE_ID, 'blockerId'],
  [BLOCKS_TABLE_ID, 'blockedUserId'], [CONVERSATIONS_TABLE_ID, 'participantA'],
  [CONVERSATIONS_TABLE_ID, 'participantB'], [MESSAGES_TABLE_ID, 'senderId'],
  [MESSAGE_READS_TABLE_ID, 'userId'], [MESSAGE_REACTIONS_TABLE_ID, 'userId'], [TYPING_STATUS_TABLE_ID, 'userId'],
  [NOTIFICATIONS_TABLE_ID, 'recipientId'], [NOTIFICATIONS_TABLE_ID, 'actorId'],
  [NEARBY_ALERT_STATE_TABLE_ID, 'moverId'], [NEARBY_ALERT_STATE_TABLE_ID, 'recipientId'],
  [USER_SETTINGS_TABLE_ID, 'userId'], [PUSH_TOKENS_TABLE_ID, 'userId'],
  [MEDIA_UPLOADS_TABLE_ID, 'ownerId'], [REPORTS_TABLE_ID, 'reporterId'],
  [SUPPORT_REQUESTS_TABLE_ID, 'userId'], [RATE_LIMITS_TABLE_ID, 'userId'],
];

async function accountDeletionInventory({ req, res }) {
  // Read-only preflight for a trusted operator. Never expose another user's
  // relationship, location, or support data through a mobile execution.
  const accessError = maintenanceAccessError(req);
  if (accessError) return res.json({ error: accessError.message }, accessError.status);
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = String(payload.userId || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,35}$/.test(userId)) {
    return res.json({ error: 'A valid account ID is required.' }, 400);
  }
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  const request = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${SUPPORT_REQUESTS_TABLE_ID}/rows/${accountDeletionRequestId(userId)}`)
    .catch(cause => {
      if (cause.status === 404) return undefined;
      throw cause;
    });
  if (request?.category !== 'deletion' || request.userId !== userId) {
    return res.json({ error: 'No verified deletion request exists for this account.' }, 409);
  }
  const counts = {};
  // Small batches avoid exhausting Function connections on accounts with many
  // relationships. total=true provides counts without reading personal rows.
  for (let index = 0; index < ACCOUNT_DELETION_RELATIONS.length; index += 4) {
    const batch = ACCOUNT_DELETION_RELATIONS.slice(index, index + 4);
    await Promise.all(batch.map(async ([tableId, field]) => {
      const params = new URLSearchParams({ total: 'true' });
      params.append('queries[]', `equal("${field}",${JSON.stringify([userId])})`);
      params.append('queries[]', 'limit(1)');
      const result = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows?${params.toString()}`);
      counts[`${tableId}.${field}`] = Number(result.total || 0);
    }));
  }
  for (const [tableId, key] of [[PROFILES_TABLE_ID, 'profile'], [PRESENCE_TABLE_ID, 'nearbyPresence']]) {
    const row = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${tableId}/rows/${encodeURIComponent(userId)}`)
      .catch(cause => {
        if (cause.status === 404) return undefined;
        throw cause;
      });
    counts[key] = row ? 1 : 0;
  }
  return res.json({ userId, requestId: request.$id, counts });
}

async function createFollowRequest({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const requesterId = String(req.headers['x-appwrite-user-id'] || '');
  const recipientId = String(payload.recipientId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!requesterId || !recipientId || requesterId === recipientId) {
    return res.json({ error: 'A valid recipient is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, requesterId, 'follow', 60, 60 * 60_000))) {
    return res.json({ error: 'Follow limit reached. Try again later.' }, 429);
  }
  const recipientProfile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(recipientId)}`);
  if (await directMessageBlocked(endpoint, projectId, functionKey, requesterId, recipientId)) {
    return res.json({ error: 'This account is unavailable.' }, 403);
  }
  if (!recipientProfile?.isPrivate) {
    return res.json({ error: 'This account is public. Follow it directly instead.' }, 400);
  }
  const existingFollow = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
    `equal("followerId",${JSON.stringify([requesterId])})`,
    `equal("followingId",${JSON.stringify([recipientId])})`,
    'limit(1)',
  ]));
  if ((existingFollow.rows ?? []).length) return res.json({ requested: false, following: true });
  const existing = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOW_REQUESTS_TABLE_ID, [
    `equal("requesterId",${JSON.stringify([requesterId])})`,
    `equal("recipientId",${JSON.stringify([recipientId])})`,
    'equal("status",["pending"])',
    'limit(1)',
  ]));
  if ((existing.rows ?? []).length) return res.json({ requested: true });
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: functionRowId('request'),
        data: { requesterId, recipientId, status: 'pending' },
        permissions: followRequestPermissions(requesterId, recipientId),
      },
    });
  await createPushNotification({
    endpoint,
    projectId,
    functionKey,
    recipientId,
    actorId: requesterId,
    type: 'follow_request',
    text: 'requested to follow you',
    resourceId: requesterId,
  }).catch(() => undefined);
  return res.json({ requested: true });
}

async function cancelFollowRequest({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const requesterId = String(req.headers['x-appwrite-user-id'] || '');
  const recipientId = String(payload.recipientId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!requesterId || !recipientId || requesterId === recipientId) {
    return res.json({ error: 'A valid recipient is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, requesterId, 'follow', 60, 60 * 60_000))) {
    return res.json({ error: 'Follow limit reached. Try again later.' }, 429);
  }
  const requests = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(FOLLOW_REQUESTS_TABLE_ID, [
      `equal("requesterId",${JSON.stringify([requesterId])})`,
      `equal("recipientId",${JSON.stringify([recipientId])})`,
      'equal("status",["pending"])',
      'limit(100)',
    ]))).rows ?? [];
  await Promise.all(requests.map(request => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows/${encodeURIComponent(request.$id)}`,
    { method: 'DELETE' })));

  // Remove the corresponding inbox item when it still exists. Push delivery
  // cannot be recalled, but the cancelled request must not remain actionable.
  const notifications = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(NOTIFICATIONS_TABLE_ID, [
      `equal("recipientId",${JSON.stringify([recipientId])})`,
      'equal("type",["follow_request"])',
      `equal("resourceId",${JSON.stringify([requesterId])})`,
      'limit(100)',
    ]))).rows ?? [];
  await Promise.all(notifications.map(notification => appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows/${encodeURIComponent(notification.$id)}`,
    { method: 'DELETE' }))).catch(() => undefined);
  return res.json({ requested: false });
}

async function togglePublicFollow({ req, res, log }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const followerId = String(req.headers['x-appwrite-user-id'] || '');
  const followingId = String(payload.followingId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!followerId || !followingId || followerId === followingId) {
    return res.json({ error: 'A valid account is required.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, followerId, 'follow', 60, 60 * 60_000))) {
    return res.json({ error: 'Follow limit reached. Try again later.' }, 429);
  }
  const existingRows = (await appwriteRequest(endpoint, projectId, functionKey,
    tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([followerId])})`,
      `equal("followingId",${JSON.stringify([followingId])})`,
      'limit(2)',
    ]))).rows ?? [];
  if (existingRows.length) {
    await Promise.all(existingRows.map(row => appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
      { method: 'DELETE' })));
    return res.json({ following: false });
  }
  if (await directMessageBlocked(endpoint, projectId, functionKey, followerId, followingId)) {
    return res.json({ error: 'This account is unavailable.' }, 403);
  }
  const targetProfile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(followingId)}`)
    .catch(() => undefined);
  if (!targetProfile) return res.json({ error: 'This account is unavailable.' }, 404);
  if (targetProfile.isPrivate === true) {
    return res.json({ error: 'This private account requires a follow request.' }, 409);
  }
  const id = followRowId(followerId, followingId);
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: id,
        data: { followerId, followingId },
        permissions: followPermissions(followerId, followingId),
      },
    }).catch(async cause => {
      const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows/${id}`).catch(() => undefined);
      if (!racedRow) throw cause;
    });
  await createPushNotification({
    endpoint,
    projectId,
    functionKey,
    recipientId: followingId,
    actorId: followerId,
    type: 'follow',
    text: 'started following you',
  }).catch(cause => log(`Follow notification skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`));
  return res.json({ following: true });
}

async function decideFollowRequest({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const recipientId = String(req.headers['x-appwrite-user-id'] || '');
  const requestId = String(payload.requestId || '');
  const decision = payload.approve ? 'approved' : 'declined';
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!recipientId || !requestId) return res.json({ error: 'A request is required.' }, 400);
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, recipientId, 'follow_decision', 60, 60 * 60_000))) {
    return res.json({ error: 'Follow request changes are temporarily limited.' }, 429);
  }
  const request = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows/${encodeURIComponent(requestId)}`);
  if (request.recipientId !== recipientId || request.status !== 'pending') {
    return res.json({ error: 'This request cannot be changed.' }, 403);
  }
  if (decision === 'approved') {
    const alreadyFollowing = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([request.requesterId])})`,
      `equal("followingId",${JSON.stringify([recipientId])})`,
      'limit(1)',
    ]));
    if (!(alreadyFollowing.rows ?? []).length) {
      await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows`, {
          method: 'POST',
          body: {
            rowId: followRowId(request.requesterId, recipientId),
            data: { followerId: request.requesterId, followingId: recipientId },
            permissions: followPermissions(request.requesterId, recipientId),
          },
        }).catch(async cause => {
          const racedRow = await appwriteRequest(endpoint, projectId, functionKey,
            `/tablesdb/${DATABASE_ID}/tables/${FOLLOWS_TABLE_ID}/rows/${followRowId(request.requesterId, recipientId)}`)
            .catch(() => undefined);
          if (!racedRow) throw cause;
        });
    }
  }
  // Mark the request approved only after the follow row exists. Otherwise a
  // transient create failure leaves the request approved but nobody follows.
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${FOLLOW_REQUESTS_TABLE_ID}/rows/${encodeURIComponent(requestId)}`, {
      method: 'PATCH', body: { data: { status: decision } },
    });
  if (decision === 'approved') {
    await createPushNotification({
      endpoint,
      projectId,
      functionKey,
      recipientId: request.requesterId,
      actorId: recipientId,
      type: 'follow',
      text: 'accepted your follow request',
      resourceId: recipientId,
    }).catch(() => undefined);
  }
  return res.json({ status: decision });
}

function muxAuthorization() {
  const tokenId = process.env.MUX_TOKEN_ID;
  const tokenSecret = process.env.MUX_TOKEN_SECRET;
  if (!tokenId || !tokenSecret) {
    throw new Error('Mux function configuration is incomplete.');
  }
  return `Basic ${Buffer.from(`${tokenId}:${tokenSecret}`).toString('base64')}`;
}

async function muxRequest(path, options = {}) {
  const response = await fetch(`https://api.mux.com/video/v1${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: muxAuthorization(),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = new Error(payload?.error?.messages?.[0] || 'Mux request failed.');
    failure.status = response.status;
    throw failure;
  }
  return payload.data;
}

function muxPlaybackIdFromUrl(url) {
  return String(url || '').match(/^https:\/\/stream\.mux\.com\/([A-Za-z0-9_-]+)\.m3u8(?:\?.*)?$/)?.[1];
}

function muxSigningPrivateKey() {
  const encoded = String(process.env.MUX_SIGNING_PRIVATE_KEY || '').trim();
  if (!encoded) throw new Error('Mux signing key is not configured.');
  if (encoded.includes('PRIVATE KEY')) return encoded.replace(/\\n/g, '\n');
  return Buffer.from(encoded, 'base64').toString('utf8');
}

function signMuxPlaybackToken(playbackId, audience, extraClaims = {}) {
  const keyId = String(process.env.MUX_SIGNING_KEY_ID || '').trim();
  if (!keyId || !playbackId) throw new Error('Mux signing key is not configured.');
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
  const signedPart = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    aud: audience,
    exp: expiresAt,
    kid: keyId,
    sub: playbackId,
    ...extraClaims,
  })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signedPart);
  signer.end();
  return {
    expiresAt,
    token: `${signedPart}.${signer.sign(muxSigningPrivateKey(), 'base64url')}`,
  };
}

function signedMuxUrls(playbackUrl) {
  const playbackId = muxPlaybackIdFromUrl(playbackUrl);
  if (!playbackId) throw new Error('Invalid Mux playback URL.');
  const video = signMuxPlaybackToken(playbackId, 'v');
  // A full-resolution 4K poster makes the Vids pager upload a large bitmap
  // texture on every swipe. Mux applies these transformations inside the
  // signed image token; client-side query parameters cannot override them.
  const thumbnail = signMuxPlaybackToken(playbackId, 't', { time: 0, width: 1080 });
  return {
    expiresAt: Math.min(video.expiresAt, thumbnail.expiresAt),
    playbackUrl: `https://stream.mux.com/${playbackId}.m3u8?token=${video.token}`,
    thumbnailUrl: `https://image.mux.com/${playbackId}/thumbnail.jpg?token=${thumbnail.token}`,
  };
}

// Preview only after checking the recipient's audience and author's media
// ownership. Storage stays private; the phone uses its existing user session.
export async function notificationPostPreview({ endpoint, projectId, functionKey, recipientId, post }) {
  if (!post || !(await canAccessPost(endpoint, projectId, functionKey, recipientId, post))) return '';
  const source = (Array.isArray(post.mediaUrls) && post.mediaUrls.length ? post.mediaUrls : [post.mediaUrl])[0];
  if (!source) return ''; // Brief posts have no invented media thumbnail.
  const playbackId = muxPlaybackIdFromUrl(source);
  if (playbackId) {
    const tracker = await findUploadByPlaybackUrl(endpoint, projectId, functionKey, post.authorId, String(source).split('?')[0]);
    if (!tracker || tracker.ownerId !== post.authorId || tracker.status !== 'ready') return '';
    if (tracker.playbackPolicy === 'signed') {
      const thumbnail = signMuxPlaybackToken(playbackId, 't', { time: 0, width: 192, height: 192, fit_mode: 'crop' });
      return `https://image.mux.com/${playbackId}/thumbnail.jpg?token=${thumbnail.token}`;
    }
    return `https://image.mux.com/${playbackId}/thumbnail.jpg?time=0&width=192&height=192&fit_mode=crop`;
  }
  const owned = await getOwnedStorageFile(endpoint, projectId, functionKey, post.authorId, source);
  if (!owned || !String(owned.file.mimeType || '').startsWith('image/')) return '';
  // /view works on every plan; image transformation previews require Pro.
  return `${endpoint.replace(/\/$/, '')}/storage/buckets/${encodeURIComponent(MEDIA_BUCKET_ID)}/files/${encodeURIComponent(owned.fileId)}/view?project=${encodeURIComponent(projectId)}`;
}

async function firebaseAccessToken(serviceAccount) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const signedPart = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    aud: 'https://oauth2.googleapis.com/token',
    exp: issuedAt + 3600,
    iat: issuedAt,
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
  })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signedPart);
  signer.end();
  const assertion = `${signedPart}.${signer.sign(serviceAccount.private_key, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      assertion,
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    }).toString(),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description || 'Unable to obtain Firebase access token.');
  }
  return payload.access_token;
}

function uploadRowPath(ownerId, fingerprint) {
  const params = new URLSearchParams({ total: 'false' });
  params.append('queries[]', `equal("ownerId",${JSON.stringify([ownerId])})`);
  params.append('queries[]', `equal("fingerprint",${JSON.stringify([fingerprint])})`);
  params.append('queries[]', 'limit(1)');
  return `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows?${params.toString()}`;
}

async function findUploadRow(endpoint, projectId, functionKey, ownerId, fingerprint) {
  const result = await appwriteRequest(endpoint, projectId, functionKey, uploadRowPath(ownerId, fingerprint));
  return result.rows?.[0];
}

async function findUploadByPlaybackUrl(endpoint, projectId, functionKey, ownerId, playbackUrl) {
  const params = new URLSearchParams({ total: 'false' });
  params.append('queries[]', `equal("ownerId",${JSON.stringify([ownerId])})`);
  params.append('queries[]', `equal("playbackUrl",${JSON.stringify([playbackUrl])})`);
  params.append('queries[]', 'limit(1)');
  const result = await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows?${params.toString()}`,
  );
  return result.rows?.[0];
}

async function saveUploadRow(endpoint, projectId, functionKey, uploadRowId, data) {
  return appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${uploadRowId}`,
    { method: 'PATCH', body: { data } },
  );
}

async function discardMuxUpload({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const fingerprint = String(payload.fingerprint || '');
  const playbackUrl = String(payload.playbackUrl || '').split('?')[0];
  if (!userId) return res.json({ error: 'Sign in is required.' }, 401);
  if (fingerprint && !/^[a-f0-9]{64}$/i.test(fingerprint)) {
    return res.json({ error: 'Invalid media fingerprint.' }, 400);
  }
  if (playbackUrl && !/^https:\/\/stream\.mux\.com\/[A-Za-z0-9_-]+\.m3u8$/.test(playbackUrl)) {
    return res.json({ error: 'Invalid Mux playback URL.' }, 400);
  }
  if (!fingerprint && !playbackUrl) return res.json({ deleted: false });

  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'video_cleanup', 40, 60 * 60_000))) {
    return res.json({ error: 'Video cleanup limit reached. Try again later.' }, 429);
  }

  // A trimmed upload carries the original fingerprint but its final clip URL.
  // Prefer the URL so cancellation removes the unused clip, while the source
  // is cleaned independently once trimming has completed.
  const tracker = playbackUrl
    ? await findUploadByPlaybackUrl(endpoint, projectId, functionKey, userId, playbackUrl)
    : await findUploadRow(endpoint, projectId, functionKey, userId, fingerprint);
  if (!tracker || tracker.ownerId !== userId) return res.json({ deleted: false });

  const trackedPlaybackUrl = String(tracker.playbackUrl || playbackUrl || '').split('?')[0];
  if (trackedPlaybackUrl) {
    const ownedPosts = await collectAllRows(endpoint, projectId, functionKey, POSTS_TABLE_ID, [
      `equal("authorId",${JSON.stringify([userId])})`,
    ]);
    const referenced = ownedPosts.some(post =>
      String(post.mediaUrl || '').split('?')[0] === trackedPlaybackUrl ||
      (Array.isArray(post.mediaUrls) && post.mediaUrls.some(url => String(url || '').split('?')[0] === trackedPlaybackUrl)),
    );
    if (referenced) return res.json({ deleted: false, referenced: true });
  }

  let assetId = tracker.assetId;
  if (!assetId && tracker.uploadId && !String(tracker.uploadId).startsWith('clip_')) {
    const upload = await muxRequest(`/uploads/${encodeURIComponent(tracker.uploadId)}`).catch(() => undefined);
    assetId = upload?.asset_id;
    if (upload?.status === 'waiting') {
      // Mux guarantees that a pending upload cancelled through this endpoint
      // will not create an asset even if the device finishes its PUT later.
      await muxRequest(`/uploads/${encodeURIComponent(tracker.uploadId)}/cancel`, { method: 'PUT' })
        .catch(() => undefined);
    }
  }
  if (assetId) {
    await muxRequest(`/assets/${encodeURIComponent(assetId)}`, { method: 'DELETE' }).catch(() => undefined);
  }
  await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(tracker.$id)}`,
    { method: 'DELETE' },
  ).catch(() => undefined);
  return res.json({ deleted: true });
}

async function discardStorageUpload({ req, res }) {
  const userId = String(req.headers['x-appwrite-user-id'] || '');
  const payload = req.bodyJson ?? json(req.bodyText);
  const mediaUrl = String(payload.mediaUrl || '').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !mediaUrl) return res.json({ error: 'Invalid media cleanup request.' }, 400);
  if (!endpoint || !projectId || !functionKey || !MEDIA_BUCKET_ID) {
    return res.json({ error: 'Function media configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'image_cleanup', 80, 60 * 60_000))) {
    return res.json({ error: 'Image cleanup limit reached. Try again later.' }, 429);
  }
  const deleted = await deleteOwnedStorageFileIfUnreferenced(
    endpoint,
    projectId,
    functionKey,
    userId,
    mediaUrl,
  );
  return res.json({ deleted });
}

async function createMuxUpload({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const fingerprint = String(payload.fingerprint || '');
  if (!userId) return res.json({ error: 'Sign in is required.' }, 401);
  if (!/^[a-f0-9]{64}$/i.test(fingerprint)) {
    return res.json({ error: 'Invalid media fingerprint.' }, 400);
  }
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }

  let existing = await findUploadRow(endpoint, projectId, functionKey, userId, fingerprint);
  if (existing?.status === 'errored') {
    return res.json({ error: 'Mux rejected this video. Choose another video or export it again.' }, 400);
  }
  const existingAge = existing ? Date.now() - Date.parse(existing.$createdAt || '') : 0;
  const stalePendingUpload = existing?.status !== 'ready' &&
    (!Number.isFinite(existingAge) || existingAge > 50 * 60_000);
  if (existing && (['deleted', 'cancelled', 'timed_out'].includes(existing.status) || stalePendingUpload)) {
    if (existing.assetId) {
      await muxRequest(`/assets/${encodeURIComponent(existing.assetId)}`, { method: 'DELETE' }).catch(() => undefined);
    }
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
      { method: 'DELETE' },
    ).catch(() => undefined);
    existing = undefined;
  }
  if (existing?.status === 'ready' && existing.playbackUrl) {
    return res.json({
      playbackUrl: existing.playbackUrl,
      status: 'ready',
      thumbnailUrl: existing.thumbnailUrl || '',
      uploadId: existing.uploadId,
    });
  }
  if (existing?.uploadId && existing.uploadUrl) {
    // Reuse the same resumable Mux direct upload rather than creating another
    // asset when the app retries after a temporary network/UI failure.
    return res.json({ uploadId: existing.uploadId, uploadUrl: existing.uploadUrl, status: existing.status });
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'video_upload', 10, 60 * 60_000))) {
    return res.json({ error: 'Video upload limit reached. Try again later.' }, 429);
  }

  // Mux returns a one-use, time-limited URL. The phone uploads straight to
  // Mux, so Appwrite Storage never receives or pays bandwidth for the video.
  const upload = await muxRequest('/uploads', {
    method: 'POST',
    body: {
      timeout: 3600,
      new_asset_settings: {
        max_resolution_tier: '1080p',
        passthrough: `${userId}:${fingerprint}`,
        playback_policies: ['signed'],
        video_quality: 'basic',
      },
    },
  });
  await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows`, {
      method: 'POST',
      body: {
        rowId: rowId('muxupload'),
        data: {
          fingerprint,
          ownerId: userId,
          status: 'waiting',
          playbackPolicy: 'signed',
          uploadId: upload.id,
          uploadUrl: upload.url,
        },
      },
    });
  return res.json({ uploadId: upload.id, uploadUrl: upload.url, status: 'waiting' });
}

async function getMuxUploadStatus({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const fingerprint = String(payload.fingerprint || '');
  const uploadId = String(payload.uploadId || '');
  if (!userId || !uploadId || !/^[a-f0-9]{64}$/i.test(fingerprint)) return res.json({ error: 'Invalid upload status request.' }, 400);

  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'video_status', 600, 60 * 60_000))) {
    return res.json({ error: 'Video status is being checked too frequently.' }, 429);
  }
  const row = await findUploadRow(endpoint, projectId, functionKey, userId, fingerprint);
  if (!row || row.uploadId !== uploadId) return res.json({ error: 'Upload was not found.' }, 404);

  const upload = await muxRequest(`/uploads/${encodeURIComponent(uploadId)}`);
  if (upload.status !== 'asset_created' || !upload.asset_id) {
    return res.json({ status: upload.status || 'waiting' });
  }
  const asset = await muxRequest(`/assets/${encodeURIComponent(upload.asset_id)}`);
  if (Number(asset.duration || 0) > 30.05) {
    await muxRequest(`/assets/${encodeURIComponent(asset.id)}`, { method: 'DELETE' }).catch(() => undefined);
    await saveUploadRow(endpoint, projectId, functionKey, row.$id, {
      assetId: asset.id,
      status: 'errored',
    }).catch(() => undefined);
    return res.json({ error: 'Only videos under 30 seconds are allowed.' }, 400);
  }
  const playback = asset.playback_ids?.find(item => item.policy === 'signed') || asset.playback_ids?.[0];
  const playbackId = playback?.id;
  const result = {
    assetId: asset.id,
    playbackId,
    playbackUrl: playbackId ? `https://stream.mux.com/${playbackId}.m3u8` : '',
    status: asset.status,
    thumbnailUrl: playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg?time=0` : '',
  };
  if (result.status === 'ready' && result.playbackUrl) {
    await saveUploadRow(endpoint, projectId, functionKey, row.$id, {
      playbackUrl: result.playbackUrl,
      playbackPolicy: playback?.policy || row.playbackPolicy || 'public',
      status: 'ready',
      thumbnailUrl: result.thumbnailUrl,
    });
    // `assetId` is a newer optional migration column. Playback must remain
    // usable for projects that have not added it yet; only storage cleanup is
    // deferred until that schema migration is complete.
    if (result.assetId) {
      await saveUploadRow(endpoint, projectId, functionKey, row.$id, { assetId: result.assetId }).catch(() => undefined);
    }
  }
  return res.json(result);
}

async function createMuxClip({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const sourcePlaybackUrl = String(payload.sourcePlaybackUrl || '');
  const startTime = Number(payload.startTime);
  const endTime = Number(payload.endTime);
  if (!userId || !/^https:\/\/stream\.mux\.com\/[A-Za-z0-9_-]+\.m3u8(?:\?.*)?$/.test(sourcePlaybackUrl)) {
    return res.json({ error: 'Invalid trim source.' }, 400);
  }
  if (
    !Number.isFinite(startTime) ||
    !Number.isFinite(endTime) ||
    startTime < 0 ||
    endTime <= startTime + 0.2 ||
    endTime - startTime > 30.05
  ) {
    return res.json({ error: 'Choose a valid trim range.' }, 400);
  }
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  const source = await findUploadByPlaybackUrl(endpoint, projectId, functionKey, userId, sourcePlaybackUrl);
  if (!source) return res.json({ error: 'Video source was not found.' }, 404);

  const clipFingerprint = createHash('sha256')
    .update(`${userId}:${sourcePlaybackUrl}:${startTime.toFixed(3)}:${endTime.toFixed(3)}`)
    .digest('hex');
  const clipRowId = `clip_${clipFingerprint.slice(0, 31)}`;
  let tracker = await findUploadRow(endpoint, projectId, functionKey, userId, clipFingerprint);
  if (tracker?.assetId) {
    return res.json({
      assetId: tracker.assetId,
      clipId: tracker.$id,
      fingerprint: clipFingerprint,
      playbackUrl: tracker.playbackUrl || '',
      status: tracker.status || 'preparing',
      thumbnailUrl: tracker.thumbnailUrl || '',
    });
  }
  if (tracker) {
    // Recover a clip if Mux accepted it but an earlier invocation stopped
    // before persisting the response. The stable passthrough prevents another
    // billable asset from being created during a retry.
    const assets = await muxRequest('/assets?limit=100').catch(() => []);
    const recovered = Array.isArray(assets)
      ? assets.find(asset => asset?.passthrough === clipFingerprint)
      : undefined;
    if (recovered?.id) {
      await saveUploadRow(endpoint, projectId, functionKey, tracker.$id, {
        assetId: recovered.id,
        status: recovered.status || 'preparing',
      });
      return res.json({ assetId: recovered.id, clipId: tracker.$id, fingerprint: clipFingerprint, status: recovered.status || 'preparing' });
    }
    const trackerAge = Date.now() - Date.parse(tracker.$createdAt || '');
    if (!Number.isFinite(trackerAge) || trackerAge < 60_000) {
      return res.json({ clipId: tracker.$id, fingerprint: clipFingerprint, status: 'creating' });
    }
    await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(tracker.$id)}`,
      { method: 'DELETE' }).catch(() => undefined);
    tracker = undefined;
  }

  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'video_clip', 20, 60 * 60_000))) {
    return res.json({ error: 'Video trim limit reached. Try again later.' }, 429);
  }

  let ownsCreation = false;
  try {
    tracker = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows`, {
        method: 'POST',
        body: {
          rowId: clipRowId,
          data: {
            fingerprint: clipFingerprint,
            ownerId: userId,
            status: 'creating',
            uploadId: `clip_${clipFingerprint.slice(0, 24)}`,
            uploadUrl: 'mux://clip',
          },
        },
      });
    ownsCreation = true;
  } catch (cause) {
    tracker = await findUploadRow(endpoint, projectId, functionKey, userId, clipFingerprint).catch(() => undefined);
    if (!tracker) throw cause;
  }
  if (!ownsCreation) {
    return res.json({
      assetId: tracker.assetId || undefined,
      clipId: tracker.$id,
      fingerprint: clipFingerprint,
      status: tracker.status || 'creating',
    });
  }

  const asset = await muxRequest('/assets', {
    method: 'POST',
    body: {
      input: [{
        end_time: endTime,
        start_time: startTime,
        url: source.playbackPolicy === 'signed'
          ? signedMuxUrls(sourcePlaybackUrl).playbackUrl
          : sourcePlaybackUrl,
      }],
      passthrough: clipFingerprint,
      playback_policies: ['signed'],
      video_quality: 'basic',
    },
  });
  await saveUploadRow(endpoint, projectId, functionKey, tracker.$id, {
    assetId: asset.id,
    playbackPolicy: 'signed',
    status: asset.status || 'preparing',
  });
  return res.json({ assetId: asset.id, clipId: tracker.$id, fingerprint: clipFingerprint, status: asset.status || 'preparing' });
}

async function getMuxClipStatus({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  const payload = req.bodyJson ?? json(req.bodyText);
  const sourcePlaybackUrl = String(payload.sourcePlaybackUrl || '');
  const assetId = String(payload.assetId || '');
  const clipId = String(payload.clipId || '');
  if (!userId || !assetId || !sourcePlaybackUrl) return res.json({ error: 'Invalid trim status request.' }, 400);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'video_clip_status', 600, 60 * 60_000))) {
    return res.json({ error: 'Video status is being checked too frequently.' }, 429);
  }
  const source = await findUploadByPlaybackUrl(endpoint, projectId, functionKey, userId, sourcePlaybackUrl);
  if (!source) return res.json({ error: 'Video source was not found.' }, 404);
  let tracker;
  if (clipId) {
    tracker = await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${MEDIA_UPLOADS_TABLE_ID}/rows/${encodeURIComponent(clipId)}`)
      .catch(() => undefined);
    if (!tracker || tracker.ownerId !== userId || tracker.assetId !== assetId) {
      return res.json({ error: 'Video trim job was not found.' }, 404);
    }
  }
  const asset = await muxRequest(`/assets/${encodeURIComponent(assetId)}`);
  const playback = asset.playback_ids?.find(item => item.policy === 'signed') || asset.playback_ids?.[0];
  const playbackId = playback?.id;
  const result = {
    assetId: asset.id,
    clipId: tracker?.$id,
    fingerprint: tracker?.fingerprint,
    playbackUrl: playbackId ? `https://stream.mux.com/${playbackId}.m3u8` : '',
    status: asset.status,
    thumbnailUrl: playbackId ? `https://image.mux.com/${playbackId}/thumbnail.jpg?time=0` : '',
  };
  if (tracker && result.status === 'ready' && result.playbackUrl) {
    await saveUploadRow(endpoint, projectId, functionKey, tracker.$id, {
      playbackUrl: result.playbackUrl,
      playbackPolicy: playback?.policy || tracker.playbackPolicy || 'public',
      status: 'ready',
      thumbnailUrl: result.thumbnailUrl,
    });
  }
  return res.json(result);
}

async function authorizeMuxPlayback({ req, res }) {
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const payload = req.bodyJson ?? json(req.bodyText);
  const postIds = [...new Set((Array.isArray(payload.postIds) ? payload.postIds : [])
    .map(value => String(value || ''))
    .filter(value => /^[A-Za-z0-9_-]{8,64}$/.test(value)))].slice(0, 20);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId || !postIds.length) return res.json({ error: 'Valid posts are required.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'mux_playback', 240, 60 * 60_000))) {
    return res.json({ error: 'Video playback limit reached. Try again shortly.' }, 429);
  }

  const [postResult, outgoingBlocks, incomingBlocks] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(POSTS_TABLE_ID, [
      `equal("$id",${JSON.stringify(postIds)})`,
      `limit(${postIds.length})`,
    ])),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
    ]),
  ]);
  const hiddenUserIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const accessiblePosts = await contentSafety.filterPosts((postResult.rows ?? []).filter(post => {
    if (hiddenUserIds.has(post.authorId)) return false;
    if (post.authorId === viewerId || post.visibility === 'public') return true;
    return Array.isArray(post.$permissions)
      && post.$permissions.includes(`read("user:${viewerId}")`);
  }), req);
  const muxUrls = [...new Set(accessiblePosts.flatMap(post => {
    const urls = Array.isArray(post.mediaUrls) && post.mediaUrls.length
      ? post.mediaUrls
      : [post.mediaUrl].filter(Boolean);
    const types = Array.isArray(post.mediaTypes) && post.mediaTypes.length === urls.length
      ? post.mediaTypes
      : urls.map(() => post.mediaType);
    return urls.filter((url, index) => ['video', 'video_landscape'].includes(types[index]) && muxPlaybackIdFromUrl(url));
  }))];
  const trackers = [];
  for (let offset = 0; offset < muxUrls.length; offset += 100) {
    const batch = muxUrls.slice(offset, offset + 100);
    const result = await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(MEDIA_UPLOADS_TABLE_ID, [
        `equal("playbackUrl",${JSON.stringify(batch)})`,
        `limit(${batch.length})`,
      ]));
    trackers.push(...(result.rows ?? []));
  }
  const trackerByUrl = new Map(trackers.map(row => [row.playbackUrl, row]));
  const authorizedPosts = accessiblePosts.flatMap(post => {
    const urls = Array.isArray(post.mediaUrls) && post.mediaUrls.length
      ? post.mediaUrls
      : [post.mediaUrl].filter(Boolean);
    const types = Array.isArray(post.mediaTypes) && post.mediaTypes.length === urls.length
      ? post.mediaTypes
      : urls.map(() => post.mediaType);
    let thumbnailUrl;
    let expiresAt;
    let changed = false;
    const thumbnailUrls = [];
    const playbackUrls = urls.map((url, index) => {
      if (!['video', 'video_landscape'].includes(types[index])) {
        thumbnailUrls[index] = '';
        return url;
      }
      const tracker = trackerByUrl.get(url);
      if (!tracker || tracker.ownerId !== post.authorId || tracker.playbackPolicy !== 'signed') {
        thumbnailUrls[index] = '';
        return url;
      }
      const signed = signedMuxUrls(url);
      changed = true;
      expiresAt = expiresAt ? Math.min(expiresAt, signed.expiresAt) : signed.expiresAt;
      if (!thumbnailUrl) thumbnailUrl = signed.thumbnailUrl;
      thumbnailUrls[index] = signed.thumbnailUrl;
      return signed.playbackUrl;
    });
    return changed ? [{ expiresAt, playbackUrls, postId: post.$id, thumbnailUrl, thumbnailUrls }] : [];
  });
  return res.json({ posts: authorizedPosts });
}

async function listVisiblePostTags({ req, res }) {
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const payload = req.bodyJson ?? json(req.bodyText);
  const postIds = [...new Set((Array.isArray(payload.postIds) ? payload.postIds : [])
    .map(value => String(value || ''))
    .filter(value => /^[A-Za-z0-9_-]{8,64}$/.test(value)))].slice(0, 20);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId || !postIds.length) return res.json({ error: 'Valid posts are required.' }, 400);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'post_tags_read', 300, 60 * 60_000))) {
    return res.json({ error: 'Post details are being refreshed too frequently.' }, 429);
  }

  const [postResult, outgoingBlocks, incomingBlocks] = await Promise.all([
    appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(POSTS_TABLE_ID, [
      `equal("$id",${JSON.stringify(postIds)})`,
      `limit(${postIds.length})`,
    ])),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
    ]),
  ]);
  const hiddenUserIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const accessiblePostIds = (postResult.rows ?? []).filter(post => {
    if (hiddenUserIds.has(post.authorId)) return false;
    if (post.authorId === viewerId || post.visibility === 'public') return true;
    return Array.isArray(post.$permissions)
      && post.$permissions.includes(`read("user:${viewerId}")`);
  }).map(post => post.$id);
  if (!accessiblePostIds.length) return res.json({ rows: [] });

  const rows = await collectAllRows(endpoint, projectId, functionKey, POST_TAGS_TABLE_ID, [
    `equal("postId",${JSON.stringify(accessiblePostIds)})`,
  ]);
  return res.json({
    rows: rows.map(row => ({
      $createdAt: row.$createdAt,
      $id: row.$id,
      postId: row.postId,
      userId: row.userId,
    })),
  });
}

async function listTaggedPosts({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const viewerId = String(req.headers['x-appwrite-user-id'] || '');
  const targetUserId = String(payload.userId || viewerId);
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!viewerId || !targetUserId || targetUserId.length > 64) return res.json({ error: 'Authentication is required.' }, 401);
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, viewerId, 'tagged_posts_read', 180, 60 * 60_000))) {
    return res.json({ error: 'Tagged posts are being refreshed too frequently.' }, 429);
  }

  const targetProfile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(targetUserId)}`)
    .catch(() => undefined);
  if (!targetProfile || (viewerId !== targetUserId &&
      await directMessageBlocked(endpoint, projectId, functionKey, viewerId, targetUserId))) {
    return res.json({ error: 'This account is unavailable.' }, 404);
  }
  if (viewerId !== targetUserId && targetProfile.isPrivate === true) {
    const follows = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
      `equal("followerId",${JSON.stringify([viewerId])})`,
      `equal("followingId",${JSON.stringify([targetUserId])})`,
      'limit(1)',
    ]));
    if (!(follows.rows ?? []).length) return res.json({ posts: [] });
  }

  const [tagRows, outgoingBlocks, incomingBlocks] = await Promise.all([
    collectAllRows(endpoint, projectId, functionKey, POST_TAGS_TABLE_ID, [
      `equal("userId",${JSON.stringify([targetUserId])})`,
      'orderDesc("$createdAt")',
      'limit(100)',
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockerId",${JSON.stringify([viewerId])})`,
    ]),
    collectAllRows(endpoint, projectId, functionKey, BLOCKS_TABLE_ID, [
      `equal("blockedUserId",${JSON.stringify([viewerId])})`,
    ]),
  ]);
  const postIds = [...new Set(tagRows.map(row => String(row.postId || '')).filter(Boolean))].slice(0, 100);
  if (!postIds.length) return res.json({ posts: [] });

  const hiddenUserIds = new Set([
    ...outgoingBlocks.map(row => row.blockedUserId),
    ...incomingBlocks.map(row => row.blockerId),
  ]);
  const postResult = await appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(POSTS_TABLE_ID, [
    `equal("$id",${JSON.stringify(postIds)})`,
    `limit(${postIds.length})`,
  ]));
  const postsById = new Map((postResult.rows ?? [])
    .filter(post => {
      if (hiddenUserIds.has(post.authorId)) return false;
      if (post.authorId === viewerId || post.visibility === 'public') return true;
      return Array.isArray(post.$permissions) && post.$permissions.includes(`read("user:${viewerId}")`);
    })
    .map(post => [post.$id, post]));
  return res.json({ posts: postIds.flatMap(postId => postsById.has(postId) ? [postsById.get(postId)] : []) });
}

/**
 * Private posts use row permissions, so a relationship change must update
 * existing rows too. This runs from the `follows` create/delete database
 * event; public profiles are intentionally skipped.
 */
async function syncPrivatePostAccessForFollowEvent({ event, eventName, req, res }) {
  if (!eventName.endsWith('.create') && !eventName.endsWith('.delete')) {
    return res.json({ skipped: true });
  }
  const followerId = String(event.followerId || '');
  const ownerId = String(event.followingId || '');
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!followerId || !ownerId || !endpoint || !projectId || !functionKey) {
    return res.json({ skipped: true });
  }
  const profile = await appwriteRequest(endpoint, projectId, functionKey,
    `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(ownerId)}`);
  if (!profile?.isPrivate) return res.json({ skipped: true, reason: 'Profile is public.' });

  const followerReadPermission = `read("user:${followerId}")`;
  const isFollow = eventName.endsWith('.create');
  let cursor;
  let updated = 0;
  do {
    const page = await appwriteRequest(endpoint, projectId, functionKey,
      tableRowsPath(POSTS_TABLE_ID, [
        `equal("authorId",${JSON.stringify([ownerId])})`,
        'equal("visibility",["followers"])',
        'limit(100)',
        ...(cursor ? [`cursorAfter("${cursor}")`] : []),
      ]));
    const rows = page.rows ?? [];
    await Promise.all(rows.map(async post => {
      const currentPermissions = Array.isArray(post.$permissions)
        ? post.$permissions
        : [
          `read("user:${ownerId}")`,
          `update("user:${ownerId}")`,
          `delete("user:${ownerId}")`,
        ];
      const permissions = isFollow
        ? (currentPermissions.includes(followerReadPermission)
          ? currentPermissions
          : [...currentPermissions, followerReadPermission])
        : currentPermissions.filter(permission => permission !== followerReadPermission);
      const postNeedsUpdate = permissions.length !== currentPermissions.length
        || !permissions.every((permission, index) => permission === currentPermissions[index]);
      if (postNeedsUpdate) {
        await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(post.$id)}`,
          { method: 'PATCH', body: { permissions } });
        updated += 1;
      }
      const mediaUrls = Array.isArray(post.mediaUrls) && post.mediaUrls.length
        ? post.mediaUrls
        : [post.mediaUrl].filter(Boolean);
      const storageFileIds = [...new Set(mediaUrls
        .map(url => storageFileIdFromViewUrl(endpoint, String(url || '')))
        .filter(Boolean))];
      await Promise.all(storageFileIds.map(fileId => updateStorageFilePermissions(
        endpoint,
        projectId,
        functionKey,
        fileId,
        permissions,
      )));
    }));
    cursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (cursor);
  return res.json({ updated });
}

/**
 * Runs from the nearby_presence create/update database event. The mover is
 * the row owner; every account they follow is checked server-side. Creating a
 * notification row lets the existing FCM event flow deliver a normal,
 * dismissible push to the friend.
 */
async function managePushToken({ req, res }) {
  const payload = req.bodyJson ?? json(req.bodyText);
  const userId = req.headers['x-appwrite-user-id'];
  const token = String(payload.token || '').trim();
  const platform = String(payload.platform || 'android').trim();
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!userId || !token || token.length > 4096 || !['android', 'ios'].includes(platform)) {
    return res.json({ error: 'Invalid push token request.' }, 400);
  }
  if (!endpoint || !projectId || !functionKey) {
    return res.json({ error: 'Function configuration is incomplete.' }, 500);
  }
  if (
    payload.action !== 'unregister_push_token' &&
    !(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'push_token', 20, 60 * 60_000))
  ) {
    return res.json({ error: 'Push token updates are temporarily limited.' }, 429);
  }

  const matches = (await appwriteRequest(
    endpoint,
    projectId,
    functionKey,
    tableRowsPath(PUSH_TOKENS_TABLE_ID, [
      `equal("token",${JSON.stringify([token])})`,
      'limit(100)',
    ]),
  )).rows ?? [];

  if (payload.action === 'unregister_push_token') {
    await Promise.all(matches
      .filter(row => row.userId === userId)
      .map(row => appwriteRequest(
        endpoint,
        projectId,
        functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${PUSH_TOKENS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
        { method: 'DELETE' },
      )));
    return res.json({ removed: true });
  }

  const existing = matches.find(row => row.userId === userId);
  await Promise.all(matches
    .filter(row => row.$id !== existing?.$id)
    .map(row => appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PUSH_TOKENS_TABLE_ID}/rows/${encodeURIComponent(row.$id)}`,
      { method: 'DELETE' },
    )));
  if (existing) {
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PUSH_TOKENS_TABLE_ID}/rows/${encodeURIComponent(existing.$id)}`,
      { method: 'PATCH', body: { data: { userId, token, platform }, permissions: [] } },
    );
  } else {
    await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PUSH_TOKENS_TABLE_ID}/rows`,
      {
        method: 'POST',
        body: {
          rowId: rowId('push'),
          data: { userId, token, platform },
          permissions: [],
        },
      },
    );
  }
  return res.json({ registered: true });
}

async function processNearbyPresenceEvent({ event, req, res, log }) {
  const moverId = String(event.$id || '');
  const latitude = Number(event.latitude);
  const longitude = Number(event.longitude);
  if (!moverId || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return res.json({ skipped: true, reason: 'Invalid nearby presence event.' });
  }
  const moverUpdatedAt = presenceLastSeenAt(event);
  if (!Number.isFinite(moverUpdatedAt) || Date.now() - moverUpdatedAt > PRESENCE_FRESHNESS_MS) {
    return res.json({ skipped: true, reason: 'Nearby location is not fresh enough for an alert.' });
  }
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  const [moverSettings, moverProfile] = await Promise.all([
    recipientSettings(endpoint, projectId, functionKey, moverId),
    appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(moverId)}`)
      .catch(() => undefined),
  ]);
  if (moverSettings.showLocation !== true) {
    return res.json({ skipped: true, reason: 'Mover disabled nearby visibility.' });
  }
  if (!moverProfile) return res.json({ skipped: true, reason: 'Mover profile is unavailable.' });

  const targets = [];
  let followCursor;
  do {
    const followResult = await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(FOLLOWS_TABLE_ID, [
        `equal("followerId",${JSON.stringify([moverId])})`,
        'limit(100)',
        ...(followCursor ? [`cursorAfter("${followCursor}")`] : []),
      ]),
    );
    const rows = followResult.rows || [];
    targets.push(...rows.map(row => row.followingId).filter(Boolean));
    followCursor = rows.length === 100 ? rows[rows.length - 1].$id : undefined;
  } while (followCursor);

  const uniqueTargets = [...new Set(targets)];
  if (!uniqueTargets.length) return res.json({ skipped: true, reason: 'Mover follows no accounts.' });

  let created = 0;
  for (let offset = 0; offset < uniqueTargets.length; offset += NEARBY_TARGET_BATCH_SIZE) {
    const batch = uniqueTargets.slice(offset, offset + NEARBY_TARGET_BATCH_SIZE);
    await Promise.all(batch.map(async recipientId => {
      try {
        const recipientPreferences = await recipientSettings(endpoint, projectId, functionKey, recipientId);
        if (recipientPreferences.showLocation !== true) return;
        if (await directMessageBlocked(endpoint, projectId, functionKey, moverId, recipientId)) return;
        const recipientPresence = await appwriteRequest(
          endpoint,
          projectId,
          functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${PRESENCE_TABLE_ID}/rows/${recipientId}`,
        );
        const presenceUpdatedAt = presenceLastSeenAt(recipientPresence);
        if (!Number.isFinite(presenceUpdatedAt) || Date.now() - presenceUpdatedAt > PRESENCE_FRESHNESS_MS) return;

        const recipientLatitude = Number(recipientPresence.latitude);
        const recipientLongitude = Number(recipientPresence.longitude);
        if (!Number.isFinite(recipientLatitude) || !Number.isFinite(recipientLongitude)) return;
        const distance = distanceMeters(
          { latitude, longitude },
          { latitude: recipientLatitude, longitude: recipientLongitude },
        );
        const stateId = nearbyAlertStateId(moverId, recipientId);
        const statePath = `/tablesdb/${DATABASE_ID}/tables/${NEARBY_ALERT_STATE_TABLE_ID}/rows/${stateId}`;
        const state = await appwriteRequest(endpoint, projectId, functionKey, statePath).catch(cause => {
          if (cause.status === 404) return undefined;
          throw cause;
        });
        if (distance > FOLLOWER_RADIUS_METERS) {
          if (state?.inside) {
            await appwriteRequest(endpoint, projectId, functionKey, statePath, {
              method: 'PATCH',
              body: { data: { inside: false } },
            });
          }
          return;
        }
        // A continuous stay is one entry, regardless of how often location
        // refreshes. An outside update resets the flag for the next entry.
        if (state?.inside) return;
        const nextState = {
          moverId,
          recipientId,
          inside: true,
          lastAlertAt: new Date().toISOString(),
        };
        const persistState = () => state
          ? appwriteRequest(endpoint, projectId, functionKey, statePath, {
            method: 'PATCH',
            body: { data: nextState },
          })
          : appwriteRequest(
            endpoint,
            projectId,
            functionKey,
            `/tablesdb/${DATABASE_ID}/tables/${NEARBY_ALERT_STATE_TABLE_ID}/rows`,
            { method: 'POST', body: { rowId: stateId, data: nextState, permissions: [] } },
          );

        // The outside state's update timestamp identifies this particular
        // entry. A deterministic row ID makes concurrent/retried events safe.
        const notificationId = nearbyNotificationId(moverId, recipientId, state?.$updatedAt || 'initial');
        let notificationCreated = false;
        try {
          await appwriteRequest(endpoint, projectId, functionKey,
            `/tablesdb/${DATABASE_ID}/tables/${NOTIFICATIONS_TABLE_ID}/rows`, {
              method: 'POST',
              body: {
                rowId: notificationId,
                data: {
                  recipientId,
                  actorId: moverId,
                  type: 'nearby',
                  text: `Your friend ${String(moverProfile.name || 'A friend')} is near you`,
                  resourceId: moverId,
                  read: false,
                },
                permissions: notificationPermissions([recipientId]),
              },
            });
          notificationCreated = true;
        } catch (cause) {
          if (cause.status !== 409) throw cause;
        }
        await persistState();
        if (notificationCreated) created += 1;
      } catch (cause) {
        log(`Nearby target skipped: ${cause instanceof Error ? cause.message : 'unknown error'}`);
      }
    }));
  }
  log(`Nearby alerts created: ${created}.`);
  return res.json({ created });
}

const googlePlacesRequest = async (path, options = {}) => {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error('Location search is not configured yet.');
  const response = await fetch(`https://places.googleapis.com/v1/${path}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      ...(options.fieldMask ? { 'X-Goog-FieldMask': options.fieldMask } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  const payload = text ? json(text) : {};
  if (!response.ok) throw new Error(payload?.error?.message || 'Location provider request failed.');
  return payload;
};

async function searchPlaces({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  if (!userId) return res.json({ error: 'Sign in to search locations.' }, 401);
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'place_search', 180, 60 * 60_000))) {
    return res.json({ error: 'Too many location searches. Try again shortly.' }, 429);
  }
  const body = req.bodyJson ?? json(req.bodyText);
  const query = String(body.query || '').trim().slice(0, 80);
  const sessionToken = String(body.sessionToken || '').trim().slice(0, 100);
  if (query.length < 2) return res.json({ places: [] });
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(sessionToken)) {
    return res.json({ error: 'A valid location search session is required.' }, 400);
  }
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  const hasBias = Number.isFinite(latitude) && Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
  const payload = await googlePlacesRequest('places:autocomplete', {
    method: 'POST',
    fieldMask: [
      'suggestions.placePrediction.placeId',
      'suggestions.placePrediction.text.text',
      'suggestions.placePrediction.structuredFormat.mainText.text',
      'suggestions.placePrediction.structuredFormat.secondaryText.text',
    ].join(','),
    body: {
      input: query,
      includePureServiceAreaBusinesses: false,
      sessionToken,
      ...(hasBias ? {
        locationBias: {
          circle: { center: { latitude, longitude }, radius: 50_000 },
        },
      } : {}),
    },
  });
  const places = (payload.suggestions || []).slice(0, 8).flatMap(suggestion => {
    const prediction = suggestion?.placePrediction;
    const id = String(prediction?.placeId || '').trim();
    if (!id) return [];
    const name = String(prediction?.structuredFormat?.mainText?.text || prediction?.text?.text || '').trim();
    const address = String(prediction?.structuredFormat?.secondaryText?.text || '').trim();
    return name ? [{ address, id, name }] : [];
  });
  return res.json({ places });
}

async function nearbyPlaces({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  if (!userId) return res.json({ error: 'Sign in to find nearby places.' }, 401);
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'nearby_places', 30, 60 * 60_000))) {
    return res.json({ error: 'Nearby places were requested too often. Try again later.' }, 429);
  }
  const body = req.bodyJson ?? json(req.bodyText);
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return res.json({ error: 'A valid location is required.' }, 400);
  }
  const payload = await googlePlacesRequest('places:searchNearby', {
    method: 'POST',
    fieldMask: 'places.id,places.displayName,places.formattedAddress,places.location',
    body: {
      maxResultCount: 10,
      rankPreference: 'DISTANCE',
      locationRestriction: { circle: { center: { latitude, longitude }, radius: 3000 } },
    },
  });
  const places = (payload.places || []).flatMap(place => {
    const placeLatitude = Number(place.location?.latitude);
    const placeLongitude = Number(place.location?.longitude);
    const name = String(place.displayName?.text || '').trim();
    if (!place.id || !name || !Number.isFinite(placeLatitude) || !Number.isFinite(placeLongitude)) return [];
    return [{ id: String(place.id), name, address: String(place.formattedAddress || ''),
      latitude: placeLatitude, longitude: placeLongitude }];
  });
  return res.json({ places });
}

async function getPlaceDetails({ req, res }) {
  const userId = req.headers['x-appwrite-user-id'];
  if (!userId) return res.json({ error: 'Sign in to select a location.' }, 401);
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
  const functionKey = req.headers['x-appwrite-key'];
  if (!endpoint || !projectId || !functionKey) return res.json({ error: 'Function configuration is incomplete.' }, 500);
  if (!(await consumeRateLimit(endpoint, projectId, functionKey, userId, 'place_details', 90, 60 * 60_000))) {
    return res.json({ error: 'Too many location selections. Try again shortly.' }, 429);
  }
  const body = req.bodyJson ?? json(req.bodyText);
  const placeId = String(body.placeId || '').trim().slice(0, 255);
  const sessionToken = String(body.sessionToken || '').trim().slice(0, 100);
  if (!placeId || !/^[A-Za-z0-9_-]{8,100}$/.test(sessionToken)) {
    return res.json({ error: 'A valid place selection is required.' }, 400);
  }
  const query = new URLSearchParams({ sessionToken });
  const place = await googlePlacesRequest(`places/${encodeURIComponent(placeId)}?${query.toString()}`, {
    fieldMask: 'id,displayName,formattedAddress,location',
  });
  const latitude = Number(place?.location?.latitude);
  const longitude = Number(place?.location?.longitude);
  if (!place?.id || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return res.json({ error: 'The selected location has no coordinates.' }, 422);
  }
  return res.json({
    address: String(place.formattedAddress || '').trim(),
    id: String(place.id),
    latitude,
    longitude,
    name: String(place.displayName?.text || place.formattedAddress || 'Selected location').trim(),
  });
}

const contentSafety = createContentSafety({ request: appwriteRequest, rowsPath: tableRowsPath,
  collectRows: collectAllRows, databaseId: DATABASE_ID, tableId: CONTENT_MODERATION_TABLE_ID });
const recommend = createRecommendationHandler({
  request: appwriteRequest, rowsPath: tableRowsPath, collectRows: collectAllRows,
  rateLimit: consumeRateLimit, databaseId: DATABASE_ID,
  filterContent: (posts, req, prefs) => contentSafety.filterPosts(posts, req, prefs),
  readPreferences: async req => {
    // Act as the invoking user; no users.read/admin-account scope is necessary.
    const jwt = req.headers['x-appwrite-user-jwt'];
    if (!jwt) throw new Error('An authenticated session is required for recommendations.');
    const response = await fetch(`${process.env.APPWRITE_ENDPOINT}/account/prefs`, {
      headers: { 'X-Appwrite-Project': process.env.APPWRITE_PROJECT_ID, 'X-Appwrite-JWT': jwt },
    });
    if (!response.ok) throw new Error('Recommendation preferences could not be verified.');
    return response.json();
  },
});

export default async ({ req, res, log, error }) => {
  const executionTrigger = String(req.headers['x-appwrite-trigger'] || '');
  const executionEvent = String(req.headers['x-appwrite-event'] || '');
  const requestBody = req.bodyJson ?? json(req.bodyText);
  const notification = executionTrigger === 'event' ? normalizeAppwriteRow(requestBody) : requestBody;
  if (executionTrigger !== 'event' && notification.action === 'moderate_content') {
    if (!safelyMatchesSecret(notification.token, process.env.ROUNDUP_MODERATION_TOKEN)) return res.json({ error: 'Access denied.' }, 403);
    // Heavy model/ffmpeg imports are isolated from normal chat/feed/push startup.
    const worker = await import('./local-moderation/index.mjs');
    return worker.default({ req, res, log, error });
  }
  if (executionTrigger !== 'event' && notification.action === 'scan_existing_content') {
    if (!safelyMatchesSecret(notification.token, process.env.ROUNDUP_MODERATION_TOKEN)) return res.json({ error: 'Access denied.' }, 403);
    const ids = Array.isArray(notification.postIds) ? [...new Set(notification.postIds)] : [];
    if (!ids.length || ids.length > 5 || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,36}$/.test(id))) return res.json({ error: 'Invalid post IDs.' }, 400);
    try {
      const statuses = [];
      for (const id of ids) {
        const post = await appwriteRequest(process.env.APPWRITE_ENDPOINT, process.env.APPWRITE_PROJECT_ID, req.headers['x-appwrite-key'],
          `/tablesdb/${DATABASE_ID}/tables/posts/rows/${id}`);
        const ready = await contentSafety.requireScan(post, req, url => signedMuxUrls(url).playbackUrl, true);
        statuses.push({ id, ready });
      }
      return res.json({ statuses });
    } catch { return res.json({ error: 'Existing content scan is incomplete.' }, 503); }
  }
  if (executionTrigger !== 'event' && notification.action === 'update_content_preferences') {
    try {
      if (typeof notification.showMatureContent !== 'boolean') return res.json({ error: 'Invalid content preference.' }, 400);
      const prefs = await ownContentPreferences(req, notification.showMatureContent);
      return res.json({ showMatureContent: prefs.roundupSafety?.showMatureContent === true });
    } catch { return res.json({ error: 'Content preference could not be saved.' }, 503); }
  }
  if (executionTrigger !== 'event' && notification.action === 'filter_post_content') {
    try { return await contentSafety.filterAction({ req, res }); }
    catch { return res.json({ error: 'Content visibility could not be verified.' }, 503); }
  }
  if (executionTrigger === 'event' || ['toggle_post_reaction', 'toggle_saved_post', 'record_post_share',
    'create_post', 'update_post_caption', 'delete_post', 'delete_account'].includes(notification.action)) {
    invalidateRecommendationCache();
  }
  if (executionTrigger !== 'event' && (notification.action === 'recommend_content' || notification.action === 'recommend_people')) {
    try { return await recommend({ req, res }); }
    catch (cause) {
      error(`Recommendation request failed: ${cause instanceof Error ? cause.message : 'Unknown failure'}`);
      return res.json({ error: 'Recommendations could not be loaded. Please retry.' }, 503);
    }
  }
  const matchesRowEvent = (tableId, actions) => {
    if (executionTrigger !== 'event' || !executionEvent) return false;
    const tablePaths = ['databases', 'tablesdb'].map(service => `${service}.${DATABASE_ID}.tables.${tableId}.rows.`);
    return tablePaths.some(path => executionEvent.startsWith(path)) && actions.some(action => executionEvent.endsWith(`.${action}`));
  };

  if (notification.action === 'update_user_settings') {
    try {
      return await updateUserSettings({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Settings could not be updated.';
      error(message);
      return res.json({ error: 'Settings could not be updated.' }, 500);
    }
  }

  if (notification.action === 'search_places') {
    try {
      return await searchPlaces({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Locations could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'nearby_places') {
    try {
      return await nearbyPlaces({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Nearby places could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_place_details') {
    try {
      return await getPlaceDetails({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Location details could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'send_direct_message') {
    try {
      return await sendDirectMessage({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Message delivery failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'unsend_direct_message') {
    try {
      return await unsendDirectMessage({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Message deletion failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'toggle_message_reaction') {
    try {
      return await toggleMessageReaction({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Message reaction failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'set_conversation_folder') {
    try {
      return await setConversationFolder({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Conversation folder could not be changed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_conversation_state') {
    try {
      return await updateConversationState({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Conversation state could not be changed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'mark_room_messages_read') {
    try {
      return await markRoomMessagesRead({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Messages could not be marked read.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'acknowledge_message_delivery') {
    try { return await acknowledgeMessageDelivery({ req, res }); }
    catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Delivery could not be acknowledged.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_typing_status') {
    try {
      return await updateTypingStatus({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Typing status could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'mark_notifications_read') {
    try {
      return await markAllNotificationsRead({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Notifications could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'list_nearby_users') {
    try {
      return await listNearbyUsers({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Nearby people could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'list_nearby_posts') {
    try {
      return await listNearbyPosts({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Nearby posts could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_nearby_presence') {
    try {
      return await updateNearbyPresence({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Nearby presence could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'create_comment') {
    try {
      return await createComment({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment could not be created.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'delete_comment') {
    try {
      return await deleteComment({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment could not be deleted.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_comment') {
    try {
      return await updateComment({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'toggle_pinned_comment') {
    try {
      return await togglePinnedComment({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment pin could not be changed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_comment_engagement') {
    try {
      return await getCommentEngagement({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment reactions could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'toggle_comment_reaction') {
    try {
      return await toggleCommentReaction({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Comment reaction could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'create_post') {
    try {
      return await createPost({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post could not be created.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'upsert_profile') {
    try {
      return await upsertProfile({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Profile could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'sync_owned_media_access') {
    try {
      return await syncOwnedMediaAccess({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Media access could not be synchronized.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'sync_owned_post_media_privacy') {
    try {
      return await syncOwnedPostMediaPrivacy({ req, res });
    } catch (cause) {
      error(cause instanceof Error ? cause.message : 'Post media privacy sync failed.');
      return res.json({ error: 'Post media access could not be synchronized.' }, 500);
    }
  }

  if (notification.action === 'toggle_post_reaction') {
    try {
      return await togglePostReaction({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Reaction could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'list_post_likes') {
    try {
      return await listPostLikes({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Likes could not be loaded.';
      error(message);
      return res.json({ error: 'Likes could not be loaded.' }, 500);
    }
  }

  if (notification.action === 'toggle_saved_post') {
    try {
      return await toggleSavedPost({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Saved post could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_post_save_counts') {
    try {
      return await getPostSaveCounts({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Save counts could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'record_post_view') {
    try {
      return await recordPostView({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post view could not be recorded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'record_post_share') {
    try {
      return await recordPostShare({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post share could not be recorded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'rebuild_post_counters') {
    try {
      return await rebuildPostCounters({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post counters could not be rebuilt.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'create_follow_request') {
    try {
      return await createFollowRequest({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not send follow request.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'cancel_follow_request') {
    try {
      return await cancelFollowRequest({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not cancel follow request.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'toggle_public_follow') {
    try {
      return await togglePublicFollow({ req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Follow could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_block') {
    try {
      return await updateBlock({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Block could not be updated.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'list_hidden_user_ids') {
    try {
      return await listHiddenUserIds({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Safety data could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_profile_summary') {
    try {
      return await getProfileSummary({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Profile details could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'list_post_tags') {
    try {
      return await listVisiblePostTags({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post tags could not be loaded.';
      error(message);
      return res.json({ error: 'Post tags could not be loaded.' }, 500);
    }
  }

  if (notification.action === 'list_tagged_posts') {
    try {
      return await listTaggedPosts({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Tagged posts could not be loaded.';
      error(message);
      return res.json({ error: 'Tagged posts could not be loaded.' }, 500);
    }
  }

  if (notification.action === 'get_viewer_relationships') {
    try {
      return await getViewerRelationships({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Relationship data could not be loaded.';
      error(message);
      return res.json({ error: 'Relationship data could not be loaded.' }, 500);
    }
  }

  if (notification.action === 'list_social_connections') {
    try {
      return await listSocialConnections({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Connections could not be loaded.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'submit_report') {
    try {
      return await submitReport({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Report could not be submitted.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'moderation_list_reports' || notification.action === 'moderation_update_report_status') {
    try {
      return await moderateReports({
        req,
        res,
        log,
        update: notification.action === 'moderation_update_report_status',
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Moderation request failed.';
      error(message);
      return res.json({ error: 'Moderation request failed.' }, 500);
    }
  }

  if (notification.action === 'create_support_request') {
    try {
      return await createSupportRequest({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Support request could not be submitted.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_account_deletion_request' || notification.action === 'request_account_deletion' || notification.action === 'delete_account') {
    try {
      return await accountDeletionRequest({ req, res, create: notification.action !== 'get_account_deletion_request', automatic: notification.action === 'delete_account' });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Account deletion request could not be processed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'account_deletion_mux') {
    try { return await accountDeletionMux({ req, res }); }
    catch { return res.json({ error: 'Media cleanup could not be verified.' }, 502); }
  }

  if (notification.action === 'account_deletion_inventory') {
    try {
      return await accountDeletionInventory({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Account inventory could not be loaded.';
      error(message);
      return res.json({ error: 'Account inventory could not be loaded.' }, 500);
    }
  }

  if (notification.action === 'decide_follow_request') {
    try {
      return await decideFollowRequest({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not update follow request.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'delete_post') {
    try {
      return await deletePostAndRelatedRows({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post deletion failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'update_post_caption') {
    try {
      return await updatePostCaption({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Post update failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'remove_own_post_tag') {
    try {
      return await removeOwnPostTag({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not remove your tag.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'register_push_token' || notification.action === 'unregister_push_token') {
    try {
      return await managePushToken({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not update push token.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'create_mux_upload') {
    try {
      return await createMuxUpload({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not create Mux upload.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_mux_upload_status') {
    try {
      return await getMuxUploadStatus({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not read Mux upload status.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'discard_mux_upload') {
    try {
      return await discardMuxUpload({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not discard unused video.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'discard_storage_upload') {
    try {
      return await discardStorageUpload({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not discard unused image.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'create_mux_clip') {
    try {
      return await createMuxClip({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not start video trim.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'get_mux_clip_status') {
    try {
      return await getMuxClipStatus({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not read video trim status.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (notification.action === 'authorize_mux_playback') {
    try {
      return await authorizeMuxPlayback({ req, res });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Video playback could not be authorized.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (matchesRowEvent(POSTS_TABLE_ID, ['create'])) {
    try { return await notifyFollowersOfPost({ post: notification, req, res }); }
    catch (cause) {
      const message = cause instanceof Error ? cause.message : 'New post notifications failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (matchesRowEvent(FOLLOWS_TABLE_ID, ['create', 'delete'])) {
    try {
      return await syncPrivatePostAccessForFollowEvent({
        event: notification,
        eventName: executionEvent,
        req,
        res,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Private post access sync failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  if (matchesRowEvent(PRESENCE_TABLE_ID, ['create', 'update'])) {
    try {
      return await processNearbyPresenceEvent({ event: notification, req, res, log });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Nearby event processing failed.';
      error(message);
      return res.json({ error: message }, 500);
    }
  }

  // Only the configured notifications-row create event may cause a push.
  // Keep the guard even with narrow Appwrite event filters so a future console
  // misconfiguration cannot send from another table.
  if (!matchesRowEvent(NOTIFICATIONS_TABLE_ID, ['create']) || !notification.recipientId) {
    return res.json({ skipped: true });
  }

  try {
    const endpoint = process.env.APPWRITE_ENDPOINT;
    const projectId = process.env.APPWRITE_PROJECT_ID;
    const functionKey = req.headers['x-appwrite-key'];
    const serviceAccount = json(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);

    if (!endpoint || !projectId || !functionKey || !serviceAccount.project_id) {
      throw new Error('Missing Appwrite or Firebase function configuration.');
    }

    if (notification.type === 'message') {
      const room = await appwriteRequest(endpoint, projectId, functionKey,
        `/tablesdb/${DATABASE_ID}/tables/${CONVERSATIONS_TABLE_ID}/rows/${encodeURIComponent(String(notification.resourceId || ''))}`)
        .catch(cause => {
          if (cause.status === 404) return undefined;
          throw cause;
        });
      const side = room?.participantA === notification.recipientId ? 'participantA'
        : room?.participantB === notification.recipientId ? 'participantB' : undefined;
      if (!side) return res.json({ sent: 0, reason: 'Conversation is unavailable.' });
      if (room[`${side}Muted`] === true) return res.json({ sent: 0, reason: 'Conversation is muted.' });
    }

    let notificationPost;
    if (notification.type === 'new_post') {
      const [post, follow] = await Promise.all([
        appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(String(notification.resourceId || ''))}`)
          .catch(cause => { if (cause.status === 404) return undefined; throw cause; }),
        appwriteRequest(endpoint, projectId, functionKey, tableRowsPath(FOLLOWS_TABLE_ID, [
          `equal("followerId",${JSON.stringify([notification.recipientId])})`,
          `equal("followingId",${JSON.stringify([notification.actorId])})`, 'limit(1)',
        ])),
      ]);
      if (!post || post.authorId !== notification.actorId || !follow.rows?.length ||
        await directMessageBlocked(endpoint, projectId, functionKey, notification.actorId, notification.recipientId)) {
        return res.json({ sent: 0, reason: 'Post or followed account is unavailable.' });
      }
      notificationPost = post;
    }

    const settings = await recipientSettings(endpoint, projectId, functionKey, notification.recipientId, { requireAvailable: true });
    if (!pushAllowedFor(settings, String(notification.type || 'notification'))) {
      return res.json({ sent: 0, reason: 'Recipient disabled this notification category.' });
    }

    const tokenRows = (await appwriteRequest(
      endpoint,
      projectId,
      functionKey,
      tableRowsPath(PUSH_TOKENS_TABLE_ID, [
        `equal("userId",${JSON.stringify([notification.recipientId])})`,
        'limit(20)',
      ]),
    )).rows ?? [];
    const deliveryRows = [...new Map(tokenRows
      .filter(row => row.userId === notification.recipientId && row.token)
      .map(row => [row.token, row])).values()];

    if (!deliveryRows.length) return res.json({ sent: 0, reason: 'No active device token.' });

    let postPreviewUrl = '';
    if (['new_post', 'like', 'comment', 'mention'].includes(notification.type) && notification.resourceId) {
      try {
        notificationPost ??= await appwriteRequest(endpoint, projectId, functionKey,
          `/tablesdb/${DATABASE_ID}/tables/${POSTS_TABLE_ID}/rows/${encodeURIComponent(String(notification.resourceId))}`);
        postPreviewUrl = await notificationPostPreview({ endpoint, projectId, functionKey,
          recipientId: notification.recipientId, post: notificationPost });
      } catch {
        // A missing/expired thumbnail must never prevent the actual alert.
        log('Post preview unavailable; delivering text notification.');
      }
    }

    const accessToken = await firebaseAccessToken(serviceAccount);

    const actor = notification.actorId ? await appwriteRequest(endpoint, projectId, functionKey,
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows/${encodeURIComponent(String(notification.actorId))}`)
      .catch(() => undefined) : undefined;
    const actorName = String(actor?.username || actor?.name || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 80);
    const title = actorName || (notification.type === 'nearby' ? 'Friend nearby' : 'Roundup');
    // Keep comment/post excerpts inside Activity; lock screens may be visible to others.
    const body = String(notification.text || 'You have a new notification.').split(' — ')[0];
    const displayBody = body;
    const soundEnabled = settings.soundVibration !== false;
    const deliveries = await Promise.all(deliveryRows.map(async tokenRow => {
      try {
        const response = await fetch(
          `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: tokenRow.token,
                // Android uses Notifee for background actions. A notification
                // payload would bypass JS and show an OS alert without them.
                ...(tokenRow.platform === 'ios' ? { notification: { title, body: displayBody } } : {}),
                data: {
                  title,
                  body: displayBody,
                  timestamp: String(Date.parse(notification.$createdAt || '') || Date.now()),
                  recipientId: String(notification.recipientId || ''),
                  type: String(notification.type || 'notification'),
                  notificationId: String(notification.$id || ''),
                  messageId: String(notification.messageId || ''),
                  resourceId: String(notification.resourceId || ''),
                  actorId: String(notification.actorId || ''),
                  actorName,
                  postPreviewUrl,
                  actorAvatarUrl: String(actor?.avatarUrl || ''),
                  text: String(notification.text || ''),
                  targetType: String(notification.targetType || ''),
                  commentId: String(notification.commentId || ''),
                  soundEnabled: soundEnabled ? 'true' : 'false',
                },
                android: {
                  priority: 'high',
                },
                apns: {
                  headers: { 'apns-priority': '10' },
                  payload: {
                    aps: {
                      alert: { title, body: displayBody },
                      ...(notification.type === 'message' ? { category: 'roundup-chat' } : {}),
                      ...(soundEnabled ? { sound: 'default' } : {}),
                      'thread-id': notification.type === 'message'
                        ? String(notification.resourceId || 'messages')
                        : String(notification.type || 'roundup'),
                    },
                  },
                },
              },
            }),
          },
        );
        if (response.ok) return { accepted: true };
        const responseText = await response.text();
        const invalidToken = responseText.includes('UNREGISTERED') ||
          responseText.includes('registration-token-not-registered');
        if (invalidToken) {
          await appwriteRequest(endpoint, projectId, functionKey,
            `/tablesdb/${DATABASE_ID}/tables/${PUSH_TOKENS_TABLE_ID}/rows/${encodeURIComponent(tokenRow.$id)}`,
            { method: 'DELETE' }).catch(() => undefined);
        }
        log(`FCM rejected one device token (${response.status})${invalidToken ? '; token removed.' : '.'}`);
        return { accepted: false };
      } catch (cause) {
        log(`FCM delivery failed for one device: ${cause instanceof Error ? cause.message : 'network error'}`);
        return { accepted: false };
      }
    }));
    const sent = deliveries.filter(delivery => delivery.accepted).length;
    log(`Push delivery accepted for ${sent}/${deliveryRows.length} device(s).`);
    return res.json({ failed: deliveryRows.length - sent, sent, total: deliveryRows.length });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Push delivery failed.';
    error(message);
    return res.json({ sent: 0, error: message }, 500);
  }
};
