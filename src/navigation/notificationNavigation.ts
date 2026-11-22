import { Alert } from 'react-native';
import { getAuthGeneration } from '../services/appwriteAuth';
import { getPostById, getPostMediaUrls } from '../services/appwriteContent';
import { navigationRef } from './navigationContainerRef';
import { notificationTargetUri, parseRoundupUri, routeRoundupUri } from './uriRouter';

type Target = {
  type?: string; actorId?: string; resourceId?: string; text?: string;
  targetType?: string; commentId?: string; messageId?: string;
};
type Navigation = { navigate: (screen: string, params?: object) => void };
let openingGeneration = 0;

/** Phone and Activity taps open the same exact, permission-checked resource. */
export async function openNotificationTarget(target: Target, localNavigation?: Navigation, isActive = () => true) {
  const request = ++openingGeneration;
  const auth = getAuthGeneration();
  const current = () => request === openingGeneration && auth === getAuthGeneration() && isActive();
  const uri = notificationTargetUri(target.type, target.actorId, target.resourceId, target.text, target);
  const destination = parseRoundupUri(uri);
  if (!destination) return false;
  const navigate = (screen: string, params: object) => {
    if (localNavigation) localNavigation.navigate(screen, params);
    else navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen, params } } as any);
  };
  if (destination.kind === 'chat' && destination.userId && target.messageId && /^[A-Za-z0-9_.-]{1,64}$/.test(target.messageId)) {
    const params = { uid: destination.userId, focusMessageId: target.messageId,
      ...(target.resourceId ? { roomId: target.resourceId } : {}) };
    if (localNavigation) localNavigation.navigate('Conversation', params);
    else navigationRef.navigate('MainTabs', { screen: 'Chats', params: { screen: 'Conversation', params } });
    return true;
  }
  if (['home', 'comments', 'brief', 'vid'].includes(destination.kind) && 'postId' in destination && destination.postId) {
    try {
      const post = await getPostById(destination.postId);
      if (!current()) return false;
      if (!post) {
        Alert.alert('Post unavailable', 'This post may have been deleted or is no longer visible to you.');
        return false;
      }
      const commentId = 'commentId' in destination ? destination.commentId : undefined;
      if (!getPostMediaUrls(post).length) {
        navigate('BriefPost', { postId: post.$id, ...(commentId ? { focusCommentId: commentId } : {}) });
      } else if (destination.kind === 'vid') {
        navigate('HomeVideoViewer', { focusPostId: post.$id });
      } else {
        navigate('SharedPost', { postId: post.$id, userId: post.authorId, focusedOnly: true });
        if (destination.kind === 'comments' || commentId) {
          navigate('CommentScreen', { postId: post.$id, ...(commentId ? { focusCommentId: commentId } : {}) });
        }
      }
      return true;
    } catch {
      if (current()) Alert.alert('Could not open post', 'Check your connection and try again.');
      return false;
    }
  }
  return current() && routeRoundupUri(uri, localNavigation);
}
