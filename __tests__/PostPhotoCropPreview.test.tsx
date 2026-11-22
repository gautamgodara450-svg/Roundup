import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';
import { Gesture, GestureHandlerRootView, State } from 'react-native-gesture-handler';
import { fireGestureHandler, getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import PostPhotoCropPreview from '../src/components/PostPhotoCropPreview';
import ZoomablePhoto from '../src/components/ZoomablePhoto';

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { Image: require('react-native').Image },
  useSharedValue: (initial: number | boolean) => require('react').useRef({ value: initial }).current,
  useAnimatedStyle: (callback: () => Record<string, unknown>) => new Proxy({}, { get: (_target, key: string) => callback()[key] }),
  runOnJS: (callback: (...args: any[]) => void) => callback,
  cancelAnimation: jest.fn(),
  withTiming: (value: number) => value,
  withDecay: jest.fn(() => 0),
}));

test('an exact-fit square responds to pinch then drag instead of staying immovable', async () => {
  jest.spyOn(Image, 'getSize').mockImplementation((_uri, success) => { success(1000, 1000); });
  const onFramingChange = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<GestureHandlerRootView>
      <PostPhotoCropPreview editing uri="file:///square.jpg" sourceWidth={1000} sourceHeight={1000}
        frameWidth={100} frameHeight={100} framing={{ zoom: 1, focusX: 0.5, focusY: 0.5 }}
        onFramingChange={onFramingChange} />
    </GestureHandlerRootView>);
  });
  act(() => fireGestureHandler(getByGestureTestId('post-photo-pinch'), [
    { state: State.BEGAN, scale: 1, focalX: 50, focalY: 50, numberOfPointers: 2 },
    { state: State.ACTIVE, scale: 1, focalX: 50, focalY: 50, numberOfPointers: 2 },
    { state: State.ACTIVE, scale: 2, focalX: 50, focalY: 50, numberOfPointers: 2 },
    { state: State.END, scale: 2, focalX: 50, focalY: 50, numberOfPointers: 2 },
  ]));
  expect(onFramingChange).toHaveBeenLastCalledWith({ zoom: 2, focusX: 0.5, focusY: 0.5 });
  act(() => (getByGestureTestId('post-photo-pan') as any).handlers.onTouchesDown({ numberOfTouches: 1 }));
  act(() => fireGestureHandler(getByGestureTestId('post-photo-pan'), [
    { state: State.BEGAN, translationX: 0, translationY: 0 },
    { state: State.ACTIVE, translationX: 0, translationY: 0 },
    { state: State.ACTIVE, translationX: 30, translationY: -20 },
    { state: State.END, translationX: 30, translationY: -20 },
  ]));
  expect(onFramingChange).toHaveBeenLastCalledWith({ zoom: 2, focusX: 0.2, focusY: 0.7 });
  await act(async () => renderer.unmount());
  jest.restoreAllMocks();
});

test.each(['composer', 'viewer'])('%s does not jump when one finger lifts or a pan ends after pinching', async mode => {
  jest.spyOn(Image, 'getSize').mockImplementation((_uri, success) => { success(1000, 1000); });
  const onFramingChange = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<GestureHandlerRootView>
      {mode === 'composer' ? <PostPhotoCropPreview editing uri="file:///photo.jpg"
        sourceWidth={1000} sourceHeight={1000} frameWidth={100} frameHeight={100}
        framing={{ zoom: 1, focusX: 0.5, focusY: 0.5 }} onFramingChange={onFramingChange} />
        : <ZoomablePhoto uri="file:///photo.jpg" width={100} height={100} active reduceMotion={false}
          listGesture={Gesture.Native()} onZoomChange={jest.fn()} onDismiss={jest.fn()} onError={jest.fn()} />}
    </GestureHandlerRootView>);
  });
  const prefix = mode === 'composer' ? 'post' : 'viewer';
  const pinch = (getByGestureTestId(`${prefix}-photo-pinch`) as any).handlers;
  const pan = (getByGestureTestId(`${prefix}-photo-pan`) as any).handlers;
  const transform = () => renderer.root.findByType(Image).props.style[1].transform;
  act(() => {
    pinch.onStart({ scale: 1, focalX: 50, focalY: 50, numberOfPointers: 2 });
    pinch.onUpdate({ scale: 2, focalX: 60, focalY: 55, numberOfPointers: 2 });
    pan.onStart(); // A concurrent pan must not overwrite the pinch origin.
    pinch.onUpdate({ scale: 2.2, focalX: 62, focalY: 56, numberOfPointers: 2 });
  });
  expect(transform()).toEqual([{ translateX: 12 }, { translateY: 6 }, { scale: 2.2 }]);
  const beforeRelease = transform();
  act(() => {
    pinch.onUpdate({ scale: 2.17, focalX: 99, focalY: 90, numberOfPointers: 1 });
    pinch.onFinalize({}, true);
    pan.onUpdate({ translationX: 30, translationY: 25 });
    pan.onEnd?.({ velocityX: 500, velocityY: 400 });
    pan.onFinalize?.({}, true);
  });
  expect(transform()).toEqual(beforeRelease);
  if (mode === 'composer') expect(onFramingChange).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 2.2 }));
  await act(async () => renderer.unmount());
  jest.restoreAllMocks();
});
