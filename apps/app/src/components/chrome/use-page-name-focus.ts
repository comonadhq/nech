"use client";

import * as React from "react";
import { isFocusLost } from "../people/guest-focus";
import type { MobileNavState } from "./mobile-shell-model";

export function usePageNameFocus(
  pathname: string | null,
  {
    viewport,
    drawerMounted,
    quickOpen,
  }: Pick<MobileNavState, "viewport" | "drawerMounted" | "quickOpen">,
): React.RefObject<HTMLDivElement | null> {
  const isPhone = viewport === "mobile";
  const isCovered = drawerMounted || quickOpen;
  const frameRef = React.useRef<HTMLDivElement>(null);
  const lastPathRef = React.useRef(pathname);
  React.useEffect(() => {
    if (isCovered || lastPathRef.current === pathname) return;
    lastPathRef.current = pathname;
    const isInTabs =
      document.activeElement?.closest("[data-slot=shell-tabs]") != null;
    if (isPhone && (isInTabs || isFocusLost()))
      frameRef.current
        ?.querySelector<HTMLElement>("[data-slot=page-bar] h1")
        ?.focus({ preventScroll: true });
  }, [isCovered, isPhone, pathname]);
  return frameRef;
}
