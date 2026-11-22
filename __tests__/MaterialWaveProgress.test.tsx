import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

const mockWithRepeat = jest.fn((value: number) => value);
const mockWithTiming = jest.fn((value: number) => value);
let mockReduceMotion = false;

jest.mock('../src/hooks/useReducedMotion', () => () => mockReduceMotion);
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { createAnimatedComponent: (component: unknown) => component },
  cancelAnimation: jest.fn(),
  Easing: { linear: jest.fn() },
  useAnimatedProps: (createProps: () => object) => createProps(),
  useSharedValue: (initial: number) => require('react').useRef({ value: initial }).current,
  withRepeat: (value: number) => mockWithRepeat(value),
  withTiming: (value: number) => mockWithTiming(value),
}));

import MaterialWaveProgress from '../src/components/MaterialWaveProgress';

const props = {
  color: '#111111',
  duration: 30,
  isPlaying: true,
  position: 5,
  trackColor: '#888888',
};

describe('MaterialWaveProgress reduced motion', () => {
  beforeEach(() => {
    mockReduceMotion = false;
    mockWithRepeat.mockClear();
    mockWithTiming.mockClear();
  });

  it('advances between coarse player samples and stops predicting on pause', async () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<MaterialWaveProgress {...props} predictPlayback progressAnimationMs={500} />); });
    expect(mockWithTiming).toHaveBeenCalledWith(5.5);
    mockWithTiming.mockClear();
    await act(async () => { renderer.update(<MaterialWaveProgress {...props} predictPlayback progressAnimationMs={500} isPlaying={false} />); });
    expect(mockWithTiming).not.toHaveBeenCalled();
    await act(async () => { renderer.unmount(); });
  });

  it('caps predicted playback at duration and respects speed', async () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(<MaterialWaveProgress {...props} predictPlayback progressAnimationMs={500} playbackRate={2} />); });
    expect(mockWithTiming).toHaveBeenCalledWith(6);
    mockWithTiming.mockClear();
    await act(async () => { renderer.update(<MaterialWaveProgress {...props} position={29.9} predictPlayback progressAnimationMs={500} playbackRate={2} />); });
    expect(mockWithTiming).toHaveBeenCalledWith(30);
    await act(async () => { renderer.unmount(); });
  });

  it('keeps the playback wave static and updates progress directly when Reduce Motion is on', async () => {
    mockReduceMotion = true;
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<MaterialWaveProgress {...props} />);
    });
    expect(mockWithRepeat).not.toHaveBeenCalled();
    expect(mockWithTiming).not.toHaveBeenCalled();
    await act(async () => renderer!.unmount());
  });

  it('animates playback and progress when Reduce Motion is off', async () => {
    mockReduceMotion = false;
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<MaterialWaveProgress {...props} />);
    });
    expect(mockWithRepeat).toHaveBeenCalledTimes(1);
    expect(mockWithTiming).toHaveBeenCalledTimes(2);
    await act(async () => renderer!.unmount());
  });
});
