export type PhotoFraming = { zoom: number; focusX: number; focusY: number };

export const centeredPhotoFrame: PhotoFraming = { zoom: 1, focusX: 0.5, focusY: 0.5 };

export function photoCropRect(width: number, height: number, aspect: number, frame: PhotoFraming) {
  const zoom = Math.max(1, Math.min(5, frame.zoom));
  const cropWidth = Math.min(width, height * aspect) / zoom;
  const cropHeight = cropWidth / aspect;
  return {
    x: (width - cropWidth) * Math.max(0, Math.min(1, frame.focusX)),
    y: (height - cropHeight) * Math.max(0, Math.min(1, frame.focusY)),
    width: cropWidth,
    height: cropHeight,
  };
}
