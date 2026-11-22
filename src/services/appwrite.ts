import ReactNativeBlobUtil from 'react-native-blob-util';
import { appConfig } from '../config/environment';
import { normalizeAppwriteRow } from '../utils/appwriteRow';

const APPWRITE_ENDPOINT = appConfig.appwriteEndpoint;
const APPWRITE_PROJECT_ID = appConfig.appwriteProjectId;

export const APPWRITE_MEDIA_BUCKET_ID = appConfig.appwriteMediaBucketId;

// React Native cookie persistence can retain an old Appwrite session when a
// different user signs in. Keep the newly-created session secret explicitly
// so every authenticated request uses the account selected in the app.
let activeSessionSecret: string | undefined;
let realtimeJwt: { expiresAt: number; value: string } | undefined;
let realtimeJwtInflight: { generation: number; promise: Promise<string> } | undefined;
let sessionGeneration = 0;
const tableReadCache = new Map<string, { expiresAt: number; value: unknown }>();
const tableReadInflight = new Map<string, Promise<unknown>>();
const tableReadGenerations = new Map<string, number>();
let tableReadEpoch = 0;
const TABLE_CACHE_TTL_MS = 45_000;
const APPWRITE_REQUEST_TIMEOUT_MS = 25_000;
const READ_ONLY_FUNCTION_ACTIONS = new Set([
  'authorize_mux_playback',
  'get_account_deletion_request',
  'get_comment_engagement',
  'get_profile_summary',
  'list_hidden_user_ids',
  'list_nearby_posts',
  'list_nearby_users',
  'list_post_likes',
  'list_post_tags',
  'list_social_connections',
  'list_tagged_posts',
  'recommend_content',
  'recommend_people',
  'filter_post_content',
]);

export function setAppwriteSession(secret?: string) {
  activeSessionSecret = secret;
  realtimeJwt = undefined;
  realtimeJwtInflight = undefined;
  sessionGeneration += 1;
  tableReadEpoch += 1;
  tableReadCache.clear();
  tableReadInflight.clear();
  tableReadGenerations.clear();
}

export function clearAppwriteSession() {
  activeSessionSecret = undefined;
  realtimeJwt = undefined;
  realtimeJwtInflight = undefined;
  sessionGeneration += 1;
  tableReadEpoch += 1;
  tableReadCache.clear();
  tableReadInflight.clear();
  tableReadGenerations.clear();
}

/** Session credential for Appwrite's client-side Realtime authentication. */
export function getAppwriteSessionSecret() {
  return activeSessionSecret;
}

/**
 * Cloud Appwrite hides raw session secrets from mobile clients. A short-lived
 * user JWT, created through the already-authenticated REST session, provides
 * the same identity to the Realtime WebSocket without exposing any API key.
 */
export async function getAppwriteRealtimeJwt() {
  if (realtimeJwt && realtimeJwt.expiresAt > Date.now()) return realtimeJwt.value;
  const generation = sessionGeneration;
  if (realtimeJwtInflight?.generation === generation) return realtimeJwtInflight.promise;
  const promise = (async () => {
    const response = await appwriteRequest<{ jwt?: string }>('/account/jwt', { method: 'POST' });
    if (!response.jwt) throw new Error('Could not create realtime authentication token.');
    if (generation !== sessionGeneration) {
      throw new Error('The signed-in account changed while realtime was connecting.');
    }
    // Appwrite JWTs expire after 15 minutes; refresh a minute early.
    realtimeJwt = { value: response.jwt, expiresAt: Date.now() + 14 * 60_000 };
    return response.jwt;
  })();
  realtimeJwtInflight = { generation, promise };
  try {
    return await promise;
  } finally {
    if (realtimeJwtInflight?.promise === promise) realtimeJwtInflight = undefined;
  }
}

export function clearAppwriteReadCache() {
  tableReadEpoch += 1;
  tableReadCache.clear();
  tableReadInflight.clear();
}

function tableIdFromPath(path: string) {
  return path.match(/\/tables\/([^/?]+)\/rows/)?.[1];
}

/** Invalidate one table without evicting unrelated feed/profile responses. */
export function invalidateAppwriteTableReadCache(tableId: string) {
  if (!tableId) return;
  tableReadGenerations.set(tableId, (tableReadGenerations.get(tableId) ?? 0) + 1);
  const marker = `/tables/${tableId}/rows`;
  [...tableReadCache.keys()].forEach(key => {
    if (key.includes(marker)) tableReadCache.delete(key);
  });
  [...tableReadInflight.keys()].forEach(key => {
    if (key.includes(marker)) tableReadInflight.delete(key);
  });
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
};

