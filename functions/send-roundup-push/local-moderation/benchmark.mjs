import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { classifyImage } from './model.mjs';
if (!process.argv[2]) throw new Error('Provide a local image path');
const bytes = readFileSync(process.argv[2]);
for (let i = 0; i < 3; i += 1) {
  const start = performance.now();
  const rating = await classifyImage(bytes);
  console.log(JSON.stringify({ rating, elapsedMs: Math.round(performance.now() - start) }));
}
