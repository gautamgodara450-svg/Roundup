import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Keyboard, Platform } from 'react-native';
import useInputFocusRecovery from '../src/hooks/useInputFocusRecovery';

let mockScreenFocused = true;
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    require('react').useEffect(() => mockScreenFocused ? effect() : undefined, [effect, mockScreenFocused]);
  },
}));

const listeners = new Set<() => void>();
const originalOS = Platform.OS;
let listenerSpy: jest.SpyInstance;
function makeInput() {
  let focused = false;
  let keyboardOpens = 0;
  return {
    focus: jest.fn(() => { if (!focused) { focused = true; keyboardOpens += 1; } }),
    blur: jest.fn(() => { focused = false; }),
    isFocused: () => focused,
    get keyboardOpens() { return keyboardOpens; },
  };
}
function Harness({ inputs, onHide, navigation }: { inputs: { current: ReturnType<typeof makeInput> | null }[]; onHide?: () => void;
  navigation?: { addListener: (event: 'beforeRemove', callback: () => void) => () => void } }) {
  useInputFocusRecovery(inputs, onHide, navigation);
  return null;
}
beforeEach(() => {
  mockScreenFocused = true;
  listeners.clear();
  Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
  listenerSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((_event, callback: any) => {
    listeners.add(callback);
    return { remove: () => { listeners.delete(callback); } } as ReturnType<typeof Keyboard.addListener>;
  });
});
afterEach(() => {
  listenerSpy.mockRestore();
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
});

test('Android keyboard Back releases stale focus so one tap can reopen the same input', async () => {
  const input = makeInput();
  const onHide = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Harness inputs={[{ current: input }]} onHide={onHide} />); });
  input.focus();
  input.focus(); // Model RN: focus() on an already-focused input cannot reopen IME.
  expect(input.keyboardOpens).toBe(1);
  await act(async () => { listeners.forEach(listener => listener()); });
  expect(input.blur).toHaveBeenCalledTimes(1);
  input.focus();
  expect(input.keyboardOpens).toBe(2);
  expect(onHide).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
});

test('leaving and returning preserves the mounted form but clears focus, without autofocus', async () => {
  const input = makeInput();
  const inputs = [{ current: input }];
  const nextScreenInput = makeInput();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Harness inputs={inputs} />); });
  input.focus();
  nextScreenInput.focus();
  mockScreenFocused = false;
  await act(async () => { tree.update(<Harness inputs={inputs} />); });
  expect(input.isFocused()).toBe(false);
  expect(nextScreenInput.isFocused()).toBe(true);
  expect(listeners.size).toBe(0);
  mockScreenFocused = true;
  await act(async () => { tree.update(<Harness inputs={inputs} />); });
  expect(input.focus).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(1);
  input.focus();
  expect(input.keyboardOpens).toBe(2);
  await act(async () => { tree.unmount(); });
  expect(listeners.size).toBe(0);
});

test('only the focused field blurs when a multi-input profile keyboard closes', async () => {
  const inputs = [makeInput(), makeInput(), makeInput()];
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Harness inputs={inputs.map(current => ({ current }))} />); });
  inputs[1].focus();
  await act(async () => { listeners.forEach(listener => listener()); });
  expect(inputs[0].blur).not.toHaveBeenCalled();
  expect(inputs[1].blur).toHaveBeenCalledTimes(1);
  expect(inputs[2].blur).not.toHaveBeenCalled();
  await act(async () => { tree.unmount(); });
});

test('iOS keyboard events do not force an Android-style blur', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  const input = makeInput();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Harness inputs={[{ current: input }]} />); });
  input.focus();
  await act(async () => { listeners.forEach(listener => listener()); });
  expect(input.blur).not.toHaveBeenCalled();
  await act(async () => { tree.unmount(); });
});

test('native-stack unmount still releases the captured input after React clears its ref', async () => {
  const input = makeInput();
  const inputRef: { current: ReturnType<typeof makeInput> | null } = { current: input };
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<Harness inputs={[inputRef]} />); });
  input.focus();
  inputRef.current = null; // Host refs detach before passive unmount cleanup.
  await act(async () => { tree.unmount(); });
  expect(input.blur).toHaveBeenCalledTimes(1);
  expect(input.isFocused()).toBe(false);
});

test('beforeRemove dismisses the keyboard while the screen input is still mounted', async () => {
  const input = makeInput();
  let beforeRemove!: () => void;
  const unsubscribe = jest.fn();
  const navigation = { addListener: jest.fn((_event: 'beforeRemove', callback: () => void) => {
    beforeRemove = callback;
    return unsubscribe;
  }) };
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  let tree!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = Renderer.create(<Harness inputs={[{ current: input }]} navigation={navigation} />); });
    input.focus();
    await act(async () => { beforeRemove(); });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(input.isFocused()).toBe(false);
    await act(async () => { tree.unmount(); });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  } finally { dismiss.mockRestore(); }
});
