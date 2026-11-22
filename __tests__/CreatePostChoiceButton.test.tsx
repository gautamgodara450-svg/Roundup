import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Animated, Modal, Text } from 'react-native';

jest.mock('react-native', () => {
  const MockReact = require('react');
  const Native = jest.requireActual('react-native');
  const Trigger = MockReact.forwardRef((props: any, ref: any) => {
    MockReact.useImperativeHandle(ref, () => ({
      measureInWindow: (callback: (...values: number[]) => void) => callback(20, 30, 40, 40),
    }));
    return MockReact.createElement(Native.TouchableOpacity, props);
  });
  return new Proxy(Native, {
    get(target, property) {
      return property === 'TouchableOpacity' ? Trigger : Reflect.get(target, property);
    },
  });
});

import CreatePostChoiceButton from '../src/components/CreatePostChoiceButton';

test('a stale close animation cannot hide a newly opened create menu', async () => {
  let finishClose: ((result: { finished: boolean }) => void) | undefined;
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => { finishClose = callback; },
    stop: () => undefined,
  } as any));
  const spring = jest.spyOn(Animated, 'spring').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => callback?.({ finished: true }),
    stop: () => undefined,
  } as any));
  const onSelect = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <CreatePostChoiceButton accessibilityLabel="Create a post" onSelect={onSelect}>
          <Text>New post</Text>
        </CreatePostChoiceButton>,
      );
    });
    const trigger = renderer.root.findAllByProps({ accessibilityLabel: 'Create a post' })
      .find(node => typeof node.props.onPress === 'function');
    if (!trigger) throw new Error('Create trigger is missing');
    await act(async () => { trigger.props.onPress(); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);
    const backdrop = renderer.root.findAllByProps({ accessibilityLabel: 'Close create menu' })
      .find(node => typeof node.props.onPress === 'function');
    if (!backdrop) throw new Error('Menu backdrop is missing');
    await act(async () => { backdrop.props.onPress(); });
    const brief = renderer.root.findAllByProps({ accessibilityLabel: 'Create brief post' })
      .find(node => typeof node.props.onPress === 'function');
    await act(async () => { brief?.props.onPress(); });
    expect(onSelect).not.toHaveBeenCalled();
    await act(async () => { trigger.props.onPress(); });
    await act(async () => { finishClose?.({ finished: true }); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);
  } finally {
    await act(async () => { renderer?.unmount(); });
    timing.mockRestore();
    spring.mockRestore();
  }
});

test('rapid option taps only select a post type once', async () => {
  const spring = jest.spyOn(Animated, 'spring').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => callback?.({ finished: true }),
    stop: () => undefined,
  } as any));
  const onSelect = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <CreatePostChoiceButton accessibilityLabel="Create a post" onSelect={onSelect}>
          <Text>New post</Text>
        </CreatePostChoiceButton>,
      );
    });
    const trigger = renderer.root.findAllByProps({ accessibilityLabel: 'Create a post' })
      .find(node => typeof node.props.onPress === 'function');
    if (!trigger) throw new Error('Create trigger is missing');
    await act(async () => { trigger.props.onPress(); });
    const brief = renderer.root.findAllByProps({ accessibilityLabel: 'Create brief post' })
      .find(node => typeof node.props.onPress === 'function');
    if (!brief) throw new Error('Brief option is missing');
    await act(async () => {
      brief.props.onPress();
      brief.props.onPress();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('brief');
  } finally {
    await act(async () => { renderer?.unmount(); });
    spring.mockRestore();
  }
});
