/* eslint-env node */
// Console-only operations. Generated secret stays in a gitignored backend env file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const binary = path.join(process.env.APPDATA, 'npm/node_modules/appwrite-cli/node_modules/appwrite-cli-win-x64/bin/appwrite.exe');
const envPath = path.join(root, 'functions/send-roundup-push/.env.moderation');
const functionId = 'send_roundup_push';
function command(args) {
  try {
    const result = execFileSync(binary, [...args, '--raw'], { cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(result.slice(result.indexOf('{')));
  } catch (error) {
    const text = String(error.stderr || error.message).replace(/[a-f0-9]{64}/gi, '[redacted]');
    throw new Error(`${args[0]} ${args[1]}: ${text.slice(0, 500)}`);
  }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const flags = new Set(process.argv.slice(2));
async function main() {
  let token;
  if (fs.existsSync(envPath)) token = fs.readFileSync(envPath, 'utf8').match(/^ROUNDUP_MODERATION_TOKEN=([a-f0-9]{64})$/m)?.[1];
  if (!token && flags.has('--prepare')) {
    token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(envPath, `# Backend only. Never include in a mobile build or archive.\nROUNDUP_MODERATION_TOKEN=${token}\n`, { mode: 0o600, flag: 'wx' });
  }
  if (!token) throw new Error('Run --prepare first. No secret was printed.');
  if (flags.has('--prepare')) {
    try { command(['tablesdb', 'get-table', '--database-id', 'roundup', '--table-id', 'post_moderation']); }
    catch { command(['tablesdb', 'create-table', '--database-id', 'roundup', '--table-id', 'post_moderation', '--name', 'Post moderation', '--row-security', '--enabled']); }
    const existing = command(['tablesdb', 'list-columns', '--database-id', 'roundup', '--table-id', 'post_moderation']).columns || [];
    for (const [key, size, required] of [['fingerprint', 64, true], ['rating', 20, true], ['modelVersion', 64, true], ['scanId', 64], ['leaseUntil', 40], ['results', 4096]]) {
      if (existing.some(column => column.key === key)) continue;
      command(['tablesdb', 'create-string-column', '--database-id', 'roundup', '--table-id', 'post_moderation', '--key', key, '--size', String(size), `--required=${required ? 'true' : 'false'}`]);
    }
    const fn = command(['functions', 'get', '--function-id', functionId]);
    const scopes = [...new Set([...(fn.scopes || []), 'execution.write'])];
    command(['functions', 'update', '--function-id', functionId, '--name', fn.name, ...scopes.flatMap(scope => ['--scopes', scope])]);
    const variables = command(['functions', 'list-variables', '--function-id', functionId]).variables || [];
    for (const [key, value, id, secret] of [
      ['ROUNDUP_MODERATION_TOKEN', token, 'roundup_mod_token', true],
      ['CONTENT_MODERATION_ENFORCED', 'false', 'roundup_mod_enforced', false],
    ]) {
      const found = variables.find(variable => variable.key === key);
      command(['functions', found ? 'update-variable' : 'create-variable', '--function-id', functionId,
        '--variable-id', found?.$id || id, '--key', key, '--value', value, ...(secret ? ['--secret'] : [])]);
    }
    console.log('Prepared private moderation schema, existing Function scope, and backend-only variables. Enforcement remains OFF until validation/backfill.');
  }
  const execute = payload => {
    const execution = command(['functions', 'create-execution', '--function-id', functionId, '--body', JSON.stringify({ ...payload, token })]);
    const body = JSON.parse(execution.responseBody || '{}');
    if (execution.status !== 'completed' || execution.responseStatusCode >= 400) throw new Error(`Operation ${payload.action} failed (HTTP ${execution.responseStatusCode}); inspect sanitized Function logs.`);
    return body;
  };
  if (flags.has('--health')) {
    const result = execute({ action: 'moderate_content', mode: 'health' });
    if (!result.ready) throw new Error('Local model is not ready');
    console.log(`Local model ready: ${result.model}`);
  }
  if (flags.has('--scan-existing')) {
    let cursor; const posts = [];
    do {
      const queries = [{ method: 'limit', values: [100] }, ...(cursor ? [{ method: 'cursorAfter', values: [cursor] }] : [])];
      const result = command(['tablesdb', 'list-rows', '--database-id', 'roundup', '--table-id', 'posts', ...queries.flatMap(query => ['--queries', JSON.stringify(query)])]);
      posts.push(...result.rows.map(row => row.data ? { ...row.data, ...row } : row));
      cursor = result.rows.length === 100 ? result.rows[result.rows.length - 1].$id : undefined;
    } while (cursor);
    let completed = 0;
    for (const post of posts) {
      const deadline = Date.now() + 600000;
      while (Date.now() < deadline) {
        let state;
        try { state = command(['tablesdb', 'get-row', '--database-id', 'roundup', '--table-id', 'post_moderation', '--row-id', post.$id]); } catch { /* Queue below. */ }
        const record = state?.data ? { ...state.data, ...state } : state;
        // Same fingerprint computation as the deployed backend.
        const urls = post.mediaUrls?.length ? post.mediaUrls : [post.mediaUrl].filter(Boolean);
        const fingerprint = crypto.createHash('sha256').update(JSON.stringify([urls.map(url => String(url).split('?')[0]), post.mediaTypes || urls.map(() => post.mediaType), post.caption || '', post.videoOverlayText || ''])).digest('hex');
        if (record?.fingerprint === fingerprint && ['general', 'mature', 'review', 'blocked'].includes(record.rating)) {
          completed += 1;
          console.log(`Scanned ${completed}/${posts.length}: ${record.rating}`);
          break;
        }
        const response = execute({ action: 'scan_existing_content', postIds: [post.$id] });
        if (!Array.isArray(response.statuses)) throw new Error('Backend scan action is not deployed');
        await sleep(5000);
      }
      if (Date.now() >= deadline) throw new Error('Scan timed out; enforcement has NOT been enabled. Retry after resolving worker errors.');
    }
    console.log(`Existing-content scan finished for ${completed} posts. No post/media rows were deleted.`);
  }
  if (flags.has('--enable')) {
    // Caller must run the documented audit/backfill first; enabling never silently approves unknown media.
    const variables = command(['functions', 'list-variables', '--function-id', functionId]).variables;
    const variable = variables.find(item => item.key === 'CONTENT_MODERATION_ENFORCED');
    if (!variable) throw new Error('Prepare moderation first');
    command(['functions', 'update-variable', '--function-id', functionId, '--variable-id', variable.$id,
      '--key', 'CONTENT_MODERATION_ENFORCED', '--value', 'true']);
    console.log('Enforcement configured ON. Redeploy the verified archive to apply environment changes. Unknown content will stay hidden.');
  }
}
main().catch(error => { console.error(error.message); console.error('Enforcement was not automatically enabled.'); process.exitCode = 1; });
