export const ARTICLE_TITLE_PREFIX = '__roundup_article_title__:';

export function splitPostCaption(value = '') {
  if (!value.startsWith(ARTICLE_TITLE_PREFIX)) return { body: value, title: '' };
  const newlineIndex = value.indexOf('\n');
  const encodedTitle = value.slice(
    ARTICLE_TITLE_PREFIX.length,
    newlineIndex === -1 ? undefined : newlineIndex,
  );
  try {
    return {
      body: newlineIndex === -1 ? '' : value.slice(newlineIndex + 1).trim(),
      title: decodeURIComponent(encodedTitle),
    };
  } catch {
    return { body: value, title: '' };
  }
}

export function formatPostCaption(title: string | undefined, body: string) {
  const cleanTitle = title?.trim() || '';
  const cleanBody = body.trim();
  return cleanTitle
    ? `${ARTICLE_TITLE_PREFIX}${encodeURIComponent(cleanTitle)}\n${cleanBody}`
    : cleanBody;
}

export const countWords = (value: string) => value.trim() ? value.trim().split(/\s+/).length : 0;
