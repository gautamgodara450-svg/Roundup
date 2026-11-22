import React from 'react';
import { DeviceEventEmitter, Linking, NativeModules, View } from 'react-native';

import { NavigationContainer, type LinkingOptions } from '@react-navigation/native';
import {
  createNativeStackNavigator,
} from '@react-navigation/native-stack';

// Main Screens
import MainTabNavigator from './IndependentMainTabNavigator';
import { handleNavigationReady, navigationRef, openUriTarget, setPushNavigationEnabled } from './navigationRef';
import { parseRoundupUri } from './uriRouter';
import type { RootStackParamList } from './types';
import { hasRememberedSession } from '../services/appwriteAuth';
import { startupSnapshot } from '../services/startupSnapshot';
import { roundupNavigationTheme } from '../theme';
import useReducedMotion from '../hooks/useReducedMotion';
import { useAppearance } from '../context/AppearanceContext';
import { screenMotion } from './screenMotion';


import { useAppActions } from '../context/AppDataContext';

const Stack = createNativeStackNavigator<RootStackParamList>();
type StartupDestination = 'MainTabs' | 'Login';

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['roundup://'],
  async getInitialURL() {
    const url = await Linking.getInitialURL();
    if (url && parseRoundupUri(url)) {
      openUriTarget(url);
      return null;
    }
    return url;
  },
  subscribe(listener) {
    const subscription = Linking.addEventListener('url', ({ url }) => {
      if (!parseRoundupUri(url) || !openUriTarget(url)) listener(url);
    });
    return () => subscription.remove();
  },
  config: {
    screens: {
      MainTabs: {
        screens: {
          Home: { screens: {
            HomeFeed: 'post/:focusPostId?',
            CommentScreen: 'comments/:postId',
            BriefPost: 'brief/:postId',
            CreatePost: 'create/:mode?',
            Notification: 'notifications',
            Search: 'search',
          } },
          Vids: { screens: { VidsFeed: 'vid/:focusPostId' } },
          Nearby: { screens: { NearbyFeed: 'nearby' } },
          Chats: { screens: { ChatsInbox: 'chats', Conversation: 'chat/:uid', ConversationInfo: 'chat-info/:uid', ConversationSearch: 'chat-search/:uid' } },
          Profile: { screens: {
            ProfileMain: 'me',
            OtherUserProfile: 'profile/:uid',
            Followers: 'followers/:userId?',
          } },
        },
      },
      ResetPassword: 'reset-password',
    },
  },
};
export default function AppNavigator() {
  const { theme } = useAppearance();
  const navigationTheme = React.useMemo(() => ({
    ...roundupNavigationTheme,
    dark: theme.dark,
    colors: {
      ...roundupNavigationTheme.colors,
      background: theme.colors.background,
      card: theme.colors.surface,
      border: theme.colors.outlineVariant,
      text: theme.colors.onSurface,
      primary: theme.colors.primary,
      notification: theme.colors.error,
    },
  }), [theme]);
  const reduceMotion = useReducedMotion();
  const { resetAppData } = useAppActions();
  const [startupDestination, setStartupDestination] = React.useState<StartupDestination | null>(() =>
    startupSnapshot.rememberedSession === undefined ? null : startupSnapshot.rememberedSession ? 'MainTabs' : 'Login');

  React.useEffect(() => {
    let active = true;
    const finish = (destination: StartupDestination) => {
      if (!active) return;
      setPushNavigationEnabled(destination === 'MainTabs', destination === 'Login');
      setStartupDestination(destination);
    };

    // The signed-in screens validate the live session themselves. Do not hold
    // a cold start on a network request before showing Login or the cached feed.
    hasRememberedSession()
      .then(remembered => finish(remembered ? 'MainTabs' : 'Login'))
      .catch(() => finish('Login'));
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('roundup:session-expired', () => {
      resetAppData();
      setPushNavigationEnabled(false, true);
      if (!navigationRef.isReady()) return;
      const currentRoute = navigationRef.getCurrentRoute()?.name;
      if (['Login', 'Signup', 'ForgotPassword', 'ResetPassword'].includes(currentRoute || '')) return;
      navigationRef.resetRoot({ index: 0, routes: [{ name: 'Login' }] });
    });
    return () => subscription.remove();
  }, [resetAppData]);

  // Wait only for the local session decision; there is no branded splash route.
  if (!startupDestination) return <View style={{ flex: 1, backgroundColor: theme.colors.background }} />;

  return (

    <NavigationContainer linking={linking} ref={navigationRef} onReady={() => {
      handleNavigationReady();
      NativeModules.RoundupWindow?.completeStartup(theme.colors.background, theme.dark);
    }} theme={navigationTheme}>

      <Stack.Navigator
        initialRouteName={startupDestination}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
          ...screenMotion(reduceMotion),
        }}>

        {/* Authentication */}

        <Stack.Screen
          name="Login"
          getComponent={() => require('../screens/LoginScreen').default}
        />

        <Stack.Screen
          name="Signup"
          getComponent={() => require('../screens/SignupScreen').default}
        />

        <Stack.Screen
          name="ForgotPassword"
          getComponent={() => require('../screens/ForgotPasswordScreen').default}
        />

        <Stack.Screen
          name="ResetPassword"
          getComponent={() => require('../screens/ResetPasswordScreen').default}
        />

        <Stack.Screen
          name="CompleteProfile"
          getComponent={() => require('../screens/CompleteProfileScreen').default}
          options={{ gestureEnabled: false }}
        />

        

        {/* Main */}

        <Stack.Screen
          name="MainTabs"
          component={MainTabNavigator}
        />

        <Stack.Screen
          name="Conversation"
          getComponent={() => require('../screens/ConversationScreen').default}
        />

        <Stack.Screen
          name="ConversationInfo"
          getComponent={() => require('../screens/ConversationInfoScreen').default}
        />

        <Stack.Screen
          name="ConversationSearch"
          getComponent={() => require('../screens/ConversationSearchScreen').default}
        />

        <Stack.Screen
          name="Search"
          getComponent={() => require('../screens/SearchScreen').default}
        />

        <Stack.Screen
          name="Notification"
          getComponent={() => require('../screens/NotificationScreen').default}
        />

        {/* Profile */}

        <Stack.Screen
          name="OtherUserProfile"
          getComponent={() => require('../screens/OtherUserProfileScreen').default}
        />

        <Stack.Screen
          name="Followers"
          getComponent={() => require('../screens/FollowersScreen').default}
        />

        <Stack.Screen
          name="ProfilePosts"
          getComponent={() => require('../screens/ProfilePostsScreen').default}
        />

        {/* Posts */}

        <Stack.Screen
          name="CreatePost"
          getComponent={() => require('../screens/CreatePostScreen').default}
        />

       
       
       
        <Stack.Screen
          name="CommentScreen"
          getComponent={() => require('../screens/CommentScreen').default}
          options={{
            animation: reduceMotion ? 'none' : 'fade',
            contentStyle: { backgroundColor: 'transparent' },
            gestureEnabled: false,
            presentation: 'transparentModal',
          }}
        />

        <Stack.Screen
          name="ImageViewer"
          getComponent={() => require('../screens/ImageViewerScreen').default}
          options={{ animation: 'none', presentation: 'transparentModal', contentStyle: { backgroundColor: 'transparent' }, gestureEnabled: false }}
        />

        <Stack.Screen
          name="VideoViewer"
          getComponent={() => require('../screens/VideoViewerScreen').default}
        />

        {/* Settings */}

        <Stack.Screen
          name="EditProfile"
          getComponent={() => require('../screens/EditProfileScreen').default}
        />

        <Stack.Screen
          name="PersonalInformation"
          getComponent={() => require('../screens/settings/PersonalInformationScreen').default}
        />
        <Stack.Screen
          name="ChangePassword"
          getComponent={() => require('../screens/settings/ChangePasswordScreen').default}
        />

        <Stack.Screen
          name="SavedPosts"
          getComponent={() => require('../screens/settings/SavedPostsScreen').default}
        />
        <Stack.Screen
          name="HiddenPosts"
          getComponent={() => require('../screens/settings/HiddenPostsScreen').default}
        />

        <Stack.Screen
          name="BlockedUsers"
          getComponent={() => require('../screens/settings/BlockedUsersScreen').default}
        />

        <Stack.Screen
          name="Privacy"
          getComponent={() => require('../screens/settings/PrivacyScreen').default}
        />

        <Stack.Screen
          name="NotificationSettings"
          getComponent={() => require('../screens/settings/NotificationSettingsScreen').default}
        />

        <Stack.Screen
          name="HelpSupport"
          getComponent={() => require('../screens/settings/HelpSupportScreen').default}
        />

        <Stack.Screen
          name="About"
          getComponent={() => require('../screens/settings/AboutScreen').default}
        />

        <Stack.Screen
          name="PrivacyPolicy"
          getComponent={() => require('../screens/settings/PrivacyPolicyScreen').default}
        />

        <Stack.Screen
          name="Terms"
          getComponent={() => require('../screens/settings/TermsScreen').default}
        />

        <Stack.Screen
          name="DeleteAccount"
          getComponent={() => require('../screens/settings/DeleteAccountScreen').default}
        />

        <Stack.Screen
          name="SupportCenter"
          getComponent={() => require('../screens/settings/SupportCenterScreen').default}
        />
        <Stack.Screen name="AppearanceSetup" getComponent={() => require('../screens/AppearanceSetupScreen').default} />
                {/* End */}

      </Stack.Navigator>

    </NavigationContainer>

  );

}
