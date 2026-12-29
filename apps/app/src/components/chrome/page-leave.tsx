"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

type Leave = (go: () => void) => void;
const PageLeave = React.createContext<React.RefObject<Leave | null> | null>(
  null,
);

export function PageLeaveProvider({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const guard = React.useRef<Leave | null>(null);
  return <PageLeave.Provider value={guard}>{children}</PageLeave.Provider>;
}

export function useBeforeLeaving(ask: Leave | null) {
  const guard = React.useContext(PageLeave);
  const router = useRouter();
  React.useLayoutEffect(() => {
    if (!ask) return;
    if (guard) guard.current = ask;
    function follow(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element ? event.target.closest("a") : null;
      if (
        !link ||
        link.target ||
        link.hasAttribute("download") ||
        link.origin !== location.origin
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      ask?.(() => router.push(link.href));
    }
    window.addEventListener("click", follow, true);
    return () => {
      if (guard) guard.current = null;
      window.removeEventListener("click", follow, true);
    };
  }, [guard, ask, router]);
}

export function useLeavePage(): Leave {
  const guard = React.useContext(PageLeave);
  return React.useCallback(
    (go) => {
      if (guard?.current) guard.current(go);
      else go();
    },
    [guard],
  );
}

export function usePagePush() {
  const leave = useLeavePage();
  const router = useRouter();
  return React.useCallback(
    (href: string) => leave(() => router.push(href)),
    [leave, router],
  );
}
