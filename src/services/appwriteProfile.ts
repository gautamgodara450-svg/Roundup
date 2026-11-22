import { appwriteRequest, executeAppwriteFunction } from './appwrite';
import { appConfig } from '../config/environment';

const DATABASE_ID = appConfig.appwriteDatabaseId;
const PROFILES_TABLE_ID = 'profiles';
const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;

export async function isUsernameAvailable(username: string, currentUserId?: string) {
  const normalized = username.trim().toLowerCase();
  const params = new URLSearchParams({ total: 'false' });
  params.append('queries[]', `equal("username",${JSON.stringify([normalized])})`);
  params.append('queries[]', 'limit(1)');
  try {
    const result = await appwriteRequest<{ rows?: Array<{ $id: string }> }>(
      `/tablesdb/${DATABASE_ID}/tables/${PROFILES_TABLE_ID}/rows?${params.toString()}`,
    );
    return !(result.rows?.some(row => row.$id !== currentUserId));
  } catch {
    // Do not report a false "available" result if the lookup itself fails.
    throw new Error('Unable to verify this username. Please try again.');
  }
}

export async function createAppwriteProfile({
  userId: _userId,
  name,
  username,
}: {
  userId: string;
  name: string;
  username: string;
}) {
  return executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'upsert_profile',
    name: name.trim(),
    username: username.trim().toLowerCase(),
    bio: '',
    avatarUrl: '',
  });
}
