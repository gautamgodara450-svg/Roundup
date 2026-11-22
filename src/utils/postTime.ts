export function formatPostTime(value?: string) {
  if (!value) return 'Now';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return 'Now';

  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1_000));
  if (elapsedSeconds < 60) return 'Now';
  const minutes = Math.floor(elapsedSeconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString([], { day: 'numeric', month: 'short' });
}
