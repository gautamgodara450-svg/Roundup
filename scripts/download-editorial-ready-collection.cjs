/* Downloads approved collection-plan sources unchanged, with bounded concurrency. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21');
const plan = JSON.parse(fs.readFileSync(path.join(directory, 'collection-plan.json'), 'utf8'));
if (plan.length !== 250 || new Set(plan.map(item => item.postId)).size !== 250) throw new Error('A complete unique 250-post plan is required');
const cacheFile = path.join(directory, 'collection-downloads.json');
const cache = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
const failures = [];
let cursor = 0;
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
function persist() { fs.writeFileSync(cacheFile, JSON.stringify(cache, null, 2)); }
async function worker() {
  while (cursor < plan.length) {
    const item = plan[cursor++];
    if (cache[item.postId]?.imageUrl === item.imageUrl && fs.existsSync(cache[item.postId].path)) continue;
    if (item.sha256 && fs.existsSync(item.path)) { cache[item.postId] = item; persist(); continue; }
    let error;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetch(item.imageUrl, { signal: AbortSignal.timeout(25000), headers: { 'User-Agent': 'RoundupContentReview/1.0' } });
        if (response.status === 429) {
          const seconds = Math.min(180, Math.max(30, Number(response.headers.get('retry-after')) || 60));
          await response.body?.cancel();
          console.log(`Source cooldown ${new URL(item.imageUrl).hostname}: ${seconds}s`);
          await wait(seconds * 1000);
          continue;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length > 3000000) throw new Error('Over 3MB import bound');
        let mimeType = response.headers.get('content-type')?.split(';')[0];
        if (bytes[0] === 0xff && bytes[1] === 0xd8) mimeType = 'image/jpeg';
        if (bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))) mimeType = 'image/png';
        if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') mimeType = 'image/webp';
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mimeType];
        if (!extension) throw new Error(`Unsupported response ${mimeType}`);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        const target = path.join(directory, `${item.postId}-${sha256.slice(0, 8)}.${extension}`);
        fs.writeFileSync(target, bytes);
        cache[item.postId] = { ...item, path: target, sha256, mimeType, bytes: bytes.length, status: 'downloaded-for-review' };
        persist();
        console.log(`Downloaded ${Object.keys(cache).length}/250 ${item.postId}`);
        error = null;
        break;
      } catch (failure) { error = failure; if (attempt === 0) await wait(1500); }
    }
    if (!cache[item.postId] || cache[item.postId].imageUrl !== item.imageUrl) {
      failures.push({ postId: item.postId, reason: error?.message || 'Rate limited', imageUrl: item.imageUrl });
      console.log(`Pending ${item.postId}: ${error?.message || 'rate limited'}`);
    }
  }
}
async function main() {
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  const duplicates = [];
  const hashes = new Map();
  for (const item of plan.map(entry => cache[entry.postId]).filter(Boolean)) {
    if (hashes.has(item.sha256)) duplicates.push([hashes.get(item.sha256), item.postId]);
    else hashes.set(item.sha256, item.postId);
  }
  const report = { downloaded: plan.filter(item => cache[item.postId]?.imageUrl === item.imageUrl).length, failures, duplicates };
  fs.writeFileSync(path.join(directory, 'download-report.json'), JSON.stringify(report, null, 2));
  if (!failures.length && !duplicates.length) fs.writeFileSync(path.join(directory, 'collection-manifest.json'), JSON.stringify(plan.map(item => cache[item.postId]), null, 2));
  console.log(JSON.stringify(report));
  if (failures.length || duplicates.length) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
