import assert from 'node:assert/strict';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';

const { default: handle } = await import('./index.js');
const updatedAt = new Date().toISOString();

function runNearbyAction(action, { visible = false, includeLastKnown = false, candidateVisible = true, postPages, onPostRead, rejectOrdered = false, onCandidateLookup, onPresencePatch, onRelationshipRead, presenceRows, nestedRows = false, staleSystemTimestamp = false, requestFields = {} } = {}) {
  const originalFetch = globalThis.fetch;
  let postPageIndex = 0;
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    let payload = {};
    if (path.includes('/rate_limits/rows/') && init.method !== 'PATCH') {
      payload = { count: 0, windowStart: updatedAt };
    } else if (path.endsWith('/user_settings/rows')) {
      payload = { rows: [
        { userId: 'me', showLocation: visible },
        ...(candidateVisible ? [{ userId: 'near', showLocation: true }] : []),
      ] };
    } else if (path.endsWith('/nearby_presence/rows/me')) {
      if (requestFields.testMissingOrigin && (!init.method || init.method === 'GET')) {
        return { ok: false, status: 404, text: async () => JSON.stringify({ message: 'Row with the requested ID could not be found.' }) };
      }
      if (init.method === 'PATCH') onPresencePatch?.(JSON.parse(init.body));
      payload = { latitude: 0, longitude: 0, $updatedAt: staleSystemTimestamp ? '2020-01-01T00:00:00.000Z' : updatedAt,
        ...(staleSystemTimestamp ? { lastSeenAt: updatedAt } : {}) };
    } else if (path.endsWith('/nearby_presence/rows')) {
      payload = { rows: presenceRows ?? [
        { $id: 'me', latitude: 0, longitude: 0, $updatedAt: updatedAt },
        { $id: 'near', latitude: 0, longitude: 0.0004, $updatedAt: updatedAt },
        { $id: 'far', latitude: 0, longitude: 0.003, $updatedAt: updatedAt },
      ] };
    } else if (path.endsWith('/profiles/rows/me')) {
      payload = { name: 'Me', username: 'me', avatarUrl: '' };
    } else if (path.endsWith('/profiles/rows')) {
      onCandidateLookup?.(new URL(input).searchParams.getAll('queries[]'));
      payload = { rows: [
        { $id: 'near', name: 'Near', username: 'near', avatarUrl: '' },
        { $id: 'far', name: 'Far', username: 'far', avatarUrl: '' },
      ] };
    } else if (path.endsWith('/posts/rows')) {
      onPostRead?.();
      if (rejectOrdered && new URL(input).searchParams.getAll('queries[]').some(query => query.includes('orderDesc'))) {
        const serverFailure = rejectOrdered === 'server';
        return { ok: false, status: serverFailure ? 503 : 400,
          text: async () => JSON.stringify({ message: serverFailure ? 'Backend unavailable' : 'Missing ordering index' }) };
      }
      payload = { rows: postPages ? (postPages[postPageIndex++] ?? []) : [
        { $id: 'local-post', authorId: 'near', visibility: 'public', latitude: 0, longitude: 0.001,
          locationName: null, $createdAt: '2026-10-20T10:00:00.000Z' },
        { $id: 'old-no-coordinates', authorId: 'near', visibility: 'public', latitude: null, longitude: null,
          $createdAt: '2026-10-20T11:00:00.000Z' },
        { $id: 'distant-post', authorId: 'far', visibility: 'public', latitude: 0, longitude: 0.4,
          $createdAt: '2026-10-20T12:00:00.000Z' },
      ] };
    } else if (path.endsWith('/follows/rows') || path.endsWith('/blocks/rows')) {
      onRelationshipRead?.();
      payload = { rows: [] };
    }
    if (nestedRows) {
      const wrap = row => ({
        $id: row.$id ?? 'row',
        $tableId: path.split('/tables/')[1]?.split('/')[0],
        $updatedAt: row.$updatedAt,
        $createdAt: row.$createdAt,
        data: Object.fromEntries(Object.entries(row).filter(([key]) => !key.startsWith('$'))),
      });
      if (Array.isArray(payload.rows)) payload = { ...payload, rows: payload.rows.map(wrap) };
      else if (path.includes('/tables/') && !path.includes('/rate_limits/') &&
        !path.endsWith('/rows') && Object.keys(payload).length) payload = wrap(payload);
    }
    return { ok: true, text: async () => JSON.stringify(payload) };
  };
  const req = {
    bodyJson: { action, includeLastKnown, ...(action === 'update_nearby_presence' ? { latitude: 0, longitude: 0 } : {}), ...requestFields },
    headers: { 'x-appwrite-user-id': 'me', 'x-appwrite-key': 'runtime-key' },
  };
  const res = { json: (body, status = 200) => ({ body, status }) };
  return handle({ req, res, log() {}, error(message) { throw new Error(message); } })
    .finally(() => { globalThis.fetch = originalFetch; });
}

