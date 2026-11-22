/* Complete 250-post replacement. Four bounded workers; no counters or real-user rows touched. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'artifacts/editorial-ready-posts-2026-11-21');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'collection-manifest.json'), 'utf8'));
const currentPlan = JSON.parse(fs.readFileSync(path.join(directory, 'collection-plan.json'), 'utf8'));
if (currentPlan.length !== manifest.length || currentPlan.some(item => !manifest.some(asset => asset.postId === item.postId && asset.imageUrl === item.imageUrl))) throw new Error('Manifest is stale; finish source downloads before publication');
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'artifacts/editorial-2026-11-21/manifest.json'), 'utf8'));
const expected = new Map(baseline.posts.map(item => [item.$id, item.authorId]));
const config = JSON.parse(fs.readFileSync(path.join(root, 'appwrite.config.json'), 'utf8'));
if (config.projectId !== '6a5c549c000d43db7b2b' || manifest.length !== 250 || new Set(manifest.map(item => item.postId)).size !== 250) throw new Error('Unexpected collection/project');
for (const item of manifest) if (!expected.has(item.postId)) throw new Error('Out-of-scope row');
if (new Set(manifest.map(item => item.sha256)).size !== 250) throw new Error('Duplicate image bytes');
const cli = path.join(process.env.APPDATA, 'npm/node_modules/appwrite-cli/node_modules/appwrite-cli-win-x64/bin/appwrite.exe');
const ledgerFile = path.join(directory, 'collection-publication.json');
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : {};
const apply = process.argv.includes('--apply');
const verify = process.argv.includes('--verify');
function command(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cli, [...args, '--raw'], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let errors = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Appwrite CLI timeout')); }, 90000);
    child.stdout.on('data', data => { output += data.toString(); });
    child.stderr.on('data', data => { errors += data.toString(); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error((errors || output).slice(0, 700)));
      try { resolve(JSON.parse(output.slice(output.indexOf('{')).trim())); } catch (error) { reject(error); }
    });
  });
}
const query = (method, attribute, values) => JSON.stringify({ method, attribute, values });
async function rows() {
  const all = [];
  let cursor;
  do {
    const queries = [query('equal', 'authorId', [...new Set(expected.values())]), query('limit', undefined, [100])];
    if (cursor) queries.push(query('cursorAfter', undefined, [cursor]));
    const data = await command(['tablesdb', 'list-rows', '--database-id', 'roundup', '--table-id', 'posts', ...queries.flatMap(item => ['--queries', item])]);
    all.push(...data.rows);
    cursor = data.rows.length === 100 ? data.rows[data.rows.length - 1].$id : null;
  } while (cursor);
  return new Map(all.map(item => [item.$id, item]));
}
const fileId = item => `rqrc_${item.postId.slice(6)}_${item.sha256.slice(0, 8)}`;
const mediaUrl = item => `${config.endpoint}/storage/buckets/media/files/${fileId(item)}/view?project=${config.projectId}`;
async function files() {
  const all = new Map();
  for (let index = 0; index < manifest.length; index += 75) {
    const ids = manifest.slice(index, index + 75).map(fileId);
    const data = await command(['storage', 'list-files', '--bucket-id', 'media', '--queries', query('equal', '$id', ids), '--queries', query('limit', undefined, [100])]);
    data.files.forEach(item => all.set(item.$id, item));
  }
  return all;
}
async function main() {
  const live = await rows();
  if (live.size !== 250) throw new Error(`Expected exactly 250 editorial rows, found ${live.size}`);
  for (const item of manifest) if (live.get(item.postId)?.authorId !== expected.get(item.postId)) throw new Error('Editorial row ownership mismatch');
  const uploaded = await files();
  if (verify) {
    const problems = [];
    for (const item of manifest) {
      const row = live.get(item.postId);
      const file = uploaded.get(fileId(item));
      if (row.caption !== '' || row.mediaType !== 'image' || row.mediaUrl !== mediaUrl(item) || row.mediaUrls?.[0] !== mediaUrl(item) || row.mediaTypes?.[0] !== 'image') problems.push(`${item.postId}: content`);
      if (JSON.parse(row.interactionSettings).likeCount !== false) problems.push(`${item.postId}: visible like count`);
      if (file?.sizeOriginal !== item.bytes || file?.mimeType !== item.mimeType) problems.push(`${item.postId}: file`);
      if (!file?.$permissions.includes(`update("user:${row.authorId}")`)) problems.push(`${item.postId}: file permissions`);
    }
    const report = { checkedAt: new Date().toISOString(), posts: live.size, imagePosts: [...live.values()].filter(item => item.mediaType === 'image').length, blankCaptions: [...live.values()].filter(item => item.caption === '').length, files: uploaded.size, storedBytes: [...uploaded.values()].reduce((sum, item) => sum + item.sizeOriginal, 0), problems };
    fs.writeFileSync(path.join(directory, 'collection-verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    if (problems.length) process.exitCode = 1;
    return;
  }
  if (!apply) { console.log(JSON.stringify({ ready: manifest.length, alreadyUploaded: uploaded.size, dryRun: true })); return; }
  let cursor = 0;
  const failures = [];
  async function worker() {
    while (cursor < manifest.length) {
      const item = manifest[cursor++];
      if (ledger[item.postId]?.sha256 === item.sha256 && live.get(item.postId).mediaUrl === mediaUrl(item) && live.get(item.postId).caption === '') continue;
      try {
        const bytes = fs.readFileSync(item.path);
        if (crypto.createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error('Local asset changed');
        const before = live.get(item.postId);
        const backup = path.join(directory, `${item.postId}.before.json`);
        if (!fs.existsSync(backup)) fs.writeFileSync(backup, JSON.stringify(before, null, 2));
        const id = fileId(item);
        const existingFile = uploaded.get(id);
        if (existingFile && (existingFile.sizeOriginal !== item.bytes || !existingFile.$permissions.includes(`update("user:${before.authorId}")`))) throw new Error('Existing file mismatch');
        if (!existingFile) {
          const permissions = ['read("users")', `update("user:${before.authorId}")`, `delete("user:${before.authorId}")`];
          await command(['storage', 'create-file', '--bucket-id', 'media', '--file-id', id, '--file', item.path, ...permissions.flatMap(value => ['--permissions', value])]);
        }
        await command(['tablesdb', 'update-row', '--database-id', 'roundup', '--table-id', 'posts', '--row-id', item.postId, '--data', JSON.stringify({ caption: '', mediaType: 'image', mediaTypes: ['image'], mediaUrl: mediaUrl(item), mediaUrls: [mediaUrl(item)] })]);
        ledger[item.postId] = { sha256: item.sha256, fileId: id, source: item.source, replacedAt: new Date().toISOString() };
        fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
        console.log(`Replaced ${Object.keys(ledger).length}/250 ${item.postId}`);
      } catch (error) { failures.push({ postId: item.postId, error: error.message }); console.error(`Failed ${item.postId}: ${error.message}`); }
    }
  }
  await Promise.all(Array.from({ length: 4 }, () => worker()));
  console.log(JSON.stringify({ replaced: Object.keys(ledger).length, failures }));
  if (failures.length) process.exitCode = 1;
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
