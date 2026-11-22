const PROFILE_LINK = /(?:^|\s)roundup:\/\/profile\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})(?=\s|$)/;

export function getSharedProfileId(text: string): string | undefined {
  return text.match(PROFILE_LINK)?.[1];
}

export function sharedProfileDeepLink(userId: string): string {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(userId) ? `roundup://profile/${userId}` : '';
}

export function createSharedProfileMessage(userId: string): string {
  const link = sharedProfileDeepLink(userId);
  if (!link) throw new Error('This profile is unavailable.');
  return `Shared a profile\n${link}`;
}
