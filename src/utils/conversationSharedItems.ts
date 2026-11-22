import type { MessageRow } from '../services/appwriteContent';
import { getSharedPostId } from './postSharing';
import { parseChatMediaGroup } from './chatMediaGroup';

export type SharedItem = {
  id: string;
  kind: 'image' | 'video' | 'link' | 'post';
  uri: string;
  createdAt: string;
};

const webLinkPattern = /https?:\/\/[^\s<>]+/gi;

export function sharedItemsFromMessages(rows: MessageRow[]): SharedItem[] {
  return [...rows].reverse().flatMap(row => {
    const text = (row.text || '').replace(/^\[roundup-reply:[A-Za-z0-9_.-]{1,64}\]\s*/, '');
    const createdAt = row.$createdAt || '';
    const postId = getSharedPostId(text);
    const result: SharedItem[] = [];
    if (postId) result.push({ id: `${row.$id}:post`, kind: 'post', uri: postId, createdAt });
    const group = parseChatMediaGroup(text);
    if (group.length) {
      group.forEach((media, index) => result.push({ id: `${row.$id}:media:${index}`, kind: media.isVideo ? 'video' : 'image', uri: media.uri, createdAt }));
    } else if (row.mediaUrl && !text.startsWith('Voice message')) {
      result.push({ id: `${row.$id}:media`, kind: text.startsWith('[video]') ? 'video' : 'image', uri: row.mediaUrl, createdAt });
    }
    for (const [index, match] of [...text.matchAll(webLinkPattern)].entries()) {
      const uri = match[0].replace(/[),.!?]+$/, '');
      if (uri.startsWith('https://stream.mux.com/') || uri.startsWith('http://stream.mux.com/')) continue;
      result.push({ id: `${row.$id}:link:${index}`, kind: 'link', uri, createdAt });
    }
    return result;
  });
}
