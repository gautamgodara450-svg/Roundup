import {
  buildCommentThreadVisuals,
  commentActionError,
  formatCommentTime,
  threadComments,
  transitionCommentReaction,
} from '../src/utils/commentState';

describe('comment reaction state', () => {
  test('adds and removes a like optimistically', () => {
    const liked = transitionCommentReaction({ likeCount: 2, dislikeCount: 1 }, 'like');
    expect(liked).toEqual({ reaction: 'like', likeCount: 3, dislikeCount: 1 });
    expect(transitionCommentReaction(liked, 'like')).toEqual({
      reaction: undefined,
      likeCount: 2,
      dislikeCount: 1,
    });
  });

  test('moves one reaction between like and dislike', () => {
    expect(transitionCommentReaction({
      reaction: 'like',
      likeCount: 4,
      dislikeCount: 2,
    }, 'dislike')).toEqual({
      reaction: 'dislike',
      likeCount: 3,
      dislikeCount: 3,
    });
  });

  test('never produces negative or invalid counts', () => {
    expect(transitionCommentReaction({
      reaction: 'like',
      likeCount: 0,
      dislikeCount: Number.NaN,
    }, 'like')).toEqual({
      reaction: undefined,
      likeCount: 0,
      dislikeCount: 0,
    });
  });
});

describe('comment thread ordering', () => {
  test('places replies directly below their parent even when the server returns the reply first', () => {
    const reply = { id: 'reply', parentId: 'parent', text: 'Child' };
    const secondRoot = { id: 'second-root', text: 'Second root' };
    const parent = { id: 'parent', text: 'Parent' };
    const nestedReply = { id: 'nested', parentId: 'reply', text: 'Nested child' };

    expect(threadComments([reply, secondRoot, nestedReply, parent])).toEqual([
      expect.objectContaining({ id: 'second-root', replyCount: 0, rootId: 'second-root', threadDepth: 0 }),
      expect.objectContaining({ id: 'parent', replyCount: 2, rootId: 'parent', threadDepth: 0 }),
      expect.objectContaining({ id: 'reply', replyCount: 0, rootId: 'parent', threadDepth: 1, parentComment: parent }),
      expect.objectContaining({ id: 'nested', replyCount: 0, rootId: 'parent', threadDepth: 2, parentComment: reply }),
    ]);
  });

  test('keeps orphaned and malformed replies visible', () => {
    const orphan = { id: 'orphan', parentId: 'not-loaded' };
    const selfCycle = { id: 'cycle', parentId: 'cycle' };
    expect(threadComments([orphan, selfCycle])).toEqual([
      expect.objectContaining({ id: 'orphan', threadDepth: 0 }),
      expect.objectContaining({ id: 'cycle', threadDepth: 0 }),
    ]);
  });

  test('sorts sibling replies oldest to newest while preserving root order', () => {
    const rows = threadComments([
      { id: 'new-root', createdAt: '2026-10-16T12:00:00.000Z' },
      { id: 'new-reply', parentId: 'old-root', createdAt: '2026-10-16T11:03:00.000Z' },
      { id: 'old-root', createdAt: '2026-10-16T10:00:00.000Z' },
      { id: 'old-reply', parentId: 'old-root', createdAt: '2026-10-16T11:01:00.000Z' },
    ]);
    expect(rows.map(row => row.id)).toEqual(['new-root', 'old-root', 'old-reply', 'new-reply']);
  });

  test('connects only the visible parent and descendant branches', () => {
    const rows = threadComments([
      { id: 'root' },
      { id: 'first', parentId: 'root' },
      { id: 'nested', parentId: 'first' },
      { id: 'second', parentId: 'root' },
      { id: 'another-root' },
    ]);
    const visuals = buildCommentThreadVisuals(rows);
    expect(visuals.get('root')).toEqual({ continuationDepths: [], hasNextSibling: false, hasVisibleChildren: true });
    expect(visuals.get('first')).toEqual({ continuationDepths: [], hasNextSibling: true, hasVisibleChildren: true });
    expect(visuals.get('nested')).toEqual({ continuationDepths: [0], hasNextSibling: false, hasVisibleChildren: false });
    expect(visuals.get('second')).toEqual({ continuationDepths: [], hasNextSibling: false, hasVisibleChildren: false });
    expect(visuals.get('another-root')).toEqual({ continuationDepths: [], hasNextSibling: false, hasVisibleChildren: false });
    expect(buildCommentThreadVisuals(rows.filter(row => row.threadDepth === 0)).get('root')?.hasVisibleChildren).toBe(false);
  });
});

describe('comment metadata formatting', () => {
  const now = Date.parse('2026-10-16T12:00:00.000Z');

  test.each([
    [undefined, 'Now'],
    ['2026-10-16T11:59:30.000Z', 'Now'],
    ['2026-10-16T11:45:00.000Z', '15m'],
    ['2026-10-16T09:00:00.000Z', '3h'],
    ['2026-10-15T12:00:00.000Z', 'Yesterday'],
    ['2026-10-13T12:00:00.000Z', '3d'],
  ])('formats %s as %s', (value, expected) => {
    expect(formatCommentTime(value, now)).toBe(expected);
  });

  test('keeps short server errors and hides oversized/internal errors', () => {
    expect(commentActionError(new Error('Rate limit reached'), 'Try again')).toBe('Rate limit reached');
    expect(commentActionError(new Error('x'.repeat(181)), 'Try again')).toBe('Try again');
    expect(commentActionError('bad value', 'Try again')).toBe('Try again');
  });
});
