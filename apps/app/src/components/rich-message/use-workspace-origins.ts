"use client";

import { DEFAULT_WORKSPACE_ORIGINS } from "@nech/contracts";
import * as React from "react";

export function useWorkspaceOrigins(
  extraOrigins?: readonly string[] | undefined,
): readonly string[] {
  const [browserOrigin, setBrowserOrigin] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin !== "") {
      setBrowserOrigin(window.location.origin);
    }
  }, []);

  const extraKey = extraOrigins?.join("|") ?? "";

  return React.useMemo(() => {
    const origins = new Set<string>(DEFAULT_WORKSPACE_ORIGINS);
    if (extraOrigins !== undefined) {
      for (const origin of extraOrigins) {
        if (origin !== "") origins.add(origin);
      }
    }
    if (browserOrigin !== null) {
      origins.add(browserOrigin);
    }
    return [...origins];
  }, [browserOrigin, extraKey]);
}
