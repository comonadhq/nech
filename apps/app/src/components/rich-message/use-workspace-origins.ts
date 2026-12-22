"use client";

import { DEFAULT_WORKSPACE_ORIGINS } from "@nech/contracts";
import * as React from "react";

export interface WorkspaceOriginsState {
  readonly origins: readonly string[];
  readonly hasResolvedOrigin: boolean;
}

export function useWorkspaceOrigins(): WorkspaceOriginsState {
  const [browserOrigin, setBrowserOrigin] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.location.origin !== "") {
      setBrowserOrigin(window.location.origin);
    }
  }, []);

  return React.useMemo(() => {
    if (browserOrigin === null) {
      return {
        origins: DEFAULT_WORKSPACE_ORIGINS,
        hasResolvedOrigin: false,
      };
    }
    const origins = new Set<string>(DEFAULT_WORKSPACE_ORIGINS);
    origins.add(browserOrigin);
    return {
      origins: [...origins],
      hasResolvedOrigin: true,
    };
  }, [browserOrigin]);
}
