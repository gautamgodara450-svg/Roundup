import React, { useEffect } from 'react';
import { LogBox, NativeModules, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import { PaperProvider } from 'react-native-paper';
import { enableFreeze, enableScreens } from 'react-native-screens';
import AppNavigator from './src/navigation/AppNavigator';
import AppErrorBoundary from './src/components/AppErrorBoundary';
import RoundupAlertHost from './src/components/RoundupAlertHost';
import { AppDataProvider } from './src/context/AppDataContext';
import { MediaPlaybackProvider } from './src/context/MediaPlaybackContext';
import { installRoundupAlertBridge } from './src/services/roundupAlert';
import { AppearanceProvider, themeForAppearance, useAppearance } from './src/context/AppearanceContext';
import RoundupStatusBar from './src/components/RoundupStatusBar';
import ActionFeedbackHost from './src/components/ActionFeedbackHost';

enableScreens(true);
enableFreeze(true);
LogBox.ignoreLogs([
  'SafeAreaView has been deprecated',
  'This method is deprecated (as well as all React Native Firebase namespaced API)',
]);
installRoundupAlertBridge();

function AppContent() {
  const { theme, ready, paletteId, darkMode } = useAppearance();
  useEffect(() => {
    if (!ready) return;
    NativeModules.RoundupWindow?.setAppearance(theme.colors.background, theme.dark);
    NativeModules.RoundupWindow?.saveStartupPreferences?.(paletteId, darkMode);
    NativeModules.RoundupWindow?.saveStartupAppearance(
      themeForAppearance(paletteId).colors.background,
      themeForAppearance(paletteId, true).colors.background,
      darkMode,
    );
  }, [ready, theme, paletteId, darkMode]);
  useEffect(() => {
    let disposed = false;
    let unsubscribe: () => void = () => undefined;
    // Notification channels/listeners are important, but creating them during
    // the first navigation frame competes with cached feed/profile rendering
    // on slower Android devices. Install them as soon as initial interactions
    // settle; background handlers remain registered natively in index.js.
    const startupTask = setTimeout(() => {
      import('./src/services/pushNotifications')
        .then(({ initialisePushNotifications }) => initialisePushNotifications())
        .then(cleanup => {
          if (disposed) {
            cleanup();
            return;
          }
          unsubscribe = cleanup;
        })
        .catch(() => undefined);
    }, 500);

    return () => {
      disposed = true;
      clearTimeout(startupTask);
      unsubscribe();
    };
  }, []);

  if (!ready) return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <RoundupStatusBar
        base
        animated={false}
        backgroundColor={theme.colors.background}
        barStyle={theme.dark ? 'light-content' : 'dark-content'}
        hidden={false}
        translucent={false}
      />
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <PaperProvider theme={theme}>
          <AppDataProvider>
            <MediaPlaybackProvider>
              <AppErrorBoundary>
                <AppNavigator />
              </AppErrorBoundary>
              <RoundupAlertHost />
              <ActionFeedbackHost />
            </MediaPlaybackProvider>
          </AppDataProvider>
        </PaperProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default function App() {
  return <AppearanceProvider><AppContent /></AppearanceProvider>;
}
