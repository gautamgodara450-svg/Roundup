import { centeredPhotoFrame, photoCropRect } from '../src/utils/photoFraming';

test('an exact-fit square can zoom and move without empty borders', () => {
  expect(photoCropRect(1000, 1000, 1, { zoom: 2, focusX: 1, focusY: 0 }))
    .toEqual({ x: 500, y: 0, width: 500, height: 500 });
});

test('landscape framing keeps its output aspect and allows horizontal movement', () => {
  const crop = photoCropRect(2000, 1000, 1, { zoom: 1, focusX: 1, focusY: 0.5 });
  expect(crop).toEqual({ x: 1000, y: 0, width: 1000, height: 1000 });
});

test('a centered tall image keeps the existing portrait crop', () => {
  expect(photoCropRect(1000, 2000, 0.8, centeredPhotoFrame))
    .toEqual({ x: 0, y: 375, width: 1000, height: 1250 });
});

test('framing cannot move a crop outside the source or zoom out below coverage', () => {
  expect(photoCropRect(1000, 1000, 1, { zoom: 0.2, focusX: -1, focusY: 2 }))
    .toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
});
