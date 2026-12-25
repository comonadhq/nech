"use client";

import * as React from "react";
import { pinFirstSelection } from "./list-sync";

export function useListSelection(options: {
  readonly selectedId: string | null;
  readonly firstRowId: string | undefined;
  readonly onSelect: (nextId: string | null) => void;
}): {
  readonly activeId: string | null;
  readonly select: (nextId: string | null) => void;
} {
  const { selectedId, firstRowId, onSelect } = options;
  const [defaultId, setDefaultId] = React.useState<string | null>(null);
  if (selectedId === null && defaultId === null && firstRowId !== undefined) {
    setDefaultId(firstRowId);
  }
  const select = React.useCallback(
    (nextId: string | null) => {
      if (nextId === null) setDefaultId(null);
      onSelect(nextId);
    },
    [onSelect],
  );
  return {
    activeId: selectedId ?? pinFirstSelection(defaultId, firstRowId),
    select,
  };
}
