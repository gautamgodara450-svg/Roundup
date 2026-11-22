import { useEffect, useRef } from 'react';

/** One automatic retry per viewport visit; quick re-entry respects a cooldown. */
export default function useVisibleMediaRetry(visible: boolean, failed: boolean, retry: () => void | Promise<void>, mediaKey: string) {
  const latestRetry = useRef(retry);
  latestRetry.current = retry;
  const visit = useRef({ key: mediaKey, attempted: false, lastAttempt: -Infinity });
  useEffect(() => {
    if (visit.current.key !== mediaKey) visit.current = { key: mediaKey, attempted: false, lastAttempt: -Infinity };
    if (!visible) {
      visit.current.attempted = false;
      return;
    }
    if (!failed || visit.current.attempted) return;
    const timer = setTimeout(() => {
      visit.current.attempted = true;
      visit.current.lastAttempt = Date.now();
      Promise.resolve().then(() => latestRetry.current()).catch(() => undefined);
    }, Math.max(0, 3_000 - (Date.now() - visit.current.lastAttempt)));
    return () => clearTimeout(timer);
  }, [failed, mediaKey, visible]);
}
