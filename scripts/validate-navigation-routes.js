/* eslint-env node */

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const srcRoot = path.join(root, 'src');

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(target);
    return /\.[jt]sx?$/.test(entry.name) ? [target] : [];
  });
}

const navigationFiles = [
  path.join(srcRoot, 'navigation', 'AppNavigator.tsx'),
  path.join(srcRoot, 'navigation', 'IndependentMainTabNavigator.tsx'),
  path.join(srcRoot, 'navigation', 'types.ts'),
];
const registeredRoutes = new Set();
const typedRoutes = new Set();

for (const file of navigationFiles) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/<(?:Stack|Tab)\.Screen\s+name=["']([A-Za-z0-9_]+)["']/g)) {
    registeredRoutes.add(match[1]);
  }
  // Independent tab stacks register their root and shared screens dynamically.
  for (const match of source.matchAll(/createIndependentTabStack\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
    registeredRoutes.add(match[1]);
  }
  for (const match of source.matchAll(/\[\s*['"]([A-Za-z0-9_]+)['"]\s*,\s*\(\)\s*=>\s*require\(['"][^'"]+['"]\)\.default\s*\]/g)) {
    registeredRoutes.add(match[1]);
  }
  for (const block of source.matchAll(/type\s+(?:RootStackParamList|TabStackParamList|MainTabParamList)\s*=\s*\{([\s\S]*?)\n\};/g)) {
    for (const match of block[1].matchAll(/^\s{2}([A-Za-z0-9_]+)\??:/gm)) typedRoutes.add(match[1]);
  }
}

const usages = new Map();
function addUsage(route, file) {
  if (!route) return;
  if (!usages.has(route)) usages.set(route, new Set());
  usages.get(route).add(path.relative(root, file));
}

for (const file of sourceFiles(srcRoot)) {
  const source = fs.readFileSync(file, 'utf8');
  for (const match of source.matchAll(/(?:navigation|navigationRef)\.(?:navigate|push|replace)\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
    addUsage(match[1], file);
  }
  // Settings and nested navigation payloads keep destinations in `screen`.
  for (const match of source.matchAll(/\bscreen:\s*['"]([A-Za-z0-9_]+)['"]/g)) {
    addUsage(match[1], file);
  }
}

const missing = [...usages]
  .filter(([route]) => !registeredRoutes.has(route))
  .map(([route, files]) => `${route} (${[...files].join(', ')})`)
  .sort();
const unregisteredTypes = [...typedRoutes].filter(route => !registeredRoutes.has(route)).sort();
const missingModules = navigationFiles.flatMap(file => {
  const source = fs.readFileSync(file, 'utf8');
  return [...source.matchAll(/\brequire\(['"](\.{1,2}\/[^'"]+)['"]\)\.default/g)]
    .map(match => ({ file, module: match[1] }))
    .filter(({ file: owner, module }) => !['.tsx', '.ts', '.jsx', '.js'].some(extension =>
      fs.existsSync(path.resolve(path.dirname(owner), `${module}${extension}`))))
    .map(({ file: owner, module }) => `${path.relative(root, owner)} -> ${module}`);
});

if (missing.length) {
  console.error(`Navigation uses undefined route(s): ${missing.join('; ')}`);
}
if (unregisteredTypes.length) console.error(`Typed but unregistered route(s): ${unregisteredTypes.join(', ')}`);
if (missingModules.length) console.error(`Lazy screen module(s) missing: ${missingModules.join('; ')}`);
if (missing.length || unregisteredTypes.length || missingModules.length) process.exit(1);

console.log(`Navigation contract OK: ${registeredRoutes.size} registered routes, ${usages.size} referenced routes, all lazy screen files present.`);
