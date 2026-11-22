/**
 * @format
 */

import 'react-native-gesture-handler';
import { AppRegistry } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import { getMessaging, setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import notifee, { EventType } from '@notifee/react-native';
import { name as appName } from './app.json';

// Display Android data-only pushes with the same actionable UI as foreground
// alerts. Legacy/iOS notification payloads remain owned by the OS.
setBackgroundMessageHandler(getMessaging(getApp()), async message => {
  const { handleBackgroundPushMessage } = await import('./src/services/pushNotifications');
  await handleBackgroundPushMessage(message);
});

// Foreground FCM messages are displayed through Notifee. If the user taps one
// after Roundup moves to the background, preserve its target until navigation
// is ready instead of opening a generic screen.
notifee.onBackgroundEvent(async event => {
  const { handleNotificationAction } = await import('./src/services/notificationActions');
  if (await handleNotificationAction(event)) return;
  const { type, detail } = event;
  if (type === EventType.PRESS) {
    const { openPushTarget } = await import('./src/navigation/navigationRef');
    openPushTarget(detail.notification?.data);
  }
});

AppRegistry.registerComponent(appName, () => require('./App').default);
AppRegistry.registerHeadlessTask('RoundupNearbyLocation', () => async sample => {
  const { handleBackgroundNearbyLocation } = await import('./src/services/backgroundNearbyPresence');
  await handleBackgroundNearbyLocation(sample);
});
