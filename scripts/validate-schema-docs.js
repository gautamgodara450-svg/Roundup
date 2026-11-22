const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const functionSource = fs.readFileSync(
  path.join(root, 'functions', 'send-roundup-push', 'index.js'),
  'utf8',
);
const setupGuide = fs.readFileSync(
  path.join(root, 'docs', 'APPWRITE_PRODUCTION_SETUP.md'),
  'utf8',
);

const sourceTables = new Set(
  [...functionSource.matchAll(/const\s+[A-Z0-9_]+_TABLE_ID\s*=\s*['"]([a-z0-9_]+)['"]/g)]
    .map(match => match[1]),
);

// A few mobile reads intentionally use literal table IDs. Include those so a
// client-only table cannot silently miss the consolidated console checklist.
const serviceDirectory = path.join(root, 'src', 'services');
for (const fileName of fs.readdirSync(serviceDirectory).filter(name => /\.[jt]sx?$/.test(name))) {
  const source = fs.readFileSync(path.join(serviceDirectory, fileName), 'utf8');
  for (const match of source.matchAll(/const\s+[A-Z0-9_]+_TABLE_ID\s*=\s*['"]([a-z0-9_]+)['"]/g)) {
    sourceTables.add(match[1]);
  }
  for (const match of source.matchAll(/listRows(?:<[^>]+>)?\(\s*['"]([a-z0-9_]+)['"]/g)) {
    sourceTables.add(match[1]);
  }
  for (const match of source.matchAll(/\/tables\/([a-z0-9_]+)\/rows/g)) {
    sourceTables.add(match[1]);
  }
}

const documentedTables = new Set();
for (const heading of setupGuide.matchAll(/^###\s+(.+)$/gm)) {
  for (const tableId of heading[1].matchAll(/`([a-z0-9_]+)`/g)) {
    documentedTables.add(tableId[1]);
  }
}

const missing = [...sourceTables].filter(tableId => !documentedTables.has(tableId)).sort();
if (missing.length) {
  console.error(`Appwrite setup guide is missing table contracts: ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`Appwrite schema guide covers all ${sourceTables.size} tables used by current source.`);
