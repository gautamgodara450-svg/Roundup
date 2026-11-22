import React, { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import CatAvatar from './CatAvatar';

export default function CircularAvatar({ uri, name, size = 50 }: { uri?: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);
  return <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}>
    {uri && !failed
      ? <Image source={{ uri }} resizeMode="cover" onError={() => setFailed(true)} style={{ width: size, height: size }} />
      : <CatAvatar seed={name} size={size} />}
  </View>;
}
