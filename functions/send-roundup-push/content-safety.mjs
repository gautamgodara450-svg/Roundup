import { createHash, randomUUID } from 'node:crypto';

export const moderationEnforced = () => process.env.CONTENT_MODERATION_ENFORCED === 'true';
export function moderationFingerprint(post) {
  const urls = post.mediaUrls?.length ? post.mediaUrls : [post.mediaUrl].filter(Boolean);
  return createHash('sha256').update(JSON.stringify([
    urls.map(url => String(url).split('?')[0]), post.mediaTypes || urls.map(() => post.mediaType),
    post.caption || '', post.videoOverlayText || '',
  ])).digest('hex');
}
export function mayShowContent(post, review, showMatureContent, enforced = moderationEnforced()) {
  if (!review || review.fingerprint !== moderationFingerprint(post)) return !enforced;
  if (review.rating === 'general') return true;
  if (review.rating === 'mature') return showMatureContent === true;
  return false; // blocked, uncertain review, pending, or malformed verdicts never become safe.
}

export async function ownContentPreferences(req, changes) {
  const jwt = req.headers['x-appwrite-user-jwt'];
  if (!req.headers['x-appwrite-user-id'] || !jwt) throw new Error('An authenticated session is required.');
  const headers = { 'X-Appwrite-Project': process.env.APPWRITE_PROJECT_ID, 'X-Appwrite-JWT': jwt, 'Content-Type': 'application/json' };
  const endpoint = `${process.env.APPWRITE_ENDPOINT}/account/prefs`;
  const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Content preferences could not be verified.');
  const prefs = await response.json();
  if (changes === undefined) return prefs;
  if (typeof changes !== 'boolean') throw new Error('Invalid content preference.');
  const updated = await fetch(endpoint, {
    method: 'PATCH', headers, body: JSON.stringify({ prefs: { ...prefs, roundupSafety: { showMatureContent: changes } } }),
    signal: AbortSignal.timeout(10000),
  });
  if (!updated.ok) throw new Error('Content preference could not be saved.');
  return updated.json();
}

export function createContentSafety({ request, rowsPath, collectRows, databaseId, tableId }) {
  const environment = req => [process.env.APPWRITE_ENDPOINT, process.env.APPWRITE_PROJECT_ID, req.headers['x-appwrite-key']];
  async function filterPosts(posts, req, preferences) {
    if (!posts.length) return posts;
    const prefs = preferences || await ownContentPreferences(req);
    const args = environment(req);
    const byId = new Map();
    for (let offset = 0; offset < posts.length; offset += 100) {
      const ids = posts.slice(offset, offset + 100).map(post => post.$id);
      const result = await request(...args, rowsPath(tableId, [`equal("$id",${JSON.stringify(ids)})`, `limit(${ids.length})`]));
      (result.rows || []).forEach(row => byId.set(row.$id, row));
    }
    return posts.filter(post => mayShowContent(post, byId.get(post.$id), prefs.roundupSafety?.showMatureContent === true));
  }
  async function filterAction({ req, res }) {
    const viewer = req.headers['x-appwrite-user-id'];
    if (!viewer || !req.headers['x-appwrite-user-jwt']) return res.json({ error: 'Authentication is required.' }, 401);
    const body = req.bodyJson || JSON.parse(req.bodyText || '{}');
    const ids = Array.isArray(body.postIds) ? [...new Set(body.postIds)] : [];
    if (!Array.isArray(body.postIds) || ids.length > 100 || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
      return res.json({ error: 'Invalid post list.' }, 400);
    }
    if (!ids.length) return res.json({ allowedPostIds: [] });
    const args = environment(req);
    const [result, outgoing, incoming, follows] = await Promise.all([
      request(...args, rowsPath('posts', [`equal("$id",${JSON.stringify(ids)})`, `limit(${ids.length})`])),
      collectRows(...args, 'blocks', [`equal("blockerId",${JSON.stringify([viewer])})`]),
      collectRows(...args, 'blocks', [`equal("blockedUserId",${JSON.stringify([viewer])})`]),
      collectRows(...args, 'follows', [`equal("followerId",${JSON.stringify([viewer])})`]),
    ]);
    const blocked = new Set([...outgoing.map(row => row.blockedUserId), ...incoming.map(row => row.blockerId)]);
    const following = new Set(follows.map(row => row.followingId));
    const accessible = (result.rows || []).filter(post => !blocked.has(post.authorId) &&
      (post.authorId === viewer || post.visibility === 'public' || (post.visibility === 'followers' && following.has(post.authorId))));
    const safe = await filterPosts(accessible, req);
    return res.json({ allowedPostIds: safe.map(post => post.$id) });
  }
  async function requireScan(post, req, videoUrl, force = false) {
    if (!moderationEnforced() && !force) return true;
    const workerId = process.env.APPWRITE_MODERATION_FUNCTION_ID || 'send_roundup_push';
    const secret = process.env.ROUNDUP_MODERATION_TOKEN;
    if (!workerId || !secret) throw new Error('Content scanning is unavailable. Your post has not been published.');
    const urls = post.mediaUrls?.length ? post.mediaUrls : [post.mediaUrl].filter(Boolean);
    const types = post.mediaTypes?.length === urls.length ? post.mediaTypes : urls.map(() => post.mediaType);
    const items = urls.map((url, index) => ({
      identity: String(url).split('?')[0], type: types[index],
      url: ['video', 'video_landscape'].includes(types[index]) ? videoUrl(url) : url,
    }));
    const args = environment(req);
    const fingerprint = moderationFingerprint(post);
    const base = `/tablesdb/${databaseId}/tables/${tableId}/rows`;
    const rowPath = `${base}/${encodeURIComponent(post.$id)}`;
    let existing;
    try { existing = await request(...args, rowPath); } catch (cause) { if (cause.status !== 404) throw cause; }
    if (existing?.fingerprint === fingerprint) {
      if (['general', 'mature'].includes(existing.rating)) return true;
      if (['blocked', 'review'].includes(existing.rating)) throw new Error('This post needs content review and has not been published.');
      if (Date.parse(existing.leaseUntil || '') > Date.now()) return false;
    }
    const scanId = randomUUID();
    const data = { fingerprint, scanId, rating: 'pending', leaseUntil: new Date(Date.now() + 150000).toISOString(),
      results: existing?.fingerprint === fingerprint ? (existing.results || '[]') : '[]', modelVersion: 'nsfwjs-mobilenetv2-local-v1' };
    try {
      await request(...args, existing ? rowPath : base, { method: existing ? 'PATCH' : 'POST',
        body: existing ? { data } : { rowId: post.$id, data, permissions: [] } });
    } catch (cause) { if (cause.status === 409) return false; throw cause; }
    try {
      await request(...args, `/functions/${encodeURIComponent(workerId)}/executions`, {
        method: 'POST', body: { async: true, body: JSON.stringify({ action: 'moderate_content', token: secret, scanId, postId: post.$id,
          fingerprint, caption: post.caption || '', items }) },
      });
    } catch {
      await request(...args, rowPath, { method: 'PATCH', body: { data: { leaseUntil: new Date().toISOString() } } }).catch(() => undefined);
      throw new Error('Content scanning is unavailable. Your post has not been published.');
    }
    return false;
  }
  // No raw key or token is returned by either API.
  return { filterPosts, filterAction, requireScan, databaseId };
}
