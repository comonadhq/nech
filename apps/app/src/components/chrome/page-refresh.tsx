"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

export type PageRefresh = () => void;

const PageRefreshContext = React.createContext<PageRefresh | null>(null);

export function PageRefreshProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const router = useRouter();
  const [isRunning, start] = React.useTransition();
  const runsRef = React.useRef(false);
  const isWantedRef = React.useRef(false);
  const refresh = React.useCallback(() => {
    if (runsRef.current) {
      isWantedRef.current = true;
      return;
    }
    runsRef.current = true;
    start(() => router.refresh());
  }, [router]);
  React.useEffect(() => {
    if (isRunning) return;
    runsRef.current = false;
    if (!isWantedRef.current) return;
    isWantedRef.current = false;
    refresh();
  }, [isRunning, refresh]);
  return (
    <PageRefreshContext.Provider value={refresh}>
      {children}
    </PageRefreshContext.Provider>
  );
}

export function usePageRefresh(): PageRefresh {
  const router = useRouter();
  return React.useContext(PageRefreshContext) ?? router.refresh;
}
