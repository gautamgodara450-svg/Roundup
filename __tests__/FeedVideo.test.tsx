import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';

jest.mock('react-native-video', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));

import Video from 'react-native-video';
import FeedVideo from '../src/components/FeedVideo';

test('auto retries a failed player only on focus and deduplicates manual retry', async () => {
  jest.useFakeTimers();
  const video = Video as unknown as jest.Mock;
  let finish!: () => void;
  const refresh = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const props = { muted: true, preload: true, uri: 'https://example.com/retry.m3u8', onPress: jest.fn(), onToggleMuted: jest.fn(), onRetryPlayback: refresh };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo {...props} active={false} />); });
    await act(async () => { video.mock.calls.at(-1)?.[0].onError(); });
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => { renderer.update(<FeedVideo {...props} active />); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Retry loading video' }).props.onPress(); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    await act(async () => { video.mock.calls.at(-1)?.[0].onError(); });
    await act(async () => { jest.advanceTimersByTime(3_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('leaving a loading video cancels its timeout instead of creating a stale error', async () => {
  jest.useFakeTimers();
  const video = Video as unknown as jest.Mock;
  const props = { muted: true, onPress: jest.fn(), onToggleMuted: jest.fn(), uri: 'https://example.com/video.m3u8' };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo {...props} active />); });
    await act(async () => { video.mock.calls.at(-1)?.[0].onLoadStart(); });
    await act(async () => { renderer.update(<FeedVideo {...props} active={false} />); });
    await act(async () => { jest.advanceTimersByTime(21_000); });
    await act(async () => { renderer.update(<FeedVideo {...props} active />); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading video' })).toHaveLength(0);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('keeps an off-screen video thumbnail tappable without loading a player', async () => {
  const onPress = jest.fn();
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    renderer = ReactTestRenderer.create(
      <FeedVideo active={false} muted onPress={onPress} onToggleMuted={jest.fn()}
        thumbnailUrl="https://example.com/poster.jpg" uri="https://example.com/video.m3u8" />,
    );
  });
  const preview = renderer.root.findByProps({
    accessibilityLabel: 'Open video in Vids; double tap to like; long press for post options',
  });
  await act(() => preview.props.onPress({ nativeEvent: {} }));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(video).not.toHaveBeenCalled();
  await act(() => { renderer.unmount(); });
});

test('preloaded video stays mounted but pauses when it loses focus', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  const props = { muted: true, onPress: jest.fn(), onToggleMuted: jest.fn(), uri: 'https://example.com/video.m3u8' };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo {...props} active preload />); });
    expect(video.mock.calls.at(-1)?.[0].paused).toBe(false);
    await act(async () => { renderer.update(<FeedVideo {...props} active={false} preload />); });
    expect(video.mock.calls.at(-1)?.[0].paused).toBe(true);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading video' })).toHaveLength(0);
  } finally { await act(async () => { renderer?.unmount(); }); }
});

test('briefly keeps a departed player paused before releasing it', async () => {
  jest.useFakeTimers();
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  const props = { muted: true, onPress: jest.fn(), onToggleMuted: jest.fn(), uri: 'https://example.com/video.m3u8' };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo {...props} active />); });
    await act(async () => { renderer.update(<FeedVideo {...props} active={false} />); });
    expect(video.mock.calls.at(-1)?.[0].paused).toBe(true);
    expect(renderer.root.findAllByType(Video).length).toBe(1);
    await act(async () => { jest.advanceTimersByTime(700); });
    expect(renderer.root.findAllByType(Video)).toHaveLength(0);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('does not use possibly cropped thumbnail dimensions for video layout', async () => {
  const getSize = jest.spyOn(Image, 'getSize').mockImplementation((_uri, onSuccess) => {
    onSuccess(1600, 900);
  });
  const baseProps = {
    active: false,
    muted: true,
    onPress: jest.fn(),
    onToggleMuted: jest.fn(),
    thumbnailUrl: 'https://example.com/video-thumbnail.jpg',
    uri: 'https://example.com/video.m3u8',
  };
  let renderer: ReactTestRenderer.ReactTestRenderer;

  try {
    await act(() => {
      renderer = ReactTestRenderer.create(<FeedVideo {...baseProps} onAspectRatio={jest.fn()} />);
    });
    expect(getSize).not.toHaveBeenCalled();

    await act(() => {
      renderer!.update(<FeedVideo {...baseProps} preload onAspectRatio={jest.fn()} />);
    });
    expect(getSize).not.toHaveBeenCalled();

    await act(() => {
      renderer!.update(<FeedVideo {...baseProps} onAspectRatio={jest.fn()} />);
    });
    await act(() => {
      renderer!.update(<FeedVideo {...baseProps} preload onAspectRatio={jest.fn()} />);
    });
    expect(getSize).not.toHaveBeenCalled();

    await act(() => {
      renderer!.update(<FeedVideo {...baseProps} preload onAspectRatio={jest.fn()} />);
    });
    expect(getSize).not.toHaveBeenCalled();

    await act(() => {
      renderer!.update(<FeedVideo {...baseProps} preload onAspectRatio={jest.fn()} />);
    });
    expect(getSize).not.toHaveBeenCalled();
  } finally {
    await act(() => { renderer?.unmount(); });
    getSize.mockRestore();
  }
});

