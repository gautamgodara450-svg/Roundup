import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, AppState, Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import Geolocation from 'react-native-geolocation-service';
import { AppwriteRequestError, createAppwriteId, executeAppwriteFunction, isAppwriteAuthError } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser, getRememberedUserId } from './appwriteAuth';
import { getStoredUserSettings } from './appwriteUserSettings';
import { requestForegroundLocationPermission } from './nearby';
import { appConfig } from '../config/environment';

type NativeTracker = {
  startPeriodic?: (ownerId: string, sessionId: string) => Promise<boolean>;
  stopLegacy?: () => Promise<void>;
  stop(): Promise<void>;
  isSessionActive(ownerId: string, sessionId: string): Promise<boolean>;
};
type LocationUpdate = {
  ownerId: string; sessionId: string;
  latitude: number; longitude: number; accuracy: number; sampledAt: number;
};
const native = NativeModules.RoundupNearbyLocation as NativeTracker | undefined;
const consentKey = (owner: string) => `roundup:nearby-periodic-consent:${owner}`;
let iosWatch: number | undefined;
let iosOwner = '';
let iosSession = '';
let iosLastUploadAt = 0;
let androidOwner = '';
let androidSession = '';
let lifecycleGeneration = 0;
let pending: LocationUpdate | undefined;
let draining: Promise<void> | undefined;
let starting: Promise<boolean> | undefined;

async function isActive(update: LocationUpdate) {
  if (Platform.OS === 'android') return native?.isSessionActive(update.ownerId, update.sessionId) ?? false;
  return iosWatch !== undefined && iosOwner === update.ownerId && iosSession === update.sessionId;
}

/** Fresh samples only. Never replay a disk queue after a person has moved or hidden. */
export function validNearbyLocationSample(update: Pick<LocationUpdate, 'latitude' | 'longitude' | 'accuracy' | 'sampledAt'>, now = Date.now()) {
  return Number.isFinite(update.latitude) && Math.abs(update.latitude) <= 90 &&
    Number.isFinite(update.longitude) && Math.abs(update.longitude) <= 180 &&
    Number.isFinite(update.accuracy) && update.accuracy > 0 && update.accuracy <= 50 &&
    Number.isFinite(update.sampledAt) && now - update.sampledAt >= -5_000 && now - update.sampledAt <= 90_000;
}

/** Called by Android Headless JS, or the iOS Core Location watch. */
export async function handleBackgroundNearbyLocation(update: LocationUpdate): Promise<void> {
  if (!validNearbyLocationSample(update) || !(await isActive(update))) return;
  pending = update; // Coalesce provider fixes: latest fix wins, no unbounded upload queue.
  if (draining) return draining;
  draining = (async () => {
    while (pending) {
      const sample = pending;
      pending = undefined;
      const generation = getAuthGeneration();
      if (!validNearbyLocationSample(sample) || !(await isActive(sample))) continue;
      if (await getRememberedUserId() !== sample.ownerId) continue;
      try {
        const user = await getCurrentAppwriteUser();
        if (user.$id !== sample.ownerId || !(await isActive(sample)) || generation !== getAuthGeneration()) continue;
        // Server checks authenticated owner + Show on every background write.
        await executeAppwriteFunction(appConfig.appwriteMessageFunctionId, {
          action: 'update_nearby_presence', background: true,
          expectedUserId: sample.ownerId,
          latitude: sample.latitude, longitude: sample.longitude,
          accuracy: sample.accuracy, sampledAt: sample.sampledAt,
        }, { timeoutMs: 15_000 });
      } catch (error) {
        if ((isAppwriteAuthError(error) || (error instanceof AppwriteRequestError && error.status === 403)) &&
            await isActive(sample)) await stopBackgroundNearbyPresence();
        // Offline: discard this sample. A new GPS fix retries, never stale replay.
      }
    }
  })().finally(() => { draining = undefined; });
  return draining;
}

export async function stopBackgroundNearbyPresence(): Promise<void> {
  lifecycleGeneration += 1;
  pending = undefined;
  if (iosWatch !== undefined) Geolocation.clearWatch(iosWatch);
  iosWatch = undefined;
  iosOwner = '';
  iosSession = '';
  androidOwner = '';
  androidSession = '';
  await native?.stop();
}

/** One-way migration without cancelling this version's already scheduled jobs. */
export async function stopLegacyNearbyPresence(): Promise<void> {
  if (native?.stopLegacy) await native.stopLegacy();
  else if (!native?.startPeriodic) await stopBackgroundNearbyPresence();
}

/** Never opens a permission dialog during background execution or automatic startup. */
export function startBackgroundNearbyPresence(requestConsent = false): Promise<boolean> {
  // A silent startup check must not swallow a later explicit consent request.
  if (starting) return requestConsent ? starting.then(() => startBackgroundNearbyPresence(true)) : starting;
  starting = start(requestConsent).finally(() => { starting = undefined; });
  return starting;
}

