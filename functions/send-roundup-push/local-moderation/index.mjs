import { timingSafeEqual } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { classifyImage, getModel } from './model.mjs';

const execute = promisify(execFile);
const TABLE = 'post_moderation';
const priority = { general: 0, mature: 1, review: 2, blocked: 3 };
const strongest = ratings => ratings.reduce((a, b) => priority[b] > priority[a] ? b : a, 'general');
const matches = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
};
async function boundedBytes(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > 16000000) throw new Error('Image unavailable');
  const chunks = []; let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > 16000000) throw new Error('Image exceeds scanning limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function classifyVideo(url) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'roundup-moderation-'));
  try {
    // Decode the signed Mux stream locally, never send media to an AI provider.
    // Sample at 1 fps over the allowed 30 seconds; sampled moderation is not exhaustive.
    await execute(ffmpeg, ['-nostdin', '-loglevel', 'error', '-threads', '1', '-rw_timeout', '15000000',
      '-protocol_whitelist', 'https,tls,tcp,crypto', '-i', url, '-t', '30.1', '-an', '-vf', 'fps=1,scale=224:224',
      '-frames:v', '31', path.join(directory, '%03d.jpg')], { timeout: 25000, maxBuffer: 65536, windowsHide: true });
    const files = (await readdir(directory)).filter(file => /^\d+\.jpg$/.test(file)).sort();
    if (!files.length) throw new Error('No video frames were decoded');
    const ratings = [];
    for (const file of files) {
      ratings.push(await classifyImage(await readFile(path.join(directory, file))));
      if (ratings.includes('blocked')) break;
    }
    return strongest(ratings);
  } finally {
    // Only the exact directory created by mkdtemp is removed; it contains decoded samples only.
    await rm(directory, { recursive: true, force: true });
  }
}

export default async ({ req, res, error }) => {
  const body = req.bodyJson || JSON.parse(req.bodyText || '{}');
  if (!matches(body.token, process.env.ROUNDUP_MODERATION_TOKEN)) return res.json({ error: 'Access denied.' }, 403);
  if (body.mode === 'health') { await getModel(); return res.json({ ready: true, model: 'nsfwjs-mobilenetv2-local-v1' }); }
  const { postId, fingerprint, items, scanId } = body;
  if (!/^[A-Za-z0-9_-]{1,36}$/.test(postId || '') || !/^[a-f0-9]{64}$/.test(fingerprint || '') || !Array.isArray(items) || items.length > 10) {
    return res.json({ error: 'Invalid scan request.' }, 400);
  }
  const endpoint = process.env.APPWRITE_ENDPOINT;
  const project = process.env.APPWRITE_PROJECT_ID;
  const key = req.headers['x-appwrite-key'];
  if (!endpoint || !project || !key) return res.json({ error: 'Worker configuration is incomplete.' }, 503);
  const base = `/tablesdb/${process.env.APPWRITE_DATABASE_ID || 'roundup'}/tables/${TABLE}/rows`;
  const api = async (suffix, options = {}) => {
    const response = await fetch(`${endpoint}${suffix}`, { ...options, headers: {
      'Content-Type': 'application/json', 'X-Appwrite-Project': project, 'X-Appwrite-Key': key,
      'X-Appwrite-Response-Format': '1.9.5',
    }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) { const failure = new Error('Moderation state unavailable'); failure.status = response.status; throw failure; }
    const value = await response.json();
    return value.data ? { ...value.data, ...value } : value;
  };
  try {
    let existing;
    try { existing = await api(`${base}/${postId}`); } catch (cause) { if (cause.status !== 404) throw cause; }
    if (existing?.fingerprint === fingerprint && ['general', 'mature', 'blocked', 'review'].includes(existing.rating)) {
      return res.json({ fingerprint, rating: existing.rating });
    }
    if (!existing || existing.fingerprint !== fingerprint || existing.scanId !== scanId) return res.json({ stale: true }, 409);
    const ratings = JSON.parse(existing.results || '[]');
    if (!Array.isArray(ratings) || ratings.some(rating => !(rating in priority)) || ratings.length > items.length) throw new Error('Invalid checkpoint');
    const start = Date.now();
    const checkpoint = async (rating = 'pending') => {
      const latest = await api(`${base}/${postId}`);
      if (latest.fingerprint !== fingerprint || latest.scanId !== scanId) throw new Error('Scan superseded');
      await api(`${base}/${postId}`, { method: 'PATCH', body: JSON.stringify({ data: {
        rating, results: JSON.stringify(ratings), leaseUntil: new Date(rating === 'pending' ? Date.now() + 150000 : Date.now()).toISOString(),
      } }) });
    };
    for (const item of items.slice(ratings.length)) {
      if (Date.now() - start > 20000) break;
      const url = new URL(item.url);
      if (['video', 'video_landscape'].includes(item.type)) {
        if (url.origin !== 'https://stream.mux.com' || !/^\/[A-Za-z0-9_-]+\.m3u8$/.test(url.pathname) || !url.searchParams.get('token')) throw new Error('Invalid video source');
        ratings.push(await classifyVideo(url.href));
      } else {
        const origin = new URL(endpoint);
        if (url.origin !== origin.origin || !url.pathname.startsWith(`${origin.pathname}/storage/buckets/`) || !/\/files\/[^/]+\/view$/.test(url.pathname)) throw new Error('Invalid image source');
        const bytes = await boundedBytes(await fetch(url, { headers: { 'X-Appwrite-Project': project, 'X-Appwrite-Key': key }, redirect: 'error', signal: AbortSignal.timeout(10000) }));
        ratings.push(await classifyImage(bytes));
      }
      if (ratings.includes('blocked')) break;
      await checkpoint();
    }
    // A narrow explicit-label guard for text; this is NOT semantic text moderation.
    const completed = ratings.length >= items.length;
    const textRating = /#(?:nsfw|18plus)\b/i.test(body.caption || '') ? 'mature' : 'general';
    const rating = ratings.includes('blocked') || completed ? strongest([...ratings, textRating]) : 'pending';
    await checkpoint(rating);
    if (rating === 'pending') await api(`${base}/${postId}`, { method: 'PATCH', body: JSON.stringify({ data: { leaseUntil: new Date().toISOString() } }) });
    return res.json({ fingerprint, rating });
  } catch {
    // Never leak signed URLs, credentials, ffmpeg stderr or private post text into logs/responses.
    error('Local content scan failed; no safe verdict was issued.');
    return res.json({ error: 'Content review is temporarily unavailable.' }, 503);
  }
};
