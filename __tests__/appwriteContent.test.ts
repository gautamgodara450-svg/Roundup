jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    removeItem: jest.fn(() => Promise.resolve()),
    setItem: jest.fn(() => Promise.resolve()),
  },
}));

import * as appwrite from '../src/services/appwrite';
import * as auth from '../src/services/appwriteAuth';
import * as social from '../src/services/appwriteSocial';
import {
  getPostContentCountsByAuthor,
  getPostMediaThumbnailUrls,
  getUnreadActivityCount,
  getUnreadMessageNotificationCount,
  getUnreadMessageRoomIds,
  getOrCreateConversation,
  resolveConversationForPair,
  listConversationsPage,
  updateConversationState,
  listNotificationsPage,
  listSavedPostsPage,
  syncOwnedPostPrivacy,
  getPostMediaUrls,
  getPostPrimaryVideo,
  hydratePostPlayback,
  invalidatePostPlayback,
  isRenderablePost,
  isStandaloneVideoPost,
  invalidateFollowingFeedCache,
  listFeedPosts,
  listForYouFeedPosts,
  listVideoPosts,
  postContainsVideo,
  type PostRow,
} from '../src/services/appwriteContent';

const basePost: PostRow = {
  $id: 'post_12345678',
  authorId: 'user_12345678',
  caption: '',
  mediaType: 'video',
  mediaUrl: 'https://stream.mux.com/signedPlayback.m3u8',
  visibility: 'public',
};

test('unread chat count deduplicates multiple messages in the same room', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValueOnce({ rows: [
    { $id: 'n1', resourceId: 'room-a' },
    { $id: 'n2', resourceId: 'room-a' },
    { $id: 'n3', resourceId: 'room-b' },
  ] } as any);
  try {
    expect(await getUnreadMessageRoomIds('viewer')).toEqual(['room-a', 'room-b']);
  } finally { request.mockRestore(); }
});

test('privacy changes synchronize file access only after updating post audiences', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'owner', name: 'Owner', email: 'owner@example.com' });
  const followers = jest.spyOn(social, 'listFollowerIds').mockResolvedValue(new Set(['follower']));
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async (_path, options) => {
    if (options?.method === 'PATCH') return {} as any;
    return { rows: [{ ...basePost, $id: 'post-one', authorId: 'owner' }] } as any;
  });
  const execute = jest.spyOn(appwrite, 'executeAppwriteFunction').mockResolvedValue({ updated: 1 } as any);
  try {
    await syncOwnedPostPrivacy(true);
    const patch = request.mock.calls.find(([, options]) => options?.method === 'PATCH');
    expect(patch?.[1]?.body).toMatchObject({ data: { visibility: 'followers' }, permissions: expect.arrayContaining(['read("user:owner")', 'read("user:follower")']) });
    expect(execute).toHaveBeenCalledWith(expect.any(String), { action: 'sync_owned_post_media_privacy' });
    expect(execute.mock.invocationCallOrder[0]).toBeGreaterThan(request.mock.invocationCallOrder[request.mock.calls.indexOf(patch!)]);
  } finally { user.mockRestore(); followers.mockRestore(); request.mockRestore(); execute.mockRestore(); }
});

test('privacy sync rejects a malformed posts response instead of treating it as an empty account', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'owner', name: 'Owner', email: 'owner@example.com' });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({} as any);
  const execute = jest.spyOn(appwrite, 'executeAppwriteFunction');
  try {
    await expect(syncOwnedPostPrivacy(false)).rejects.toThrow('Could not verify posts rows');
    expect(execute).not.toHaveBeenCalled();
  } finally { user.mockRestore(); request.mockRestore(); execute.mockRestore(); }
});

test('privacy follower list rejects malformed backend data instead of dropping every follower', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({} as any);
  try { await expect(social.listFollowerIds('owner')).rejects.toThrow('Could not verify follower list'); }
  finally { request.mockRestore(); }
});

