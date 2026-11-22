import { getApp } from '@react-native-firebase/app';
import { acknowledgePushDelivery } from './messageDelivery';
import {
  AuthorizationStatus,
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  requestPermission,
  type FirebaseMessagingTypes,
} from '@react-native-firebase/messaging';
import notifee, { AndroidCategory, AndroidImportance, AndroidStyle, AndroidVisibility, EventType } from '@notifee/react-native';
import { AppState, DeviceEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import { AppwriteRequestError, executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser, getLocalNotificationUserId } from './appwriteAuth';
import { openPushTarget } from '../navigation/navigationRef';
import { appConfig } from '../config/environment';
import { cancelConversationNotifications, CHAT_NOTIFICATION_CATEGORY, handleNotificationAction, READ_ACTION, REPLY_ACTION } from './notificationActions';
import { loadPushNotificationPreview } from './pushNotificationPreview';

const DEVICE_PLATFORM = Platform.OS === 'ios' ? 'ios' : 'android';
let cachedPushToken = '';
let pushPermissionGranted: boolean | undefined;
let pushRegistrationActive = false;
let pushRegistrationRequest: Promise<void> | undefined;
let pushRegistrationRetryAfter = 0;
let registeredPushUserId = '';
let pushRegistrationGeneration = 0;
const ALERT_CHANNEL_ID = 'roundup-alerts-v2';
const SILENT_CHANNEL_ID = 'roundup-silent-v1';
const CHAT_CHANNEL_ID = 'roundup-messages-v1';
const SILENT_CHAT_CHANNEL_ID = 'roundup-messages-silent-v1';
let displayQueue: Promise<void> = Promise.resolve();
let foregroundConversationId = '';
let foregroundRecipientId = '';

async function ensureNotificationChannels() {
  await Promise.all([
    notifee.createChannel({ id: ALERT_CHANNEL_ID, name: 'Roundup alerts', importance: AndroidImportance.HIGH, sound: 'default', vibration: true }),
    notifee.createChannel({ id: SILENT_CHANNEL_ID, name: 'Roundup silent alerts', importance: AndroidImportance.HIGH, vibration: false }),
    notifee.createChannel({ id: CHAT_CHANNEL_ID, name: 'Messages', importance: AndroidImportance.HIGH, sound: 'default', vibration: true }),
    notifee.createChannel({ id: SILENT_CHAT_CHANNEL_ID, name: 'Silent messages', importance: AndroidImportance.HIGH, vibration: false }),
  ]);
}

/** One display path for foreground and Android data-only background pushes. */
export async function displayPushNotification(message: FirebaseMessagingTypes.RemoteMessage) {
  // Serialize shade updates so two simultaneous messages cannot overwrite the
  // same conversation's recent history with stale notification snapshots.
  const work = displayQueue.then(() => displayPushNotificationNow(message));
  displayQueue = work.then(() => undefined, () => undefined);
  await work;
}

async function displayPushNotificationNow(message: FirebaseMessagingTypes.RemoteMessage) {
  const data = message.data;
  const authGeneration = getAuthGeneration();
  const userId = await getLocalNotificationUserId();
  // Drop delayed pushes belonging to an account that has since logged out.
  if (!userId || (data?.recipientId && data.recipientId !== userId)) return;
  const soundEnabled = data?.soundEnabled !== 'false';
  const isChat = data?.type === 'message' && Boolean(data.actorId && data.resourceId && data.recipientId);
  const postPreviewUrl = !isChat && ['new_post', 'like', 'comment', 'mention'].includes(String(data?.type))
    && typeof data?.postPreviewUrl === 'string' && data.postPreviewUrl.startsWith('https://')
    ? data.postPreviewUrl : undefined;
  const title = String(data?.actorName || message.notification?.title || data?.title || 'Roundup');
  const body = message.notification?.body || String(data?.body || 'You have a new notification.');
  const id = isChat ? `chat-${userId}-${data?.resourceId}`
    : typeof data?.notificationId === 'string' && data.notificationId ? data.notificationId : message.messageId;
  const displayed = isChat ? await notifee.getDisplayedNotifications() : [];
  const previous = displayed.find(item => item.notification.id === id || item.id === id)?.notification;
  const previousStyle = previous?.android?.style;
  const oldMessages = previousStyle?.type === AndroidStyle.MESSAGING ? previousStyle.messages.map(item => ({
    ...item,
    ...(item.person ? { person: { name: item.person.name, ...(item.person.id ? { id: item.person.id } : {}) } } : {}),
  })) : [];
  const duplicate = previous?.data?.notificationId === data?.notificationId && Boolean(data?.notificationId);
  if (duplicate) return;
  const timestamp = Number(data?.timestamp) || message.sentTime || Date.now();
  await ensureNotificationChannels();
  if (authGeneration !== getAuthGeneration()) return;
  const notification: Parameters<typeof notifee.displayNotification>[0] = {
    id,
    title,
    body,
    data,
    android: {
      channelId: isChat ? (soundEnabled ? CHAT_CHANNEL_ID : SILENT_CHAT_CHANNEL_ID) : (soundEnabled ? ALERT_CHANNEL_ID : SILENT_CHANNEL_ID),
      color: '#111111', smallIcon: 'ic_roundup_notification',
      pressAction: { id: 'open-roundup' },
      groupId: isChat ? 'roundup-chats' : 'roundup-activity',
      category: isChat ? AndroidCategory.MESSAGE : AndroidCategory.SOCIAL,
      visibility: AndroidVisibility.PRIVATE,
      timestamp,
      showTimestamp: true,
      onlyAlertOnce: false,
      style: isChat ? {
        type: AndroidStyle.MESSAGING,
        person: { id: userId, name: 'You' },
        group: false,
        messages: [...oldMessages, { text: body, timestamp, person: { id: String(data?.actorId), name: title } }].slice(-8),
      } : undefined,
      sound: soundEnabled ? 'default' : undefined,
      actions: isChat ? [
        { title: 'Reply', pressAction: { id: REPLY_ACTION }, input: { placeholder: 'Message', allowFreeFormInput: true } },
        { title: 'Mark as read', pressAction: { id: READ_ACTION } },
      ] : undefined,
    },
    ios: {
      ...(isChat ? { categoryId: CHAT_NOTIFICATION_CATEGORY } : {}),
      threadId: isChat ? String(data?.resourceId) : 'roundup-activity',
      foregroundPresentationOptions: { badge: true, banner: true, list: true, sound: soundEnabled },
      ...(soundEnabled ? { sound: 'default' } : {}),
    },
  };
  await notifee.displayNotification(notification);
  if (Platform.OS === 'android' && postPreviewUrl) {
    // Show the alert immediately. Image I/O must not hold the display queue or
    // delay incoming messages; enhance this same alert without another sound.
    enhancePostNotification(notification, postPreviewUrl, authGeneration).catch(() => undefined);
  }
}

async function enhancePostNotification(
  notification: Parameters<typeof notifee.displayNotification>[0], url: string, generation: number,
) {
  const preview = await loadPushNotificationPreview(url);
  if (!preview) return;
  try {
    if (generation !== getAuthGeneration()) return;
    const shown = await notifee.getDisplayedNotifications();
    if (!shown.some(item => (item.notification.id || item.id) === notification.id)) return;
    if (generation !== getAuthGeneration()) return;
    await notifee.displayNotification({ ...notification, android: {
      ...notification.android, largeIcon: preview.uri, onlyAlertOnce: true,
    } });
  } finally { await preview.dispose(); }
}

export async function handleBackgroundPushMessage(message: FirebaseMessagingTypes.RemoteMessage) {
  const acknowledgement = acknowledgePushDelivery(message.data);
  // iOS notification payloads (and legacy Android pushes) are already shown
  // by the OS; displaying them again would create duplicate notifications.
  try { if (!message.notification) await displayPushNotification(message); }
  finally { await acknowledgement; }
}

export function setForegroundConversation(conversationId: string, recipientId: string) {
  foregroundConversationId = conversationId;
  foregroundRecipientId = recipientId;
  if (conversationId) cancelConversationNotifications(conversationId).catch(() => undefined);
}

async function ensurePushPermission() {
  if (pushPermissionGranted !== undefined) return pushPermissionGranted;
  if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
    const permission = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    pushPermissionGranted = permission === PermissionsAndroid.RESULTS.GRANTED;
    return pushPermissionGranted;
  }
  if (Platform.OS === 'ios') {
    const permission = await requestPermission(getMessaging(getApp()));
    const acceptedStatuses: number[] = [
      AuthorizationStatus.AUTHORIZED,
      AuthorizationStatus.PROVISIONAL,
      AuthorizationStatus.EPHEMERAL,
    ];
    pushPermissionGranted = acceptedStatuses.includes(permission);
    return pushPermissionGranted;
  }
  pushPermissionGranted = true;
  return true;
}

