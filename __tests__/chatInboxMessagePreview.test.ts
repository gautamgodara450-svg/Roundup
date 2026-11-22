import { chatInboxMessagePreview } from '../src/utils/chatInboxMessagePreview';

describe('chat inbox previews', () => {
  it('shows readable counts for a grouped chat attachment', () => {
    expect(chatInboxMessagePreview('[roundup-media:first.i,second.i]')).toBe('Sent 2 photos');
    expect(chatInboxMessagePreview('[roundup-reply:abc] [roundup-media:first.i,second.v]')).toBe('Sent 1 photo and 1 video');
  });

  it('keeps ordinary message previews and hides transport markers', () => {
    expect(chatInboxMessagePreview('Hello there')).toBe('Hello there');
    expect(chatInboxMessagePreview('[video]', 'https://example.com/movie.mp4')).toBe('Sent a video');
    expect(chatInboxMessagePreview('', 'https://example.com/image.jpg')).toBe('Sent a photo');
  });
});
