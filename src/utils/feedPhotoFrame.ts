/** Instagram-style feed frame: landscape up to 1.91:1, portrait up to 4:5. */
export function feedPhotoFrameHeight(
  frameWidth: number,
  sourceWidth?: number,
  sourceHeight?: number,
): number {
  const portraitHeight = Math.round(frameWidth * 5 / 4);
  if (!sourceWidth || !sourceHeight) return portraitHeight;
  const sourceRatio = sourceWidth / sourceHeight;
  if (!Number.isFinite(sourceRatio) || sourceRatio <= 0) return portraitHeight;
  return Math.max(
    Math.round(frameWidth / 1.91),
    Math.min(portraitHeight, Math.round(frameWidth / sourceRatio)),
  );
}