type AppwriteQuery = { attribute?: string; method: string; values?: unknown[] };

export class AppwriteRequestError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AppwriteRequestError';
    this.status = status;
  }
}

export function isAppwriteAuthError(error: unknown) {
  return error instanceof AppwriteRequestError && error.status === 401;
}

// Appwrite Cloud's REST API currently rejects legacy query strings such as
// `limit(15)`. Its structured query form remains compatible with the SDK.
function toAppwriteQuery(query: string): AppwriteQuery {
  const match = query.match(/^([A-Za-z]+)\((.*)\)$/);
  if (!match) throw new Error(`Unsupported Appwrite query: ${query}`);
  const [, method, rawArguments] = match;
  const args = rawArguments.trim();
  if (!args) return { method };
  if (method === 'cursorAfter' || method === 'cursorBefore') {
    return { method, values: [JSON.parse(args)] };
  }
  if (method === 'select') {
    const selected = JSON.parse(args) as unknown;
    return { method, values: Array.isArray(selected) ? selected : [selected] };
  }
  if (!args.startsWith('"')) return { method, values: [JSON.parse(args)] };

  const attributeEnd = args.indexOf('"', 1);
  if (attributeEnd < 0) throw new Error(`Unsupported Appwrite query: ${query}`);
  const attribute = JSON.parse(args.slice(0, attributeEnd + 1)) as string;
  const remaining = args.slice(attributeEnd + 1).replace(/^\s*,\s*/, '');
  const parsedValues = remaining ? JSON.parse(remaining) : undefined;
  return {
    attribute,
    method,
    ...(remaining ? { values: Array.isArray(parsedValues) ? parsedValues : [parsedValues] } : {}),
  };
}

function serializeTableQueries(path: string): string {
  if (!path.startsWith('/tablesdb/') || !path.includes('?')) return path;
  const [pathname, rawSearch] = path.split('?');
  const params = new URLSearchParams(rawSearch);
  const queries = params.getAll('queries[]');
  if (!queries.length) return path;
  params.delete('queries[]');
  queries.forEach(query => params.append('queries[]', JSON.stringify(toAppwriteQuery(query))));
  return `${pathname}?${params.toString()}`;
}

/**
 * The official React Native SDK currently depends on Expo modules. This app is
 * a bare React Native project, so use Appwrite's public client REST API instead.
 * It sends no secret API key; user sessions are managed by the device cookies.
 */
