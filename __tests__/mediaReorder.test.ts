import { indexAfterMediaReorder } from '../src/utils/mediaReorder';

test.each([
  [2, 2, 0, 0],
  [2, 0, 3, 1],
  [2, 4, 1, 3],
  [2, 0, 1, 2],
  [2, 2, 2, 2],
])('keeps selected media aligned after moving %i from %i to %i', (active, from, to, expected) => {
  expect(indexAfterMediaReorder(active, from, to)).toBe(expected);
});
