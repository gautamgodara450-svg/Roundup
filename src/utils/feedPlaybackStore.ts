/** A bounded retry window, without changing which video owns playback. */
export function feedRetryWindowIds(posts: readonly { id: string }[], visibleIndices: readonly number[]): ReadonlySet<string> {
  const valid = visibleIndices.filter(index => Number.isInteger(index) && index >= 0 && index < posts.length);
  if (!valid.length) return new Set();
  const start = Math.max(0, Math.min(...valid) - 2);
  const end = Math.min(posts.length, Math.max(...valid) + 3);
  return new Set(posts.slice(start, end).map(post => post.id));
}

/** Keeps feed viewability changes out of the parent FlatList render path. */
export class FeedPlaybackStore {
  private activeId?: string;
  private upcomingId?: string;
  private enabled = false;
  private visibleIds: ReadonlySet<string> = new Set();
  private listeners = new Map<string, Set<() => void>>();

  getSnapshot = (id: string): number => {
    if (!this.enabled) return 0;
    if (this.activeId === id) return 2;
    return this.upcomingId === id ? 1 : 0;
  };

  getMediaSnapshot = (id: string): number => this.getSnapshot(id) +
    (this.enabled && this.visibleIds.has(id) ? 4 : 0);

  subscribe = (id: string, listener: () => void): (() => void) => {
    const listeners = this.listeners.get(id) ?? new Set<() => void>();
    listeners.add(listener);
    this.listeners.set(id, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(id);
    };
  };

  setTargets(activeId?: string, upcomingId?: string, visibleIds: ReadonlySet<string> = new Set()) {
    this.update(activeId, upcomingId, this.enabled, visibleIds);
  }

  setUpcoming(upcomingId?: string) {
    this.update(this.activeId, upcomingId, this.enabled);
  }

  setEnabled(enabled: boolean) {
    this.update(this.activeId, this.upcomingId, enabled);
  }

  private update(activeId: string | undefined, upcomingId: string | undefined, enabled: boolean, visibleIds = this.visibleIds) {
    const sameVisible = this.visibleIds.size === visibleIds.size && [...visibleIds].every(id => this.visibleIds.has(id));
    if (this.activeId === activeId && this.upcomingId === upcomingId && this.enabled === enabled && sameVisible) return;
    const ids = new Set([this.activeId, this.upcomingId, activeId, upcomingId, ...this.visibleIds, ...visibleIds].filter((id): id is string => Boolean(id)));
    const previous = new Map([...ids].map(id => [id, this.getMediaSnapshot(id)]));
    this.activeId = activeId;
    this.upcomingId = upcomingId;
    this.enabled = enabled;
    this.visibleIds = new Set(visibleIds);
    ids.forEach(id => {
      if (previous.get(id) !== this.getMediaSnapshot(id)) {
        this.listeners.get(id)?.forEach(listener => listener());
      }
    });
  }
}
