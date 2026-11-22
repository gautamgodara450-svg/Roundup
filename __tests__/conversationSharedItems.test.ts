import { sharedItemsFromMessages } from '../src/utils/conversationSharedItems';
import type { MessageRow } from '../src/services/appwriteContent';

const row = (id: string, text: string, mediaUrl = '') => ({
  $id: id,
  $createdAt: '2026-10-26T10:00:00.000Z',
  roomId: 'room-1',
  roomType: 'direct',
  senderId: 'user-1',
  text,
  mediaUrl,
} as MessageRow);

describe('sharedItemsFromMessages', () => {
  it('groups actual attachments and shared posts, newest first', () => {
    expect(sharedItemsFromMessages([
      row('old', 'Photo', 'https://example.com/photo.jpg'),
      row('new', 'Shared a post [roundup-post:post-1]'),
    ])).toEqual([
      expect.objectContaining({ id: 'new:post', kind: 'post', uri: 'post-1' }),
      expect.objectContaining({ id: 'old:media', kind: 'image' }),
    ]);
  });

  it('does not show voice messages as photos or Mux streams as regular links', () => {
    expect(sharedItemsFromMessages([
      row('voice', 'Voice message · 5s', 'https://example.com/voice.mp4'),
      row('video', '[video]', 'https://example.com/video.mp4'),
      row('link', 'Look https://example.com/page. https://stream.mux.com/id.m3u8'),
    ]).map(item => item.kind)).toEqual(['link', 'video']);
  });

  it('respects reply markers when classifying attachments', () => {
    expect(sharedItemsFromMessages([
      row('reply', '[roundup-reply:abc] [video]', 'https://example.com/video.mp4'),
    ])[0]).toEqual(expect.objectContaining({ kind: 'video' }));
  });

  it('lists every photo and video from a single grouped chat message', () => {
    const items = sharedItemsFromMessages([
      row('album', '[roundup-media:file_one.i,file_two.v]', 'https://example.com/first.jpg'),
    ]);
    expect(items.map(item => [item.id, item.kind])).toEqual([
      ['album:media:0', 'image'],
      ['album:media:1', 'video'],
    ]);
  });
});
