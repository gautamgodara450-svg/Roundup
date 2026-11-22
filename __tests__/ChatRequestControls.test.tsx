import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { TextInput } from 'react-native';
import ChatRequestControls, { ChatRequestWarning } from '../src/components/ChatRequestControls';

test('request actions replace the composer and route to their own callbacks', async () => {
  const onAccept = jest.fn();
  const onBlock = jest.fn();
  const onProfile = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ChatRequestControls busy={false} onAccept={onAccept} onBlock={onBlock} onProfile={onProfile} />); });
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  for (const label of ['Accept message request', 'Block this account', 'View sender profile']) {
    await act(async () => { tree.root.findAllByProps({ accessibilityLabel: label })[0].props.onPress(); });
  }
  expect(onAccept).toHaveBeenCalledTimes(1);
  expect(onBlock).toHaveBeenCalledTimes(1);
  expect(onProfile).toHaveBeenCalledTimes(1);
  await act(async () => { tree.update(<ChatRequestControls busy onAccept={onAccept} onBlock={onBlock} onProfile={onProfile} />); });
  for (const label of ['Accept message request', 'Block this account', 'View sender profile']) {
    expect(tree.root.findAllByProps({ accessibilityLabel: label })[0].props.disabled).toBe(true);
  }
  await act(async () => { tree.unmount(); });
});

test('request warning explains safety and read-receipt privacy', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ChatRequestWarning />); });
  const content = JSON.stringify(tree.toJSON());
  expect(content).toContain('Take a moment before accepting');
  expect(content).toContain('personal information');
  expect(content).toContain('until you accept');
  await act(async () => { tree.unmount(); });
});
