import { Image, NativeModules } from 'react-native';
import { photoCropRect, type PhotoFraming } from '../utils/photoFraming';

type Photo = { uri: string; width?: number; height?: number; cropFocusY?: number; cropFrameAspect?: number; cropFraming?: PhotoFraming };

const getDimensions = (photo: Photo) => photo.width && photo.height
  ? Promise.resolve({ width: photo.width, height: photo.height })
  : new Promise<{ width: number; height: number }>((resolve, reject) =>
    Image.getSize(photo.uri, (width, height) => resolve({ width, height }), reject));

/** Persist the preview's zoom/pan crop; retain the legacy vertical-only path. */
export async function cropPostPhotoForUpload(photo: Photo): Promise<{ uri: string; cleanupPath?: string }> {
  const framing = photo.cropFraming;
  const focusY = framing?.focusY ?? photo.cropFocusY;
  const zoomed = framing !== undefined && framing.zoom > 1.005;
  const movedX = framing !== undefined && Math.abs(framing.focusX - 0.5) >= 0.005;
  if (!zoomed && !movedX && (focusY === undefined || Math.abs(focusY - 0.5) < 0.005)) return { uri: photo.uri };
  const { width, height } = await getDimensions(photo);
  const frameAspect = photo.cropFrameAspect && Number.isFinite(photo.cropFrameAspect)
    ? Math.max(0.8, Math.min(1.91, photo.cropFrameAspect))
    : Math.max(0.8, Math.min(1.91, width / height));
  const editor = NativeModules.AvatarEditor as {
    cropFramedPostImage?: (uri: string, options: Record<string, number>) => Promise<string>;
    cropPostImage?: (uri: string, focus: number, aspect: number, previewWidth: number, previewHeight: number) => Promise<string>;
  } | undefined;
  if (framing && (zoomed || movedX)) {
    if (!editor?.cropFramedPostImage) throw new Error('Photo zoom and framing need the next app build. Your photo has not been uploaded.');
    const rect = photoCropRect(width, height, frameAspect, framing);
    const uri = await editor.cropFramedPostImage(photo.uri, { ...rect, previewWidth: width, previewHeight: height });
    if (!uri) throw new Error('Could not save the adjusted photo.');
    return { uri, cleanupPath: uri.replace(/^file:\/\//, '') };
  }
  if (width / height >= frameAspect) return { uri: photo.uri };
  if (!editor?.cropPostImage) throw new Error('Photo crop needs an updated app build.');
  const uri = await editor.cropPostImage(photo.uri, Math.max(0, Math.min(1, focusY ?? 0.5)), frameAspect, width, height);
  if (!uri) throw new Error('Could not save the adjusted photo.');
  return { uri, cleanupPath: uri.replace(/^file:\/\//, '') };
}
