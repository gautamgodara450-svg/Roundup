import { appwriteRequest } from './appwrite';
import { getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';

export type SelectedPlace = {
  address: string;
  id: string;
  name: string;
};

/** Display labels are user-written, never a Places/GPS result. */
export function normalizeLocationName(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function displayLocation(name: string): SelectedPlace {
  const normalized = normalizeLocationName(name);
  return { id: normalized.toLocaleLowerCase(), name: normalized, address: '' };
}

/** Reuse names from this account's posts without exposing another user's labels. */
export async function listSavedLocationNames(): Promise<string[]> {
  const user = await getCurrentAppwriteUser();
  const params = new URLSearchParams({ total: 'false' });
  params.append('queries[]', `equal("authorId",${JSON.stringify([user.$id])})`);
  params.append('queries[]', 'orderDesc("$createdAt")');
  params.append('queries[]', 'limit(100)');
  params.append('queries[]', 'select(["locationName"])');
  const result = await appwriteRequest<{ rows?: Array<{ locationName?: string }> }>(
    `/tablesdb/${appConfig.appwriteDatabaseId}/tables/posts/rows?${params.toString()}`,
  );
  const names = new Map<string, string>();
  for (const row of result.rows ?? []) {
    const name = normalizeLocationName(row.locationName || '');
    if (name && !names.has(name.toLocaleLowerCase())) names.set(name.toLocaleLowerCase(), name);
  }
  return [...names.values()].slice(0, 30);
}
