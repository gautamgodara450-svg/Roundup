export function createViewerScopedSnapshotCache<Snapshot extends object>(limit: number) {
  const entries = new Map<string, Snapshot>();
  const keyFor = (viewerId: string, profileId: string) => `${viewerId}:${profileId}`;

  return {
    get(viewerId: string, profileId: string): Snapshot | undefined {
      if (!viewerId || !profileId) return undefined;
      return entries.get(keyFor(viewerId, profileId));
    },
    merge(viewerId: string, profileId: string, changes: Snapshot): void {
      if (!viewerId || !profileId) return;
      const key = keyFor(viewerId, profileId);
      const existing = entries.get(key);
      entries.delete(key);
      entries.set(key, { ...existing, ...changes });
      if (entries.size > limit) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey) entries.delete(oldestKey);
      }
    },
  };
}
