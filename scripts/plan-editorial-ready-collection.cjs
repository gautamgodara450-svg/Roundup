const fs = require('node:fs');
const path = require('node:path');
const { groups } = require('./editorial-content.cjs');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21');
const candidates = JSON.parse(fs.readFileSync(path.join(directory, 'candidate-review.json'), 'utf8'));
const previous = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
const rejected = new Set([6, 30, 37, 69, 94, 96, 134, 137, 161, 174, 179, 184, 256, 295, 298, 302, 305, 310, 311, 316, 324, 325, 327, 356, 394, 397, 400, 569, 573, 580, 581, 589, 610, 611, 613, 622, 19, 315, 535, 561, 657]);
const invalidText = /(?:full newspaper|newspaper (?:front|page|article|clipping)|front.page|book (?:spread|cover)|from.*book|template|no.*(?:actual|specific).*fact|stock photo|statue|poster.*for sale|product mockup|screen ?shot.*web|Spanish|Bulgarian|Russian|Malayalam)/i;
const factualRisk = /(?:all.*oxygen|70%.*oxygen|earth.*(?:5 billion|4\.1 billion)|rotation.*17 milliseconds|hot water.*(?:freeze|ice)|seven.*rainbow|nasal cycle|heart.attack|cancer|shrink.*brain|eat.*spiders|brain.*10%|10%.*brain|lightning.*(?:danger|kill)|evolutionary.*(?:reason|because)|quadrillion|never.*expire)/i;
const usedUrls = new Set(previous.map(item => item.imageUrl.replace(/[?#].*$/, '')));
const usedTitles = new Set();
const extraNews = new Set([4, 14, 15, 16, 26, 32, 35, 78, 100, 117, 175, 180, 244, 253, 257, 330, 334, 336, 547]);
const mixedApproved = new Set([725, 726, 728, 729, 731, 732, 733, 734, 735, 736, 737, 739]);
function usable(item) {
  if (item.category === 'mixed') return mixedApproved.has(item.candidateId);
  if (rejected.has(item.candidateId) || (item.score < 4 && !extraNews.has(item.candidateId)) || invalidText.test(`${item.title} ${item.description}`)) return false;
  if (/logo|banner|round.up|digest|live |launch graphic|announcement.*card|top tech news|headline.*only|promo/i.test(item.title)) return false;
  if (item.category === 'facts' && factualRisk.test(item.description)) return false;
  if (item.category === 'memes' && /mozart|cinderella|cheeseburger|lolcat.*classic|i can has|nut juice/i.test(`${item.title} ${item.description}`)) return false;
  if (item.category === 'mixed' && /Orwell|Shakespeare’s Counsel on Quiet|It isn't what we say/i.test(`${item.title} ${item.description}`)) return false;
  return true;
}
const pools = {};
for (const category of ['news', 'facts', 'memes', 'mixed']) {
  pools[category] = candidates.filter(item => item.category === category && usable(item));
}
const nasa = JSON.parse(fs.readFileSync(path.join(directory, 'research/nasa-graphics.txt'), 'utf8')).collection.items;
for (const item of nasa) {
  const meta = item.data[0];
  if (!/infographic|diagram|how .*works|how .*studies|anatomy|by the numbers|accomplishments|doughnut/i.test(`${meta.title}`)) continue;
  if (/configuration|top|comparison|assembly|Near-Earth Asteroids:|Spanish|Español|heat shield|hitched|rockets/i.test(meta.title)) continue;
  pools.facts.push({ category: 'facts', topic: 'science', title: meta.title, source: `https://images.nasa.gov/details/${encodeURIComponent(meta.nasa_id)}`, url: item.links[0].href, description: meta.description, creator: meta.center || 'NASA', verification: 'Original NASA published infographic; retain all source labels.', rights: 'NASA source; no attribution marks removed.' });
}
const slots = groups.flatMap(group => group.posts.map((_, index) => ({ postId: `${group.id}_${String(index + 1).padStart(2, '0')}`, category: { 'news-politics': 'news', facts: 'facts', memes: 'memes', mixed: 'mixed' }[group.category] })));
const final = [];
const shortages = {};
for (const slot of slots) {
  const existing = previous.find(item => item.postId === slot.postId);
  if (existing) { final.push({ ...existing, category: slot.category }); continue; }
  const item = pools[slot.category].find(candidate => {
    const url = candidate.url.replace(/[?#].*$/, '');
    const title = candidate.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    return !usedUrls.has(url) && (slot.category === 'mixed' || !usedTitles.has(title));
  });
  if (!item) { shortages[slot.category] = (shortages[slot.category] || 0) + 1; continue; }
  usedUrls.add(item.url.replace(/[?#].*$/, ''));
  usedTitles.add(item.title.toLowerCase().replace(/[^a-z0-9]/g, ''));
  final.push({ ...item, ...slot, imageUrl: item.url, creator: item.creator || 'Original publisher/creator; marks retained', verification: item.verification || item.source, rights: item.rights || 'Third-party source; original marks retained. Public availability does not establish a blanket reuse license.', status: 'selected-for-review' });
}
fs.writeFileSync(path.join(directory, 'collection-plan.json'), JSON.stringify(final, null, 2));
console.log(JSON.stringify({ planned: final.length, pools: Object.fromEntries(Object.entries(pools).map(([key, items]) => [key, items.length])), shortages }));
if (process.argv.includes('--list')) final.forEach(item => console.log(`${item.postId}\t${item.category}\t${item.candidateId ?? '-'}\t${item.title || item.kind}`));
