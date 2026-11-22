const mockFetch = jest.fn();
const mockUnlink = jest.fn<Promise<void>, [string]>(async () => undefined);
const mockConfig = jest.fn<{ fetch: typeof mockFetch }, [unknown]>(() => ({ fetch: mockFetch }));
jest.mock('react-native-blob-util', () => ({ __esModule: true, default: {
  config: (options: unknown) => mockConfig(options), fs: { dirs: { CacheDir: '/cache' }, unlink: (path: string) => mockUnlink(path) },
} }));
jest.mock('../src/config/environment', () => ({ appConfig: { appwriteEndpoint: 'https://appwrite.test/v1', appwriteProjectId: 'project' } }));
jest.mock('../src/services/appwrite', () => ({
  getAppwriteRealtimeJwt: jest.fn(async () => 'recipient-session'),
  getAppwriteFileIdFromViewUrl: (url: string) => url.includes('/files/photo/view') ? 'photo' : undefined,
}));
import { loadPushNotificationPreview } from '../src/services/pushNotificationPreview';

beforeEach(() => { jest.clearAllMocks(); mockFetch.mockResolvedValue({ info: () => ({ status: 200, headers: { 'Content-Type': 'image/jpeg' } }) }); });

test('private previews use existing recipient JWT headers, not tokens in URLs', async () => {
  const url = 'https://appwrite.test/v1/storage/buckets/media/files/photo/view?project=project';
  const preview = await loadPushNotificationPreview(url);
  expect(mockFetch).toHaveBeenCalledWith('GET', url, { 'X-Appwrite-JWT': 'recipient-session', 'X-Appwrite-Project': 'project' });
  expect(mockConfig).toHaveBeenCalledWith(expect.objectContaining({ timeout: 4000 }));
  expect(preview?.uri).toMatch(/^file:\/\/\/cache\/push-preview-/);
  await preview?.dispose();
  expect(mockUnlink).toHaveBeenCalled();
});

test('untrusted image hosts cannot receive user credentials or trigger downloads', async () => {
  expect(await loadPushNotificationPreview('https://untrusted.test/photo.jpg')).toBeUndefined();
  expect(mockFetch).not.toHaveBeenCalled();
});

test('Mux thumbnails never receive Appwrite credentials', async () => {
  const url = 'https://image.mux.com/playback/thumbnail.jpg?token=signed';
  const preview = await loadPushNotificationPreview(url);
  expect(mockFetch).toHaveBeenCalledWith('GET', url, {});
  await preview?.dispose();
});

test('an unavailable image is cleaned up and does not fail the notification', async () => {
  mockFetch.mockResolvedValueOnce({ info: () => ({ status: 403, headers: { 'Content-Type': 'application/json' } }) });
  expect(await loadPushNotificationPreview('https://image.mux.com/playback/thumbnail.jpg')).toBeUndefined();
  expect(mockUnlink).toHaveBeenCalled();
});
