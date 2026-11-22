import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { Image } from 'react-native';
import ProfileContentTabs from '../src/components/ProfileContentTabs';
import ProfileLayoutToggle from '../src/components/ProfileLayoutToggle';
import ProfilePostGridTile from '../src/components/ProfilePostGridTile';
import type { PostRow } from '../src/services/appwriteContent';

jest.mock('../src/services/appwriteContent', () => ({
  getPostMediaUrls: (post: any) => post.mediaUrls || (post.mediaUrl ? [post.mediaUrl] : []),
  getPostMediaThumbnailUrls: (post: any) => post.thumbnailUrl ? [post.thumbnailUrl] : [],
  isStandaloneVideoPost: (post: any) => post.mediaType === 'video',
}));

test('profile section controls keep all tabs and offer reversible grid/list actions', async () => {
  const toggle = jest.fn();
  const change = jest.fn();
  const props = { activeTab: 'posts' as const, counts: { posts: 4, vids: 2, text: 1, tagged: 0 }, countsLoaded: true, onChange: change };
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<><ProfileContentTabs {...props} /><ProfileLayoutToggle grid={false} onPress={toggle} /></>); });
  for (const label of ['Posts', 'Vids', 'Brief posts', 'Tagged posts']) {
    expect(tree.root.findAllByProps({ accessibilityLabel: label }).length).toBeGreaterThan(0);
  }
  await act(async () => { tree.root.findAllByProps({ accessibilityLabel: 'Show posts in grid' })[0].props.onPress(); });
  expect(toggle).toHaveBeenCalledTimes(1);
  await act(async () => { tree.update(<><ProfileContentTabs {...props} /><ProfileLayoutToggle grid onPress={toggle} /></>); });
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Show scrolling posts' }).length).toBeGreaterThan(0);
  await act(async () => { tree.unmount(); });
});

test('media grid uses its thumbnail and opens only the selected post', async () => {
  const open = jest.fn();
  const post = { $id: 'selected', mediaType: 'video', mediaUrl: 'https://video.test/stream.m3u8', viewCount: 7 } as PostRow;
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ProfilePostGridTile post={post} thumbnail="https://image.test/poster.jpg" onPress={open} portrait />); });
  expect(tree.root.findByType(Image).props.source.uri).toBe('https://image.test/poster.jpg');
  await act(async () => { tree.root.findAllByProps({ accessibilityLabel: 'Open vid' })[0].props.onPress(); });
  expect(open).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
});

test('brief post grid shows readable content rather than a missing media placeholder', async () => {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<ProfilePostGridTile post={{ $id: 'brief', caption: 'A real thought', mediaType: 'text' } as PostRow} onPress={jest.fn()} />); });
  expect(tree.root.findAllByType(Image)).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).toContain('A real thought');
  await act(async () => { tree.unmount(); });
});
