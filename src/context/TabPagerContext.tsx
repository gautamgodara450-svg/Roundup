import React, { createContext, useContext } from 'react';

type TabPagerContextValue = {
  setPagerSwipeEnabled: (enabled: boolean) => void;
};

const TabPagerContext = createContext<TabPagerContextValue>({
  setPagerSwipeEnabled: () => undefined,
});

export const useTabPager = () => useContext(TabPagerContext);

export function TabPagerProvider({
  children,
  setPagerSwipeEnabled,
}: React.PropsWithChildren<TabPagerContextValue>) {
  return (
    <TabPagerContext.Provider value={{ setPagerSwipeEnabled }}>
      {children}
    </TabPagerContext.Provider>
  );
}
