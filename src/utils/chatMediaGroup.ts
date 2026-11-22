import { getAppwriteFileViewUrl } from '../services/appwrite';

export type ChatMediaItem = { uri: string; isVideo: boolean };

const marker = /\[roundup-media:([A-Za-z0-9_.,-]+)\]/;

export function parseChatMediaGroup(text: string): ChatMediaItem[] {
  const encoded = text.match(marker)?.[1];
  if (!encoded) return [];
  return encoded.split(',').map(part => {
    const match = part.match(/^([A-Za-z0-9_.-]{1,64})\.([iv])$/);
    return match ? { uri: getAppwriteFileViewUrl(match[1]), isVideo: match[2] === 'v' } : null;
  }).filter((item): item is ChatMediaItem => Boolean(item));
}

export function stripChatMediaGroup(text: string) {
  return text.replace(marker, '').trim();
}
