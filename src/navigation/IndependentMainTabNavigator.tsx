import React from 'react';
import { getFocusedRouteNameFromRoute, type NavigatorScreenParams } from '@react-navigation/native';
import { createMaterialTopTabNavigator, type MaterialTopTabBarProps } from '@react-navigation/material-top-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import BottomNavigation from '../components/BottomNavigation';
import { Colors } from '../theme';
import useReducedMotion from '../hooks/useReducedMotion';
import { useAppearance } from '../context/AppearanceContext';
import { isTabSwipeEnabled } from './tabSwipe';
import { screenMotion } from './screenMotion';

export type TabStackParamList = {
  HomeFeed: { focusPostId?: string } | undefined;
  HomeVideoViewer: { focusPostId: string; startAtSeconds?: number; profileAuthorId?: string };
  NearbyFeed: undefined;
  ChatsInbox: undefined;
  VidsFeed: { focusPostId?: string; startAtSeconds?: number } | undefined;
  ProfileMain: undefined;
  Conversation: { uid?: string; name?: string; avatar?: string; online?: boolean; focusMessageId?: string; roomId?: string; ownerId?: string; folder?: 'chats' | 'requests' | 'archived' } | undefined;
  ConversationInfo: { uid: string; conversationId?: string; name?: string; avatar?: string };
  ConversationSearch: { uid: string; conversationId?: string; name?: string; avatar?: string };
  Search: undefined;
  Notification: undefined;
  OtherUserProfile: { uid?: string } | undefined;
  Followers: { tab?: 'Followers' | 'Following'; userId?: string } | undefined;
  ProfilePosts: { postId: string; userId: string; section?: 'posts' | 'vids' | 'text'; source?: 'saved' };
  SharedPost: { postId: string; userId: string; focusedOnly: true };
  CreatePost: { mode?: 'brief' | 'media' | 'vid' } | undefined;
  CommentScreen: { postId?: string } | undefined;
  BriefPost: { postId: string };
  ImageViewer: { image?: string; images?: string[]; initialIndex?: number; time?: string; username?: string } | undefined;
  VideoViewer: { video?: string; title?: string } | undefined;
  EditProfile: undefined;
  PersonalInformation: undefined;
  ChangePassword: undefined;
  SavedPosts: undefined;
  HiddenPosts: undefined;
  BlockedUsers: undefined;
  Privacy: undefined;
  NotificationSettings: undefined;
  HelpSupport: undefined;
  About: undefined;
  PrivacyPolicy: undefined;
  Terms: undefined;
  DeleteAccount: undefined;
  SupportCenter: { mode?: 'bug' | 'contact' | 'faq' | 'feature' | 'help' } | undefined;
};

export type MainTabParamList = {
  Home: NavigatorScreenParams<TabStackParamList> | undefined;
  Nearby: NavigatorScreenParams<TabStackParamList> | undefined;
  Chats: NavigatorScreenParams<TabStackParamList> | undefined;
  Vids: NavigatorScreenParams<TabStackParamList> | undefined;
  Profile: NavigatorScreenParams<TabStackParamList> | undefined;
};

type ScreenLoader = () => React.ComponentType<any>;

// Metro keeps these modules in the bundle, but does not evaluate each screen
// during app startup. A screen is loaded only when its stack first opens it.
const sharedScreens: ReadonlyArray<readonly [keyof TabStackParamList, ScreenLoader]> = [
  ['NearbyFeed', () => require('../screens/NearbyScreen').default],
  ['Conversation', () => require('../screens/ConversationScreen').default],
  ['ConversationInfo', () => require('../screens/ConversationInfoScreen').default],
  ['ConversationSearch', () => require('../screens/ConversationSearchScreen').default],
  ['Search', () => require('../screens/SearchScreen').default],
  ['Notification', () => require('../screens/NotificationScreen').default],
  ['OtherUserProfile', () => require('../screens/OtherUserProfileScreen').default],
  ['Followers', () => require('../screens/FollowersScreen').default],
  ['ProfilePosts', () => require('../screens/ProfilePostsScreen').default],
  ['HomeVideoViewer', () => require('../screens/VidsScreen').default],
  ['SharedPost', () => require('../screens/ProfilePostsScreen').default],
  ['CreatePost', () => require('../screens/CreatePostScreen').default],
  ['CommentScreen', () => require('../screens/CommentScreen').default],
  ['BriefPost', () => require('../screens/CommentScreen').default],
  ['ImageViewer', () => require('../screens/ImageViewerScreen').default],
  ['VideoViewer', () => require('../screens/VideoViewerScreen').default],
  ['EditProfile', () => require('../screens/EditProfileScreen').default],
  ['PersonalInformation', () => require('../screens/settings/PersonalInformationScreen').default],
  ['ChangePassword', () => require('../screens/settings/ChangePasswordScreen').default],
  ['SavedPosts', () => require('../screens/settings/SavedPostsScreen').default],
  ['HiddenPosts', () => require('../screens/settings/HiddenPostsScreen').default],
  ['BlockedUsers', () => require('../screens/settings/BlockedUsersScreen').default],
  ['Privacy', () => require('../screens/settings/PrivacyScreen').default],
  ['NotificationSettings', () => require('../screens/settings/NotificationSettingsScreen').default],
  ['HelpSupport', () => require('../screens/settings/HelpSupportScreen').default],
  ['About', () => require('../screens/settings/AboutScreen').default],
  ['PrivacyPolicy', () => require('../screens/settings/PrivacyPolicyScreen').default],
  ['Terms', () => require('../screens/settings/TermsScreen').default],
  ['DeleteAccount', () => require('../screens/settings/DeleteAccountScreen').default],
  ['SupportCenter', () => require('../screens/settings/SupportCenterScreen').default],
] as const;

