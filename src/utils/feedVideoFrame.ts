/** Keep the carousel viewport and video item the same height for every ratio. */
export function feedVideoFrameHeight(
  width: number,
  maxHeight: number,
  landscapeFallbackHeight: number,
  isLandscape: boolean,
  aspectRatio?: number,
  measuredHeight?: number,
): number {
  if (aspectRatio && Number.isFinite(aspectRatio) && aspectRatio > 0) {
    return Math.min(maxHeight, Math.round(width / aspectRatio));
  }
  if (measuredHeight && Number.isFinite(measuredHeight) && measuredHeight > 0) return Math.min(maxHeight, measuredHeight);
  return isLandscape ? landscapeFallbackHeight : maxHeight;
}

/** Keep portrait profile vids compact while letting horizontal vids use a wide frame. */
export function profileVideoFrameHeight(width: number, portraitHeight: number, aspectRatio?: number): number {
  return aspectRatio && Number.isFinite(aspectRatio) && aspectRatio >= 1
    ? Math.min(portraitHeight, Math.round(width / aspectRatio))
    : portraitHeight;
}
