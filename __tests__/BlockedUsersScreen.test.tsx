import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { DeviceEventEmitter } from 'react-native';

const mockList = jest.fn();
let mockGeneration = 0;
jest.mock('../src/services/appwriteSafety', () => ({ listBlockedUsers: () => mockList(), unblockUser: jest.fn() }));
jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: () => mockGeneration }));
jest.mock('../src/components/ScreenHeader', () => 'ScreenHeader');
import BlockedUsersScreen from '../src/screens/settings/BlockedUsersScreen';

beforeEach(() => { mockList.mockReset(); mockGeneration = 0; });

test('a loading error is not shown as an empty blocked list', async () => {
  mockList.mockRejectedValue(new Error('offline'));
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<BlockedUsersScreen navigation={{ goBack: jest.fn() }} />); });
  expect(renderer.root.findAll(node => node.props.children === 'Unable to load blocked users').length).toBeGreaterThan(0);
  expect(renderer.root.findAll(node => node.props.children === 'No blocked users')).toHaveLength(0);
  await act(async () => { renderer.unmount(); });
});

test('a previous account response cannot populate the next account blocked list', async () => {
  let finish!: (value: unknown) => void;
  mockList.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([]);
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { renderer = ReactTestRenderer.create(<BlockedUsersScreen navigation={{ goBack: jest.fn() }} />); });
  await act(async () => { mockGeneration += 1; DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true }); });
  await act(async () => { finish([{ id: 'old', blockId: 'block', name: 'Old account data', username: 'old' }]); });
  expect(renderer.root.findAll(node => node.props.children === 'Old account data')).toHaveLength(0);
  expect(mockList).toHaveBeenCalledTimes(2);
  await act(async () => { renderer.unmount(); });
});
