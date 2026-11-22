import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Modal } from 'react-native';

jest.mock('react-native-reanimated', () => ({ ReduceMotion: { Always: 'always', Never: 'never', System: 'system' } }));
jest.mock('../src/hooks/useReducedMotion', () => () => true);

jest.mock('react-native-gesture-handler', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return {
    GestureHandlerRootView: ({ children, ...props }: any) => ReactModule.createElement(Native.View, props, children),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 12, left: 0 }),
}));

jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  const MockBottomSheet = ReactModule.forwardRef((props: any, ref: any) => {
    ReactModule.useImperativeHandle(ref, () => ({ close: props.onClose }));
    return ReactModule.createElement(Native.View, { testID: 'edit-bottom-sheet', animateOnMount: props.animateOnMount, enablePanDownToClose: props.enablePanDownToClose, overrideReduceMotion: props.overrideReduceMotion }, props.children);
  });
  const MockInput = ReactModule.forwardRef((props: any, ref: any) => ReactModule.createElement(Native.TextInput, { ...props, ref }));
  return {
    __esModule: true,
    default: MockBottomSheet,
    BottomSheetScrollView: ({ children, ...props }: any) => ReactModule.createElement(Native.ScrollView, props, children),
    BottomSheetTextInput: MockInput,
  };
});

import EditPostSheet from '../src/components/EditPostSheet';

test('caption edit stays disabled until changed, then saves and closes once', async () => {
  const onClose = jest.fn();
  const onSave = jest.fn().mockResolvedValue(undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<EditPostSheet caption="Old caption" visible onClose={onClose} onSave={onSave} />);
    });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Save post changes' }).props.disabled).toBe(true);
    expect(renderer.root.findByType(Modal).props.animationType).toBe('none');
    expect(renderer.root.findByProps({ testID: 'edit-bottom-sheet' }).props.animateOnMount).toBe(false);
    await act(async () => {
      renderer.root.findByProps({ accessibilityLabel: 'Post caption' }).props.onChangeText('New caption');
    });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Save post changes' }).props.disabled).toBe(false);
    await act(async () => {
      await renderer.root.findByProps({ accessibilityLabel: 'Save post changes' }).props.onPress();
    });
    expect(onSave).toHaveBeenCalledWith('New caption', '', { locationName: '' });
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('article edit rejects an empty title and allows Android back', async () => {
  const onClose = jest.fn();
  const onSave = jest.fn().mockResolvedValue(undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<EditPostSheet caption="Article body" title="Title" visible onClose={onClose} onSave={onSave} />);
    });
    await act(async () => {
      renderer.root.findByProps({ accessibilityLabel: 'Article title' }).props.onChangeText('');
    });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Save post changes' }).props.disabled).toBe(true);
    await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});