test('inaccurate foreground samples cannot overwrite a valid nearby presence', async () => {
  let wrote = false;
  const result = await runNearbyAction('update_nearby_presence', {
    requestFields: { accuracy: 350, sampledAt: Date.now() },
    onPresencePatch: () => { wrote = true; },
  });
  assert.equal(result.status, 400);
  assert.equal(wrote, false);
});

test('hidden owner can still browse visible people within 100 m', async () => {
  const result = await runNearbyAction('list_nearby_users');
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.users.map(user => user.id), ['near']);
});

test('missing origin is recoverable for People and Now Feed, never a server error', async () => {
  for (const action of ['list_nearby_users', 'list_nearby_posts']) {
    const result = await runNearbyAction(action, { requestFields: { testMissingOrigin: true } });
    assert.equal(result.status, 409);
    assert.match(result.body.error, /presence is missing/);
  }
});

test('background location uploads require a fresh precise fix for the authenticated owner', async () => {
  const requestFields = { background: true, expectedUserId: 'me', sampledAt: Date.now(), accuracy: 15 };
  let patch;
  const result = await runNearbyAction('update_nearby_presence', {
    visible: true, requestFields, onPresencePatch: value => { patch = value; },
  });
  assert.equal(result.status, 200);
  assert.equal(patch.data.lastSeenAt, new Date(requestFields.sampledAt).toISOString());
  for (const override of [{ sampledAt: Date.now() - 91_000 }, { accuracy: 100 },
    { sampledAt: Date.now() + 10_000 }, { expectedUserId: undefined }]) {
    const invalid = await runNearbyAction('update_nearby_presence', {
      visible: true, requestFields: { ...requestFields, ...override },
      onPresencePatch: () => assert.fail('Invalid GPS must never be saved'),
    });
    assert.equal(invalid.status, 400);
  }
});

test('Hide and account switch reject background uploads without changing the presence row', async () => {
  const requestFields = { background: true, expectedUserId: 'me', sampledAt: Date.now(), accuracy: 15 };
  const hidden = await runNearbyAction('update_nearby_presence', { requestFields,
    onPresencePatch: () => assert.fail('Hidden profile must not be tracked in background'),
  });
  assert.equal(hidden.status, 403);
  const switched = await runNearbyAction('update_nearby_presence', { visible: true,
    requestFields: { ...requestFields, expectedUserId: 'another-account' },
    onPresencePatch: () => assert.fail('Another account must never receive this GPS fix'),
  });
  assert.equal(switched.status, 409);
});

