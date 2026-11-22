import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { StyleSheet, View } from 'react-native';

let mockDark = false;
jest.mock('../src/context/AppearanceContext', () => ({
  useAppearance: () => ({ theme: {
    dark: mockDark,
    colors: { primary: '#111111', onPrimary: '#FFFFFF', error: '#FFB4AB', surfaceVariant: '#242424' },
  } }),
}));

jest.mock('../src/hooks/useReducedMotion', () => () => true);

import RoundupSwitch from '../src/components/RoundupSwitch';

test('shared switch reports the next value and reflects controlled state', async () => {
  const onValueChange = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <RoundupSwitch accessibilityLabel="Allow comments" onValueChange={onValueChange} value={false} />,
    );
  });

  const switchNode = renderer.root.findAllByProps({ accessibilityLabel: 'Allow comments' })
    .find(node => typeof node.props.onPress === 'function');
  expect(switchNode).toBeDefined();
  expect(switchNode?.props.accessibilityState.checked).toBe(false);
  await act(async () => { switchNode?.props.onPress(); });
  expect(onValueChange).toHaveBeenCalledWith(true);

  await act(async () => {
    renderer.update(<RoundupSwitch accessibilityLabel="Allow comments" onValueChange={onValueChange} value />);
  });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Allow comments' })
    .find(node => typeof node.props.onPress === 'function')?.props.accessibilityState.checked).toBe(true);
  await act(async () => { renderer.unmount(); });
});

test('decorative switch leaves accessibility and taps to its parent', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<RoundupSwitch value />);
  });
  expect(renderer.root.findAllByProps({ accessibilityRole: 'switch' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('dark-mode on switches use light purple without changing off or danger colors', async () => {
  mockDark = true;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const colors = () => renderer.root.findAllByType(View)
    .map(node => StyleSheet.flatten(node.props.style)?.backgroundColor);
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<RoundupSwitch value />); });
    expect(colors()).toContain('#D0BCFF');
    await act(async () => { renderer.update(<RoundupSwitch value={false} />); });
    expect(colors()).toContain('#242424');
    expect(colors()).not.toContain('#D0BCFF');
    await act(async () => { renderer.update(<RoundupSwitch value tone="danger" />); });
    expect(colors()).toContain('#FFB4AB');
  } finally {
    mockDark = false;
    await act(async () => { renderer.unmount(); });
  }
});
