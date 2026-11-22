import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { StatusBar } from 'react-native';
import RoundupStatusBar from '../src/components/RoundupStatusBar';

jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  const platform = { ...actual.Platform, OS: 'android', Version: 35 };
  const statusBar = { setBarStyle: jest.fn(), setHidden: jest.fn() };
  return new Proxy(actual, {
    get(target, property) {
      if (property === 'Platform') return platform;
      if (property === 'StatusBar') return statusBar;
      return Reflect.get(target, property);
    },
  });
});

test('Android edge-to-edge restores the base icon style after a viewer closes', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<>
      <RoundupStatusBar base barStyle="dark-content" hidden={false} />
      <RoundupStatusBar barStyle="light-content" backgroundColor="transparent" translucent />
    </>);
  });
  expect(StatusBar.setBarStyle).toHaveBeenLastCalledWith('light-content');
  await act(async () => {
    renderer.update(<RoundupStatusBar base barStyle="dark-content" hidden={false} />);
  });
  expect(StatusBar.setBarStyle).toHaveBeenLastCalledWith('dark-content');
  await act(async () => renderer.unmount());
});