test('late background samples never overwrite a newer foreground location', async () => {
  const result = await runNearbyAction('update_nearby_presence', { visible: true,
    requestFields: { background: true, expectedUserId: 'me', sampledAt: Date.parse(updatedAt) - 1_000, accuracy: 15 },
    onPresencePatch: () => assert.fail('Newer position must be preserved'),
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.updated, false);
});

test('last-known People stays visible while the app is closed, with an honest timestamp', async () => {
  const locationUpdatedAt = new Date(Date.now() - 90 * 60_000).toISOString();
  const presenceRows = [{ $id: 'near', latitude: 0, longitude: 0.0004, lastSeenAt: locationUpdatedAt }];
  const result = await runNearbyAction('list_nearby_users', { includeLastKnown: true, presenceRows });
  assert.deepEqual(result.body.users.map(user => user.id), ['near']);
  assert.equal(result.body.users[0].isLocationStale, true);
  assert.equal(result.body.users[0].locationUpdatedAt, locationUpdatedAt);
  const legacy = await runNearbyAction('list_nearby_users', { presenceRows });
  assert.deepEqual(legacy.body.users, []);
});

test('last-known People expires after 24 hours and cannot bypass Hide or the 100 m radius', async () => {
  for (const options of [
    { presenceRows: [{ $id: 'near', latitude: 0, longitude: 0.0004, lastSeenAt: new Date(Date.now() - 25 * 60 * 60_000).toISOString() }] },
    { presenceRows: [{ $id: 'near', latitude: 0, longitude: 0.02, lastSeenAt: updatedAt }] },
    { candidateVisible: false },
  ]) {
    const result = await runNearbyAction('list_nearby_users', { ...options, includeLastKnown: true });
    assert.deepEqual(result.body.users, []);
  }
});

test('a delayed nearby event never sends a friend-nearby alert from stale coordinates', async () => {
  const result = await handle({
    req: {
      bodyJson: { $id: 'mover', latitude: 0, longitude: 0, lastSeenAt: new Date(Date.now() - 60 * 60_000).toISOString() },
      headers: { 'x-appwrite-trigger': 'event', 'x-appwrite-event': 'databases.roundup.tables.nearby_presence.rows.mover.update' },
    },
    res: { json: body => body }, log() {}, error(message) { throw new Error(message); },
  });
  assert.equal(result.skipped, true);
  assert.match(result.reason, /not fresh/);
});

test('visible owner also sees their own profile', async () => {
  const result = await runNearbyAction('list_nearby_users', { visible: true });
  assert.deepEqual(result.body.users.map(user => user.id), ['me', 'near']);
  assert.equal(result.body.users[0].isSelf, true);
});

test('People avoids follower and block scans when nobody is inside 100 m', async () => {
  let relationshipReads = 0;
  const options = {
    presenceRows: [{ $id: 'me', latitude: 0, longitude: 0, $updatedAt: updatedAt }],
    onRelationshipRead: () => { relationshipReads += 1; },
  };
  const hidden = await runNearbyAction('list_nearby_users', options);
  assert.deepEqual(hidden.body.users, []);
  const visible = await runNearbyAction('list_nearby_users', { ...options, visible: true });
  assert.deepEqual(visible.body.users.map(user => user.id), ['me']);
  assert.equal(relationshipReads, 0);
});

test('People does not fetch profiles for candidates outside the exact 100 m circle', async () => {
  const profileQueries = [];
  const result = await runNearbyAction('list_nearby_users', {
    onCandidateLookup: queries => profileQueries.push(...queries),
  });
  assert.equal(result.status, 200);
  assert.ok(profileQueries.some(query => query.includes('near')));
  assert.ok(profileQueries.every(query => !query.includes('far')));
});

test('Now Feed includes nearby posts without a visible tag while hidden', async () => {
  const result = await runNearbyAction('list_nearby_posts');
  assert.equal(result.status, 200);
  assert.equal(result.body.radiusMeters, 20_000);
  assert.deepEqual(result.body.posts.map(post => post.$id), ['local-post']);
});

test('Now Feed computes distance separately for each posting location, not from the first post or author', async () => {
  const result = await runNearbyAction('list_nearby_posts', { postPages: [[
    { $id: 'close', authorId: 'near', visibility: 'public', latitude: 0, longitude: 0.001, $createdAt: '2026-10-20T10:00:00.000Z' },
    { $id: 'further', authorId: 'near', visibility: 'public', latitude: 0, longitude: 0.005, $createdAt: '2026-10-20T11:00:00.000Z' },
    { $id: 'same-place', authorId: 'near', visibility: 'public', latitude: 0, longitude: 0.001, $createdAt: '2026-10-20T12:00:00.000Z' },
  ]] });
  assert.equal(result.status, 200);
  const byId = new Map(result.body.posts.map(post => [post.$id, post.distanceMeters]));
  assert.equal(byId.get('close'), 111);
  assert.equal(byId.get('further'), 556);
  assert.equal(byId.get('same-place'), byId.get('close'));
});

test('People and Now Feed accept current TablesDB rows with columns nested in data', async () => {
  const people = await runNearbyAction('list_nearby_users', { nestedRows: true, visible: true });
  assert.equal(people.status, 200);
  assert.deepEqual(people.body.users.map(user => user.id), ['me', 'near']);
  const feed = await runNearbyAction('list_nearby_posts', { nestedRows: true });
  assert.equal(feed.status, 200);
  assert.deepEqual(feed.body.posts.map(post => post.$id), ['local-post']);
});

test('fresh heartbeat keeps a stationary user visible when system timestamp is stale', async () => {
  const people = await runNearbyAction('list_nearby_users', { staleSystemTimestamp: true });
  assert.equal(people.status, 200);
  const feed = await runNearbyAction('list_nearby_posts', { staleSystemTimestamp: true });
  assert.equal(feed.status, 200);
});

test('presence update writes a fresh heartbeat even at unchanged coordinates', async () => {
  let patch;
  const result = await runNearbyAction('update_nearby_presence', {
    onPresencePatch: body => { patch = body; },
  });
  assert.equal(result.status, 200);
  assert.ok(Math.abs(Date.now() - Date.parse(patch.data.lastSeenAt)) < 5_000);
});

test('Now Feed stops after the first page when it already has 60 newest nearby posts', async () => {
  let postReads = 0;
  const now = Date.parse('2026-10-20T12:00:00.000Z');
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    $id: `post-${index}`,
    $createdAt: new Date(now - index * 1000).toISOString(),
    authorId: 'near',
    visibility: 'public',
    latitude: 0,
    longitude: 0.001,
  }));
  const result = await runNearbyAction('list_nearby_posts', {
    postPages: [firstPage],
    onPostRead: () => { postReads += 1; },
  });
  assert.equal(result.status, 200);
  assert.equal(postReads, 1);
  assert.deepEqual(result.body.posts.map(post => post.$id), firstPage.slice(0, 60).map(post => post.$id));
});

