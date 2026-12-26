"use client";

import { usePathname } from "next/navigation";
import * as React from "react";

export const ROUTER_TREE_OF_A_STEP = "__PRIVATE_NEXTJS_INTERNALS_TREE";

export function forgetRouterTree(step: unknown): void {
  if (typeof step === "object" && step !== null)
    Reflect.deleteProperty(step, ROUTER_TREE_OF_A_STEP);
}

export function useOnePageForItsSteps(): void {
  const pathname = usePathname();
  React.useEffect(() => {
    const keepPresentTree = (event: PopStateEvent): void => {
      if (window.location.pathname === pathname) forgetRouterTree(event.state);
    };
    window.addEventListener("popstate", keepPresentTree, { capture: true });
    return () =>
      window.removeEventListener("popstate", keepPresentTree, {
        capture: true,
      });
  }, [pathname]);
}
