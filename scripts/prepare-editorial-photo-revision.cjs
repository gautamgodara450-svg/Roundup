/* Photo replacement plan. Uses existing post IDs; does not write to Appwrite. */
const fs = require('node:fs');
const path = require('node:path');
const { groups } = require('./editorial-content.cjs');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const base = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const research = JSON.parse(fs.readFileSync(path.join(directory, 'photo-candidates.json'), 'utf8'));
const queryResearch = JSON.parse(fs.readFileSync(path.join(directory, 'photo-research.json'), 'utf8'));
const queryOrder = {
  orbitnotes: ['solar system planets NASA', 'Venus planet NASA', 'Sun NASA', 'Mars planet NASA', 'Saturn NASA', 'asteroid belt NASA', 'Pluto New Horizons', 'Venus Magellan', 'Moon NASA', 'asteroid belt NASA', 'Jupiter moons NASA', 'Venus surface Venera', 'Mars planet NASA'],
  waterworks: ['water drop macro', 'water evaporation', 'condensation glass', 'rain puddle', 'river current', 'leaf water drops', 'snow ice closeup', 'river bridge', 'spring water', 'reservoir dam', 'ocean wave', 'ocean algae', 'ocean water blue'],
};
const subjectFilters = {
  'orbitnotes:0': /Solar System.*(?:graphic|planets)|planet.*mosaic/i,
  'orbitnotes:1': /Venus/i, 'orbitnotes:2': /The Sun by the Atmospheric/i,
  'orbitnotes:3': /Mars.*(?:globe|global|Viking)|OSIRIS Mars|Mars Valles|Mars -/i,
  'orbitnotes:4': /Saturn during Equinox/i, 'orbitnotes:5': /Asteroid belt positions-en/i,
  'orbitnotes:6': /Pluto/i, 'orbitnotes:7': /Venus/i,
  'orbitnotes:8': /A New View of the Moon|Full moon/i,
  'orbitnotes:9': /Asteroid.*(?:normalized|positions)/i,
  'orbitnotes:10': /Io highest|Europa|Ganymede|Callisto/i,
  'orbitnotes:11': /Venus/i,
  'waterworks:1': /salt water evaporating|evaporation in lake/i,
  'waterworks:4': /Running water|Sieg current/i,
};
const unsuitable = /\b(?:stamp|postage|logo|coat of arms|flag of|etching|engraving|illustration|drawing|poster|diagram|chart|screenshot|lockscreen|painting|autograph|portrait|statue|1908|1858|3d model)\b/i;
const used = new Set();
const photos = [];
function candidatesFor(group) {
  const own = research.find(item => item.id === group.id)?.candidates || [];
  const extra = group.category === 'memes' ? research.filter(item => ['rq_ed_scrollbreak', 'rq_ed_deskcomedy', 'rq_ed_gharwalelog', 'rq_ed_tinychaos'].includes(item.id)).flatMap(item => item.candidates) : [];
  const list = [...own, ...extra].filter(photo => !unsuitable.test(photo.title));
  return [...new Map(list.filter(photo => group.id !== 'rq_ed_parliamentbrief' || /India|Sansad|Parliament library/i.test(photo.title)).map(photo => [photo.url, photo])).values()];
}
const preference = {
  civicnotes: /Supreme Court/, parliamentbrief: /Sansad.*Delhi/, rightsdesk: /Way.of.Human.Rights|Menschenrechte/, policyprimer: /Books in bookshelves/,
  economynotes: /One Rupee\.jpg/, electionbasics: /machine|EVM/i, worldlens: /Headquarters.*5013024600/,
  tradenotes: /MAERSK HANOI/, climatepolicy: /HSW 1000/, newssense: /newspaper|printing/i,
  orbitnotes: /Saturn during Equinox/, earthinbrief: /Blue Marble/i, waterworks: /water drop/i,
  digitalhabits: /YubiKey|security key|keyboard/i, clearthinking: /chess/i,
  scrollbreak: /Sleeping cat on her back/, deskcomedy: /Cat into the box/,
  gharwalelog: /Cat.*kitchen|Cat.*bowl/i, tinychaos: /cat.*yawn/i, smallgoodthings: /Pencil shavings/,
};
const revisedProfiles = [];
const posts = new Map(base.posts.map(post => [post.$id, { ...post }]));
const audit = [];
for (const group of groups) {
  const key = group.username.slice(3);
  const available = candidatesFor(group);
  if (!available.length) throw new Error(`No reviewed candidates for ${group.name}`);
  const avatar = available.find(photo => preference[key]?.test(photo.title)) || available[0];
  const avatarUrl = avatar.url.replace(/\/960px-/, '/330px-');
  revisedProfiles.push({
    id: group.id, avatarUrl,
    bio: `${group.bio}\nAvatar: ${avatar.author.slice(0, 80)} · ${avatar.license}\n${avatar.page}\n${avatar.licenseUrl}`,
    photo: avatar,
  });
  for (let index = 0; index < group.posts.length; index += 1) {
    const shouldIllustrate = ['facts', 'memes'].includes(group.category) || (group.category === 'news-politics' && index < 6);
    if (!shouldIllustrate) continue;
    const id = `${group.id}_${String(index + 1).padStart(2, '0')}`;
    let pool = available;
    const query = queryOrder[key]?.[index];
    if (query) pool = (queryResearch[query] || []).filter(photo => !unsuitable.test(photo.title));
    const subject = subjectFilters[`${key}:${index}`];
    if (subject) pool = pool.filter(photo => subject.test(photo.title));
    if (group.category === 'memes') pool = pool.filter(photo => /cat|dog|beagle|retriever/i.test(photo.title));
    if (key === 'orbitnotes' && /Venus/.test(group.posts[index].title)) pool = pool.filter(photo => /Venus/i.test(photo.title));
    const photo = pool.find(item => !used.has(item.url));
    if (!photo && group.category === 'news-politics') continue;
    if (!photo) throw new Error(`Not enough distinct photos for ${id}`);
    used.add(photo.url);
    const post = posts.get(id);
    const caption = `${post.caption}\n\nImage (illustrative${group.category === 'news-politics' ? ' file photo' : ''}): ${photo.title.replace(/^File:/, '')}\n${photo.author.slice(0, 150)} · ${photo.license}\n${photo.page}\n${photo.licenseUrl}`;
    if (caption.length > 4000) throw new Error(`Caption too long ${id}`);
    Object.assign(post, { caption, mediaType: 'image', mediaUrl: photo.url, mediaUrls: [photo.url], mediaTypes: ['image'] });
    photos.push(photo);
    audit.push({ postId: id, photo });
  }
}
for (const profile of revisedProfiles) if (profile.bio.length > 500) throw new Error(`Bio too long ${profile.id}`);
const result = { ...base, revision: 'licensed-photos-v2', profiles: revisedProfiles, posts: [...posts.values()], photoAudit: audit };
fs.writeFileSync(path.join(directory, 'photo-manifest.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ posts: result.posts.length, imagePosts: result.posts.filter(post => post.mediaType === 'image').length, profiles: revisedProfiles.length, distinctPostImages: used.size }));
