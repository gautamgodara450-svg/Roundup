export const NEARBY_LAST_KNOWN_MS = 24 * 60 * 60_000;

export function nearbyLocationStatus(updatedAt?: string, now = Date.now()): string | undefined {
  const timestamp = Date.parse(updatedAt || '');
  if (!Number.isFinite(timestamp)) return undefined;
  const age = Math.max(0, now - timestamp);
  if (age <= 10 * 60_000) return undefined;
  if (age >= NEARBY_LAST_KNOWN_MS) return 'Location expired';
  return 'Last nearby';
}
