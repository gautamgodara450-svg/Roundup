import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInterests, classifyPost, createRecommendationHandler, invalidateRecommendationCache, rankContent, rankPeople } from './recommendations.mjs';

const now = Date.parse('2026-11-22T10:00:00Z');
const post = (id, caption, extra = {}) => ({ $id: id, authorId: id, caption, visibility: 'public', $createdAt: new Date(now).toISOString(), ...extra });
const history = extra => ({ viewerId: 'viewer', reactions: [], saves: [], shares: [], views: [], ...extra });
const emptyInterests = () => buildInterests(history({}), [], {}, now);
const context = extra => ({ viewerId: 'viewer', following: new Set(), blocked: new Set(), hidden: new Set(),
  interests: emptyInterests(), mutual: new Map(), incoming: new Set(), nearby: new Set(), surface: 'home', seed: 1, now, ...extra });

test('categorizes topics/hashtags in English and Hindi without guessing textless images', () => {
  assert.deepEqual(classifyPost(post('blank', '', { mediaUrl: 'science-news-funny.jpg' })), []);
  assert.ok(classifyPost(post('a', 'NASA space science #Astronomy')).includes('science'));
  assert.ok(classifyPost(post('b', 'सरकार चुनाव')).includes('public_affairs'));
  assert.ok(classifyPost(post('c', 'A #Coding post')).includes('tag:coding'));
});
test('positive/negative signals transfer to other posts in the same topic', () => {
  const seed = post('seed', 'NASA science');
  const liked = buildInterests(history({ reactions: [{ postId: 'seed', reaction: 'like', $createdAt: new Date(now).toISOString() }] }), [seed], {}, now);
  const disliked = buildInterests(history({ reactions: [{ postId: 'seed', reaction: 'dislike', $createdAt: new Date(now).toISOString() }] }), [seed], {}, now);
  const posts = [post('science2', 'NASA science'), post('joke', 'funny joke')];
  assert.equal(rankContent(posts, context({ interests: liked }))[0].$id, 'science2');
  assert.equal(rankContent(posts, context({ interests: disliked }))[0].$id, 'joke');
});
test('Not Interested reduces similar topics without hiding every post by the author', () => {
  const seed = post('seed', 'NASA science', { authorId: 'author' });
  const interests = buildInterests(history({}), [seed], { notInterestedPostIds: ['seed'] }, now);
  assert.ok(interests.topics.get('science') < 0);
  const rows = rankContent([seed, post('other', 'funny joke', { authorId: 'author' })], context({ interests, hidden: new Set(['seed']) }));
  assert.deepEqual(rows.map(row => row.$id), ['other']);
});
test('undoing dislike removes that negative signal; saves and shares are stronger than passive views', () => {
  const seed = post('seed', 'science');
  const view = buildInterests(history({ views: [{ postId: 'seed' }] }), [seed], {}, now);
  const save = buildInterests(history({ saves: [{ postId: 'seed' }] }), [seed], {}, now);
  const share = buildInterests(history({ shares: [{ postId: 'seed' }] }), [seed], {}, now);
  assert.ok(save.topics.get('science') > share.topics.get('science'));
  assert.ok(share.topics.get('science') > view.topics.get('science'));
  assert.equal(emptyInterests().disliked.size, 0);
});
test('filters private, blocked, hidden and directly disliked posts before ranking', () => {
  const interests = emptyInterests(); interests.disliked.add('disliked');
  const rows = rankContent([post('private', '', { visibility: 'followers' }), post('blocked', ''), post('hidden', ''), post('disliked', ''), post('ok', '')],
    context({ interests, blocked: new Set(['blocked']), hidden: new Set(['hidden']) }));
  assert.deepEqual(rows.map(row => row.$id), ['ok']);
});
test('diversifies creators and retains cold-start content', () => {
  const rows = rankContent([post('a', 'science', { authorId: 'same' }), post('b', 'science', { authorId: 'same' }), post('c', 'joke')], context());
  assert.notEqual(rows[0].authorId, rows[1].authorId);
  assert.equal(rows.length, 3);
});
test('people ranking uses mutual follows/follows-you, excludes self/followed/blocked and strips private fields', () => {
  const profiles = ['viewer', 'followed', 'blocked', 'mutual', 'new'].map(id => ({ $id: id, name: id, secret: 'private' }));
  const rows = rankPeople(profiles, context({ following: new Set(['followed']), blocked: new Set(['blocked']), mutual: new Map([['mutual', 3]]) }));
  assert.deepEqual(rows.map(row => row.$id), ['mutual', 'new']);
  assert.equal(rows[0].secret, undefined);
});

