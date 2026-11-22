import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import FeedCard from '../src/components/FeedCard';
import ProfileBriefPostCard from '../src/components/ProfileBriefPostCard';
import { hydratePostPlayback, type PostRow } from '../src/services/appwriteContent';

jest.mock('../src/components/FeedCard', () => 'FeedCard');
jest.mock('../src/services/appwriteContent', () => ({
  getPostInteractionSettings: () => ({ likeCount: true, saveCount: true }),
  getPostMediaUrls: (row: PostRow) => row.playbackUrls?.length ? row.playbackUrls : row.mediaUrls ?? (row.mediaUrl ? [row.mediaUrl] : []),
  getPostMediaThumbnailUrls: (row: PostRow) => row.mediaUrls?.map(() => row.thumbnailUrl || '') ?? [],
  postContainsVideo: (row: PostRow) => row.mediaType === 'video',
  hydratePostPlayback: jest.fn(async (rows: PostRow[]) => rows.map(row => ({ ...row, playbackUrls: ['https://example.com/authorized.m3u8'] }))),
}));

const post = {
  $id: 'brief-1',
  $createdAt: new Date().toISOString(),
  authorId: 'author-1',
  caption: '__roundup_article_title__:A%20short%20title\nA longer body',
  likeCount: 2,
  saveCount: 1,
} as PostRow;

test('profile brief post uses the Home feed card with live interactions', async () => {
  const onReact = jest.fn();
  const onSave = jest.fn();
  const onShare = jest.fn();
  const onOptions = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ProfileBriefPostCard
      navigation={{ navigate: jest.fn() }}
      currentUserId="viewer-1"
      username="alex"
      post={post}
      reaction="like"
      saved
      onReact={onReact}
      onSave={onSave}
      onShare={onShare}
      onOptions={onOptions}
    />);
  });

  const card = renderer.root.findByType(FeedCard);
  expect(card.props.images).toEqual([]);
  expect(card.props.title).toBe('A short title');
  expect(card.props.caption).toBe('A longer body');
  expect(card.props.liked).toBe(true);
  expect(card.props.saved).toBe(true);
  await act(async () => {
    card.props.onLike(post.$id);
    card.props.onSave(post.$id);
    card.props.onMore(post.$id, post.authorId, { x: 1, y: 2 });
  });
  expect(onReact).toHaveBeenCalledWith(post, 'like');
  expect(onSave).toHaveBeenCalledWith(post);
  expect(onOptions).toHaveBeenCalledWith(post, { x: 1, y: 2 });
  await act(async () => { renderer.unmount(); });
});

test('profile video opens the player and uses authorized playback when visible', async () => {
  jest.mocked(hydratePostPlayback).mockClear();
  const navigate = jest.fn();
  const videoPost = { ...post, $id: 'vid-1', mediaType: 'video', mediaUrl: 'https://example.com/raw.mp4', thumbnailUrl: 'https://example.com/poster.jpg' } as PostRow;
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<ProfileBriefPostCard
      navigation={{ navigate }}
      username="alex"
      post={videoPost}
      saved={false}
      isVisible
      onReact={jest.fn()}
      onSave={jest.fn()}
      onShare={jest.fn()}
      onOptions={jest.fn()}
    />);
  });
  const card = renderer.root.findByType(FeedCard);
  expect(card.props.images).toEqual(['https://example.com/authorized.m3u8']);
  expect(card.props.isVisible).toBe(true);
  await act(async () => renderer.update(<ProfileBriefPostCard
    navigation={{ navigate }}
    username="alex"
    post={{ ...videoPost, likeCount: 3 }}
    saved={false}
    isVisible
    onReact={jest.fn()}
    onSave={jest.fn()}
    onShare={jest.fn()}
    onOptions={jest.fn()}
  />));
  expect(renderer.root.findByType(FeedCard).props.images).toEqual(['https://example.com/authorized.m3u8']);
  expect(hydratePostPlayback).toHaveBeenCalledTimes(1);
  await act(async () => card.props.onStandaloneVideoPress('vid-1', 3.5));
  expect(navigate).toHaveBeenCalledWith('HomeVideoViewer', {
    focusPostId: 'vid-1', profileAuthorId: 'author-1', startAtSeconds: 3.5,
  });
  await act(async () => { renderer.unmount(); });
});
