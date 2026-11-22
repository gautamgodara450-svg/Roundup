import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { FlatList, Keyboard, View } from 'react-native';

const mockListTrendingPosts = jest.fn();
jest.mock('../src/services/appwrite', () => ({ clearAppwriteReadCache: jest.fn() }));
const mockHydratePostPlayback = jest.fn(async (rows: Record<string, unknown>[]) => rows);

jest.mock('@react-navigation/native', () => {
  const MockReact = require('react');
  const navigation = jest.requireActual('@react-navigation/native');
  return { ...navigation, useFocusEffect: (callback: () => void | (() => void)) => MockReact.useEffect(callback, [callback]) };
});

jest.mock('../src/context/AppDataContext', () => ({
  useAppConnections: jest.fn(() => ({ connections: [] })),
}));
jest.mock('../src/components/InlineFollowButton', () => 'InlineFollowButton');
jest.mock('../src/services/appwriteSafety', () => ({
  listBlockedUserIds: jest.fn(async () => new Set<string>()),
}));
jest.mock('../src/services/feedPreferences', () => ({
  getFeedPreferences: jest.fn(async () => ({ hiddenPostIds: [], notInterestedAuthors: {} })),
}));
jest.mock('../src/services/appwriteSocial', () => ({
  searchProfiles: jest.fn(async () => [{ $id: 'alice', name: 'Alice', username: 'alice', avatarUrl: '' }]),
}));
jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(),
}));
jest.mock('../src/services/appwriteRealtime', () => ({
  subscribeToProfileRows: jest.fn(() => () => undefined),
}));
jest.mock('../src/services/appwriteContent', () => ({
  listTrendingPosts: (...args: unknown[]) => mockListTrendingPosts(...args),
  hydratePostPlayback: (rows: Record<string, unknown>[]) => mockHydratePostPlayback(rows),
  postContainsVideo: (post: { mediaType?: string; mediaTypes?: string[] }) =>
    post.mediaType === 'video' || post.mediaType === 'video_landscape' || post.mediaTypes?.some(type => type === 'video' || type === 'video_landscape'),
  getPostInteractionSettings: (post: { interactionSettings?: string }) => ({ viewCount: post.interactionSettings !== 'hide' }),
  getPostMediaThumbnailUrls: (post: { mediaUrl?: string; playbackThumbnailUrl?: string }) => [post.playbackThumbnailUrl || post.mediaUrl || ''],
  isStandaloneVideoPost: (post: { mediaType?: string; mediaUrl?: string; mediaUrls?: string[] }) =>
    (post.mediaType === 'video' || post.mediaType === 'video_landscape') &&
    (post.mediaUrls?.length ?? (post.mediaUrl ? 1 : 0)) === 1,
}));

import { getCurrentAppwriteUser } from '../src/services/appwriteAuth';
import type { AppwriteUser } from '../src/services/appwriteAuth';
import { searchProfiles } from '../src/services/appwriteSocial';
import SearchScreen from '../src/screens/SearchScreen';
import { clearAppwriteReadCache } from '../src/services/appwrite';
import { useAppConnections } from '../src/context/AppDataContext';

test('shows every available suggestion in a scrollable list instead of limiting it to three', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  const connections = Array.from({ length: 18 }, (_, index) => ({
    id: `person-${index}`, name: `Person ${index}`, username: `@person${index}`, image: '', following: false, followsYou: false, online: false,
  }));
  jest.mocked(useAppConnections).mockReturnValue({ connections, currentUserId: 'viewer' });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
    await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Search people' }).props.onFocus(); });
    const list = renderer.root.findByType(FlatList);
    expect(list.props.data).toHaveLength(18);
    expect(list.props.keyboardDismissMode).toBe('on-drag');
    expect(list.props.keyboardShouldPersistTaps).toBe('always');
    expect(list.props.scrollEnabled).not.toBe(false);
    expect(list.props.style).toEqual(expect.objectContaining({ flex: 1 }));
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.mocked(useAppConnections).mockReturnValue({ connections: [], currentUserId: '' });
  }
});

beforeEach(() => {
  jest.mocked(clearAppwriteReadCache).mockClear();
  mockListTrendingPosts.mockReset().mockResolvedValue({ rows: [] });
  mockHydratePostPlayback.mockReset().mockImplementation(async rows => rows);
});

