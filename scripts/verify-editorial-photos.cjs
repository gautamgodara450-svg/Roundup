const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'photo-manifest.json'), 'utf8'));
const resultsFile = path.join(directory, 'photo-url-checks.json');
const results = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : {};
const urls = [...new Set([...manifest.profiles.map(profile => profile.avatarUrl), ...manifest.photoAudit.map(item => item.photo.url)])];
async function main() {
  for (const url of urls) {
    if (results[url]?.status === 200) continue;
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'RoundupEditorial/1.0 (licensed editorial media verification)' }, signal: AbortSignal.timeout(5000) });
      results[url] = { status: response.status, type: response.headers.get('content-type'), bytes: response.headers.get('content-length') };
      await response.body?.cancel();
      fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
      if (response.status === 429) { console.log(`Rate limited; retry after ${response.headers.get('retry-after') || '60'} seconds.`); break; }
      if (response.status !== 200) console.log(`Unavailable ${response.status}: ${url}`);
    } catch (error) { results[url] = { status: 0, error: error.message }; }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ total: urls.length, verified: urls.filter(url => results[url]?.status === 200 && /^image\//.test(results[url]?.type || '')).length, failed: urls.filter(url => results[url] && results[url].status !== 200).length }));
  for (const id of ['rq_ed_parliamentbrief', 'rq_ed_orbitnotes', 'rq_ed_scrollbreak']) {
    const profile = manifest.profiles.find(item => item.id === id);
    if (results[profile.avatarUrl]?.status !== 200) continue;
    const response = await fetch(profile.avatarUrl, { headers: { 'User-Agent': 'RoundupEditorial/1.0' } });
    if (response.ok) fs.writeFileSync(path.join(directory, `sample-${id}.jpg`), Buffer.from(await response.arrayBuffer()));
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