test('privacy row failure waits for all in-flight row updates before rollback can begin', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'owner', name: 'Owner', email: 'owner@example.com' });
  const followers = jest.spyOn(social, 'listFollowerIds').mockResolvedValue(new Set());
  let completeSecond!: () => void;
  const second = new Promise<void>(resolve => { completeSecond = resolve; });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async (path, options) => {
    if (options?.method === 'PATCH') {
      if (path.endsWith('/post-one')) throw new Error('Post update failed');
      await second;
      return {} as any;
    }
    return { rows: [{ ...basePost, $id: 'post-one' }, { ...basePost, $id: 'post-two' }] } as any;
  });
  const execute = jest.spyOn(appwrite, 'executeAppwriteFunction');
  try {
    let settled = false;
    const operation = syncOwnedPostPrivacy(true).then(() => { settled = true; }, () => { settled = true; });
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    completeSecond();
    await operation;
    expect(settled).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  } finally { completeSecond(); user.mockRestore(); followers.mockRestore(); request.mockRestore(); execute.mockRestore(); }
});

test('profile counts do not hide a Function outage behind extra table scans', async () => {
  const summary = jest.spyOn(social, 'getProfileSummary').mockRejectedValueOnce(new appwrite.AppwriteRequestError('Unavailable', 503));
  const request = jest.spyOn(appwrite, 'appwriteRequest');
  try {
    await expect(getPostContentCountsByAuthor('author_1')).rejects.toMatchObject({ status: 503 });
    expect(request).not.toHaveBeenCalled();
  } finally {
    summary.mockRestore();
    request.mockRestore();
  }
});

test('profile counts use bounded compatibility queries only for an older Function', async () => {
  const summary = jest.spyOn(social, 'getProfileSummary')
    .mockRejectedValueOnce(new social.ProfileSummaryUnavailableError('Missing summary action'));
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    const queries = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    return { total: queries.some(query => query.includes('"text"')) ? 2
      : queries.some(query => query.includes('"video"')) ? 3 : 5 } as any;
  });
  try {
    expect(await getPostContentCountsByAuthor('author_1')).toEqual({ media: 5, text: 2, videos: 3 });
    expect(request).toHaveBeenCalledTimes(3);
    for (const [path] of request.mock.calls) {
      expect(path).toContain('total=true');
      expect(new URLSearchParams(path.split('?')[1]).getAll('queries[]')).toContain('limit(1)');
    }
  } finally {
    summary.mockRestore();
    request.mockRestore();
  }
});

test('Saved Posts skips a page of deleted or unplayable video rows and finds older photos', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser')
    .mockResolvedValue({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  const staleSaves = Array.from({ length: 15 }, (_, index) => ({
    $id: `saved_${index}`, postId: 'legacy_video', userId: 'viewer',
  }));
  const photo = { ...basePost, $id: 'older_photo', mediaType: 'image', mediaUrl: 'https://appwrite.test/photo.jpg' } as PostRow;
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    if (path.includes('/saved_posts/')) {
      const cursor = new URLSearchParams(path.split('?')[1]).getAll('queries[]')
        .some(query => query.includes('cursorAfter('));
      return { rows: cursor ? [{ $id: 'saved_old', postId: photo.$id, userId: 'viewer' }] : staleSaves } as any;
    }
    if (path.includes('/posts/')) {
      const ids = new URLSearchParams(path.split('?')[1]).getAll('queries[]').find(query => query.startsWith('equal("$id"')) || '';
      return { rows: ids.includes(photo.$id) ? [photo] : [{ ...basePost, $id: 'legacy_video', mediaUrl: 'https://appwrite.test/storage/old.mp4' }] } as any;
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  try {
    const page = await listSavedPostsPage();
    expect(page.rows.map(post => post.$id)).toEqual(['older_photo']);
    expect(page.nextCursor).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    request.mockRestore();
    user.mockRestore();
  }
});

test('both participants resolve the same oldest legacy conversation', async () => {
  const first = { $id: 'room_first', $createdAt: '2026-07-20T00:00:00.000Z', participantA: 'alice', participantB: 'bob' };
  const second = { $id: 'room_second', $createdAt: '2026-07-25T00:00:00.000Z', participantA: 'bob', participantB: 'alice' };
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'alice', name: 'Alice', email: 'alice@example.com' });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    const filters = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    return { rows: filters.some(query => query.includes('equal("participantA",["alice"])')) ? [first] : [second] } as any;
  });
  try {
    expect((await getOrCreateConversation('bob'))?.$id).toBe(first.$id);
    user.mockResolvedValue({ $id: 'bob', name: 'Bob', email: 'bob@example.com' });
    expect((await getOrCreateConversation('alice'))?.$id).toBe(first.$id);
  } finally {
    request.mockRestore();
    user.mockRestore();
  }
});

