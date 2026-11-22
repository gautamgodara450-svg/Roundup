import { executeAppwriteFunction } from './appwrite';
import { appConfig } from '../config/environment';

const MESSAGE_FUNCTION_ID = appConfig.appwriteMessageFunctionId;

export type ReportTargetType = 'user' | 'post' | 'comment' | 'message';

export async function submitReport({
  targetId,
  targetType,
  reason,
}: {
  targetId: string;
  targetType: ReportTargetType;
  reason: string;
}) {
  if (!targetId || !reason.trim()) throw new Error('A report target and reason are required.');
  await executeAppwriteFunction(MESSAGE_FUNCTION_ID, {
    action: 'submit_report',
    targetId,
    targetType,
    reason: reason.trim(),
  });
}
