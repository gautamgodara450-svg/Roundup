import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text, TouchableOpacity } from 'react-native';
import ProfileBio from '../src/components/ProfileBio';

test('profile bio expands on tap and can collapse again', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ProfileBio bio={'A long bio\nwith many\nlines\nto read'} />);
  });

  const measurement = renderer.root.findAllByType(Text).find(node => node.props.accessible === false)!;
  await act(async () => {
    measurement.props.onTextLayout({ nativeEvent: { lines: [{}, {}, {}, {}] } });
  });

  const more = renderer.root.findAllByType(TouchableOpacity)
    .find(node => node.props.accessibilityLabel === 'Expand bio')!;
  await act(async () => { more.props.onPress(); });
  expect(renderer.root.findAllByType(Text).find(node => node.props.children === 'A long bio\nwith many\nlines\nto read' && node.props.accessible !== false)?.props.numberOfLines).toBeUndefined();

  const less = renderer.root.findAllByType(TouchableOpacity)
    .find(node => node.props.accessibilityLabel === 'Show less bio')!;
  await act(async () => { less.props.onPress(); });
  expect(renderer.root.findAllByType(Text).find(node => node.props.children === 'A long bio\nwith many\nlines\nto read' && node.props.accessible !== false)?.props.numberOfLines).toBe(3);
  await act(async () => { renderer.unmount(); });
});
