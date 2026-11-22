import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, Dimensions, FlatList, Keyboard, Platform, StyleSheet, Text, TextInput } from 'react-native';

const mockCreateComment = jest.fn();
const mockDeleteComment = jest.fn();
const mockGetCommentEngagement = jest.fn();
const mockGetCommentsByIds = jest.fn();
const mockGetPostById = jest.fn();
const mockListComments = jest.fn();
const mockLoadProfiles = jest.fn();
const mockSearchProfiles = jest.fn();
const mockRealtimeHandlers = new Map<string, (row: any, events?: string[]) => void>();
const mockToggleCommentReaction = jest.fn();
const mockTogglePinnedComment = jest.fn();
const mockUpdateComment = jest.fn();
const mockEmojiStorageGetItem = jest.fn((_key: string) => Promise.resolve(null));
const mockEmojiStorageSetItem = jest.fn((_key: string, _value: string) => Promise.resolve());
let mockCommentsEnabled = true;

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: (effect: () => void | (() => void)) => {
    require('react').useEffect(effect, [effect]);
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: (key: string) => mockEmojiStorageGetItem(key),
    setItem: (key: string, value: string) => mockEmojiStorageSetItem(key, value),
  },
}));

jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  const MockBottomSheet = ReactModule.forwardRef((props: any, ref: any) => {
    ReactModule.useImperativeHandle(ref, () => ({
      close: props.onClose,
      snapToIndex: jest.fn(),
    }));
    return ReactModule.createElement(Native.View, {
      testID: 'mock-bottom-sheet',
      animationConfigs: props.animationConfigs,
      enableOverDrag: props.enableOverDrag,
      snapPoints: props.snapPoints,
      animatedPosition: props.animatedPosition,
      enablePanDownToClose: props.enablePanDownToClose,
      enableContentPanningGesture: props.enableContentPanningGesture,
      handleComponent: props.handleComponent,
      keyboardBehavior: props.keyboardBehavior,
      androidKeyboardInputMode: props.android_keyboardInputMode,
      onChange: props.onChange,
    }, props.children);
  });
  return {
    __esModule: true,
    default: MockBottomSheet,
    BottomSheetTextInput: ReactModule.forwardRef((props: any, ref: any) =>
      ReactModule.createElement(Native.TextInput, { ...props, ref })),
  };
});

jest.mock('react-native-gesture-handler', () => {
  const actual = jest.requireActual('react-native-gesture-handler');
  return {
    ...actual,
    GestureDetector: ({ children, gesture }: any) => {
      const ReactModule = require('react');
      const Native = require('react-native');
      return ReactModule.createElement(Native.View, { testID: 'comment-list-gesture', gesture }, children);
    },
  };
});

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children, ...props }: any) => {
    const ReactModule = require('react');
    const Native = require('react-native');
    return ReactModule.createElement(Native.View, props, children);
  },
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View, FlatList: require('react-native').FlatList },
  Easing: require('react-native').Easing,
  useSharedValue: (initial: number) => require('react').useRef({ value: initial }).current,
  useAnimatedStyle: (createStyle: () => object) => createStyle(),
  useAnimatedScrollHandler: (handler: (...args: any[]) => unknown) =>
    (event: { nativeEvent?: unknown }) => handler(event.nativeEvent ?? event),
  runOnJS: (callback: (...args: any[]) => void) => callback,
  ReduceMotion: { Always: 'always', System: 'system' },
  withTiming: (value: number) => value,
}));

jest.mock('../src/context/AppDataContext', () => ({
  useAppProfile: () => ({
    profile: { name: 'Current User', username: 'current', avatar: '' },
  }),
}));

jest.mock('../src/services/appwriteContent', () => ({
  createComment: (...args: unknown[]) => mockCreateComment(...args),
  deleteComment: (...args: unknown[]) => mockDeleteComment(...args),
  getCommentEngagement: (...args: unknown[]) => mockGetCommentEngagement(...args),
  getCommentsByIds: (...args: unknown[]) => mockGetCommentsByIds(...args),
  getPostById: (...args: unknown[]) => mockGetPostById(...args),
  getPostInteractionSettings: () => ({
    comments: mockCommentsEnabled,
    likes: true,
    dislikes: true,
    shares: true,
    saves: true,
    views: true,
  }),
  listComments: (...args: unknown[]) => mockListComments(...args),
  toggleCommentReaction: (...args: unknown[]) => mockToggleCommentReaction(...args),
  togglePinnedComment: (...args: unknown[]) => mockTogglePinnedComment(...args),
  updateComment: (...args: unknown[]) => mockUpdateComment(...args),
}));

