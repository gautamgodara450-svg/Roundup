const fs = require('fs');
const path = require('path');

const dependencyGraphPath = path.join(
  __dirname,
  '..',
  'node_modules',
  'metro',
  'src',
  'node-haste',
  'DependencyGraph.js',
);
const original = 'const mapByResolverOptions = this._resolutionCache;';
const replacement = 'const mapByResolverOptions = this._resolutionCache ?? (this._resolutionCache = new Map());';
const originalHelper = '  let subMap = map.get(field);';
const interimHelper = '  let subMap = map?.get(field);';
const replacementHelper = '  map ??= new Map();\n  let subMap = map.get(field);';
let source = fs.readFileSync(dependencyGraphPath, 'utf8');

if (!source.includes(replacement)) {
  if (!source.includes(original)) {
    throw new Error('Unsupported Metro DependencyGraph source.');
  }
  source = source.replace(original, replacement);
}
if (!source.includes(replacementHelper)) {
  if (source.includes(interimHelper)) {
    source = source.replace(interimHelper, replacementHelper);
  } else if (source.includes(originalHelper)) {
    source = source.replace(originalHelper, replacementHelper);
  } else {
    throw new Error('Unsupported Metro DependencyGraph helper source.');
  }
}
fs.writeFileSync(dependencyGraphPath, source);

// Metro's fallback watcher registers every directory on Windows and can time
// out on this repository. Node's recursive fs.watch works on Windows, so use
// Metro's native watcher there as well (it is otherwise limited to macOS).
const nativeWatcherPath = path.join(
  __dirname,
  '..',
  'node_modules',
  'metro-file-map',
  'src',
  'watchers',
  'NativeWatcher.js',
);
const macOnlySupport = 'return (0, _os.platform)() === "darwin";';
const windowsSupport = 'return ["darwin", "win32"].includes((0, _os.platform)());';
const eventHandler = '  async _handleEvent(event, relativePath) {\n';
const guardedEventHandler = `${eventHandler}    if (relativePath == null) {\n      this.emitFileEvent({ event: RECRAWL_EVENT, relativePath: "." });\n      return;\n    }\n`;
let nativeWatcherSource = fs.readFileSync(nativeWatcherPath, 'utf8');
if (!nativeWatcherSource.includes(windowsSupport)) {
  if (!nativeWatcherSource.includes(macOnlySupport)) {
    throw new Error('Unsupported Metro NativeWatcher source.');
  }
  nativeWatcherSource = nativeWatcherSource.replace(macOnlySupport, windowsSupport);
}
if (!nativeWatcherSource.includes(guardedEventHandler)) {
  if (!nativeWatcherSource.includes(eventHandler)) {
    throw new Error('Unsupported Metro NativeWatcher event handler.');
  }
  nativeWatcherSource = nativeWatcherSource.replace(eventHandler, guardedEventHandler);
}
fs.writeFileSync(nativeWatcherPath, nativeWatcherSource);