test('chat reuses only a room belonging to the current account and recipient', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'charlie', name: 'Charlie', email: 'charlie@example.com' });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    if (path.endsWith('/rows/old_room')) return { $id: 'old_room', participantA: 'alice', participantB: 'bob' } as any;
    return { rows: [] } as any;
  });
  try {
    expect(await resolveConversationForPair('old_room', 'charlie', 'bob')).toBeUndefined();
    expect(request).toHaveBeenCalledTimes(3); // Old room plus both directions for Charlie/Bob.
  } finally {
    request.mockRestore();
    user.mockRestore();
  }
});

test('chat keeps a valid current-account room without another pair lookup', async () => {
  const room = { $id: 'current_room', participantA: 'bob', participantB: 'charlie' };
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue(room as any);
  try {
    await expect(resolveConversationForPair('current_room', 'charlie', 'bob')).resolves.toEqual(room);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test('chat rejects pair discovery that completed under a different account', async () => {
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'alice', name: 'Alice', email: 'alice@example.com' });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [
    { $id: 'alice_room', participantA: 'alice', participantB: 'bob' },
  ] } as any);
  try {
    await expect(resolveConversationForPair(null, 'charlie', 'bob')).rejects.toThrow('signed-in account changed');
  } finally {
    request.mockRestore();
    user.mockRestore();
  }
});

test('chat does not discover another room when the existing lookup fails offline', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest')
    .mockRejectedValue(new appwrite.AppwriteRequestError('Unavailable', 503));
  try {
    await expect(resolveConversationForPair('old_room', 'alice', 'bob')).rejects.toMatchObject({ status: 503 });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test('chat inbox collapses reverse-order duplicate rooms into one canonical entry', async () => {
  const first = { $id: 'room_first', $createdAt: '2026-07-20T00:00:00.000Z', lastMessageAt: '2026-11-03T10:00:00.000Z', participantA: 'alice', participantB: 'bob' };
  const second = { $id: 'room_second', $createdAt: '2026-07-25T00:00:00.000Z', lastMessageAt: '2026-11-03T11:00:00.000Z', participantA: 'bob', participantB: 'alice' };
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    const filters = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    return { rows: filters.some(query => query.includes('equal("participantA",["alice"])')) ? [first] : [second] } as any;
  });
  try {
    expect((await listConversationsPage('alice')).rows.map(row => row.$id)).toEqual(['room_first']);
  } finally {
    request.mockRestore();
  }
});

test('archiving one chat updates both legacy rooms for the same pair', async () => {
  const first = { $id: 'room_first', participantA: 'alice', participantB: 'bob' };
  const second = { $id: 'room_second', participantA: 'bob', participantB: 'alice' };
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'alice', name: 'Alice', email: 'alice@example.com' });
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    if (path.endsWith('/rows/room_first')) return first as any;
    const filters = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    return { rows: filters.some(query => query.includes('equal("participantA",["alice"])')) ? [first] : [second] } as any;
  });
  const execute = jest.spyOn(appwrite, 'executeAppwriteFunction').mockImplementation(async (_id, payload: any) => ({ updatedIds: payload.conversationIds }) as any);
  try {
    await expect(updateConversationState(['room_first'], 'archive')).resolves.toEqual(['room_first', 'room_second']);
    expect(execute).toHaveBeenCalledWith(expect.anything(), {
      action: 'update_conversation_state',
      conversationIds: ['room_first', 'room_second'],
      operation: 'archive',
    });
  } finally {
    execute.mockRestore();
    request.mockRestore();
    user.mockRestore();
  }
});

