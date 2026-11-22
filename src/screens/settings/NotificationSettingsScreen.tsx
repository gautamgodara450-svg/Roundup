import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, Alert, Linking, DeviceEventEmitter } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  Bell,
  MessageCircle,
  Heart,
  UserPlus,
  AtSign,
  MapPin,
  Smartphone,
  ExternalLink,
} from 'lucide-react-native';
import { getUserSettings, saveUserSettings, type UserSettings } from '../../services/appwriteUserSettings';
import { getAuthGeneration } from '../../services/appwriteAuth';
import ScreenHeader from '../../components/ScreenHeader';
import RoundupSwitch from '../../components/RoundupSwitch';
import RoundupLoader from '../../components/RoundupLoader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function NotificationSettingsScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const [pushNotifications, setPushNotifications] = useState(true);
  const [messageNotifications, setMessageNotifications] = useState(true);
  const [likeNotifications, setLikeNotifications] = useState(true);
  const [commentNotifications, setCommentNotifications] = useState(true);
  const [mentionNotifications, setMentionNotifications] = useState(true);
  const [nearbyNotifications, setNearbyNotifications] = useState(true);
  const [followNotifications, setFollowNotifications] = useState(true);
  const [postNotifications, setPostNotifications] = useState(true);
  const [soundVibration, setSoundVibration] = useState(true);
  const [savingKey, setSavingKey] = useState<keyof UserSettings>();
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const saveInFlight = useRef(false);
  const saveToken = useRef(0);
  const loadToken = useRef(0);

  useEffect(() => {
    const reset = (event?: { signedIn?: boolean }) => {
      saveToken.current += 1;
      loadToken.current += 1;
      saveInFlight.current = false;
      setSavingKey(undefined);
      setLoading(true);
      setLoadFailed(false);
      if (event?.signedIn) setReloadKey(value => value + 1);
    };
    const changed = DeviceEventEmitter.addListener('roundup:auth-changed', reset);
    const expired = DeviceEventEmitter.addListener('roundup:session-expired', reset);
    return () => { saveToken.current += 1; loadToken.current += 1; changed.remove(); expired.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    const generation = getAuthGeneration();
    const token = ++loadToken.current;
    const current = () => active && token === loadToken.current && generation === getAuthGeneration();
    setLoading(true);
    setLoadFailed(false);
    getUserSettings().then(settings => {
      if (!current()) return;
      setPushNotifications(settings.pushNotifications);
      setMessageNotifications(settings.messageNotifications);
      setLikeNotifications(settings.likeNotifications);
      setCommentNotifications(settings.commentNotifications);
      setMentionNotifications(settings.mentionNotifications);
      setNearbyNotifications(settings.nearbyNotifications);
      setFollowNotifications(settings.followNotifications);
      setPostNotifications(settings.postNotifications);
      setSoundVibration(settings.soundVibration);
    }).catch(() => { if (current()) setLoadFailed(true); })
      .finally(() => { if (current()) setLoading(false); });
    return () => { active = false; };
  }, [reloadKey]);

  const saveNotificationSetting = useCallback(async (
    key: keyof Pick<UserSettings, 'pushNotifications' | 'messageNotifications' | 'likeNotifications' | 'commentNotifications' | 'mentionNotifications' | 'nearbyNotifications' | 'followNotifications' | 'postNotifications' | 'soundVibration'>,
    value: boolean,
    setValue: (next: boolean) => void,
  ) => {
    if (saveInFlight.current) return;
    const generation = getAuthGeneration();
    const token = ++saveToken.current;
    const current = () => token === saveToken.current && generation === getAuthGeneration();
    saveInFlight.current = true;
    setValue(value);
    setSavingKey(key);
    try {
      await saveUserSettings({ [key]: value });
    } catch {
      if (current()) {
        // A timeout can occur after the server commits. Hide the optimistic
        // value until the user reloads, rather than claiming a rollback.
        setLoadFailed(true);
        Alert.alert('Setting update unverified', 'Check your connection and reload notification settings.');
      }
    } finally {
      if (current()) {
        saveInFlight.current = false;
        setSavingKey(undefined);
      }
    }
  }, []);

  const notificationOptions = [
    {
      key: 'pushNotifications',
      title: 'Push Notifications',
      subtitle: 'Receive push notifications from Roundup.',
      icon: Bell,
      value: pushNotifications,
      onValueChange: (value: boolean) => saveNotificationSetting('pushNotifications', value, setPushNotifications),
    },
    {
      key: 'messageNotifications',
      title: 'Messages',
      subtitle: 'Get notified when someone sends you a message.',
      icon: MessageCircle,
      value: messageNotifications,
      onValueChange: (value: boolean) => saveNotificationSetting('messageNotifications', value, setMessageNotifications),
    },
    {
      key: 'likeNotifications',
      title: 'Likes',
      subtitle: 'Likes and other post reactions.',
      icon: Heart,
      value: likeNotifications,
      onValueChange: (value: boolean) => saveNotificationSetting('likeNotifications', value, setLikeNotifications),
    },
    {
      key: 'commentNotifications', title: 'Comments and replies', subtitle: 'Activity on your posts and replies.', icon: MessageCircle,
      value: commentNotifications, onValueChange: (value: boolean) => saveNotificationSetting('commentNotifications', value, setCommentNotifications),
    },
    {
      key: 'mentionNotifications', title: 'Mentions and tags', subtitle: 'When someone mentions or tags you.', icon: AtSign,
      value: mentionNotifications, onValueChange: (value: boolean) => saveNotificationSetting('mentionNotifications', value, setMentionNotifications),
    },
    {
      key: 'nearbyNotifications', title: 'Nearby friends', subtitle: 'When a friend comes nearby.', icon: MapPin,
      value: nearbyNotifications, onValueChange: (value: boolean) => saveNotificationSetting('nearbyNotifications', value, setNearbyNotifications),
    },
    {
      key: 'followNotifications',
      title: 'New Followers',
      subtitle: 'Be notified when someone follows you.',
      icon: UserPlus,
      value: followNotifications,
      onValueChange: (value: boolean) => saveNotificationSetting('followNotifications', value, setFollowNotifications),
    },
    {
      key: 'postNotifications', title: 'Posts from people you follow', subtitle: 'When an account you follow shares a new post.', icon: Bell,
      value: postNotifications, onValueChange: (value: boolean) => saveNotificationSetting('postNotifications', value, setPostNotifications),
    },
    {
      key: 'soundVibration',
      title: 'Sound & Vibration',
      subtitle: 'Play sound and vibrate for notifications.',
      icon: Smartphone,
      value: soundVibration,
      onValueChange: (value: boolean) => saveNotificationSetting('soundVibration', value, setSoundVibration),
    },
  ];

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<Bell size={21} color={palette.onSurface} />}
        title="Notifications"
      />

      {loading ? <RoundupLoader size="medium" style={styles.status} /> : loadFailed ? <View style={styles.status}>
        <Text style={{ color: palette.onSurface }}>Could not load notification settings.</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => setReloadKey(value => value + 1)}><Text style={{ color: palette.onSurface, fontWeight: '700', marginTop: 12 }}>Try again</Text></TouchableOpacity>
      </View> : <ScrollView showsVerticalScrollIndicator={false}>
                <View style={styles.section}>

          {notificationOptions.map((item, index) => {

            const Icon = item.icon;

            return (

              <View
                key={index}
                style={[
                  styles.row,
                  item.key !== 'pushNotifications' && !pushNotifications && styles.disabledRow,
                  index !== notificationOptions.length - 1 &&
                    styles.borderBottom,
                ]}>

                <View style={styles.left}>

                  <View style={styles.iconContainer}>

                    <Icon
                      size={20}
                      color={palette.onSurface}
                    />

                  </View>

                  <View style={styles.textContainer}>

                    <Text style={styles.rowTitle}>
                      {item.title}
                    </Text>

                    <Text style={styles.rowSubtitle}>
                      {item.subtitle}
                    </Text>

                  </View>

                </View>

                <RoundupSwitch
                  accessibilityLabel={item.title}
                  accessibilityHint={item.subtitle}
                  value={item.value}
                  onValueChange={item.onValueChange}
                  disabled={Boolean(savingKey) || (item.key !== 'pushNotifications' && !pushNotifications)}
                />

              </View>

            );

          })}

        </View>

        <TouchableOpacity
          accessibilityHint="Opens this app's notification permission settings"
          accessibilityLabel="Open device notification settings"
          accessibilityRole="button"
          activeOpacity={0.78}
          onPress={() => Linking.openSettings().catch(() => Alert.alert('Could not open settings', 'Open Roundup from your device Settings app.'))}
          style={styles.systemSettingsButton}>
          <ExternalLink color={palette.onSurface} size={18} />
          <View style={styles.systemSettingsText}>
            <Text style={styles.systemSettingsTitle}>Device notification settings</Text>
          </View>
        </TouchableOpacity>

      </ScrollView>}

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  status: { flex: 1, alignItems: 'center', justifyContent: 'center' }, container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  section: {
    marginTop: 8,
    marginHorizontal: 16,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',

    paddingHorizontal: 16,
    paddingVertical: 15,
  },

  disabledRow: { opacity: 0.46 },

  systemSettingsButton: {
    alignItems: 'center',
    borderTopColor: palette.outlineVariant,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginHorizontal: 16,
    marginTop: 8,
    minHeight: 64,
    paddingHorizontal: 16,
  },

  systemSettingsText: { flex: 1, marginLeft: 12 },
  systemSettingsTitle: { color: palette.onSurface, fontSize: 15, fontWeight: '700' },
  systemSettingsSubtitle: { color: palette.onSurfaceVariant, fontSize: 12, lineHeight: 17, marginTop: 2 },

  borderBottom: {
    borderBottomWidth: 0.5,
    borderBottomColor: palette.outlineVariant,
  },

  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 12,
  },

  iconContainer: {
    width: 36,
    height: 36,

    justifyContent: 'center',
    alignItems: 'center',

    marginRight: 12,
  },

  textContainer: {
    flex: 1,
  },

  rowTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: palette.onSurface,
    marginBottom: 4,
  },

  rowSubtitle: {
    fontSize: 13,
    color: palette.onSurfaceVariant,
    lineHeight: 18,
  },

});
