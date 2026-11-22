import { executeAppwriteFunction } from './appwrite';
import { appConfig } from '../config/environment';

export type SupportRequestCategory = 'bug' | 'contact' | 'feature';

export async function createSupportRequest({
  category,
  message,
  subject,
}: {
  category: SupportRequestCategory;
  message: string;
  subject: string;
}) {
  const cleanSubject = subject.trim();
  const cleanMessage = message.trim();
  if (cleanSubject.length < 3 || cleanSubject.length > 100) {
    throw new Error('Subject must be between 3 and 100 characters.');
  }
  if (cleanMessage.length < 10 || cleanMessage.length > 2000) {
    throw new Error('Message must be between 10 and 2000 characters.');
  }
  const result = await executeAppwriteFunction<{ requestId?: string; submitted?: boolean }>(
    appConfig.appwriteMessageFunctionId,
    { action: 'create_support_request', category, message: cleanMessage, subject: cleanSubject },
  );
  if (result?.submitted !== true || typeof result.requestId !== 'string' || !result.requestId.trim()) {
    throw new Error('Support request could not be confirmed. Please try again.');
  }
  return { requestId: result.requestId, submitted: true };
}
