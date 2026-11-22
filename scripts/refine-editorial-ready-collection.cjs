/* Targeted source replacements from image-content review; stable row IDs preserved. */
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21');
const read = file => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
const plan = read('collection-plan.json');
const sets = [null, read('research/refinement-1.json'), read('research/refinement-2.json'), read('research/refinement-3.json')];
const candidates = read('candidate-review.json');
function replace(index, item) {
  const old = plan[index];
  if (!old) throw new Error('Unknown slot');
  plan[index] = { ...item, imageUrl: item.imageUrl || item.url, postId: old.postId, category: old.category, creator: item.creator || 'Original publisher; credits retained', rights: 'Third-party published image; source and creator marks retained. Public accessibility is not a blanket reuse license.', status: 'selected-for-review', review: 'Replaced broken source, duplicate, inaccurate fact or unsuitable format in full-collection review.' };
}
const selected = [
  [128, 2, 101], [129, 1, 0], [131, 1, 28], [132, 2, 71],
  [133, 2, 140], [135, 3, 106], [142, 2, 9], [143, 1, 2],
  [149, 2, 56], [151, 2, 68], [154, 2, 160], [156, 3, 73],
  [159, 1, 47], [160, 1, 60], [161, 3, 4], [162, 3, 96],
  [163, 3, 63], [165, 2, 20], [167, 1, 48], [168, 2, 85],
  [169, 2, 126], [170, 3, 13], [173, 1, 51], [175, 2, 44],
  [177, 2, 57], [178, 2, 143], [179, 2, 180], [181, 3, 28],
  [18, 2, 185], [86, 3, 48], [90, 3, 92], [120, 2, 187],
  [215, 1, 78], [227, 1, 79], [237, 1, 94],
  [30, 3, 49], [89, 3, 57], [108, 1, 83], [67, 3, 85],
  [216, 1, 84], [228, 1, 91]
];
for (const [slot, set, index] of selected) replace(slot, sets[set][index]);
const oldCandidates = [[31, 172], [62, 624], [88, 632], [48, 631], [109, 530], [65, 301], [76, 6], [49, 573], [240, 513]];
for (const [slot, id] of oldCandidates) replace(slot, candidates.find(item => item.candidateId === id));
const finalNews = read('research/refinement-news-final.json');
replace(89, finalNews[0]);
replace(108, finalNews[7]);
replace(125, { title: 'The Lunar Gateway Launch Map', imageUrl: 'https://images-assets.nasa.gov/image/jsc2025e037586/jsc2025e037586~medium.jpg', source: 'https://images.nasa.gov/details/jsc2025e037586', creator: 'NASA' });
replace(141, sets[1][32]);
const nasa = read('research/nasa-title-infographics.json').collection.items[4];
replace(174, { title: nasa.data[0].title, description: nasa.data[0].description, imageUrl: nasa.links[0].href, source: `https://images.nasa.gov/details/${nasa.data[0].nasa_id}`, creator: 'NASA' });
if (plan.length !== 250 || new Set(plan.map(item => item.postId)).size !== 250) throw new Error('Collection identity changed');
fs.writeFileSync(path.join(directory, 'collection-plan.json'), JSON.stringify(plan, null, 2));
console.log(JSON.stringify({ refined: selected.length + oldCandidates.length, total: plan.length }));
