import { formatPostDistance } from '../src/utils/postDistance';

test('nearby post distances are approximate, not falsely exact', () => {
  expect(formatPostDistance(0)).toBe('Within ~100 m');
  expect(formatPostDistance(70)).toBe('Within ~100 m');
  expect(formatPostDistance(100)).toBe('~100 m away');
  expect(formatPostDistance(476)).toBe('~500 m away');
  expect(formatPostDistance(662)).toBe('~650 m away');
  expect(formatPostDistance(999)).toBe('~1 km away');
  expect(formatPostDistance(3267)).toBe('~3.3 km away');
  expect(formatPostDistance(20_000)).toBe('~20 km away');
});

test('different posting distances are not collapsed into the same 100 m bucket', () => {
  expect(formatPostDistance(620)).toBe('~600 m away');
  expect(formatPostDistance(662)).toBe('~650 m away');
  expect(formatPostDistance(620)).not.toBe(formatPostDistance(662));
});

test('missing or invalid distances never become fabricated nearby labels', () => {
  for (const distance of [NaN, Infinity, -1, undefined, null]) {
    expect(formatPostDistance(distance as number)).toBeUndefined();
  }
});
