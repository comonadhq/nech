"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

export type PageRefresh = () => void | Promise<void>;

const PageRefreshContext = React.createContext<PageRefresh | null>(null);

export function PageRefreshProvider({
  children,
}: {
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const router = useRouter();
  const [isRunning, start] = React.useTransition();
  const running = React.useRef<PromiseWithResolvers<void> | null>(null);
  const queued = React.useRef<PromiseWithResolvers<void> | null>(null);
  const refresh = React.useCallback(() => {
    const read = (queued.current ??= Promise.withResolvers<void>());
    if (running.current) return read.promise;
    running.current = read;
    queued.current = null;
    start(() => router.refresh());
    return read.promise;
  }, [router]);
  React.useEffect(() => {
    if (isRunning) return;
    running.current?.resolve();
    running.current = null;
    if (queued.current) void refresh();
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
