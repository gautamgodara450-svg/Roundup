import React, { useEffect, useRef } from 'react';

import { Animated, DeviceEventEmitter, Image, View, StyleSheet } from 'react-native';
import { Text } from './AppText';

import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import {
  MapPin,
  SquarePlay,
  MessageCircle,
  UserRound,
} from 'lucide-react-native';
import CatAvatar from './CatAvatar';
import { useAppProfile } from '../context/AppDataContext';
import { Colors, Layout, Radius, Spacing, roundupDarkTheme } from '../theme';
import MotionPressable from './MotionPressable';
import useReducedMotion from '../hooks/useReducedMotion';
import Motion from '../theme/motion';
import { useAppearance } from '../context/AppearanceContext';
import useChatBadgeCounts from '../hooks/useChatBadgeCounts';
import { NAVIGATION_COMPACT_EVENT, setNavigationCompact, type NavigationScrollTab } from '../hooks/useNavigationScrollMotion';

function HomeIcon({ size = 24, color = Colors.text, fill = 'transparent', strokeWidth = 2 }: any) {
  const isFilled = fill !== 'transparent';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {isFilled ? (
        <Path d="M3 9 12 2l9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" fill={color} />
      ) : (
        <Path d="M3 9 12 2l9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" />
      )}
    </Svg>
  );
}

type TabName =
  | 'Home'
  | 'Nearby'
  | 'Vids'
  | 'Chats'
  | 'Profile';

interface BottomNavigationProps {
  activeTab?: TabName;
  navigation: any;
  theme?: 'light' | 'dark';
}

const TABS = [
  { key: 'Home', label: 'Home', screen: 'Home', icon: HomeIcon },
  { key: 'Chats', label: 'Chats', screen: 'Chats', icon: MessageCircle },
  { key: 'Vids', label: 'Vids', screen: 'Vids', icon: SquarePlay },
  { key: 'Nearby', label: 'Nearby', screen: 'Nearby', icon: MapPin },
  { key: 'Profile', label: 'Profile', screen: 'Profile', icon: UserRound },
] as const;

function ProfileTabAvatar({ active, seed, theme, uri }: {
  active: boolean;
  seed: string;
  theme: 'light' | 'dark';
  uri?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  useEffect(() => setFailed(false), [uri]);
  const borderColor = active ? theme === 'dark' ? Colors.darkText : Colors.text : 'transparent';
  if (uri && !failed) {
    return <Image source={{ uri }} style={[styles.profileAvatar, { borderColor }]} onError={() => setFailed(true)} />;
  }
  return (
    <View style={[styles.profileAvatarFallback, { borderColor }]}>
      <CatAvatar seed={seed} size={24} />
    </View>
  );
}

const NavigationTabButton = React.memo(function NavigationTabButtonView({ tab, active, onNavigate, profile, reduceMotion, theme, indicatorColor, unreadChats, badgeColor }: {
  active: boolean;
  onNavigate: (screen: string) => void;
  profile: { avatar?: string; name?: string; username?: string };
  reduceMotion: boolean;
  tab: (typeof TABS)[number];
  theme: 'light' | 'dark';
  indicatorColor: string;
  unreadChats: number;
  badgeColor: string;
}) {
  const Icon = tab.icon;
  const useSolidActiveIcon = active && (tab.key === 'Home' || tab.key === 'Chats');
  const indicatorProgress = useRef(new Animated.Value(active ? 1 : 0)).current;

  useEffect(() => {
    indicatorProgress.stopAnimation();
    if (reduceMotion) {
      indicatorProgress.setValue(active ? 1 : 0);
      return;
    }
    Animated.timing(indicatorProgress, {
      duration: Motion.normal,
      toValue: active ? 1 : 0,
      isInteraction: false,
      useNativeDriver: true,
    }).start();
  }, [active, indicatorProgress, reduceMotion]);

  return (
    <MotionPressable
      accessibilityRole="button"
      accessibilityLabel={tab.key === 'Chats' && unreadChats > 0 ? `Chats, ${unreadChats} unread messages` : tab.label}
      accessibilityState={{ selected: active }}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      pressedOpacity={0.82}
      pressedScale={0.96}
      style={styles.tab}
      onPress={() => onNavigate(tab.screen)}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.activeIndicator,
          { backgroundColor: indicatorColor },
          {
            opacity: indicatorProgress,
            transform: [{ scaleX: indicatorProgress.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }],
          },
        ]}
      />
      <View style={styles.tabIcon}>
        {tab.key === 'Profile' ? (
          <ProfileTabAvatar
            active={active}
            seed={profile.username || profile.name || 'roundup'}
            theme={theme}
            uri={profile.avatar}
          />
        ) : (
          <Icon
            size={24}
            strokeWidth={2.15}
            color={active ? theme === 'dark' ? Colors.darkText : Colors.text : theme === 'dark' ? Colors.darkSubText : Colors.subText}
            fill={useSolidActiveIcon ? theme === 'dark' ? Colors.darkText : Colors.text : 'transparent'}
          />
        )}
        {tab.key === 'Chats' && unreadChats > 0 ? (
          <View style={[styles.chatBadge, { backgroundColor: badgeColor }]}>
            <Text style={styles.chatBadgeText}>{unreadChats > 99 ? '99+' : unreadChats}</Text>
          </View>
        ) : null}
      </View>
    </MotionPressable>
  );
});

