import { useEffect, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { isOnlinePresence, listUserPresences, type AppPresence } from '../services/appwritePresence';
import { subscribeToAppwriteChannels } from '../services/appwriteRealtime';

const EMPTY_USERS: ReadonlySet<string> = new Set();

export default function useOnlineChatUsers(userIdsKey: string, enabled: boolean): ReadonlySet<string> {
  const [onlineUsers, setOnlineUsers] = useState<ReadonlySet<string>>(EMPTY_USERS);
  useEffect(() => {
    setOnlineUsers(EMPTY_USERS);
    if (!enabled || !userIdsKey) return;
    const ids = [...new Set(userIdsKey.split('|').filter(Boolean))];
    const allowed = new Set(ids);
    const presences = new Map<string, AppPresence>();
    const versions = new Map<string, number>();
    let active = true;
    let loading = false;
    const publish = () => {
      if (!active) return;
      const next = new Set([...presences.values()].filter(isOnlinePresence).map(row => row.userId));
      setOnlineUsers(current => current.size === next.size && [...next].every(id => current.has(id)) ? current : next);
    };
    const refresh = async () => {
      if (loading) return;
      loading = true;
      const snapshotVersions = new Map(versions);
      try {
        const rows = await listUserPresences(ids);
        if (!active) return;
        const snapshot = new Map(rows.filter(row => allowed.has(row.userId) && row.$id === row.userId).map(row => [row.userId, row]));
        for (const id of ids) {
          // A slower initial read must not overwrite a newer live event.
          if (versions.get(id) !== snapshotVersions.get(id)) continue;
          const row = snapshot.get(id);
          if (row) presences.set(id, row);
          else presences.delete(id);
        }
        publish();
      } catch { /* Unknown status is never displayed as online. */ }
      finally { loading = false; }
    };
    const unsubscribe = subscribeToAppwriteChannels<AppPresence>(ids.map(id => `presences.${id}`), (row, events) => {
      if (!active || !allowed.has(row.userId) || row.$id !== row.userId) return;
      versions.set(row.userId, (versions.get(row.userId) || 0) + 1);
      if (events?.some(event => event.endsWith('.delete'))) presences.delete(row.userId);
      else presences.set(row.userId, row);
      publish();
    });
    refresh();
    const reconnected = DeviceEventEmitter.addListener('roundup:realtime-connected', refresh);
    const expiryTimer = setInterval(publish, 5000);
    const recoveryTimer = setInterval(refresh, 60_000);
    return () => {
      active = false;
      clearInterval(expiryTimer);
      clearInterval(recoveryTimer);
      unsubscribe();
      reconnected.remove();
    };
  }, [enabled, userIdsKey]);
  return enabled ? onlineUsers : EMPTY_USERS;
}