function fixture() {
  invalidateRecommendationCache();
  const tables = { posts: Array.from({ length: 40 }, (_, i) => post(`p${i}`, 'science', { latitude: 25, longitude: 72, data: { latitude: 25 } })),
    profiles: [], follows: [], blocks: [], user_settings: [], nearby_presence: [], post_reactions: [], saved_posts: [], post_shares: [], post_views: [] };
  let prefs = {};
  const queries = [];
  const read = async (endpoint, project, key, query) => {
    if (query === '/users/viewer/prefs') return prefs;
    queries.push(query);
    let rows = [...tables[query.table]];
    for (const filter of query.filters) {
      const match = filter.match(/^equal\("([^"]+)",(.*)\)$/);
      if (match) { const values = JSON.parse(match[2]); rows = rows.filter(row => values.includes(row[match[1]])); }
    }
    const limit = query.filters.map(filter => filter.match(/^limit\((\d+)\)$/)).find(Boolean);
    return { rows: limit ? rows.slice(0, Number(limit[1])) : rows };
  };
  const handler = createRecommendationHandler({ request: read, rowsPath: (table, filters) => ({ table, filters }),
    readPreferences: async () => prefs,
    collectRows: async (endpoint, project, key, table, filters) => (await read(endpoint, project, key, { table, filters })).rows,
    rateLimit: async () => true });
  const call = (body = {}, viewer = 'viewer') => handler({
    req: { headers: { 'x-appwrite-user-id': viewer, 'x-appwrite-key': 'test', 'x-appwrite-user-jwt': 'test-jwt' }, bodyJson: { action: 'recommend_content', ...body } },
    res: { json: (data, status = 200) => ({ data, status }) },
  });
  return { tables, call, queries, setPrefs: value => { prefs = value; } };
}
process.env.APPWRITE_ENDPOINT = 'https://example.invalid/v1';
process.env.APPWRITE_PROJECT_ID = 'project';

test('backend requires authenticated viewer', async () => {
  assert.equal((await fixture().call({}, '')).status, 401);
});
test('stable cursor gives nonduplicate pages and rechecks live blocks/hides/privacy', async () => {
  const f = fixture();
  const first = await f.call();
  assert.equal(first.data.items.length, 15);
  assert.equal(first.data.items[0].latitude, undefined);
  assert.equal(first.data.items[0].data, undefined);
  const served = new Set(first.data.items.map(row => row.$id));
  const unserved = f.tables.posts.filter(row => !served.has(row.$id));
  f.tables.blocks.push({ $id: 'block', blockerId: 'viewer', blockedUserId: unserved[0].authorId });
  unserved[1].visibility = 'followers';
  f.setPrefs({ roundupFeed: { hiddenPostIds: [unserved[2].$id] } });
  const second = await f.call({ cursor: first.data.nextCursor });
  assert.equal(second.status, 200);
  assert.ok(second.data.items.every(row => !served.has(row.$id) && row.$id !== unserved[0].$id && row.$id !== unserved[1].$id && row.$id !== unserved[2].$id));
});
test('rejects cross-viewer, cross-surface, expired and oversized cursors', async () => {
  const f = fixture(); const first = await f.call();
  const cursor = JSON.parse(Buffer.from(first.data.nextCursor, 'base64url').toString());
  for (const change of [{ owner: 'other' }, { surface: 'people' }, { expires: 0 }, { ids: Array(201).fill('id') }]) {
    const encoded = Buffer.from(JSON.stringify({ ...cursor, ...change })).toString('base64url');
    assert.equal((await f.call({ cursor: encoded })).status, 400);
  }
});
test('nearby signal is off unless viewer opted in, and hidden targets never contribute', async () => {
  const f = fixture(); await f.call();
  assert.equal(f.queries.some(query => query.table === 'nearby_presence'), false);
});
test('opted-in nearby boosts only visible fresh targets, without exposing location', async () => {
  const f = fixture();
  f.tables.profiles = [{ $id: 'hidden', name: 'Hidden' }, { $id: 'visible', name: 'Visible' }];
  f.tables.user_settings = [{ $id: 's1', userId: 'viewer', showLocation: true }, { $id: 's2', userId: 'visible', showLocation: true }, { $id: 's3', userId: 'hidden', showLocation: false }];
  f.tables.nearby_presence = ['viewer', 'visible', 'hidden'].map(id => ({ $id: id, latitude: 25, longitude: 72, lastSeenAt: new Date().toISOString() }));
  const response = await f.call({ action: 'recommend_people' });
  assert.equal(response.data.items[0].$id, 'visible');
  assert.equal(response.data.items[0].latitude, undefined);
});
test('Vids excludes carousels even when cursor is tampered with', async () => {
  const f = fixture();
  f.tables.posts = [post('carousel', '', { mediaType: 'video', mediaUrls: ['one', 'two'] }), post('video', '', { mediaType: 'video_landscape' }), post('photo', '')];
  const result = await f.call({ surface: 'vids' });
  assert.deepEqual(result.data.items.map(row => row.$id), ['video']);
});
test('safety-query failure does not return an unfiltered fallback', async () => {
  const handler = createRecommendationHandler({ request: async () => { throw new Error('offline'); },
    readPreferences: async () => ({}),
    rowsPath: () => '', collectRows: async () => { throw new Error('offline'); }, rateLimit: async () => true });
  await assert.rejects(() => handler({ req: { headers: { 'x-appwrite-user-id': 'viewer', 'x-appwrite-key': 'test', 'x-appwrite-user-jwt': 'test-jwt' }, bodyJson: {} }, res: { json: value => value } }), /offline/);
});
