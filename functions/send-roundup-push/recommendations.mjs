/* Backend-only, bounded multi-source recommendations. No client-supplied viewer IDs or scores. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const editorial = JSON.parse(readFileSync(new URL('./editorial-topics.json', import.meta.url), 'utf8'));
export const TOPICS = Object.freeze({
  news: /\b(news|headline|breaking|journalism|reporter)\b|समाचार|खबर/iu,
  public_affairs: /\b(parliament|election|constitution|government|policy|politics|supreme court)\b|सरकार|चुनाव|संसद/iu,
  science: /\b(science|space|nasa|physics|biology|planet|research|scientist)\b|विज्ञान|अंतरिक्ष/iu,
  technology: /\b(technology|software|coding|computer|robot|artificial intelligence|tech)\b/iu,
  facts: /\b(fact|did you know|do you know|explained|explanation|why does)\b/iu,
  humour: /\b(meme|joke|funny|humour|humor|comedy|lol)\b|मजाक|चुटकुला/iu,
  culture: /\b(history|art|music|movie|film|book|literature|quote|poetry)\b|कविता|इतिहास/iu,
  sports: /\b(sport|cricket|football|tennis|olympic|hockey|basketball)\b|क्रिकेट/iu,
  food: /\b(food|recipe|cooking|restaurant|biryani|pizza)\b|खाना/iu,
  nature: /\b(nature|wildlife|animal|climate|environment|ocean)\b|पर्यावरण/iu,
  lifestyle: /\b(travel|fitness|fashion|photography|workout|lifestyle)\b/iu,
  economy: /\b(economy|finance|business|market|inflation|budget)\b|अर्थव्यवस्था/iu,
  education: /\b(education|school|university|student|learning)\b|शिक्षा/iu,
  community: /\b(community|neighbourhood|neighborhood|volunteer)\b/iu,
  transport: /\b(transport|railway|train|metro|traffic)\b/iu,
});

// Content labels, never sensitive demographic/political beliefs about a person.
// Textless unknown media stays unclassified: this is not an OCR/vision model.
export function classifyPost(post) {
  const curated = editorial[post.$id];
  // Metadata is bound to the actual imported media; editing/replacing it invalidates labels.
  if (curated && curated.mediaUrl === post.mediaUrl) return curated.topics;
  const text = String(post.caption || '').slice(0, 10000);
  const topics = Object.entries(TOPICS).filter(([, pattern]) => pattern.test(text)).map(([topic]) => topic);
  const hashtags = [...text.matchAll(/#([\p{L}\p{N}_]{2,40})/gu)].map(match => `tag:${match[1].toLowerCase()}`);
  return [...new Set([...topics, ...hashtags])].slice(0, 12);
}

const count = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const age = (row, now) => Math.max(0, (now - (Date.parse(row.$updatedAt || row.$createdAt || '') || now - 30 * 86400000)) / 86400000);
const add = (map, key, value) => { if (key) map.set(key, (map.get(key) || 0) + value); };
const bounded = value => Math.max(-12, Math.min(12, value));
export function buildInterests(history, posts, preferences, now = Date.now()) {
  const byId = new Map(posts.map(post => [post.$id, post]));
  const authors = new Map();
  const topics = new Map();
  const seen = new Set(history.views.map(row => row.postId));
  const disliked = new Set(history.reactions.filter(row => row.reaction === 'dislike').map(row => row.postId));
  const events = [
    ...history.reactions.map(row => ({ ...row, weight: row.reaction === 'like' ? 3 : -7 })),
    ...history.saves.map(row => ({ ...row, weight: 6 })),
    ...history.shares.map(row => ({ ...row, weight: 5 })),
    // Comments and views alone are ambiguous; don't infer that disagreement is interest.
    ...history.views.map(row => ({ ...row, weight: 0.15 })),
    ...(preferences.notInterestedPostIds || []).map(postId => ({ postId, weight: -10 })),
  ];
  for (const event of events) {
    const post = byId.get(event.postId);
    if (!post || post.authorId === history.viewerId) continue;
    const weight = event.weight / (1 + age(event, now) / 14);
    add(authors, post.authorId, weight * 0.4);
    classifyPost(post).forEach(topic => add(topics, topic, weight));
  }
  return { authors, topics, seen, disliked };
}

function variation(id, seed) {
  return createHash('sha256').update(`${seed}:${id}`).digest().readUInt32BE(0) / 0xffffffff;
}

export function rankContent(posts, { viewerId, following, blocked, hidden, interests, mutual, nearby, surface, seed, now = Date.now() }) {
  const scored = posts.filter(post => post.visibility === 'public' && post.authorId &&
    !blocked.has(post.authorId) && !hidden.has(post.$id) && !interests.disliked.has(post.$id))
    .map(post => {
      const labels = classifyPost(post);
      const topicAffinity = labels.length ? labels.reduce((sum, topic) => sum + bounded(interests.topics.get(topic) || 0), 0) / Math.sqrt(labels.length) : 0;
      const quality = Math.log1p(count(post.likeCount) + 2 * count(post.commentCount) +
        4 * count(post.saveCount) + 3 * count(post.shareCount) + 0.03 * count(post.viewCount));
      const popularity = quality / (1 + age({ $createdAt: post.$createdAt }, now) / 7);
      const score = 2 * topicAffinity + bounded(interests.authors.get(post.authorId) || 0) +
        (following.has(post.authorId) ? (surface === 'discover' ? 1 : 5) : 0) +
        Math.min(3, mutual.get(post.authorId) || 0) + (nearby.has(post.authorId) ? 1 : 0) +
        6 / (1 + age({ $createdAt: post.$createdAt }, now)) + popularity +
        (interests.seen.has(post.$id) ? -8 : 4) + variation(post.$id, seed) * 2;
      return { post, labels, score };
    }).sort((a, b) => b.score - a.score || a.post.$id.localeCompare(b.post.$id));
  // Exploration slot every fifth item and creator/topic diversity prevent an interest bubble.
  const result = [];
  while (scored.length) {
    const previous = result[result.length - 1];
    const explore = result.length % 5 === 4;
    const index = scored.findIndex(item => (!previous || item.post.authorId !== previous.post.authorId) &&
      (!explore || !item.labels.some(topic => (interests.topics.get(topic) || 0) > 2)) &&
      (!previous?.labels.length || !item.labels.length || item.labels[0] !== previous.labels[0]));
    result.push(scored.splice(index < 0 ? 0 : index, 1)[0]);
  }
  return result.map(item => item.post);
}

export function rankPeople(profiles, { viewerId, following, blocked, mutual, incoming, nearby, interests, now = Date.now() }) {
  return profiles.filter(profile => profile.$id !== viewerId && !following.has(profile.$id) && !blocked.has(profile.$id))
    .map(profile => ({ profile, score: 6 * Math.log1p(mutual.get(profile.$id) || 0) +
      (incoming.has(profile.$id) ? 4 : 0) + (nearby.has(profile.$id) ? 2 : 0) +
      bounded(interests.authors.get(profile.$id) || 0) + 1 / (1 + age(profile, now)) }))
    .sort((a, b) => b.score - a.score || a.profile.$id.localeCompare(b.profile.$id))
    // Only public identity, no coordinates, private graph edges, or inferred interest scores.
    .map(({ profile }) => ({ $id: profile.$id, name: profile.name || '', username: profile.username || '', avatarUrl: profile.avatarUrl || '' }));
}

const equal = (field, values) => `equal(${JSON.stringify(field)},${JSON.stringify(values)})`;
const unique = rows => [...new Map(rows.map(row => [row.$id, row])).values()];
const chunks = values => Array.from({ length: Math.ceil(values.length / 50) }, (_, index) => values.slice(index * 50, index * 50 + 50));
const PUBLIC_POST_FIELDS = ['$id', '$createdAt', '$updatedAt', 'authorId', 'caption', 'commentCount', 'dislikeCount',
  'locationName', 'mediaUrl', 'mediaUrls', 'mediaType', 'mediaTypes', 'likeCount', 'playbackRate',
  'playbackThumbnailUrl', 'playbackThumbnailUrls', 'playbackUrls', 'saveCount', 'thumbnailUrl',
  'videoMuted', 'videoOverlayText', 'viewCount', 'shareCount', 'visibility', 'interactionSettings',
  'pinnedCommentId', 'pinnedCommentIds'];
const readCache = new Map();
export function invalidateRecommendationCache() { readCache.clear(); }

export function createRecommendationHandler({ request, rowsPath, collectRows, rateLimit, readPreferences, filterContent = async rows => rows }) {
  return async function recommend({ req, res }) {
    const viewerId = String(req.headers['x-appwrite-user-id'] || '');
    if (!viewerId || !req.headers['x-appwrite-user-jwt']) return res.json({ error: 'Authentication is required.' }, 401);
    const endpoint = process.env.APPWRITE_ENDPOINT;
    const project = process.env.APPWRITE_PROJECT_ID;
    const key = req.headers['x-appwrite-key'];
    if (!endpoint || !project || !key) return res.json({ error: 'Function configuration is incomplete.' }, 500);
    if (!(await rateLimit(endpoint, project, key, viewerId, 'recommendations', 90, 60000))) {
      return res.json({ error: 'Please retry shortly.' }, 429);
    }
    const input = req.bodyJson || JSON.parse(req.bodyText || '{}');
    const surface = input.action === 'recommend_people' ? 'people' : ['home', 'discover', 'vids'].includes(input.surface) ? input.surface : 'home';
    const read = async (table, queries = [], limit = 100, cacheable = false) => {
      const cacheKey = JSON.stringify([endpoint, project, viewerId, table, queries, limit]);
      const cached = cacheable ? readCache.get(cacheKey) : undefined;
      if (cached?.expires > Date.now()) return cached.promise;
      const promise = request(endpoint, project, key, rowsPath(table, [...queries, `limit(${limit})`])).then(result => result.rows || []);
      if (cacheable) {
        readCache.set(cacheKey, { expires: Date.now() + 15000, promise });
        if (readCache.size > 200) readCache.delete(readCache.keys().next().value);
        promise.catch(() => { if (readCache.get(cacheKey)?.promise === promise) readCache.delete(cacheKey); });
      }
      return promise;
    };
    const all = (table, filters) => collectRows(endpoint, project, key, table, filters);
    const own = field => equal(field, [viewerId]);
    // Safety reads must succeed. Never degrade into an unfiltered admin query on failure.
    const [outgoing, incomingRows, blockedOut, blockedIn, accountPrefs, reactions, saves, shares, views] = await Promise.all([
      all('follows', [own('followerId')]), all('follows', [own('followingId')]),
      all('blocks', [own('blockerId')]), all('blocks', [own('blockedUserId')]),
      readPreferences(req),
      read('post_reactions', [own('userId'), 'orderDesc("$updatedAt")']),
      read('saved_posts', [own('userId'), 'orderDesc("$createdAt")']),
      read('post_shares', [own('userId'), 'orderDesc("$createdAt")']),
      read('post_views', [own('userId'), 'orderDesc("$createdAt")'], 100, true),
    ]);
    const blocked = new Set([...blockedOut.map(row => row.blockedUserId), ...blockedIn.map(row => row.blockerId)]);
    const following = new Set(outgoing.map(row => row.followingId).filter(id => !blocked.has(id)));
    const incoming = new Set(incomingRows.map(row => row.followerId).filter(id => !blocked.has(id)));
    const prefs = accountPrefs.roundupFeed || {};
    const hidden = new Set(prefs.hiddenPostIds || []);
    const feedbackIds = [...new Set([...(prefs.notInterestedPostIds || []), ...reactions.map(row => row.postId),
      ...saves.map(row => row.postId), ...shares.map(row => row.postId), ...views.map(row => row.postId)])].filter(Boolean).slice(0, 300);
    const historyPosts = (await Promise.all(chunks(feedbackIds).map(ids => read('posts', [equal('$id', ids)], ids.length, true)))).flat();
    const visibleHistory = await filterContent(historyPosts.filter(post => !blocked.has(post.authorId) &&
      (post.visibility === 'public' || post.authorId === viewerId ||
        (post.visibility === 'followers' && following.has(post.authorId)))), req, accountPrefs);
    const interests = buildInterests({ viewerId, reactions, saves, shares, views }, visibleHistory, prefs);
    // Two-hop graph sampled from at most 30 seeds. This is not an all-users graph scan.
    const seeds = [...following].slice(0, 30);
    const edges = seeds.length ? await read('follows', [equal('followerId', seeds)], 100) : [];
    const mutualSources = new Map();
    edges.forEach(edge => {
      if (blocked.has(edge.followingId) || blocked.has(edge.followerId)) return;
      const sources = mutualSources.get(edge.followingId) || new Set();
      sources.add(edge.followerId);
      mutualSources.set(edge.followingId, sources);
    });
    const mutual = new Map([...mutualSources].map(([id, sources]) => [id, sources.size]));
    const nearby = new Set();
    // Geo is optional: no permission prompt, no hidden user's location used, no coordinates returned.
    try {
      const ownSettings = await read('user_settings', [own('userId')], 1);
      if (ownSettings[0]?.showLocation === true) {
      const origin = await read('nearby_presence', [equal('$id', [viewerId])], 1);
      const point = origin[0];
      const fresh = row => row && Date.now() - Date.parse(row.lastSeenAt || row.$updatedAt || '') < 600000;
      if (fresh(point) && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)) {
        const delta = 0.01;
        const longitudeDelta = delta / Math.max(0.01, Math.cos(point.latitude * Math.PI / 180));
        const locations = await read('nearby_presence', [
          `greaterThan("latitude",${point.latitude - delta})`, `lessThan("latitude",${point.latitude + delta})`,
          `greaterThan("longitude",${point.longitude - longitudeDelta})`, `lessThan("longitude",${point.longitude + longitudeDelta})`,
        ]);
        const ids = locations.filter(row => fresh(row) && !blocked.has(row.$id)).map(row => row.$id);
        if (ids.length) (await read('user_settings', [equal('userId', ids), 'equal("showLocation",[true])']))
          .forEach(row => nearby.add(row.userId));
      }
      }
    } catch { /* Optional geo lookup failure means no geo boost, never relaxed safety. */ }
    const context = { viewerId, following, blocked, hidden, interests, mutual, incoming, nearby, surface };
    let cursor;
    if (input.cursor) {
      try {
        if (typeof input.cursor !== 'string' || input.cursor.length > 100000) throw new Error('Invalid cursor');
        cursor = JSON.parse(Buffer.from(String(input.cursor), 'base64url').toString());
        if (cursor.v !== 1 || cursor.owner !== viewerId || cursor.surface !== surface ||
            !Number.isFinite(cursor.expires) || cursor.expires < Date.now() || !Array.isArray(cursor.ids) || cursor.ids.length > 200 ||
            cursor.ids.some(id => typeof id !== 'string' || id.length > 64) ||
            !Number.isInteger(cursor.offset) || cursor.offset < 0 || cursor.offset > cursor.ids.length ||
            !Array.isArray(cursor.served) || cursor.served.length > 1000 ||
            cursor.served.some(id => typeof id !== 'string' || id.length > 64) ||
            (cursor.after && (typeof cursor.after !== 'string' || cursor.after.length > 64))) throw new Error('Invalid cursor');
      } catch { return res.json({ error: 'Recommendation cursor expired. Refresh this list.' }, 400); }
    }
    let pool;
    let after = cursor?.after;
    const served = new Set(cursor?.served || []);
    if (cursor && cursor.offset < cursor.ids.length) {
      const ids = cursor.ids.slice(cursor.offset);
      const rows = (await Promise.all(chunks(ids).map(batch => read(surface === 'people' ? 'profiles' : 'posts', [equal('$id', batch)], batch.length)))).flat();
      const byId = new Map(rows.map(row => [row.$id, row]));
      pool = ids.map(id => byId.get(id)).filter(Boolean);
    } else if (surface === 'people') {
      const targetIds = [...new Set([...mutual.keys(), ...incoming, ...nearby,
        ...[...interests.authors].filter(([, score]) => score > 0).map(([id]) => id)])].slice(0, 150);
      const [recent, targeted] = await Promise.all([
        read('profiles', ['orderDesc("$createdAt")', ...(after ? [`cursorAfter(${JSON.stringify(after)})`] : [])], 60),
        !cursor ? Promise.all(chunks(targetIds).map(ids => read('profiles', [equal('$id', ids)], ids.length))).then(rows => rows.flat()) : [],
      ]);
      after = recent.length === 60 ? recent[recent.length - 1].$id : undefined;
      pool = rankPeople(unique([...targeted, ...recent]).filter(row => !served.has(row.$id)), context);
    } else {
      const authors = [...new Set([...following, ...[...interests.authors].filter(([, score]) => score > 0).map(([id]) => id), ...mutual.keys(), ...nearby])].slice(0, 30);
      const videoFilter = surface === 'vids' ? [equal('mediaType', ['video', 'video_landscape'])] : [];
      const [recent, targeted] = await Promise.all([
        read('posts', ['equal("visibility",["public"])', ...videoFilter, 'orderDesc("$createdAt")', ...(after ? [`cursorAfter(${JSON.stringify(after)})`] : [])], 80),
        !cursor && authors.length ? read('posts', ['equal("visibility",["public"])', ...videoFilter, equal('authorId', authors), 'orderDesc("$createdAt")'], 60) : [],
      ]);
      after = recent.length === 80 ? recent[recent.length - 1].$id : undefined;
      pool = rankContent(unique([...recent, ...targeted]).filter(row => !served.has(row.$id)), { ...context, seed: Date.now() });
    }
    // Reapply live eligibility on every page (blocks, hides, unfollows, deleted rows).
    pool = surface === 'people' ? pool.filter(row => row.$id !== viewerId && !following.has(row.$id) && !blocked.has(row.$id)) :
      pool.filter(row => row.visibility === 'public' && !blocked.has(row.authorId) && !hidden.has(row.$id) && !interests.disliked.has(row.$id) &&
        (surface !== 'vids' || (['video', 'video_landscape'].includes(row.mediaType) && (row.mediaUrls?.length || 1) === 1)));
    if (surface !== 'people') pool = await filterContent(pool, req, accountPrefs);
    const limit = surface === 'people' ? 20 : 15;
    const page = pool.slice(0, limit);
    page.forEach(row => served.add(row.$id));
    const remainder = pool.slice(limit).map(row => row.$id);
    const nextCursor = remainder.length || after ? Buffer.from(JSON.stringify({
      v: 1, owner: viewerId, surface, ids: remainder, offset: 0, after,
      served: [...served].slice(-1000), expires: Date.now() + 1800000,
    })).toString('base64url') : undefined;
    // Never return admin-only metadata, row permissions, location or internal scores.
    const items = surface === 'people' ? page.map(row => ({ $id: row.$id, name: row.name || '', username: row.username || '', avatarUrl: row.avatarUrl || '' })) :
      page.map(post => Object.fromEntries(PUBLIC_POST_FIELDS.filter(field => post[field] !== undefined).map(field => [field, post[field]])));
    return res.json({ items, nextCursor, rankingVersion: 'hybrid-topics-v1' });
  };
}
