import { FeedPlaybackStore, feedRetryWindowIds } from '../src/utils/feedPlaybackStore';

test('retry window includes two posts above and below without activating extra videos', () => {
  const posts = Array.from({ length: 10 }, (_, index) => ({ id: String(index) }));
  expect([...feedRetryWindowIds(posts, [4])]).toEqual(['2', '3', '4', '5', '6']);
  expect([...feedRetryWindowIds(posts, [0])]).toEqual(['0', '1', '2']);
  expect([...feedRetryWindowIds(posts, [9])]).toEqual(['7', '8', '9']);
  expect([...feedRetryWindowIds(posts, [-1, NaN])]).toEqual([]);
  const store = new FeedPlaybackStore();
  store.setEnabled(true);
  store.setTargets('4', '5', feedRetryWindowIds(posts, [4]));
  expect(store.getMediaSnapshot('2')).toBe(4);
  expect(store.getSnapshot('2')).toBe(0);
  expect(store.getSnapshot('4')).toBe(2);
  expect(store.getSnapshot('5')).toBe(1);
});

describe('FeedPlaybackStore', () => {
  it('tracks photo visibility independently without notifying unchanged cards', () => {
    const store = new FeedPlaybackStore();
    const photo = jest.fn();
    const video = jest.fn();
    store.subscribe('photo', photo);
    store.subscribe('video', video);
    store.setEnabled(true);
    store.setTargets('video', undefined, new Set(['photo', 'video']));
    expect(store.getMediaSnapshot('photo')).toBe(4);
    expect(store.getMediaSnapshot('video')).toBe(6);
    expect(store.getSnapshot('photo')).toBe(0);
    photo.mockClear();
    video.mockClear();
    store.setTargets('video', undefined, new Set(['photo', 'video']));
    expect(photo).not.toHaveBeenCalled();
    expect(video).not.toHaveBeenCalled();
    store.setTargets('video', undefined, new Set(['video']));
    expect(photo).toHaveBeenCalledTimes(1);
    expect(video).not.toHaveBeenCalled();
    expect(store.getMediaSnapshot('photo')).toBe(0);
    store.setEnabled(false);
    expect(store.getMediaSnapshot('video')).toBe(0);
  });
  it('notifies only cards whose playback status changed', () => {
    const store = new FeedPlaybackStore();
    const first = jest.fn();
    const second = jest.fn();
    const other = jest.fn();
    store.subscribe('first', first);
    store.subscribe('second', second);
    store.subscribe('other', other);

    store.setEnabled(true);
    store.setTargets('first', 'second');
    expect(store.getSnapshot('first')).toBe(2);
    expect(store.getSnapshot('second')).toBe(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();

    store.setTargets('second', 'other');
    expect(store.getSnapshot('first')).toBe(0);
    expect(store.getSnapshot('second')).toBe(2);
    expect(store.getSnapshot('other')).toBe(1);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    expect(other).toHaveBeenCalledTimes(1);

    store.setTargets('second', 'other');
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('pauses playback on blur and resumes only the active card', () => {
    const store = new FeedPlaybackStore();
    store.setTargets('first', 'second');
    expect(store.getSnapshot('first')).toBe(0);
    store.setEnabled(true);
    expect(store.getSnapshot('first')).toBe(2);
    expect(store.getSnapshot('second')).toBe(1);
    store.setEnabled(false);
    expect(store.getSnapshot('first')).toBe(0);
    expect(store.getSnapshot('second')).toBe(0);
    store.setEnabled(true);
    expect(store.getSnapshot('first')).toBe(2);
  });

  it('switches the active player immediately when the next card becomes viewable', () => {
    const store = new FeedPlaybackStore();
    const first = jest.fn();
    const third = jest.fn();
    store.subscribe('first', first);
    store.subscribe('third', third);
    store.setEnabled(true);
    store.setTargets('first', 'second');
    expect(store.getSnapshot('first')).toBe(2);
    expect(store.getSnapshot('second')).toBe(1);
    first.mockClear();
    store.setTargets('third', 'fourth');
    expect(store.getSnapshot('first')).toBe(0);
    expect(store.getSnapshot('third')).toBe(2);
    expect(store.getSnapshot('fourth')).toBe(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
  });

  it('does not resume video while the feed is out of focus', () => {
    const store = new FeedPlaybackStore();
    store.setEnabled(true);
    store.setTargets('first', 'second');
    store.setTargets('third', 'fourth');
    store.setEnabled(false);
    expect(store.getSnapshot('first')).toBe(0);
    expect(store.getSnapshot('third')).toBe(0);
    store.setEnabled(true);
    expect(store.getSnapshot('third')).toBe(2);
  });
});
