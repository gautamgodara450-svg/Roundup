import { mergeFeedPage, mergeFeedPlayback, mergeFeedProfile, mergeLiveFeedPost, mergeVideoAspectRatios } from '../src/utils/feedPageMerge';

test('partial realtime events preserve caption and skip unchanged cards', () => {
  const post = { id: 'one', caption: 'hello', title: '', comments: 2, dislikes: 0, likes: 4, saves: 0, shares: 0, views: '5' };
  const current = [post];
  expect(mergeLiveFeedPost(current, { $id: 'one', viewCount: 5 })).toBe(current);
  expect(mergeLiveFeedPost(current, { $id: 'one', viewCount: 6 })[0]).toEqual({ ...post, views: '6' });
});

test('profile realtime updates only rerender cards whose displayed identity changed', () => {
  const first = { authorId: 'a', username: 'alice', avatarUrl: 'avatar-a' };
  const second = { authorId: 'b', username: 'bob', avatarUrl: 'avatar-b' };
  const current = [first, second];
  expect(mergeFeedProfile(current, { $id: 'a', username: 'alice', avatarUrl: 'avatar-a' })).toBe(current);
  const updated = mergeFeedProfile(current, { $id: 'a', username: 'alice2', avatarUrl: '' });
  expect(updated[0]).toEqual({ ...first, username: 'alice2', avatarUrl: '' });
  expect(updated[1]).toBe(second);
});

test('media authorization leaves unchanged feed cards and list stable', () => {
  const first = { id: 'photo', images: ['photo'], mediaThumbnails: ['photo'] };
  const second = { id: 'video', images: ['video'], mediaThumbnails: ['poster'] };
  const current = [first, second];
  expect(mergeFeedPlayback(current, new Map([['photo', { images: ['photo'], mediaThumbnails: ['photo'] }]]))).toBe(current);
  const updated = mergeFeedPlayback(current, new Map([['video', { images: ['signed'], mediaThumbnails: ['poster'] }]]));
  expect(updated[0]).toBe(first);
  expect(updated[1].images).toEqual(['signed']);
});

test('preserves measured video ratios when thumbnail lookups fail', () => {
  expect(mergeVideoAspectRatios([16 / 9, 0.8], [undefined, undefined])).toEqual([16 / 9, 0.8]);
  expect(mergeVideoAspectRatios([16 / 9, 0.8], [undefined, 1])).toEqual([16 / 9, 1]);
  expect(mergeVideoAspectRatios(undefined, [undefined])).toBeUndefined();
});

const makePost = (id: string) => ({
  id,
  disliked: false,
  liked: false,
  saved: false,
  saves: 0,
  taggedPeople: [] as unknown[],
  videoAspectRatios: undefined as Array<number | undefined> | undefined,
});

test('refresh preserves an optimistic reaction and existing media dimensions', () => {
  const oldPost = { ...makePost('one'), liked: true, saved: true, saves: 4, videoAspectRatios: [16 / 9] };
  const freshPost = { ...makePost('one'), saves: 3 };
  expect(mergeFeedPage([oldPost], [freshPost], 'replace')).toEqual([
    expect.objectContaining({ liked: true, saved: true, saves: 4, videoAspectRatios: [16 / 9] }),
  ]);
});

test('refresh retains signed Mux URLs only for the same media', () => {
  const oldPost = { ...makePost('one'), images: ['https://stream.mux.com/a.m3u8?token=old'] };
  const unchanged = { ...makePost('one'), images: ['https://stream.mux.com/a.m3u8'] };
  const replaced = { ...makePost('one'), images: ['https://stream.mux.com/b.m3u8'] };
  expect(mergeFeedPage([oldPost], [unchanged], 'replace')[0].images).toEqual(oldPost.images);
  expect(mergeFeedPage([oldPost], [replaced], 'replace')[0].images).toEqual(replaced.images);
  expect(mergeFeedPlayback([oldPost], new Map([['one', { images: unchanged.images }]]))[0].images).toEqual(oldPost.images);
});

test('append de-duplicates existing posts and preserve retains older pages', () => {
  const first = makePost('one');
  const second = makePost('two');
  expect(mergeFeedPage([first], [first, second], 'append').map(post => post.id)).toEqual(['one', 'two']);
  expect(mergeFeedPage([first, second], [first], 'preserve').map(post => post.id)).toEqual(['one', 'two']);
});

test('a new account starts from its own page instead of inheriting previous reactions', () => {
  const previousAccountPost = { ...makePost('shared'), liked: true, saved: true };
  const newAccountPost = makePost('shared');
  expect(mergeFeedPage([], [newAccountPost], 'replace')).toEqual([newAccountPost]);
  expect(mergeFeedPage([previousAccountPost], [newAccountPost], 'preserve')[0].liked).toBe(true);
});

test('background refresh updates data without moving existing cards under a scrolling finger', () => {
  const current = [makePost('older'), makePost('newer')];
  expect(mergeFeedPage(current, [makePost('newer'), makePost('brand-new')], 'preserve').map(post => post.id))
    .toEqual(['older', 'newer', 'brand-new']);
});

test('publishing promotes only the new own post and preserves the rest of the feed order', () => {
  const first = makePost('first');
  const second = makePost('second');
  const published = makePost('published');
  expect(mergeFeedPage([first, second], [published, first], 'preserve', published.id).map(post => post.id))
    .toEqual(['published', 'first', 'second']);
  expect(mergeFeedPage([first, published, second], [published], 'preserve', published.id).map(post => post.id))
    .toEqual(['published', 'first', 'second']);
});

test('publication refresh does not reset existing reactions or duplicate the newly published card', () => {
  const published = { ...makePost('published'), liked: true, saved: true, saves: 1 };
  const merged = mergeFeedPage([makePost('old'), published], [makePost('published')], 'preserve', published.id);
  expect(merged).toHaveLength(2);
  expect(merged[0]).toMatchObject({ id: 'published', liked: true, saved: true, saves: 1 });
});
