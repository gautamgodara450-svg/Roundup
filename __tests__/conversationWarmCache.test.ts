jest.mock('../src/services/appwriteAuth', () => ({ getAuthGeneration: jest.fn(() => 1) }));

import { getAuthGeneration } from '../src/services/appwriteAuth';
import {
  clearWarmConversations,
  forgetWarmConversation,
  readWarmConversation,
  rememberWarmConversation,
} from '../src/services/conversationWarmCache';

const authGeneration = getAuthGeneration as jest.Mock;

beforeEach(() => {
  authGeneration.mockReturnValue(1);
  clearWarmConversations();
});

test('warm messages belong to one account and one recipient', () => {
  rememberWarmConversation('alice', 'bob', { roomId: 'room-1', messages: ['hello'] });
  expect(readWarmConversation<string>('alice', 'bob')?.messages).toEqual(['hello']);
  expect(readWarmConversation('alice', 'charlie')).toBeUndefined();
  expect(readWarmConversation('eve', 'bob')).toBeUndefined();
  authGeneration.mockReturnValue(2);
  expect(readWarmConversation('alice', 'bob')).toBeUndefined();
});

test('deleted chats and logout discard warm messages', () => {
  rememberWarmConversation('alice', 'bob', { roomId: 'room-1', messages: ['hello'] });
  forgetWarmConversation('alice', 'bob');
  expect(readWarmConversation('alice', 'bob')).toBeUndefined();
  rememberWarmConversation('alice', 'bob', { roomId: 'room-1', messages: ['hello'] });
  clearWarmConversations();
  expect(readWarmConversation('alice', 'bob')).toBeUndefined();
});

test('warm messages expire instead of showing old chat media indefinitely', () => {
  const clock = jest.spyOn(Date, 'now').mockReturnValue(1_000);
  try {
    rememberWarmConversation('alice', 'bob', { roomId: 'room-1', messages: ['hello'] });
    clock.mockReturnValue(1_000 + 2 * 60_000 + 1);
    expect(readWarmConversation('alice', 'bob')).toBeUndefined();
  } finally {
    clock.mockRestore();
  }
});
