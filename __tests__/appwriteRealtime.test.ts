jest.mock('../src/config/environment', () => ({
  appConfig: {
    appwriteDatabaseId: 'roundup',
    appwriteEndpoint: 'https://example.test/v1',
    appwriteMediaBucketId: 'media',
    appwriteProjectId: 'project',
  },
}));

import { buildRealtimeSubscribeRequest, realtimeEqual } from '../src/services/appwriteRealtime';

describe('Appwrite Realtime protocol', () => {
  it('includes the subscription id required by the current protocol', () => {
    expect(buildRealtimeSubscribeRequest(
      'subscription-1',
      ['tablesdb.roundup.tables.messages.rows'],
      [realtimeEqual('roomId', ['conversation-1'])],
    )).toEqual({
      type: 'subscribe',
      data: [{
        subscriptionId: 'subscription-1',
        channels: ['tablesdb.roundup.tables.messages.rows'],
        queries: ['{"attribute":"roomId","method":"equal","values":["conversation-1"]}'],
      }],
    });
  });
});
