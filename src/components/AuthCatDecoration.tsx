import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { useAppearance } from '../context/AppearanceContext';

export default function AuthCatDecoration() {
  const { theme } = useAppearance();
  const ink = theme.dark ? '#D4CED8' : '#000';
  const eye = theme.dark ? '#19151D' : '#fff';
  return <>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.cat}>
      <Svg width="100%" height="100%" viewBox="0 0 180 300">
        <Path d="M179 4c-19-9-30 1-35 25L125 4l-2 67C93 86 70 115 60 149L0 153l67 51c22 34 61 47 91 36 0 0-10 30 2 43 7 8 15 8 20 4Z" fill={ink} />
        <Circle cx="112" cy="165" r="29" fill={eye} />
        <Circle cx="112" cy="165" r="23" fill={ink} />
        <Circle cx="104" cy="156" r="5" fill={eye} />
        <Circle cx="169" cy="119" r="29" fill={eye} />
        <Circle cx="169" cy="119" r="23" fill={ink} />
        <Circle cx="161" cy="110" r="5" fill={eye} />
        <Path d="M151 171c0-8 8-13 15-10 4 2 3 6 0 8-4 3 2 5 5 8 4 5 0 8-5 5l-7-5-6 5c-5 2-7-2-2-6Z" fill={eye} />
        <Path d="m77 211-5 8m13-4-4 9m12-6-3 8" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
        <Ellipse cx="176" cy="39" rx="18" ry="37" fill={ink} />
      </Svg>
    </View>
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.tail}>
      <Svg width="100%" height="100%" viewBox="0 0 160 150">
        <Path d="M-22 137c37 25 62 13 76-19 14-31 11-65 35-83 16-12 37-11 53-1" fill="none" stroke={ink} strokeWidth="25" strokeLinecap="round" />
      </Svg>
    </View>
  </>;
}

const styles = StyleSheet.create({
  cat: { position: 'absolute', right: 0, top: 28, width: 150, height: 250 },
  tail: { position: 'absolute', left: 0, bottom: 0, width: 135, height: 130 },
});
