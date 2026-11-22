import { nearbyLocationStatus, NEARBY_LAST_KNOWN_MS } from '../src/utils/nearbyLocationStatus';

const now = Date.parse('2026-11-16T10:00:00Z');
test('fresh nearby locations do not need a stale label', () => {
  expect(nearbyLocationStatus(new Date(now - 5 * 60_000).toISOString(), now)).toBeUndefined();
});
test('old locations are explicitly labeled last nearby', () => {
  expect(nearbyLocationStatus(new Date(now - 15 * 60_000).toISOString(), now)).toBe('Last nearby');
  expect(nearbyLocationStatus(new Date(now - 2 * 60 * 60_000).toISOString(), now)).toBe('Last nearby');
});
test('24-hour and invalid locations never claim current proximity', () => {
  expect(nearbyLocationStatus(new Date(now - NEARBY_LAST_KNOWN_MS).toISOString(), now)).toBe('Location expired');
  expect(nearbyLocationStatus('invalid', now)).toBeUndefined();
});
