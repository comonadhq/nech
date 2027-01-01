"use client";

import * as React from "react";
import { createItemMemory, type ItemMemory } from "../lib/item-memory";

export function useItemDraft<Draft>(
  memory: ItemMemory<Draft> | undefined,
  itemId: string,
  empty: Draft,
): {
  readonly draft: Draft;
  readonly read: () => Draft;
  readonly write: (draft: Draft) => void;
  readonly forget: () => void;
} {
  const [own] = React.useState(createItemMemory<Draft>);
  const store = memory ?? own;
  const read = React.useCallback(
    () => store.read(itemId) ?? empty,
    [store, itemId, empty],
  );
  return {
    draft: React.useSyncExternalStore(store.subscribe, read, read),
    read,
    write: React.useCallback(
      (draft: Draft) => store.write(itemId, draft),
      [store, itemId],
    ),
    forget: React.useCallback(() => store.forget(itemId), [store, itemId]),
  };
}
