jest.mock('../src/navigation/navigationContainerRef', () => ({
  navigationRef: { isReady: jest.fn(() => true), navigate: jest.fn() },
}));

import { navigationRef } from '../src/navigation/navigationContainerRef';
import { notificationTargetUri, parseRoundupUri, roundupUri, routeRoundupUri } from '../src/navigation/uriRouter';

describe('Roundup URI router', () => {
  beforeEach(() => {
    jest.mocked(navigationRef.navigate).mockClear();
    jest.mocked(navigationRef.isReady).mockReturnValue(true);
  });

  it('parses stable content destinations', () => {
    expect(parseRoundupUri('roundup://post/post_123')).toEqual({ kind: 'home', postId: 'post_123' });
    expect(parseRoundupUri('roundup://brief/post_123')).toEqual({ kind: 'brief', postId: 'post_123' });
    expect(parseRoundupUri('roundup://brief/post_123?comment=comment_4')).toEqual({ kind: 'brief', postId: 'post_123', commentId: 'comment_4' });
    expect(parseRoundupUri('roundup://comments/post_123?comment=comment_4')).toEqual({ kind: 'comments', postId: 'post_123', commentId: 'comment_4' });
    expect(parseRoundupUri('roundup://followers?requester=user_3')).toEqual({ kind: 'followers', tab: 'Followers', userId: undefined, focusRequesterId: 'user_3' });
    expect(parseRoundupUri('roundup://vid/vid-456')).toEqual({ kind: 'vid', postId: 'vid-456' });
    expect(parseRoundupUri('roundup://vid/vid-456?t=12.4')).toEqual({ kind: 'vid', postId: 'vid-456', startAtSeconds: 12.4 });
    expect(parseRoundupUri('roundup://chat/user.7')).toEqual({ kind: 'chat', userId: 'user.7' });
    expect(parseRoundupUri('roundup://chat-info/user.7')).toEqual({ kind: 'chat-info', userId: 'user.7' });
    expect(parseRoundupUri('roundup://profile/user_9')).toEqual({ kind: 'profile', userId: 'user_9' });
  });

  it('supports safe query IDs and composer modes', () => {
    expect(parseRoundupUri('roundup://post?id=abc_1')).toEqual({ kind: 'home', postId: 'abc_1' });
    expect(parseRoundupUri('roundup://create/media')).toEqual({ kind: 'create', mode: 'media' });
    expect(parseRoundupUri('roundup://create/vid')).toEqual({ kind: 'create', mode: 'vid' });
    expect(roundupUri('comments', 'post 1')).toBe('roundup://comments/post%201');
  });

  it('rejects unknown, external and malformed destinations', () => {
    expect(parseRoundupUri('https://roundup.example/post/123')).toBeUndefined();
    expect(parseRoundupUri('roundup://admin/delete-all')).toBeUndefined();
    expect(parseRoundupUri('roundup://post/%E0%A4%A')).toBeUndefined();
    expect(parseRoundupUri('roundup://post/../../settings')).toBeUndefined();
    expect(parseRoundupUri('roundup://vid/vid-456?t=Infinity')).toEqual({ kind: 'vid', postId: 'vid-456' });
  });

  it('routes content into the correct independent tab stack', () => {
    expect(routeRoundupUri('roundup://vid/vid_1')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Vids',
      params: { screen: 'VidsFeed', params: { focusPostId: 'vid_1' } },
    });

    expect(routeRoundupUri('roundup://vid/vid_1?t=5.2')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenLastCalledWith('MainTabs', {
      screen: 'Vids',
      params: { screen: 'VidsFeed', params: { focusPostId: 'vid_1', startAtSeconds: 5.2 } },
    });

    expect(routeRoundupUri('roundup://chat/user_2')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenLastCalledWith('MainTabs', {
      screen: 'Chats',
      params: { screen: 'Conversation', params: { uid: 'user_2' } },
    });

    expect(routeRoundupUri('roundup://chat-info/user_2')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenLastCalledWith('MainTabs', {
      screen: 'Chats',
      params: { screen: 'ConversationInfo', params: { uid: 'user_2' } },
    });
  });

  it('keeps Activity detail targets in its own stack so Back returns to notifications', () => {
    const localNavigation = { navigate: jest.fn() };
    expect(routeRoundupUri('roundup://profile/user_9', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('OtherUserProfile', { uid: 'user_9' });
    expect(routeRoundupUri('roundup://followers?requester=user_3', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('Followers', {
      tab: 'Followers', userId: undefined, focusRequesterId: 'user_3',
    });
    expect(routeRoundupUri('roundup://chat/user_2', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('Conversation', { uid: 'user_2' });
    expect(routeRoundupUri('roundup://comments/post_1?comment=comment_4', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('CommentScreen', { postId: 'post_1', focusCommentId: 'comment_4' });
    expect(routeRoundupUri('roundup://brief/post_2', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('BriefPost', { postId: 'post_2' });
    expect(routeRoundupUri('roundup://vid/vid_1?t=5.2', localNavigation)).toBe(true);
    expect(localNavigation.navigate).toHaveBeenLastCalledWith('HomeVideoViewer', { focusPostId: 'vid_1', startAtSeconds: 5.2 });
    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('opens the video-only composer from its internal URI', () => {
    expect(routeRoundupUri('roundup://create/vid')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Home',
      params: { screen: 'CreatePost', params: { mode: 'vid' } },
    });
  });

  it('opens a brief post with its attached comments', () => {
    expect(routeRoundupUri('roundup://brief/post_1')).toBe(true);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MainTabs', {
      screen: 'Home',
      params: { screen: 'BriefPost', params: { postId: 'post_1' } },
    });
  });

  it('does not navigate before the container is ready', () => {
    jest.mocked(navigationRef.isReady).mockReturnValue(false);
    expect(routeRoundupUri('roundup://nearby')).toBe(false);
    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('maps notification rows and phone pushes to the same safe destination', () => {
    expect(notificationTargetUri('comment', 'user_1', 'post_1')).toBe('roundup://comments/post_1');
    expect(notificationTargetUri('comment', 'user_1', 'post_1', 'commented on your post', {
      targetType: 'comments', commentId: 'comment_7',
    })).toBe('roundup://comments/post_1?comment=comment_7');
    expect(notificationTargetUri('comment', 'user_1', 'post_1', 'commented on your post', {
      targetType: 'brief', commentId: 'comment_7',
    })).toBe('roundup://brief/post_1?comment=comment_7');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'mentioned you in a comment')).toBe('roundup://comments/post_1');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'New comment', {
      targetType: 'comments', commentId: 'comment_8',
    })).toBe('roundup://comments/post_1?comment=comment_8');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'New comment', {
      targetType: 'brief', commentId: 'comment_9',
    })).toBe('roundup://brief/post_1?comment=comment_9');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'tagged you in a post')).toBe('roundup://post/post_1');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'tagged you in a post', { targetType: 'vid' })).toBe('roundup://vid/post_1');
    expect(notificationTargetUri('mention', 'user_1', 'post_1', 'You were tagged', { targetType: 'brief' })).toBe('roundup://brief/post_1');
    expect(notificationTargetUri('like', 'user_1', 'post_1', 'liked your post', { targetType: 'brief' })).toBe('roundup://brief/post_1');
    expect(notificationTargetUri('like', 'user_1', 'post_1', 'liked your comment', { targetType: 'comments', commentId: 'comment_1' })).toBe('roundup://comments/post_1?comment=comment_1');
    expect(notificationTargetUri('like', 'user_1', 'post_1', 'liked your comment', { targetType: 'brief', commentId: 'comment_1' })).toBe('roundup://brief/post_1?comment=comment_1');
    expect(notificationTargetUri('message', 'user_2', 'room_1')).toBe('roundup://chat/user_2');
    expect(notificationTargetUri('follow_request', 'user_3')).toBe('roundup://followers?requester=user_3');
    expect(notificationTargetUri('nearby', 'user_4')).toBe('roundup://profile/user_4');
    expect(notificationTargetUri('nearby')).toBe('roundup://nearby');
    expect(notificationTargetUri('future_event', 'user_5', 'resource_1')).toBe('roundup://notifications');
  });
});
