import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Alert, Linking, Modal, Share, StyleSheet, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => values.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
      removeItem: jest.fn(async (key: string) => { values.delete(key); }),
    },
  };
});

const mockGetCurrentUser = jest.fn();
const mockGetPostById = jest.fn();
const mockListBlockedUserIds = jest.fn();
const mockListConversationsPage = jest.fn();
const mockListSocialConnectionsPage = jest.fn();
const mockLoadProfiles = jest.fn();
const mockRecordPostShare = jest.fn();
const mockSearchProfiles = jest.fn();
const mockSendDirectMessage = jest.fn();
const mockSetClipboardString = jest.fn();
const mockSnapToIndex = jest.fn();

jest.mock('react-native-reanimated', () => {
  const Native = require('react-native');
  return {
    __esModule: true,
    default: { View: Native.View, FlatList: Native.FlatList },
    Easing: Native.Easing,
    ReduceMotion: { Always: 'always', Never: 'never', System: 'system' },
    runOnJS: (callback: (...args: any[]) => unknown) => callback,
    useAnimatedStyle: (factory: () => unknown) => factory(),
    useAnimatedReaction: (prepare: () => unknown, react: (value: unknown) => void) => react(prepare()),
    useAnimatedScrollHandler: (handler: (...args: any[]) => unknown) =>
      (event: { nativeEvent?: unknown }) => handler(event.nativeEvent ?? event),
    useSharedValue: (value: unknown) => require('react').useRef({ value }).current,
    withTiming: (value: unknown) => value,
  };
});
jest.mock('../src/hooks/useReducedMotion', () => () => true);

jest.mock('react-native-gesture-handler', () => {
  const ReactModule = require('react');
  const chain = () => {
    const gesture: any = {};
    ['enabled', 'activeOffsetY', 'failOffsetX', 'onBegin', 'onUpdate', 'onEnd', 'onFinalize', 'simultaneousWithExternalGesture']
      .forEach(method => { gesture[method] = jest.fn(() => gesture); });
    return gesture;
  };
  return {
    Gesture: { Pan: chain, Native: chain },
    GestureDetector: ({ children }: { children: React.ReactNode }) =>
      ReactModule.createElement(ReactModule.Fragment, null, children),
    GestureHandlerRootView: ({ children, ...props }: any) =>
      ReactModule.createElement(require('react-native').View, props, children),
  };
});

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {
    setString: (...args: unknown[]) => mockSetClipboardString(...args),
  },
}));

jest.mock('@gorhom/bottom-sheet', () => {
  const ReactModule = require('react');
  const Native = require('react-native');
  const MockBottomSheet = ReactModule.forwardRef((props: any, ref: any) => {
    ReactModule.useImperativeHandle(ref, () => ({
      close: props.onClose,
      snapToIndex: mockSnapToIndex,
    }));
    return ReactModule.createElement(Native.View, {
      testID: 'share-bottom-sheet',
      animateOnMount: props.animateOnMount,
      animationConfigs: props.animationConfigs,
      overrideReduceMotion: props.overrideReduceMotion,
      snapPoints: props.snapPoints,
      enablePanDownToClose: props.enablePanDownToClose,
      enableContentPanningGesture: props.enableContentPanningGesture,
      keyboardBehavior: props.keyboardBehavior,
      androidKeyboardInputMode: props.android_keyboardInputMode,
    }, props.children, props.footerComponent
      ? ReactModule.createElement(props.footerComponent, { animatedFooterPosition: { value: 0 } })
      : null);
  });
  return {
    __esModule: true,
    default: MockBottomSheet,
    BottomSheetFooter: ({ children }: any) => ReactModule.createElement(Native.View, null, children),
    BottomSheetTextInput: ReactModule.forwardRef((props: any, ref: any) =>
      ReactModule.createElement(Native.TextInput, { ...props, ref })),
    BottomSheetView: ({ children, ...props }: any) =>
      ReactModule.createElement(Native.View, props, children),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 12, left: 0 }),
}));