jest.mock('../src/services/appwriteSocial', () => ({
  getCachedProfile: jest.fn(() => undefined),
  loadProfileIdentitiesForUsers: (...args: unknown[]) => mockLoadProfiles(...args),
  searchProfiles: (...args: unknown[]) => mockSearchProfiles(...args),
}));

jest.mock('../src/services/appwriteRealtime', () => ({
  realtimeEqual: (attribute: string, values: string[]) => JSON.stringify({ attribute, values }),
  subscribeToProfileRows: jest.fn(() => jest.fn()),
  subscribeToTableRowsMatching: jest.fn((tableId: string, _queries: string[], handler: (row: any, events?: string[]) => void) => {
    mockRealtimeHandlers.set(tableId, handler);
    return () => mockRealtimeHandlers.delete(tableId);
  }),
}));

jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: jest.fn(() => Promise.resolve({ $id: 'current-user' })),
}));

jest.mock('../src/services/appwriteSafety', () => ({
  listBlockedUserIds: jest.fn(() => Promise.resolve(new Set<string>())),
}));

jest.mock('../src/services/appwriteModeration', () => ({ submitReport: jest.fn() }));
jest.mock('../src/navigation/uriRouter', () => ({
  roundupUri: jest.fn(),
  routeRoundupUri: jest.fn(),
}));
jest.mock('../src/components/CatAvatar', () => () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ReactModule.createElement(Native.View, { testID: 'cat-avatar' });
});
jest.mock('../src/components/RoundupLoader', () => () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  return ReactModule.createElement(Native.View, { testID: 'roundup-loader' });
});
jest.mock('../src/components/ReportBottomSheet', () => () => null);
jest.mock('../src/components/PostOptionsPopover', () => ({
  __esModule: true,
  default: (props: any) => {
    const ReactModule = require('react');
    const Native = require('react-native');
    return ReactModule.createElement(Native.View, { ...props, testID: 'post-options' });
  },
  createPostOptionsAnchor: jest.fn(() => ({ x: 0, y: 0 })),
}));
jest.mock('../src/components/MentionHashtagText', () => ({ children }: any) => children);

import CommentScreen from '../src/screens/CommentScreen';

const navigation = { goBack: jest.fn(), navigate: jest.fn() };
const route = { params: { postId: 'post-1' } };

async function flushAsyncWork() {
  await act(async () => {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 0));
  });
}

