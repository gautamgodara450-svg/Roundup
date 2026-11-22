import React, { createContext, useContext, useMemo, useState } from 'react';

type MediaPlaybackState = {
  feedMuted: boolean;
  setFeedMuted: React.Dispatch<React.SetStateAction<boolean>>;
  vidsMuted: boolean;
  setVidsMuted: React.Dispatch<React.SetStateAction<boolean>>;
};

const MediaPlaybackContext = createContext<MediaPlaybackState | undefined>(undefined);

/**
 * Session-wide playback preferences. Keeping these above navigation means a
 * user's audio choice survives card recycling and tab switches.
 */
export function MediaPlaybackProvider({ children }: { children: React.ReactNode }) {
  const [feedMuted, setFeedMuted] = useState(true);
  const [vidsMuted, setVidsMuted] = useState(false);
  const value = useMemo(() => ({
    feedMuted,
    setFeedMuted,
    vidsMuted,
    setVidsMuted,
  }), [feedMuted, vidsMuted]);

  return <MediaPlaybackContext.Provider value={value}>{children}</MediaPlaybackContext.Provider>;
}

export function useMediaPlayback() {
  const value = useContext(MediaPlaybackContext);
  if (!value) throw new Error('useMediaPlayback must be used inside MediaPlaybackProvider');
  return value;
}
