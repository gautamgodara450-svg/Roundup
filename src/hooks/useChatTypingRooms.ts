import { useEffect, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { listConversationTypingStatuses, type TypingStatusRow } from '../services/appwriteContent';
import { realtimeEqual, subscribeToTableRowsMatching } from '../services/appwriteRealtime';

const EMPTY: ReadonlySet<string> = new Set();
const TYPING_LIFETIME = 8_000;

export default function useChatTypingRooms(roomKey: string, ownerId: string, enabled: boolean): ReadonlySet<string> {
  const [rooms, setRooms] = useState<ReadonlySet<string>>(EMPTY);
  useEffect(() => {
    setRooms(EMPTY);
    if (!enabled || !ownerId || !roomKey) return;
    const roomIds = [...new Set(roomKey.split('|').filter(Boolean))];
    const allowed = new Set(roomIds);
    const rows = new Map<string, TypingStatusRow>();
    const receivedAtByRoom = new Map<string, number>();
    let active = true;
    let version = 0;
    let loading = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      if (!active) return;
      clearTimeout(expiry);
      const now = Date.now();
      let nextExpiry = Infinity;
      const next = new Set<string>();
      rows.forEach((row, id) => {
        const expires = Date.parse(row.updatedAt) + TYPING_LIFETIME;
        if (!Number.isFinite(expires) || expires <= now || Date.parse(row.updatedAt) <= (receivedAtByRoom.get(row.roomId) || 0)) { rows.delete(id); return; }
        next.add(row.roomId);
        nextExpiry = Math.min(nextExpiry, expires);
      });
      setRooms(current => current.size === next.size && [...next].every(id => current.has(id)) ? current : next);
      if (Number.isFinite(nextExpiry)) expiry = setTimeout(publish, Math.min(TYPING_LIFETIME, nextExpiry - now));
    };
    const refresh = async () => {
      if (loading) return;
      loading = true;
      const readVersion = version;
      try {
        const snapshot = await listConversationTypingStatuses(roomIds);
        if (!active || readVersion !== version) return;
        rows.clear();
        snapshot.forEach(row => {
          if (allowed.has(row.roomId) && row.userId !== ownerId) rows.set(row.$id, row);
        });
        publish();
      } catch { /* Expiry still clears old typing during a temporary outage. */ }
      finally { loading = false; }
    };
    const unsubscribe = subscribeToTableRowsMatching<TypingStatusRow>('typing_status', [realtimeEqual('roomId', roomIds)], (row, events) => {
      if (!active || !allowed.has(row.roomId) || row.userId === ownerId) return;
      version += 1;
      if (events?.some(event => event.endsWith('.delete'))) rows.delete(row.$id);
      else rows.set(row.$id, row);
      publish();
    });
    const connected = DeviceEventEmitter.addListener('roundup:realtime-connected', refresh);
    const received = DeviceEventEmitter.addListener('roundup:direct-message-updated', (event?: { ownerId?: string; row?: { roomId?: string; senderId?: string; $createdAt?: string } }) => {
      if (event?.ownerId && event.ownerId !== ownerId) return;
      const row = event?.row;
      if (!row?.roomId || !allowed.has(row.roomId) || row.senderId === ownerId) return;
      const timestamp = Date.parse(row.$createdAt || '');
      if (!Number.isFinite(timestamp)) return;
      receivedAtByRoom.set(row.roomId, Math.max(timestamp, receivedAtByRoom.get(row.roomId) || 0));
      publish();
    });
    refresh();
    return () => { active = false; clearTimeout(expiry); unsubscribe(); connected.remove(); received.remove(); };
  }, [roomKey, ownerId, enabled]);
  return enabled ? rooms : EMPTY;
}