function createIndependentTabStack(
  rootName: 'HomeFeed' | 'NearbyFeed' | 'ChatsInbox' | 'VidsFeed' | 'ProfileMain',
  rootComponent: ScreenLoader,
) {
  const Stack = createNativeStackNavigator<TabStackParamList>();
  function IndependentTabStack() {
    const reduceMotion = useReducedMotion();
    const { theme } = useAppearance();
    return (
      <Stack.Navigator
        initialRouteName={rootName}
        screenOptions={{
          ...screenMotion(reduceMotion),
          contentStyle: { backgroundColor: rootName === 'VidsFeed' ? Colors.darkBackground : theme.colors.background },
          freezeOnBlur: true,
          headerShown: false,
        }}>
        <Stack.Screen name={rootName} getComponent={rootComponent} />
        {sharedScreens.filter(([name]) => name !== rootName).map(([name, component]) => (
          <Stack.Screen
            key={name}
            name={name as any}
            getComponent={component}
            options={name === 'ImageViewer' ? {
              animation: 'none',
              presentation: 'transparentModal',
              gestureEnabled: false,
              contentStyle: { backgroundColor: 'transparent' },
            } : name === 'HomeVideoViewer' ? {
              contentStyle: { backgroundColor: Colors.darkBackground },
            } : name === 'CommentScreen' ? {
              animation: reduceMotion ? 'none' : 'fade',
              contentStyle: { backgroundColor: 'transparent' },
              gestureEnabled: false,
              presentation: 'transparentModal',
            } : undefined}
          />
        ))}
      </Stack.Navigator>
    );
  }
  return IndependentTabStack;
}

const HomeStack = createIndependentTabStack('HomeFeed', () => require('../screens/HomeScreen').default);
const NearbyStack = createIndependentTabStack('NearbyFeed', () => require('../screens/NearbyScreen').default);
const ChatsStack = createIndependentTabStack('ChatsInbox', () => require('../screens/ChatsScreen').default);
const VidsStack = createIndependentTabStack('VidsFeed', () => require('../screens/VidsScreen').default);
const ProfileStack = createIndependentTabStack('ProfileMain', () => require('../screens/ProfileScreen').default);
const Tab = createMaterialTopTabNavigator<MainTabParamList>();
function isAtTabRoot(route: Parameters<typeof getFocusedRouteNameFromRoute>[0]) {
  return isTabSwipeEnabled(
    route.name as keyof MainTabParamList,
    getFocusedRouteNameFromRoute(route),
  );
}

function renderTabBar({ state, navigation }: MaterialTopTabBarProps) {
  const activeRoute = state.routes[state.index];
  const focusedScreen = getFocusedRouteNameFromRoute(activeRoute) || '';
  if (['CommentScreen', 'BriefPost', 'Conversation', 'ConversationInfo', 'ConversationSearch', 'SharedPost', 'Search', 'Notification', 'ImageViewer', 'VideoViewer',
    'EditProfile', 'PersonalInformation', 'ChangePassword', 'SavedPosts', 'HiddenPosts', 'BlockedUsers', 'Privacy', 'NotificationSettings',
    'HelpSupport', 'About', 'PrivacyPolicy', 'Terms', 'DeleteAccount', 'SupportCenter'].includes(focusedScreen)) return null;
  const activeTab = activeRoute.name as keyof MainTabParamList;
  return <BottomNavigation activeTab={activeTab} navigation={navigation} theme={activeTab === 'Vids' || focusedScreen === 'HomeVideoViewer' ? 'dark' : 'light'} />;
}

export default function IndependentMainTabNavigator() {
  const reduceMotion = useReducedMotion();
  const [preloadDistance, setPreloadDistance] = React.useState(0);
  React.useEffect(() => {
    // Paint Home first; mounting adjacent tabs must not block the first frame. Keep adjacent-page
    // previews warmed once initial UI work has settled.
    const task = setTimeout(() => setPreloadDistance(1), 1000);
    return () => clearTimeout(task);
  }, []);
  return (
      <Tab.Navigator
        initialRouteName="Home"
        tabBarPosition="bottom"
        screenOptions={({ route }) => ({ animationEnabled: !reduceMotion, lazy: true, lazyPreloadDistance: preloadDistance, swipeEnabled: isAtTabRoot(route) })}
        backBehavior="initialRoute"
        tabBar={renderTabBar}>
        <Tab.Screen name="Home" component={HomeStack} />
        <Tab.Screen name="Chats" component={ChatsStack} />
        <Tab.Screen
          name="Vids"
          component={VidsStack}
          options={{ sceneStyle: { backgroundColor: Colors.darkBackground } }}
        />
        <Tab.Screen name="Nearby" component={NearbyStack} />
        <Tab.Screen name="Profile" component={ProfileStack} />
      </Tab.Navigator>
  );
}
