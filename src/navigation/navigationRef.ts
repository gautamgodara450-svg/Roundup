import { DeviceEventEmitter } from 'react-native';
import { navigationRef } from './navigationContainerRef';
import { routeRoundupUri } from './uriRouter';
import { openNotificationTarget } from './notificationNavigation';

export { navigationRef } from './navigationContainerRef';

type PushData = Record<string, unknown>;
let pendingPushData: PushData | undefined;
let pendingNavigationUri: string | undefined;
let pushNavigationEnabled = false;
let lastOpenedPush: { key: string; openedAt: number } | undefined;

function pushIdentity(data: PushData) {
  const notificationId = typeof data.notificationId === 'string' ? data.notificationId : '';
  if (notificationId) return `notification:${notificationId}`;
  return [data.type, data.actorId, data.resourceId]
    .map(value => typeof value === 'string' ? value : '')
    .join(':');
}

const navigateToPushTarget = (data: PushData) => {
  const key = pushIdentity(data);
  const now = Date.now();
  if (key && lastOpenedPush?.key === key && now - lastOpenedPush.openedAt < 2_000) return;
  lastOpenedPush = { key, openedAt: now };
  if (typeof data.notificationId === 'string' && data.notificationId) {
    DeviceEventEmitter.emit('roundup:notification-opened', { notificationId: data.notificationId });
  }
  const serverAction = typeof data.click_action === 'string'
    ? data.click_action
    : typeof data.clickAction === 'string'
      ? data.clickAction
      : undefined;
  // Server-driven destinations are constrained by uriRouter's allow-list;
  // arbitrary web URLs or screen names can never be executed.
  if (serverAction && routeRoundupUri(serverAction)) return;
  const type = typeof data.type === 'string' ? data.type : undefined;
  const actorId = typeof data.actorId === 'string' ? data.actorId : undefined;
  const resourceId = typeof data.resourceId === 'string' ? data.resourceId : undefined;
  const notificationText = typeof data.text === 'string' ? data.text : undefined;
  const targetType = typeof data.targetType === 'string' ? data.targetType : undefined;
  const commentId = typeof data.commentId === 'string' ? data.commentId : undefined;
  const messageId = typeof data.messageId === 'string' ? data.messageId : undefined;
  openNotificationTarget({ type, actorId, resourceId, text: notificationText, targetType, commentId, messageId }).catch(() => undefined);
};

export function openPushTarget(data?: PushData) {
  if (!data) return;
  if (!navigationRef.isReady() || !pushNavigationEnabled) {
    pendingPushData = data;
    return;
  }
  navigateToPushTarget(data);
}

/** Auth-gated entry point for external links and backend click actions. */
export function openUriTarget(uri?: string) {
  if (!uri) return false;
  if (!navigationRef.isReady() || !pushNavigationEnabled) {
    pendingNavigationUri = uri;
    return true;
  }
  return routeRoundupUri(uri);
}

export function handleNavigationReady() {
  if (!pushNavigationEnabled) return;
  if (pendingPushData) {
    const data = pendingPushData;
    pendingPushData = undefined;
    navigateToPushTarget(data);
  }
  if (pendingNavigationUri) {
    const uri = pendingNavigationUri;
    pendingNavigationUri = undefined;
    routeRoundupUri(uri);
  }
}

export function setPushNavigationEnabled(enabled: boolean, discardPending = false) {
  pushNavigationEnabled = enabled;
  if (discardPending) {
    pendingPushData = undefined;
    pendingNavigationUri = undefined;
    lastOpenedPush = undefined;
  }
  if (enabled) handleNavigationReady();
}

export function resumePushNavigationAfterAuthenticatedRefresh() {
  if (!navigationRef.isReady()) return;
  const routeName = navigationRef.getCurrentRoute()?.name;
  if (!routeName || ['Login', 'Signup', 'CompleteProfile', 'ForgotPassword', 'ResetPassword'].includes(routeName)) return;
  setPushNavigationEnabled(true);
}
