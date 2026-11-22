import { useCallback, useRef } from 'react';

/** Keep dismissal ownership until press-up, even if closing rerenders the UI. */
export default function useDismissOnlyTouch(expandedId: string | undefined, dismiss: () => void) {
  const dismissedByTouch = useRef<string | undefined>(undefined);
  const beginTouch = useCallback((id: string) => {
    dismissedByTouch.current = expandedId === id ? id : undefined;
    if (dismissedByTouch.current) dismiss();
  }, [dismiss, expandedId]);
  const consumePress = useCallback((id: string) => {
    if (dismissedByTouch.current !== id) return false;
    dismissedByTouch.current = undefined;
    return true;
  }, []);
  return { beginTouch, consumePress };
}
