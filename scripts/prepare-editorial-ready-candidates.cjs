/* Candidate triage only. A selected source is not proof of a reuse license. */
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21');
const research = path.join(directory, 'research');
const names = ['all-candidates.json', 'legal-news-search.json', ...Array.from({ length: 7 }, (_, index) => `source-search-${index + 2}.json`)];
const raw = names.flatMap(name => fs.existsSync(path.join(research, name)) ? JSON.parse(fs.readFileSync(path.join(research, name), 'utf8')) : []);
const rejectedSource = /scribd|slideshare|magzter|epaper|teacherspayteachers|twinkl|template\.net|postermywall|canva\.com|redbubble|zazzle|etsy\.com|teepublic|walmart|ebay|shopee|amazon\.|curify-ai|\.googleapis\.com|theiideacompany/i;
const rejectedContent = /\b(?:logo|title card|banner|homepage|round.up|digest|live updates|book cover|worksheet|handwriting|template|ad campaign|app promotion|advertisement|front page|newspaper page|newspaper clipping|screen ?shot|mind map|porn|rape|pocso|molest|lynching|death|murder|killed|killing|bloodied|gore|dead body|suicide|copulation)\b/i;
const rejectedFacts = /hot water.*(?:freeze|ice)|10%.*brain|brain.*10%|moon.*scary|NASA.*(?:spirulina|cashew)|life.*4\.1 billion|first.*computer.*(?:woman|Ada)|internet.*(?:users|traffic|percent)|universe.*200 billion|sunlight.*(?:escape|blocked).*atmosphere/i;
const seen = new Set();
const candidates = [];
for (const [index, item] of raw.entries()) {
  const text = `${item.title} ${item.description}`;
  const key = item.url?.replace(/[?#].*$/, '');
  if (!item.source || !key || seen.has(key)) continue;
  seen.add(key);
  if (rejectedSource.test(item.source) || rejectedContent.test(item.title || '')) continue;
  if (item.category === 'facts' && rejectedFacts.test(text)) continue;
  let score = 0;
  if (/headline|overlaid text|overlay text|text reads|poster|infographic|caption|quote|meme|bold.*text|graphic.*text|text.*graphic/i.test(text)) score += 4;
  if (/large|bold|striking|prominent|clear|concise/i.test(item.description)) score += 1;
  if (/file phot|unadorned|no text|without text/i.test(text)) score -= 4;
  if (/^https:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/(?:LiveLawIndia|barandbench|LogicalIndians|NDTV|IndiaToday|PIB_India|htTweets|TimesNow)/i.test(item.source)) score += 3;
  if (item.category === 'memes' && /meme|pun|humor/i.test(text)) score += 3;
  if (item.category === 'mixed' && /quote/i.test(text)) score += 3;
  candidates.push({ ...item, candidateId: index, score });
}
candidates.sort((a, b) => b.score - a.score || a.candidateId - b.candidateId);
fs.writeFileSync(path.join(directory, 'candidate-review.json'), JSON.stringify(candidates, null, 2));
console.log(JSON.stringify({ total: raw.length, candidates: candidates.length, categories: Object.fromEntries(['news', 'facts', 'memes', 'mixed'].map(category => [category, candidates.filter(item => item.category === category && item.score >= 4).length])) }));
if (process.argv.includes('--list')) for (const item of candidates) console.log(`${item.candidateId}\t${item.category}\t${item.score}\t${item.title}`);
