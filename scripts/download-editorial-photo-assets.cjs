/* Downloads only licensed selected public images. Stops/respects source rate limits. */
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'photo-manifest.json'), 'utf8'));
const onlyAvatars = process.argv.includes('--avatars');
const items = [
  ...manifest.profiles.map(profile => ({ id: `rqedav2_${profile.id.slice(6)}`, url: profile.avatarUrl, owner: profile.id, kind: 'avatar' })),
  ...(onlyAvatars ? [] : manifest.photoAudit.map(item => ({ id: `rqp2_${item.postId.slice(6)}`, url: item.photo.url, owner: manifest.posts.find(post => post.$id === item.postId).authorId, kind: 'post', postId: item.postId }))),
];
const assetsFile = path.join(directory, 'photo-downloads.json');
const assets = fs.existsSync(assetsFile) ? JSON.parse(fs.readFileSync(assetsFile, 'utf8')) : {};
async function main() {
  for (const item of items) {
    const target = path.join(directory, `${item.id}.source`);
    if (fs.existsSync(target) && assets[item.id]?.downloaded) continue;
    let attempts = 0;
    while (attempts < 3) {
      attempts += 1;
      try {
        const response = await fetch(item.url, { headers: { 'User-Agent': 'RoundupEditorial/1.0 (licensed image import)' }, signal: AbortSignal.timeout(15000) });
        if (response.status === 429) {
          const seconds = Math.min(180, Math.max(15, Number(response.headers.get('retry-after')) || 60));
          await response.body?.cancel();
          console.log(`Source cooldown ${seconds}s; no new requests during cooldown.`);
          await new Promise(resolve => setTimeout(resolve, (seconds + 2) * 1000));
          continue;
        }
        if (!response.ok || !/^image\//.test(response.headers.get('content-type') || '')) throw new Error(`Invalid image response ${response.status}`);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.length > 8000000) throw new Error('Photo exceeds import limit');
        fs.writeFileSync(target, bytes);
        assets[item.id] = { ...item, path: target, downloaded: true, bytes: bytes.length };
        fs.writeFileSync(assetsFile, JSON.stringify(assets, null, 2));
        console.log(`Downloaded ${item.id}`);
        break;
      } catch (error) {
        console.error(`${item.id}: ${error.message}`);
        if (attempts < 3) await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
    await new Promise(resolve => setTimeout(resolve, 1200));
  }
  console.log(JSON.stringify({ requested: items.length, downloaded: items.filter(item => assets[item.id]?.downloaded).length }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
