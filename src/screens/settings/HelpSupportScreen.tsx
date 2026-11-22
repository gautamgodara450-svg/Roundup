import React from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  ChevronRight,
  CircleHelp,
  MessageCircle,
  FileQuestion,
  Bug,
  Star,
} from 'lucide-react-native';
import ScreenHeader from '../../components/ScreenHeader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function HelpSupportScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const supportItems = [

    {
      title: 'Help Center',
      subtitle: 'FAQs and user guides',
      icon: CircleHelp,
      mode: 'help',
    },

    {
      title: 'Contact Support',
      subtitle: 'Chat or email our support team',
      icon: MessageCircle,
      mode: 'contact',
    },

    {
      title: 'Report a Bug',
      subtitle: 'Found an issue? Let us know',
      icon: Bug,
      mode: 'bug',
    },

    {
      title: 'Request a Feature',
      subtitle: 'Suggest new features',
      icon: Star,
      mode: 'feature',
    },

    {
      title: 'Frequently Asked Questions',
      subtitle: 'Common questions & answers',
      icon: FileQuestion,
      mode: 'faq',
    },

  ];

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<CircleHelp size={21} color={palette.onSurface} />}
        title="Help & Support"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}>
                <View style={styles.section}>

          {supportItems.map((item, index) => {

            const Icon = item.icon;

            return (

              <TouchableOpacity
                accessibilityLabel={`${item.title}. ${item.subtitle}`}
                accessibilityRole="button"
                key={item.title}
                activeOpacity={0.8}
                style={[
                  styles.row,
                  index !== supportItems.length - 1 &&
                    styles.borderBottom,
                ]}
                onPress={() => navigation.navigate('SupportCenter', { mode: item.mode })}>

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

                <ChevronRight
                  size={20}
                  color="#A0A0A0"
                />

              </TouchableOpacity>

            );

          })}

        </View>

      </ScrollView>

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  container: {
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
