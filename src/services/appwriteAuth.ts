import {
  appwriteRequest,
  AppwriteRequestError,
  clearAppwriteSession,
  createAppwriteId,
  isAppwriteAuthError,
  setAppwriteSession,
} from './appwrite';
import { clearAllOfflineCaches } from './offlineCache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter } from 'react-native';
import { rememberNativeStartupSession } from './startupSnapshot';

const REMEMBERED_SESSION_KEY = 'roundup:remembered-session';
const REMEMBERED_USER_ID_KEY = 'roundup:remembered-user-id';
let authGeneration = 0;
let localSessionState: 'unknown' | 'signed-in' | 'signed-out' = 'unknown';
let currentUserCache: { expiresAt: number; generation: number; value: AppwriteUser } | undefined;
let currentUserRequest: { generation: number; promise: Promise<AppwriteUser> } | undefined;
let pendingSignOut: Promise<void> | undefined;
let sessionRevocationComplete = false;
const CURRENT_USER_CACHE_TTL_MS = 5 * 60_000;

/** In-flight screen reads can discard results after a sign-in or sign-out. */
export function getAuthGeneration() {
  return authGeneration;
}

function resetCurrentUserCache() {
  currentUserCache = undefined;
  currentUserRequest = undefined;
}

async function resetAccountBoundWork() {
  await Promise.all([
    import('./backgroundNearbyPresence')
      .then(module => module.stopBackgroundNearbyPresence())
      .catch(() => undefined),
    import('./postUploadQueue')
      .then(module => module.resetPostUploadQueueForSession())
      .catch(() => undefined),
    import('./appwriteRealtime')
      .then(module => module.disconnectAllAppwriteRealtime())
      .catch(() => undefined),
    import('./conversationWarmCache')
      .then(module => module.clearWarmConversations())
      .catch(() => undefined),
  ]);
}

async function rememberSignedIn(userId?: string) {
  rememberNativeStartupSession(true);
  await AsyncStorage.setItem(REMEMBERED_SESSION_KEY, '1').catch(() => undefined);
  if (userId) await AsyncStorage.setItem(REMEMBERED_USER_ID_KEY, userId).catch(() => undefined);
}

async function forgetSignedIn() {
  rememberNativeStartupSession(false);
  await Promise.all([
    AsyncStorage.removeItem(REMEMBERED_SESSION_KEY).catch(() => undefined),
    AsyncStorage.removeItem(REMEMBERED_USER_ID_KEY).catch(() => undefined),
  ]);
}

export async function hasRememberedSession() {
  const remembered = (await AsyncStorage.getItem(REMEMBERED_SESSION_KEY).catch(() => null)) === '1';
  rememberNativeStartupSession(remembered);
  return remembered;
}

export async function getRememberedUserId() {
  return AsyncStorage.getItem(REMEMBERED_USER_ID_KEY).catch(() => null);
}

/** Local display routing only; never use this as authentication for API calls. */
export async function getLocalNotificationUserId(): Promise<string | undefined> {
  const generation = authGeneration;
  if (localSessionState === 'signed-out') return undefined;
  if (currentUserCache?.generation === generation) return currentUserCache.value.$id;
  const [rememberedSession, rememberedUserId] = await Promise.all([
    AsyncStorage.getItem(REMEMBERED_SESSION_KEY),
    AsyncStorage.getItem(REMEMBERED_USER_ID_KEY),
  ]).catch(() => [null, null]);
  if (generation !== authGeneration) return undefined;
  return rememberedSession === '1' ? rememberedUserId || undefined : undefined;
}

export type AppwriteUser = {
  $id: string;
  name: string;
  email: string;
};

type AppwriteSession = {
  $id: string;
  secret?: string;
};

export async function signInWithEmail(email: string, password: string) {
  // A late DELETE-current response must never clear the next account's cookie.
  await pendingSignOut;
  authGeneration += 1;
  resetCurrentUserCache();
  DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false });
  // Reject app-level user reads until the new session has been verified.
  // Otherwise a background refresh can briefly hydrate the previous cookie's
  // account while an account switch is still in progress.
  localSessionState = 'signed-out';
  await resetAccountBoundWork();
  // A physical device has one active in-app account. Explicitly end the
  // previous account's session before creating a different one, otherwise
  // React Native's cookie store can continue sending the old session.
  if (!sessionRevocationComplete) {
    try {
      await appwriteRequest('/account/sessions/current', { method: 'DELETE', timeoutMs: 5000 });
    } catch {
      // No active session is normal on a fresh install or after logout.
    }
  }
  sessionRevocationComplete = false;
  clearAppwriteSession();
  const session = await appwriteRequest<AppwriteSession>('/account/sessions/email', {
    method: 'POST',
    body: { email: email.trim().toLowerCase(), password },
  });
  // Cloud Appwrite intentionally omits the session secret from client-side
  // responses. In that case React Native keeps the authenticated cookie;
  // only set the explicit header when a secret is actually returned.
  if (session.secret) setAppwriteSession(session.secret);
  try {
    const verifiedUser = await appwriteRequest<AppwriteUser>('/account');
    if (verifiedUser.email.toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error('Appwrite returned a different account session. Please try again.');
    }
    localSessionState = 'signed-in';
    currentUserCache = {
      expiresAt: Date.now() + CURRENT_USER_CACHE_TTL_MS,
      generation: authGeneration,
      value: verifiedUser,
    };
    await rememberSignedIn(verifiedUser.$id);
    DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: true });
  } catch (error) {
    await appwriteRequest('/account/sessions/current', { method: 'DELETE' }).catch(() => undefined);
    clearAppwriteSession();
    localSessionState = 'signed-out';
    await forgetSignedIn();
    throw error;
  }
  return session;
}

