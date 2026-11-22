jest.mock('../src/navigation/navigationContainerRef', () => ({ navigationRef: { isReady: () => true, navigate: jest.fn() } }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: jest.fn(() => 0) }));
jest.mock('../src/services/appwriteContent', () => ({
  getPostById: jest.fn(), getPostMediaUrls: (post: { mediaUrl?: string }) => post.mediaUrl ? [post.mediaUrl] : [],
}));
import { Alert } from 'react-native';
import { getPostById } from '../src/services/appwriteContent';
import { navigationRef } from '../src/navigation/navigationContainerRef';
import { openNotificationTarget } from '../src/navigation/notificationNavigation';

beforeEach(() => { jest.clearAllMocks(); });
test('phone post likes open the exact post, not a generic Home feed', async () => {
  jest.mocked(getPostById).mockResolvedValue({ $id: 'post', authorId: 'author', mediaUrl: 'photo' } as any);
  await openNotificationTarget({ type: 'like', actorId: 'peer', resourceId: 'post' });
  expect(navigationRef.navigate).toHaveBeenCalledWith('MainTabs', { screen: 'Home', params: {
    screen: 'SharedPost', params: { postId: 'post', userId: 'author', focusedOnly: true },
  } });
});
test('reply opens its parent post and focuses that exact comment', async () => {
  jest.mocked(getPostById).mockResolvedValue({ $id: 'post', authorId: 'author', mediaUrl: 'photo' } as any);
  const navigate = jest.fn();
  await openNotificationTarget({ type: 'comment', resourceId: 'post', commentId: 'reply' }, { navigate });
  expect(navigate.mock.calls.map(call => call[0])).toEqual(['SharedPost', 'CommentScreen']);
  expect(navigate).toHaveBeenLastCalledWith('CommentScreen', { postId: 'post', focusCommentId: 'reply' });
});
test('brief post and video alerts resolve their own content type', async () => {
  const navigate = jest.fn();
  jest.mocked(getPostById).mockResolvedValueOnce({ $id: 'brief', authorId: 'author' } as any);
  await openNotificationTarget({ type: 'new_post', resourceId: 'brief' }, { navigate });
  expect(navigate).toHaveBeenLastCalledWith('BriefPost', { postId: 'brief' });
  jest.mocked(getPostById).mockResolvedValueOnce({ $id: 'vid', authorId: 'author', mediaUrl: 'video' } as any);
  await openNotificationTarget({ type: 'new_post', resourceId: 'vid', targetType: 'vid' }, { navigate });
  expect(navigate).toHaveBeenLastCalledWith('HomeVideoViewer', { focusPostId: 'vid' });
});
test('message alerts focus the message in its own conversation', async () => {
  await openNotificationTarget({ type: 'message', actorId: 'peer', resourceId: 'room', messageId: 'message' });
  expect(navigationRef.navigate).toHaveBeenCalledWith('MainTabs', { screen: 'Chats', params: {
    screen: 'Conversation', params: { uid: 'peer', roomId: 'room', focusMessageId: 'message' },
  } });
});
test('deleted posts do not open unrelated content', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.mocked(getPostById).mockResolvedValue(undefined as any);
  expect(await openNotificationTarget({ type: 'like', resourceId: 'gone' })).toBe(false);
  expect(navigationRef.navigate).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('Post unavailable', expect.any(String));
  jest.restoreAllMocks();
});
