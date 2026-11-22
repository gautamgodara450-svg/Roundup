/** Filesystem APIs need decoded paths; players need properly escaped file URLs. */
export function localFilePath(value: string): string {
  if (!value.startsWith('file://')) return value;
  try {
    return decodeURIComponent(value.slice(7));
  } catch {
    return value.slice(7);
  }
}

export function localFileUri(value: string): string {
  if (value.startsWith('file://')) return value;
  if (!value.startsWith('/')) throw new Error('A local media file is required.');
  return `file://${value.split('/').map(encodeURIComponent).join('/')}`;
}

/** create-thumbnail's iOS bridge calls fileURLWithPath, not URLWithString. */
export function thumbnailInputUri(value: string, platform: string): string {
  return platform === 'ios' && value.startsWith('file://') ? localFilePath(value) : value;
}
