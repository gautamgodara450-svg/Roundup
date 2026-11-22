import { parseChatMediaGroup } from './chatMediaGroup';
import { getSharedProfileId } from './profileSharing';

export function describeChatMedia(count: number, videoCount: number) {
  const photoCount = count - videoCount;
  if (!photoCount) return `Sent ${videoCount} video${videoCount === 1 ? '' : 's'}`;
  if (!videoCount) return `Sent ${photoCount} photo${photoCount === 1 ? '' : 's'}`;
  return `Sent ${photoCount} photo${photoCount === 1 ? '' : 's'} and ${videoCount} video${videoCount === 1 ? '' : 's'}`;
}

export function chatInboxMessagePreview(text: string, mediaUrl = '') {
  const visible = text.replace(/^\[roundup-reply:[A-Za-z0-9_.-]{1,64}\]\s*/, '').trim();
  const group = parseChatMediaGroup(visible);
  if (group.length) return describeChatMedia(group.length, group.filter(item => item.isVideo).length);
  if (/\[roundup-post:[A-Za-z0-9_-]+\]/.test(visible)) return 'Shared a post';
  if (getSharedProfileId(visible)) return 'Shared a profile';
  if (visible.startsWith('[video]')) return 'Sent a video';
  if (!visible && mediaUrl) return 'Sent a photo';
  return visible.slice(0, 180);
}
