const SHARED_POST_MARKER = /\[roundup-post:([A-Za-z0-9_-]+)\]/;

export function createSharedPostMessage(postId: string) {
  return `Shared a post\n[roundup-post:${postId}]`;
}

export function getSharedPostId(text: string) {
  return text.match(SHARED_POST_MARKER)?.[1];
}

export function stripSharedPostMarker(text: string) {
  return text.replace(new RegExp(`\\s*${SHARED_POST_MARKER.source}`), '').trim();
}

export function sharedPostDeepLink(postId: string, isVideo: boolean) {
  return `roundup://${isVideo ? 'vid' : 'post'}/${encodeURIComponent(postId)}`;
}
