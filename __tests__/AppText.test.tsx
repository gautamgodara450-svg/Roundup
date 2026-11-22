import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { StyleSheet, Text as NativeText, TextInput as NativeInput } from 'react-native';
import { Text, TextInput } from '../src/components/AppText';

test('compact labels have bounded scaling while retaining accessibility scaling', async () => {
  let renderer!: Renderer.ReactTestRenderer;
  await act(async () => { renderer = Renderer.create(<Text numberOfLines={1} style={{ fontWeight: '700' }}>Name</Text>); });
  const props = renderer.root.findByType(NativeText).props;
  expect(props.maxFontSizeMultiplier).toBe(1.3);
  expect(props.allowFontScaling).not.toBe(false);
  expect(StyleSheet.flatten(props.style)).toMatchObject({ flexShrink: 1, fontWeight: '700' });
  await act(async () => renderer.unmount());
});

test('body text scales further and individual text can explicitly opt into larger sizes', async () => {
  let renderer!: Renderer.ReactTestRenderer;
  await act(async () => { renderer = Renderer.create(<Text maxFontSizeMultiplier={2}>Body</Text>); });
  expect(renderer.root.findByType(NativeText).props.maxFontSizeMultiplier).toBe(2);
  await act(async () => renderer.unmount());
});

test('input retains native keyboard props and the native focus API', async () => {
  let renderer!: Renderer.ReactTestRenderer;
  await act(async () => { renderer = Renderer.create(<TextInput value="hello" multiline />); });
  expect(renderer.root.findByType(NativeInput).props).toMatchObject({ value: 'hello', multiline: true, maxFontSizeMultiplier: 1.3 });
  expect(TextInput.State).toBe(NativeInput.State);
  await act(async () => renderer.unmount());
});