jest.mock('../src/services/appwriteAuth', () => ({
  getCurrentAppwriteUser: (...args: unknown[]) => mockGetCurrentUser(...args),
}));
jest.mock('../src/services/appwriteContent', () => ({
  getPostById: (...args: unknown[]) => mockGetPostById(...args),
  isStandaloneVideoPost: (post: { mediaType?: string; mediaUrls?: string[] }) =>
    post.mediaType === 'video' && (post.mediaUrls?.length ?? 1) === 1,
  listConversationsPage: (...args: unknown[]) => mockListConversationsPage(...args),
  recordPostShare: (...args: unknown[]) => mockRecordPostShare(...args),
  sendDirectMessage: (...args: unknown[]) => mockSendDirectMessage(...args),
}));
jest.mock('../src/services/appwriteSocial', () => ({
  listSocialConnectionsPage: (...args: unknown[]) => mockListSocialConnectionsPage(...args),
  loadProfileIdentitiesForUsers: (...args: unknown[]) => mockLoadProfiles(...args),
  searchProfiles: (...args: unknown[]) => mockSearchProfiles(...args),
}));
jest.mock('../src/services/appwriteSafety', () => ({
  listBlockedUserIds: (...args: unknown[]) => mockListBlockedUserIds(...args),
}));
jest.mock('../src/services/appwriteRealtime', () => ({
  subscribeToProfileRows: jest.fn(() => jest.fn()),
}));
jest.mock('../src/services/appwrite', () => ({
  createAppwriteId: jest.fn((prefix: string) => `${prefix}-stable-request`),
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

import ShareBottomSheet from '../src/components/ShareBottomSheet';

const alice = { $id: 'alice-id', name: 'Alice Person', username: 'alice', avatarUrl: '' };
const bob = { $id: 'bob-id', name: 'Bob Person', username: 'bob', avatarUrl: '' };

async function flushAsyncWork(delay = 0) {
  await act(async () => {
    if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay));
    else await Promise.resolve();
  });
}

function renderSheet(overrides: Partial<React.ComponentProps<typeof ShareBottomSheet>> = {}) {
  const props: React.ComponentProps<typeof ShareBottomSheet> = {
    visible: true,
    postId: 'post-1',
    caption: 'A Roundup post',
    mediaUrl: 'https://example.com/photo.jpg',
    onClose: jest.fn(),
    onShared: jest.fn(),
    ...overrides,
  };
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  act(() => {
    renderer = ReactTestRenderer.create(<ShareBottomSheet {...props} />);
  });
  return { props, renderer };
}

describe('ShareBottomSheet production behavior', () => {
  test('shares a profile to chats without attaching media or recording a post share', async () => {
    const { renderer } = renderSheet({ postId: undefined, profileId: 'profile-user', caption: '', mediaUrl: '' });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    await act(async () => renderer.root.findByProps({ testID: 'share-send-button' }).props.onPress());
    await flushAsyncWork();
    expect(mockSendDirectMessage).toHaveBeenCalledWith('alice-id', 'Shared a profile\nroundup://profile/profile-user', '', expect.any(String));
    expect(mockRecordPostShare).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  test('copies the stable profile link from the same share sheet', async () => {
    const { renderer } = renderSheet({ postId: undefined, profileId: 'profile-user', caption: '', mediaUrl: '' });
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ testID: 'share-copy-link-button' }).props.onPress());
    expect(mockSetClipboardString).toHaveBeenCalledWith('roundup://profile/profile-user');
    expect(mockGetPostById).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
  beforeAll(() => {
    jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback: (time: number) => void) => {
      callback(0);
      return 0;
    });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetCurrentUser.mockResolvedValue({ $id: 'current-user' });
    mockGetPostById.mockResolvedValue({ $id: 'post-1', mediaType: 'image' });
    mockListBlockedUserIds.mockResolvedValue(new Set<string>());
    mockListConversationsPage.mockResolvedValue({
      rows: [{ $id: 'conversation-1', participantA: 'current-user', participantB: 'alice-id' }],
    });
    mockListSocialConnectionsPage.mockResolvedValue({ items: [bob] });
    mockLoadProfiles.mockResolvedValue({ profiles: [alice] });
    mockSearchProfiles.mockResolvedValue([]);
    mockRecordPostShare.mockResolvedValue(true);
    mockSendDirectMessage.mockResolvedValue({ conversationId: 'conversation-1', created: true });
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
  });

  test('uses a gesture-native, keyboard-aware share sheet', async () => {
    const { renderer } = renderSheet();
    await flushAsyncWork();

    const sheet = renderer.root.findByProps({ testID: 'share-bottom-sheet' });
    expect(sheet.props.snapPoints).toEqual(['58%', '100%']);
    expect(renderer.root.findByType(Modal).props.animationType).toBe('none');
    expect(sheet.props.animateOnMount).toBe(false);
    expect(sheet.props.animationConfigs.duration).toBe(180);
    expect(sheet.props.animationConfigs.stiffness).toBeUndefined();
    expect(sheet.props.overrideReduceMotion).toBe('always');
    expect(sheet.props.enablePanDownToClose).toBe(true);
    expect(sheet.props.enableContentPanningGesture).toBe(false);
    expect(sheet.props.keyboardBehavior).toBe('interactive');
    expect(sheet.props.android_keyboardInputMode || sheet.props.androidKeyboardInputMode).toBe('adjustResize');
    expect(renderer.root.findByProps({ testID: 'share-search-input' })).toBeTruthy();
  });

  test('keeps Send in the fixed footer outside the scrolling recipient list', async () => {
    const { renderer } = renderSheet();
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    const list = renderer.root.findByProps({ testID: 'share-recipient-list' });
    const footer = renderer.root.findByProps({ testID: 'share-footer' });
    expect(StyleSheet.flatten(list.props.style)).toMatchObject({ flex: 1, minHeight: 0 });
    expect(StyleSheet.flatten(footer.props.style).flexShrink).toBe(0);
    expect(footer.findByProps({ testID: 'share-send-button' })).toBeTruthy();
    expect(list.findAllByProps({ testID: 'share-send-button' })).toHaveLength(0);
    expect(footer.findByProps({ testID: 'share-copy-link-button' })).toBeTruthy();
    expect(StyleSheet.flatten(footer.props.style).flexDirection).toBe('column-reverse');
    expect(renderer.root.findByProps({ testID: 'share-sheet-content' }).findAllByProps({ testID: 'share-footer' })).toHaveLength(0);
    expect(list.props.keyboardShouldPersistTaps).toBe('handled');
  });

  test('expands to full height when recipient search receives focus', async () => {
    const { renderer } = renderSheet();
    await flushAsyncWork();
    mockSnapToIndex.mockClear();
    await act(async () => renderer.root.findByProps({ testID: 'share-search-input' }).props.onFocus());
    expect(mockSnapToIndex).toHaveBeenCalledWith(1);
  });

  test('shows icon-only app shortcuts in a horizontal bottom row', async () => {
    const { renderer } = renderSheet();
    await flushAsyncWork();
    const row = renderer.root.findByProps({ testID: 'share-external-actions' });
    expect(row.props.horizontal).toBe(true);
    expect(row.findAllByType(Text)).toHaveLength(0);
    for (const app of ['whatsapp', 'telegram', 'x', 'email']) {
      expect(row.findByProps({ testID: `share-app-${app}` }).props.accessibilityLabel).toMatch(/^Share to /);
    }
  });

  test('hands off the real post link without pretending that another app confirmed a send', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined);
    const { props, renderer } = renderSheet();
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ testID: 'share-app-whatsapp' }).props.onPress());
    expect(open).toHaveBeenCalledWith(expect.stringContaining('whatsapp://send?text='));
    expect(decodeURIComponent(open.mock.lastCall![0])).toContain('roundup://post/post-1');
    expect(mockRecordPostShare).not.toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  test('puts chats shared with recently ahead of other recipients', async () => {
    await AsyncStorage.setItem('roundup:recent-share:current-user', JSON.stringify(['bob-id']));
    const { renderer } = renderSheet();
    await flushAsyncWork();
    const recipientList = renderer.root.findByProps({ testID: 'share-recipient-list' });
    expect(recipientList.props.horizontal).toBe(false);
    expect(recipientList.props.data.map((recipient: { id: string }) => recipient.id)).toEqual(['bob-id', 'alice-id']);
    await act(async () => { renderer.unmount(); });
    await AsyncStorage.removeItem('roundup:recent-share:current-user');
  });

  test('ignores a stale recent-people response after the sheet is reopened', async () => {
    let finishOldLoad!: (value: { rows: Array<{ $id: string; participantA: string; participantB: string }> }) => void;
    mockListConversationsPage.mockImplementationOnce(() => new Promise(resolve => { finishOldLoad = resolve; }));
    const { props, renderer } = renderSheet();
    await flushAsyncWork();

    await act(async () => { renderer.update(<ShareBottomSheet {...props} visible={false} />); });
    mockListConversationsPage.mockResolvedValueOnce({
      rows: [{ $id: 'conversation-2', participantA: 'current-user', participantB: 'bob-id' }],
    });
    await act(async () => { renderer.update(<ShareBottomSheet {...props} visible />); });
    await flushAsyncWork();
    finishOldLoad({ rows: [{ $id: 'conversation-1', participantA: 'current-user', participantB: 'alice-id' }] });
    await flushAsyncWork();

    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Select bob' }).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Select alice' })).toHaveLength(0);
    await act(async () => { renderer.unmount(); });
  });

  test('shares to multiple chats and reports one unique account share', async () => {
    mockSendDirectMessage
      .mockResolvedValueOnce({ conversationId: 'conversation-1', created: true, shareRecorded: true })
      .mockResolvedValueOnce({ conversationId: 'conversation-2', created: true, shareRecorded: false });
    const { props, renderer } = renderSheet();
    await flushAsyncWork();

    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select bob' }).props.onPress());
    await act(async () => renderer.root.findByProps({ testID: 'share-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockSendDirectMessage).toHaveBeenCalledTimes(2);
    expect(mockSendDirectMessage).toHaveBeenCalledWith(
      'alice-id',
      'Shared a post\n[roundup-post:post-1]',
      '',
      'share-stable-request',
    );
    expect(mockRecordPostShare).not.toHaveBeenCalled();
    expect(props.onShared).toHaveBeenCalledWith('post-1', 1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  test('ignores a rapid second tap on chat send', async () => {
    const { renderer } = renderSheet();
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    const send = renderer.root.findByProps({ testID: 'share-send-button' }).props.onPress;

    await act(async () => {
      const first = send();
      const second = send();
      await Promise.all([first, second]);
    });

    expect(mockSendDirectMessage).toHaveBeenCalledTimes(1);
  });

  test('retries only failed recipients with the same idempotency request id', async () => {
    mockSendDirectMessage
      .mockResolvedValueOnce({ conversationId: 'conversation-1', created: true, shareRecorded: true })
      .mockRejectedValueOnce(new Error('Temporary failure'))
      .mockResolvedValueOnce({ conversationId: 'conversation-2', created: true, shareRecorded: false });
    const { props, renderer } = renderSheet();
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select bob' }).props.onPress());
    await act(async () => renderer.root.findByProps({ testID: 'share-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(props.onShared).toHaveBeenLastCalledWith('post-1', 1);
    expect(renderer.root.findByProps({ testID: 'share-send-button' }).props.accessibilityLabel)
      .toContain('1 selected person');
    const firstBobRequestId = mockSendDirectMessage.mock.calls[1][3];

    await act(async () => renderer.root.findByProps({ testID: 'share-send-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockSendDirectMessage.mock.calls[2][0]).toBe('bob-id');
    expect(mockSendDirectMessage.mock.calls[2][3]).toBe(firstBobRequestId);
    expect(props.onShared).toHaveBeenCalledTimes(1);
    expect(props.onShared).toHaveBeenLastCalledWith('post-1', 1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  test('records one share only after the native share completes', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
    const { props, renderer } = renderSheet();
    await flushAsyncWork();

    await act(async () => renderer.root.findByProps({ testID: 'share-native-button' }).props.onPress());
    await flushAsyncWork();

    expect(Share.share).toHaveBeenCalledWith({
      message: 'Check out this post on Roundup\nroundup://post/post-1',
    });
    expect(mockRecordPostShare).toHaveBeenCalledWith('post-1');
    expect(props.onShared).toHaveBeenCalledWith('post-1', 1);
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  test('copies the stable post link without closing the sheet', async () => {
    const { props, renderer } = renderSheet();
    await flushAsyncWork();

    await act(async () => renderer.root.findByProps({ testID: 'share-copy-link-button' }).props.onPress());
    await flushAsyncWork();

    expect(mockSetClipboardString).toHaveBeenCalledWith('roundup://post/post-1');
    expect(mockRecordPostShare).toHaveBeenCalledWith('post-1');
    expect(props.onShared).toHaveBeenCalledWith('post-1', 1);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(renderer.root.findByProps({ testID: 'share-copy-link-button' }).props.accessibilityLabel)
      .toBe('Link copied');
    act(() => renderer.unmount());
  });

  test('shares a standalone video as a Vid but keeps a mixed carousel in Feed', async () => {
    const { renderer } = renderSheet({ mediaUrl: 'https://stream.mux.com/video.m3u8', isVideo: true });
    await flushAsyncWork();
    mockGetPostById.mockResolvedValueOnce({ $id: 'post-1', mediaType: 'video' });
    await act(async () => renderer.root.findByProps({ testID: 'share-copy-link-button' }).props.onPress());
    expect(mockSetClipboardString).toHaveBeenLastCalledWith('roundup://vid/post-1');

    mockGetPostById.mockResolvedValueOnce({ $id: 'post-1', mediaType: 'video', mediaUrls: ['photo.jpg', 'video.m3u8'] });
    await act(async () => renderer.root.findByProps({ testID: 'share-copy-link-button' }).props.onPress());
    expect(mockSetClipboardString).toHaveBeenLastCalledWith('roundup://post/post-1');
    act(() => renderer.unmount());
  });

  test('does not double-open or count a dismissed native share on rapid taps', async () => {
    let resolveShare!: (result: Awaited<ReturnType<typeof Share.share>>) => void;
    jest.spyOn(Share, 'share').mockReturnValue(new Promise(resolve => { resolveShare = resolve; }));
    const { props, renderer } = renderSheet();
    await flushAsyncWork();
    const openNativeShare = renderer.root.findByProps({ testID: 'share-native-button' }).props.onPress;

    act(() => {
      openNativeShare();
      openNativeShare();
    });
    await flushAsyncWork();
    expect(Share.share).toHaveBeenCalledTimes(1);
    await act(async () => resolveShare({ action: Share.dismissedAction }));
    await flushAsyncWork();

    expect(mockRecordPostShare).not.toHaveBeenCalled();
    expect(props.onShared).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  test('shares video posts with the Vids deep link even when the media URL is not Mux', async () => {
    jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });
    mockGetPostById.mockResolvedValueOnce({ $id: 'post-1', mediaType: 'video' });
    const { renderer } = renderSheet({
      isVideo: true,
      mediaUrl: 'https://storage.example.com/device-video.mp4',
    });
    await flushAsyncWork();

    await act(async () => renderer.root.findByProps({ testID: 'share-native-button' }).props.onPress());
    await flushAsyncWork();

    expect(Share.share).toHaveBeenCalledWith({
      message: 'Check out this post on Roundup\nroundup://vid/post-1',
    });
  });

  test('keeps searched people in named chat rows and selectable', async () => {
    mockSearchProfiles.mockResolvedValue([alice, bob]);
    const { renderer } = renderSheet();
    await flushAsyncWork();
    await act(async () => renderer.root.findByProps({ testID: 'share-search-input' }).props.onChangeText('person'));
    await flushAsyncWork(300);
    expect(renderer.root.findByProps({ testID: 'share-recipient-list' }).props.horizontal).toBe(false);
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select alice' }).props.onPress());
    await act(async () => renderer.root.findByProps({ accessibilityLabel: 'Select bob' }).props.onPress());
    expect(renderer.root.findByProps({ testID: 'share-send-button' }).props.accessibilityLabel).toContain('2 selected');
    await act(async () => renderer.unmount());
  });

  test('shows a retryable error when recipient search fails', async () => {
    mockSearchProfiles.mockRejectedValue(new Error('Offline'));
    const { renderer } = renderSheet();
    await flushAsyncWork();

    await act(async () => renderer.root.findByProps({ testID: 'share-search-input' }).props.onChangeText('missing'));
    await flushAsyncWork(300);

    expect(renderer.root.findByProps({ testID: 'share-search-retry' })).toBeTruthy();
    expect(renderer.root.findAll(node => node.props.children === 'Could not search people. Check your connection and try again.').length)
      .toBeGreaterThan(0);
  });
});
