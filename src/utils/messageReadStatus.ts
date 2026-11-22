/** A room-level read cursor covers older outgoing messages even when individual receipts are delayed. */
export function isSentMessageSeen(
  senderId: string,
  currentUserId: string,
  messageId: string,
  createdAt: string | undefined,
  recipientReadAt: string | undefined,
  receiptIds: ReadonlySet<string>,
): boolean {
  if (senderId !== currentUserId) return false;
  if (receiptIds.has(messageId)) return true;
  const sentTime = Date.parse(createdAt || '');
  const readTime = Date.parse(recipientReadAt || '');
  return Number.isFinite(sentTime) && Number.isFinite(readTime) && sentTime <= readTime;
}
