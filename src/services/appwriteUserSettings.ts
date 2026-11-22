import { AppwriteRequestError, appwriteRequest, executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const SETTINGS_TABLE_ID = 'user_settings';
const SETTINGS_FUNCTION_ID = appConfig.appwriteMessageFunctionId;

export type UserSettings = {
  privateAccount: boolean;
  showOnlineStatus: boolean;
  allowMessages: boolean;
  showLocation: boolean;
  showActivity: boolean;
  pushNotifications: boolean;
  messageNotifications: boolean;
  likeNotifications: boolean;
  commentNotifications: boolean;
  mentionNotifications: boolean;
  nearbyNotifications: boolean;
  followNotifications: boolean;
  postNotifications: boolean;
  soundVibration: boolean;
};

export const DEFAULT_USER_SETTINGS: UserSettings = {
  privateAccount: false,
  showOnlineStatus: true,
  allowMessages: true,
  showLocation: false,
  showActivity: true,
  pushNotifications: true,
  messageNotifications: true,
  likeNotifications: true,
  commentNotifications: true,
  mentionNotifications: true,
  nearbyNotifications: true,
  followNotifications: true,
  postNotifications: true,
  soundVibration: true,
};

type SettingsRow = Partial<UserSettings> & { $id: string; userId: string };

function toSettings(row?: Partial<SettingsRow>): UserSettings {
  return {
    ...DEFAULT_USER_SETTINGS,
    ...Object.fromEntries(
      Object.keys(DEFAULT_USER_SETTINGS)
        .filter(key => typeof row?.[key as keyof UserSettings] === 'boolean')
        .map(key => [key, row?.[key as keyof UserSettings]]),
    ),
    commentNotifications: typeof row?.commentNotifications === 'boolean' ? row.commentNotifications : row?.likeNotifications ?? true,
    mentionNotifications: typeof row?.mentionNotifications === 'boolean' ? row.mentionNotifications : row?.likeNotifications ?? true,
  } as UserSettings;
}

export async function getUserSettings(): Promise<UserSettings> {
  const generation = getAuthGeneration();
  const user = await getCurrentAppwriteUser();
  if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
  try {
    const row = await appwriteRequest<SettingsRow>(
      `/tablesdb/${DATABASE_ID}/tables/${SETTINGS_TABLE_ID}/rows/${user.$id}`,
    );
    if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
    return toSettings(row);
  } catch (error) {
    if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
    if (error instanceof AppwriteRequestError && error.status === 404) {
      return DEFAULT_USER_SETTINGS;
    }
    throw error;
  }
}

/** Returns undefined until a user has saved settings at least once. */
export async function getStoredUserSettings(): Promise<UserSettings | undefined> {
  const generation = getAuthGeneration();
  const user = await getCurrentAppwriteUser();
  if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
  try {
    const row = await appwriteRequest<SettingsRow>(
      `/tablesdb/${DATABASE_ID}/tables/${SETTINGS_TABLE_ID}/rows/${user.$id}`,
    );
    if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
    return toSettings(row);
  } catch (error) {
    if (generation !== getAuthGeneration()) throw new Error('Account changed while loading settings.');
    if (error instanceof AppwriteRequestError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}

export async function saveUserSettings(changes: Partial<UserSettings>): Promise<UserSettings> {
  if (changes.showLocation === false) {
    // Stop GPS and invalidate queued samples before the remote Hide write.
    await import('./backgroundNearbyPresence').then(module => module.disableBackgroundNearbyPresence());
  }
  const result = await executeAppwriteFunction<{ settings: UserSettings }>(SETTINGS_FUNCTION_ID, {
    action: 'update_user_settings',
    changes,
  });
  if (!result?.settings || Object.entries(changes).some(([key, value]) => result.settings[key as keyof UserSettings] !== value)) {
    throw new Error('Settings update could not be confirmed. Please try again.');
  }
  return result.settings;
}
