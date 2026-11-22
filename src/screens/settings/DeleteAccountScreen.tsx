import React, { useEffect, useRef, useState } from 'react';
import { Alert, View, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  TriangleAlert,
} from 'lucide-react-native';
import { signOut } from '../../services/appwriteAuth';
import { deleteCurrentAccount, getAccountDeletionRequest } from '../../services/appwriteAccountDeletion';
import { useAppActions } from '../../context/AppDataContext';
import ScreenHeader from '../../components/ScreenHeader';
import { navigationRef } from '../../navigation/navigationRef';

import { useAppearance, type AppearanceColors } from '../../context/AppearanceContext';

export default function DeleteAccountScreen({ navigation }: any) {
  const { theme } = useAppearance();
  const palette = theme.colors;
  const styles = React.useMemo(() => createStyles(palette), [palette]);

  const { resetAppData } = useAppActions();

  const [deletionRequested, setDeletionRequested] = useState(false);
  const [requestStatusLoading, setRequestStatusLoading] = useState(true);
  const [requestStatusFailed, setRequestStatusFailed] = useState(false);
  const [statusReloadKey, setStatusReloadKey] = useState(0);
  const [requestingDeletion, setRequestingDeletion] = useState(false);
  const requestInFlightRef = useRef(false);

  useEffect(() => {
    let active = true;
    setRequestStatusLoading(true);
    setRequestStatusFailed(false);
    getAccountDeletionRequest()
      .then(result => { if (active) setDeletionRequested(result.requested && ['queued', 'processing'].includes(result.status || '')); })
      .catch(() => { if (active) setRequestStatusFailed(true); })
      .finally(() => { if (active) setRequestStatusLoading(false); });
    return () => { active = false; };
  }, [statusReloadKey]);

  const submitDeletionRequest = async () => {
    if (requestInFlightRef.current) return;
    requestInFlightRef.current = true;
    setRequestingDeletion(true);
    try {
      await deleteCurrentAccount();
      setDeletionRequested(true);
      await signOut().catch(() => undefined);
      resetAppData();
      navigationRef.resetRoot({ index: 0, routes: [{ name: 'Login' }] });
    } catch (error) {
      Alert.alert('Could not delete account', error instanceof Error ? error.message : 'Please try again.');
    } finally {
      requestInFlightRef.current = false;
      setRequestingDeletion(false);
    }
  };


  return (

    <SafeAreaView style={styles.container}>

      <ScreenHeader
        onBack={() => navigation.goBack()}
        right={<TriangleAlert size={21} color="#FF3B30" />}
        title="Delete account"
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}>

        <View style={styles.infoCard}>
          <Text style={styles.infoTitle}>Permanently delete your account</Text>
          <Text style={styles.infoText}>
            Delete your account, profile, posts and associated data permanently. You will be signed out and cleanup continues automatically; no manual approval is needed. This cannot be undone.
            {'\n\n'}People you messaged will keep delivered chat text under a deleted-account identity. Your chat photos, videos and voice attachments will be removed.
          </Text>
          <TouchableOpacity
            accessibilityLabel={deletionRequested ? 'Account deletion in progress' : 'Delete account permanently'}
            accessibilityRole="button"
            accessibilityState={{ busy: requestingDeletion || requestStatusLoading, disabled: deletionRequested || requestingDeletion || requestStatusLoading || requestStatusFailed }}
            disabled={deletionRequested || requestingDeletion || requestStatusLoading || requestStatusFailed}
            onPress={() => Alert.alert(
              'Delete account permanently?',
              'Your account and associated data will be permanently removed. Delivered chat text will remain under a deleted-account identity. This cannot be undone.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete account', style: 'destructive', onPress: () => submitDeletionRequest().catch(() => undefined) },
              ],
            )}
            style={[styles.deleteButton, styles.requestButton, (deletionRequested || requestingDeletion || requestStatusLoading || requestStatusFailed) && styles.disabledButton]}>
            <Text style={styles.deleteButtonText}>{requestStatusLoading ? 'Checking account...' : deletionRequested ? 'Deleting account...' : requestingDeletion ? 'Deleting account...' : 'Delete account'}</Text>
          </TouchableOpacity>
          {requestStatusFailed ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry deletion request status" onPress={() => setStatusReloadKey(value => value + 1)}><Text style={styles.infoText}>Could not check request status. Tap to retry.</Text></TouchableOpacity> : null}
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
    paddingBottom: 40,
  },

  infoCard: {
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 18,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: palette.outlineVariant,
  },

  infoTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: palette.onSurface,
    marginBottom: 10,
  },

  infoText: {
    fontSize: 14,
    color: palette.onSurfaceVariant,
    lineHeight: 24,
  },

  deleteButton: {
    marginHorizontal: 16,
    marginTop: 28,

    backgroundColor: palette.error,

    borderRadius: 999,

    paddingVertical: 16,

    justifyContent: 'center',
    alignItems: 'center',
  },

  requestButton: { marginHorizontal: 0, marginTop: 18 },

  disabledButton: {
    backgroundColor: '#CFCFCF',
  },

  deleteButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFF',
  },


});
