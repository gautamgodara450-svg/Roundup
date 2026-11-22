export type CommentReactionValue = 'like' | 'dislike';

export type CommentReactionState = {
  reaction?: CommentReactionValue;
  likeCount: number;
  dislikeCount: number;
};

export type ThreadedComment<T> = T & {
  parentComment?: T;
  replyCount: number;
  rootId: string;
  threadDepth: number;
};

export type CommentThreadVisual = {
  continuationDepths: number[];
  hasNextSibling: boolean;
  hasVisibleChildren: boolean;
};

/** Rails are based only on visible replies, so collapsed threads cannot leave stray lines. */
export function buildCommentThreadVisuals<T extends { id: string; parentId?: string; threadDepth: number }>(
  visibleComments: T[],
): Map<string, CommentThreadVisual> {
  const byId = new Map(visibleComments.map(comment => [comment.id, comment]));
  const children = new Map<string, T[]>();
  visibleComments.forEach(comment => {
    if (!comment.parentId || !byId.has(comment.parentId)) return;
    const siblings = children.get(comment.parentId) ?? [];
    siblings.push(comment);
    children.set(comment.parentId, siblings);
  });

  const hasNextSibling = new Set<string>();
  children.forEach(siblings => siblings.slice(0, -1).forEach(comment => hasNextSibling.add(comment.id)));

  return new Map(visibleComments.map(comment => {
    const continuationDepths: number[] = [];
    let ancestor = comment.parentId ? byId.get(comment.parentId) : undefined;
    const visited = new Set<string>([comment.id]);
    while (ancestor?.parentId && !visited.has(ancestor.id)) {
      visited.add(ancestor.id);
      if (hasNextSibling.has(ancestor.id)) continuationDepths.push(ancestor.threadDepth - 1);
      ancestor = byId.get(ancestor.parentId);
    }
    return [comment.id, {
      continuationDepths,
      hasNextSibling: hasNextSibling.has(comment.id),
      hasVisibleChildren: Boolean(children.get(comment.id)?.length),
    }] as const;
  }));
}

/**
 * Keeps the server's root order while placing every loaded reply directly
 * below its parent. Orphaned replies remain visible until their parent page
 * is loaded, and malformed cycles cannot duplicate or hide comments.
 */
export function threadComments<T extends { id: string; parentId?: string; createdAt?: string }>(comments: T[]): ThreadedComment<T>[] {
  const byId = new Map(comments.map(comment => [comment.id, comment]));
  const children = new Map<string, T[]>();
  comments.forEach(comment => {
    if (!comment.parentId || !byId.has(comment.parentId) || comment.parentId === comment.id) return;
    const siblings = children.get(comment.parentId) ?? [];
    siblings.push(comment);
    children.set(comment.parentId, siblings);
  });

  const result: ThreadedComment<T>[] = [];
  const visited = new Set<string>();
  const append = (comment: T, depth: number, parentComment?: T, rootId = comment.id) => {
    if (visited.has(comment.id)) return;
    visited.add(comment.id);
    result.push({ ...comment, parentComment, replyCount: 0, rootId, threadDepth: depth });
    const replies = [...(children.get(comment.id) ?? [])];
    replies.sort((a, b) => {
      const first = Date.parse(a.createdAt || '');
      const second = Date.parse(b.createdAt || '');
      return Number.isFinite(first) && Number.isFinite(second) ? first - second : 0;
    });
    replies.forEach(reply => append(reply, depth + 1, comment, rootId));
  };

  comments.forEach(comment => {
    if (!comment.parentId || !byId.has(comment.parentId) || comment.parentId === comment.id) append(comment, 0);
  });
  comments.forEach(comment => append(comment, 0));
  const replyCounts = result.reduce((counts, item) => {
    if (item.threadDepth > 0) counts.set(item.rootId, (counts.get(item.rootId) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());
  return result.map(item => ({
    ...item,
    replyCount: item.threadDepth === 0 ? replyCounts.get(item.id) ?? 0 : 0,
  }));
}

function safeCount(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

export function transitionCommentReaction(
  state: CommentReactionState,
  pressedReaction: CommentReactionValue,
): CommentReactionState {
  const previousReaction = state.reaction;
  const nextReaction = previousReaction === pressedReaction ? undefined : pressedReaction;
  const countAfterTransition = (kind: CommentReactionValue, count: number) =>
    safeCount(count) - (previousReaction === kind ? 1 : 0) + (nextReaction === kind ? 1 : 0);

  return {
    reaction: nextReaction,
    likeCount: Math.max(0, countAfterTransition('like', state.likeCount)),
    dislikeCount: Math.max(0, countAfterTransition('dislike', state.dislikeCount)),
  };
}

export function formatCommentTime(value?: string, now = Date.now()) {
  if (!value) return 'Now';
  const createdAt = new Date(value);
  const milliseconds = now - createdAt.getTime();
  if (!Number.isFinite(milliseconds) || milliseconds < 60_000) return 'Now';
  const minutes = Math.floor(milliseconds / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days}d`;
  return createdAt.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function commentActionError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message.trim() : '';
  return message && message.length <= 180 ? message : fallback;
}
