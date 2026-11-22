import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Animated, FlatList, Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

jest.mock('../src/components/ZoomablePhoto', () => 'ZoomablePhoto');
jest.mock('../src/components/RoundupLoader', () => 'RoundupLoader');
jest.mock('../src/services/appwrite', () => ({
  getAppwriteFileIdFromViewUrl: () => undefined,
  getAppwriteRealtimeJwt: jest.fn(),
}));

import ImageViewerScreen from '../src/screens/ImageViewerScreen';
import ZoomablePhoto from '../src/components/ZoomablePhoto';

test('shows only photos, opens the selected page and prevents paging during zoom', async () => {
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (done?: (result: { finished: boolean }) => void) => done?.({ finished: true }),
    stop: jest.fn(), reset: jest.fn(),
  } as any));
  const goBack = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView>
        <ImageViewerScreen navigation={{ goBack } as any} route={{ params: {
          images: ['https://example.com/first.jpg', 'https://example.com/second.jpg'], initialIndex: 1,
        } } as any} />
      </GestureHandlerRootView>);
    });
    await act(async () => { renderer.root.findByProps({ testID: 'image-viewer-viewport' }).props.onLayout({ nativeEvent: { layout: { height: 800 } } }); });
    const list = renderer.root.findByType(FlatList);
    expect(list.props.initialScrollIndex).toBe(1);
    expect(renderer.root.findAllByType(Text)).toHaveLength(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Share image' })).toHaveLength(0);
    const photo = renderer.root.findAllByType(ZoomablePhoto).find(node => node.props.active)!;
    expect(photo.props.uri).toBe('https://example.com/second.jpg');
    await act(async () => { photo.props.onZoomChange(true); });
    expect(renderer.root.findByType(FlatList).props.scrollEnabled).toBe(false);
    await act(async () => { photo.props.onZoomChange(false); });
    expect(renderer.root.findByType(FlatList).props.scrollEnabled).toBe(true);
    await act(async () => { photo.props.onDismiss(); });
    expect(goBack).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
    timing.mockRestore();
  }
});

test('photo opens quickly and dismisses with a brief native fade before going back', async () => {
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (done?: (result: { finished: boolean }) => void) => done?.({ finished: true }),
    stop: jest.fn(), reset: jest.fn(),
  } as any));
  const goBack = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<GestureHandlerRootView><ImageViewerScreen
        navigation={{ goBack } as any}
        route={{ params: { image: 'https://example.com/photo.jpg' } } as any} /></GestureHandlerRootView>);
    });
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      toValue: 1, duration: 190, useNativeDriver: true,
    }));
    await act(async () => { renderer.root.findByProps({ testID: 'image-viewer-viewport' }).props.onLayout({ nativeEvent: { layout: { height: 800 } } }); });
    await act(async () => { renderer.root.findAllByType(ZoomablePhoto).find(node => node.props.active)!.props.onDismiss(); });
    expect(goBack).toHaveBeenCalledTimes(1);
    expect(timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      toValue: 0, duration: 110, useNativeDriver: true,
    }));
  } finally {
    await act(async () => renderer?.unmount());
    timing.mockRestore();
  }
});
