import React from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, Image } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';


import {
  Info,
  ChevronRight,
  Shield,
  FileText,
} from 'lucide-react-native';
import ScreenHeader from '../../components/ScreenHeader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function AboutScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const aboutItems = [

    {
      title: 'App Version',
      subtitle: '1.0',
      icon: Info,
      screen: '',
    },

    {
      title: 'Privacy Policy',
      subtitle: 'Read our privacy policy',
      icon: Shield,
      screen: 'PrivacyPolicy',
    },

    {
      title: 'Terms & Conditions',
      subtitle: 'Read terms of use',
      icon: FileText,
      screen: 'Terms',
    },

  ];

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<Info size={21} color={palette.onSurface} />}
        title="About Roundup"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}>

        {/* App Logo */}

        <View style={styles.logoSection}>

          <Image
            source={require('../../assets/roundup-loader-cat.png')}
            style={styles.logo}
            resizeMode="contain"
          />

          <Text style={styles.appName}>
            Roundup
          </Text>


        </View>
                {/* About Options */}

        <View style={styles.section}>

          {aboutItems.map((item, index) => {

            const Icon = item.icon;

            return (

              <TouchableOpacity
                accessibilityLabel={`${item.title}. ${item.subtitle}`}
                accessibilityRole={item.screen ? 'button' : 'text'}
                key={item.title}
                activeOpacity={item.screen ? 0.8 : 1}
                disabled={!item.screen}
                style={[
                  styles.row,
                  index !== aboutItems.length - 1 &&
                    styles.borderBottom,
                ]}
                onPress={() => {

                  if (!item.screen) return;

                  navigation.navigate(item.screen);

                }}>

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

                {!!item.screen && (

                  <ChevronRight
                    size={20}
                    color="#A0A0A0"
                  />

                )}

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

  logoSection: {
    alignItems: 'center',
    paddingVertical: 30,
  },

  logo: {
    width: 90,
    height: 90,
    borderRadius: 22,
    marginBottom: 14,
  },

  appName: {
    fontSize: 26,
    fontWeight: '700',
    color: palette.onSurface,
  },


  section: {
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
