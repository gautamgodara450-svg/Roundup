jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    removeItem: jest.fn(() => Promise.resolve()),
    setItem: jest.fn(() => Promise.resolve()),
  },
}));

import * as appwrite from '../src/services/appwrite';
import { getLatestVisibleMessage, type MessageRow } from '../src/services/appwriteContent';

const row = (id: string): MessageRow => ({
  $id: id,
  $createdAt: '2026-10-27T09:00:00.000Z',
  roomId: 'room-one',
  roomType: 'direct',
  senderId: 'sender-one',
  text: id,
});

describe('chat inbox preview after local deletion', () => {
  afterEach(() => jest.restoreAllMocks());

  it('uses the newest message that is not hidden on this device', async () => {
    jest.spyOn(appwrite, 'appwriteRequest').mockResolvedValue({ rows: [row('hidden'), row('visible')] } as any);
    await expect(getLatestVisibleMessage('room-one', new Set(['hidden']))).resolves.toMatchObject({ $id: 'visible' });
  });

  it('loads older pages when every message on the first page was hidden', async () => {
    const request = jest.spyOn(appwrite, 'appwriteRequest')
      .mockResolvedValueOnce({ rows: Array.from({ length: 40 }, (_, index) => row(`hidden-${index}`)) } as any)
      .mockResolvedValueOnce({ rows: [row('older-visible')] } as any);
    const hidden = new Set(Array.from({ length: 40 }, (_, index) => `hidden-${index}`));

    await expect(getLatestVisibleMessage('room-one', hidden)).resolves.toMatchObject({ $id: 'older-visible' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0]).toContain('cursorAfter');
  });
});
