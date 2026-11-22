import type { AppNotification } from '../context/AppDataContext';
import { ARTICLE_TITLE_PREFIX } from './postText';

function readableDetail(value: string) {
  const raw = value.trim();
  const content = raw.replace(/^[“"]|[”"]$/g, '');
  if (content.startsWith(ARTICLE_TITLE_PREFIX)) {
    // Older stored notifications flattened the encoded title + article body.
    // Decode the title only, never show the serialization marker to the user.
    const encodedTitle = content.slice(ARTICLE_TITLE_PREFIX.length).split(/\s/)[0].replace(/…$/, '');
    try {
      const title = decodeURIComponent(encodedTitle).replace(/\s+/g, ' ').trim();
      return title ? `“${title}”` : undefined;
    } catch {
      return undefined;
    }
  }
  return raw.replace(/\s+/g, ' ') || undefined;
}

type NotificationPresentation = {
  kind: 'like' | 'commentLike' | 'commentPinned' | 'comment' | 'reply' | 'commentMention' | 'postMention' | 'postTag' | 'follow' | 'followRequest' | 'followAccepted' | 'nearby' | 'newPost' | 'other';
  action: string;
  detail?: string;
};

export function notificationPresentation(item: Pick<AppNotification, 'type' | 'text' | 'targetType' | 'commentId'>): NotificationPresentation {
  const [eventText, ...detailParts] = item.text.split(' — ');
  const detail = readableDetail(detailParts.join(' — '));
  const text = eventText.toLowerCase();
  if (item.type === 'comment') {
    if (text.includes('pinned')) return { kind: 'commentPinned', action: 'pinned your comment', detail };
    if (text.includes('replied')) return { kind: 'reply', action: 'replied to your comment', detail };
    return { kind: 'comment', action: 'commented on your post', detail };
  }
  if (item.type === 'mention') {
    const isCommentMention = Boolean(item.commentId) || item.targetType === 'comments' ||
      text.startsWith('mentioned you in a comment');
    if (isCommentMention) return { kind: 'commentMention', action: 'mentioned you in a comment', detail };
    if (text.includes('mentioned')) return { kind: 'postMention', action: 'mentioned you in a post', detail };
    return { kind: 'postTag', action: 'tagged you in a post', detail };
  }
  if (item.type === 'like') {
    if (item.commentId || item.targetType === 'comments' || text.includes('your comment')) {
      return { kind: 'commentLike', action: 'liked your comment', detail };
    }
    return { kind: 'like', action: 'liked your post', detail };
  }
  if (item.type === 'follow_request') return { kind: 'followRequest', action: 'requested to follow you', detail: 'Approve or decline this request' };
  if (item.type === 'follow') {
    if (text.includes('accepted')) return { kind: 'followAccepted', action: 'accepted your follow request', detail };
    return { kind: 'follow', action: 'started following you', detail };
  }
  if (item.type === 'nearby') return { kind: 'nearby', action: 'is near you', detail };
  if (item.type === 'new_post') return { kind: 'newPost', action: 'just posted', detail };
  return { kind: 'other', action: item.text };
}

export function notificationPostId(item: Pick<AppNotification, 'type' | 'resourceId'>) {
  return ['like', 'comment', 'mention', 'trending', 'new_post'].includes(item.type) &&
    /^[A-Za-z0-9_.-]{1,36}$/.test(item.resourceId || '') ? item.resourceId : undefined;
}
