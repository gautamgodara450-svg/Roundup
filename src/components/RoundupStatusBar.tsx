import React, { memo, useEffect, useRef } from 'react';
import { Platform, StatusBar, type StatusBarProps } from 'react-native';

type Props = StatusBarProps & { base?: boolean };
type Entry = { id: symbol; style: NonNullable<StatusBarProps['barStyle']>; hidden?: boolean; base: boolean };

const edgeToEdgeEntries: Entry[] = [];
const usesEnforcedEdgeToEdge = Platform.OS === 'android' && Number(Platform.Version) >= 35;

function applyEdgeToEdgeStatusBar() {
  const active = [...edgeToEdgeEntries].reverse().find(entry => !entry.base) ?? edgeToEdgeEntries[edgeToEdgeEntries.length - 1];
  if (!active) return;
  StatusBar.setBarStyle(active.style);
  const hidden = [...edgeToEdgeEntries].reverse().find(entry => entry.hidden !== undefined)?.hidden;
  if (hidden !== undefined) StatusBar.setHidden(hidden);
}

/** Android 15+ draws behind the system bar; its color/translucency setters are ignored. */
function RoundupStatusBar({ base = false, ...props }: Props) {
  const entryId = useRef(Symbol('status-bar')).current;
  const barStyle = props.barStyle ?? 'default';
  const { hidden } = props;
  useEffect(() => {
    if (!usesEnforcedEdgeToEdge) return;
    edgeToEdgeEntries.push({ id: entryId, style: barStyle, hidden, base });
    applyEdgeToEdgeStatusBar();
    return () => {
      const index = edgeToEdgeEntries.findIndex(entry => entry.id === entryId);
      if (index >= 0) edgeToEdgeEntries.splice(index, 1);
      applyEdgeToEdgeStatusBar();
    };
  }, [barStyle, base, entryId, hidden]);
  return usesEnforcedEdgeToEdge ? null : <StatusBar {...props} />;
}

export default memo(RoundupStatusBar);
