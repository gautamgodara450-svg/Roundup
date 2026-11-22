import { navigationRef } from './navigationContainerRef';

export type RoundupDestination =
  | { kind: 'chat'; userId: string }
  | { kind: 'chat-info'; userId: string }
  | { kind: 'comments'; postId: string; commentId?: string }
  | { kind: 'brief'; postId: string; commentId?: string }
  | { kind: 'create'; mode?: 'brief' | 'media' | 'vid' }
  | { kind: 'followers'; tab: 'Followers' | 'Following'; userId?: string; focusRequesterId?: string }
  | { kind: 'home'; postId?: string }
  | { kind: 'nearby' }
  | { kind: 'notifications' }
  | { kind: 'profile'; userId?: string }
  | { kind: 'search' }
  | { kind: 'vid'; postId?: string; startAtSeconds?: number };

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const safeId = (value?: string) => value && SAFE_ID.test(value) ? value : undefined;

/** Parse only Roundup's allow-listed internal destinations. */
export function parseRoundupUri(input: string): RoundupDestination | undefined {
  if (!input.startsWith('roundup://')) return undefined;
  const [rawPath, rawQuery = ''] = input.slice('roundup://'.length).split('?');
  let parts: string[];
  try {
    parts = rawPath.split('/').filter(Boolean).map(part => decodeURIComponent(part));
  } catch {
    return undefined;
  }
  const query = new URLSearchParams(rawQuery);
  const id = safeId(parts[1] || query.get('id') || undefined);
  const commentId = safeId(query.get('comment') || undefined);
  const requesterId = safeId(query.get('requester') || undefined);
  switch (parts[0]) {
    case 'home': return { kind: 'home' };
    case 'post': return id ? { kind: 'home', postId: id } : undefined;
    case 'brief': return id ? { kind: 'brief', postId: id, ...(commentId ? { commentId } : {}) } : undefined;
    case 'vid': {
      const rawTime = query.get('t');
      const time = rawTime !== null && /^\d+(?:\.\d{1,2})?$/.test(rawTime) ? Number(rawTime) : 0;
      const startAtSeconds = time > 0 && time <= 3600 ? time : undefined;
      return id ? { kind: 'vid', postId: id, ...(startAtSeconds ? { startAtSeconds } : {}) } : { kind: 'vid' };
    }
    case 'nearby': return { kind: 'nearby' };
    case 'chats': return { kind: 'chat', userId: '' };
    case 'chat': return id ? { kind: 'chat', userId: id } : undefined;
    case 'chat-info': return id ? { kind: 'chat-info', userId: id } : undefined;
    case 'profile': return id ? { kind: 'profile', userId: id } : undefined;
    case 'me': return { kind: 'profile' };
    case 'comments': return id ? { kind: 'comments', postId: id, ...(commentId ? { commentId } : {}) } : undefined;
    case 'notifications': return { kind: 'notifications' };
    case 'search': return { kind: 'search' };
    case 'followers': return { kind: 'followers', tab: 'Followers', userId: id, ...(requesterId ? { focusRequesterId: requesterId } : {}) };
    case 'following': return { kind: 'followers', tab: 'Following', userId: id };
    case 'create': {
      const mode = parts[1] === 'brief' || parts[1] === 'media' || parts[1] === 'vid' ? parts[1] : undefined;
      return { kind: 'create', mode };
    }
    default: return undefined;
  }
}

