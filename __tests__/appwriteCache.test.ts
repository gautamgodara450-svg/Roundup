jest.mock('../src/config/environment', () => ({
  appConfig: {
    appwriteDatabaseId: 'roundup',
    appwriteEndpoint: 'https://example.test/v1',
    appwriteMediaBucketId: 'media',
    appwriteProjectId: 'project',
  },
}));

import { appwriteRequest, clearAppwriteReadCache, executeAppwriteFunction } from '../src/services/appwrite';

const response = (payload: unknown) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(payload),
});

describe('Appwrite table read cache', () => {
  it('never serves a cached typing status after another user starts typing', async () => {
    globalThis.fetch = jest.fn()
      .mockResolvedValueOnce(response({ rows: [] }))
      .mockResolvedValueOnce(response({ rows: [{ $id: 'typing', updatedAt: new Date().toISOString() }] })) as unknown as typeof fetch;
    const path = '/tablesdb/roundup/tables/typing_status/rows';
    await expect(appwriteRequest(path)).resolves.toEqual({ rows: [] });
    await expect(appwriteRequest(path)).resolves.toEqual({ rows: [expect.objectContaining({ $id: 'typing' })] });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
  afterEach(() => {
    clearAppwriteReadCache();
    jest.restoreAllMocks();
  });

  it('deduplicates identical reads that are already in flight', async () => {
    globalThis.fetch = jest.fn(async () => response({ rows: [{ $id: 'post-1' }] })) as unknown as typeof fetch;

    const path = '/tablesdb/roundup/tables/posts/rows';
    const [first, second] = await Promise.all([
      appwriteRequest(path),
      appwriteRequest(path),
    ]);

    expect(first).toEqual(second);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not let an old in-flight read repopulate an invalidated cache', async () => {
    let finishFirst: ((value: ReturnType<typeof response>) => void) | undefined;
    globalThis.fetch = jest.fn()
      .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
      .mockResolvedValueOnce(response({ rows: [{ $id: 'fresh' }] })) as unknown as typeof fetch;

    const path = '/tablesdb/roundup/tables/posts/rows';
    const oldRequest = appwriteRequest(path);
    clearAppwriteReadCache();
    finishFirst?.(response({ rows: [{ $id: 'stale' }] }));
    await expect(oldRequest).resolves.toEqual({ rows: [{ $id: 'stale' }] });

    await expect(appwriteRequest(path)).resolves.toEqual({ rows: [{ $id: 'fresh' }] });
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('serializes cursor pagination as a value query', async () => {
    globalThis.fetch = jest.fn(async () => response({ rows: [] })) as unknown as typeof fetch;

    await appwriteRequest(
      '/tablesdb/roundup/tables/posts/rows?queries%5B%5D=cursorAfter%28%22post-1%22%29',
    );

    const requestUrl = String((globalThis.fetch as jest.Mock).mock.calls[0][0]);
    const query = new URL(requestUrl).searchParams.get('queries[]');
    expect(query && JSON.parse(query)).toEqual({
      method: 'cursorAfter',
      values: ['post-1'],
    });
  });

  it('keeps cached table reads after a read-only Function execution', async () => {
    const path = '/tablesdb/roundup/tables/posts/rows';
    globalThis.fetch = jest.fn(async input => String(input).includes('/functions/')
      ? response({ status: 'completed', responseStatusCode: 200, responseBody: '{"users":[]}' })
      : response({ rows: [{ $id: 'post-1' }] })) as unknown as typeof fetch;

    await appwriteRequest(path);
    await executeAppwriteFunction('nearby', { action: 'list_nearby_users' });
    await appwriteRequest(path);

    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('invalidates cached table reads after a mutating Function execution', async () => {
    const path = '/tablesdb/roundup/tables/posts/rows';
    globalThis.fetch = jest.fn(async input => String(input).includes('/functions/')
      ? response({ status: 'completed', responseStatusCode: 200, responseBody: '{"updated":true}' })
      : response({ rows: [{ $id: 'post-1' }] })) as unknown as typeof fetch;

    await appwriteRequest(path);
    await executeAppwriteFunction('write', { action: 'update_post_caption' });
    await appwriteRequest(path);

    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });
});
