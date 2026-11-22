import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, DeviceEventEmitter, TouchableOpacity } from 'react-native';

let mockGeneration = 0;
const mockToggleSaved = jest.fn();
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));

jest.mock('@react-navigation/native', () => {
  const ReactModule = require('react');
  return { ...jest.requireActual('@react-navigation/native'), useFocusEffect: (callback: () => void) => ReactModule.useEffect(callback, [callback]) };
});
jest.mock('../src/services/appwriteContent', () => ({
  getPostThumbnailUrl: () => '', isRenderablePost: () => true,
  getPostInteractionSettings: (post: { interactionSettings?: string }) => ({ viewCount: post.interactionSettings !== 'hide-views' }),
  isStandaloneVideoPost: (post: { mediaType: string }) => post.mediaType === 'video',
  listSavedPostsPage: jest.fn(async () => ({ rows: [
    { $id: 'photo', authorId: 'author', mediaType: 'image', mediaUrl: 'photo', caption: '' },
    { $id: 'vid', authorId: 'author', mediaType: 'video', mediaUrl: 'video', caption: '', viewCount: 42, interactionSettings: 'hide-views' },
    { $id: 'brief', authorId: 'author', mediaType: 'text', mediaUrl: '', caption: 'A brief' },
  ] })), toggleSavedPost: (...args: unknown[]) => mockToggleSaved(...args),
}));
jest.mock('../src/services/appwriteRealtime', () => ({ subscribeToTableRowIds: () => () => undefined }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
jest.mock('../src/components/PostOptionsPopover', () => ({ __esModule: true, default: 'PostOptionsPopover', createPostOptionsAnchor: jest.fn() }));
import SavedPostsScreen from '../src/screens/settings/SavedPostsScreen';
import { listSavedPostsPage } from '../src/services/appwriteContent';

test('automatically advances when the selected saved category is absent from the first page', async () => {
  jest.mocked(listSavedPostsPage).mockResolvedValueOnce({ rows: [
    { $id: 'vid-only', authorId: 'author', mediaType: 'video', mediaUrl: 'video', caption: '' },
  ], nextCursor: 'older-saves' } as never).mockResolvedValueOnce({ rows: [
    { $id: 'older-photo', authorId: 'author', mediaType: 'image', mediaUrl: 'photo', caption: '' },
  ] } as never);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SavedPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  expect(listSavedPostsPage).toHaveBeenCalledWith('older-saves');
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Photo saved post' }).length).toBeGreaterThan(0);
  expect(renderer.root.findAllByProps({ children: 'Load older saved posts' })).toHaveLength(0);
  await act(async () => renderer.unmount());
});

test('saved post categories open a scrollable viewer for the selected category', async () => {
  const navigate = jest.fn();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SavedPostsScreen navigation={{ goBack: jest.fn(), navigate }} />); });
  const tabs = renderer.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityRole === 'tab');
  expect(tabs).toHaveLength(3);
  await act(async () => { tabs[1].props.onPress(); });
  const video = renderer.root.findByProps({ accessibilityLabel: 'Video saved post' });
  expect(renderer.root.findAllByProps({ accessibilityLabel: '42 views' })).toHaveLength(0);
  await act(async () => { video.props.onPress(); });
  expect(navigate).toHaveBeenCalledWith('ProfilePosts', { postId: 'vid', userId: 'author', source: 'saved', section: 'vids' });
  await act(async () => { tabs[2].props.onPress(); });
  expect(renderer.root.findAll(node => node.props.children === 'A brief').length).toBeGreaterThan(0);
  await act(async () => { renderer.unmount(); });
});

test('failed unsave from an old account does not restore its post or show an alert', async () => {
  mockGeneration = 0;
  let rejectSave!: (error: Error) => void;
  mockToggleSaved.mockReturnValueOnce(new Promise((_resolve, reject) => { rejectSave = reject; }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<SavedPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Photo saved post' }).props.onLongPress({ nativeEvent: { pageX: 10, pageY: 10 } }); });
  await act(async () => { renderer.root.findByType('PostOptionsPopover' as any).props.onAction(); });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false }); rejectSave(new Error('offline')); });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Photo saved post' })).toHaveLength(0);
  expect(alert).not.toHaveBeenCalled();
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});
