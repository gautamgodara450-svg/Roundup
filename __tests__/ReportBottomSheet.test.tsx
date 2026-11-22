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
    return ReactModule.createElement(Native.View, { testID: 'report-bottom-sheet', animateOnMount: props.animateOnMount, enablePanDownToClose: props.enablePanDownToClose, overrideReduceMotion: props.overrideReduceMotion },
      props.children,
      ReactModule.createElement(props.footerComponent, { animatedFooterPosition: { value: 0 } }));
  });
  return {
    __esModule: true,
    default: MockBottomSheet,
    BottomSheetFlatList: ({ data, renderItem }: any) => ReactModule.createElement(Native.View, null,
      data.map((item: any, index: number) => ReactModule.createElement(ReactModule.Fragment, { key: item.id }, renderItem({ item, index })))),
    BottomSheetFooter: ({ children }: any) => ReactModule.createElement(Native.View, null, children),
  };
});

import ReportBottomSheet from '../src/components/ReportBottomSheet';

test('report sheet keeps reasons scrollable and submits only the chosen reason', async () => {
  const onClose = jest.fn();
  const onSubmit = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<ReportBottomSheet visible targetType="post" onClose={onClose} onSubmit={onSubmit} />);
    });
    expect(renderer.root.findByProps({ testID: 'report-bottom-sheet' }).props.enablePanDownToClose).toBe(true);
    expect(renderer.root.findByType(Modal).props.animationType).toBe('none');
    expect(renderer.root.findByProps({ testID: 'report-bottom-sheet' }).props.animateOnMount).toBe(false);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Fake Account' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Block User' })).toHaveLength(0);
    const submit = renderer.root.findByProps({ accessibilityLabel: 'Submit report' });
    expect(submit.props.disabled).toBe(true);

    await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Spam' }).props.onPress(); });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Submit report' }).props.disabled).toBe(false);
    await act(async () => {
      const submitAction = renderer.root.findByProps({ accessibilityLabel: 'Submit report' }).props.onPress;
      submitAction();
      submitAction();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('Spam');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});

test('report sheet closes with Android back', async () => {
  const onClose = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<ReportBottomSheet visible onClose={onClose} />); });
    await act(async () => { renderer.root.findByType(Modal).props.onRequestClose(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});
