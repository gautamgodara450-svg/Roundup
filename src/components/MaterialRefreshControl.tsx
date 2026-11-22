import React from 'react';
import { RefreshControl } from 'react-native';

import { useAppearance } from '../context/AppearanceContext';

type Props = React.ComponentProps<typeof RefreshControl> & {
  tone?: 'light' | 'dark';
};

/** Shared Material 3-toned native pull-to-refresh indicator. */
export default function MaterialRefreshControl({ tone = 'light', ...props }: Props) {
  const { theme } = useAppearance();
  const colors = theme.colors;
  const dark = tone === 'dark';

  return (
    <RefreshControl
      {...props}
      colors={dark ? ['#FFFFFF', colors.secondaryContainer] : [colors.onPrimaryContainer, colors.secondary]}
      progressBackgroundColor={dark ? colors.inverseSurface : colors.primaryContainer}
      tintColor={dark ? '#FFFFFF' : colors.onPrimaryContainer}
      titleColor={dark ? '#FFFFFF' : colors.onSurfaceVariant}
    />
  );
}
