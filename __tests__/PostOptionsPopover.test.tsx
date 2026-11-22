import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Animated, Modal, StyleSheet, Text } from 'react-native';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

import PostOptionsPopover, { type PostOptionsAnchor } from '../src/components/PostOptionsPopover';

test('delete for me uses the normal menu colour while unsend stays destructive', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<PostOptionsPopover
        actions={['copy_message', 'delete_for_me', 'unsend_message']}
        anchor={{ right: 12, top: 80 }} isOwner onAction={jest.fn()} onClose={jest.fn()} />);
    });
    const labelColor = (label: string) => StyleSheet.flatten(
      renderer.root.findByProps({ accessibilityLabel: label }).findByType(Text).props.style,
    ).color;
    expect(labelColor('Delete for me')).toBe(labelColor('Copy'));
    expect(labelColor('Unsend message')).not.toBe(labelColor('Copy'));
    const menu = renderer.root.findAll(node => node.props.accessibilityViewIsModal === true)
      .map(node => StyleSheet.flatten(node.props.style)).find(style => style?.width === 184);
    expect(menu).toMatchObject({ width: 184, borderRadius: 16, paddingVertical: 5 });
    expect(menu?.borderWidth).toBeUndefined();
    const copy = renderer.root.findByProps({ accessibilityLabel: 'Copy' });
    expect(StyleSheet.flatten(copy.props.style({ pressed: false }))).toMatchObject({ minHeight: 43, paddingHorizontal: 16, gap: 12 });
    expect(StyleSheet.flatten(copy.findByType(Text).props.style)).toMatchObject({ fontSize: 14, fontWeight: '600' });
  } finally { await act(async () => renderer?.unmount()); }
});

test('post options animate out and an old close cannot hide a reopened menu', async () => {
  const closeCallbacks: Array<(result: { finished: boolean }) => void> = [];
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => {
      if (callback) closeCallbacks.push(callback);
    },
    stop: () => undefined,
  } as any));
  const spring = jest.spyOn(Animated, 'spring').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => callback?.({ finished: true }),
    stop: () => undefined,
  } as any));
  const anchor: PostOptionsAnchor = { right: 12, top: 80 };
  const renderMenu = (nextAnchor: PostOptionsAnchor | null) => (
    <PostOptionsPopover anchor={nextAnchor} isOwner onAction={jest.fn()} onClose={jest.fn()} />
  );
  let renderer!: ReactTestRenderer.ReactTestRenderer;

  try {
    await act(async () => { renderer = ReactTestRenderer.create(renderMenu(anchor)); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);

    await act(async () => { renderer.update(renderMenu(null)); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);

    await act(async () => { renderer.update(renderMenu(anchor)); });
    await act(async () => { closeCallbacks[0]?.({ finished: true }); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(true);

    await act(async () => { renderer.update(renderMenu(null)); });
    await act(async () => { closeCallbacks[1]?.({ finished: true }); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  } finally {
    await act(async () => { renderer?.unmount(); });
    timing.mockRestore();
    spring.mockRestore();
  }
});

test('message info is available from the message menu', async () => {
  const onAction = jest.fn();
  const animationFrame = jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(callback => {
    callback(0);
    return 0;
  });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <PostOptionsPopover
          actions={['message_info']}
          anchor={{ right: 12, top: 80 }}
          isOwner
          onAction={onAction}
          onClose={jest.fn()}
        />,
      );
    });
    const info = renderer.root.findByProps({ accessibilityLabel: 'Message info' });
    await act(async () => { info.props.onPress(); });
    expect(onAction).toHaveBeenCalledWith('message_info');
  } finally {
    await act(async () => { renderer?.unmount(); });
    animationFrame.mockRestore();
  }
});

test('closing owner menu does not flash non-owner options', async () => {
  const closeCallbacks: Array<(result: { finished: boolean }) => void> = [];
  const timing = jest.spyOn(Animated, 'timing').mockImplementation(() => ({
    start: (callback?: (result: { finished: boolean }) => void) => {
      if (callback) closeCallbacks.push(callback);
    },
    stop: () => undefined,
  } as any));
  const spring = jest.spyOn(Animated, 'spring').mockImplementation(() => ({
    start: () => undefined,
    stop: () => undefined,
  } as any));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <PostOptionsPopover anchor={{ right: 12, top: 80 }} isOwner onAction={jest.fn()} onClose={jest.fn()} />,
      );
    });
    await act(async () => {
      renderer.update(<PostOptionsPopover anchor={null} isOwner={false} onAction={jest.fn()} onClose={jest.fn()} />);
    });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Edit post' })).toBeTruthy();
    expect(renderer.root.findByProps({ accessibilityLabel: 'Delete post' })).toBeTruthy();
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Report post' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Block user' })).toHaveLength(0);

    await act(async () => { closeCallbacks[0]?.({ finished: true }); });
    expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  } finally {
    await act(async () => { renderer?.unmount(); });
    timing.mockRestore();
    spring.mockRestore();
  }
});
