import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, Animated } from 'react-native';

import RoundupAlertHost from '../src/components/RoundupAlertHost';
import { installRoundupAlertBridge } from '../src/services/roundupAlert';

test('a rapid double tap invokes a destructive alert action only once', async () => {
  installRoundupAlertBridge();
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => callback?.({ finished: true }),
    stop: () => undefined,
  } as any));
  const action = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<RoundupAlertHost />); });
  await act(async () => {
    Alert.alert('Delete post?', 'This cannot be undone.', [{ text: 'Delete', style: 'destructive', onPress: action }]);
  });
  const deleteButton = renderer.root.findByProps({ accessibilityLabel: 'Delete' });
  await act(async () => {
    deleteButton.props.onPress();
    deleteButton.props.onPress();
  });
  expect(action).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
  timing.mockRestore();
});

test('a non-cancelable dialog does not expose an outside dismiss action', async () => {
  installRoundupAlertBridge();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<RoundupAlertHost />); });
  await act(async () => {
    Alert.alert('Uploading', 'Please wait.', [{ text: 'OK' }], { cancelable: false });
  });

  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Dismiss alert' })).toHaveLength(0);
  expect(renderer.root.findByProps({ accessibilityLabel: 'OK' })).toBeTruthy();

  await act(async () => { renderer.unmount(); });
});