test('Now Feed scans another page when first-page posts are outside the circle', async () => {
  let postReads = 0;
  const now = Date.parse('2026-10-20T12:00:00.000Z');
  const firstPage = Array.from({ length: 100 }, (_, index) => ({
    $id: `outside-${index}`,
    $createdAt: new Date(now - index * 1000).toISOString(),
    authorId: 'near',
    visibility: 'public',
    latitude: 0.15,
    longitude: 0.15,
  }));
  const secondPage = Array.from({ length: 60 }, (_, index) => ({
    $id: `near-${index}`,
    $createdAt: new Date(now - (100 + index) * 1000).toISOString(),
    authorId: 'near',
    visibility: 'public',
    latitude: 0,
    longitude: 0.001,
  }));
  const result = await runNearbyAction('list_nearby_posts', {
    postPages: [firstPage, secondPage],
    onPostRead: () => { postReads += 1; },
  });
  assert.equal(result.status, 200);
  assert.equal(postReads, 2);
  assert.deepEqual(result.body.posts.map(post => post.$id), secondPage.map(post => post.$id));
});

test('Now Feed falls back to the existing scan when ordered queries are unavailable', async () => {
  let postReads = 0;
  const result = await runNearbyAction('list_nearby_posts', {
    rejectOrdered: true,
    onPostRead: () => { postReads += 1; },
  });
  assert.equal(result.status, 200);
  assert.equal(postReads, 2);
  assert.deepEqual(result.body.posts.map(post => post.$id), ['local-post']);
});

