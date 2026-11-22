import { CameraRoll } from '@react-native-camera-roll/camera-roll';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { PermissionsAndroid, Platform } from 'react-native';
import { appConfig } from '../config/environment';
import { getAppwriteFileIdFromViewUrl, getAppwriteRealtimeJwt } from './appwrite';

/** Save a received chat attachment without exposing the Appwrite JWT in a public URL. */
export async function saveChatMediaToDevice(url: string, type: 'photo' | 'video') {
  if (Platform.OS === 'android' && Number(Platform.Version) <= 28) {
    const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE);
    if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Storage permission is required to save media.');
  }
  const headers: Record<string, string> = getAppwriteFileIdFromViewUrl(url)
    ? { 'X-Appwrite-JWT': await getAppwriteRealtimeJwt(), 'X-Appwrite-Project': appConfig.appwriteProjectId }
    : {};
  const downloadPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/roundup-save-${Date.now()}-${Math.random().toString(36).slice(2)}.${type === 'video' ? 'mp4' : 'jpg'}`;
  try {
    const download = await ReactNativeBlobUtil.config({ path: downloadPath }).fetch('GET', url, headers);
    if (download.info().status < 200 || download.info().status >= 300) throw new Error('Media download failed.');
    await CameraRoll.save(`file://${download.path()}`, { type });
  } finally {
    await ReactNativeBlobUtil.fs.unlink(downloadPath).catch(() => undefined);
  }
}
