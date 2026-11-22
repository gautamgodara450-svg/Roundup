import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Dimensions, Image, StyleSheet } from 'react-native';

jest.mock('../src/components/LikedBySheet', () => () => null);
jest.mock('../src/components/InlineFollowButton', () => () => null);

import FeedCard from '../src/components/FeedCard';
import { MediaPlaybackProvider } from '../src/context/MediaPlaybackContext';
import FeedImage from '../src/components/FeedImage';

const baseProps = {
  navigation: { navigate: jest.fn() },
  id: 'post-1',
  authorId: 'user-1',
  currentUserId: 'user-1',
  username: 'user',
  time: 'Today',
  caption: '',
  likes: 0,
  dislikes: 0,
  comments: 0,
  shares: 0,
  views: '0',
  liked: false,
  disliked: false,
  onLike: jest.fn(),
  onDislike: jest.fn(),
  onComment: jest.fn(),
  onShare: jest.fn(),
};

test('Home photo rows do not change height when decoding completes during scrolling', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
      <FeedCard {...baseProps} stableVideoFrame images={['https://example.com/new-stable-photo.jpg']} mediaType="image" />
    </MediaPlaybackProvider></GestureHandlerRootView>); });
    const height = () => StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style).height;
    const before = height();
    await act(async () => { renderer.root.findByType(FeedImage).props.onDimensions(1600, 900); });
    expect(height()).toBe(before);
  } finally { await act(async () => renderer?.unmount()); }
});

test('portrait video captions appear once above media like other feed posts', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} caption="Video caption" mediaType="video" mediaAspectRatios={[9 / 16]}
          images={['https://example.com/portrait.mp4']} />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const nodes = renderer.root.findAll(node => node.props.testID === 'feed-media-caption' || node.props.testID === 'feed-media-frame-0');
    const captionIndex = nodes.findIndex(node => node.props.testID === 'feed-media-caption');
    const mediaIndex = nodes.findIndex(node => node.props.testID === 'feed-media-frame-0');
    expect(captionIndex).toBeGreaterThanOrEqual(0);
    expect(mediaIndex).toBeGreaterThan(captionIndex);
    expect(renderer.root.findByProps({ testID: 'feed-media-caption' })).toBeTruthy();
  } finally { await act(async () => renderer?.unmount()); }
});

test('single tap opens the tapped carousel photo, excluding video slides', async () => {
  jest.useFakeTimers();
  const navigate = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} navigation={{ navigate }}
          images={['https://example.com/clip.mp4', 'https://example.com/photo.jpg']}
          mediaTypes={['video', 'image']} />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    await act(async () => { renderer.root.findByProps({ testID: 'feed-media-frame-1' }).props.onPress({ nativeEvent: {} }); });
    expect(navigate).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(navigate).toHaveBeenCalledWith('ImageViewer', {
      images: ['https://example.com/photo.jpg'], initialIndex: 0, username: 'user', time: 'Today',
    });
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('double tapping a photo likes it without opening the viewer', async () => {
  jest.useFakeTimers();
  const navigate = jest.fn();
  const onLike = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} navigation={{ navigate }} onLike={onLike} images={['https://example.com/photo.jpg']} />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const photo = renderer.root.findByProps({ testID: 'feed-media-frame-0' });
    await act(async () => { photo.props.onPress({ nativeEvent: {} }); });
    await act(async () => { jest.advanceTimersByTime(100); });
    await act(async () => { photo.props.onPress({ nativeEvent: {} }); });
    await act(async () => { jest.advanceTimersByTime(300); });
    expect(onLike).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('author avatar clips to a fixed circle without a coloured ring', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} images={[]} avatarUrl="https://example.com/avatar.jpg" />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const avatarButton = renderer.root.findAllByProps({ accessibilityLabel: "Open user's profile" })
      .find(node => StyleSheet.flatten(node.props.style)?.width === 34)!;
    expect(StyleSheet.flatten(avatarButton.props.style)).toMatchObject({
      width: 34, height: 34, borderRadius: 17, overflow: 'hidden', flexShrink: 0, backgroundColor: 'transparent',
    });
    const image = avatarButton.findByType(Image);
    expect(image.props.resizeMode).toBe('cover');
    await act(async () => image.props.onError());
    expect(avatarButton.findByType(Image).props.source).toBe(require('../src/assets/default-cat-avatar-clean.png'));
  } finally {
    await act(async () => renderer?.unmount());
  }
});

