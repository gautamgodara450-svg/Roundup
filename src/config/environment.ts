import {
  APPWRITE_DATABASE_ID,
  APPWRITE_ENDPOINT,
  APPWRITE_MEDIA_BUCKET_ID,
  APPWRITE_MESSAGE_FUNCTION_ID,
  APPWRITE_PROJECT_ID,
} from '@env';

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing required public app configuration: ${name}`);
  return value;
}

// Values here are identifiers only. Private API keys belong exclusively in an
// Appwrite Function's environment variables, never in the mobile bundle.
export const appConfig = {
  appwriteDatabaseId: required('APPWRITE_DATABASE_ID', APPWRITE_DATABASE_ID),
  appwriteEndpoint: required('APPWRITE_ENDPOINT', APPWRITE_ENDPOINT),
  appwriteMediaBucketId: required('APPWRITE_MEDIA_BUCKET_ID', APPWRITE_MEDIA_BUCKET_ID),
  appwriteMessageFunctionId: required('APPWRITE_MESSAGE_FUNCTION_ID', APPWRITE_MESSAGE_FUNCTION_ID),
  appwriteProjectId: required('APPWRITE_PROJECT_ID', APPWRITE_PROJECT_ID),
} as const;
