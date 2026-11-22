/* Build offline editorial assets/manifest only. Publishing uses the authenticated Appwrite connector. */
const fs = require('node:fs');
const path = require('node:path');
const { groups, sources, validate } = require('./editorial-content.cjs');

validate();
const projectId = '6a5c549c000d43db7b2b';
const endpoint = 'https://sgp.cloud.appwrite.io/v1';
const directory = path.resolve(__dirname, '../artifacts/editorial-2026-11-21');
fs.mkdirSync(directory, { recursive: true });
const mediaUrl = fileId => `${endpoint}/storage/buckets/media/files/${fileId}/view?project=${projectId}`;
const palette = [
  ['#E8DFD0', '#202C2A'], ['#D8E3EF', '#152A42'], ['#EDD7E1', '#48253C'],
  ['#DCE4D3', '#263D25'], ['#E7DFF0', '#35274C'], ['#F0E1C9', '#47301C'],
];
const files = [];
const profiles = groups.map((group, index) => {
  const fileId = `rqedav_${group.username.slice(3)}`;
  files.push({
    id: fileId, authorId: group.id, kind: 'avatar', title: group.name,
    text: group.name.split(' ').map(part => part[0]).slice(0, 2).join(''),
    background: palette[index % palette.length][0], foreground: palette[index % palette.length][1],
    path: path.join(directory, `${fileId}.png`), mime: 'image/png',
  });
  return {
    $id: group.id, $permissions: ['read("users")'],
    name: group.name, username: group.username, bio: group.bio, avatarUrl: mediaUrl(fileId), isPrivate: false,
  };
});
const posts = [];
const audit = [];
// Round-robin order prevents a single editorial page monopolising the latest feed.
for (let index = 0; index < 20; index += 1) {
  for (const [groupIndex, group] of groups.entries()) {
    const post = group.posts[index];
    if (!post) continue;
    const id = `${group.id}_${String(index + 1).padStart(2, '0')}`;
    const illustrated = ['facts', 'memes'].includes(group.category);
    const source = post.source ? sources[post.source] : undefined;
    const body = `${post.text}${source ? `\n\nSource: ${source}` : ''}\n\n#${group.category === 'news-politics' ? 'Explained' : group.category === 'memes' ? 'OriginalHumour' : group.category === 'facts' ? 'LearnSomething' : 'Conversation'}`;
    const caption = illustrated ? `${post.title}\n\n${body}` : `__roundup_article_title__:${encodeURIComponent(post.title)}\n${body}`;
    const fileId = illustrated ? `rqed_${group.username.slice(3)}_${String(index + 1).padStart(2, '0')}` : undefined;
    if (illustrated) {
      files.push({
        id: fileId, authorId: group.id, kind: group.category, title: post.title, text: post.text,
        credit: `@${group.username}`, background: palette[(groupIndex + index) % palette.length][0],
        foreground: palette[(groupIndex + index) % palette.length][1],
        path: path.join(directory, `${fileId}.jpg`), mime: 'image/jpeg',
      });
    }
    posts.push({
      $id: id,
      $permissions: ['read("users")', `update("user:${group.id}")`, `delete("user:${group.id}")`],
      authorId: group.id, caption, mediaType: illustrated ? 'image' : 'text',
      mediaUrl: fileId ? mediaUrl(fileId) : '',
      mediaUrls: fileId ? [mediaUrl(fileId)] : [], mediaTypes: fileId ? ['image'] : [],
      visibility: 'public', likeCount: 0, dislikeCount: 0, commentCount: 0, viewCount: 0, shareCount: 0, saveCount: 0,
      interactionSettings: JSON.stringify({ comments: true, nowFeed: false, likeCount: false, dislikeCount: true, saveCount: true, shareCount: true, viewCount: true }),
    });
    audit.push({ id, authorId: group.id, category: group.category, title: post.title, source: source || null });
  }
}
const manifest = {
  version: 1, collection: 'roundup-editorial-2026-11-21', projectId,
  researchedAt: '2026-11-21', ...validate(),
  users: groups.map(group => ({ user_id: group.id, name: group.name })),
  profiles, posts, files, audit,
};
for (const post of posts) {
  if (post.$id.length > 36 || post.caption.length > 4000 || JSON.parse(post.interactionSettings).likeCount !== false) throw new Error(`Invalid row ${post.$id}`);
}
fs.writeFileSync(path.join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ ...validate(), files: files.length, manifest: path.join(directory, 'manifest.json') }));
