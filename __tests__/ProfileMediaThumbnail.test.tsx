import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';

import ProfileMediaThumbnail from '../src/components/ProfileMediaThumbnail';

test('profile thumbnail keeps its source stable and recovers for a new photo', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ProfileMediaThumbnail uri="https://example.com/first.jpg" />);
  });
  const initial = renderer.root.findByType(Image);
  const initialSource = initial.props.source;
  await act(async () => {
    renderer.update(<ProfileMediaThumbnail uri="https://example.com/first.jpg" />);
  });
  expect(renderer.root.findByType(Image).props.source).toBe(initialSource);

  await act(async () => { initial.props.onError(); });
  expect(renderer.root.findAllByType(Image)).toHaveLength(0);
  await act(async () => {
    renderer.update(<ProfileMediaThumbnail uri="https://example.com/second.jpg" />);
  });
  expect(renderer.root.findByType(Image).props.source.uri).toBe('https://example.com/second.jpg');
  await act(async () => { renderer.unmount(); });
});
