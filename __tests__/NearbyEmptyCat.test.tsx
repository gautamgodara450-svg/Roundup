import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Animated } from 'react-native';

jest.mock('../src/hooks/useReducedMotion', () => () => true);

import NearbyEmptyCat from '../src/components/NearbyEmptyCat';

test('nearby mascot stays still when the device requests reduced motion', async () => {
  const loop = jest.spyOn(Animated, 'loop');
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<NearbyEmptyCat />); });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Black cat playing with a ball' })).toBeTruthy();
    expect(loop).not.toHaveBeenCalled();
  } finally {
    await act(async () => { renderer?.unmount(); });
    loop.mockRestore();
  }
});

test('empty-state cat supports a compact screen-specific activity', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NearbyEmptyCat activity="message" compact />); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Black cat holding a letter' })).toBeTruthy();
  await act(async () => { renderer.unmount(); });
});