export async function appwriteRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const requestPath = serializeTableQueries(path);
  const requestTableId = tableIdFromPath(requestPath);
  // An eight-second typing signal must not use the 45-second table cache.
  const canCache = method === 'GET' && requestPath.startsWith('/tablesdb/') && requestTableId !== 'typing_status';
  const requestEpoch = tableReadEpoch;
  const tableGeneration = requestTableId ? (tableReadGenerations.get(requestTableId) ?? 0) : 0;
  const cacheKey = `${requestEpoch}:${tableGeneration}:${requestPath}`;
  const cached = canCache ? tableReadCache.get(cacheKey) : undefined;
  if (cached && cached.expiresAt > Date.now()) return cached.value as T;

  const existingRequest = canCache ? tableReadInflight.get(cacheKey) : undefined;
  if (existingRequest) return existingRequest as Promise<T>;

  const request = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? APPWRITE_REQUEST_TIMEOUT_MS);
    try {
    const response = await fetch(`${APPWRITE_ENDPOINT}${requestPath}`, {
      method,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Appwrite-Project': APPWRITE_PROJECT_ID,
        'X-Appwrite-Response-Format': '1.9.5',
        ...(activeSessionSecret
          ? { 'X-Appwrite-Session': activeSessionSecret }
          : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });

    const text = await response.text();
    let payload: any;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }

    if (!response.ok) {
      if (__DEV__) {
        console.warn('[Appwrite request failed]', {
          method,
          path: requestPath.split('?')[0],
          status: response.status,
          message: payload?.message ?? 'No response message',
        });
      }
      throw new AppwriteRequestError(
        payload?.message ?? `Appwrite request failed (${response.status}).`,
        response.status,
      );
    }

    if (requestPath.startsWith('/tablesdb/')) {
      payload = Array.isArray(payload?.rows)
        ? { ...payload, rows: payload.rows.map(normalizeAppwriteRow) }
        : normalizeAppwriteRow(payload);
    }

    if (
      canCache &&
      requestEpoch === tableReadEpoch &&
      (!requestTableId || tableGeneration === (tableReadGenerations.get(requestTableId) ?? 0))
    ) {
      tableReadCache.set(cacheKey, {
        expiresAt: Date.now() + TABLE_CACHE_TTL_MS,
        value: payload,
      });
    } else if (method !== 'GET' && !requestPath.startsWith('/presences/') &&
               !/^\/functions\/[^/]+\/executions$/.test(requestPath)) {
      // Mutations invalidate both settled and in-flight reads. Incrementing
      // the epoch prevents an older GET from repopulating stale data after
      // this write completes.
      if (requestTableId) invalidateAppwriteTableReadCache(requestTableId);
      else clearAppwriteReadCache();
    }

      return payload as T;
    } catch (error) {
      if (controller.signal.aborted) {
        if (__DEV__) {
          console.warn('[Appwrite request timed out]', {
            method,
            path: requestPath.split('?')[0],
          });
        }
        throw new Error('The server took too long to respond. Please try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  })();

  if (canCache) tableReadInflight.set(cacheKey, request);
  try {
    return await request;
  } finally {
    if (tableReadInflight.get(cacheKey) === request) tableReadInflight.delete(cacheKey);
  }
}

export function createAppwriteId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

export async function executeAppwriteFunction<T>(functionId: string, payload: unknown, options: { timeoutMs?: number } = {}): Promise<T> {
  const action = payload && typeof payload === 'object' && 'action' in payload
    ? String((payload as { action?: unknown }).action || 'unknown')
    : 'unknown';
  const execution = await appwriteRequest<{
    errors?: string;
    responseBody?: string;
    responseStatusCode?: number;
    status?: string;
  }>(
    `/functions/${functionId}/executions`,
    {
      method: 'POST',
      body: { body: JSON.stringify(payload), async: false },
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    },
  );
  // Function executions use POST even for reads. Keep table snapshots warm
  // for those actions; default every unknown action to a write for safety.
  // Invalidate after the execution response, including partial-write failures.
  if (action === 'acknowledge_message_delivery') invalidateAppwriteTableReadCache('messages');
  else if (action === 'update_typing_status') invalidateAppwriteTableReadCache('typing_status');
  else if (action === 'mark_room_messages_read') {
    ['messages', 'message_reads', 'notifications', 'conversations'].forEach(invalidateAppwriteTableReadCache);
  }
  else if (!READ_ONLY_FUNCTION_ACTIONS.has(action)) clearAppwriteReadCache();
  let response: { error?: string } & Record<string, unknown> = {};
  if (execution.responseBody) {
    try {
      response = JSON.parse(execution.responseBody) as typeof response;
    } catch {
      if (execution.status !== 'failed') {
        throw new Error('The server returned an invalid response. Please try again.');
      }
    }
  }
  if (execution.status === 'failed') {
    const message = response.error || execution.errors?.trim() || 'The server function failed. Please try again.';
    if (__DEV__) {
      console.warn('[Appwrite function failed]', {
        action,
        message,
        responseStatusCode: execution.responseStatusCode,
      });
    }
    throw new AppwriteRequestError(message, execution.responseStatusCode ?? 500);
  }
  if (execution.status && execution.status !== 'completed') {
    throw new Error('The server function did not finish. Please try again.');
  }
  if ((execution.responseStatusCode ?? 200) >= 400 || response.error) {
    const responseStatusCode = execution.responseStatusCode ?? 500;
    const rejectionDetails = {
      action,
      message: response.error || execution.errors?.trim() || 'No response error returned',
      responseStatusCode,
    };
    if (__DEV__) {
      // Rate limiting is an expected, recoverable server response. Keeping it
      // out of console.warn prevents React Native's warning overlay from
      // covering the app while still leaving a useful development trace.
      if (responseStatusCode === 429) console.info('[Appwrite function rate limited]', rejectionDetails);
      else console.warn('[Appwrite function rejected]', rejectionDetails);
    }
    throw new AppwriteRequestError(
      response.error || execution.errors?.trim() || 'The server request failed.',
      responseStatusCode,
    );
  }
  return response as T;
}

export async function uploadAppwriteFile(file: {
  allowVideo?: boolean;
  fileSize?: number;
  name?: string;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
  originalPath?: string;
  signal?: AbortSignal;
  type?: string;
  uri: string;
}): Promise<{ $id: string }> {
  const name = file.name || `media-${Date.now()}.jpg`;
  const type = file.type || 'image/jpeg';
  const looksLikeVideo = type.startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp)(?:[?#]|$)/i.test(`${name} ${file.uri}`);
  if (looksLikeVideo && !file.allowVideo) {
    // Videos must use the direct Mux upload flow. This hard guard prevents a
    // future post-routing bug from consuming Appwrite Storage bandwidth.
    throw new Error('Video uploads are handled by Mux, not Appwrite Storage.');
  }
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  if (file.signal?.aborted) controller.abort();
  else file.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const timeout = setTimeout(() => controller.abort(), 5 * 60_000);
  const fileId = createAppwriteId('media');
  const headers = {
    'X-Appwrite-Project': APPWRITE_PROJECT_ID,
    'X-Appwrite-Response-Format': '1.9.5',
    ...(activeSessionSecret ? { 'X-Appwrite-Session': activeSessionSecret } : {}),
  };
  let temporaryPath: string | undefined;
  try {
    const directForm = new FormData();
    directForm.append('fileId', fileId);
    directForm.append('file', { uri: file.uri, name, type } as any);

    // Appwrite accepts direct multipart uploads up to 5 MB. Gallery videos on
    // Android are usually content:// URIs, so cache them to a local path before
    // reading 4 MB Content-Range chunks.
    let localPath = (file.originalPath || file.uri).replace(/^file:\/\//, '');
    let fileSize = 0;
    if (file.uri.startsWith('content://')) {
      // Files picked from Downloads / Instagram are content-provider URIs.
      // Copy through Android's ContentResolver instead of treating the URI as
      // a regular path (which reports a zero size and falls back to a timeout).
      temporaryPath = `${ReactNativeBlobUtil.fs.dirs.CacheDir}/${fileId}-${name}`;
      await ReactNativeBlobUtil.MediaCollection.copyToInternal(file.uri, temporaryPath);
      const stat = await ReactNativeBlobUtil.fs.stat(temporaryPath);
      localPath = stat.path;
      fileSize = stat.size;
    } else {
      try {
        const stat = await ReactNativeBlobUtil.fs.stat(localPath);
        if (stat.size <= 0) throw new Error('Media picker path has no size.');
        localPath = stat.path;
        fileSize = stat.size;
      } catch {
        const cached = await ReactNativeBlobUtil.config({ fileCache: true }).fetch('GET', file.uri);
        temporaryPath = cached.path();
        const stat = await ReactNativeBlobUtil.fs.stat(temporaryPath);
        localPath = stat.path;
        fileSize = stat.size;
      }
    }

    // Appwrite accepts chunks up to 5 MiB. Storage providers reject a
    // non-final multipart part smaller than 5 MB (`EntityTooSmall`), so use
    // the largest 5 MiB-safe size divisible by three for base64 slicing.
    const chunkSize = 5_242_878;
    const requiresChunks = fileSize > 5 * 1024 * 1024 || (file.fileSize || 0) > 5 * 1024 * 1024;
    if (requiresChunks) {
      if (fileSize <= 0) {
        throw new Error('Could not prepare this video for upload. Please select it again.');
      }
      let uploadedFileId: string | undefined;
      let offset = 0;
      await streamBase64FileChunks(localPath, chunkSize, async data => {
        const chunkBytes = Math.min(chunkSize, fileSize - offset);
        if (controller.signal.aborted) throw new Error('Upload cancelled.');
        const chunkUpload = ReactNativeBlobUtil.fetch(
          'POST',
          `${APPWRITE_ENDPOINT}/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files`,
          {
            ...headers,
            'Content-Range': `bytes ${offset}-${offset + chunkBytes - 1}/${fileSize}`,
            ...(uploadedFileId ? { 'X-Appwrite-ID': uploadedFileId } : {}),
            'Content-Type': 'multipart/form-data',
          },
          [
            { name: 'fileId', data: fileId },
            { name: 'file', filename: name, type, data },
          ],
        );
        const cancelChunk = () => { chunkUpload.cancel(); };
        controller.signal.addEventListener('abort', cancelChunk, { once: true });
        const response = await chunkUpload.finally(() => {
          controller.signal.removeEventListener('abort', cancelChunk);
        });
        const text = await response.text();
        let payload: any;
        try {
          payload = text ? JSON.parse(text) : undefined;
        } catch {
          payload = undefined;
        }
        if (response.info().status < 200 || response.info().status >= 300) {
          throw new Error(payload?.message || 'Media upload failed.');
        }
        if (!payload?.$id && !uploadedFileId) {
          throw new Error('The media server returned an invalid upload response.');
        }
        uploadedFileId = payload?.$id || uploadedFileId;
        offset += chunkBytes;
        file.onProgress?.(offset, fileSize);
      });
      if (!uploadedFileId) throw new Error('Media upload failed.');
      return { $id: uploadedFileId };
    }

    const response = await fetch(
      `${APPWRITE_ENDPOINT}/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files`,
      {
        method: 'POST',
        credentials: 'include',
        headers,
        body: directForm,
        signal: controller.signal,
      },
    );
    const text = await response.text();
    let payload: any;
    try {
      payload = text ? JSON.parse(text) : undefined;
    } catch {
      payload = undefined;
    }
    if (!response.ok) {
      throw new Error(payload?.message || 'Media upload failed.');
    }
    if (!payload?.$id) {
      throw new Error('The media server returned an invalid upload response.');
    }
    file.onProgress?.(fileSize || file.fileSize || 1, fileSize || file.fileSize || 1);
    return payload as { $id: string };
  } catch (error) {
    // A failed multipart upload can leave an unusable partial file behind.
    // Clean it up so retrying does not fill the bucket with duplicates.
    await deleteAppwriteFile(fileId).catch(() => undefined);
    if (controller.signal.aborted) {
      throw new Error('Upload timed out. Check your connection and try a smaller file.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    file.signal?.removeEventListener('abort', abortFromCaller);
    if (temporaryPath) {
      ReactNativeBlobUtil.fs.unlink(temporaryPath).catch(() => undefined);
    }
  }
}

/**
 * Reads a local file in native-streamed base64 chunks. Loading a whole 50 MB
 * video with `readFile(..., 'base64')` blocks React Native's JS thread and can
 * make the app appear frozen while also using more than 65 MB of memory.
 */
function streamBase64FileChunks(
  path: string,
  chunkSize: number,
  onChunk: (chunk: string) => Promise<void>,
): Promise<void> {
  return new Promise(async (resolve, reject) => {
    try {
      const stream = await ReactNativeBlobUtil.fs.readStream(path, 'base64', chunkSize, 10);
      let uploadChain = Promise.resolve();
      let ended = false;
      const fail = (error: unknown) => {
        if (ended) return;
        ended = true;
        reject(error);
      };
      stream.onData(chunk => {
        if (typeof chunk !== 'string') {
          fail(new Error('Could not read media upload chunk.'));
          return;
        }
        uploadChain = uploadChain.then(() => onChunk(chunk));
        uploadChain.catch(fail);
      });
      stream.onError(fail);
      stream.onEnd(() => {
        uploadChain.then(() => {
          if (!ended) {
            ended = true;
            resolve();
          }
        }).catch(fail);
      });
      stream.open();
    } catch (error) {
      reject(error);
    }
  });
}

export async function deleteAppwriteFile(fileId: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), APPWRITE_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(
      `${APPWRITE_ENDPOINT}/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files/${fileId}`,
      {
        method: 'DELETE',
        credentials: 'include',
        headers: {
          'X-Appwrite-Project': APPWRITE_PROJECT_ID,
          'X-Appwrite-Response-Format': '1.9.5',
          ...(activeSessionSecret ? { 'X-Appwrite-Session': activeSessionSecret } : {}),
        },
        signal: controller.signal,
      },
    );
    if (!response.ok && response.status !== 404) {
      throw new Error('Could not remove incomplete media upload.');
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error('Timed out while removing incomplete media.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function getAppwriteFileViewUrl(fileId: string): string {
  return `${APPWRITE_ENDPOINT}/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files/${fileId}/view?project=${APPWRITE_PROJECT_ID}`;
}

/** Returns an ID only for a file URL issued by this app's configured bucket. */
export function getAppwriteFileIdFromViewUrl(url?: string): string | undefined {
  if (!url) return undefined;
  const prefix = `${APPWRITE_ENDPOINT}/storage/buckets/${APPWRITE_MEDIA_BUCKET_ID}/files/`;
  if (!url.startsWith(prefix)) return undefined;
  const encodedId = url.slice(prefix.length).split('/')[0];
  if (!encodedId) return undefined;
  try {
    return decodeURIComponent(encodedId);
  } catch {
    return undefined;
  }
}