test('chat inbox does not retry legacy queries on an auth or network failure', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest')
    .mockRejectedValue(new appwrite.AppwriteRequestError('Session expired', 401));
  try {
    await expect(listConversationsPage('alice')).rejects.toMatchObject({ status: 401 });
    expect(request).toHaveBeenCalledTimes(2); // One query per participant side.
  } finally {
    request.mockRestore();
  }
});

test('chat inbox still falls back when an ordering index is missing', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    const queries = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    if (queries.some(query => query.includes('orderDesc("lastMessageAt")'))) {
      throw new appwrite.AppwriteRequestError('Missing index', 400);
    }
    return { rows: [] } as any;
  });
  try {
    await expect(listConversationsPage('alice')).resolves.toMatchObject({ rows: [] });
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    request.mockRestore();
  }
});

test('Activity does not repeat the same request after a server failure', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest')
    .mockRejectedValue(new appwrite.AppwriteRequestError('Unavailable', 503));
  try {
    await expect(listNotificationsPage('alice')).rejects.toMatchObject({ status: 503 });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test('Activity page excludes messages and dislikes before they consume pagination slots', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [] } as any);
  try {
    await listNotificationsPage('alice');
    const queries = new URLSearchParams(request.mock.calls[0][0].split('?')[1]).getAll('queries[]');
    expect(queries).toContain('notEqual("type",["message"])');
    expect(queries).toContain('notEqual("type",["dislike"])');
  } finally {
    request.mockRestore();
  }
});

test('Activity unread badge uses an exact bounded count, excluding chats and dislikes', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ total: 43, rows: [] } as any);
  try {
    expect(await getUnreadActivityCount('alice')).toBe(43);
    const [path] = request.mock.calls[0];
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('total')).toBe('true');
    expect(params.getAll('queries[]')).toEqual(expect.arrayContaining([
      'equal("recipientId",["alice"])',
      'equal("read",[false])',
      'notEqual("type",["message"])',
      'notEqual("type",["dislike"])',
      'limit(1)',
    ]));
  } finally {
    request.mockRestore();
  }
});

test('chat unread badge counts only this recipient’s unread messages', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ total: 7, rows: [] } as any);
  try {
    expect(await getUnreadMessageNotificationCount('alice')).toBe(7);
    const [path] = request.mock.calls[0];
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('total')).toBe('true');
    expect(params.getAll('queries[]')).toEqual(expect.arrayContaining([
      'equal("recipientId",["alice"])',
      'equal("type",["message"])',
      'equal("read",[false])',
      'limit(1)',
    ]));
    expect(params.getAll('queries[]').some(query => query.includes('resourceId'))).toBe(false);
  } finally {
    request.mockRestore();
  }
});

test('request badge counts only specified rooms and skips empty rooms', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ total: 2, rows: [] } as any);
  try {
    expect(await getUnreadMessageNotificationCount('alice', [])).toBe(0);
    expect(request).not.toHaveBeenCalled();
    expect(await getUnreadMessageNotificationCount('alice', ['room_one', 'room_two'])).toBe(2);
    const params = new URLSearchParams(request.mock.calls[0][0].split('?')[1]);
    expect(params.getAll('queries[]')).toContain('equal("resourceId",["room_one","room_two"])');
  } finally {
    request.mockRestore();
  }
});

test('chat unread count rejects an incomplete response instead of clearing a valid badge', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [] } as any);
  try {
    await expect(getUnreadMessageNotificationCount('alice')).rejects.toThrow('Chat unread count is unavailable.');
  } finally {
    request.mockRestore();
  }
});

