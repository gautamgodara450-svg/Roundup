import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import * as nsfw from 'nsfwjs';
import sharp from 'sharp';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
let loaded;
export async function getModel() {
  if (!loaded) loaded = (async () => {
    setWasmPaths(`${path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm'))}${path.sep}`);
    await tf.setBackend('wasm');
    await tf.ready();
    // Bundled weights; no CDN download or external inference API at runtime.
    return nsfw.load('MobileNetV2');
  })().catch(error => { loaded = undefined; throw error; });
  return loaded;
}

export function ratePredictions(predictions) {
  const scores = Object.fromEntries(predictions.map(item => [item.className, item.probability]));
  for (const name of ['Porn', 'Hentai', 'Sexy', 'Neutral', 'Drawing']) {
    if (!Number.isFinite(scores[name]) || scores[name] < 0 || scores[name] > 1) throw new Error('Invalid model output');
  }
  const explicit = scores.Porn + scores.Hentai;
  if (explicit >= 0.8) return 'blocked';
  if (explicit >= 0.4 || scores.Sexy >= 0.7) return 'mature';
  if (explicit >= 0.2 || scores.Sexy >= 0.4) return 'review';
  return 'general';
}

export async function classifyImage(bytes) {
  const model = await getModel();
  const { data, info } = await sharp(bytes, { limitInputPixels: 40000000, animated: false })
    .rotate().resize(224, 224, { fit: 'fill' }).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error('Invalid image channels');
  const tensor = tf.tensor3d(new Uint8Array(data), [224, 224, 3], 'int32');
  try { return ratePredictions(await model.classify(tensor, 5)); }
  finally { tensor.dispose(); }
}
