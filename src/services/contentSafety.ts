import { DeviceEventEmitter } from 'react-native';
import { appwriteRequest, clearAppwriteReadCache, executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';

export const CONTENT_PREFERENCES_CHANGED = 'roundup:content-preferences-changed';
export async function getShowMatureContent(): Promise<boolean> {
  const generation = getAuthGeneration();
  const prefs = await appwriteRequest<{ roundupSafety?: { showMatureContent?: boolean } }>('/account/prefs');
  if (generation !== getAuthGeneration()) throw new Error('Account changed while reading content preferences.');
  return prefs.roundupSafety?.showMatureContent === true;
}

export async function saveShowMatureContent(value: boolean): Promise<void> {
  const generation = getAuthGeneration();
  const result = await executeAppwriteFunction<{ showMatureContent?: boolean }>(appConfig.appwriteMessageFunctionId, {
    action: 'update_content_preferences', showMatureContent: value,
  });
  if (generation !== getAuthGeneration()) throw new Error('Account changed while saving content preferences.');
  if (result.showMatureContent !== value) throw new Error('Content preference could not be saved.');
  clearAppwriteReadCache();
  const { clearOfflineCache } = await import('./offlineCache');
  await Promise.all(['feed', 'feed-v2', 'feed-following-v1', 'vids', 'vids-v2'].map(clearOfflineCache));
  DeviceEventEmitter.emit(CONTENT_PREFERENCES_CHANGED);
}

export async function filterVisiblePosts<T extends { $id: string }>(rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const generation = getAuthGeneration();
  await getCurrentAppwriteUser();
  const allowed = new Set<string>();
  for (let offset = 0; offset < rows.length; offset += 100) {
    const result = await executeAppwriteFunction<{ allowedPostIds?: string[] }>(appConfig.appwriteMessageFunctionId, {
      action: 'filter_post_content', postIds: rows.slice(offset, offset + 100).map(row => row.$id),
    });
    if (!Array.isArray(result.allowedPostIds)) throw new Error('Content visibility could not be verified.');
    result.allowedPostIds.forEach(id => allowed.add(id));
  }
  if (generation !== getAuthGeneration()) throw new Error('Account changed while checking content visibility.');
  return rows.filter(row => allowed.has(row.$id));
}
