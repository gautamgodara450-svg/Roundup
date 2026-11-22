import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, type EmitterSubscription } from 'react-native';

// Motion is a device preference, not component-local state. One native listener
// serves every pressable, sheet and screen that reads it.
let reducedMotion = false;
let nativeSubscription: EmitterSubscription | undefined;
let subscriptionGeneration = 0;
const listeners = new Set<() => void>();

const getSnapshot = () => reducedMotion;

function updateReducedMotion(enabled: boolean) {
  if (reducedMotion === enabled) return;
  reducedMotion = enabled;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    const generation = ++subscriptionGeneration;
    let receivedChangeEvent = false;
    nativeSubscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      receivedChangeEvent = true;
      updateReducedMotion(enabled);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then(enabled => {
        // A late initial query must not overwrite a newer system event.
        if (generation === subscriptionGeneration && !receivedChangeEvent) updateReducedMotion(enabled);
      })
      .catch(() => undefined);
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      subscriptionGeneration += 1;
      nativeSubscription?.remove();
      nativeSubscription = undefined;
    }
  };
}

/** Mirrors OS Reduce Motion using one native subscription across the app. */
export default function useReducedMotion() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
