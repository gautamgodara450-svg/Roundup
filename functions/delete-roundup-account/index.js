/* eslint-env node */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// This Function has no client execute permission. Verified support-request
// queue events and trusted operators can run it. Never add its
// users.write scope or secrets to the mobile-facing send_roundup_push Function.
const databaseId = process.env.APPWRITE_DATABASE_ID || 'roundup';
const bucketId = process.env.APPWRITE_MEDIA_BUCKET_ID || 'media';
const receiptsTable = 'account_deletion_receipts';
const requestIdFor = userId => `del_${createHash('sha256').update(userId).digest('hex').slice(0, 32)}`;
const pathFor = (table, rowId) => `/tablesdb/${encodeURIComponent(databaseId)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(rowId)}`;
const filesPath = `/storage/buckets/${encodeURIComponent(bucketId)}/files`;
const equal = (attribute, value) => JSON.stringify({ method: 'equal', attribute, values: [value] });
const notEqual = (attribute, value) => JSON.stringify({ method: 'notEqual', attribute, values: [value] });
const limit = value => JSON.stringify({ method: 'limit', values: [value] });
const cursorAfter = value => JSON.stringify({ method: 'cursorAfter', values: [value] });
const fixedQuery = (path, queries) => {
  const params = new URLSearchParams({ total: 'false' });
  queries.forEach(query => params.append('queries[]', query));
  return `${path}?${params}`;
};

function secretMatches(provided, expected) {
  const left = Buffer.from(String(provided || ''), 'utf8');
  const right = Buffer.from(String(expected || ''), 'utf8');
  return Boolean(left.length && left.length === right.length && timingSafeEqual(left, right));
}

function configuration() {
  const endpoint = String(process.env.APPWRITE_ENDPOINT || '').replace(/\/$/, '');
  const projectId = String(process.env.APPWRITE_PROJECT_ID || '');
  const deletionToken = String(process.env.ROUNDUP_DELETION_OPERATOR_TOKEN || '');
  const pseudonymKey = String(process.env.ROUNDUP_DELETION_PSEUDONYM_KEY || '');
  if (!/^https:\/\//.test(endpoint) || !projectId || !deletionToken || pseudonymKey.length < 32) {
    throw new Error('Deletion worker configuration is incomplete.');
  }
  return { endpoint, projectId, deletionToken, pseudonymKey };
}

