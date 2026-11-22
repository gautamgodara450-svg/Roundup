import { appConfig } from '../config/environment';
import { executeAppwriteFunction } from './appwrite';

export type AccountDeletionRequest = {
  requested: boolean;
  requestId?: string;
  status?: string;
};

/** Returns the signed-in account's own request; the Function derives its ID. */
export async function getAccountDeletionRequest() {
  const result = await executeAppwriteFunction<AccountDeletionRequest>(appConfig.appwriteMessageFunctionId, {
    action: 'get_account_deletion_request',
  });
  if (typeof result?.requested !== 'boolean' || (result.requested && (typeof result.requestId !== 'string' || !result.requestId.trim()))) {
    throw new Error('Could not verify the account deletion request.');
  }
  return result;
}

/** Idempotent: repeated taps return the same private request row. */
export async function requestAccountDeletion() {
  const result = await executeAppwriteFunction<AccountDeletionRequest>(appConfig.appwriteMessageFunctionId, {
    action: 'request_account_deletion',
  });
  if (result?.requested !== true || typeof result.requestId !== 'string' || !result.requestId.trim()) {
    throw new Error('Account deletion request could not be confirmed. Please try again.');
  }
  return result;
}

/** Starts automatic cleanup of the authenticated account, never another user. */
export async function deleteCurrentAccount() {
  const result = await executeAppwriteFunction<AccountDeletionRequest & { deleting?: boolean }>(appConfig.appwriteMessageFunctionId, {
    action: 'delete_account', confirmDeletion: true,
  });
  if (result?.deleting !== true || !result.requestId || !['queued', 'processing'].includes(result.status || '')) {
    throw new Error('Account deletion could not be started. Please try again.');
  }
  return result;
}
