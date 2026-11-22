import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { FlatList, Image, Text } from 'react-native';

jest.mock('../src/context/AppDataContext', () => ({ useAppData: jest.fn() }));
jest.mock('@react-navigation/native', () => {
  const ReactModule = require('react');
  return {
    ...jest.requireActual('@react-navigation/native'),
    useIsFocused: () => true,
    useFocusEffect: (callback: () => void | (() => void)) => ReactModule.useEffect(callback, [callback]),
  };
});
jest.mock('../src/components/InlineFollowButton', () => 'InlineFollowButton');
jest.mock('../src/services/notificationPostPreviews', () => ({
  loadNotificationPostPreviews: jest.fn(async () => []),
}));
jest.mock('../src/navigation/uriRouter', () => ({
  notificationTargetUri: jest.fn(),
  parseRoundupUri: jest.fn(),
  routeRoundupUri: jest.fn(),
}));
jest.mock('../src/services/appwriteContent', () => ({
  getPostById: jest.fn(),
  getPostMediaUrls: (post: { mediaUrl?: string }) => post.mediaUrl ? [post.mediaUrl] : [],
}));

import { type AppNotification, useAppData } from '../src/context/AppDataContext';
import { notificationTargetUri, parseRoundupUri } from '../src/navigation/uriRouter';
import { getPostById } from '../src/services/appwriteContent';
import NotificationScreen, { NotificationListItem } from '../src/screens/NotificationScreen';
import { notificationPresentation } from '../src/utils/notificationPresentation';

test('a notification row keeps its target and updates its read state', async () => {
  const item: AppNotification = {
    id: 'notification-1',
    image: '',
    name: 'A friend',
    section: 'Today',
    text: 'liked your post',
    time: '10:00',
    type: 'like',
    unread: true,
  };
  const onOpen = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={onOpen} showSection first last />);
  });
  expect(renderer.root.findAllByProps({ children: 'Today' }).length).toBeGreaterThan(0);
  const row = renderer.root.findAllByProps({ accessibilityLabel: 'Unread notification. A friend liked your post, 10:00' })
    .find(node => typeof node.props.onPress === 'function');
  if (!row) throw new Error('Notification row is missing');
  expect(row.props.accessibilityState?.selected).toBeUndefined();
  await act(async () => { row.props.onPress(); });
  expect(onOpen).toHaveBeenCalledWith(item);
  await act(async () => {
    renderer.update(<NotificationListItem item={{ ...item, unread: false }} onOpen={onOpen} showSection first last />);
  });
  const readRow = renderer.root.findAllByProps({ accessibilityLabel: 'A friend liked your post, 10:00' })
    .find(node => typeof node.props.onPress === 'function');
  expect(readRow?.props.accessibilityState?.selected).toBeUndefined();
  await act(async () => { renderer.unmount(); });
});

test('opening Activity marks unread rows on older pages even when the first page is read', async () => {
  const markAllNotificationsRead = jest.fn();
  const reloadSocialData = jest.fn(async () => undefined);
  jest.mocked(useAppData).mockReturnValue({
    notifications: [],
    notificationHasMore: true,
    notificationsInitialLoading: false,
    notificationsLoadingMore: false,
    notificationError: null,
    markAllNotificationsRead,
    reloadSocialData,
  } as any);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  expect(markAllNotificationsRead).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
});

test('opening a post notification keeps its detail in the Activity stack', async () => {
  const item: AppNotification = {
    id: 'notification-post', image: '', name: 'Alex', section: 'Today',
    text: 'liked your post', time: '10:00', type: 'like', unread: true,
    resourceId: 'post_1',
  };
  jest.mocked(notificationTargetUri).mockReturnValue('roundup://post/post_1');
  jest.mocked(parseRoundupUri).mockReturnValue({ kind: 'home', postId: 'post_1' });
  jest.mocked(getPostById).mockResolvedValue({ $id: 'post_1', authorId: 'author_1', mediaUrl: 'https://example.com/post.jpg' } as any);
  const navigate = jest.fn();
  const markNotificationRead = jest.fn();
  jest.mocked(useAppData).mockReturnValue({
    notifications: [item], notificationHasMore: false, notificationsInitialLoading: false,
    notificationsLoadingMore: false, notificationError: null, markNotificationRead,
    markAllNotificationsRead: jest.fn(), reloadSocialData: jest.fn(async () => undefined),
  } as any);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  const row = renderer.root.findByType(FlatList).props.renderItem({ item, index: 0 });
  await act(async () => { await row.props.onOpen(item); });
  expect(markNotificationRead).toHaveBeenCalledWith('notification-post');
  expect(navigate).toHaveBeenCalledWith('SharedPost', { postId: 'post_1', userId: 'author_1', focusedOnly: true });
  await act(async () => { renderer.unmount(); });
});