function client(config, functionKey) {
  if (!functionKey) throw new Error('Appwrite runtime key is unavailable.');
  return async (path, method = 'GET', body) => {
    const response = await fetch(`${config.endpoint}${path}`, {
      signal: AbortSignal.timeout(Math.max(1, Math.min(8000, (config.deadline || Date.now() + 8000) - Date.now()))),
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Appwrite-Project': config.projectId,
        'X-Appwrite-Key': functionKey,
        'X-Appwrite-Response-Format': '1.9.5',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let payload;
    try { payload = text ? JSON.parse(text) : undefined; } catch { payload = undefined; }
    if (!response.ok) {
      const failure = new Error(payload?.message || `Appwrite request failed (${response.status}).`);
      failure.status = response.status;
      throw failure;
    }
    return payload;
  };
}

async function optional(request, path) {
  try { return await request(path); } catch (error) {
    if (error.status === 404) return undefined;
    throw error;
  }
}

async function rows(request, table, queries = [], pageSize = 50) {
  const result = await request(fixedQuery(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${encodeURIComponent(table)}/rows`, [
    ...queries, limit(pageSize),
  ]));
  if (!Array.isArray(result?.rows) || result.rows.some(row => typeof row?.$id !== 'string' || !row.$id)) {
    throw new Error(`Could not verify ${table} rows.`);
  }
  return result.rows;
}

async function rowCount(request, table, queries = []) {
  const params = new URLSearchParams({ total: 'true' });
  [...queries, limit(1)].forEach(query => params.append('queries[]', query));
  const result = await request(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${encodeURIComponent(table)}/rows?${params}`);
  if (!Number.isSafeInteger(result?.total) || result.total < 0) throw new Error(`Could not verify ${table} count.`);
  return result.total;
}

async function findRow(request, table, queries, predicate, pageSize = 100) {
  let cursor;
  do {
    const page = await rows(request, table, [...queries, ...(cursor ? [cursorAfter(cursor)] : [])], pageSize);
    for (const row of page) {
      if (await predicate(row)) return row;
    }
    const nextCursor = page.length === pageSize ? page[page.length - 1].$id : undefined;
    if (nextCursor && nextCursor === cursor) throw new Error(`Could not advance ${table} inventory.`);
    cursor = nextCursor;
  } while (cursor);
  return undefined;
}

async function deleteRow(request, table, rowId) {
  try { await request(pathFor(table, rowId), 'DELETE'); } catch (error) {
    if (error.status !== 404) throw error;
  }
}

async function deleteFirstMatching(request, table, column, value) {
  const found = await rows(request, table, [equal(column, value)], 1);
  if (!found.length) return false;
  await deleteRow(request, table, found[0].$id);
  return true;
}

const readFor = userId => [`read("user:${userId}")`];
const deletedIdentity = (userId, key) => `deleted_${createHmac('sha256', key).update(userId).digest('hex').slice(0, 27)}`;
const scrubText = (text, hadAttachment) => {
  const value = String(text || '');
  const withoutMediaMarker = value.replace(/\s*\[roundup-media:[A-Za-z0-9_.,-]+\]/g, '').trim();
  const withoutReplyMarker = withoutMediaMarker.replace(/^\[roundup-reply:[A-Za-z0-9_.-]{1,64}\]\s*/, '');
  if (hadAttachment && (!withoutReplyMarker || withoutReplyMarker === '[video]' || /^Voice message\s*·\s*\d+s$/u.test(withoutReplyMarker))) {
    return 'Attachment removed';
  }
  return hadAttachment ? withoutMediaMarker : value;
};

function storageIdFromUrl(endpoint, url) {
  const prefix = `${endpoint}${filesPath}/`;
  if (!String(url || '').startsWith(prefix)) return undefined;
  const suffix = String(url).slice(prefix.length);
  if (!/^([^/]+)\/view(?:\?|$)/.test(suffix)) return undefined;
  try { return decodeURIComponent(suffix.split('/')[0]); } catch { return undefined; }
}

function exclusivelyOwnedFile(file, userId) {
  if (!Array.isArray(file?.$permissions)) throw new Error('File ownership could not be verified.');
  const writes = file.$permissions.filter(permission => /^(?:update|delete)\(/.test(String(permission)));
  const ownerWrites = [`delete("user:${userId}")`, `update("user:${userId}")`];
  if (!writes.some(permission => ownerWrites.includes(permission))) return false;
  if (writes.some(permission => !ownerWrites.includes(permission))) throw new Error('Shared file ownership requires review.');
  return true;
}

async function removeOwnedAttachment(request, config, userId, url) {
  const fileId = storageIdFromUrl(config.endpoint, url);
  // A non-Appwrite or malformed URL cannot be proven removed. Keep the
  // message retryable for operator review rather than silently orphaning it.
  if (!fileId) throw new Error('Attachment location requires ownership review.');
  const path = `${filesPath}/${encodeURIComponent(fileId)}`;
  const file = await optional(request, path);
  if (!file) return;
  if (!exclusivelyOwnedFile(file, userId)) {
    throw new Error('Attachment ownership could not be verified.');
  }
  try { await request(path, 'DELETE'); } catch (error) {
    if (error.status !== 404) throw error;
  }
}

async function removeMessageAttachments(request, config, userId, message) {
  const encoded = String(message.text || '').match(/\[roundup-media:([A-Za-z0-9_.,-]+)\]/)?.[1];
  let urls;
  if (encoded) {
    const parts = encoded.split(',');
    const ids = parts.map(part => part.match(/^([A-Za-z0-9_.-]{1,64})\.[iv]$/)?.[1]);
    if (ids.some(id => !id)) throw new Error('Attachment group requires ownership review.');
    urls = ids.map(id => `${config.endpoint}${filesPath}/${encodeURIComponent(id)}/view?project=${encodeURIComponent(config.projectId)}`);
  } else {
    if (String(message.text || '').includes('[roundup-media:')) throw new Error('Attachment group requires ownership review.');
    urls = [message.mediaUrl].filter(Boolean);
  }
  for (const url of urls) await removeOwnedAttachment(request, config, userId, url);
}

async function muxRequest(path, method = 'GET') {
  const tokenId = process.env.MUX_TOKEN_ID;
  const tokenSecret = process.env.MUX_TOKEN_SECRET;
  if (!tokenId || !tokenSecret) throw new Error('Mux cleanup credentials are unavailable.');
  const response = await fetch(`https://api.mux.com/video/v1${path}`, {
    method,
    headers: { Authorization: `Basic ${Buffer.from(`${tokenId}:${tokenSecret}`).toString('base64')}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = new Error(payload?.error?.messages?.[0] || `Mux request failed (${response.status}).`);
    failure.status = response.status;
    throw failure;
  }
  return payload.data;
}

async function removeMuxTracker(request, tracker, config, userId) {
  const callMux = async (path, method = 'GET') => {
    if (!process.env.ROUNDUP_MEDIA_FUNCTION_ID) return muxRequest(path, method);
    const execution = await request(`/functions/${encodeURIComponent(process.env.ROUNDUP_MEDIA_FUNCTION_ID)}/executions`, 'POST', {
      async: false,
      body: JSON.stringify({ action: 'account_deletion_mux', userId, trackerId: tracker.$id, path, method }),
      headers: { 'x-roundup-delete-token': config.deletionToken },
    });
    let result;
    try { result = JSON.parse(execution.responseBody || '{}'); } catch { throw new Error('Invalid media cleanup response.'); }
    if (execution.status !== 'completed' || execution.responseStatusCode >= 400 || result.error) {
      const failure = new Error('Media cleanup failed.');
      failure.status = result.status || execution.responseStatusCode;
      throw failure;
    }
    return result.data;
  };
  let assetId = tracker.assetId;
  let cancelledWithoutAsset = false;
  if (tracker.uploadId && !String(tracker.uploadId).startsWith('clip_')) {
    const uploadPath = `/uploads/${encodeURIComponent(tracker.uploadId)}`;
    let upload = await callMux(uploadPath).catch(error => {
      if (error.status === 404) return undefined;
      throw error;
    });
    if (upload?.status === 'waiting') {
      let conflict = false;
      const cancelled = await callMux(`${uploadPath}/cancel`, 'PUT').catch(error => {
        conflict = error.status === 409;
        if (![404, 409].includes(error.status)) throw error;
      });
      cancelledWithoutAsset = cancelled?.status === 'cancelled' && !cancelled.asset_id;
      // The upload may have created an asset just before cancellation. Query
      // its current state rather than guessing whether cleanup is complete.
      if (conflict) upload = await callMux(uploadPath).catch(error => {
        if (error.status === 404) return undefined;
        throw error;
      });
    }
    if (assetId && upload?.asset_id && assetId !== upload.asset_id) {
      throw new Error('Mux tracker and upload asset do not match.');
    }
    assetId ||= upload?.asset_id;
    cancelledWithoutAsset ||= upload?.status === 'cancelled' && !upload.asset_id;
  }
  // Without an asset ID, only a verified cancellation proves that this direct
  // upload cannot create an asset. Otherwise preserve the tracker for review.
  if (!assetId && !cancelledWithoutAsset) throw new Error('Mux asset identity requires review.');
  if (assetId) await callMux(`/assets/${encodeURIComponent(assetId)}`, 'DELETE').catch(error => {
    if (error.status !== 404) throw error;
  });
  await deleteRow(request, 'media_uploads', tracker.$id);
}

async function verifyRequest(request, userId) {
  const deletionRequest = await optional(request, pathFor('support_requests', requestIdFor(userId)));
  if (!deletionRequest || deletionRequest.category !== 'deletion' || deletionRequest.userId !== userId) {
    return undefined;
  }
  return deletionRequest;
}

async function setCheckpoint(request, userId, checkpoint) {
  await request(pathFor('support_requests', requestIdFor(userId)), 'PATCH', {
    data: { subject: checkpoint || 'Account deletion request', status: 'processing' },
  });
}

async function reconcilePost(request, postId) {
  const post = await optional(request, pathFor('posts', postId));
  if (!post) return;
  const byPost = [equal('postId', postId)];
  const [likeCount, dislikeCount, commentCount, viewCount, saveCount, shareCount] = await Promise.all([
    rowCount(request, 'post_reactions', [...byPost, equal('reaction', 'like')]),
    rowCount(request, 'post_reactions', [...byPost, equal('reaction', 'dislike')]),
    rowCount(request, 'comments', byPost),
    rowCount(request, 'post_views', [...byPost, notEqual('userId', post.authorId)]),
    rowCount(request, 'saved_posts', byPost),
    rowCount(request, 'post_shares', byPost),
  ]);
  await request(pathFor('posts', postId), 'PATCH', { data: { likeCount, dislikeCount, commentCount, viewCount, saveCount, shareCount } });
}

async function reconcileComment(request, commentId) {
  const comment = await optional(request, pathFor('comments', commentId));
  if (!comment) return;
  const byComment = [equal('commentId', commentId)];
  const [likeCount, dislikeCount] = await Promise.all([
    rowCount(request, 'comment_reactions', [...byComment, equal('reaction', 'like')]),
    rowCount(request, 'comment_reactions', [...byComment, equal('reaction', 'dislike')]),
  ]);
  await request(pathFor('comments', commentId), 'PATCH', { data: { likeCount, dislikeCount } });
}

async function reconcileCheckpoint(request, userId, checkpoint) {
  if (checkpoint.startsWith('recount-post:')) {
    await reconcilePost(request, checkpoint.slice('recount-post:'.length));
  } else if (checkpoint.startsWith('recount-comment:')) {
    await reconcileComment(request, checkpoint.slice('recount-comment:'.length));
  } else {
    return false;
  }
  await setCheckpoint(request, userId, '');
  return true;
}

async function verifyOwnedMuxAssets(request, userId, post) {
  const urls = [...new Set([post.mediaUrl, ...(Array.isArray(post.mediaUrls) ? post.mediaUrls : [])]
    .filter(url => /^https:\/\/stream\.mux\.com\/[A-Za-z0-9_-]+\.m3u8(?:\?|$)/.test(String(url || '')))
    .map(url => String(url).split('?')[0]))];
  for (const url of urls) {
    const tracker = await findRow(request, 'media_uploads', [equal('ownerId', userId)], row =>
      String(row.playbackUrl || '').split('?')[0] === url && Boolean(row.assetId || row.uploadId));
    if (!tracker) throw new Error('A video asset requires ownership review before deletion.');
  }
}

// One pass performs a bounded piece of work. Every phase selects by the
// original account ID; after success it stops matching, so retries resume.
async function processOne(request, config, userId, pseudonym, deletionRequest) {
  if (await reconcileCheckpoint(request, userId, String(deletionRequest.subject || ''))) {
    return 'metrics_reconciled';
  }
  if (deletionRequest.status !== 'processing') {
    await setCheckpoint(request, userId, '');
    return 'request_processing';
  }
  const userPath = `/users/${encodeURIComponent(userId)}`;
  const user = await optional(request, userPath);
  if (user && user.status !== false) {
    await request(`${userPath}/status`, 'PATCH', { status: false });
    await request(`${userPath}/sessions`, 'DELETE');
    return 'auth_disabled';
  }

  const ownPost = (await rows(request, 'posts', [equal('authorId', userId)], 1))[0];
  if (ownPost) {
    const postId = ownPost.$id;
    // Never erase the only record of a video whose Mux ownership is unknown.
    // Such legacy uploads must be reviewed before this destructive worker runs.
    await verifyOwnedMuxAssets(request, userId, ownPost);
    for (const table of ['comments', 'post_reactions', 'post_views', 'post_shares', 'saved_posts', '6aaf73a5002a552202b2']) {
      const child = (await rows(request, table, [equal('postId', postId)], 1))[0];
      if (!child) continue;
      if (table === 'comments' && await deleteFirstMatching(request, 'comment_reactions', 'commentId', child.$id)) {
        return 'post_comment_reactions';
      }
      await deleteRow(request, table, child.$id);
      return 'post_children';
    }
    for (const table of ['notifications', 'reports']) {
      if (await deleteFirstMatching(request, table, table === 'notifications' ? 'resourceId' : 'targetId', postId)) {
        return 'post_references';
      }
    }
    const sharedReference = await findRow(request, 'messages', [], row =>
      Boolean(row.mediaUrl) && String(row.text || '').includes(`[roundup-post:${postId}]`));
    if (sharedReference) {
      await request(pathFor('messages', sharedReference.$id), 'PATCH', { data: { mediaUrl: '' } });
      return 'shared_post_previews';
    }
    await deleteRow(request, 'posts', postId);
    return 'posts';
  }

  const ownComment = (await rows(request, 'comments', [equal('authorId', userId)], 1))[0];
  if (ownComment) {
    if (await deleteFirstMatching(request, 'comment_reactions', 'commentId', ownComment.$id)) return 'comment_reactions';
    await request(pathFor('comments', ownComment.$id), 'PATCH', {
      data: { authorId: pseudonym, text: 'Deleted', likeCount: 0, dislikeCount: 0, likedByAuthor: false },
      permissions: (ownComment.$permissions || []).filter(permission => !permission.includes(`user:${userId}`)),
    });
    return 'comment_tombstones';
  }

  // These rows have no recipient-owned content to preserve. Process just one
  // row per execution to stay safely below the Function timeout on large
  // accounts; the operator repeats until the response says complete.
  const userRelations = [
    ['comment_reactions', 'userId'], ['post_reactions', 'userId'], ['post_views', 'userId'],
    ['saved_posts', 'userId'], ['post_shares', 'userId'], ['6aaf73a5002a552202b2', 'userId'],
    ['follows', 'followerId'], ['follows', 'followingId'],
    ['follow_requests', 'requesterId'], ['follow_requests', 'recipientId'],
    ['blocks', 'blockerId'], ['blocks', 'blockedUserId'],
    ['notifications', 'recipientId'], ['notifications', 'actorId'],
    ['nearby_alert_state', 'moverId'], ['nearby_alert_state', 'recipientId'],
    ['message_reactions', 'userId'], ['message_reads', 'userId'], ['typing_status', 'userId'],
    ['push_tokens', 'userId'], ['user_settings', 'userId'],
    ['reports', 'reporterId'], ['reports', 'targetId'], ['rate_limits', 'userId'],
  ];
  for (const [table, column] of userRelations) {
    const found = (await rows(request, table, [equal(column, userId)], 1))[0];
    if (!found) continue;
    const checkpoint = table === 'comment_reactions' ? `recount-comment:${found.commentId}`
      : ['post_reactions', 'post_views', 'post_shares', 'saved_posts'].includes(table) ? `recount-post:${found.postId}` : '';
    if (checkpoint) await setCheckpoint(request, userId, checkpoint);
    await deleteRow(request, table, found.$id);
    if (checkpoint) {
      await reconcileCheckpoint(request, userId, checkpoint);
    }
    return `${table}.${column}`;
  }

  for (const column of ['participantA', 'participantB']) {
    const room = (await rows(request, 'conversations', [equal(column, userId)], 1))[0];
    if (!room) continue;
    const peerId = room.participantA === userId ? room.participantB : room.participantA;
    if (!peerId || peerId === userId || String(peerId).startsWith('deleted_')) {
      // If both participants are deleted, nobody should retain this room.
      const oldMessage = (await rows(request, 'messages', [equal('roomId', room.$id)], 1))[0];
      if (oldMessage) {
        if (await deleteFirstMatching(request, 'message_reads', 'messageId', oldMessage.$id) ||
            await deleteFirstMatching(request, 'message_reactions', 'messageId', oldMessage.$id)) {
          return 'unowned_conversation_metadata';
        }
        if (oldMessage.senderId === userId && oldMessage.mediaUrl &&
            !String(oldMessage.text || '').includes('[roundup-post:')) {
          await removeMessageAttachments(request, config, userId, oldMessage);
        }
        await deleteRow(request, 'messages', oldMessage.$id);
        return 'unowned_conversation_messages';
      }
      for (const table of ['message_reactions', 'typing_status']) {
        const related = (await rows(request, table, [equal('roomId', room.$id)], 1))[0];
        if (related) {
          await deleteRow(request, table, related.$id);
          return 'unowned_conversation_metadata';
        }
      }
      await deleteRow(request, 'conversations', room.$id);
      return 'unowned_conversation';
    }
    const message = await findRow(request, 'messages', [equal('roomId', room.$id)], async row => {
      if (row.senderId === userId || (row.$permissions || []).some(permission => permission.includes(`user:${userId}`))) {
        return true;
      }
      const reads = await rows(request, 'message_reads', [equal('messageId', row.$id)], 100);
      return reads.some(read => (read.$permissions || []).some(permission => permission.includes(`user:${userId}`)));
    });
    if (message) {
      const read = (await rows(request, 'message_reads', [equal('messageId', message.$id)], 100))
        .find(row => (row.$permissions || []).some(permission => permission.includes(`user:${userId}`)));
      if (read) {
        if (read.userId === userId) await deleteRow(request, 'message_reads', read.$id);
        else await request(pathFor('message_reads', read.$id), 'PATCH', { permissions: readFor(peerId) });
        return 'message_read_receipts';
      }
      const ownMessage = message.senderId === userId;
      const sharedPost = ownMessage && /\[roundup-post:[A-Za-z0-9_-]+\]/.test(String(message.text || ''));
      const attachment = ownMessage && message.mediaUrl && !sharedPost;
      if (attachment) await removeMessageAttachments(request, config, userId, message);
      await request(pathFor('messages', message.$id), 'PATCH', {
        data: {
          ...(ownMessage ? { senderId: pseudonym } : {}),
          ...(attachment ? { mediaUrl: '', text: scrubText(message.text, true) } : {}),
          ...(sharedPost && message.mediaUrl ? { mediaUrl: '' } : {}),
        },
        permissions: readFor(peerId),
      });
      return 'messages_anonymized';
    }
    for (const table of ['message_reactions', 'typing_status']) {
      const related = await findRow(request, table, [equal('roomId', room.$id)], row =>
        (row.$permissions || []).some(permission => permission.includes(`user:${userId}`)));
      if (!related) continue;
      if (table === 'typing_status' || related.userId === userId) await deleteRow(request, table, related.$id);
      else await request(pathFor(table, related.$id), 'PATCH', { permissions: readFor(peerId) });
      return 'conversation_metadata';
    }
    await request(pathFor('conversations', room.$id), 'PATCH', {
      data: {
        [column]: pseudonym,
        ...(room.lastSenderId === userId ? { lastSenderId: pseudonym } : {}),
      },
      permissions: readFor(peerId),
    });
    return 'conversations_anonymized';
  }

  const orphanMessage = (await rows(request, 'messages', [equal('senderId', userId)], 1))[0];
  if (orphanMessage) throw new Error('A message has no matching conversation; review before deletion.');
  const tracker = (await rows(request, 'media_uploads', [equal('ownerId', userId)], 1))[0];
  if (tracker) {
    await removeMuxTracker(request, tracker, config, userId);
    return 'mux_assets';
  }

  let cursor;
  do {
    const listing = await request(fixedQuery(filesPath, [limit(100), ...(cursor ? [cursorAfter(cursor)] : [])]));
    if (!Array.isArray(listing?.files) || listing.files.some(file => typeof file?.$id !== 'string' || !file.$id)) {
      throw new Error('Could not verify storage file inventory.');
    }
    const files = listing.files;
    const owned = files.find(file => exclusivelyOwnedFile(file, userId));
    if (owned) {
      await request(`${filesPath}/${encodeURIComponent(owned.$id)}`, 'DELETE');
      return 'storage_files';
    }
    const nextCursor = files.length === 100 ? files[files.length - 1].$id : undefined;
    if (nextCursor && nextCursor === cursor) throw new Error('Could not advance storage file inventory.');
    cursor = nextCursor;
  } while (cursor);

  for (const table of ['nearby_presence', 'profiles']) {
    const existing = await optional(request, pathFor(table, userId));
    if (existing) {
      await deleteRow(request, table, userId);
      return table;
    }
  }
  const otherSupport = (await rows(request, 'support_requests', [equal('userId', userId)], 50))
    .find(row => row.$id !== requestIdFor(userId));
  if (otherSupport) {
    await deleteRow(request, 'support_requests', otherSupport.$id);
    return 'support_requests';
  }

  // Auth is last: until then the request remains verifiable and an interrupted
  // execution can be resumed. The private receipt stores only the keyed
  // pseudonym, never the deleted email, username, or original Appwrite ID.
  if (user) await request(userPath, 'DELETE');
  try {
    await request(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${receiptsTable}/rows`, 'POST', {
      rowId: pseudonym,
      data: { completedAt: new Date().toISOString(), status: 'complete' },
      permissions: [],
    });
  } catch (cause) {
    if (cause.status !== 409) throw cause;
  }
  await deleteRow(request, 'support_requests', requestIdFor(userId));
  return 'complete';
}

export default async ({ req, res, error }) => {
  try {
    const config = configuration();
    const eventName = String(req.headers['x-appwrite-event'] || '');
    const eventPayload = req.bodyJson ?? JSON.parse(req.bodyText || '{}');
    const queueEvent = req.headers['x-appwrite-trigger'] === 'event'
      && new RegExp(`^databases\\.${databaseId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.tables\\.support_requests\\.rows\\.[^.]+\\.(create|update)$`).test(eventName);
    if (queueEvent) {
      if (req.headers['x-appwrite-user-id'] || eventPayload.category !== 'deletion' || eventPayload.status !== 'queued'
        || eventPayload.$id !== requestIdFor(String(eventPayload.userId || ''))) {
        return res.json({ skipped: true });
      }
      return await processQueuedDeletion(req, res, config, String(eventPayload.userId));
    }
    if ((req.headers['x-appwrite-user-id'] && eventPayload.action !== 'plan') || !secretMatches(
      req.headers['x-roundup-delete-token'], config.deletionToken,
    )) return res.json({ error: 'Operator-only execution.' }, 403);
    const payload = req.bodyJson ?? JSON.parse(req.bodyText || '{}');
    const userId = String(payload.userId || '');
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,35}$/.test(userId)) {
      return res.json({ error: 'A valid user ID is required.' }, 400);
    }
    const request = client(config, req.headers['x-appwrite-key']);
    // Require the private receipt table before disabling any account; a
    // missing schema must fail closed, not start an unrecordable purge.
    await request(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${receiptsTable}`);
    const pseudonym = deletedIdentity(userId, config.pseudonymKey);
    const deletionRequest = await verifyRequest(request, userId);
    if (!deletionRequest) {
      const receipt = await optional(request, pathFor(receiptsTable, pseudonym));
      if (receipt?.status === 'complete') return res.json({ complete: true, phase: 'complete' });
      return res.json({ error: 'No matching verified deletion request exists.' }, 409);
    }
    if (payload.action === 'plan') {
      const user = await optional(request, `/users/${encodeURIComponent(userId)}`);
      return res.json({ verified: true, authUserExists: Boolean(user), destructive: false });
    }
    if (payload.action !== 'execute' || payload.confirmUserId !== userId) {
      return res.json({ error: 'Explicit account ID confirmation is required.' }, 400);
    }
    const phase = await processOne(request, config, userId, pseudonym, deletionRequest);
    return res.json({ phase, complete: phase === 'complete' });
  } catch (cause) {
    // Appwrite/Mux error messages may contain account data. Log only a code.
    const status = Number(cause?.status);
    error(`Account deletion worker failed (${Number.isInteger(status) ? status : 'internal'}).`);
    return res.json({ error: 'Deletion stopped safely. Review Function logs and retry.' }, 500);
  }
};

async function processQueuedDeletion(req, res, config, userId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,35}$/.test(userId)) return res.json({ skipped: true });
  const request = client(config, req.headers['x-appwrite-key']);
  await request(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${receiptsTable}`);
  const deletionRequest = await verifyRequest(request, userId);
  // An old, manually submitted "open" request is never silently enrolled.
  if (!deletionRequest || deletionRequest.status !== 'queued') return res.json({ skipped: true });
  const pseudonym = deletedIdentity(userId, config.pseudonymKey);
  const lockId = `lock_${pseudonym.slice(-27)}`;
  try {
    await request(`/tablesdb/${encodeURIComponent(databaseId)}/tables/${receiptsTable}/rows`, 'POST', {
      rowId: lockId, data: { completedAt: new Date().toISOString(), status: 'working' }, permissions: [],
    });
  } catch (cause) {
    if (cause.status === 409) return res.json({ busy: true });
    throw cause;
  }
  let phase;
  let failure;
  const startedAt = Date.now();
  const boundedRequest = client({ ...config, deadline: startedAt + 35000 }, req.headers['x-appwrite-key']);
  try {
    let current = await verifyRequest(boundedRequest, userId);
    if (current?.status !== 'queued') return res.json({ skipped: true });
    // Multiple bounded phases per invocation; every phase is resumable and
    // selects only data belonging to this verified account.
    do {
      phase = await processOne(boundedRequest, config, userId, pseudonym, current);
      if (phase === 'complete') break;
      current = await verifyRequest(boundedRequest, userId);
      if (!current) throw new Error('Deletion checkpoint disappeared.');
    } while (Date.now() - startedAt < 15000);
  } catch (cause) {
    failure = cause;
  } finally {
    await deleteRow(request, receiptsTable, lockId);
  }
  if (phase === 'complete' && !failure) return res.json({ complete: true });
  const current = await verifyRequest(request, userId);
  if (!current) throw new Error('Deletion checkpoint is unavailable.');
  let attempts = 0;
  try { attempts = Number(JSON.parse(current.message || '{}').attempts) || 0; } catch { /* legacy request */ }
  if (failure) attempts += 1;
  // Requeue only after releasing the lease, otherwise the new event can race
  // the previous execution and be lost. Persistent errors remain visible.
  const status = attempts >= 3 ? 'needs_review' : 'queued';
  await request(pathFor('support_requests', requestIdFor(userId)), 'PATCH', {
    data: { status, message: JSON.stringify({ attempts, kind: 'automatic_deletion' }) },
  });
  return res.json({ complete: false, status });
}
