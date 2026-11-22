import React, { memo, useEffect, useRef } from 'react';
import {
  Animated,
  Image,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';

import { SafeAreaView } from 'react-native-safe-area-context';
import { TouchableRipple } from 'react-native-paper';

import {
  Bell,
  ChevronDown,
  Search,
} from 'lucide-react-native';
import { useUnreadNotificationCount } from '../context/AppDataContext';
import { Spacing } from '../theme';
import { useAppearance } from '../context/AppearanceContext';

type Props = {
  navigation: any;
  unreadCount?: number;
  onNotificationPress?: () => void;
  onBrandPress?: () => void;
  feedModesVisible?: boolean;
};

function Header({
  navigation,
  unreadCount,
  onNotificationPress,
  onBrandPress,
  feedModesVisible,
}: Props) {

  const unreadNotificationCount = useUnreadNotificationCount();
  const { paletteId, theme } = useAppearance();
  const actionBackground = paletteId === 'white' ? theme.colors.secondaryContainer : theme.colors.surface;
  const notificationCount = unreadCount ?? unreadNotificationCount;
  const countScale = useRef(new Animated.Value(1)).current;
  const previousCount = useRef(notificationCount);
  useEffect(() => {
    if (notificationCount > previousCount.current) {
      countScale.stopAnimation();
      Animated.sequence([
        Animated.timing(countScale, { toValue: 1.5, duration: 150, useNativeDriver: true, isInteraction: false }),
        Animated.timing(countScale, { toValue: 1, duration: 210, useNativeDriver: true, isInteraction: false }),
      ]).start();
    }
    previousCount.current = notificationCount;
  }, [countScale, notificationCount]);
  return (

    <SafeAreaView
      edges={['top']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}>

      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>

        <TouchableRipple
          accessibilityLabel="Search"
          accessibilityRole="button"
          borderless
          rippleColor="rgba(0,0,0,0.12)"
          style={[styles.iconButton, { backgroundColor: actionBackground }]}
          onPress={() => navigation.navigate('Search')}>
          <View style={styles.iconContents}><Search size={22} color={theme.colors.onSurface} /></View>
        </TouchableRipple>

        <View style={styles.headerSpacer} />

        <View pointerEvents="box-none" style={styles.centerBrandLayer}>
          <TouchableOpacity
            accessibilityLabel={feedModesVisible ? 'Hide feed filters' : 'Show feed filters'}
            accessibilityRole="button"
            disabled={!onBrandPress}
            onPress={onBrandPress}
            activeOpacity={0.75}
            style={styles.centerBrand}>
            <Image
              source={require('../assets/roundup-loader-cat.png')}
              resizeMode="contain"
              style={styles.centerCat}
            />
            <View style={[styles.brandArrow, feedModesVisible && styles.brandArrowExpanded]}>
              <ChevronDown size={20} strokeWidth={3.2} color={theme.colors.onSurface} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Right */}

        <View style={styles.rightSection}>

          <View style={styles.notificationButtonWrap}>
            <TouchableRipple
              accessibilityLabel={notificationCount > 0
                ? `Notifications, ${notificationCount} unread`
                : 'Notifications'}
              accessibilityRole="button"
              borderless
              rippleColor="rgba(0,0,0,0.12)"
              style={[styles.iconButton, { backgroundColor: actionBackground }]}
              onPress={onNotificationPress ?? (() => navigation.navigate('Notification'))}>
              <View style={styles.iconContents}>
                <Bell size={22} color={theme.colors.onSurface} />
              </View>
            </TouchableRipple>
            {notificationCount > 0 && (
              <View pointerEvents="none" style={[styles.badge, { backgroundColor: theme.colors.error }]}>
                <Animated.Text style={[styles.badgeText, { color: theme.colors.onError, transform: [{ scale: countScale }] }]}>
                  {notificationCount > 99 ? '99+' : notificationCount}
                </Animated.Text>
              </View>
            )}
          </View>

        </View>

      </View>

    </SafeAreaView>

  );

}
export default memo(Header);

const styles = StyleSheet.create({

  safeArea: {
  },

  container: {
    height: 64,
    paddingHorizontal: Spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerSpacer: { flex: 1 },
  centerBrandLayer: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  centerBrand: {
    alignItems: 'center',
    height: 64,
    justifyContent: 'center',
    width: 72,
  },
  centerCat: {
    height: 32,
    width: 32,
  },
  brandArrow: { alignItems: 'center', bottom: 0, height: 16, justifyContent: 'center', position: 'absolute', width: 26 },
  brandArrowExpanded: { transform: [{ rotate: '180deg' }] },
  rightSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  iconButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconContents: { alignItems: 'center', height: 42, justifyContent: 'center', width: 42 },
  notificationButtonWrap: { height: 42, width: 42 },

  badge: {
    position: 'absolute',
    top: 3,
    right: 3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 3,
    justifyContent: 'center',
    alignItems: 'center',
  },

  badgeText: {
    fontSize: 11,
    fontWeight: '800',
  },

});
