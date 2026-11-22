/* Curated replacements for unavailable originals and misleading search matches. */
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
const target = path.join(directory, 'photo-manifest.json');
const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
const original = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const research = JSON.parse(fs.readFileSync(path.join(directory, 'photo-candidates.json'), 'utf8'));
const replacements = {
  rq_ed_climatepolicy_05: /^File:Close up pic of turbine for mmr wind project/,
  rq_ed_newssense_03: /^File:First newspaper press in the American west/,
  rq_ed_waterworks_02: /^File:Læsø salt water evaporating/,
  rq_ed_clearthinking_05: /^File:Holding two chess pieces at home closeup/,
  rq_ed_clearthinking_10: /^File:Schachfiguren -- 2022 -- 0292\.jpg$/,
  rq_ed_clearthinking_11: /^File:Schachfiguren, König -- 2021 -- 9650\.jpg$/,
  rq_ed_clearthinking_12: /^File:Legal pad and pencil/,
  rq_ed_scrollbreak_08: /^File:Cat sleeping on a bench/,
  rq_ed_deskcomedy_04: /^File:Mimi sleeping on the desk/,
  rq_ed_gharwalelog_02: /^File:Begging \(4882730182\)/,
  rq_ed_gharwalelog_03: /^File:Hungry, alone and unable to say it/,
  rq_ed_tinychaos_05: /^File:Dog tongue - closeup/,
};
for (const [id, title] of Object.entries(replacements)) {
  const group = research.find(item => item.id === id.slice(0, -3));
  const photo = group.candidates.find(item => title.test(item.title));
  if (!photo || new URL(photo.url).hostname !== 'thumb.wikimedia.org') throw new Error(`Missing reviewed candidate ${id}`);
  if (manifest.photoAudit.some(item => item.postId !== id && item.photo.url === photo.url)) throw new Error(`Duplicate photo ${id}`);
  const post = manifest.posts.find(item => item.$id === id);
  const base = original.posts.find(item => item.$id === id);
  const news = ['climatepolicy', 'newssense'].some(topic => id.includes(topic));
  Object.assign(post, {
    caption: `${base.caption}\n\nImage (illustrative${news ? ' file photo' : ''}): ${photo.title.replace(/^File:/, '')}\n${photo.author.slice(0, 150)} · ${photo.license}\n${photo.page}\n${photo.licenseUrl}`,
    mediaType: 'image', mediaUrl: photo.url, mediaUrls: [photo.url], mediaTypes: ['image'],
  });
  manifest.photoAudit.find(item => item.postId === id).photo = photo;
}
fs.writeFileSync(target, JSON.stringify(manifest, null, 2));
console.log(`Refined ${Object.keys(replacements).length} photo selections; post identities unchanged.`);
