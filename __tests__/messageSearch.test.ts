jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    removeItem: jest.fn(() => Promise.resolve()),
    setItem: jest.fn(() => Promise.resolve()),
  },
}));

import * as appwrite from '../src/services/appwrite';
import { listMessagesBeforeCursor, searchMessagesPage } from '../src/services/appwriteContent';

describe('conversation message search', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does not send short queries to the backend', async () => {
    const request = jest.spyOn(appwrite, 'appwriteRequest');
    await expect(searchMessagesPage('room-1', 'hi')).resolves.toEqual({ rows: [], nextCursor: undefined });
    expect(request).not.toHaveBeenCalled();
  });

  it('searches only the current room with paginated results', async () => {
    const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [] } as any);
    await searchMessagesPage('room-1', 'hello world', 'older-id', '2026-10-01T00:00:00Z');
    const url = new URL(request.mock.calls[0][0] as string, 'https://example.com');
    expect(url.searchParams.getAll('queries[]')).toEqual(expect.arrayContaining([
      'equal("roomId",["room-1"])',
      'search("text","hello world")',
      'greaterThan("$createdAt",["2026-10-01T00:00:00Z"])',
      'cursorAfter("older-id")',
      'limit(25)',
    ]));
  });

  it('loads newer context around an old search result', async () => {
    const request = jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [] } as any);
    await listMessagesBeforeCursor('room-1', 'target-id');
    const url = new URL(request.mock.calls[0][0] as string, 'https://example.com');
    expect(url.searchParams.getAll('queries[]')).toContain('cursorBefore("target-id")');
  });
});
