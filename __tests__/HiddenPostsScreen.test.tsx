import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, DeviceEventEmitter } from 'react-native';

const mockGetPrefs = jest.fn();
const mockSavePrefs = jest.fn();
const mockGetPost = jest.fn();
let mockGeneration = 0;
jest.mock('@react-navigation/native', () => {
  const ReactModule = require('react');
  return { ...jest.requireActual('@react-navigation/native'), useFocusEffect: (callback: () => void) => ReactModule.useEffect(callback, [callback]) };
});
jest.mock('../src/services/feedPreferences', () => ({ getFeedPreferences: (...args: unknown[]) => mockGetPrefs(...args), saveFeedPreference: (...args: unknown[]) => mockSavePrefs(...args) }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));
jest.mock('../src/services/appwriteContent', () => ({
  getPostById: (...args: unknown[]) => mockGetPost(...args), getPostThumbnailUrl: () => '', getPostMediaUrls: () => [],
}));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
import HiddenPostsScreen from '../src/screens/settings/HiddenPostsScreen';
import { AppwriteRequestError } from '../src/services/appwrite';

beforeEach(() => { mockGeneration = 0; mockGetPost.mockReset(); mockGetPrefs.mockReset(); mockSavePrefs.mockReset(); });

test('shows hidden posts and removes one only after unhide succeeds', async () => {
  mockGetPrefs.mockResolvedValue({ hiddenPostIds: ['post-1'] });
  mockGetPost.mockResolvedValue({ $id: 'post-1', authorId: 'author-1', caption: 'A hidden post' });
  mockSavePrefs.mockResolvedValue({ hiddenPostIds: [] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<HiddenPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Unhide post' }).props.onPress(); });
  expect(mockSavePrefs).toHaveBeenCalledWith('post-1', 'author-1', 'undo');
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Unhide post' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('does not show old-account posts after the account changes during loading', async () => {
  let finish!: (value: unknown) => void;
  mockGetPrefs.mockResolvedValue({ hiddenPostIds: ['old-post'] });
  mockGetPost.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<HiddenPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  mockGeneration += 1;
  await act(async () => { finish({ $id: 'old-post', authorId: 'old-user', caption: 'Private old data' }); });
  expect(renderer.root.findAll(node => node.props.children === 'Private old data')).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('lets users remove an unavailable hidden post without exposing stale content', async () => {
  mockGetPrefs.mockResolvedValue({ hiddenPostIds: ['gone'] });
  mockGetPost.mockRejectedValue(new AppwriteRequestError('Not found', 404));
  mockSavePrefs.mockResolvedValue({ hiddenPostIds: [] });
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<HiddenPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: 'Remove unavailable post' }).props.onPress(); });
  expect(mockSavePrefs).toHaveBeenCalledWith('gone', '', 'undo');
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Remove unavailable post' })).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('an old account unhide failure does not show an alert after switching accounts', async () => {
  let rejectSave!: (error: Error) => void;
  mockGetPrefs.mockResolvedValue({ hiddenPostIds: ['old-post'] });
  mockGetPost.mockResolvedValue({ $id: 'old-post', authorId: 'old-user', caption: 'Old content' });
  mockSavePrefs.mockReturnValue(new Promise((_resolve, reject) => { rejectSave = reject; }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<HiddenPostsScreen navigation={{ goBack: jest.fn(), navigate: jest.fn() }} />); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Unhide post' }).props.onPress(); });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false }); rejectSave(new Error('offline')); });
  expect(alert).not.toHaveBeenCalled();
  expect(renderer.root.findAll(node => node.props.children === 'Old content')).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
  alert.mockRestore();
});
