/* eslint-env node */
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const binary = path.join(process.env.APPDATA, 'npm/node_modules/appwrite-cli/node_modules/appwrite-cli-win-x64/bin/appwrite.exe');
const cases = [
  ['post_reactions', 'userId', 'probe', '$updatedAt'],
  ['saved_posts', 'userId', 'probe', '$createdAt'],
  ['post_shares', 'userId', 'probe', '$createdAt'],
  ['post_views', 'userId', 'probe', '$createdAt'],
  ['follows', 'followerId', 'probe'], ['follows', 'followingId', 'probe'],
  ['blocks', 'blockerId', 'probe'], ['blocks', 'blockedUserId', 'probe'],
  ['user_settings', 'userId', 'probe'], ['posts', 'visibility', 'public', '$createdAt'],
  ['profiles', undefined, undefined, '$createdAt'],
];
let failed = false;
for (const [table, field, value, order] of cases) {
  const queries = [{ method: 'limit', values: [1] }];
  if (field) queries.push({ method: 'equal', attribute: field, values: [value] });
  if (order) queries.push({ method: 'orderDesc', attribute: order });
  try {
    const result = execFileSync(binary, ['tablesdb', 'list-rows', '--database-id', 'roundup', '--table-id', table,
      ...queries.flatMap(query => ['--queries', JSON.stringify(query)]), '--raw'], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    JSON.parse(result);
    console.log(`PASS ${table}: ${field || 'all'} / ${order || 'default'}`);
  } catch (error) {
    failed = true;
    console.log(`FAIL ${table}: ${String(error.stderr || error.message).slice(0, 500)}`);
  }
}
process.exitCode = failed ? 1 : 0;
