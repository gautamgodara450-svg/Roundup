import { executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';
import type { PostRow } from './appwriteContent';
import type { AppwriteProfileRow } from './appwriteSocial';

export class RecommendationsNotDeployedError extends Error {}

async function request<T>(action: 'recommend_content' | 'recommend_people', surface: string, cursor?: string) {
  const generation = getAuthGeneration();
  const user = await getCurrentAppwriteUser();
  const result = await executeAppwriteFunction<{ items?: T[]; nextCursor?: string; rankingVersion?: string }>(
    appConfig.appwriteMessageFunctionId, { action, surface, cursor },
  );
  if (generation !== getAuthGeneration() || user.$id !== (await getCurrentAppwriteUser()).$id) {
    throw new Error('Account changed while loading recommendations.');
  }
  if (!Array.isArray(result.items) || result.rankingVersion !== 'hybrid-topics-v1') {
    throw new RecommendationsNotDeployedError('Recommendation backend needs deployment.');
  }
  return { rows: result.items, nextCursor: result.nextCursor || undefined };
}

export const listRecommendedPosts = (surface: 'home' | 'discover' | 'vids', cursor?: string) =>
  request<PostRow>('recommend_content', surface, cursor);
export const listRecommendedPeople = (cursor?: string) =>
  request<AppwriteProfileRow>('recommend_people', 'people', cursor);
