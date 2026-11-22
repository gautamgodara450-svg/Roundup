/* eslint-env node */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const projectRoot = path.resolve(__dirname, '..');
const sourceRoot = path.join(projectRoot, 'src');
const functionPath = path.join(projectRoot, 'functions', 'send-roundup-push', 'index.js');
const functionPackagePath = path.join(projectRoot, 'functions', 'send-roundup-push', 'package.json');
const setupDocPath = path.join(projectRoot, 'docs', 'APPWRITE_PRODUCTION_SETUP.md');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(target);
    return /\.(?:ts|tsx)$/.test(entry.name) ? [target] : [];
  });
}

function clientFunctionActions(source) {
  const actions = new Set();
  // Every server mutation passes an object literal as the second argument.
  // Anchor the match to the call itself so unrelated `action` fields and
  // reaction union types are not mistaken for Function actions.
  const invocation = /executeAppwriteFunction(?:<[^>]+>)?\s*\([^,]+,\s*\{[\s\S]*?\baction\s*:\s*['"]([a-z0-9_]+)['"]/g;
  for (const match of source.matchAll(invocation)) {
    actions.add(match[1]);
  }
  return actions;
}

const clientActions = new Set();
for (const file of sourceFiles(sourceRoot)) {
  for (const action of clientFunctionActions(fs.readFileSync(file, 'utf8'))) {
    clientActions.add(action);
  }
}

const functionSource = fs.readFileSync(functionPath, 'utf8');
const setupDoc = fs.readFileSync(setupDocPath, 'utf8');
const handledActions = new Set(
  [...functionSource.matchAll(/notification\.action\s*===\s*['"]([a-z0-9_]+)['"]/g)]
    .map(match => match[1]),
);

const missing = [...clientActions].filter(action => !handledActions.has(action)).sort();
const tableIds = [...functionSource.matchAll(/const\s+[A-Z_]+_TABLE_ID\s*=\s*['"]([a-z0-9_]+)['"]/g)]
  .map(match => match[1]);
const undocumentedTables = tableIds.filter(tableId => !setupDoc.includes(`\`${tableId}\``));
const archiveMatch = setupDoc.match(/functions\/(send-roundup-push(?:-[a-z0-9]+)*\.tar\.gz)/);
const archivePath = archiveMatch
  ? path.join(projectRoot, 'functions', archiveMatch[1])
  : undefined;
const archiveMissing = !archivePath || !fs.existsSync(archivePath);
let archiveStale = false;
if (!archiveMissing) {
  try {
    archiveStale = ![
      ['index.js', functionPath],
      ['package.json', functionPackagePath],
      ['recommendations.mjs', path.join(path.dirname(functionPath), 'recommendations.mjs')],
      ['editorial-topics.json', path.join(path.dirname(functionPath), 'editorial-topics.json')],
    ].every(([entry, source]) => execFileSync('tar', ['-xOf', archivePath, entry], { maxBuffer: 10 * 1024 * 1024 })
      .equals(fs.readFileSync(source)));
  } catch {
    archiveStale = true;
  }
}
const trustedEventDispatch =
  functionSource.includes("req.headers['x-appwrite-trigger']") &&
  functionSource.includes("req.headers['x-appwrite-event']") &&
  !functionSource.includes('.$event');
const protectedMaintenanceAction =
  functionSource.includes('ROUNDUP_MAINTENANCE_TOKEN') &&
  functionSource.includes("req.headers['x-roundup-maintenance-token']") &&
  functionSource.includes('timingSafeEqual') &&
  setupDoc.includes('`ROUNDUP_MAINTENANCE_TOKEN`') &&
  setupDoc.includes('`x-roundup-maintenance-token`');
const runtimeCredentialOnlyAssignments =
  !functionSource.includes('process.env.APPWRITE_FUNCTION_API_KEY');

if (
  missing.length ||
  undocumentedTables.length ||
  archiveMissing ||
  archiveStale ||
  !trustedEventDispatch ||
  !protectedMaintenanceAction ||
  !runtimeCredentialOnlyAssignments
) {
  if (missing.length) {
    console.error(`Missing send_roundup_push handler(s): ${missing.join(', ')}`);
  }
  if (undocumentedTables.length) {
    console.error(`Appwrite setup is missing table(s): ${undocumentedTables.join(', ')}`);
  }
  if (archiveMissing) {
    console.error('The Function archive named in APPWRITE_PRODUCTION_SETUP.md does not exist.');
  } else if (archiveStale) {
    console.error('The documented Function archive differs from its source or cannot be read. Regenerate it before release.');
  }
  if (!trustedEventDispatch) {
    console.error('Function event dispatch must use trusted x-appwrite-trigger and x-appwrite-event headers.');
  }
  if (!protectedMaintenanceAction) {
    console.error('Maintenance actions must require the documented constant-time secret check.');
  }
  if (!runtimeCredentialOnlyAssignments) {
    console.error('Client actions must prefer the runtime x-appwrite-key credential.');
  }
  process.exitCode = 1;
} else {
  console.log(
    `Function contract OK: ${clientActions.size} mobile actions, ` +
    `${tableIds.length} documented tables, current deployment archive.`,
  );
}
