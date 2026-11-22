import React from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  FileText,
} from 'lucide-react-native';
import ScreenHeader from '../../components/ScreenHeader';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function TermsScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<FileText size={21} color={palette.onSurface} />}
        title="Terms & Conditions"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}>

        {/* Introduction */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Welcome to Roundup
          </Text>

          <Text style={styles.paragraph}>
            By creating an account or using Roundup, you agree to these
            Terms & Conditions. Please read them carefully before using the
            application and its services.
          </Text>

        </View>

        {/* User Responsibilities */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            User Responsibilities
          </Text>

          <Text style={styles.paragraph}>
            • Provide accurate account information{"\n"}
            • Keep your login credentials secure{"\n"}
            • Respect other users{"\n"}
            • Do not post illegal or harmful content{"\n"}
            • Follow all community guidelines{"\n"}
            • Do not misuse or attempt to disrupt the platform
          </Text>

        </View>
                {/* Prohibited Activities */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Prohibited Activities
          </Text>

          <Text style={styles.paragraph}>
            Users must not engage in harassment, hate speech, impersonation,
            spam, fraud, unauthorized access, distribution of malware, or
            any activity that violates applicable laws or the rights of
            others while using Roundup.
          </Text>

        </View>

        {/* Account Suspension */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Account Suspension & Termination
          </Text>

          <Text style={styles.paragraph}>
            We reserve the right to suspend or permanently terminate
            accounts that violate these Terms & Conditions or our Community
            Guidelines. Serious or repeated violations may result in the
            permanent removal of your account without prior notice.
          </Text>

        </View>

        {/* Limitation of Liability */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Limitation of Liability
          </Text>

          <Text style={styles.paragraph}>
            Roundup is provided on an "as is" and "as available" basis.
            While we strive to provide a reliable service, we cannot
            guarantee uninterrupted availability and are not responsible
            for losses resulting from service interruptions, unauthorized
            access, or circumstances beyond our reasonable control.
          </Text>

        </View>

        {/* Changes to Terms */}

        <View style={styles.card}>

          <Text style={styles.heading}>
            Changes to These Terms
          </Text>

          <Text style={styles.paragraph}>
            These Terms & Conditions may be updated from time to time. Any
            significant changes will be communicated through the app or
            other appropriate channels. Continued use of Roundup after
            such updates constitutes acceptance of the revised Terms.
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
