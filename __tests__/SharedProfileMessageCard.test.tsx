import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import SharedProfileMessageCard from '../src/components/SharedProfileMessageCard';
import { loadProfileIdentitiesForUsers } from '../src/services/appwriteSocial';
import { subscribeToProfileRows } from '../src/services/appwriteRealtime';

jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => 1 }));
jest.mock('../src/services/appwriteSocial', () => ({
  getCachedProfile: () => ({ $id: 'profile-user', name: 'Cached name', username: 'cached' }),
  loadProfileIdentitiesForUsers: jest.fn(),
}));
jest.mock('../src/services/appwriteRealtime', () => ({ subscribeToProfileRows: jest.fn(() => jest.fn()) }));

test('profile card opens the target and keeps a newer realtime identity over a late fetch', async () => {
  let complete!: (value: any) => void;
  jest.mocked(loadProfileIdentitiesForUsers).mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const open = jest.fn();
  const hold = jest.fn();
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<SharedProfileMessageCard userId="profile-user" onOpen={open} onLongPress={hold} />); });
  expect(JSON.stringify(tree.toJSON())).toContain('Cached name');
  const receive = jest.mocked(subscribeToProfileRows).mock.calls[0][1];
  await act(async () => { receive({ $id: 'profile-user', name: 'New name', username: 'new_name' } as any); });
  await act(async () => { complete({ profiles: [{ $id: 'profile-user', name: 'Old name', username: 'old_name' }] }); });
  expect(JSON.stringify(tree.toJSON())).toContain('New name');
  const button = tree.root.findAllByProps({ accessibilityLabel: 'Open new_name' })[0];
  await act(async () => { button.props.onPress(); button.props.onLongPress({}); });
  expect(open).toHaveBeenCalledTimes(1);
  expect(hold).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });
  expect(jest.mocked(subscribeToProfileRows).mock.results[0].value).toHaveBeenCalledTimes(1);
});
