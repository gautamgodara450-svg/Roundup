import React, { type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

type Props = {
  activeTab: 'Home' | 'Nearby' | 'Chats' | 'Vids' | 'Profile';
  children: ReactNode;
  navigation: any;
};

/** The material-tab pager owns tab swipes and shows the adjacent screen live. */
export default function TabSwipeNavigation({ children }: Props) {
  return (
    <View style={styles.container}>{children}</View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
