import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Modal, TextInput } from 'react-native';

jest.mock('../src/hooks/useReducedMotion', () => () => true);
jest.mock('react-native-create-thumbnail', () => ({ createThumbnail: jest.fn() }));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, useSafeAreaInsets: () => ({ top: 24, right: 0, bottom: 24, left: 0 }) };
});

jest.mock('react-native-video', () => {
  const ReactModule = require('react');
  return {
    __esModule: true,
    default: ReactModule.forwardRef((props: object, ref: React.Ref<unknown>) =>
      ReactModule.createElement('Video', { ...props, ref })),
  };
});

import VideoEditor from '../src/components/VideoEditor';
import { decodeVideoOverlay, decodeVideoOverlays } from '../src/utils/videoOverlay';

test('video progress updates do not replace the native media source', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoEditor onBack={jest.fn()} onNext={jest.fn()} uri="file:///clip.mp4" visible />,
    );
  });
  const video = () => renderer.root.find(node => String(node.type) === 'Video');
  const initialSource = video().props.source;
  expect(renderer.root.findByType(Modal).props.animationType).toBe('none');

  await act(async () => {
    video().props.onProgress({ currentTime: 1 });
  });

  expect(video().props.source).toBe(initialSource);
  await act(async () => { renderer.unmount(); });
});

test('white text padding is saved with the video overlay', async () => {
  const onNext = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoEditor onBack={jest.fn()} onNext={onNext} uri="file:///clip.mp4" visible />,
    );
  });
  const byLabel = (label: string) => renderer.root.findByProps({ accessibilityLabel: label });
  await act(async () => {
    renderer.root.find(node => String(node.type) === 'Video').props.onLoad({ duration: 8 });
    byLabel('Add text to video').props.onPress();
  });
  await act(async () => {
    renderer.root.findByType(TextInput).props.onChangeText('Hello');
    byLabel('white text background').props.onPress();
  });
  await act(async () => { byLabel('Continue to post preview').props.onPress(); });
  expect(decodeVideoOverlay(onNext.mock.calls[0][0].overlayText)).toMatchObject({
    text: 'Hello', background: 'white',
  });
  await act(async () => { renderer.unmount(); });
});

test('Done freezes one text layer and Text starts a new independent layer', async () => {
  const onNext = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoEditor onBack={jest.fn()} onNext={onNext} uri="file:///clip.mp4" visible />,
    );
  });
  const byLabel = (label: string) => renderer.root.findByProps({ accessibilityLabel: label });
  await act(async () => {
    renderer.root.find(node => String(node.type) === 'Video').props.onLoad({ duration: 8 });
    byLabel('Add text to video').props.onPress();
  });
  await act(async () => { renderer.root.findByType(TextInput).props.onChangeText('First'); });
  await act(async () => { byLabel('Finish editing video text').props.onPress(); });
  expect(byLabel('Tap or drag text: First')).toBeTruthy();
  await act(async () => { byLabel('Add text to video').props.onPress(); });
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  await act(async () => { renderer.root.findByType(TextInput).props.onChangeText('Second'); });
  await act(async () => { byLabel('Finish editing video text').props.onPress(); });
  await act(async () => { byLabel('Continue to post preview').props.onPress(); });
  expect(decodeVideoOverlays(onNext.mock.calls[0][0].overlayText).map(layer => layer.text))
    .toEqual(['First', 'Second']);
  await act(async () => {
    const firstLayer = byLabel('Tap or drag text: First');
    const touch = { touchHistory: { numberActiveTouches: 0, touchBank: [], indexOfSingleActiveTouch: 0 } };
    firstLayer.props.onResponderGrant(touch);
    firstLayer.props.onResponderRelease(touch);
  });
  expect(byLabel('Remove text: First')).toBeTruthy();
  expect(byLabel('Remove text: First').parent).not.toBe(byLabel('Tap or drag text: First'));
  await act(async () => { byLabel('Remove text: First').props.onPress(); });
  await act(async () => { byLabel('Continue to post preview').props.onPress(); });
  expect(decodeVideoOverlays(onNext.mock.calls[1][0].overlayText).map(layer => layer.text))
    .toEqual(['Second']);
  await act(async () => { renderer.unmount(); });
});

test('dragged text keeps its animated position when released', async () => {
  const onNext = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoEditor onBack={jest.fn()} onNext={onNext} uri="file:///clip.mp4" visible />,
    );
  });
  const byLabel = (label: string) => renderer.root.findByProps({ accessibilityLabel: label });
  await act(async () => {
    const video = renderer.root.find(node => String(node.type) === 'Video');
    video.props.onLoad({ duration: 8 });
    let frame = video.parent;
    while (frame && typeof frame.props.onLayout !== 'function') frame = frame.parent;
    frame?.props.onLayout({ nativeEvent: { layout: { width: 200, height: 300 } } });
    byLabel('Add text to video').props.onPress();
  });
  await act(async () => { renderer.root.findByType(TextInput).props.onChangeText('Move'); });
  await act(async () => { byLabel('Finish editing video text').props.onPress(); });
  const layer = byLabel('Tap or drag text: Move');
  await act(async () => {
    layer.parent?.props.onLayout({ nativeEvent: { layout: { width: 55, height: 34 } } });
  });
  const touch = {
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: 1,
      touchBank: [{ touchActive: true, currentPageX: 0, currentPageY: 0, previousPageX: 0, previousPageY: 0, currentTimeStamp: 1 }],
    },
  };
  await act(async () => {
    layer.props.onResponderGrant(touch);
    touch.touchHistory.mostRecentTimeStamp = 2;
    touch.touchHistory.touchBank[0].currentTimeStamp = 2;
    touch.touchHistory.touchBank[0].currentPageX = 40;
    touch.touchHistory.touchBank[0].currentPageY = 20;
    layer.props.onResponderMove(touch);
  });
  const animatedNode = renderer.root.find(node => Array.isArray(node.props.style)
    && node.props.style.some((style: { transform?: Array<{ translateX?: { __getValue?: () => number } }> }) =>
      style?.transform?.some(item => typeof item.translateX?.__getValue === 'function')));
  const animatedX = animatedNode.props.style[1].transform[2].translateX;
  const atRelease = animatedX.__getValue();
  expect(atRelease).toBeGreaterThan(100);
  await act(async () => { layer.props.onResponderRelease(touch); });
  expect(animatedX.__getValue()).toBe(atRelease);
  await act(async () => { byLabel('Continue to post preview').props.onPress(); });
  expect(decodeVideoOverlay(onNext.mock.calls[0][0].overlayText).x).toBeGreaterThan(50);
  await act(async () => { renderer.unmount(); });
});

test('horizontal video letterboxes inside the Vids-sized editing canvas', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <VideoEditor initialAspectRatio={16 / 9} onBack={jest.fn()} onNext={jest.fn()} uri="file:///wide.mp4" visible />,
    );
  });
  const video = () => renderer.root.find(node => String(node.type) === 'Video');
  let frame = video().parent;
  while (frame && typeof frame.props.onLayout !== 'function') frame = frame.parent;
  let stage = frame?.parent;
  while (stage && typeof stage.props.onLayout !== 'function') stage = stage.parent;
  await act(async () => {
    stage?.props.onLayout({ nativeEvent: { layout: { width: 320, height: 500 } } });
  });
  expect(video().props.resizeMode).toBe('contain');
  expect(video().props.style[1].height).toBeLessThan(frame?.props.style[1].height);
  expect(video().props.style[1].width).toBe(frame?.props.style[1].width);
  await act(async () => { renderer.unmount(); });
});
