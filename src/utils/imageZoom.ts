export function zoomLimit(value: number, limit: number) {
  'worklet';
  return Math.max(-limit, Math.min(limit, value));
}

export function imagePanLimit(imageSize: number, viewportSize: number, scale: number) {
  'worklet';
  return Math.max(0, (imageSize * scale - viewportSize) / 2);
}

/** Keep the image point under the fingers fixed as magnification changes. */
export function imageZoomOffset(focal: number, origin: number, previousScale: number, nextScale: number) {
  'worklet';
  return focal - (focal - origin) * nextScale / previousScale;
}
