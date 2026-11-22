import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';

export function screenMotion(_reduceMotion: boolean): NativeStackNavigationOptions {
  return {
    animation: 'none',
    fullScreenGestureEnabled: true,
    gestureEnabled: true,
  };
}
