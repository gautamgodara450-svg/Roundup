import { Platform } from 'react-native';
import { localFileUri } from '../utils/mediaFileUri';

/** Resolve Photos identifiers before giving a video to a decoder or filesystem API. */
export async function resolveLocalVideoUri(value: string): Promise<string> {
  if (Platform.OS === 'ios' && value.startsWith('ph://')) {
    const { CameraRoll } = require('@react-native-camera-roll/camera-roll') as typeof import('@react-native-camera-roll/camera-roll');
    // The Photos bridge also downloads iCloud-only assets when network is available.
    const photo = await CameraRoll.iosGetImageDataById(value);
    const path = photo.node.image.filepath;
    if (!path || (!path.startsWith('/') && !path.startsWith('file://'))) {
      throw new Error('This video is not available locally. Download it in Photos and select it again.');
    }
    return localFileUri(path);
  }
  if (value.startsWith('content://') || value.startsWith('file://')) return value;
  return localFileUri(value);
}
