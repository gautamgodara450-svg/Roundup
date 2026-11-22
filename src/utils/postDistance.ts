/** Posting coordinates are approximate; never imply metre-level precision. */
export function formatPostDistance(distanceMeters: number): string | undefined {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return undefined;
  // Public post coordinates are intentionally stored in ~100 m cells.
  // Keep nearby labels approximate; never invent differences for posts
  // created at the same saved location or claim metre-level GPS precision.
  if (distanceMeters < 100) return 'Within ~100 m';
  const roundedMeters = Math.round(distanceMeters / 50) * 50;
  if (roundedMeters < 1_000) return `~${roundedMeters} m away`;
  return `~${Number((roundedMeters / 1_000).toFixed(1))} km away`;
}
