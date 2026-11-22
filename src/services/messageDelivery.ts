import { executeAppwriteFunction } from './appwrite';
import { getAuthGeneration, getCurrentAppwriteUser } from './appwriteAuth';
import { appConfig } from '../config/environment';

const acknowledged = new Set<string>();
const pending = new Set<string>();

/** Receipt is written only from an authenticated recipient client, never the sender. */
export async function acknowledgeMessageDelivery(messageIds: string[], expectedOwner?: string): Promise<void> {
  const generation = getAuthGeneration();
  const user = await getCurrentAppwriteUser();
  if (generation !== getAuthGeneration() || (expectedOwner && user.$id !== expectedOwner)) return;
  const key = (id: string) => `${generation}:${user.$id}:${id}`;
  const ids = [...new Set(messageIds.filter(id => /^[A-Za-z0-9_.-]{1,36}$/.test(id) && !id.startsWith('local-')))]
    .filter(id => !acknowledged.has(key(id)) && !pending.has(key(id))).slice(0, 100);
  if (!ids.length) return;
  ids.forEach(id => pending.add(key(id)));
  try {
    const result = await executeAppwriteFunction<{ acknowledgedIds: string[] }>(appConfig.appwriteMessageFunctionId, {
      action: 'acknowledge_message_delivery', messageIds: ids,
    });
    if (generation !== getAuthGeneration()) return;
    for (const id of result.acknowledgedIds || []) if (ids.includes(id)) acknowledged.add(key(id));
    while (acknowledged.size > 1000) acknowledged.delete(acknowledged.values().next().value!);
  } finally { ids.forEach(id => pending.delete(key(id))); }
}

export async function acknowledgePushDelivery(data?: Record<string, unknown>): Promise<void> {
  if (data?.type !== 'message' || typeof data.messageId !== 'string' || !data.messageId || typeof data.recipientId !== 'string') return;
  // The server validates room membership and rejects sender/self receipts.
  await acknowledgeMessageDelivery([data.messageId], data.recipientId).catch(() => undefined);
}
