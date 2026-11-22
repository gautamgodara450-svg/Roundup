import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { FlatList, StyleSheet } from 'react-native';

jest.mock('@react-navigation/native', () => ({
  DefaultTheme: { colors: {} },
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(async () => null) }));
jest.mock('../src/components/ScreenHeader', () => ({ right }: any) => require('react').createElement(require('react-native').View, { testID: 'chat-details-header' }, right));
jest.mock('../src/components/ReportBottomSheet', () => 'ReportSheet');
jest.mock('../src/components/RoundupLoader', () => 'Loader');
jest.mock('../src/components/NearbyEmptyCat', () => 'EmptyCat');
jest.mock('../src/components/CircularAvatar', () => 'CircularAvatar');
jest.mock('../src/components/PostOptionsPopover', () => ({
  __esModule: true, default: 'OptionsMenu', createPostOptionsAnchor: () => ({ x: 300, y: 50 }),
}));
jest.mock('../src/services/appwriteAuth', () => ({ getCurrentAppwriteUser: jest.fn(async () => ({ $id: 'viewer' })) }));
jest.mock('../src/services/appwriteContent', () => ({
  getOrCreateConversation: jest.fn(async () => ({ $id: 'room', participantA: 'viewer', participantB: 'other-user' })),
  listMessagesPage: jest.fn(async () => ({ rows: [] })),
  updateConversationState: jest.fn(async () => undefined),
}));
jest.mock('../src/services/appwrite', () => ({ getAppwriteRealtimeJwt: jest.fn(async () => 'test-jwt') }));
jest.mock('../src/services/appwriteRealtime', () => ({ realtimeEqual: jest.fn(), subscribeToTableRowsMatching: () => () => undefined }));
jest.mock('../src/services/appwriteSafety', () => ({ isUserBlocked: jest.fn(async () => false) }));
jest.mock('../src/services/appwriteSocial', () => ({ loadProfileIdentitiesForUsers: jest.fn(async () => ({ profiles: [{ $id: 'other-user', name: 'Alice', username: 'alice' }] })) }));
jest.mock('../src/services/appwriteModeration', () => ({ submitReport: jest.fn() }));
jest.mock('../src/navigation/uriRouter', () => ({ roundupUri: jest.fn(), routeRoundupUri: jest.fn() }));

import ConversationInfoScreen from '../src/screens/ConversationInfoScreen';
import CircularAvatar from '../src/components/CircularAvatar';
import { listMessagesPage } from '../src/services/appwriteContent';

test('compact circular identity sits beside vertical actions, with overflow in the header', async () => {
  const navigate = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<ConversationInfoScreen navigation={{ navigate, goBack: jest.fn() }} route={{ params: { uid: 'other-user', name: 'Alice' } }} />);
    });
    expect(renderer.root.findByType(CircularAvatar).props.size).toBe(96);
    expect(StyleSheet.flatten(renderer.root.findByProps({ testID: 'chat-details-identity-row' }).props.style).flexDirection).toBe('row');
    const actions = renderer.root.findByProps({ testID: 'chat-details-actions' });
    expect(StyleSheet.flatten(actions.props.style).flexDirection).toBe('column');
    expect(actions.findAllByProps({ accessibilityLabel: 'More chat options' })).toHaveLength(0);
    const more = renderer.root.findByProps({ testID: 'chat-details-header' }).findByProps({ accessibilityLabel: 'More chat options' });
    await act(async () => more.props.onPress({ nativeEvent: { pageX: 300, pageY: 50 } }));
    expect(renderer.root.findByType('OptionsMenu' as any).props.anchor).toEqual({ x: 300, y: 50 });
    await act(async () => actions.findByProps({ accessibilityLabel: 'Search this chat' }).props.onPress());
    expect(navigate).toHaveBeenCalledWith('ConversationSearch', expect.objectContaining({ uid: 'other-user', conversationId: 'room' }));
  } finally { await act(async () => renderer?.unmount()); }
});

test('shared media pages load on scroll without a Load older button', async () => {
  const list = jest.mocked(listMessagesPage);
  list.mockResolvedValueOnce({ rows: Array.from({ length: 12 }, (_, index) => ({
    $id: `message-${index}`, roomId: 'room', roomType: 'direct' as const, senderId: 'viewer', mediaUrl: `https://example.test/${index}.jpg`,
  })), nextCursor: 'older-cursor' }).mockResolvedValueOnce({ rows: [], nextCursor: undefined });
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<ConversationInfoScreen navigation={{ navigate: jest.fn(), goBack: jest.fn() }} route={{ params: { uid: 'other-user' } }} />);
    });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Load older shared items' })).toHaveLength(0);
    expect(renderer.root.findByType(FlatList).props.data).toHaveLength(12);
    await act(async () => renderer.root.findByType(FlatList).props.onEndReached());
    expect(list).toHaveBeenLastCalledWith('room', 'older-cursor', undefined);
    expect(renderer.root.findByType(FlatList).props.data).toHaveLength(12);
  } finally { await act(async () => renderer?.unmount()); }
});

test('text-only pages do not leave shared media stuck behind an invisible scroll boundary', async () => {
  const list = jest.mocked(listMessagesPage);
  list.mockResolvedValueOnce({ rows: [], nextCursor: 'text-page' }).mockResolvedValueOnce({ rows: [{
    $id: 'older-photo', roomId: 'room', roomType: 'direct', senderId: 'viewer', mediaUrl: 'https://example.test/photo.jpg',
  }], nextCursor: undefined });
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<ConversationInfoScreen navigation={{ navigate: jest.fn(), goBack: jest.fn() }} route={{ params: { uid: 'other-user' } }} />);
    });
    expect(list).toHaveBeenLastCalledWith('room', 'text-page', undefined);
    expect(renderer.root.findByType(FlatList).props.data).toHaveLength(1);
  } finally { await act(async () => renderer?.unmount()); }
});