test('keeps native video source stable across buffering state updates', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    renderer = ReactTestRenderer.create(
      <FeedVideo
        active
        muted
        onPress={jest.fn()}
        onToggleMuted={jest.fn()}
        thumbnailUrl="https://example.com/poster.jpg"
        uri="https://example.com/video.m3u8"
      />,
    );
  });
  const initialProps = video.mock.calls.at(-1)?.[0];
  const initialThumbnail = renderer.root.findAllByType(Image)
    .find(node => node.props.source?.uri === 'https://example.com/poster.jpg')?.props.source;
  await act(() => { initialProps.onBuffer({ isBuffering: false }); });
  const updatedProps = video.mock.calls.at(-1)?.[0];
  const updatedThumbnail = renderer.root.findAllByType(Image)
    .find(node => node.props.source?.uri === 'https://example.com/poster.jpg')?.props.source;
  expect(updatedProps.source).toBe(initialProps.source);
  expect(updatedProps.poster).toBeUndefined();
  expect(updatedThumbnail).toBe(initialThumbnail);
  await act(() => { renderer.unmount(); });
});

test('retry refreshes playback authorization before restarting the player', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let finish!: () => void;
  const refresh = jest.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo active muted uri="https://example.com/video.m3u8?token=old" onPress={jest.fn()} onToggleMuted={jest.fn()} onRetryPlayback={refresh} />); });
  await act(async () => { video.mock.calls.at(-1)?.[0].onError(); });
  let retry!: Promise<void>;
  await act(async () => { retry = renderer.root.findByProps({ accessibilityLabel: 'Retry loading video' }).props.onPress(); });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByProps({ accessibilityLabel: 'Retry loading video' }).props.disabled).toBe(true);
  await act(async () => { finish(); await retry; });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading video' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('retry remains available when playback authorization fails', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<FeedVideo active muted uri="https://example.com/video.m3u8?token=old" onPress={jest.fn()} onToggleMuted={jest.fn()} onRetryPlayback={jest.fn().mockRejectedValue(new Error('offline'))} />); });
  await act(async () => { video.mock.calls.at(-1)?.[0].onError(); });
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Retry loading video' }).props.onPress(); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Retry loading video' }).props.disabled).toBe(false);
  await act(async () => { renderer.unmount(); });
});

test('pauses inline playback without unloading the video, then resumes', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const props = {
    active: true,
    muted: true,
    opensInVids: false,
    onPress: jest.fn(),
    onToggleMuted: jest.fn(),
    uri: 'https://example.com/video.m3u8',
  };
  await act(() => { renderer = ReactTestRenderer.create(<FeedVideo {...props} paused />); });
  expect(video.mock.calls.at(-1)?.[0].paused).toBe(true);
  expect(renderer.root.findByProps({ accessibilityLabel: 'Pause or play video; double tap to like; long press for post options' })).toBeTruthy();
  await act(() => { renderer.update(<FeedVideo {...props} paused={false} />); });
  expect(video.mock.calls.at(-1)?.[0].paused).toBe(false);
  await act(() => { renderer.unmount(); });
});

test('passes current inline playback time when opening a vid', async () => {
  const onPress = jest.fn();
  const video = Video as unknown as jest.Mock;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    renderer = ReactTestRenderer.create(
      <FeedVideo active muted onPress={onPress} onToggleMuted={jest.fn()}
        uri="https://example.com/video.m3u8" />,
    );
  });
  await act(() => { video.mock.calls.at(-1)?.[0].onProgress({ currentTime: 8.4 }); });
  const touch = renderer.root.findByProps({
    accessibilityLabel: 'Open video in Vids; double tap to like; long press for post options',
  });
  await act(() => { touch.props.onPress({ nativeEvent: {} }); });
  expect(onPress).toHaveBeenCalledWith(expect.anything(), 8.4);
  await act(() => { renderer.unmount(); });
});

test('fills portrait feed video and its thumbnail without side borders', async () => {
  const video = Video as unknown as jest.Mock;
  video.mockClear();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(() => {
    renderer = ReactTestRenderer.create(
      <FeedVideo
        active
        fillFrame
        muted
        onPress={jest.fn()}
        onToggleMuted={jest.fn()}
        thumbnailUrl="https://example.com/portrait.jpg"
        uri="https://example.com/portrait.m3u8"
      />,
    );
  });
  const videoProps = video.mock.calls.at(-1)?.[0];
  const thumbnail = renderer.root.findAllByType(Image)
    .find(node => node.props.source?.uri === 'https://example.com/portrait.jpg');
  expect(videoProps.resizeMode).toBe('cover');
  expect(videoProps.poster).toBeUndefined();
  expect(thumbnail?.props.resizeMode).toBe('cover');
  await act(() => { renderer.unmount(); });
});
