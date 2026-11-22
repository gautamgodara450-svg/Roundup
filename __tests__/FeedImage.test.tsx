import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';

import FeedImage from '../src/components/FeedImage';

test('keeps the native image source stable when loading state changes', async () => {
  const uri = 'https://example.com/post.jpg';
  const onDimensions = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<FeedImage onDimensions={onDimensions} uri={uri} />);
    });
    const networkImage = () => renderer.root.findAllByType(Image)
      .find(node => node.props.source?.uri === uri);
    const initial = networkImage();
    if (!initial) throw new Error('Post image is missing');
    const initialSource = initial.props.source;
    await act(async () => {
      initial.props.onLoad({ nativeEvent: { source: { width: 1200, height: 900 } } });
    });
    expect(networkImage()?.props.source).toBe(initialSource);
    expect(onDimensions).toHaveBeenCalledWith(1200, 900);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('automatically retries one failed image, then offers manual retry', async () => {
  jest.useFakeTimers();
  const uri = 'https://example.com/post.jpg';
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedImage onDimensions={jest.fn()} uri={uri} />); });
    const networkImage = () => renderer.root.findAllByType(Image).find(node => node.props.source?.uri === uri);
    await act(async () => { networkImage()?.props.onError(); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading image' })).toHaveLength(0);
    await act(async () => { networkImage()?.props.onError(); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading image' }).length).toBeGreaterThan(0);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('waits until a failed photo is visible before retrying', async () => {
  jest.useFakeTimers();
  const props = { uri: 'https://example.com/offscreen.jpg', onDimensions: jest.fn() };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<FeedImage {...props} visible={false} />); });
    const image = renderer.root.findAllByType(Image).find(node => node.props.source?.uri === props.uri);
    await act(async () => { image?.props.onError(); });
    await act(async () => { jest.advanceTimersByTime(1_000); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading image' }).length).toBeGreaterThan(0);
    await act(async () => { renderer.update(<FeedImage {...props} visible />); });
    await act(async () => { jest.advanceTimersByTime(0); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Retry loading image' })).toHaveLength(0);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});
