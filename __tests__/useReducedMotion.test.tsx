import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { AccessibilityInfo, Text } from 'react-native';
import useReducedMotion from '../src/hooks/useReducedMotion';

function MotionValue() {
  const reduced = useReducedMotion();
  return <Text>{reduced ? 'reduced' : 'full'}</Text>;
}

test('one native listener serves multiple consumers and a late query cannot override a newer event', async () => {
  let resolveInitial!: (enabled: boolean) => void;
  let onChange!: (enabled: boolean) => void;
  const remove = jest.fn();
  const query = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockImplementation(() => new Promise(resolve => { resolveInitial = resolve; }));
  const subscribe = jest.spyOn(AccessibilityInfo, 'addEventListener')
    .mockImplementation((eventName: any, callback: any) => {
      expect(eventName).toBe('reduceMotionChanged');
      onChange = callback;
      return { remove } as any;
    });
  let first!: ReactTestRenderer.ReactTestRenderer;
  let second!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      first = ReactTestRenderer.create(<MotionValue />);
      second = ReactTestRenderer.create(<MotionValue />);
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);

    await act(async () => { onChange(true); });
    await act(async () => { resolveInitial(false); });
    expect(first.root.findByType(Text).props.children).toBe('reduced');
    expect(second.root.findByType(Text).props.children).toBe('reduced');

    await act(async () => { first.unmount(); });
    expect(remove).not.toHaveBeenCalled();
    await act(async () => { second.unmount(); });
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    query.mockRestore();
    subscribe.mockRestore();
  }
});
