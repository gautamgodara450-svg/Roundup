import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';
import useNavigationScrollMotion, { NAVIGATION_COMPACT_EVENT, setNavigationCompact } from '../src/hooks/useNavigationScrollMotion';

test('navigation compacts on sustained downward scroll, expands on tap/up, and does not emit every frame', async () => {
  let motion!: ReturnType<typeof useNavigationScrollMotion>;
  function Probe() { motion = useNavigationScrollMotion('Home'); return null; }
  const changes = jest.fn();
  setNavigationCompact('Home', false);
  const subscription = DeviceEventEmitter.addListener(NAVIGATION_COMPACT_EVENT, changes);
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Probe />); });
    motion.onOffset(40);
    expect(changes).toHaveBeenLastCalledWith({ tab: 'Home', compact: true });
    motion.onOffset(60);
    motion.onOffset(80);
    expect(changes).toHaveBeenCalledTimes(1);
    setNavigationCompact('Home', false);
    expect(changes).toHaveBeenLastCalledWith({ tab: 'Home', compact: false });
    motion.onOffset(120);
    expect(changes).toHaveBeenLastCalledWith({ tab: 'Home', compact: true });
    motion.onOffset(70);
    expect(changes).toHaveBeenLastCalledWith({ tab: 'Home', compact: false });
    motion.onOffset(-20);
    expect(changes).toHaveBeenCalledTimes(4);
  } finally {
    subscription.remove();
    setNavigationCompact('Home', false);
    await act(async () => { tree?.unmount(); });
  }
});
