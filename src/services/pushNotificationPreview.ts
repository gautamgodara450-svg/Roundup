import ReactNativeBlobUtil from 'react-native-blob-util';
import { appConfig } from '../config/environment';
import { getAppwriteFileIdFromViewUrl, getAppwriteRealtimeJwt } from './appwrite';

/** Download with the recipient's session, never with a server key or public ACL. */
export async function loadPushNotificationPreview(url: string) {
  const storagePrefix = `${appConfig.appwriteEndpoint.replace(/\/$/, '')}/storage/buckets/`;
  const storage = url.startsWith(storagePrefix) && Boolean(getAppwriteFileIdFromViewUrl(url));
  if (!storage && !/^https:\/\/image\.mux\.com\/[A-Za-z0-9_-]+\/thumbnail\.jpg(?:\?|$)/.test(url)) return undefined;
  const headers: Record<string, string> = storage
    ? { 'X-Appwrite-JWT': await getAppwriteRealtimeJwt(), 'X-Appwrite-Project': appConfig.appwriteProjectId }
    : {};
  const path = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/push-preview-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
  const dispose = () => ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined);
  try {
    const result = await ReactNativeBlobUtil.config({ path, timeout: 4000 }).fetch('GET', url, headers);
    const info = result.info();
    const contentType = Object.entries(info.headers || {}).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
    if (info.status < 200 || info.status >= 300 || !String(contentType || '').startsWith('image/')) {
      await dispose();
      return undefined;
    }
    return { uri: `file://${path}`, dispose };
  } catch {
    await dispose();
    return undefined;
  }
}
