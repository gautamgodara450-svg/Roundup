import notifee, { EventType, type Event } from '@notifee/react-native';
import { DeviceEventEmitter } from 'react-native';
import { executeAppwriteFunction } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';

export const CHAT_NOTIFICATION_CATEGORY = 'roundup-chat';
export const REPLY_ACTION = 'reply-message';
export const READ_ACTION = 'mark-chat-read';
const inFlight = new Map<string, Promise<void>>();

export async function cancelConversationNotifications(roomId: string, ownerId?: string) {
  const displayed = await notifee.getDisplayedNotifications();
  await Promise.all(displayed.filter(item => item.notification.data?.type === 'message'
    && item.notification.data?.resourceId === roomId
    && (!ownerId || item.notification.data?.recipientId === ownerId))
    .map(item => item.id || item.notification.id)
    .filter((id): id is string => Boolean(id))
    .map(id => notifee.cancelNotification(id)));
}

// Stable across duplicate OS callbacks, but different for another reply text.
function replyRequestId(identity: string, text: string) {
  let hash = 0;
  for (const char of `${identity}:${text}`) hash = (hash * 31 + char.charCodeAt(0)) % 4294967291;
  return `pushreply-${hash.toString(36)}-${identity.slice(-64)}`;
}

/** Runs in foreground or headless JS; never opens a screen or trusts a sender's account ID. */
export async function handleNotificationAction({ type, detail }: Event): Promise<boolean> {
  if (type !== EventType.ACTION_PRESS) return false;
  const action = detail.pressAction?.id;
  if (action !== REPLY_ACTION && action !== READ_ACTION) return false;
  const notification = detail.notification;
  const data = notification?.data;
  if (data?.type !== 'message' || typeof data.resourceId !== 'string'
    || typeof data.actorId !== 'string' || typeof data.recipientId !== 'string'
    || !data.resourceId || !data.actorId || !data.recipientId) return true;
  const text = detail.input?.trim() || '';
  if (action === REPLY_ACTION && (!text || text.length > 4000)) return true;
  const identity = String(data.notificationId || notification?.id || data.resourceId);
  const key = `${data.recipientId}:${action}:${identity}:${text}`;
  const existing = inFlight.get(key);
  if (existing) { await existing.catch(() => undefined); return true; }
  const work = (async () => {
    const user = await getCurrentAppwriteUser();
    if (user.$id !== data.recipientId) {
      if (notification?.id) await notifee.cancelNotification(notification.id);
      return;
    }
    if (action === REPLY_ACTION) {
      await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
        action: 'send_direct_message', recipientId: data.actorId, text,
        mediaUrl: '', requestId: replyRequestId(identity, text),
      });
      DeviceEventEmitter.emit('roundup:direct-message-updated', { conversationId: data.resourceId });
    }
    await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
      action: 'mark_room_messages_read', roomId: data.resourceId, messageIds: [],
    });
    DeviceEventEmitter.emit('roundup:notification-received');
    if (notification?.id) await notifee.cancelNotification(notification.id);
    await cancelConversationNotifications(String(data.resourceId), String(data.recipientId));
  })();
  inFlight.set(key, work);
  try { await work; } catch {
    // Keep the alert actionable after a network failure; clear RemoteInput's
    // pending spinner without claiming the message was sent or read.
    if (notification) await notifee.displayNotification({
      ...notification, body: 'Could not complete action. Check your connection and try again.',
    }).catch(() => undefined);
  } finally { inFlight.delete(key); }
  return true;
}