export async function createAccountWithEmail({
  name,
  email,
  password,
}: {
  name: string;
  email: string;
  password: string;
}): Promise<AppwriteUser> {
  const user = await appwriteRequest<AppwriteUser>('/account', {
    method: 'POST',
    body: {
    userId: createAppwriteId('user'),
    name: name.trim(),
    email: email.trim().toLowerCase(),
    password,
    },
  });

  await signInWithEmail(email, password);
  return user;
}

export async function requestPasswordRecovery(email: string) {
  return appwriteRequest('/account/recovery', {
    method: 'POST',
    body: {
      email: email.trim().toLowerCase(),
      url: 'roundup://reset-password',
    },
  });
}

export async function completePasswordRecovery({
  password,
  secret,
  userId,
}: {
  password: string;
  secret: string;
  userId: string;
}) {
  return appwriteRequest('/account/recovery', {
    method: 'PUT',
    body: { password, secret, userId },
  });
}

export async function getCurrentAppwriteUser() {
  if (localSessionState === 'signed-out') {
    throw new AppwriteRequestError('Sign in is required.', 401);
  }
  if (localSessionState === 'unknown' && !(await hasRememberedSession())) {
    localSessionState = 'signed-out';
    throw new AppwriteRequestError('Sign in is required.', 401);
  }
  const requestGeneration = authGeneration;
  if (
    currentUserCache?.generation === requestGeneration &&
    currentUserCache.expiresAt > Date.now()
  ) {
    return currentUserCache.value;
  }
  if (currentUserRequest?.generation === requestGeneration) {
    return currentUserRequest.promise;
  }
  const request = appwriteRequest<AppwriteUser>('/account');
  currentUserRequest = { generation: requestGeneration, promise: request };
  try {
    const user = await request;
    if (requestGeneration !== authGeneration) {
      throw new Error('The active account changed while data was loading. Please try again.');
    }
    localSessionState = 'signed-in';
    currentUserCache = {
      expiresAt: Date.now() + CURRENT_USER_CACHE_TTL_MS,
      generation: requestGeneration,
      value: user,
    };
    rememberSignedIn(user.$id).catch(() => undefined);
    return user;
  } catch (error) {
    if (requestGeneration === authGeneration && isAppwriteAuthError(error)) {
      authGeneration += 1;
      clearAppwriteSession();
      resetCurrentUserCache();
      localSessionState = 'signed-out';
      await forgetSignedIn();
      DeviceEventEmitter.emit('roundup:session-expired');
    }
    throw error;
  } finally {
    if (currentUserRequest?.promise === request) currentUserRequest = undefined;
  }
}

export async function signOut() {
  if (pendingSignOut) { await forgetSignedIn(); return; }
  authGeneration += 1;
  resetCurrentUserCache();
  localSessionState = 'signed-out';
  DeviceEventEmitter.emit('roundup:auth-changed', { signedIn: false });
  const localReset = forgetSignedIn();
  const cleanup = (async () => {
    await import('../navigation/navigationRef')
      .then(module => module.setPushNavigationEnabled(false, true))
      .catch(() => undefined);
    await Promise.all([
      resetAccountBoundWork(),
      import('./pushNotifications').then(module => module.removePushTokenForCurrentUser()).catch(() => undefined),
    ]);
    await appwriteRequest('/account/sessions/current', { method: 'DELETE', timeoutMs: 5000 })
      .then(() => { sessionRevocationComplete = true; }).catch(() => undefined);
    await localReset;
    clearAppwriteSession();
    await clearAllOfflineCaches();
  })().catch(() => undefined);
  pendingSignOut = cleanup;
  cleanup.finally(() => { if (pendingSignOut === cleanup) pendingSignOut = undefined; });
  // Local credentials/ownership are removed before returning to Login. Remote
  // revocation and disk cleanup continue, and the next sign-in awaits them.
  await localReset;
}

/**
 * Appwrite client APIs cannot permanently delete a user. This safely blocks
 * the signed-in account and invalidates access. A server Function is required
 * later for an irreversible data purge.
 */
export async function deactivateCurrentAppwriteAccount() {
  await import('./pushNotifications')
    .then(module => module.removePushTokenForCurrentUser());
  await appwriteRequest('/account/status', { method: 'PATCH' });
}
