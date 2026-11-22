/* Public source discovery only: no backend writes, no login or access-control bypass. */
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../artifacts/editorial-ready-posts-2026-11-21/research');
const sources = [
  ['logical-indian', 'https://thelogicalindian.com/wp-json/wp/v2/posts?per_page=100&_embed'],
  ['better-india', 'https://thebetterindia.com/wp-json/wp/v2/posts?per_page=100&_embed'],
  ['pib-graphics', 'https://www.pib.gov.in/Infographics.aspx'],
  ['meme-gallery', 'https://cheezburger.com/46772229/your-weekly-monday-morning-meeting-of-21-work-memes-to-help-employees-kick-off-the-workweek-with-a'],
  ['nasa-graphics', 'https://images-api.nasa.gov/search?q=infographic&media_type=image&page_size=100'],
];
async function main() {
  fs.mkdirSync(directory, { recursive: true });
  for (const [id, url] of sources) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'RoundupContentReview/1.0' } });
      console.log(`${id}: ${response.status}`);
      if (!response.ok) continue;
      const body = await response.text();
      fs.writeFileSync(path.join(directory, `${id}.txt`), body);
      console.log(`${id}: ${body.length} bytes`);
    } catch (error) { console.log(`${id}: ${error.message}`); }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