test('comment notification opens its post behind the focused comments sheet', async () => {
  const item: AppNotification = {
    id: 'notification-comment', image: '', name: 'Alex', section: 'Today',
    text: 'commented on your post', time: '10:00', type: 'comment', unread: true,
    resourceId: 'post_1', commentId: 'comment_1',
  };
  jest.mocked(notificationTargetUri).mockReturnValue('roundup://comments/post_1?comment=comment_1');
  jest.mocked(parseRoundupUri).mockReturnValue({ kind: 'comments', postId: 'post_1', commentId: 'comment_1' });
  jest.mocked(getPostById).mockResolvedValue({ $id: 'post_1', authorId: 'author_1', mediaUrl: 'https://example.com/post.jpg' } as any);
  const navigate = jest.fn();
  jest.mocked(useAppData).mockReturnValue({
    notifications: [item], notificationHasMore: false, notificationsInitialLoading: false,
    notificationsLoadingMore: false, notificationError: null, markNotificationRead: jest.fn(),
    markAllNotificationsRead: jest.fn(), reloadSocialData: jest.fn(async () => undefined),
  } as any);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  const row = renderer.root.findByType(FlatList).props.renderItem({ item, index: 0 });
  await act(async () => { await row.props.onOpen(item); });
  expect(navigate.mock.calls).toEqual([
    ['SharedPost', { postId: 'post_1', userId: 'author_1', focusedOnly: true }],
    ['CommentScreen', { postId: 'post_1', focusCommentId: 'comment_1' }],
  ]);
  await act(async () => { renderer.unmount(); });
});

test.each([
  ['like', 'roundup://post/brief_1', { kind: 'home', postId: 'brief_1' }, { postId: 'brief_1' }],
  ['comment', 'roundup://comments/brief_1?comment=comment_1', { kind: 'comments', postId: 'brief_1', commentId: 'comment_1' }, { postId: 'brief_1', focusCommentId: 'comment_1' }],
  ['legacy brief', 'roundup://brief/brief_1?comment=comment_1', { kind: 'brief', postId: 'brief_1', commentId: 'comment_1' }, { postId: 'brief_1', focusCommentId: 'comment_1' }],
] as const)('%s notification opens a text-only post in its actual brief viewer', async (type, uri, destination, expectedParams) => {
  const item: AppNotification = {
    id: `notification-${type}`, image: '', name: 'Alex', section: 'Today',
    text: 'your brief post', time: '10:00', type: type === 'legacy brief' ? 'comment' : type,
    unread: true, resourceId: 'brief_1',
  };
  jest.mocked(notificationTargetUri).mockReturnValue(uri);
  jest.mocked(parseRoundupUri).mockReturnValue(destination as any);
  jest.mocked(getPostById).mockResolvedValue({ $id: 'brief_1', authorId: 'author_1', caption: 'A brief post', mediaUrl: '' } as any);
  const navigate = jest.fn();
  jest.mocked(useAppData).mockReturnValue({
    notifications: [item], notificationHasMore: false, notificationsInitialLoading: false,
    notificationsLoadingMore: false, notificationError: null, markNotificationRead: jest.fn(),
    markAllNotificationsRead: jest.fn(), reloadSocialData: jest.fn(async () => undefined),
  } as any);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  const row = renderer.root.findByType(FlatList).props.renderItem({ item, index: 0 });
  await act(async () => { await row.props.onOpen(item); });
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(navigate).toHaveBeenCalledWith('BriefPost', expectedParams);
  await act(async () => { renderer.unmount(); });
});

test.each([
  ['replied to your comment — “I agree”', 'replied to your comment', '“I agree”'],
  ['commented on your post — “Great photo”', 'commented on your post', '“Great photo”'],
  ['tagged you in a post', 'tagged you in a post', undefined],
  ['mentioned you in a comment', 'mentioned you in a comment', undefined],
])('notification shows distinct action and context for %s', async (text, action, detail) => {
  const item: AppNotification = {
    id: 'notification-2', image: '', name: 'Alex', section: 'Today',
    text, time: '11:00', type: text.includes('tagged') || text.includes('mentioned') ? 'mention' : 'comment', unread: false,
  };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={jest.fn()} />); });
  expect(notificationPresentation(item).action).toBe(action);
  if (detail) expect(renderer.root.findAllByProps({ children: detail }).length).toBeGreaterThan(0);
  else expect(notificationPresentation(item).detail).toBeUndefined();
  await act(async () => { renderer.unmount(); });
});

test('mention badge follows structured target even when wording changes', () => {
  expect(notificationPresentation({ type: 'mention', text: 'You were mentioned', commentId: 'comment_4' }).kind).toBe('commentMention');
  expect(notificationPresentation({ type: 'mention', text: 'You were tagged', targetType: 'vid' }).kind).toBe('postTag');
});

