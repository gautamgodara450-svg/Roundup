import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter, View } from 'react-native';

const mockToggleFollowing = jest.fn(async () => true);
jest.mock('../src/context/AppDataContext', () => ({
  useAppActions: () => ({ toggleFollowing: mockToggleFollowing }),
  useAppProfile: () => ({ currentUserId: 'viewer' }),
}));
jest.mock('../src/services/appwriteSocial', () => ({
  loadSocialDataForUsers: jest.fn(async () => ({
    currentUser: { $id: 'viewer' },
    profiles: [
      { $id: 'alice', isPrivate: false },
      { $id: 'bob', isPrivate: true },
    ],
    follows: [{ followingId: 'bob' }],
  })),
}));
jest.mock('../src/services/appwriteFollowRequests', () => ({
  cancelFollowRequest: jest.fn(),
  createFollowRequest: jest.fn(),
  listPendingFollowRequestRecipientIds: jest.fn(async () => new Set<string>()),
}));

import { loadSocialDataForUsers } from '../src/services/appwriteSocial';
import InlineFollowButton from '../src/components/InlineFollowButton';

test('visible follow buttons batch status and keep tap states consistent', async () => {
  jest.useFakeTimers();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = ReactTestRenderer.create(<View>
        <InlineFollowButton userId="alice" name="Alice" />
        <InlineFollowButton userId="bob" name="Bob" />
        <InlineFollowButton userId="viewer" name="Me" />
      </View>);
    });
    await act(async () => { jest.advanceTimersByTime(35); await Promise.resolve(); });
    expect(loadSocialDataForUsers).toHaveBeenCalledTimes(1);
    expect(jest.mocked(loadSocialDataForUsers).mock.calls[0][0]).toEqual(['alice', 'bob']);
    expect(renderer.root.findByProps({ accessibilityLabel: 'Follow Alice' })).toBeTruthy();
    expect(renderer.root.findByProps({ accessibilityLabel: 'Unfollow Bob' })).toBeTruthy();
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Follow Me' })).toHaveLength(0);

    await act(async () => {
      renderer.root.findByProps({ accessibilityLabel: 'Follow Alice' }).props.onPress({ stopPropagation: jest.fn() });
      await Promise.resolve();
    });
    expect(mockToggleFollowing).toHaveBeenCalledWith('alice');
    expect(renderer.root.findByProps({ accessibilityLabel: 'Unfollow Alice' })).toBeTruthy();
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});

test('a stale status request cannot overwrite a newer follow tap', async () => {
  jest.useFakeTimers();
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const social = { currentUser: { $id: 'viewer' }, profiles: [{ $id: 'race-user', isPrivate: false }], follows: [] };
  let resolveStale!: (value: typeof social) => void;
  const stale = new Promise<typeof social>(resolve => { resolveStale = resolve; });
  jest.mocked(loadSocialDataForUsers).mockResolvedValueOnce(social as any).mockReturnValueOnce(stale as any);
  try {
    await act(async () => { renderer = ReactTestRenderer.create(<InlineFollowButton userId="race-user" name="Race" />); });
    expect(renderer.root.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
    await act(async () => { jest.advanceTimersByTime(35); await Promise.resolve(); });
    await act(async () => { DeviceEventEmitter.emit('roundup:social-graph-updated', { userIds: ['race-user'] }); jest.advanceTimersByTime(35); });
    await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Follow Race' }).props.onPress({ stopPropagation: jest.fn() }); await Promise.resolve(); });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Unfollow Race' })).toBeTruthy();
    await act(async () => { resolveStale(social); await Promise.resolve(); });
    expect(renderer.root.findByProps({ accessibilityLabel: 'Unfollow Race' })).toBeTruthy();
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});
