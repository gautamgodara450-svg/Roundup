import { useSyncExternalStore } from 'react';
import { appConfig } from '../config/environment';
import { appwriteRequest } from './appwrite';
import { subscribeToTableRows } from './appwriteRealtime';

type FeaturePayloads = {
  feed_composer: Record<string, never>;
  media_uploads: { imageQuality: number; maxVideoSeconds: number };
  nearby: { friendAlertMeters: number; publicRadiusMeters: number };
  vids: { preloadNext: boolean };
};

export type FeatureKey = keyof FeaturePayloads;
export type FeatureFlag<K extends FeatureKey = FeatureKey> = {
  enabled: boolean;
  payload: FeaturePayloads[K];
};
export type FeatureFlagSnapshot = { [K in FeatureKey]: FeatureFlag<K> };

type AppConfigRow = {
  $id: string;
  data?: Partial<AppConfigRow>;
  enabled?: boolean;
  key?: string;
  payload?: string;
};

const DEFAULTS: FeatureFlagSnapshot = {
  feed_composer: { enabled: true, payload: {} },
  media_uploads: { enabled: true, payload: { imageQuality: 0.8, maxVideoSeconds: 30 } },
  nearby: { enabled: true, payload: { friendAlertMeters: 1000, publicRadiusMeters: 100 } },
  vids: { enabled: true, payload: { preloadNext: true } },
};

let snapshot: FeatureFlagSnapshot = DEFAULTS;
let inflight: Promise<FeatureFlagSnapshot> | undefined;
const listeners = new Set<() => void>();

function notify(next: FeatureFlagSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

function parseRow(row: AppConfigRow, current: FeatureFlagSnapshot): FeatureFlagSnapshot {
  const values = row.data ? { ...row, ...row.data } : row;
  const key = values.key as FeatureKey | undefined;
  if (!key || !(key in DEFAULTS)) return current;
  let payload = current[key].payload;
  try {
    const parsed = values.payload ? JSON.parse(values.payload) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      payload = { ...DEFAULTS[key].payload, ...parsed } as typeof payload;
    }
  } catch {
    // Invalid remote JSON never takes the app down; retain safe defaults.
  }
  return {
    ...current,
    [key]: { enabled: values.enabled !== false, payload },
  } as FeatureFlagSnapshot;
}

export function getFeatureFlags() {
  return snapshot;
}

export function refreshFeatureFlags() {
  if (inflight) return inflight;
  const params = new URLSearchParams({ total: 'false' });
  params.append('queries[]', 'limit(50)');
  inflight = appwriteRequest<{ rows?: AppConfigRow[] }>(
    `/tablesdb/${appConfig.appwriteDatabaseId}/tables/app_config/rows?${params.toString()}`,
  ).then(result => {
    const next = (result.rows ?? []).reduce(
      (current, row) => parseRow(row, current),
      DEFAULTS,
    );
    notify(next);
    return next;
  }).catch(() => snapshot).finally(() => {
    inflight = undefined;
  });
  return inflight;
}

export function subscribeToFeatureFlagUpdates() {
  return subscribeToTableRows<AppConfigRow>('app_config', row => {
    notify(parseRow(row, snapshot));
  });
}

export function useFeatureFlags() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getFeatureFlags,
    getFeatureFlags,
  );
}