test('Activity legacy page also hides messages and dislikes', async () => {
  const request = jest.spyOn(appwrite, 'appwriteRequest')
    .mockRejectedValueOnce(new appwrite.AppwriteRequestError('Missing index', 400))
    .mockResolvedValueOnce({ rows: [
      { $id: 'chat', type: 'message' },
      { $id: 'dislike', type: 'dislike' },
      { $id: 'like', type: 'like' },
    ] } as any);
  try {
    const page = await listNotificationsPage('alice');
    expect(page.rows.map(row => row.$id)).toEqual(['like']);
  } finally {
    request.mockRestore();
  }
});

test.each(['feed', 'vids'])('%s does not retry a legacy query on a server failure', async screen => {
  const request = jest.spyOn(appwrite, 'appwriteRequest')
    .mockRejectedValue(new appwrite.AppwriteRequestError('Unavailable', 503));
  try {
    if (screen === 'feed') await expect(listFeedPosts()).rejects.toMatchObject({ status: 503 });
    else await expect(listVideoPosts(undefined, { hydratePlayback: false })).rejects.toMatchObject({ status: 503 });
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

test('Following feed queries followed authors and paginates across author groups without duplicate posts', async () => {
  invalidateFollowingFeedCache();
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'viewer_1', name: 'Viewer', email: 'viewer@example.com' });
  const follows = Array.from({ length: 31 }, (_, index) => ({
    $id: `follow_${index}`,
    followingId: `user_${String(index).padStart(2, '0')}`,
  }));
  const posts = [0, 30].flatMap((authorIndex, group) => Array.from({ length: 20 }, (_, index): PostRow => ({
    ...basePost,
    $id: `post_${group}_${index}`,
    authorId: `user_${String(authorIndex).padStart(2, '0')}`,
    $createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 40 - (index * 2 + group))).toISOString(),
  })));
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    if (path.includes('/tables/follows/')) return { rows: follows } as any;
    const queries = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    const idsQuery = queries.find(query => query.startsWith('equal("$id"'));
    if (idsQuery) {
      const selectedIds = JSON.parse(idsQuery.slice(idsQuery.indexOf('['), -1)) as string[];
      return { rows: posts.filter(post => selectedIds.includes(post.$id)) } as any;
    }
    const authorQuery = queries.find(query => query.startsWith('equal("authorId"')) || '';
    const authorIds = JSON.parse(authorQuery.slice(authorQuery.indexOf('['), -1)) as string[];
    const cursorQuery = queries.find(query => query.startsWith('cursorAfter('));
    const matching = posts.filter(post => authorIds.includes(post.authorId))
      .sort((left, right) => (right.$createdAt || '').localeCompare(left.$createdAt || ''));
    const cursorId = cursorQuery ? JSON.parse(cursorQuery.slice('cursorAfter('.length, -1)) as string : undefined;
    const offset = cursorId ? matching.findIndex(post => post.$id === cursorId) + 1 : 0;
    return { rows: matching.slice(offset, offset + 15) } as any;
  });
  try {
    const first = await listFeedPosts(undefined, 'following');
    const second = await listFeedPosts(first.nextCursor, 'following');
    expect(first.rows).toHaveLength(15);
    expect(second.rows).toHaveLength(15);
    expect(new Set([...first.rows, ...second.rows].map(post => post.$id)).size).toBe(30);
    expect(first.rows.every(post => ['user_00', 'user_30'].includes(post.authorId))).toBe(true);
  } finally {
    request.mockRestore();
    user.mockRestore();
    invalidateFollowingFeedCache();
  }
});

