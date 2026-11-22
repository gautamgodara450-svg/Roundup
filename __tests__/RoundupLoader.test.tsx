import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Animated, Image, StyleSheet, Text } from 'react-native';

jest.mock('../src/hooks/useReducedMotion', () => () => true);

import RoundupLoader from '../src/components/RoundupLoader';

test('micro loaders reserve space without artwork or animation', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<RoundupLoader size="small" />); });
  expect(renderer.root.findAllByType(Image)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ accessibilityRole: 'progressbar' })).toHaveLength(0);
  await act(async () => renderer.unmount());
});

test('short requests do not flash a full loading graphic', async () => {
  jest.useFakeTimers();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<RoundupLoader />); });
    const shell = () => renderer.root.findByProps({ accessibilityRole: 'progressbar' });
    expect(StyleSheet.flatten(shell().props.style).opacity).toBe(0);
    await act(async () => { jest.advanceTimersByTime(180); });
    expect(StyleSheet.flatten(shell().props.style).opacity).toBe(1);
  } finally {
    await act(async () => renderer?.unmount());
    jest.useRealTimers();
  }
});

test('branded loading state stays static when reduced motion is enabled', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  let renderer!: ReactTestRenderer.ReactTestRenderer;

  await act(async () => {
    renderer = ReactTestRenderer.create(<RoundupLoader label="Loading feed" />);
  });

  expect(renderer.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityLabel).toBe('Loading feed');
  expect(renderer.root.findAllByType(Text)).toHaveLength(0);
  expect(loop).not.toHaveBeenCalled();
  expect(StyleSheet.flatten(renderer.root.findByType(Image).props.style).tintColor).toBeUndefined();

  await act(async () => { renderer.unmount(); });
  loop.mockRestore();
});
