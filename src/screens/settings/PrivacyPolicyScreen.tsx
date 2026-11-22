import React from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  ShieldCheck,
} from 'lucide-react-native';
import ScreenHeader from '../../components/ScreenHeader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function PrivacyPolicyScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<ShieldCheck size={21} color={palette.onSurface} />}
        title="Privacy Policy"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}>

        {/* Intro Card */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Your Privacy Matters
          </Text>

          <Text style={styles.paragraph}>
            At Roundup, protecting your personal information is one of
            our highest priorities. This Privacy Policy explains what
            information we collect, how we use it, and how we keep it
            secure while you use our services.
          </Text>

        </View>

        {/* Information Collection */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Information We Collect
          </Text>

          <Text style={styles.paragraph}>
            • Name and username{"\n"}
            • Email address{"\n"}
            • Location when you allow Nearby or location-based posting{"\n"}
            • Profile photo{"\n"}
            • Messages and media you share{"\n"}
            • Device and usage information
          </Text>

        </View>
                {/* How We Use Your Data */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            How We Use Your Information
          </Text>

          <Text style={styles.paragraph}>
            We use your information to provide and improve our services,
            personalize your experience, protect your account, deliver
            notifications, prevent abuse, and ensure the platform remains
            safe and reliable for everyone.
          </Text>

        </View>

        {/* Security */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Data Security
          </Text>

          <Text style={styles.paragraph}>
            We use industry-standard security measures to help protect your
            personal information from unauthorized access, misuse, or
            disclosure. Although no online service is completely secure,
            we continuously work to improve the safety of your data.
          </Text>

        </View>

        {/* Your Rights */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Your Rights
          </Text>

          <Text style={styles.paragraph}>
            You can update your profile information, manage privacy
            settings, or submit an account deletion request through Settings.
            A request does not immediately erase account data.
          </Text>

        </View>

        {/* Contact */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Contact Us
          </Text>

          <Text style={styles.paragraph}>
            If you have any questions regarding this Privacy Policy, please
            contact us at:
            {"\n\n"}
            Open Settings, then Help & Support, then Contact support.
          </Text>

        </View>

      </ScrollView>

    </SafeAreaView>

  );

}

const createStyles = (palette: AppearanceColors) => StyleSheet.create({  container: {
    flex: 1,
    backgroundColor: palette.background,
  },

  content: {
    paddingBottom: 30,
  },

  card: {
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 8,
    paddingVertical: 18,
    borderBottomColor: palette.outlineVariant,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  heading: {
    fontSize: 17,
    fontWeight: '700',
    color: palette.onSurface,
    marginBottom: 10,
  },

  paragraph: {
    fontSize: 14,
    color: palette.onSurfaceVariant,
    lineHeight: 24,
  },

});
