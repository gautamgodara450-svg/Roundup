/* eslint-env node */
// Mechanical metadata build from the reviewed import ledger; no image/name guessing.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'artifacts/editorial-ready-posts-2026-11-21');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'collection-manifest.json'), 'utf8'));
const publication = JSON.parse(fs.readFileSync(path.join(directory, 'collection-publication.json'), 'utf8'));
const aliases = {
  news: 'news', politics: 'public_affairs', legal: 'public_affairs', rights: 'public_affairs',
  economy: 'economy', community: 'community', education: 'education', transport: 'transport',
  facts: 'facts', science: 'science', space: 'science', biology: 'science',
  earth: 'nature', nature: 'nature', animals: 'nature', water: 'nature', technology: 'technology',
  memes: 'humour', meme: 'humour', jokes: 'humour', puns: 'humour', work: 'humour', daily: 'humour',
  mixed: 'culture', quotes: 'culture', other: 'culture',
};
const config = JSON.parse(fs.readFileSync(path.join(root, 'appwrite.config.json'), 'utf8'));
const topics = {};
for (const item of manifest) {
  const data = publication[item.postId];
  const fileId = `rqrc_${item.postId.slice(6)}_${item.sha256.slice(0, 8)}`;
  const mediaUrl = `${config.endpoint}/storage/buckets/media/files/${fileId}/view?project=${config.projectId}`;
  if (!data || data.sha256 !== item.sha256 || data.fileId !== fileId) throw new Error(`Publication mismatch: ${item.postId}`);
  const labels = [...new Set([aliases[item.category], aliases[item.topic]].filter(Boolean))];
  if (labels.length) topics[item.postId] = { mediaUrl, topics: labels };
}
fs.writeFileSync(path.join(root, 'functions/send-roundup-push/editorial-topics.json'), `${JSON.stringify(topics, null, 2)}\n`);
console.log(`Built reviewed topic metadata for ${Object.keys(topics).length} posts.`);
