import { imagePanLimit, imageZoomOffset, zoomLimit } from '../src/utils/imageZoom';

test('pinching around an off-center point keeps that image point under the fingers', () => {
  const offset = imageZoomOffset(100, 0, 1, 3);
  expect(offset).toBe(-200);
  expect((100 - offset) / 3).toBe(100);
});

test('subsequent pinches preserve the existing pan offset', () => {
  expect(imageZoomOffset(90, -30, 2, 4)).toBe(-150);
  expect(imageZoomOffset(90, -150, 4, 2)).toBe(-30);
});

test('pan bounds use the actual contained image instead of the letterboxed viewport', () => {
  expect(imagePanLimit(200, 800, 3)).toBe(0);
  expect(imagePanLimit(400, 400, 3)).toBe(400);
  expect(zoomLimit(500, 400)).toBe(400);
  expect(zoomLimit(-500, 400)).toBe(-400);
});
