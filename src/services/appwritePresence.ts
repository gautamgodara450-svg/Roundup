import { AppState } from 'react-native';
import { appwriteRequest, AppwriteRequestError } from './appwrite';

export type AppPresence = {
  $id: string;
  userId: string;
  status: string;
  expiresAt: string;
  $updatedAt?: string;
};

const ONLINE_WINDOW_MS = 55_000;
const LAST_ACTIVE_RETENTION_MS = 7 * 24 * 60 * 60_000;

export function presenceLastActiveAt(presence?: AppPresence) {
  const updated = Date.parse(presence?.$updatedAt || '');
  return Number.isFinite(updated) ? updated : undefined;
}

export function isOnlinePresence(presence?: AppPresence) {
  const now = Date.now();
  const lastActive = presenceLastActiveAt(presence);
  return presence?.status === 'online' && Date.parse(presence.expiresAt) > now
    && (lastActive !== undefined ? now - lastActive < ONLINE_WINDOW_MS : Date.parse(presence.expiresAt) - now <= ONLINE_WINDOW_MS);
}

export function formatLastActive(lastActiveAt?: number, now = Date.now()) {
  if (lastActiveAt === undefined || !Number.isFinite(lastActiveAt)) return '';
  const minutes = Math.max(1, Math.floor((now - lastActiveAt) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

export async function getUserPresence(userId: string) {
  try {
    return await appwriteRequest<AppPresence>(`/presences/${encodeURIComponent(userId)}`);
  } catch (error) {
    if (error instanceof AppwriteRequestError && error.status === 404) return undefined;
    throw error;
  }
}

export async function listUserPresences(userIds: readonly string[]) {
  const ids = [...new Set(userIds.filter(Boolean))];
  const rows: AppPresence[] = [];
  for (let offset = 0; offset < ids.length; offset += 100) {
    const params = new URLSearchParams();
    params.append('queries[]', JSON.stringify({ method: 'equal', attribute: 'userId', values: ids.slice(offset, offset + 100) }));
    params.append('queries[]', JSON.stringify({ method: 'limit', values: [100] }));
    const response = await appwriteRequest<{ presences: AppPresence[] }>(`/presences?${params.toString()}`);
    if (!Array.isArray(response?.presences)) throw new Error('Could not verify online status.');
    rows.push(...response.presences);
  }
  return rows;
}

export function startAppPresence(userId: string) {
  if (!userId) return () => undefined;
  let stopped = false;
  let writing = false;
  const heartbeat = async () => {
    if (stopped || writing || AppState.currentState !== 'active') return;
    writing = true;
    try {
      await appwriteRequest(`/presences/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        body: {
          status: 'online',
          // Keep the server timestamp for last-active; online status still
          // expires locally after 55 seconds without a fresh heartbeat.
          expiresAt: new Date(Date.now() + LAST_ACTIVE_RETENTION_MS).toISOString(),
          permissions: [
            'read("users")',
            `update("user:${userId}")`,
            `delete("user:${userId}")`,
          ],
        },
      });
    } catch {
      // Presence must never block feed or chat rendering.
    } finally {
      writing = false;
    }
  };
  heartbeat();
  const interval = setInterval(heartbeat, 20_000);
  const appStateSubscription = AppState.addEventListener('change', state => {
    if (state === 'active') heartbeat();
  });
  return () => {
    stopped = true;
    clearInterval(interval);
    appStateSubscription.remove();
  };
}
