import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';

process.env.APPWRITE_ENDPOINT = 'https://appwrite.test/v1';
process.env.APPWRITE_PROJECT_ID = 'project';
process.env.APPWRITE_DATABASE_ID = 'roundup';
process.env.MUX_SIGNING_KEY_ID = 'test-key';
process.env.MUX_SIGNING_PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ format: 'pem', type: 'pkcs8' });

const { default: handle } = await import('./index.js');
const response = (value, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(value),
});

for (const { mediaType, mixed } of [
  { mediaType: 'video', mixed: false },
  { mediaType: 'video_landscape', mixed: false },
  { mediaType: 'video_landscape', mixed: true },
]) test(`signed ${mediaType}${mixed ? ' in a mixed carousel' : ''} thumbnails are display-sized without changing playback URLs`, async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(input).pathname;
    if (path.includes('/rate_limits/rows/') && init.method !== 'POST') return response({}, 404);
    if (path.endsWith('/rate_limits/rows') && init.method === 'POST') return response({});
    if (path.endsWith('/blocks/rows')) return response({ rows: [] });
    if (path.endsWith('/posts/rows')) return response({ rows: [{
      $id: 'post_video_1',
      authorId: 'author_1',
      mediaType,
      mediaUrl: mixed ? 'https://storage.test/photo.jpg' : 'https://stream.mux.com/playback123.m3u8',
      ...(mixed ? { mediaTypes: ['image', mediaType], mediaUrls: ['https://storage.test/photo.jpg', 'https://stream.mux.com/playback123.m3u8'] } : {}),
      visibility: 'public',
    }] });
    if (path.endsWith('/media_uploads/rows')) return response({ rows: [{
      ownerId: 'author_1',
      playbackPolicy: 'signed',
      playbackUrl: 'https://stream.mux.com/playback123.m3u8',
    }] });
    throw new Error(`Unexpected request ${path}`);
  };

  try {
    const result = await handle({
      req: {
        bodyJson: { action: 'authorize_mux_playback', postIds: ['post_video_1'] },
        headers: { 'x-appwrite-user-id': 'viewer_1', 'x-appwrite-key': 'runtime-key' },
      },
      res: { json: (body, status = 200) => ({ body, status }) },
      log() {}, error() {},
    });
    assert.equal(result.status, 200);
    const post = result.body.posts[0];
    const thumbnail = new URL(post.thumbnailUrl);
    const thumbnailClaims = JSON.parse(Buffer.from(thumbnail.searchParams.get('token').split('.')[1], 'base64url'));
    assert.equal(thumbnailClaims.aud, 't');
    assert.equal(thumbnailClaims.width, 1080);
    assert.equal(thumbnailClaims.time, 0);
    const videoIndex = mixed ? 1 : 0;
    assert.equal(new URL(post.playbackUrls[videoIndex]).hostname, 'stream.mux.com');
    assert.equal(post.thumbnailUrls[videoIndex], post.thumbnailUrl);
    if (mixed) assert.equal(post.playbackUrls[0], 'https://storage.test/photo.jpg');
  } finally {
    globalThis.fetch = previousFetch;
  }
});
