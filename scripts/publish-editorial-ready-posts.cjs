/* Replaces only explicitly reviewed starter-post images; preserves every interaction. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const directory = path.join(root, 'artifacts/editorial-ready-posts-2026-11-21');
const config = JSON.parse(fs.readFileSync(path.join(root, 'appwrite.config.json'), 'utf8'));
if (config.projectId !== '6a5c549c000d43db7b2b') throw new Error('Unexpected project');
const items = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const cli = path.join(process.env.APPDATA, 'npm/node_modules/appwrite-cli/node_modules/appwrite-cli-win-x64/bin/appwrite.exe');
const apply = process.argv.includes('--apply');
const verifyOnly = process.argv.includes('--verify');
const ledgerFile = path.join(directory, 'publication.json');
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : {};
function command(args, missingAllowed = false) {
  const result = spawnSync(cli, [...args, '--raw'], { cwd: root, encoding: 'utf8', timeout: 90000, windowsHide: true });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (result.error || result.status !== 0) {
    if (missingAllowed && /file_not_found|could not be found/i.test(output)) return null;
    throw new Error(`Appwrite operation failed: ${result.error?.message || output.slice(0, 500)}`);
  }
  return JSON.parse(output.slice(output.indexOf('{')).trim());
}
const rowArgs = (action, id) => ['tablesdb', action, '--database-id', 'roundup', '--table-id', 'posts', '--row-id', id];
const problems = [];
for (const item of items) {
  if (!/^rq_ed_[a-z]+_\d{2}$/.test(item.postId)) throw new Error('Out-of-scope post');
  const fileId = `rqrd1_${item.postId.slice(6)}`;
  const owner = item.postId.slice(0, -3);
  const mediaUrl = `${config.endpoint}/storage/buckets/media/files/${fileId}/view?project=${config.projectId}`;
  if (verifyOnly) {
    const row = command(rowArgs('get-row', item.postId));
    const file = command(['storage', 'get-file', '--bucket-id', 'media', '--file-id', fileId], true);
    if (row.authorId !== owner || row.caption !== '' || row.mediaUrl !== mediaUrl || row.mediaUrls?.[0] !== mediaUrl || row.mediaType !== 'image' || file?.sizeOriginal !== item.bytes) problems.push(item.postId);
    continue;
  }
  if (!apply) { console.log(`Ready ${item.postId}: ${item.kind}`); continue; }
  if (ledger[item.postId]?.sha256 === item.sha256) continue;
  const bytes = fs.readFileSync(item.path);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== item.sha256) throw new Error('Downloaded file changed');
  const before = command(rowArgs('get-row', item.postId));
  if (before.authorId !== owner) throw new Error('Author mismatch');
  const backup = path.join(directory, `${item.postId}.before.json`);
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, JSON.stringify(before, null, 2));
  const file = command(['storage', 'get-file', '--bucket-id', 'media', '--file-id', fileId], true);
  if (file && (file.sizeOriginal !== item.bytes || file.mimeType !== item.mimeType || !file.$permissions.includes(`update("user:${owner}")`))) throw new Error('Existing file mismatch');
  if (!file) {
    const permissions = ['read("users")', `update("user:${owner}")`, `delete("user:${owner}")`];
    command(['storage', 'create-file', '--bucket-id', 'media', '--file-id', fileId, '--file', item.path, ...permissions.flatMap(permission => ['--permissions', permission])]);
  }
  // Only content changes. Never write counters, dates, ownership or visibility.
  command([...rowArgs('update-row', item.postId), '--data', JSON.stringify({ caption: '', mediaType: 'image', mediaTypes: ['image'], mediaUrl, mediaUrls: [mediaUrl] })]);
  ledger[item.postId] = { sha256: item.sha256, fileId, source: item.source, updatedAt: new Date().toISOString() };
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2));
  console.log(`Replaced ${item.postId}; caption empty`);
}
if (verifyOnly) {
  fs.writeFileSync(path.join(directory, 'verification.json'), JSON.stringify({ checkedAt: new Date().toISOString(), posts: items.length, problems }, null, 2));
  console.log(JSON.stringify({ verified: items.length - problems.length, problems }));
  if (problems.length) process.exitCode = 1;
}