async function savePushToken(token: string) {
  cachedPushToken = token;
  await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
    action: 'register_push_token',
    platform: DEVICE_PLATFORM,
    token,
  }, { timeoutMs: 5000 });
}

export async function registerPushTokenForCurrentUser() {
  const user = await getCurrentAppwriteUser();
  if (pushRegistrationActive && registeredPushUserId === user.$id) return;
  if (Date.now() < pushRegistrationRetryAfter) return;
  if (pushRegistrationRequest) return pushRegistrationRequest;

  const requestGeneration = pushRegistrationGeneration;
  pushRegistrationRequest = (async () => {
    if (!(await ensurePushPermission())) return;
    const token = cachedPushToken || await getToken(getMessaging(getApp()));
    if (requestGeneration !== pushRegistrationGeneration) return;
    await savePushToken(token);
    if (requestGeneration !== pushRegistrationGeneration) return;
    registeredPushUserId = user.$id;
    pushRegistrationActive = true;
    pushRegistrationRetryAfter = 0;
  })().catch(error => {
    if (error instanceof AppwriteRequestError && error.status === 429) {
      pushRegistrationRetryAfter = Date.now() + 60_000;
    }
    throw error;
  }).finally(() => {
    pushRegistrationRequest = undefined;
  });
  return pushRegistrationRequest;
}

