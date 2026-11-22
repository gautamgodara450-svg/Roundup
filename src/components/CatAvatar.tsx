import React from 'react';
import { Image } from 'react-native';

type CatAvatarProps = {
  seed?: string;
  size?: number;
  sunShape?: boolean;
};

/** One deliberately designed cat portrait for accounts without a photo. */
function CatAvatar({ size = 40 }: CatAvatarProps) {
  return (
    <Image
      accessibilityLabel="Default Roundup cat avatar"
      accessibilityRole="image"
      source={require('../assets/default-cat-avatar-clean.png')}
      resizeMode="cover"
      style={{ borderRadius: size / 2, height: size, width: size }}
    />
  );
}

export default React.memo(CatAvatar);
