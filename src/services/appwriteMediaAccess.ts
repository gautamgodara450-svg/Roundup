import AsyncStorage from '@react-native-async-storage/async-storage';

import { appConfig } from '../config/environment';
import { executeAppwriteFunction } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';

const FUNCTION_ID = appConfig.appwriteMessageFunctionId;
const MEDIA_ACCESS_MIGRATION_VERSION = 'v1';
let migrationInFlight: Promise<void> | undefined;

/**
 * Migrates legacy uploads to file-level audience permissions once per account.
 * Failure is intentionally retryable on the next authenticated app launch.
 */
export async function syncOwnedMediaAccessOnce(): Promise<void> {
  if (migrationInFlight) return migrationInFlight;
  migrationInFlight = (async () => {
    const user = await getCurrentAppwriteUser();
    const marker = `@roundup/media-access/${MEDIA_ACCESS_MIGRATION_VERSION}/${user.$id}`;
    if (await AsyncStorage.getItem(marker).catch(() => null)) return;
    await executeAppwriteFunction<{ updated?: number }>(FUNCTION_ID, {
      action: 'sync_owned_media_access',
    });
    await AsyncStorage.setItem(marker, new Date().toISOString());
  })().finally(() => {
    migrationInFlight = undefined;
  });
  return migrationInFlight;
}
