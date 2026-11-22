import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';
import CatAvatar from '../src/components/CatAvatar';

test('uses the dedicated 2D cat portrait in a circular avatar crop', () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  act(() => { renderer = ReactTestRenderer.create(<CatAvatar size={48} />); });
  const avatar = renderer.root.findByType(Image);
  expect(avatar.props.source).toBe(require('../src/assets/default-cat-avatar-clean.png'));
  expect(avatar.props.style).toEqual(expect.objectContaining({ borderRadius: 24, height: 48, width: 48 }));
  act(() => renderer.unmount());
});
