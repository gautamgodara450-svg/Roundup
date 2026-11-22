jest.mock('../src/config/environment', () => ({
  appConfig: {
    appwriteDatabaseId: 'roundup',
    appwriteEndpoint: 'https://example.test/v1',
    appwriteMediaBucketId: 'media',
    appwriteProjectId: 'project',
  },
}));

import { AppwriteRequestError, executeAppwriteFunction } from '../src/services/appwrite';

function mockExecution(value: Record<string, unknown>) {
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    status: 201,
    text: async () => JSON.stringify(value),
  })) as unknown as typeof fetch;
}

describe('executeAppwriteFunction', () => {
  afterEach(() => jest.restoreAllMocks());

  it('returns a completed function response', async () => {
    mockExecution({
      responseBody: JSON.stringify({ following: true }),
      responseStatusCode: 200,
      status: 'completed',
    });

    await expect(executeAppwriteFunction('social', { action: 'follow' }))
      .resolves.toEqual({ following: true });
  });

  it('does not treat a failed runtime as success', async () => {
    mockExecution({ errors: 'Runtime exited unexpectedly.', status: 'failed' });

    await expect(executeAppwriteFunction('social', {}))
      .rejects.toThrow('Runtime exited unexpectedly.');
  });

  it('does not treat an unfinished synchronous execution as success', async () => {
    mockExecution({ status: 'waiting' });

    await expect(executeAppwriteFunction('social', {}))
      .rejects.toThrow('did not finish');
  });

  it('surfaces function HTTP errors to optimistic UI callers', async () => {
    mockExecution({
      responseBody: JSON.stringify({ error: 'Post is unavailable.' }),
      responseStatusCode: 403,
      status: 'completed',
    });

    await expect(executeAppwriteFunction('social', {}))
      .rejects.toBeInstanceOf(AppwriteRequestError);
  });
});
