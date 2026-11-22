/* Resumable licensed-photo import. CLI owns authentication; no credentials here. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'photo-manifest.json'), 'utf8'));
const config = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../appwrite.config.json'), 'utf8'));
const project = '6a5c549c000d43db7b2b';
if (config.projectId !== project || manifest.projectId !== project) throw new Error('Unexpected project');
const cli = path.join(process.env.APPDATA, 'npm/node_modules/appwrite-cli/node_modules/appwrite-cli-win-x64/bin/appwrite.exe');
const ledgerFile = path.join(directory, 'photo-publication.json');
const ledger = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) : {};
const apply = process.argv.includes('--apply');
const limit = Number(process.argv.find(value => value.startsWith('--limit='))?.split('=')[1] || 250);
const url = id => `${config.endpoint}/storage/buckets/media/files/${id}/view?project=${project}`;
function command(args, allowMissing = false) {
  // --json filters nested arrays (including ACLs); --raw retains verification fields.
  const result = spawnSync(cli, [...args, '--raw'], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 90000, windowsHide: true });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (result.error || result.status !== 0) {
    if (allowMissing && /row_not_found|file_not_found|could not be found|not found/i.test(output)) return null;
    throw new Error(`CLI ${args[0]} ${args[1]} failed: ${result.error?.message || output.slice(0, 700)}`);
  }
  const start = output.indexOf('{');
  if (start < 0) throw new Error('CLI returned no JSON');
  return JSON.parse(output.slice(start).trim());
}
function rowArgs(action, table, id) {
  return ['tablesdb', action, '--database-id', 'roundup', '--table-id', table, '--row-id', id];
}
function save() { fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2)); }
function ensureFile(id, owner) {
  const target = path.join(directory, `${id}.jpg`);
  if (!fs.existsSync(target)) return false;
  if (!ledger[id]?.uploaded) {
    const existing = command(['storage', 'get-file', '--bucket-id', 'media', '--file-id', id], true);
    if (existing) {
      if (existing.mimeType !== 'image/jpeg' || !existing.$permissions?.includes(`update("user:${owner}")`)) throw new Error(`Unexpected existing file ${id}`);
    } else {
      const permissions = ['read("users")', `update("user:${owner}")`, `delete("user:${owner}")`];
      command(['storage', 'create-file', '--bucket-id', 'media', '--file-id', id, '--file', target, ...permissions.flatMap(permission => ['--permissions', permission])]);
    }
    ledger[id] = { uploaded: true, bytes: fs.statSync(target).size };
    save();
  }
  return true;
}
if (process.argv.includes('--verify')) {
  const query = (method, attribute, values) => JSON.stringify({ method, attribute, values });
  function listAll(service, action, args, collection, filters) {
    const items = [];
    let cursor;
    do {
      const queries = [...filters, query('limit', undefined, [100])];
      if (cursor) queries.push(query('cursorAfter', undefined, [cursor]));
      const result = command([service, action, ...args, ...queries.flatMap(value => ['--queries', value])]);
      const page = result[collection] || [];
      items.push(...page);
      cursor = page.length === 100 ? page[page.length - 1].$id : null;
    } while (cursor);
    return items;
  }
  const authors = manifest.profiles.map(profile => profile.id);
  const rows = listAll('tablesdb', 'list-rows', ['--database-id', 'roundup', '--table-id', 'posts'], 'rows', [query('equal', 'authorId', authors)]);
  const profiles = listAll('tablesdb', 'list-rows', ['--database-id', 'roundup', '--table-id', 'profiles'], 'rows', [query('equal', '$id', authors)]);
  const fileIds = [...manifest.photoAudit.map(item => `rqp2_${item.postId.slice(6)}`), ...authors.map(id => `rqedav2_${id.slice(6)}`)];
  const files = listAll('storage', 'list-files', ['--bucket-id', 'media'], 'files', [query('equal', '$id', fileIds)]);
  const byId = new Map(rows.map(row => [row.$id, row]));
  const byFile = new Map(files.map(file => [file.$id, file]));
  const problems = [];
  if (rows.length !== 250 || profiles.length !== 20 || files.length !== 190) problems.push('Collection count incomplete');
  for (const expected of manifest.posts) {
    const live = byId.get(expected.$id);
    if (!live) { problems.push(`${expected.$id}: missing`); continue; }
    if (live.caption !== expected.caption || live.mediaType !== expected.mediaType) problems.push(`${expected.$id}: revision pending`);
    const settings = JSON.parse(live.interactionSettings || '{}');
    if (settings.likeCount !== false || settings.nowFeed !== false) problems.push(`${expected.$id}: settings mismatch`);
    if (live.latitude != null || live.longitude != null) problems.push(`${expected.$id}: unexpected coordinates`);
    if (!expected.$permissions.every(permission => live.$permissions?.includes(permission))) problems.push(`${expected.$id}: permissions mismatch`);
    if (expected.mediaType === 'image') {
      const id = `rqp2_${expected.$id.slice(6)}`;
      if (live.mediaUrl !== url(id) || live.mediaUrls?.[0] !== url(id) || byFile.get(id)?.mimeType !== 'image/jpeg') problems.push(`${expected.$id}: photo pending`);
      if (!byFile.get(id)?.$permissions?.includes(`update("user:${expected.authorId}")`)) problems.push(`${expected.$id}: file ownership mismatch`);
    }
  }
  for (const expected of manifest.profiles) {
    const live = profiles.find(profile => profile.$id === expected.id);
    if (live?.avatarUrl !== url(`rqedav2_${expected.id.slice(6)}`) || live?.bio !== expected.bio) problems.push(`${expected.id}: avatar revision pending`);
  }
  const report = {
    checkedAt: new Date().toISOString(), profiles: profiles.length, posts: rows.length,
    photoPosts: rows.filter(row => row.mediaType === 'image').length,
    briefPosts: rows.filter(row => row.mediaType === 'text').length,
    photoFiles: files.length, storedBytes: files.reduce((sum, file) => sum + file.sizeOriginal, 0),
    expectedPosts: 250, problems,
  };
  fs.writeFileSync(path.join(directory, 'photo-verification.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, problems: problems.slice(0, 12), totalProblems: problems.length }));
  process.exit(problems.length ? 1 : 0);
}
let completed = 0;
for (const post of manifest.posts) {
  if (completed >= limit) break;
  if (!/^rq_ed_[a-z]+_\d{2}$/.test(post.$id) || post.authorId !== post.$id.slice(0, -3)) throw new Error('Unexpected editorial identity');
  if (ledger[post.$id]?.published) continue;
  const fileId = `rqp2_${post.$id.slice(6)}`;
  if (post.mediaType === 'image' && !fs.existsSync(path.join(directory, `${fileId}.jpg`))) continue;
  if (!apply) { console.log(`Ready ${post.$id}`); completed += 1; continue; }
  if (post.mediaType === 'image' && !ensureFile(fileId, post.authorId)) continue;
  const existing = command(rowArgs('get-row', 'posts', post.$id), true);
  if (existing && existing.authorId !== post.authorId) throw new Error('Author mismatch');
  const mediaUrl = post.mediaType === 'image' ? url(fileId) : post.mediaUrl;
  const patch = { caption: post.caption, mediaType: post.mediaType, mediaTypes: post.mediaTypes, mediaUrl, mediaUrls: post.mediaType === 'image' ? [mediaUrl] : post.mediaUrls };
  if (existing) {
    // Preserve all live counters, interaction settings and row permissions.
    command([...rowArgs('update-row', 'posts', post.$id), '--data', JSON.stringify(patch)]);
  } else {
    const { $id, $permissions, ...data } = post;
    command([...rowArgs('create-row', 'posts', $id), '--data', JSON.stringify({ ...data, ...patch }), ...$permissions.flatMap(permission => ['--permissions', permission])]);
  }
  ledger[post.$id] = { published: true, fileId: post.mediaType === 'image' ? fileId : null, updatedAt: new Date().toISOString() };
  save();
  completed += 1;
  console.log(`Published ${post.$id}`);
}
console.log(JSON.stringify({ apply, completed, postsRevised: Object.entries(ledger).filter(([id, value]) => id.startsWith('rq_ed_') && value.published).length }));