test('search opens on public post discovery and waits for a tap before focusing the keyboard', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{
    $id: 'post-1', authorId: 'creator', mediaUrl: 'https://example.com/photo.jpg', visibility: 'public',
  }] });
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  await act(async () => { await Promise.resolve(); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'Search people' }).props.autoFocus).toBeUndefined();
  const input = renderer.root.findByProps({ accessibilityLabel: 'Search people' });
  expect(input.props.onPressIn).toEqual(expect.any(Function));
  let searchTarget = input.parent;
  while (searchTarget && !searchTarget.props.onPress) searchTarget = searchTarget.parent;
  expect(searchTarget?.props.onPress).toEqual(expect.any(Function));
  const trendingPost = renderer.root.findByProps({ accessibilityLabel: 'Open trending post' });
  await act(async () => trendingPost.props.onPress());
  expect(navigate).toHaveBeenCalledWith('SharedPost', { postId: 'post-1', userId: 'creator', focusedOnly: true });
  await act(async () => { renderer.unmount(); });
});

test('a standalone trending video opens the local video viewer and preserves Search back stack', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{
    $id: 'vid-1', authorId: 'creator', mediaType: 'video', mediaUrl: 'https://example.com/video.m3u8', visibility: 'public',
  }] });
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Open trending post' }).props.onPress(); });
  expect(navigate).toHaveBeenCalledWith('HomeVideoViewer', { focusPostId: 'vid-1' });
  await act(async () => { renderer.unmount(); });
});

test('trending videos request signed thumbnails without blocking the grid', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{
    $id: 'video-1', authorId: 'creator', mediaType: 'video', mediaUrl: 'https://stream.mux.com/asset.m3u8', visibility: 'public',
  }] });
  mockHydratePostPlayback.mockImplementationOnce(async rows => rows.map(row => ({ ...row, playbackThumbnailUrl: 'https://image.mux.com/asset/thumbnail.jpg?token=signed' })));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  expect(mockHydratePostPlayback).toHaveBeenCalledTimes(1);
  expect(renderer.root.findAllByProps({ uri: 'https://image.mux.com/asset/thumbnail.jpg?token=signed' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test('a trending brief opens the full brief post and comments', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{
    $id: 'brief-1', authorId: 'creator', mediaUrl: '', mediaType: 'text', caption: 'A brief', visibility: 'public',
  }] });
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Open trending post' }).props.onPress(); });
  expect(navigate).toHaveBeenCalledWith('BriefPost', { postId: 'brief-1' });
  await act(async () => { renderer.unmount(); });
});

test('search starts while viewer context loads but hides people until the block list is ready', async () => {
  jest.useFakeTimers();
  let resolveUser!: (user: AppwriteUser) => void;
  jest.mocked(getCurrentAppwriteUser).mockReturnValueOnce(new Promise(resolve => { resolveUser = resolve; }) as ReturnType<typeof getCurrentAppwriteUser>);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
    await act(async () => {
      renderer.root.findByProps({ accessibilityLabel: 'Search people' }).props.onChangeText('alice');
    });
    await act(async () => { jest.advanceTimersByTime(260); });

    expect(searchProfiles).toHaveBeenCalledWith('alice');
    expect(renderer.root.findAllByProps({ accessibilityLabel: "Open Alice's profile" })).toHaveLength(0);

    await act(async () => { resolveUser({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' }); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: "Open Alice's profile" }).length).toBeGreaterThan(0);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('closing the keyboard keeps the people list open instead of returning to trending', async () => {
  const keyboardListener = jest.spyOn(Keyboard, 'addListener');
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{
    $id: 'post-2', authorId: 'creator', mediaUrl: 'https://example.com/photo.jpg', visibility: 'public',
  }] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  const input = renderer.root.findByProps({ accessibilityLabel: 'Search people' });
  await act(async () => { input.props.onFocus(); });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Open trending post' })).toHaveLength(0);
  await act(async () => {
    input.props.onBlur?.();
    keyboardListener.mock.calls.find(([event]) => event === 'keyboardDidHide')?.[1]({} as never);
  });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Open trending post' })).toHaveLength(0);
  expect(renderer.root.findByType(FlatList).props.numColumns).not.toBe(3);
  await act(async () => { renderer.unmount(); });
  keyboardListener.mockRestore();
});

test('pull refresh replaces discovery content and stays refreshing until the request finishes', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  let finishRefresh!: (page: { rows: unknown[] }) => void;
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{ $id: 'old', authorId: 'creator', mediaUrl: 'https://example.com/old.jpg', visibility: 'public' }] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  mockListTrendingPosts.mockImplementationOnce(() => new Promise(resolve => { finishRefresh = resolve; }));
  let refresh!: Promise<void>;
  await act(async () => { refresh = renderer.root.findByType(FlatList).props.refreshControl.props.onRefresh(); });
  expect(clearAppwriteReadCache).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(FlatList).props.refreshControl.props.refreshing).toBe(true);
  expect(renderer.root.findByType(FlatList).props.data[0].$id).toBe('old');
  await act(async () => { finishRefresh({ rows: [{ $id: 'new', authorId: 'creator', mediaUrl: 'https://example.com/new.jpg', visibility: 'public' }] }); await refresh; });
  expect(renderer.root.findByType(FlatList).props.refreshControl.props.refreshing).toBe(false);
  expect(renderer.root.findByType(FlatList).props.data.map((post: { $id: string }) => post.$id)).toEqual(['new']);
  await act(async () => renderer.unmount());
});