test('Now Feed does not scan every post when the ordered query fails during an outage', async () => {
  let postReads = 0;
  await assert.rejects(
    runNearbyAction('list_nearby_posts', {
      rejectOrdered: 'server',
      onPostRead: () => { postReads += 1; },
    }),
    /Backend unavailable/,
  );
  assert.equal(postReads, 1);
});

test('nearby push is sent once per entry, not again during a continuous stay', async () => {
  const originalFetch = globalThis.fetch;
  const oldTime = new Date(Date.now() - 60_000).toISOString();
  let stateVersion = Date.now();
  let state = { $id: 'near-state', $updatedAt: oldTime, moverId: 'mover', recipientId: 'friend', inside: true,
    lastAlertAt: oldTime };
  const notifications = new Set();
  let stateReadFails = false;
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    const body = init.body ? JSON.parse(init.body) : {};
    let payload = {};
    let status = 200;
    if (path.endsWith('/user_settings/rows')) {
      payload = { rows: [{ showLocation: true }] };
    } else if (path.endsWith('/profiles/rows/mover')) {
      payload = { name: 'Mover' };
    } else if (path.endsWith('/follows/rows')) {
      payload = { rows: [{ followingId: 'friend' }] };
    } else if (path.endsWith('/blocks/rows')) {
      payload = { rows: [] };
    } else if (path.endsWith('/nearby_presence/rows/friend')) {
      payload = { latitude: 0, longitude: 0, $updatedAt: new Date().toISOString() };
    } else if (path.endsWith('/nearby_alert_state/rows')) {
      state = { $id: body.rowId, $updatedAt: new Date(++stateVersion).toISOString(), ...body.data };
      payload = state;
    } else if (path.includes('/nearby_alert_state/rows/')) {
      if (stateReadFails && init.method !== 'PATCH') {
        return { ok: false, status: 503, text: async () => JSON.stringify({ message: 'State unavailable' }) };
      }
      if (init.method === 'PATCH') {
        state = { ...state, ...body.data, $updatedAt: new Date(++stateVersion).toISOString() };
      }
      payload = state;
    } else if (path.endsWith('/notifications/rows')) {
      if (notifications.has(body.rowId)) {
        status = 409;
        payload = { message: 'Duplicate notification' };
      } else {
        notifications.add(body.rowId);
        payload = { $id: body.rowId };
      }
    }
    return { ok: status < 400, status, text: async () => JSON.stringify(payload) };
  };
  const fire = longitude => handle({
    req: {
      bodyJson: { $id: 'mover', latitude: 0, longitude, lastSeenAt: new Date().toISOString() },
      headers: {
        'x-appwrite-key': 'runtime-key',
        'x-appwrite-trigger': 'event',
        'x-appwrite-event': 'databases.roundup.tables.nearby_presence.rows.mover.update',
      },
    },
    res: { json: (body, status = 200) => ({ body, status }) },
    log() {},
    error(message) { throw new Error(message); },
  });
  try {
    assert.equal((await fire(0)).body.created, 0);
    assert.equal(notifications.size, 0);
    await fire(0.02); // Mover left the 1 km circle.
    assert.equal(state.inside, false);
    const outsideVersion = state.$updatedAt;
    assert.equal((await fire(0)).body.created, 1);
    assert.equal((await fire(0)).body.created, 0);
    assert.equal(notifications.size, 1);
    // A retried event can read the same outside-state version. Its stable
    // notification ID must not create a second alert.
    state = { ...state, inside: false, lastAlertAt: oldTime, $updatedAt: outsideVersion };
    assert.equal((await fire(0)).body.created, 0);
    assert.equal(notifications.size, 1);
    // A real second exit/re-entry must notify even seconds after the first.
    await fire(0.02);
    assert.equal((await fire(0)).body.created, 1);
    assert.equal((await fire(0)).body.created, 0);
    assert.equal(notifications.size, 2);
    stateReadFails = true;
    assert.equal((await fire(0)).body.created, 0);
    assert.equal(notifications.size, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