test('For You refreshes ranking and its cursor reaches older posts without duplicates or omissions', async () => {
  const legacyBackend = jest.spyOn(appwrite, 'executeAppwriteFunction').mockResolvedValue({ skipped: true } as any);
  const user = jest.spyOn(auth, 'getCurrentAppwriteUser').mockResolvedValue({ $id: 'ranked-viewer', name: 'Viewer', email: 'ranked@example.com' });
  const posts = Array.from({ length: 61 }, (_, index): PostRow => ({
    ...basePost, $id: `ranked-post-${index}`, authorId: `author-${index % 7}`,
    $createdAt: new Date(Date.now() - index * 60_000).toISOString(),
  }));
  const request = jest.spyOn(appwrite, 'appwriteRequest').mockImplementation(async path => {
    const queries = new URLSearchParams(path.split('?')[1]).getAll('queries[]');
    const cursorQuery = queries.find(query => query.startsWith('cursorAfter('));
    const after = cursorQuery ? JSON.parse(cursorQuery.slice('cursorAfter('.length, -1)) : undefined;
    const offset = after ? posts.findIndex(post => post.$id === after) + 1 : 0;
    return { rows: posts.slice(offset, offset + 45) } as any;
  });
  try {
    const first = await listForYouFeedPosts();
    const refreshed = await listForYouFeedPosts();
    expect(refreshed.rows.map(post => post.$id)).not.toEqual(first.rows.map(post => post.$id));
    const received = [...first.rows];
    let cursor = first.nextCursor;
    for (let page = 0; cursor && page < 10; page += 1) {
      const result = await listForYouFeedPosts(cursor);
      received.push(...result.rows);
      cursor = result.nextCursor;
    }
    expect(cursor).toBeUndefined();
    expect(received).toHaveLength(posts.length);
    expect(new Set(received.map(post => post.$id)).size).toBe(posts.length);
    expect(request).toHaveBeenCalledTimes(3);
  } finally { user.mockRestore(); request.mockRestore(); legacyBackend.mockRestore(); }
});

