import { useEffect, useRef, useState } from 'react';
import { AppState, DeviceEventEmitter } from 'react-native';
import { getCurrentAppwriteUser, getAuthGeneration } from '../services/appwriteAuth';
import { getUnreadMessageRoomIds, listConversationsPage, type ConversationPageCursor, type ConversationRow, type MessageReadRow, type MessageRow, type NotificationRow } from '../services/appwriteContent';
import { invalidateAppwriteTableReadCache } from '../services/appwrite';
import { subscribeToTableRows } from '../services/appwriteRealtime';

type ChatBadgeCounts = { total: number; chats: number; requests: number };
const EMPTY: ChatBadgeCounts = { total: 0, chats: 0, requests: 0 };

export default function useChatBadgeCounts(includeFolders = true): ChatBadgeCounts {
  const [counts, setCounts] = useState<ChatBadgeCounts>(EMPTY);
  const ownerId = useRef('');
  const signedIn = useRef(true);
  const [authRevision, setAuthRevision] = useState(0);

  useEffect(() => {
    let active = true;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unreadRooms = new Set<string>();
    let requestRooms = new Set<string>();
    const awaitingNotifications = new Map<string, { roomId: string; expiresAt: number }>();
    const pendingReads = new Map<string, number>();
    const publish = () => {
      const visible = [...unreadRooms].filter(id => !pendingReads.has(id));
      const requests = includeFolders ? visible.filter(id => requestRooms.has(id)).length : 0;
      const next = { total: visible.length, chats: includeFolders ? visible.length - requests : 0, requests };
      setCounts(current => current.total === next.total && current.chats === next.chats && current.requests === next.requests ? current : next);
    };
    const load = async () => {
      if (!signedIn.current) return;
      const generation = getAuthGeneration();
      const currentRequest = ++request;
      try {
        const user = await getCurrentAppwriteUser();
        const valid = () => active && currentRequest === request && generation === getAuthGeneration();
        if (!valid()) return;
        if (ownerId.current !== user.$id) {
          ownerId.current = user.$id;
          setCounts(EMPTY);
        }
        const rooms = await getUnreadMessageRoomIds(user.$id);
        if (!valid()) return;
        unreadRooms = new Set(rooms);
        awaitingNotifications.forEach((message, id) => {
          if (message.expiresAt <= Date.now()) awaitingNotifications.delete(id);
          else unreadRooms.add(message.roomId);
        });
        if (!rooms.length) {
          requestRooms = new Set();
          publish();
          return;
        }
        if (!includeFolders) {
          publish();
          return;
        }
        publish();

        const requestRoomIds = new Set<string>();
        let cursor: ConversationPageCursor | undefined;
        do {
          const page = await listConversationsPage(user.$id, cursor, 25, 'requests');
          if (!valid()) return;
          page.rows.forEach(room => {
            const folder = room.participantA === user.$id ? room.participantAFolder : room.participantBFolder;
            if (folder === 'requests') requestRoomIds.add(room.$id);
          });
          cursor = page.nextCursor;
        } while (cursor);
        requestRooms = requestRoomIds;
        publish();
      } catch {
        // Preserve the last confirmed count during a temporary connection error.
      }
    };
    const schedule = () => {
      // Coalesce bursts without postponing refresh forever during a busy chat.
      invalidateAppwriteTableReadCache('notifications');
      request += 1;
      if (timer) return;
      timer = setTimeout(() => { timer = undefined; load().catch(() => undefined); }, 180);
    };
    load().catch(() => undefined);
    const notifications = subscribeToTableRows<NotificationRow>('notifications', (row, events) => {
      if (row.type !== 'message' || row.recipientId !== ownerId.current) return;
      if (row.messageId) awaitingNotifications.delete(row.messageId);
      if (row.resourceId && row.read === false && !events?.some(event => event.endsWith('.delete'))) {
        unreadRooms.add(row.resourceId);
        publish();
      }
      schedule();
    });
    const conversations = subscribeToTableRows<ConversationRow>('conversations', row => {
      if (row.participantA !== ownerId.current && row.participantB !== ownerId.current) return;
      const folder = row.participantA === ownerId.current ? row.participantAFolder : row.participantBFolder;
      if (folder === 'requests') requestRooms.add(row.$id);
      else requestRooms.delete(row.$id);
      publish();
      schedule();
    });
    const messages = subscribeToTableRows<MessageRow>('messages', (row, events) => {
      if (!ownerId.current || !row.roomId) return;
      if (!events?.some(event => event.endsWith('.create') || event.endsWith('.delete'))) return;
      if (row.senderId !== ownerId.current && events.some(event => event.endsWith('.create'))) {
        // The authorized message arrives before notification fan-out.
        awaitingNotifications.set(row.$id, { roomId: row.roomId, expiresAt: Date.now() + 10_000 });
        unreadRooms.add(row.roomId);
        publish();
      } else if (events.some(event => event.endsWith('.delete'))) awaitingNotifications.delete(row.$id);
      schedule();
    });
    const reads = subscribeToTableRows<MessageReadRow>('message_reads', row => {
      if (row.userId === ownerId.current) {
        awaitingNotifications.delete(row.messageId);
        schedule();
      }
    });
    const pushed = DeviceEventEmitter.addListener('roundup:notification-received', (data?: { recipientId?: string; type?: string; resourceId?: string }) => {
      if (data?.recipientId && data.recipientId !== ownerId.current) return;
      if (data?.type && data.type !== 'message') return;
      if (data?.resourceId && data.recipientId === ownerId.current && data.type === 'message') {
        unreadRooms.add(data.resourceId);
        publish();
      }
      schedule();
    });
    const reconnected = DeviceEventEmitter.addListener('roundup:realtime-connected', schedule);
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') schedule();
    });
    const sessionExpired = DeviceEventEmitter.addListener('roundup:session-expired', () => {
      signedIn.current = false;
      request += 1;
      ownerId.current = '';
      unreadRooms.clear(); requestRooms.clear(); pendingReads.clear(); awaitingNotifications.clear();
      setCounts(EMPTY);
      setAuthRevision(current => current + 1);
    });
    const authChanged = DeviceEventEmitter.addListener('roundup:auth-changed', (event: { signedIn?: boolean }) => {
      signedIn.current = event?.signedIn === true;
      request += 1;
      if (timer) clearTimeout(timer);
      timer = undefined;
      ownerId.current = '';
      unreadRooms.clear(); requestRooms.clear(); pendingReads.clear(); awaitingNotifications.clear();
      setCounts(EMPTY);
      // Logout tears down all transport subscriptions. Rebind this long-lived
      // hook as well, rather than only reloading its HTTP count snapshot.
      setAuthRevision(current => current + 1);
    });
    const readPending = DeviceEventEmitter.addListener('roundup:room-read-pending', (event: { roomId?: string; allMessages?: boolean }) => {
      if (!event?.roomId) return;
      if (event.allMessages === false) return;
      request += 1;
      pendingReads.set(event.roomId, (pendingReads.get(event.roomId) ?? 0) + 1);
      publish();
    });
    const readSettled = DeviceEventEmitter.addListener('roundup:room-read-settled', (event: { roomId?: string; allMessages?: boolean }) => {
      if (event?.allMessages === false) { schedule(); return; }
      if (!event?.roomId || !pendingReads.has(event.roomId)) return;
      const remaining = (pendingReads.get(event.roomId) ?? 1) - 1;
      if (remaining) pendingReads.set(event.roomId, remaining);
      else pendingReads.delete(event.roomId);
      schedule();
    });
    const recovery = setInterval(() => { if (AppState.currentState === 'active') schedule(); }, 30_000);
    return () => {
      active = false;
      request += 1;
      if (timer) clearTimeout(timer);
      notifications();
      conversations();
      messages();
      reads();
      pushed.remove();
      reconnected.remove();
      clearInterval(recovery);
      appState.remove();
      sessionExpired.remove();
      authChanged.remove();
      readPending.remove();
      readSettled.remove();
    };
  }, [includeFolders, authRevision]);

  return counts;
}
