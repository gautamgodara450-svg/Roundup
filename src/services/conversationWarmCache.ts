import { getAuthGeneration } from './appwriteAuth';

type WarmConversation<T> = {
  roomId: string;
  messages: T[];
  nextCursor?: string;
  savedAt?: number;
};

const MAX_CONVERSATIONS = 12;
const MAX_AGE_MS = 2 * 60_000;
const warmConversations = new Map<string, WarmConversation<unknown>>();
const cacheKey = (ownerId: string, recipientId: string) =>
  `receipts-v2:${getAuthGeneration()}:${ownerId}:${recipientId}`;

/** Session-only cache: private messages never enter the persistent feed cache. */
export function readWarmConversation<T>(ownerId: string, recipientId: string): WarmConversation<T> | undefined {
  if (!ownerId || !recipientId) return undefined;
  const entry = warmConversations.get(cacheKey(ownerId, recipientId));
  if (entry?.savedAt && Date.now() - entry.savedAt > MAX_AGE_MS) {
    warmConversations.delete(cacheKey(ownerId, recipientId));
    return undefined;
  }
  return entry ? { ...entry, messages: [...entry.messages] as T[] } : undefined;
}

export function rememberWarmConversation<T>(ownerId: string, recipientId: string, value: WarmConversation<T>): void {
  if (!ownerId || !recipientId || !value.roomId) return;
  const key = cacheKey(ownerId, recipientId);
  warmConversations.delete(key);
  warmConversations.set(key, { ...value, messages: [...value.messages], savedAt: Date.now() });
  if (warmConversations.size > MAX_CONVERSATIONS) {
    warmConversations.delete(warmConversations.keys().next().value!);
  }
}

export function forgetWarmConversation(ownerId: string, recipientId: string): void {
  if (ownerId && recipientId) warmConversations.delete(cacheKey(ownerId, recipientId));
}

export function clearWarmConversations(): void {
  warmConversations.clear();
}