export async function removePushTokenForCurrentUser() {
  pushRegistrationGeneration += 1;
  pushRegistrationActive = false;
  registeredPushUserId = '';
  const pendingRegistration = pushRegistrationRequest;
  if (pendingRegistration) await pendingRegistration.catch(() => undefined);
  try {
    const token = cachedPushToken || await getToken(getMessaging(getApp())).catch(() => '');
    if (!token) return;
    await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
      action: 'unregister_push_token',
      platform: DEVICE_PLATFORM,
      token,
    }, { timeoutMs: 5000 });
  } finally {
    pushRegistrationRetryAfter = 0;
    await notifee.cancelAllNotifications().catch(() => undefined);
  }
}

export async function initialisePushNotifications() {
  const messaging = getMessaging(getApp());
  // FCM tokens rotate. Keeping Appwrite in sync is required for delivery after
  // reinstalls, restores, and Google Play services token refreshes.
  const tokenRefreshUnsubscribe = onTokenRefresh(messaging, nextToken => {
    cachedPushToken = nextToken;
    if (pushRegistrationActive) savePushToken(nextToken).catch(() => undefined);
  });

  await ensureNotificationChannels();
  await notifee.setNotificationCategories([{
    id: CHAT_NOTIFICATION_CATEGORY,
    actions: [
      { id: REPLY_ACTION, title: 'Reply', input: { placeholderText: 'Message', buttonText: 'Send' }, authenticationRequired: true },
      { id: READ_ACTION, title: 'Mark as read' },
    ],
  }]);

  const foregroundMessageUnsubscribe = onMessage(messaging, async message => {
    acknowledgePushDelivery(message.data).catch(() => undefined);
    // Update the open chat before any notification/channel display work.
    DeviceEventEmitter.emit('roundup:notification-received', message.data);
    const isOpenConversationMessage = AppState.currentState === 'active' && message.data?.type === 'message'
      && Boolean(foregroundRecipientId)
      && (message.data.resourceId === foregroundConversationId
        || message.data.actorId === foregroundRecipientId);
    if (__DEV__) console.info('[Push receipt]', { type: message.data?.type, visibleConversation: isOpenConversationMessage, appState: AppState.currentState });
    if (isOpenConversationMessage) {
      // The open conversation renders the message and plays its own short tone.
      // Avoid a second notification banner and duplicate alert sound.
      return;
    }
    await displayPushNotification(message);
  });

  const notificationOpenedUnsubscribe = onNotificationOpenedApp(messaging, message => {
    openPushTarget(message.data);
  });
  // Firebase and Notifee can both report the same cold-start tap. Resolve
  // them together and open exactly one target so the destination is not
  // pushed twice onto its tab stack.
  Promise.all([
    getInitialNotification(messaging).catch(() => null),
    notifee.getInitialNotification().catch(() => null),
  ]).then(([message, initial]) => {
    openPushTarget(initial?.notification?.data ?? message?.data);
  });
  const foregroundPressUnsubscribe = notifee.onForegroundEvent(async event => {
    if (await handleNotificationAction(event)) return;
    const { type, detail } = event;
    if (type === EventType.PRESS) openPushTarget(detail.notification?.data);
  });

  return () => {
    foregroundMessageUnsubscribe();
    notificationOpenedUnsubscribe();
    tokenRefreshUnsubscribe();
    foregroundPressUnsubscribe();
  };
}
