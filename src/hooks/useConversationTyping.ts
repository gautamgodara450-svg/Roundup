import { useEffect, useRef, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { getConversationTypingStatus, type TypingStatusRow } from '../services/appwriteContent';
import { realtimeEqual, subscribeToTableRowsMatching } from '../services/appwriteRealtime';

const TYPING_LIFETIME_MS = 8_000;

export default function useConversationTyping(roomId: string | null, peerId: string, enabled: boolean, receivedAt?: string, onActivity?: (timestamp: number) => void) {
  const [typing, setTyping] = useState(false);
  const activity = useRef(onActivity);
  activity.current = onActivity;
  useEffect(() => {
    setTyping(false);
    if (!roomId || !peerId || !enabled) return;
    let active = true;
    let latestTimestamp = 0;
    let version = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const receive = (row?: TypingStatusRow, events?: string[]) => {
      if (!active || (row && (row.roomId !== roomId || row.userId !== peerId))) return;
      const timestamp = Date.parse(row?.updatedAt || '');
      if (Number.isFinite(timestamp) && timestamp < latestTimestamp) return;
      if (Number.isFinite(timestamp)) latestTimestamp = timestamp;
      if (Number.isFinite(timestamp) && timestamp <= Date.now() + 5_000 && !events?.some(event => event.endsWith('.delete'))) {
        // This is confirmed peer activity even after the short-lived typing
        // indicator expires. Never manufacture a last-seen time from 'now'.
        activity.current?.(Math.min(Date.now(), timestamp));
      }
      clearTimeout(expiry);
      const remaining = Math.min(TYPING_LIFETIME_MS, timestamp + TYPING_LIFETIME_MS - Date.now());
      const visible = !events?.some(event => event.endsWith('.delete')) && remaining > 0
        && !(timestamp <= Date.parse(receivedAt || ''));
      setTyping(visible);
      if (visible) expiry = setTimeout(() => { if (active) setTyping(false); }, remaining);
    };
    const unsubscribe = subscribeToTableRowsMatching<TypingStatusRow>('typing_status', [
      realtimeEqual('roomId', [roomId]), realtimeEqual('userId', [peerId]),
    ], (row, events) => {
      if (row.roomId !== roomId || row.userId !== peerId) return;
      version += 1;
      receive(row, events);
    });
    const refresh = () => {
      const readVersion = version;
      getConversationTypingStatus(roomId, peerId).then(row => {
        if (active && row && readVersion === version) receive(row);
      }).catch(() => undefined);
    };
    refresh();
    const reconnected = DeviceEventEmitter.addListener('roundup:realtime-connected', refresh);
    return () => { active = false; clearTimeout(expiry); unsubscribe(); reconnected.remove(); };
  }, [roomId, peerId, enabled, receivedAt]);
  return enabled && typing;
}
