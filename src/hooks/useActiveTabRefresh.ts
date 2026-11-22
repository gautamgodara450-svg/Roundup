import { useEffect, useRef } from 'react';

/** Refresh the focused root screen when its already-selected bottom tab is tapped. */
export default function useActiveTabRefresh(
  navigation: any,
  refresh: () => void | Promise<void>,
  enabled = true,
) {
  const refreshRef = useRef(refresh);
  const inFlightRef = useRef(false);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!enabled) return;
    let tabNavigation = navigation;
    while (tabNavigation && tabNavigation.getState?.().type !== 'tab') {
      tabNavigation = tabNavigation.getParent?.();
    }
    if (!tabNavigation) return;
    return tabNavigation.addListener('tabPress', (event: any) => {
      if (!event.data?.behavior?.scrollToTop || !navigation.isFocused?.() || inFlightRef.current) return;
      requestAnimationFrame(() => {
        if (!navigation.isFocused?.() || event.defaultPrevented || inFlightRef.current) return;
        inFlightRef.current = true;
        Promise.resolve()
          .then(() => refreshRef.current())
          .catch(() => undefined)
          .finally(() => { inFlightRef.current = false; });
      });
    });
  }, [enabled, navigation]);
}
