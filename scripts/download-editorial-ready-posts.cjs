/* Download existing finished image posts, unchanged. No AI generation or text overlays. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21');
const items = [
  {
    postId: 'rq_ed_civicnotes_01', kind: 'information',
    imageUrl: 'https://pbs.twimg.com/media/GdOzSbAbEAE0s2r.jpg',
    source: 'https://x.com/PIB_India/status/1861030714642440429',
    creator: 'PIB India',
    verification: 'Historical dates, not a new breaking-news event. Constitution adopted 26 November 1949; effective 26 January 1950.',
    rights: 'Publisher graphic; retain all original marks. No blanket reuse license asserted.',
  },
  {
    postId: 'rq_ed_orbitnotes_02', kind: 'fact',
    imageUrl: 'https://i.pinimg.com/736x/de/8b/d4/de8bd4491c3f909244965383ea546013.jpg',
    source: 'https://in.pinterest.com/pin/did-you-know-venus-the-hottest-planet-in-the-solar-system--314055774035277914/',
    creator: 'PHI Learning (visible original publisher)',
    verification: 'https://science.nasa.gov/venus/venus-facts/',
    rights: 'Publisher graphic; retain all original marks. No blanket reuse license asserted.',
  },
  {
    postId: 'rq_ed_clearthinking_01', kind: 'quote',
    imageUrl: 'https://i.gr-assets.com/images/S/compressed.photo.goodreads.com/hostedimages/1677102682i/33969621._SX540_.jpg',
    source: 'https://www.goodreads.com/en/book/show/147487.George_Orwell',
    creator: 'Original graphic hosted on Goodreads; George Orwell quote',
    verification: 'https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/in-front-of-your-nose/',
    rights: 'Source graphic; preserve original image. No blanket reuse license asserted.',
  },
  {
    postId: 'rq_ed_scrollbreak_01', kind: 'meme',
    imageUrl: 'https://i.chzbgr.com/full/9858131456/h34AFF324/mozart-cinderella',
    source: 'https://cheezburger.com/23738629/you-mamad-your-last-a-mia-30-italian-memes-guaranteed-to-gaba-your-gool',
    creator: 'Existing meme collected by Cheezburger; original creator not established',
    verification: 'Visual wordplay, not a factual news claim.',
    rights: 'Third-party meme; original creator/reuse rights not established.',
  },
];
async function main() {
  fs.mkdirSync(directory, { recursive: true });
  const manifestFile = path.join(directory, 'manifest.json');
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : [];
  const manifest = [];
  for (const item of items) {
    const cached = previous.find(entry => entry.postId === item.postId && entry.imageUrl === item.imageUrl);
    if (cached && fs.existsSync(cached.path)) { manifest.push(cached); continue; }
    const response = await fetch(item.imageUrl, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'RoundupContentReview/1.0' } });
    if (!response.ok) throw new Error(`Download failed ${item.postId}: ${response.status}`);
    const mimeType = response.headers.get('content-type')?.split(';')[0];
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw new Error(`Unexpected type ${mimeType}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 3000000) throw new Error('Image exceeds review download limit');
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[mimeType];
    const target = path.join(directory, `${item.postId}.${extension}`);
    fs.writeFileSync(target, bytes);
    manifest.push({ ...item, path: target, mimeType, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), status: 'downloaded-for-review' });
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    console.log(`Downloaded ${item.kind}: ${item.postId}`);
  }
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify({ downloaded: manifest.length, directory }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
