/* Research-only: public Commons metadata and licensed-image URLs, no Appwrite writes. */
const fs = require('node:fs');
const path = require('node:path');
const { groups } = require('./editorial-content.cjs');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const topics = {
  civicnotes: ['Constitution of India book', 'Supreme Court India building'],
  parliamentbrief: ['Parliament India building', 'Sansad Bhavan India'],
  rightsdesk: ['human rights sculpture', 'United Nations Geneva building'],
  policyprimer: ['public library books', 'city public transport bus India'],
  economynotes: ['Indian rupee coins', 'vegetable market India'],
  electionbasics: ['India election voting machine', 'India polling station sign'],
  worldlens: ['United Nations headquarters flags', 'United Nations Geneva'],
  tradenotes: ['container ship port', 'container terminal crane'],
  climatepolicy: ['wind turbines close up', 'solar photovoltaic panels'],
  newssense: ['newspaper printing press', 'newspapers close up'],
  orbitnotes: ['solar system planets NASA', 'Venus planet NASA', 'Sun NASA', 'Mars planet NASA', 'Saturn NASA', 'Jupiter NASA', 'Pluto New Horizons', 'Venus Magellan', 'Moon NASA', 'asteroid belt NASA', 'Jupiter moons NASA', 'Venus surface Venera', 'galaxy NASA'],
  earthinbrief: ['Earth blue marble NASA', 'Earth atmosphere NASA', 'Earth ocean NASA'],
  waterworks: ['water drop macro', 'water evaporation', 'condensation glass', 'rain puddle', 'river current', 'leaf water drops', 'snow ice closeup', 'river bridge', 'spring water', 'reservoir dam', 'ocean wave', 'ocean algae', 'ocean water blue'],
  digitalhabits: ['computer keyboard closeup', 'security key USB', 'computer lock screen'],
  clearthinking: ['abacus wooden', 'chess pieces closeup', 'notebook pencil'],
  scrollbreak: ['cat yawning', 'cat sleeping', 'dog funny face', 'cat looking computer'],
  deskcomedy: ['cat cardboard box', 'cat sleeping desk', 'dog sleeping', 'cat surprised'],
  gharwalelog: ['cat kitchen', 'dog begging food', 'cat bowl', 'cat sleeping chair'],
  tinychaos: ['cat looking', 'dog tongue', 'cat yawning', 'cat hiding'],
  smallgoodthings: ['coffee cup book', 'notebook pencil'],
};
const strip = value => String(value || '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&#\d+;/g, '').trim();
async function search(query) {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  for (const [key, value] of Object.entries({ action: 'query', format: 'json', generator: 'search', gsrsearch: `${query} filetype:bitmap`, gsrnamespace: 6, gsrlimit: 12, prop: 'imageinfo', iiprop: 'url|extmetadata|size|mime', iiurlwidth: 960 })) url.searchParams.set(key, value);
  const response = await fetch(url, { headers: { 'User-Agent': 'RoundupEditorial/1.0 (licensed editorial media research)' }, signal: AbortSignal.timeout(40000) });
  if (!response.ok) {
    const error = new Error(`Commons ${response.status}; retry after ${response.headers.get('retry-after') || '60'} seconds`);
    error.rateLimited = response.status === 429;
    throw error;
  }
  const json = await response.json();
  return Object.values(json.query?.pages || {}).sort((a, b) => a.index - b.index).flatMap(page => {
    const info = page.imageinfo?.[0];
    const meta = info?.extmetadata || {};
    const license = strip(meta.LicenseShortName?.value);
    if (!info?.thumburl || !['image/jpeg', 'image/png'].includes(info.mime) || Math.min(info.width, info.height) < 320) return [];
    if (!/^(?:Public domain|CC0|CC BY(?:-SA)? [1-4]\.0)/.test(license) || strip(meta.Restrictions?.value)) return [];
    if (/\b(?:nude|naked|genital|porn|dead body|bloodied)\b/i.test(page.title)) return [];
    return [{ title: page.title, page: info.descriptionurl, url: info.thumburl.split('?')[0], author: strip(meta.Artist?.value).slice(0, 200), license, licenseUrl: meta.LicenseUrl?.value || 'https://creativecommons.org/publicdomain/mark/1.0/', description: strip(meta.ImageDescription?.value).slice(0, 400), width: info.width, height: info.height }];
  });
}
async function main() {
  const cacheFile = path.join(directory, 'photo-research.json');
  const research = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {};
  const queries = [...new Set(Object.values(topics).flat())];
  for (const query of queries) {
    if (research[query]?.length) continue;
    try { research[query] = await search(query); }
    catch (error) {
      console.error(`${query}: ${error.message}`);
      if (error.rateLimited) break;
    }
    fs.writeFileSync(cacheFile, JSON.stringify(research, null, 2));
    console.log(`${Object.keys(research).length}/${queries.length} topics researched`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  const candidates = groups.map(group => ({ id: group.id, name: group.name, queries: topics[group.username.slice(3)], candidates: topics[group.username.slice(3)].flatMap(query => research[query] || []) }));
  fs.writeFileSync(path.join(directory, 'photo-candidates.json'), JSON.stringify(candidates, null, 2));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
