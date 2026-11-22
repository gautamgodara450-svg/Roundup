import { canViewProfileContent, createProfileShareMessage, reconcileFollowerCount, rollbackOptimisticFields, shouldSyncConnectionTab } from '../src/utils/profileState';

describe('profile state reconciliation', () => {
  it('shows private profile content only to its owner or approved followers', () => {
    expect(canViewProfileContent({ ownerId: 'owner', viewerId: 'owner', isPrivate: true, isFollowing: false })).toBe(true);
    expect(canViewProfileContent({ ownerId: 'owner', viewerId: 'viewer', isPrivate: true, isFollowing: false })).toBe(false);
    expect(canViewProfileContent({ ownerId: 'owner', viewerId: 'viewer', isPrivate: true, isFollowing: true })).toBe(true);
    expect(canViewProfileContent({ ownerId: 'owner', viewerId: 'viewer', isPrivate: false, isFollowing: false })).toBe(true);
    expect(canViewProfileContent({ ownerId: 'owner', viewerId: '', isPrivate: false, isFollowing: false })).toBe(false);
  });

  it('changes a follower count only when the authoritative relation changed', () => {
    expect(reconcileFollowerCount(10, false, true)).toBe(11);
    expect(reconcileFollowerCount(10, true, false)).toBe(9);
    expect(reconcileFollowerCount(10, true, true)).toBe(10);
    expect(reconcileFollowerCount(0, true, false)).toBe(0);
  });

  it('rolls back submitted values without erasing a newer realtime update', () => {
    const previous = { avatar: 'old.jpg', bio: 'old bio', name: 'Old name' };
    const optimistic = { bio: 'submitted bio', name: 'Submitted name' };

    expect(rollbackOptimisticFields(
      { avatar: 'new.jpg', bio: 'submitted bio', name: 'Realtime name' },
      previous,
      optimistic,
    )).toEqual({
      avatar: 'new.jpg',
      bio: 'old bio',
      name: 'Realtime name',
    });
  });

  it('creates a canonical profile deep link without accepting an untrusted handle as a route', () => {
    expect(createProfileShareMessage({
      name: 'Roundup Member',
      userId: 'user_123',
      username: '@roundup.user',
    })).toBe('Follow @roundup.user on Roundup:\nroundup://profile/user_123');
    expect(createProfileShareMessage({
      name: 'Roundup Member',
      userId: 'user/123',
    })).toBe('Follow Roundup Member on Roundup.');
  });

  it('does not invalidate an initial followers request for the same route tab', () => {
    expect(shouldSyncConnectionTab('Followers', 'Followers')).toBe(false);
    expect(shouldSyncConnectionTab('Followers', 'Following')).toBe(true);
    expect(shouldSyncConnectionTab('Following', 'invalid')).toBe(false);
  });
});
