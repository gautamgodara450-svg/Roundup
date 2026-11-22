import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import SettingsDrawer from '../components/SettingsDrawer';
import { useAppearance } from '../context/AppearanceContext';
import type { RootStackParamList } from '../navigation/types';

export default function AppearanceSetupScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'AppearanceSetup'>) {
  const { theme } = useAppearance();
  const [visible, setVisible] = useState(false);
  const finished = useRef(false);
  const key = `roundup:appearance:chosen:${route.params.userId}`;
  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    setVisible(false);
    AsyncStorage.setItem(key, '1').catch(() => undefined);
    navigation.goBack();
  }, [key, navigation]);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key).then(chosen => {
      if (!active) return;
      if (chosen) navigation.goBack();
      else setVisible(true);
    }).catch(() => { if (active) setVisible(true); });
    return () => { active = false; };
  }, [key, navigation]);

  return <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
    <SettingsDrawer visible={visible} appearanceOnly onClose={finish} onPaletteSelected={finish} navigation={navigation} />
  </View>;
}