export default function BottomNavigation({
  activeTab,
  navigation,
  theme: requestedTheme = 'light',
}: BottomNavigationProps) {

  const insets = useSafeAreaInsets();
  const { theme: appearanceTheme } = useAppearance();
  const theme = appearanceTheme.dark ? 'dark' : requestedTheme;
  const { profile } = useAppProfile();
  const { total: unreadChats } = useChatBadgeCounts(false);
  const reduceMotion = useReducedMotion();
  const compactProgress = useRef(new Animated.Value(0)).current;
  const expandNavigation = React.useCallback(() => {
    if (activeTab) setNavigationCompact(activeTab, false);
  }, [activeTab]);
  useEffect(() => {
    compactProgress.stopAnimation();
    compactProgress.setValue(0);
    if (activeTab) setNavigationCompact(activeTab, false);
    const subscription = DeviceEventEmitter.addListener(NAVIGATION_COMPACT_EVENT, (event: { tab: NavigationScrollTab; compact: boolean }) => {
      if (event.tab !== activeTab) return;
      compactProgress.stopAnimation();
      if (reduceMotion) compactProgress.setValue(event.compact ? 1 : 0);
      else Animated.timing(compactProgress, { toValue: event.compact ? 1 : 0, duration: 170, useNativeDriver: true, isInteraction: false }).start();
    });
    return () => { subscription.remove(); compactProgress.stopAnimation(); };
  }, [activeTab, compactProgress, reduceMotion]);
  const openDestination = React.useCallback((screen: string) => {
    const state = navigation.getState?.();
    const activeRoute = state?.routes?.[state.index];
    const nestedState = activeRoute?.state;
    const isRootScreen = state?.type === 'stack' ? state.index === 0 : (nestedState?.index ?? 0) === 0;
    // Re-tapping the current tab must not throw away a pushed profile/viewer.
    if (activeTab === screen && !isRootScreen) return;
    const tabRoute = state?.routes?.find((route: { name: string }) => route.name === screen);
    const event = tabRoute && navigation.emit?.({
      type: 'tabPress',
      target: tabRoute.key,
      canPreventDefault: true,
      data: { behavior: { scrollToTop: activeTab === screen && isRootScreen, popToTop: false } },
    });
    if (event?.defaultPrevented) return;
    if (activeTab === screen) {
      return;
    }
    if (screen === 'Profile') {
      const routeNames = navigation.getState?.()?.routeNames as string[] | undefined;
      if (routeNames?.includes('MainTabs')) {
        navigation.navigate('MainTabs', { screen: 'Profile' });
      } else {
        navigation.navigate('Profile');
      }
      return;
    }
    // Bottom navigation is reused by both the tab navigator and stack
    // screens such as Profile. Stack screens must target the nested tab.
    const routeNames = navigation.getState?.()?.routeNames as string[] | undefined;
    if (routeNames?.includes('MainTabs')) {
      navigation.navigate('MainTabs', { screen });
      return;
    }
    navigation.navigate(screen);
  }, [activeTab, navigation]);

  return (

    <Animated.View
      onTouchStart={expandNavigation}
      style={[
        styles.container,
        requestedTheme === 'dark' && styles.darkContainer,
        requestedTheme !== 'dark' && { backgroundColor: `${appearanceTheme.colors.surface}E6`, borderColor: appearanceTheme.colors.outlineVariant },
        {
          bottom: insets.bottom + 1,
          transform: [
            { scaleX: compactProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.93] }) },
            { scaleY: compactProgress.interpolate({ inputRange: [0, 1], outputRange: [1, 0.9] }) },
            { translateY: compactProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 3] }) },
          ],
        },
      ]}>

      {TABS.map(tab => (
        <NavigationTabButton key={tab.key} tab={tab} active={activeTab === tab.key} onNavigate={openDestination} profile={profile} reduceMotion={reduceMotion} theme={theme} indicatorColor={requestedTheme === 'dark' ? roundupDarkTheme.colors.secondaryContainer : appearanceTheme.colors.secondaryContainer} unreadChats={unreadChats} badgeColor={appearanceTheme.colors.error} />
      ))}

    </Animated.View>

  );

}

const styles = StyleSheet.create({  container: {
    position: 'absolute',
    bottom: 10,
    left: 38,
    right: 38,
    height: Layout.bottomNavigationHeight,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
  },

  darkContainer: {
    backgroundColor: 'rgba(0, 0, 0, 0.86)',
    borderColor: roundupDarkTheme.colors.outlineVariant,
  },

  tab: {
    flex: 1,
    height: 42,
    borderRadius: Radius.lg,
    justifyContent: 'center',
    alignItems: 'center',
  },

  tabIcon: { alignItems: 'center', justifyContent: 'center' },
  chatBadge: { alignItems: 'center', borderRadius: 10, justifyContent: 'center', minHeight: 18, minWidth: 18, paddingHorizontal: 3, position: 'absolute', right: -15, top: -9 },
  chatBadgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },

  activeIndicator: {
    borderRadius: Radius.lg,
    bottom: 0,
    left: Spacing.xs,
    position: 'absolute',
    right: Spacing.xs,
    top: 0,
  },

  profileAvatar: {
    borderRadius: 13,
    borderWidth: 1.5,
    height: 26,
    width: 26,
  },
  profileAvatarFallback: {
    borderRadius: 13,
    borderWidth: 1.5,
    height: 26,
    overflow: 'hidden',
    width: 26,
  },

});
