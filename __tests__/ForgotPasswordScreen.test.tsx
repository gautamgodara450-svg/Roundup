import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { ScrollView } from 'react-native';

jest.mock('react-native-safe-area-context', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return { SafeAreaView: ({ children, ...props }: any) => ReactModule.createElement(Native.View, props, children) };
});
jest.mock('react-native-paper', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return { TextInput: (props: any) => ReactModule.createElement(Native.TextInput, props) };
});
jest.mock('../src/components/MotionPressable', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ({ children, ...props }: any) => ReactModule.createElement(Native.Pressable, props, children);
});
jest.mock('../src/components/RoundupLoader', () => () => null);
jest.mock('../src/services/appwriteAuth', () => ({ requestPasswordRecovery: jest.fn() }));

import ForgotPasswordScreen from '../src/screens/ForgotPasswordScreen';
import { roundupLightTheme } from '../src/theme/material3';

test('password recovery keeps its form scrollable above the keyboard', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ForgotPasswordScreen navigation={{ goBack: jest.fn() }} />);
  });

  const scroll = renderer.root.findByType(ScrollView);
  expect(scroll.props.keyboardShouldPersistTaps).toBe('handled');
  expect(scroll.props.keyboardDismissMode).toBe('on-drag');
  expect(renderer.root.findByProps({ accessibilityLabel: 'Email address' }).props.outlineColor)
    .toBe(roundupLightTheme.colors.outline);

  await act(async () => { renderer.unmount(); });
});
