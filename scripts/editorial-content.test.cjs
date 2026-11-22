const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { groups, sources, validate } = require('./editorial-content.cjs');

test('collection contains exactly the user-requested mix across 20 topic pages', () => {
  assert.deepEqual(validate(), {
    accounts: 20, posts: 250, counts: { 'news-politics': 125, facts: 63, memes: 50, mixed: 12 },
  });
});
test('all pages disclose editorial ownership without inventing personal identities', () => {
  for (const group of groups) {
    assert.match(group.bio, /^A Roundup-run editorial page\./);
    assert.match(group.username, /^rq\./);
  }
});
test('news/politics explainers carry primary-source citations', () => {
  const primaryHosts = new Set(['www.sci.gov.in', 'www.mea.gov.in', 'sansad.in', 'www.un.org', 'www.imf.org', 'rbi.org.in', 'www.eci.gov.in', 'www.wto.org', 'unfccc.int', 'www.unesco.org']);
  for (const group of groups.filter(item => item.category === 'news-politics')) {
    for (const post of group.posts) assert.ok(primaryHosts.has(new URL(sources[post.source]).hostname));
  }
});
test('manifest grants authenticated reads, hides likes and fabricates no engagement or location', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../artifacts/editorial-2026-11-21/manifest.json'), 'utf8'));
  assert.equal(manifest.posts.length, 250);
  assert.equal(new Set(manifest.posts.map(post => post.$id)).size, 250);
  for (const post of manifest.posts) {
    assert.equal(JSON.parse(post.interactionSettings).likeCount, false);
    assert.equal(JSON.parse(post.interactionSettings).nowFeed, false);
    assert.equal(post.latitude, undefined);
    assert.equal(post.longitude, undefined);
    for (const key of ['likeCount', 'dislikeCount', 'commentCount', 'viewCount', 'shareCount', 'saveCount']) assert.equal(post[key], 0);
    assert.deepEqual(post.$permissions, ['read("users")', `update("user:${post.authorId}")`, `delete("user:${post.authorId}")`]);
  }
  for (const user of manifest.users) assert.deepEqual(Object.keys(user).sort(), ['name', 'user_id']);
});
test('all 133 original assets exist and remain small', () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../artifacts/editorial-2026-11-21/manifest.json'), 'utf8'));
  assert.equal(manifest.files.length, 133);
  for (const file of manifest.files) assert.ok(fs.statSync(file.path).size < 200_000, file.id);
});

test('photo revision preserves identities, credits licenses and does not duplicate post photographs', () => {
  const original = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../artifacts/editorial-2026-11-21/manifest.json'), 'utf8'));
  const revised = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../artifacts/editorial-2026-11-21/photo-manifest.json'), 'utf8'));
  assert.deepEqual(revised.posts.map(post => post.$id), original.posts.map(post => post.$id));
  assert.equal(revised.posts.filter(post => post.mediaType === 'image').length, 170);
  assert.equal(new Set(revised.photoAudit.map(item => item.photo.url)).size, 170);
  for (const post of revised.posts) {
    assert.ok(post.caption.length <= 4000);
    assert.equal(JSON.parse(post.interactionSettings).likeCount, false);
    if (post.mediaType === 'image') {
      const credit = revised.photoAudit.find(item => item.postId === post.$id).photo;
      assert.ok(post.caption.includes(credit.page));
      assert.ok(post.caption.includes(credit.license));
      assert.ok(post.caption.includes(credit.author.slice(0, 150)));
    }
  }
  for (const profile of revised.profiles) {
    assert.match(profile.bio, /^A Roundup-run editorial page\./);
    assert.ok(profile.bio.length <= 500);
    assert.ok(profile.bio.includes(profile.photo.page));
  }
});

test('all revised photos are locally cached JPEGs with matching source records and bounded size', () => {
  const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'photo-manifest.json'), 'utf8'));
  const downloads = JSON.parse(fs.readFileSync(path.join(directory, 'photo-downloads.json'), 'utf8'));
  const entries = [
    ...manifest.photoAudit.map(item => ({ id: `rqp2_${item.postId.slice(6)}`, url: item.photo.url })),
    ...manifest.profiles.map(profile => ({ id: `rqedav2_${profile.id.slice(6)}`, url: profile.avatarUrl })),
  ];
  assert.equal(entries.length, 190);
  for (const entry of entries) {
    assert.equal(downloads[entry.id]?.url, entry.url, entry.id);
    const bytes = fs.readFileSync(path.join(directory, `${entry.id}.jpg`));
    assert.equal(bytes.readUInt16BE(0), 0xffd8, entry.id);
    assert.ok(bytes.length < 150_000, entry.id);
  }
});
