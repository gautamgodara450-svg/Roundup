import React, { useState } from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Pressable } from 'react-native';
import useDismissOnlyTouch from '../src/hooks/useDismissOnlyTouch';

function Example({ playback }: { playback: () => void }) {
  const [expanded, setExpanded] = useState<string | undefined>('vid');
  const { beginTouch, consumePress } = useDismissOnlyTouch(expanded, () => setExpanded(undefined));
  return <Pressable testID="player" accessibilityState={{ expanded: Boolean(expanded) }}
    onTouchStart={() => beginTouch('vid')}
    onPress={() => { if (!consumePress('vid')) playback(); }} />;
}

test('closing an expanded caption consumes the same press after a rerender, not the next tap', async () => {
  const playback = jest.fn();
  let renderer!: Renderer.ReactTestRenderer;
  await act(async () => { renderer = Renderer.create(<Example playback={playback} />); });
  const player = () => renderer.root.findByProps({ testID: 'player' });
  await act(async () => player().props.onTouchStart());
  expect(player().props.accessibilityState.expanded).toBe(false);
  await act(async () => player().props.onPress());
  expect(playback).not.toHaveBeenCalled();
  await act(async () => player().props.onTouchStart());
  await act(async () => player().props.onPress());
  expect(playback).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

test('a swipe/cancelled touch does not suppress the next normal press', async () => {
  const playback = jest.fn();
  let renderer!: Renderer.ReactTestRenderer;
  await act(async () => { renderer = Renderer.create(<Example playback={playback} />); });
  const player = () => renderer.root.findByProps({ testID: 'player' });
  await act(async () => player().props.onTouchStart()); // No press-up: scroll won.
  await act(async () => player().props.onTouchStart());
  await act(async () => player().props.onPress());
  expect(playback).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});