describe('CommentScreen production behavior', () => {
  const mountedRenderers: ReactTestRenderer.ReactTestRenderer[] = [];
  const createRenderer = ReactTestRenderer.create;
  let createSpy: jest.SpyInstance;

  beforeEach(() => {
    createSpy = jest.spyOn(ReactTestRenderer, 'create').mockImplementation((...args) => {
      const renderer = createRenderer(...args);
      mountedRenderers.push(renderer);
      return renderer;
    });
    jest.clearAllMocks();
    mockRealtimeHandlers.clear();
    mockCommentsEnabled = true;
    mockListComments.mockResolvedValue({ rows: [], nextCursor: undefined });
    mockGetCommentEngagement.mockResolvedValue([]);
    mockGetCommentsByIds.mockResolvedValue([]);
    mockGetPostById.mockResolvedValue({ $id: 'post-1', authorId: 'post-owner' });
    mockDeleteComment.mockResolvedValue(undefined);
    mockToggleCommentReaction.mockResolvedValue({ reaction: 'like', likeCount: 1, dislikeCount: 0, likedByAuthor: false });
    mockTogglePinnedComment.mockResolvedValue({ pinnedCommentId: 'moderated-comment', pinnedCommentIds: ['moderated-comment'] });
    mockUpdateComment.mockResolvedValue(undefined);
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [],
    });
    mockSearchProfiles.mockResolvedValue([]);
    mockCreateComment.mockResolvedValue({
      $id: 'comment-1',
      $createdAt: '2026-10-16T12:00:00.000Z',
      postId: 'post-1',
      authorId: 'current-user',
      text: 'Production comment',
      likeCount: 0,
      dislikeCount: 0,
      edited: false,
    });
  });

  afterEach(async () => {
    await act(async () => {
      mountedRenderers.splice(0).forEach(renderer => renderer.unmount());
    });
    createSpy.mockRestore();
  });

  test('renders the composer before backend settings resolve, with sending disabled', async () => {
    mockGetPostById.mockImplementationOnce(() => new Promise(() => undefined));
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => { renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />); });
    expect(renderer.root.findByProps({ testID: 'comment-composer' })).toBeTruthy();
    expect(renderer.root.findByProps({ testID: 'comment-input' })).toBeTruthy();
    await act(async () => { renderer.root.findByProps({ testID: 'comment-input' }).props.onChangeText('Draft before loading'); });
    expect(renderer.root.findByProps({ testID: 'comment-send-button' }).props.disabled).toBe(true);
  });

  test('keeps the composer available after post settings load', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();

    const sheet = renderer.root.findByProps({ testID: 'mock-bottom-sheet' });
    const windowHeight = Dimensions.get('window').height;
    expect(sheet.props.snapPoints[0]).toBe('58%');
    expect(sheet.props.snapPoints[1]).toBeLessThanOrEqual(windowHeight - 28);
    expect(sheet.props.snapPoints[1]).toBeGreaterThan(windowHeight * 0.58);
    expect(sheet.props.enablePanDownToClose).toBe(true);
    expect(sheet.props.enableContentPanningGesture).toBe(false);
    expect(typeof sheet.props.handleComponent).toBe('function');
    expect(sheet.props.keyboardBehavior).toBe('interactive');
    expect(sheet.props.androidKeyboardInputMode).toBe('adjustResize');
    expect(renderer.root.findByProps({ testID: 'comment-composer' })).toBeTruthy();
    expect(renderer.root.findByProps({ testID: 'comment-input' })).toBeTruthy();
    expect(renderer.root.findByProps({ testID: 'comment-send-button' }).props.disabled).toBe(true);
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.nestedScrollEnabled).toBe(true);
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.scrollEnabled).toBe(true);
    expect(renderer.root.findByType(FlatList).props.testID).toBe('comments-list');
  });

  test('keeps direct and padded composer taps focusable without replacing the sheet input', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    const target = renderer.root.findByProps({ testID: 'comment-input-target' });
    const input = renderer.root.findByProps({ testID: 'comment-input' });
    expect(target.props.accessible).toBe(false);
    expect(typeof target.props.onPress).toBe('function');
    expect(typeof input.props.onPressIn).toBe('function');
    expect(typeof input.props.onFocus).toBe('function');
    expect(target.findByProps({ testID: 'comment-input' })).toBe(input);
    expect(input.props.multiline).toBe(true);
  });

  test('opens a brief post in full with its comments and composer', async () => {
    mockGetPostById.mockResolvedValue({
      $id: 'post-1',
      authorId: 'post-owner',
      caption: '__roundup_article_title__:A%20short%20title\nThe full article body appears here.',
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'post-owner', name: 'Post Author' }],
    });
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(
        <CommentScreen navigation={navigation} route={{ name: 'BriefPost', params: { postId: 'post-1' } }} />,
      );
    });
    await flushAsyncWork();

    const sheet = renderer.root.findByProps({ testID: 'mock-bottom-sheet' });
    expect(sheet.props.snapPoints).toHaveLength(1);
    expect(sheet.props.enablePanDownToClose).toBe(false);
    expect(renderer.root.findByType(FlatList).props.ListHeaderComponent).toBeTruthy();
    const headerText = renderer.root.findAllByType(Text).map(node => node.props.children);
    expect(headerText).toContain('A short title');
    expect(renderer.root.findAll(node => node.children.includes('The full article body appears here.')).length).toBeGreaterThan(0);
    expect(renderer.root.findByProps({ testID: 'comment-composer' })).toBeTruthy();
  });

  test('reserves keyboard space without double-counting an Android window resize', async () => {
    let keyboardDidShow: ((event: { endCoordinates: { height: number } }) => void) | undefined;
    const listener = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, callback) => {
      if (name === (Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow')) {
        keyboardDidShow = callback as typeof keyboardDidShow;
      }
      return { remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>;
    });
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    try {
      await act(async () => {
        renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
      });
      const overlay = renderer.root.findByProps({ testID: 'comments-overlay' });
      await act(async () => overlay.props.onLayout({ nativeEvent: { layout: { height: 800 } } }));
      renderer.root.findByProps({ testID: 'mock-bottom-sheet' }).props.animatedPosition.value = 300;
      expect(keyboardDidShow).toBeDefined();
      await act(async () => keyboardDidShow?.({ endCoordinates: { height: 300 } }));
      expect(renderer.root.findByProps({ testID: 'comment-sheet-content' }).props.style.height).toBe(166);

      await act(async () => overlay.props.onLayout({ nativeEvent: { layout: { height: 500 } } }));
      expect(renderer.root.findByProps({ testID: 'comment-sheet-content' }).props.style.height).toBe(166);
    } finally {
      await act(async () => renderer?.unmount());
      listener.mockRestore();
    }
  });

  test('keeps the composer visible after native sheet expansion', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    const sheet = renderer.root.findByProps({ testID: 'mock-bottom-sheet' });
    await act(async () => sheet.props.onChange(1));
    expect(renderer.root.findByProps({ testID: 'comment-composer' })).toBeTruthy();
  });

  test('closes on a downward pull anywhere in the sheet only when comments are at the top', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    const list = renderer.root.findByType(FlatList);
    const gestureViews = renderer.root.findAllByProps({ testID: 'comment-list-gesture' });
    const pullDownView = gestureViews.find(view => Boolean(view.props.gesture.handlers?.onEnd));
    expect(pullDownView).toBeTruthy();
    expect(pullDownView!.findByProps({ testID: 'comments-list' })).toBeTruthy();
    const pullDown = pullDownView!.props.gesture;
    const scroll = gestureViews.find(view => view !== pullDownView)!.props.gesture;
    expect(scroll.config.disallowInterruption).not.toBe(true);

    await act(async () => {
      list.props.onScroll({ nativeEvent: { contentOffset: { y: 120 } } });
      pullDown.handlers.onBegin({});
      pullDown.handlers.onUpdate({ translationY: 100 });
      pullDown.handlers.onEnd({ translationY: 100 }, true);
    });
    expect(navigation.goBack).not.toHaveBeenCalled();

    await act(async () => {
      list.props.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
      pullDown.handlers.onBegin({});
      pullDown.handlers.onUpdate({ translationY: 30 });
      pullDown.handlers.onEnd({ translationY: 30, velocityY: 100 }, true);
    });
    expect(navigation.goBack).not.toHaveBeenCalled();

    await act(async () => {
      pullDown.handlers.onBegin({});
      pullDown.handlers.onUpdate({ translationY: 60 });
      pullDown.handlers.onEnd({ translationY: 60, velocityY: 100 }, true);
    });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('closes from a downward swipe on the empty backdrop', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    const backdrop = renderer.root.findByProps({ testID: 'comments-backdrop' });
    await act(async () => {
      backdrop.props.onTouchStart({ nativeEvent: { touches: [{ pageY: 70 }] } });
      backdrop.props.onTouchEnd({ nativeEvent: { changedTouches: [{ pageY: 150 }] } });
    });
    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  test('does not expose a composer when comments are disabled', async () => {
    mockCommentsEnabled = false;
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();

    expect(renderer.root.findAllByProps({ testID: 'comment-composer' })).toHaveLength(0);
    expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  });

  test('optimistically sends and reconciles a new comment', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();

    const input = renderer.root.findByProps({ testID: 'comment-input' });
    await act(async () => input.props.onChangeText('  Production comment  '));
    const send = renderer.root.findByProps({ testID: 'comment-send-button' });
    expect(send.props.disabled).toBe(false);
    await act(async () => send.props.onPress());
    await flushAsyncWork();

    expect(mockCreateComment).toHaveBeenCalledWith(
      'post-1',
      'Production comment',
      undefined,
      expect.stringMatching(/^local-/),
    );
    const list = renderer.root.findByProps({ testID: 'comments-list' });
    expect(list.props.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'comment-1', comment: 'Production comment' }),
    ]));
    const sentComment = list.props.data.find((item: { id: string; status?: string }) => item.id === 'comment-1');
    expect(sentComment?.status).toBeUndefined();
  });

  test('keeps a failed optimistic comment and retries it successfully', async () => {
    mockCreateComment
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce({
        $id: 'retried-comment',
        $createdAt: '2026-10-16T12:00:00.000Z',
        postId: 'post-1',
        authorId: 'current-user',
        text: 'Retry this comment',
        likeCount: 0,
        dislikeCount: 0,
        edited: false,
      });
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root
      .findByProps({ testID: 'comment-input' })
      .props.onChangeText('Retry this comment'));
    await act(async () => renderer.root.findByProps({ testID: 'comment-send-button' }).props.onPress());
    await flushAsyncWork();
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0]).toEqual(
      expect.objectContaining({ status: 'failed', failureMessage: 'Network unavailable' }),
    );

    await act(async () => renderer.root
      .findByProps({ accessibilityLabel: 'Retry sending comment' })
      .props.onPress());
    await flushAsyncWork();
    expect(mockCreateComment).toHaveBeenCalledTimes(2);
    expect(mockCreateComment.mock.calls[1][3]).toBe(mockCreateComment.mock.calls[0][3]);
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0]).toEqual(
      expect.objectContaining({ id: 'retried-comment', comment: 'Retry this comment' }),
    );
  });

  test('loads the next comment page using the server cursor', async () => {
    const firstPage = Array.from({ length: 30 }, (_, index) => ({
      $id: `comment-${index}`,
      $createdAt: `2026-10-16T11:${String(59 - index).padStart(2, '0')}:00.000Z`,
      postId: 'post-1',
      authorId: `author-${index}`,
      text: `Comment ${index}`,
      likeCount: 0,
      dislikeCount: 0,
    }));
    mockListComments
      .mockResolvedValueOnce({ rows: firstPage, nextCursor: 'comment-29' })
      .mockResolvedValueOnce({
        rows: [{
          $id: 'comment-30',
          $createdAt: '2026-10-16T10:00:00.000Z',
          postId: 'post-1',
          authorId: 'author-30',
          text: 'Comment 30',
          likeCount: 0,
          dislikeCount: 0,
        }],
        nextCursor: undefined,
      });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    const list = renderer.root.findByProps({ testID: 'comments-list' });
    await act(async () => list.props.onEndReached());
    await flushAsyncWork();

    expect(mockListComments).toHaveBeenNthCalledWith(2, 'post-1', 'comment-29');
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data).toHaveLength(31);
  });

  test('replies to the selected comment with its parent id', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'parent-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'other-user',
        text: 'Parent comment',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Reply to Other User' }).props.onPress());
    expect(renderer.root.findByProps({ testID: 'comment-reply-context' })).toBeTruthy();
    const input = renderer.root.findByProps({ testID: 'comment-input' });
    expect(input.props.value).toBe('@other ');
    await act(async () => input.props.onChangeText('@other Thanks'));
    await act(async () => renderer.root.findByProps({ testID: 'comment-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockCreateComment).toHaveBeenCalledWith(
      'post-1',
      '@other Thanks',
      'parent-comment',
      expect.stringMatching(/^local-/),
    );
    const threaded = renderer.root.findByProps({ testID: 'comments-list' }).props.data;
    expect(threaded.map((item: { id: string }) => item.id)).toEqual(['parent-comment', 'comment-1']);
    expect(threaded[1]).toEqual(expect.objectContaining({ parentId: 'parent-comment', threadDepth: 1 }));
  });

  test('hydrates an older parent outside the current page before rendering its reply', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'new-reply',
        $createdAt: '2026-10-16T12:00:00.000Z',
        postId: 'post-1',
        parentId: 'older-parent',
        authorId: 'reply-author',
        text: 'Newest reply',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: 'new-reply',
    });
    mockGetCommentsByIds.mockResolvedValue([{
      $id: 'older-parent',
      $createdAt: '2026-10-15T12:00:00.000Z',
      postId: 'post-1',
      authorId: 'parent-author',
      text: 'Older parent',
      likeCount: 0,
      dislikeCount: 0,
    }]);
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [
        { $id: 'reply-author', name: 'Reply Author', username: 'reply', avatarUrl: '' },
        { $id: 'parent-author', name: 'Parent Author', username: 'parent', avatarUrl: '' },
      ],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();

    expect(mockGetCommentsByIds).toHaveBeenCalledWith(['older-parent']);
    const data = renderer.root.findByProps({ testID: 'comments-list' }).props.data;
    expect(data.map((item: { id: string }) => item.id)).toEqual(['older-parent']);
    expect(renderer.root.findByProps({ accessibilityLabel: 'View replies (1)' })).toBeTruthy();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'View replies (1)' }).props.onPress());
    const expandedData = renderer.root.findByProps({ testID: 'comments-list' }).props.data;
    expect(expandedData.map((item: { id: string }) => item.id)).toEqual(['older-parent', 'new-reply']);
    expect(expandedData[1]).toEqual(expect.objectContaining({ rootId: 'older-parent', threadDepth: 1 }));
  });

  test('loads replies oldest first in batches and keeps hide replies below the root', async () => {
    const root = {
      $id: 'root', $createdAt: '2026-10-16T10:00:00.000Z', postId: 'post-1',
      authorId: 'other-user', text: 'Parent', likeCount: 0, dislikeCount: 0,
    };
    const replies = [5, 4, 3, 2, 1].map(index => ({
      $id: `reply-${index}`,
      $createdAt: `2026-10-16T10:0${index}:00.000Z`,
      postId: 'post-1', parentId: 'root', authorId: 'other-user',
      text: `Reply ${index}`, likeCount: 0, dislikeCount: 0,
    }));
    mockListComments.mockResolvedValue({ rows: [...replies, root], nextCursor: undefined });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    const list = renderer.root.findByProps({ testID: 'comments-list' });
    expect(list.props.data.map((item: { id: string }) => item.id)).toEqual(['root']);
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'View replies (5)' }).props.onPress());
    expect(list.props.data.map((item: { id: string }) => item.id)).toEqual([
      'root', 'reply-1', 'reply-2', 'reply-3',
    ]);
    expect(renderer.root.findByProps({ accessibilityLabel: 'Hide replies' })).toBeTruthy();
    expect(renderer.root.findByProps({ accessibilityLabel: 'View more replies (2)' })).toBeTruthy();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'View more replies (2)' }).props.onPress());
    expect(list.props.data.map((item: { id: string }) => item.id)).toEqual([
      'root', 'reply-1', 'reply-2', 'reply-3', 'reply-4', 'reply-5',
    ]);
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Hide replies' }).props.onPress());
    expect(list.props.data).toHaveLength(1);
  });

  test('keeps a compact outlined composer without an emoji suggestion row', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();

    expect(renderer.root.findAllByProps({ testID: 'comment-emoji-suggestions' })).toHaveLength(0);
    const input = renderer.root.findByProps({ testID: 'comment-input' });
    expect(StyleSheet.flatten(input.props.style)).toMatchObject({ minHeight: 40, maxHeight: 96, borderWidth: 1, borderRadius: 14 });
    expect(input.props.underlineColorAndroid).toBe('transparent');
    expect(renderer.root.findByProps({ testID: 'comment-send-button' })).toBeTruthy();
  });

  test('still accepts keyboard emojis without maintaining the removed suggestion history', async () => {
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ testID: 'comment-input' }).props.onChangeText('Keyboard 🦄'));
    await act(async () => renderer.root.findByProps({ testID: 'comment-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockCreateComment).toHaveBeenCalled();
    expect(mockEmojiStorageSetItem).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Add 🦄 emoji' })).toHaveLength(0);
  });

  test('shows and retries a failed mention search', async () => {
    mockSearchProfiles
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce([{ $id: 'alice-id', name: 'Alice', username: 'alice', avatarUrl: '' }]);
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ testID: 'comment-input' }).props.onChangeText('@ali'));
    await act(async () => new Promise(resolve => setTimeout(resolve, 220)));

    expect(renderer.root.findByProps({ testID: 'mention-search-retry' })).toBeTruthy();
    await act(async () => renderer.root.findByProps({ testID: 'mention-search-retry' }).props.onPress());
    await act(async () => new Promise(resolve => setTimeout(resolve, 220)));
    expect(renderer.root.findByProps({ accessibilityLabel: 'Mention alice' })).toBeTruthy();
  });

  test('optimistically reacts and reconciles the server counters', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'react-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'other-user',
        text: 'React to this',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Like comment' }).props.onPress());
    await flushAsyncWork();

    expect(mockToggleCommentReaction).toHaveBeenCalledWith('react-comment', 'like');
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0]).toEqual(
      expect.objectContaining({ reaction: 'like', likeCount: 1, dislikeCount: 0 }),
    );
  });

  test('an older realtime comment snapshot does not undo a pending like', async () => {
    const row = {
      $id: 'react-comment', $createdAt: '2026-10-16T11:00:00.000Z',
      postId: 'post-1', authorId: 'other-user', text: 'React to this',
      likeCount: 0, dislikeCount: 0,
    };
    mockListComments.mockResolvedValue({ rows: [row], nextCursor: undefined });
    let finishReaction!: (result: unknown) => void;
    mockToggleCommentReaction.mockReturnValueOnce(new Promise(resolve => { finishReaction = resolve; }));
    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => { renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />); });
    await flushAsyncWork();

    await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Like comment' }).props.onPress(); });
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0].likeCount).toBe(1);
    await act(async () => { mockRealtimeHandlers.get('comments')?.(row, ['databases.roundup.tables.comments.rows.react-comment.update']); });
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0].likeCount).toBe(1);

    await act(async () => { finishReaction({ reaction: 'like', likeCount: 1, dislikeCount: 0, likedByAuthor: false }); });
    await flushAsyncWork();
  });

  test('shows a simple badge when the post author liked a comment', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'author-liked-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'other-user',
        text: 'Author liked this',
        likeCount: 1,
        dislikeCount: 0,
        likedByAuthor: true,
      }],
      nextCursor: undefined,
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    expect(renderer.root.findByProps({ accessibilityLabel: 'Liked by author' })).toBeTruthy();
  });

  test('edits an owned comment and persists the new text', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'own-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'current-user',
        text: 'Old text',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root
      .findByProps({ testID: 'comment-row-own-comment' })
      .props.onLongPress({ nativeEvent: { pageX: 10, pageY: 10 } }));
    await act(async () => renderer.root.findByProps({ testID: 'post-options' }).props.onAction('edit_comment'));
    const input = renderer.root.findByProps({ testID: 'comment-input' });
    expect(input.props.value).toBe('Old text');
    await act(async () => input.props.onChangeText('Updated text'));
    await act(async () => renderer.root.findByProps({ testID: 'comment-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockUpdateComment).toHaveBeenCalledWith('own-comment', 'Updated text');
    const updatedComment = renderer.root.findByProps({ testID: 'comments-list' }).props.data[0];
    expect(updatedComment).toEqual(expect.objectContaining({ comment: 'Updated text', edited: true }));
    expect(updatedComment.status).toBeUndefined();
  });

  test('deletes an owned comment after confirmation', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'own-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'current-user',
        text: 'Delete me',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root
      .findByProps({ testID: 'comment-row-own-comment' })
      .props.onLongPress({ nativeEvent: { pageX: 10, pageY: 10 } }));
    await act(async () => renderer.root.findByProps({ testID: 'post-options' }).props.onAction('delete_comment'));
    const buttons = alertSpy.mock.calls[alertSpy.mock.calls.length - 1]?.[2];
    await act(async () => buttons?.find(button => button.style === 'destructive')?.onPress?.());
    await flushAsyncWork();

    expect(mockDeleteComment).toHaveBeenCalledWith('own-comment');
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data).toHaveLength(0);
    alertSpy.mockRestore();
  });

  test('applies realtime comment updates and deletions without a reload', async () => {
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'live-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'other-user',
        text: 'Before realtime',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    const handler = mockRealtimeHandlers.get('comments');
    expect(handler).toBeDefined();
    await act(async () => handler?.({
      $id: 'live-comment',
      postId: 'post-1',
      authorId: 'other-user',
      text: 'After realtime',
      likeCount: 4,
      dislikeCount: 1,
      edited: true,
    }, ['databases.roundup.tables.comments.rows.live-comment.update']));
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0]).toEqual(
      expect.objectContaining({ comment: 'After realtime', likeCount: 4, dislikeCount: 1, edited: true }),
    );
    await act(async () => handler?.({ $id: 'live-comment' }, [
      'databases.roundup.tables.comments.rows.live-comment.delete',
    ]));
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data).toHaveLength(0);
  });

  test('allows the post owner to moderate another user comment', async () => {
    mockGetPostById.mockResolvedValue({ $id: 'post-1', authorId: 'current-user' });
    mockListComments.mockResolvedValue({
      rows: [{
        $id: 'moderated-comment',
        $createdAt: '2026-10-16T11:00:00.000Z',
        postId: 'post-1',
        authorId: 'other-user',
        text: 'Moderate this',
        likeCount: 0,
        dislikeCount: 0,
      }],
      nextCursor: undefined,
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    await act(async () => renderer.root
      .findByProps({ testID: 'comment-row-moderated-comment' })
      .props.onLongPress({ nativeEvent: { pageX: 10, pageY: 10 } }));

    expect(renderer.root.findByProps({ testID: 'post-options' }).props.actions).toEqual([
      'pin_comment',
      'delete_comment',
      'report_comment',
    ]);

    await act(async () => renderer.root.findByProps({ testID: 'post-options' }).props.onAction('pin_comment'));
    expect(mockTogglePinnedComment).toHaveBeenCalledWith('moderated-comment');
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data[0].id).toBe('moderated-comment');
  });

  test('shows the pinned root first and allows its owner to unpin it', async () => {
    mockGetPostById.mockResolvedValue({
      $id: 'post-1',
      authorId: 'current-user',
      pinnedCommentId: 'older-comment',
      pinnedCommentIds: ['older-comment', 'second-pinned'],
    });
    mockListComments.mockResolvedValue({
      rows: [
        { $id: 'newer-comment', postId: 'post-1', authorId: 'other-user', text: 'Newer', $createdAt: '2026-10-18T12:00:00.000Z' },
        { $id: 'older-comment', postId: 'post-1', authorId: 'other-user', text: 'Older', $createdAt: '2026-10-17T12:00:00.000Z' },
        { $id: 'second-pinned', postId: 'post-1', authorId: 'other-user', text: 'Second pin', $createdAt: '2026-10-16T12:00:00.000Z' },
      ],
      nextCursor: undefined,
    });
    mockLoadProfiles.mockResolvedValue({
      currentUser: { $id: 'current-user' },
      profiles: [{ $id: 'other-user', name: 'Other User', username: 'other', avatarUrl: '' }],
    });
    mockTogglePinnedComment.mockResolvedValue({ pinnedCommentId: 'second-pinned', pinnedCommentIds: ['second-pinned'] });

    let renderer!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<CommentScreen navigation={navigation} route={route} />);
    });
    await flushAsyncWork();
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data.map((item: any) => item.id))
      .toEqual(['older-comment', 'second-pinned', 'newer-comment']);

    await act(async () => renderer.root
      .findByProps({ testID: 'comment-row-older-comment' })
      .props.onLongPress({ nativeEvent: { pageX: 10, pageY: 10 } }));
    expect(renderer.root.findByProps({ testID: 'post-options' }).props.actions[0]).toBe('unpin_comment');
    await act(async () => renderer.root.findByProps({ testID: 'post-options' }).props.onAction('unpin_comment'));
    expect(mockTogglePinnedComment).toHaveBeenCalledWith('older-comment');
    expect(renderer.root.findByProps({ testID: 'comments-list' }).props.data.map((item: any) => item.id))
      .toEqual(['second-pinned', 'newer-comment', 'older-comment']);
  });
});