/** All buttons, pushes, deep links and future server click_action values use this router. */
export function routeRoundupUri(
  uri: string,
  localNavigation?: { navigate: (screen: string, params?: object) => void },
): boolean {
  if (!navigationRef.isReady()) return false;
  const destination = parseRoundupUri(uri);
  if (!destination) return false;
  switch (destination.kind) {
    case 'home':
      navigationRef.navigate('MainTabs', {
        screen: 'Home',
        params: { screen: 'HomeFeed', params: destination.postId ? { focusPostId: destination.postId } : undefined },
      });
      break;
    case 'vid':
      if (localNavigation && destination.postId) {
        localNavigation.navigate('HomeVideoViewer', {
          focusPostId: destination.postId,
          ...(destination.startAtSeconds ? { startAtSeconds: destination.startAtSeconds } : {}),
        });
        break;
      }
      navigationRef.navigate('MainTabs', {
        screen: 'Vids',
        params: { screen: 'VidsFeed', params: destination.postId
          ? { focusPostId: destination.postId, ...(destination.startAtSeconds ? { startAtSeconds: destination.startAtSeconds } : {}) }
          : undefined },
      });
      break;
    case 'nearby':
      navigationRef.navigate('MainTabs', { screen: 'Nearby', params: { screen: 'NearbyFeed' } });
      break;
    case 'chat':
      if (localNavigation && destination.userId) {
        localNavigation.navigate('Conversation', { uid: destination.userId });
        break;
      }
      navigationRef.navigate('MainTabs', {
        screen: 'Chats',
        params: destination.userId
          ? { screen: 'Conversation', params: { uid: destination.userId } }
          : { screen: 'ChatsInbox' },
      });
      break;
    case 'chat-info':
      navigationRef.navigate('MainTabs', {
        screen: 'Chats',
        params: { screen: 'ConversationInfo', params: { uid: destination.userId } },
      });
      break;
    case 'profile':
      if (localNavigation && destination.userId) {
        localNavigation.navigate('OtherUserProfile', { uid: destination.userId });
        break;
      }
      navigationRef.navigate('MainTabs', {
        screen: 'Profile',
        params: destination.userId
          ? { screen: 'OtherUserProfile', params: { uid: destination.userId } }
          : { screen: 'ProfileMain' },
      });
      break;
    case 'comments':
      if (localNavigation) {
        localNavigation.navigate('CommentScreen', {
          postId: destination.postId,
          ...(destination.commentId ? { focusCommentId: destination.commentId } : {}),
        });
        break;
      }
      navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen: 'CommentScreen', params: {
        postId: destination.postId,
        ...(destination.commentId ? { focusCommentId: destination.commentId } : {}),
      } } });
      break;
    case 'brief':
      if (localNavigation) {
        localNavigation.navigate('BriefPost', {
          postId: destination.postId,
          ...(destination.commentId ? { focusCommentId: destination.commentId } : {}),
        });
        break;
      }
      navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen: 'BriefPost', params: {
        postId: destination.postId,
        ...(destination.commentId ? { focusCommentId: destination.commentId } : {}),
      } } });
      break;
    case 'notifications':
      navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen: 'Notification' } });
      break;
    case 'search':
      navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen: 'Search' } });
      break;
    case 'followers':
      if (localNavigation) {
        localNavigation.navigate('Followers', {
          tab: destination.tab,
          userId: destination.userId,
          ...(destination.focusRequesterId ? { focusRequesterId: destination.focusRequesterId } : {}),
        });
        break;
      }
      navigationRef.navigate('MainTabs', {
        screen: 'Profile',
        params: { screen: 'Followers', params: {
          tab: destination.tab, userId: destination.userId,
          ...(destination.focusRequesterId ? { focusRequesterId: destination.focusRequesterId } : {}),
        } },
      });
      break;
    case 'create':
      navigationRef.navigate('MainTabs', { screen: 'Home', params: { screen: 'CreatePost', params: { mode: destination.mode } } });
      break;
  }
  return true;
}

export function roundupUri(path: string, id?: string) {
  return `roundup://${path}${id ? `/${encodeURIComponent(id)}` : ''}`;
}

/** One routing contract for in-app rows and phone-notification taps. */
export function notificationTargetUri(
  type?: string,
  actorId?: string,
  resourceId?: string,
  text?: string,
  target?: { targetType?: string; commentId?: string },
) {
  const postId = safeId(resourceId);
  const commentId = safeId(target?.commentId);
  const postDestination = target?.targetType === 'vid' || target?.targetType === 'brief'
    ? target.targetType
    : 'post';
  const commentDestination = target?.targetType === 'brief' ? 'brief' : 'comments';
  const commentQuery = commentId ? `?comment=${encodeURIComponent(commentId)}` : '';
  switch (type) {
    case 'comment':
      return postId ? `${roundupUri(commentDestination, postId)}${commentQuery}` : roundupUri('home');
    case 'mention':
      // A post tag opens the tagged post; a comment mention opens its thread.
      // New notifications carry a comment ID. Keep a text fallback only for
      // older rows created before that field existed.
      return postId
        ? commentId || target?.targetType === 'comments' || text?.startsWith('mentioned you in a comment')
          ? `${roundupUri(commentDestination, postId)}${commentQuery}`
          : roundupUri(postDestination, postId)
        : roundupUri('home');
    case 'like':
        if (postId && (commentId || target?.targetType === 'comments' || text?.includes('liked your comment'))) {
          return `${roundupUri(commentDestination, postId)}${commentQuery}`;
        }
        return postId ? roundupUri(postDestination, postId) : roundupUri('home');
    case 'dislike':
    case 'trending':
    case 'new_post':
      return postId ? roundupUri(postDestination, postId) : roundupUri('home');
    case 'message':
      return actorId ? roundupUri('chat', actorId) : roundupUri('chats');
    case 'follow':
      return actorId ? roundupUri('profile', actorId) : roundupUri('notifications');
    case 'follow_request':
      return safeId(actorId) ? `roundup://followers?requester=${encodeURIComponent(actorId!)}` : roundupUri('followers');
    case 'nearby':
      // Friends can be up to 1 km away, outside the 100 m People list.
      return actorId ? roundupUri('profile', actorId) : roundupUri('nearby');
    default:
      return roundupUri('notifications');
  }
}