describe('authorized post media', () => {
  afterEach(() => {
    invalidatePostPlayback();
    jest.restoreAllMocks();
  });

  it('can return a raw vids page so playback authorization overlaps identity loading', async () => {
    const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [basePost] } as any);
    const authorize = jest.spyOn(appwrite, 'executeAppwriteFunction').mockResolvedValue({ posts: [] } as any);

    const page = await listVideoPosts(undefined, { hydratePlayback: false });

    expect(page.rows).toEqual([basePost]);
    expect(request).toHaveBeenCalledTimes(1);
    expect(authorize).not.toHaveBeenCalled();
  });

  it('does not return legacy video carousels in the Vids page', async () => {
    const carousel = { ...basePost, $id: 'carousel', mediaUrls: [basePost.mediaUrl, basePost.mediaUrl], mediaTypes: ['video', 'video'] };
    jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [carousel, basePost] } as any);

    const page = await listVideoPosts(undefined, { hydratePlayback: false });

    expect(page.rows).toEqual([basePost]);
  });

  it('shares one in-flight playback authorization across overlapping screens', async () => {
    let complete!: (value: { posts: Array<{ postId: string; playbackUrls: string[]; expiresAt: number }> }) => void;
    const request = new Promise<{ posts: Array<{ postId: string; playbackUrls: string[]; expiresAt: number }> }>(resolve => { complete = resolve; });
    const authorize = jest.spyOn(appwrite, 'executeAppwriteFunction').mockImplementation(() => request as any);
    const first = hydratePostPlayback([basePost]);
    const second = hydratePostPlayback([basePost]);
    expect(authorize).toHaveBeenCalledTimes(1);
    complete({ posts: [{ postId: basePost.$id, playbackUrls: ['https://stream.mux.com/signed.m3u8?token=one'], expiresAt: Math.floor(Date.now() / 1000) + 3600 }] });
    const [firstRows, secondRows] = await Promise.all([first, second]);
    expect(firstRows[0].playbackUrls).toEqual(secondRows[0].playbackUrls);
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it('briefly backs off failed authorization and allows a timely retry', async () => {
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const authorize = jest.spyOn(appwrite, 'executeAppwriteFunction').mockRejectedValue(new Error('offline'));
    try {
      await hydratePostPlayback([basePost]);
      await hydratePostPlayback([basePost]);
      expect(authorize).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(now + 4000);
      await hydratePostPlayback([basePost]);
      expect(authorize).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });

  it('bounds playback URLs while retaining recently viewed videos', async () => {
    const authorize = jest.spyOn(appwrite, 'executeAppwriteFunction').mockImplementation((_functionId, payload: any) => Promise.resolve({
      posts: payload.postIds.map((postId: string) => ({
        postId,
        playbackUrls: [`https://stream.mux.com/${postId}.m3u8?token=test`],
        expiresAt: Math.floor(Date.now() / 1000) + 3600,
      })),
    }) as any);
    const posts = Array.from({ length: 256 }, (_, index): PostRow => ({
      ...basePost,
      $id: `post-${index}`,
    }));

    await hydratePostPlayback(posts);
    expect(authorize).toHaveBeenCalledTimes(13);
    for (const [, payload] of authorize.mock.calls) {
      expect((payload as { postIds: string[] }).postIds.length).toBeLessThanOrEqual(20);
    }
    await hydratePostPlayback([posts[0]]); // Recently viewed stays in the LRU cache.
    expect(authorize).toHaveBeenCalledTimes(13);
    await hydratePostPlayback([{ ...basePost, $id: 'post-256' }]);
    expect(authorize).toHaveBeenCalledTimes(14);
    await hydratePostPlayback([posts[0]]);
    expect(authorize).toHaveBeenCalledTimes(14);
    await hydratePostPlayback([posts[1]]); // The least recently viewed URL was evicted.
    expect(authorize).toHaveBeenCalledTimes(15);
  });

  it('does not restore an invalidated playback URL from an old request', async () => {
    type PlaybackResponse = { posts: Array<{ postId: string; playbackUrls: string[]; expiresAt: number }> };
    let completeOld!: (value: PlaybackResponse) => void;
    let completeNew!: (value: PlaybackResponse) => void;
    const oldRequest = new Promise<PlaybackResponse>(resolve => { completeOld = resolve; });
    const newRequest = new Promise<PlaybackResponse>(resolve => { completeNew = resolve; });
    const authorize = jest.spyOn(appwrite, 'executeAppwriteFunction')
      .mockImplementationOnce(() => oldRequest as any)
      .mockImplementationOnce(() => newRequest as any);
    const oldHydration = hydratePostPlayback([basePost]);
    invalidatePostPlayback(basePost.$id);
    const newHydration = hydratePostPlayback([basePost]);
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    completeOld({ posts: [{ postId: basePost.$id, playbackUrls: ['https://stream.mux.com/old.m3u8?token=old'], expiresAt }] });
    await oldHydration;
    completeNew({ posts: [{ postId: basePost.$id, playbackUrls: ['https://stream.mux.com/new.m3u8?token=new'], expiresAt }] });
    const rows = await newHydration;
    expect(rows[0].playbackUrls?.[0]).toContain('new.m3u8');
    await hydratePostPlayback([basePost]);
    expect(authorize).toHaveBeenCalledTimes(2);
  });

  it('uses short-lived playback and thumbnail URLs without replacing persisted URLs', () => {
    const post: PostRow = {
      ...basePost,
      playbackUrls: ['https://stream.mux.com/signedPlayback.m3u8?token=video-token'],
      playbackThumbnailUrl: 'https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token',
      playbackThumbnailUrls: ['https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token'],
    };

    expect(getPostMediaUrls(post)).toEqual(post.playbackUrls);
    expect(getPostMediaThumbnailUrls(post)).toEqual(post.playbackThumbnailUrls);
    expect(post.mediaUrl).not.toContain('token=');
  });

  it('keeps image positions intact in a mixed carousel', () => {
    const post: PostRow = {
      ...basePost,
      mediaType: 'mixed',
      mediaTypes: ['image', 'video'],
      mediaUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8',
      ],
      playbackUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8?token=video-token',
      ],
      playbackThumbnailUrls: [
        '',
        'https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token',
      ],
    };

    expect(getPostMediaThumbnailUrls(post)).toEqual([
      'https://storage.example/photo.jpg',
      'https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token',
    ]);
  });

  it('never sends a later Mux video stream URL to an image thumbnail slot', () => {
    const post: PostRow = {
      ...basePost,
      mediaTypes: ['video', 'video'],
      mediaUrls: [
        'https://stream.mux.com/first.m3u8',
        'https://stream.mux.com/second.m3u8',
      ],
      thumbnailUrl: 'https://image.mux.com/first/thumbnail.jpg',
    };

    expect(getPostMediaThumbnailUrls(post)).toEqual([
      'https://image.mux.com/first/thumbnail.jpg',
      'https://image.mux.com/second/thumbnail.jpg',
    ]);
  });

  it('derives the first video thumbnail for mixed and landscape posts without a stored thumbnail', () => {
    const mixed: PostRow = {
      ...basePost,
      mediaType: 'mixed',
      mediaTypes: ['image', 'video'],
      mediaUrls: ['https://storage.example/photo.jpg', 'https://stream.mux.com/second.m3u8'],
      mediaUrl: 'https://storage.example/photo.jpg',
    };
    const landscape: PostRow = {
      ...basePost,
      mediaType: 'video_landscape',
      mediaUrl: 'https://stream.mux.com/landscape.m3u8',
    };

    expect(getPostMediaThumbnailUrls(mixed)[1]).toBe('https://image.mux.com/second/thumbnail.jpg');
    expect(getPostMediaThumbnailUrls(landscape)[0]).toBe('https://image.mux.com/landscape/thumbnail.jpg');
  });

  it('uses the legacy single authorized thumbnail for the first video slot', () => {
    const post: PostRow = {
      ...basePost,
      mediaType: 'mixed',
      mediaTypes: ['image', 'video'],
      mediaUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8',
      ],
      playbackUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8?token=video-token',
      ],
      playbackThumbnailUrl: 'https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token',
    };

    expect(getPostMediaThumbnailUrls(post)[1]).toBe(post.playbackThumbnailUrl);
  });

  it('selects and validates the actual video in a photo-first mixed carousel', () => {
    const post: PostRow = {
      ...basePost,
      mediaType: 'video',
      mediaUrl: 'https://storage.example/photo.jpg',
      mediaTypes: ['image', 'video'],
      mediaUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8',
      ],
      playbackUrls: [
        'https://storage.example/photo.jpg',
        'https://stream.mux.com/signedPlayback.m3u8?token=video-token',
      ],
      playbackThumbnailUrls: [
        '',
        'https://image.mux.com/signedPlayback/thumbnail.jpg?token=thumb-token',
      ],
    };

    expect(postContainsVideo(post)).toBe(true);
    expect(isStandaloneVideoPost(post)).toBe(false);
    expect(isRenderablePost(post)).toBe(true);
    expect(getPostPrimaryVideo(post)).toEqual({
      index: 1,
      mediaUrl: post.playbackUrls?.[1],
      thumbnailUrl: post.playbackThumbnailUrls?.[1],
    });
  });

  it('keeps a one-item video in Vids and a multi-video carousel in Posts', () => {
    expect(isStandaloneVideoPost(basePost)).toBe(true);
    expect(isStandaloneVideoPost({
      ...basePost,
      mediaTypes: ['video', 'video'],
      mediaUrls: [basePost.mediaUrl, basePost.mediaUrl],
    })).toBe(false);
  });

  it('finds a landscape video and its authorized thumbnail in a mixed carousel', () => {
    const post: PostRow = {
      ...basePost,
      mediaType: 'image',
      mediaTypes: ['image', 'video_landscape'],
      mediaUrls: ['https://storage.example/photo.jpg', 'https://stream.mux.com/landscape.m3u8'],
      playbackThumbnailUrls: ['', 'https://image.mux.com/landscape/thumbnail.jpg?token=thumb'],
    };
    expect(postContainsVideo(post)).toBe(true);
    expect(isRenderablePost(post)).toBe(true);
    expect(getPostPrimaryVideo(post)).toEqual({
      index: 1,
      mediaUrl: post.mediaUrls?.[1],
      thumbnailUrl: post.playbackThumbnailUrls?.[1],
    });
  });

  it('rejects video rows that only point to deleted legacy storage', () => {
    const post: PostRow = {
      ...basePost,
      mediaUrl: 'https://storage.example/deleted-video.mp4',
    };

    expect(isRenderablePost(post)).toBe(false);
  });
});
