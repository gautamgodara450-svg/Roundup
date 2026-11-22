import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './AppText';
import CatAvatar from './CatAvatar';

type Props = {
  visible: boolean;
  uri?: string;
  name?: string;
  onClose: () => void;
};

/** A focused, circular profile-photo preview that leaves the profile in place. */
export default function ProfilePhotoPreview({ visible, uri, name, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const [failed, setFailed] = useState(false);
  const size = Math.min(width - 56, height * 0.48, 340);

  useEffect(() => setFailed(false), [uri, visible]);

  return (
    <Modal animationType="fade" onRequestClose={onClose} statusBarTranslucent transparent visible={visible && Boolean(uri)}>
      <View style={styles.overlay}>
        <Pressable accessibilityLabel="Close profile photo preview" accessibilityRole="button" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={styles.content}>
          {uri && !failed ? (
            <Image
              accessibilityLabel={`${name || 'User'} profile photo`}
              onError={() => setFailed(true)}
              resizeMode="cover"
              source={{ uri }}
              style={[styles.photo, { borderRadius: size / 2, height: size, width: size }]}
            />
          ) : <CatAvatar size={size} />}
          {!!name && <Text numberOfLines={1} style={styles.name}>{name}</Text>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.78)', flex: 1, justifyContent: 'center' },
  content: { alignItems: 'center', paddingHorizontal: 24, width: '100%' },
  photo: { borderColor: 'rgba(255,255,255,0.9)', borderWidth: 2, overflow: 'hidden' },
  name: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', marginTop: 18, maxWidth: '85%', textAlign: 'center' },
});
