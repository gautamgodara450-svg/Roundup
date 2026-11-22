import { useCallback, useRef } from 'react';
import { DeviceEventEmitter, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { initialScrollVisibility, nextScrollVisibility } from '../utils/scrollVisibility';

export const NAVIGATION_COMPACT_EVENT = 'roundup:navigation-compact';
export type NavigationScrollTab = 'Home' | 'Nearby' | 'Chats' | 'Vids' | 'Profile';
const compactByTab = new Map<NavigationScrollTab, boolean>();

export function setNavigationCompact(tab: NavigationScrollTab, compact: boolean) {
  if ((compactByTab.get(tab) ?? false) === compact) return;
  compactByTab.set(tab, compact);
  DeviceEventEmitter.emit(NAVIGATION_COMPACT_EVENT, { tab, compact });
}

/** Direction changes emit at most once per transition, never React state per frame. */
export default function useNavigationScrollMotion(tab: NavigationScrollTab) {
  const state = useRef(initialScrollVisibility);
  const onOffset = useCallback((y: number) => {
    state.current = nextScrollVisibility(state.current, y, 28);
    setNavigationCompact(tab, !state.current.visible);
  }, [tab]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onOffset(event.nativeEvent.contentOffset.y);
  }, [onOffset]);
  return { onOffset, onScroll };
}
