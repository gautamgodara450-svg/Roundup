import { useEffect, useRef } from 'react';
import type { ViewToken } from 'react-native';
import { markRoomMessagesRead } from '../services/appwriteContent';
import { getAuthGeneration } from '../services/appwriteAuth';

type VisibleMessage = { id: string; sender?: string; type?: string };

export default function useVisibleMessageReads(roomId: string | null, ownerId: string, enabled: boolean) {
  const state = useRef({ roomId, ownerId, enabled });
  state.current = { roomId, ownerId, enabled };
  const visibleIds = useRef<string[]>([]);
  const confirmed = useRef(new Set<string>());
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const flush = useRef(async () => {
    const current = state.current;
    if (!current.enabled || !current.roomId || !current.ownerId || inFlight.current) return;
    const ids = visibleIds.current.filter(id => !confirmed.current.has(`${current.ownerId}:${current.roomId}:${id}`)).slice(0, 100);
    if (!ids.length) return;
    const generation = getAuthGeneration();
    inFlight.current = true;
    try {
      await markRoomMessagesRead(current.roomId, ids);
      if (generation === getAuthGeneration()) ids.forEach(id => confirmed.current.add(`${current.ownerId}:${current.roomId}:${id}`));
    } catch { /* Keep unconfirmed IDs retryable while they remain visible. */ }
    finally {
      inFlight.current = false;
    }
    // New messages may become visible while the previous receipt is writing.
    // Drain those immediately after success, not at the next recovery poll.
    if (mounted.current && generation === getAuthGeneration()
      && visibleIds.current.some(id => !confirmed.current.has(`${state.current.ownerId}:${state.current.roomId}:${id}`))) {
      // Only drain after a successful batch; failures use the bounded retry.
      if (ids.every(id => confirmed.current.has(`${current.ownerId}:${current.roomId}:${id}`))) {
        flush();
      }
    }
  }).current;
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    confirmed.current.clear();
    visibleIds.current = [];
  }, [roomId, ownerId]);
  useEffect(() => {
    if (!enabled) return;
    const initial = setTimeout(flush, 400);
    const retry = setInterval(flush, 5000);
    return () => { clearTimeout(initial); clearInterval(retry); };
  }, [enabled, flush, roomId, ownerId]);
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<VisibleMessage>[] }) => {
    visibleIds.current = viewableItems.filter(token => token.isViewable && token.item.type === 'message'
      && token.item.sender === 'other' && !token.item.id.startsWith('local-')).map(token => token.item.id);
    flush();
  }).current;
  const viewabilityConfig = useRef({ minimumViewTime: 400, viewAreaCoveragePercentThreshold: 50 }).current;
  return { onViewableItemsChanged, viewabilityConfig };
}