test('only multi-media posts mount a nested horizontal carousel', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(
        <GestureHandlerRootView>
          <MediaPlaybackProvider>
            <FeedCard {...baseProps} images={['https://example.com/one.jpg']} />
          </MediaPlaybackProvider>
        </GestureHandlerRootView>,
      );
    });
    expect(renderer.root.findAllByProps({ testID: 'feed-media-carousel' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ uri: 'https://example.com/one.jpg' }).length).toBeGreaterThan(0);
    expect(StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style)).toMatchObject({ overflow: 'hidden' });
    expect(StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style).borderRadius).toBeUndefined();
    expect(renderer.root.findAllByProps({ testID: 'feed-media-corners' }).length).toBeGreaterThan(0);

    await act(async () => {
      renderer.update(
        <GestureHandlerRootView>
          <MediaPlaybackProvider>
            <FeedCard {...baseProps} images={['https://example.com/one.jpg', 'https://example.com/two.jpg']} />
          </MediaPlaybackProvider>
        </GestureHandlerRootView>,
      );
    });
    expect(renderer.root.findAllByProps({ testID: 'feed-media-carousel' }).length).toBeGreaterThan(0);
  } finally {
    await act(async () => renderer?.unmount());
  }
});

test('feed video frame stays stable when landscape metadata arrives after render', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  const render = (ratios?: number[]) => <GestureHandlerRootView><MediaPlaybackProvider>
    <FeedCard {...baseProps} images={['https://stream.example/video.m3u8']} mediaType="video" mediaAspectRatios={ratios} stableVideoFrame />
  </MediaPlaybackProvider></GestureHandlerRootView>;
  try {
    await act(async () => { renderer = TestRenderer.create(render()); });
    const height = () => StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style).height;
    expect(StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style)).toMatchObject({ overflow: 'hidden' });
    expect(renderer.root.findAllByProps({ testID: 'feed-media-corners' }).length).toBeGreaterThan(0);
    const before = height();
    await act(async () => { renderer.update(render([16 / 9])); });
    expect(height()).toBe(before);
    await act(async () => { renderer.unmount(); renderer = TestRenderer.create(render([16 / 9])); });
    expect(height()).toBeLessThan(before);
  } finally { await act(async () => renderer?.unmount()); }
});

test('landscape video metadata available on first render chooses a wide frame', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} images={['https://stream.example/known-wide.m3u8']}
          mediaType="video" mediaAspectRatios={[16 / 9]} />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const frame = renderer.root.findByProps({ testID: 'feed-media-frame-0' });
    expect(StyleSheet.flatten(frame.props.style).height).toBeLessThan(Dimensions.get('window').width);
  } finally { await act(async () => renderer?.unmount()); }
});

test('Now Feed keeps natural landscape discovery when the player reports its size', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  const uri = 'https://stream.example/now-feed-wide.m3u8';
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} images={[uri]} mediaType="video" />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const height = () => StyleSheet.flatten(renderer.root.findByProps({ testID: 'feed-media-frame-0' }).props.style).height;
    const before = height();
    const player = renderer.root.findAll(node => node.props.uri === uri && typeof node.props.onAspectRatio === 'function')[0];
    await act(async () => { player.props.onAspectRatio(16 / 9); });
    expect(height()).toBeLessThan(before);
  } finally { await act(async () => renderer?.unmount()); }
});

test('a landscape video in a photo-first carousel uses the video player', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><MediaPlaybackProvider>
        <FeedCard {...baseProps} images={['https://example.com/photo.jpg', 'https://stream.example/video.m3u8']}
          mediaType="image" mediaTypes={['image', 'video_landscape']} />
      </MediaPlaybackProvider></GestureHandlerRootView>);
    });
    const carousel = renderer.root.findByProps({ testID: 'feed-media-carousel' });
    await act(async () => {
      carousel.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: Dimensions.get('window').width } } });
    });
    expect(renderer.root.findByProps({ testID: 'feed-media-frame-1' }).props.accessible).toBe(false);
  } finally { await act(async () => renderer?.unmount()); }
});

test('public Mux feed posters request a bounded image while signed posters stay intact', async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  const render = (thumbnail: string) => <GestureHandlerRootView><MediaPlaybackProvider>
    <FeedCard {...baseProps} images={['https://stream.mux.com/playback.m3u8']}
      mediaType="video" mediaThumbnails={[thumbnail]} />
  </MediaPlaybackProvider></GestureHandlerRootView>;
  try {
    await act(async () => { renderer = TestRenderer.create(render('https://image.mux.com/playback/thumbnail.jpg')); });
    const posterUrls = () => renderer.root.findAll(node => typeof node.props.source?.uri === 'string')
      .map(node => node.props.source.uri as string);
    expect(posterUrls()).toContain('https://image.mux.com/playback/thumbnail.jpg?width=720');

    await act(async () => { renderer.update(render('https://image.mux.com/playback/thumbnail.jpg?token=signed')); });
    expect(posterUrls()).toContain('https://image.mux.com/playback/thumbnail.jpg?token=signed');
  } finally { await act(async () => renderer?.unmount()); }
});
