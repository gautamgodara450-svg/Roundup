import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('react-native-paper', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  const MockInput = (props: any) => ReactModule.createElement(Native.View, null,
    ReactModule.createElement(Native.TextInput, props), props.right);
  MockInput.Icon = (props: any) => ReactModule.createElement(Native.Pressable, props);
  return { TextInput: MockInput };
});

import PasswordField from '../src/components/PasswordField';

test('password field reveals and hides input while preserving submit behavior', async () => {
  const onSubmitEditing = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<PasswordField label="New password" onSubmitEditing={onSubmitEditing} value="secret123" />);
    });
    const input = renderer.root.findAll(node => node.props.mode === 'outlined')[0];
    expect(input).toBeDefined();
    expect(input.props.label).toBe('New password');
    expect(input.props.secureTextEntry).toBe(true);
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Show password' }).props.onPress());
    expect(renderer.root.findAll(node => node.props.mode === 'outlined')[0].props.secureTextEntry).toBe(false);
    expect(renderer.root.findByProps({ accessibilityLabel: 'Hide password' })).toBeDefined();
    await act(async () => renderer.root.findAll(node => node.props.mode === 'outlined')[0].props.onSubmitEditing());
    expect(onSubmitEditing).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
  }
});
