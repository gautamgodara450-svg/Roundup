const mockRequest = jest.fn();
jest.mock('../src/config/environment', () => ({ appConfig: { appwriteDatabaseId: 'roundup' } }));
jest.mock('../src/services/appwrite', () => ({ appwriteRequest: (...args: unknown[]) => mockRequest(...args) }));
jest.mock('../src/services/appwriteContent', () => ({
  hydratePostPlayback: jest.fn(async rows => rows),
  getPostMediaUrls: (post: any) => post.mediaUrl ? [post.mediaUrl] : [],
  getPostMediaThumbnailUrls: (post: any) => [post.thumbnailUrl || post.mediaUrl || ''],
  postContainsVideo: (post: any) => post.mediaType === 'video',
}));
import { loadNotificationPostPreviews } from '../src/services/notificationPostPreviews';

beforeEach(() => mockRequest.mockReset());

test('loads unique visible post IDs in one bounded request', async () => {
  mockRequest.mockResolvedValue({ rows: [
    { $id: 'photo_1', mediaType: 'image', mediaUrl: 'https://example.com/photo.jpg', caption: 'Hello' },
    { $id: 'video_1', mediaType: 'video', mediaUrl: 'https://stream.mux.com/abc.m3u8', thumbnailUrl: 'https://image.mux.com/abc/thumbnail.jpg' },
    { $id: 'brief_1', mediaType: 'text', mediaUrl: '', caption: '__roundup_article_title__:My%20title\nArticle body' },
  ] });
  const previews = await loadNotificationPostPreviews(['photo_1', 'video_1', 'brief_1', 'photo_1', '../bad']);
  expect(mockRequest).toHaveBeenCalledTimes(1);
  const query = new URL(mockRequest.mock.calls[0][0], 'https://example.com').searchParams.getAll('queries[]');
  expect(query).toContain('equal("$id",["photo_1","video_1","brief_1"])');
  expect(previews).toEqual([
    { postId: 'photo_1', kind: 'image', thumbnailUrl: 'https://example.com/photo.jpg', excerpt: 'Hello' },
    { postId: 'video_1', kind: 'video', thumbnailUrl: 'https://image.mux.com/abc/thumbnail.jpg', excerpt: '' },
    { postId: 'brief_1', kind: 'brief', thumbnailUrl: undefined, excerpt: 'My title' },
  ]);
});

test('never uses a video stream as an image preview', async () => {
  mockRequest.mockResolvedValue({ rows: [{ $id: 'video_1', mediaType: 'video', mediaUrl: 'https://example.com/a.mp4?token=private' }] });
  expect((await loadNotificationPostPreviews(['video_1']))[0].thumbnailUrl).toBeUndefined();
});

test('empty or invalid IDs do not request anything', async () => {
  expect(await loadNotificationPostPreviews(['../bad', ''])).toEqual([]);
  expect(mockRequest).not.toHaveBeenCalled();
});
