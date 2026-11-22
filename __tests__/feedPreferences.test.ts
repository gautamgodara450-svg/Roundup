jest.mock('../src/services/appwrite', () => ({ appwriteRequest: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(async () => ({ $id: 'viewer_1' })),
}));

import { appwriteRequest } from '../src/services/appwrite';
import { getCurrentAppwriteUser } from '../src/services/appwriteAuth';
import { applyFeedPreference, clearFeedPreferencesCache, getFeedPreferences, saveFeedPreference } from '../src/services/feedPreferences';

const request = appwriteRequest as jest.MockedFunction<typeof appwriteRequest>;
const currentUser = getCurrentAppwriteUser as jest.MockedFunction<typeof getCurrentAppwriteUser>;

beforeEach(() => {
  clearFeedPreferencesCache();
  request.mockReset();
  currentUser.mockReset();
  currentUser.mockResolvedValue({ $id: 'viewer_1' } as any);
});

test('refreshes cross-device preferences even while the local cache is fresh', async () => {
  request.mockResolvedValueOnce({ roundupFeed: { hiddenPostIds: ['first'], notInterestedAuthors: {} } } as any)
    .mockResolvedValueOnce({ roundupFeed: { hiddenPostIds: ['first', 'second'], notInterestedAuthors: {} } } as any);
  expect((await getFeedPreferences()).hiddenPostIds).toEqual(['first']);
  expect((await getFeedPreferences()).hiddenPostIds).toEqual(['first']);
  expect((await getFeedPreferences(true)).hiddenPostIds).toEqual(['first', 'second']);
  expect(request).toHaveBeenCalledTimes(2);
});

test('rejects an in-flight preference response after the signed-in account changes', async () => {
  let finishRequest!: (value: any) => void;
  request.mockReturnValueOnce(new Promise(resolve => { finishRequest = resolve; }));
  const pending = getFeedPreferences();
  await Promise.resolve();
  await Promise.resolve();
  currentUser.mockResolvedValue({ $id: 'viewer_2' } as any);
  finishRequest({ roundupFeed: { hiddenPostIds: ['private_to_viewer_1'], notInterestedAuthors: {} } });
  await expect(pending).rejects.toThrow('Account changed');
});

test('not-interested hides only the selected post, never its author', () => {
  const starting = { hiddenPostIds: [], notInterestedAuthors: {} };
  const hidden = applyFeedPreference(starting, 'post_1', 'author_1', 'hide');
  expect(hidden.hiddenPostIds).toEqual(['post_1']);
  expect(hidden.notInterestedAuthors).toEqual({});
  const lessLikeThis = applyFeedPreference(hidden, 'post_2', 'author_2', 'not_interested');
  expect(lessLikeThis.hiddenPostIds).toEqual(['post_1', 'post_2']);
  expect(lessLikeThis.notInterestedAuthors).toEqual({});
  expect(applyFeedPreference(lessLikeThis, 'post_1', 'author_1', 'undo').hiddenPostIds).toEqual(['post_2']);
});

test('legacy author suppression is dropped when preferences are loaded', async () => {
  request.mockResolvedValueOnce({ roundupFeed: {
    hiddenPostIds: ['post_1'],
    notInterestedAuthors: { author_1: Date.now() + 30_000 },
  } } as any);
  expect(await getFeedPreferences()).toEqual({ hiddenPostIds: ['post_1'], notInterestedAuthors: {} });
});

test('persists topic-negative feedback separately from a plain hide and removes it on undo', () => {
  const initial = { hiddenPostIds: [], notInterestedAuthors: {} };
  const hidden = applyFeedPreference(initial, 'hidden', 'author', 'hide');
  expect(hidden.notInterestedPostIds).toBeUndefined();
  const negative = applyFeedPreference(hidden, 'negative', 'author', 'not_interested');
  expect(negative.notInterestedPostIds).toEqual(['negative']);
  const undone = applyFeedPreference(negative, 'negative', 'author', 'undo');
  expect(undone.notInterestedPostIds).toBeUndefined();
  expect(undone.hiddenPostIds).toEqual(['hidden']);
});

test('saves feed choices to account prefs without removing other preferences', async () => {
  request.mockImplementation(async (_path, options) => options?.method === 'PATCH'
    ? { updated: true } as any
    : { theme: 'dark', roundupFeed: { hiddenPostIds: [], notInterestedAuthors: {} } } as any);
  await saveFeedPreference('post_1', 'author_1', 'hide');
  expect(request).toHaveBeenCalledWith('/account/prefs', {
    method: 'PATCH',
    body: { prefs: {
      theme: 'dark',
      roundupFeed: { hiddenPostIds: ['post_1'], notInterestedAuthors: {} },
    } },
  });
  expect((await getFeedPreferences()).hiddenPostIds).toEqual(['post_1']);
});