test('discovery paginates without displaying view counts', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [
    { $id: 'first', authorId: 'viewer', mediaUrl: 'https://example.com/1.jpg', visibility: 'public', viewCount: 42 },
    { $id: 'hidden-count', authorId: 'creator', mediaUrl: 'https://example.com/2.jpg', visibility: 'public', viewCount: 99, interactionSettings: 'hide' },
  ], nextCursor: 'next' }).mockResolvedValueOnce({ rows: [
    { $id: 'brief', authorId: 'creator', mediaUrl: '', caption: 'A brief post', visibility: 'public', viewCount: 7 },
  ] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  expect(renderer.root.findAllByProps({ children: 42 })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ children: 99 })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ children: 'Load more' })).toHaveLength(0);
  expect(renderer.root.findByType(FlatList).props.ListFooterComponent).toBeNull();
  await act(async () => { renderer.root.findByType(FlatList).props.onEndReached(); });
  expect(mockListTrendingPosts).toHaveBeenCalledWith('next');
  expect(renderer.root.findAllByProps({ children: 'A brief post' }).length).toBeGreaterThan(0);
  expect(renderer.root.findByType(FlatList).props.data).toHaveLength(3);
  await act(async () => { renderer.unmount(); });
});

test('search back returns to discovery before leaving the screen', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  const goBack = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack, navigate: jest.fn() }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Search people' }).props.onFocus(); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Go back' }).props.onPress(); });
  expect(goBack).not.toHaveBeenCalled();
  expect(renderer.root.findByType(FlatList).props.numColumns).toBe(3);
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Go back' }).props.onPress(); });
  expect(goBack).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

test('refresh advances to different discovery candidates instead of repeating the first page', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [{ $id: 'old', authorId: 'creator', visibility: 'public' }], nextCursor: 'next-page' })
    .mockResolvedValueOnce({ rows: [{ $id: 'fresh', authorId: 'creator', visibility: 'public' }], nextCursor: 'later-page' });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  await act(async () => { await renderer.root.findByType(FlatList).props.refreshControl.props.onRefresh(); });
  expect(mockListTrendingPosts).toHaveBeenLastCalledWith('next-page');
  expect(renderer.root.findByType(FlatList).props.data.map((post: { $id: string }) => post.$id)).toEqual(['fresh']);
  await act(async () => renderer.unmount());
});

test('only standalone video previews display a corner video icon', async () => {
  jest.mocked(getCurrentAppwriteUser).mockResolvedValueOnce({ $id: 'viewer', name: 'Viewer', email: 'viewer@example.com' });
  mockListTrendingPosts.mockResolvedValueOnce({ rows: [
    { $id: 'video', authorId: 'creator', mediaType: 'video', mediaUrl: 'https://example.com/video.mp4', visibility: 'public' },
    { $id: 'image', authorId: 'creator', mediaType: 'image', mediaUrl: 'https://example.com/image.jpg', visibility: 'public' },
  ] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SearchScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  expect(renderer.root.findAllByProps({ testID: 'trending-video-indicator' }).filter(node => node.type === View)).toHaveLength(1);
  await act(async () => renderer.unmount());
});