async function start(requestConsent: boolean): Promise<boolean> {
  // An older installed binary must never fall back to the notification FGS.
  if (AppState.currentState !== 'active' || (Platform.OS === 'android' && !native?.startPeriodic)) return false;
  const generation = lifecycleGeneration;
  const authGeneration = getAuthGeneration();
  const owner = await getRememberedUserId();
  if (!owner || !(await getStoredUserSettings())?.showLocation) {
    await stopBackgroundNearbyPresence();
    return false;
  }
  let consent = await AsyncStorage.getItem(consentKey(owner));
  if (consent !== 'yes') {
    if (!requestConsent || consent === 'no') return false;
    const approved = await new Promise<boolean>(resolve => Alert.alert(
      'Stay visible nearby?',
      'Allow Roundup to occasionally access your location when the app is closed so people nearby can find your profile. There is no ongoing tracking notification. Updates are controlled by your phone and may be delayed; this is not continuous live tracking. Hide or logging out stops sharing. Your phone may still show location privacy indicators.',
      [{ text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Enable', onPress: () => resolve(true) }],
      { cancelable: true, onDismiss: () => resolve(false) },
    ));
    if (generation !== lifecycleGeneration || authGeneration !== getAuthGeneration() ||
        await getRememberedUserId() !== owner) return false;
    consent = approved ? 'yes' : 'no';
    await AsyncStorage.setItem(consentKey(owner), consent);
    if (!approved) return false;
  }
  if (Platform.OS === 'android') {
    if (!(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION))) {
      if (!requestConsent || !(await requestForegroundLocationPermission())) return false;
      if (!(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION))) return false;
    }
    if (Number(Platform.Version) >= 29 &&
        !(await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION))) {
      if (!requestConsent) return false;
      if (Number(Platform.Version) === 29) {
        if (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION) !== PermissionsAndroid.RESULTS.GRANTED) return false;
      } else {
        Alert.alert('Allow background location',
          'In your phone settings, open Permissions → Location and choose “Allow all the time”. You can keep using Nearby without this; background updates will remain off.',
          [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => { Linking.openSettings().catch(() => undefined); } }]);
        return false;
      }
    }
  } else if (Platform.OS === 'ios') {
    // Never raise an Always-location permission dialog during automatic resume.
    if (!requestConsent && iosWatch === undefined) return false;
    if (requestConsent && await Geolocation.requestAuthorization('always') !== 'granted') return false;
  }
  if (generation !== lifecycleGeneration || authGeneration !== getAuthGeneration() ||
      AppState.currentState !== 'active' || await getRememberedUserId() !== owner ||
      !(await getStoredUserSettings())?.showLocation) return false;
  if (generation !== lifecycleGeneration || authGeneration !== getAuthGeneration() || AppState.currentState !== 'active') return false;
  const sessionId = createAppwriteId('nearby');
  if (Platform.OS === 'android') {
    if (owner === androidOwner && await native!.isSessionActive(owner, androidSession)) return true;
    const started = await native!.startPeriodic!(owner, sessionId);
    if (generation !== lifecycleGeneration || authGeneration !== getAuthGeneration() || await getRememberedUserId() !== owner) {
      await stopBackgroundNearbyPresence();
      return false;
    }
    if (started) {
      androidOwner = owner;
      androidSession = sessionId;
    }
    return started;
  }
  if (Platform.OS !== 'ios') return false;
  if (iosOwner === owner && iosWatch !== undefined) return true;
  if (iosWatch !== undefined) Geolocation.clearWatch(iosWatch);
  iosOwner = owner;
  iosSession = sessionId;
  iosLastUploadAt = 0;
  iosWatch = Geolocation.watchPosition(position => {
    if (Date.now() - iosLastUploadAt < 2 * 60_000) return;
    iosLastUploadAt = Date.now();
    handleBackgroundNearbyLocation({ ownerId: owner, sessionId,
      latitude: position.coords.latitude, longitude: position.coords.longitude,
      accuracy: position.coords.accuracy, sampledAt: position.timestamp }).catch(() => undefined);
  }, () => { /* Keep last-known data labelled; never fabricate a fresh position. */ }, {
    enableHighAccuracy: true, distanceFilter: 100, useSignificantChanges: true,
    showsBackgroundLocationIndicator: true,
  });
  return true;
}

/** Explicit Hide revokes local background consent, including future queued samples. */
export async function disableBackgroundNearbyPresence() {
  await stopBackgroundNearbyPresence();
  const owner = await getRememberedUserId();
  if (owner) await AsyncStorage.removeItem(consentKey(owner));
}
