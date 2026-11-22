export const isDeletedAccountId = (userId: string | null | undefined): boolean =>
  /^deleted_[a-f0-9]{27}$/.test(userId || '');

export const deletedAccountName = (userId: string | null | undefined, fallback: string): string =>
  isDeletedAccountId(userId) ? 'Deleted account' : fallback;