test.each([
  ['follow_request', 'requested to follow you', 'followRequest', 'Approve or decline this request'],
  ['follow', 'started following you', 'follow', undefined],
  ['follow', 'accepted your follow request', 'followAccepted', undefined],
  ['like', 'liked your post — “Sunset”', 'like', '“Sunset”'],
])('%s event %s has its own presentation', (type, text, kind, detail) => {
  expect(notificationPresentation({ type: type as AppNotification['type'], text })).toEqual({
    kind,
    action: text.split(' — ')[0],
    detail,
  });
});

test.each([
  ['like', 'liked your comment — “Thanks”', 'commentLike', 'comment_1'],
  ['comment', 'pinned your comment — “Thanks”', 'commentPinned', 'comment_1'],
  ['mention', 'mentioned you in a post — “Hello @alex”', 'postMention', undefined],
] as const)('%s distinguishes %s', (type, text, kind, commentId) => {
  expect(notificationPresentation({ type, text, commentId }).kind).toBe(kind);
});

test('post activity shows its own thumbnail, not another actor avatar', async () => {
  const item: AppNotification = { id: 'like_1', image: '', name: 'Alex', section: 'Today',
    text: 'liked your post', time: '10:00', type: 'like', unread: false, resourceId: 'post_1' };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={jest.fn()}
      preview={{ postId: 'post_1', kind: 'image', thumbnailUrl: 'https://example.com/post.jpg', excerpt: 'A sunset' }} />);
  });
  const preview = renderer.root.findByProps({ testID: 'notification-post-preview-like_1' });
  expect(preview.findByType(Image).props.source.uri).toBe('https://example.com/post.jpg');
  expect(renderer.root.findAllByProps({ children: 'A sunset' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test('brief activity shows a text preview and follow events have no post tile', async () => {
  const item: AppNotification = { id: 'comment_1', image: '', name: 'Alex', section: 'Today',
    text: 'commented on your post — “Nice”', time: '10:00', type: 'comment', unread: false, resourceId: 'brief_1' };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={jest.fn()}
    preview={{ postId: 'brief_1', kind: 'brief', excerpt: 'My brief title' }} />); });
  expect(renderer.root.findByProps({ testID: 'notification-post-preview-comment_1' }).findByType(Text).props.children).toBe('My brief title');
  await act(async () => { renderer.update(<NotificationListItem item={{ ...item, type: 'follow' }} onOpen={jest.fn()} />); });
  expect(renderer.root.findAllByProps({ testID: 'notification-post-preview-comment_1' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('activity avatars have no corner icons for follows or follow requests', async () => {
  const item: AppNotification = { id: 'follow-badge', image: '', name: 'Alex', section: 'Today', text: 'started following you', time: '10:00', type: 'follow', unread: false };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={jest.fn()} />); });
    expect(renderer.root.findAllByProps({ testID: 'notification-type-badge-follow-badge' })).toHaveLength(0);
    await act(async () => renderer.update(<NotificationListItem item={{ ...item, type: 'follow_request', text: 'requested to follow you' }} onOpen={jest.fn()} />));
    expect(renderer.root.findAllByProps({ testID: 'notification-type-badge-follow-badge' })).toHaveLength(0);
    await act(async () => renderer.update(<NotificationListItem item={{ ...item, text: 'accepted your follow request' }} onOpen={jest.fn()} />));
    expect(renderer.root.findAllByProps({ testID: 'notification-type-badge-follow-badge' })).toHaveLength(0);
  } finally { await act(async () => renderer?.unmount()); }
});

test('brief post subtext shows its readable title instead of serialized article data', async () => {
  const item: AppNotification = { id: 'brief_like', image: '', name: 'Alex', section: 'Today',
    text: 'liked your post — “__roundup_article_title__:My%20brief%20title Article body”',
    time: '10:00', type: 'like', targetType: 'brief', unread: false, resourceId: 'brief_1' };
  expect(notificationPresentation(item).detail).toBe('“My brief title”');
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<NotificationListItem item={item} onOpen={jest.fn()}
    preview={{ postId: 'brief_1', kind: 'brief', excerpt: 'Updated brief title' }} />); });
  expect(renderer.root.findAllByProps({ children: '“Updated brief title”' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.update(<NotificationListItem item={{ ...item, type: 'comment', text: 'replied to your comment — “A real reply”' }} onOpen={jest.fn()}
    preview={{ postId: 'brief_1', kind: 'brief', excerpt: 'Updated brief title' }} />); });
  expect(renderer.root.findAllByProps({ children: '“A real reply”' }).length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test('malformed legacy article encoding is not exposed as notification subtext', () => {
  expect(notificationPresentation({ type: 'like', targetType: 'brief', text: 'liked your post — “__roundup_article_title__:%E0%A4”' }).detail).toBeUndefined();
});
