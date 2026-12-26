"use client";

import * as React from "react";

export interface OpenItemHistory<Item> {
  readonly isClosing: boolean;
  readonly open: (item: Item) => void;
  readonly goToList: () => void;
  readonly forgetEntry: () => void;
}

export function useOpenItemHistory<Item>({
  openKey,
  addressOf,
  write,
}: {
  readonly openKey: string | null;
  readonly addressOf: (base: string, item: Item | null) => string;
  readonly write: (item: Item | null) => void;
}): OpenItemHistory<Item> {
  const [closingKey, setClosingKey] = React.useState<string | null>(null);
  if (openKey === null && closingKey !== null) setClosingKey(null);

  const hasOwnEntry = React.useRef(false);
  const isGoingBack = React.useRef(false);
  const opensNext = React.useRef<{ readonly item: Item } | null>(null);
  const latestOpenKey = React.useRef(openKey);

  function open(item: Item) {
    if (isGoingBack.current) {
      opensNext.current = { item };
      return;
    }
    setClosingKey(null);
    if (latestOpenKey.current !== null || hasOwnEntry.current) {
      write(item);
      return;
    }
    hasOwnEntry.current = true;
    const listAddress = addressOf(window.location.href, null);
    window.history.replaceState(null, "", listAddress);
    window.history.pushState(null, "", addressOf(listAddress, item));
    queueMicrotask(() => write(item));
  }
  const latestOpen = React.useRef(open);
  React.useLayoutEffect(() => {
    latestOpen.current = open;
  });

  React.useLayoutEffect(() => {
    latestOpenKey.current = openKey;
    isGoingBack.current = false;
    const next = opensNext.current;
    opensNext.current = null;
    if (openKey !== null) return;
    hasOwnEntry.current = false;
    if (next !== null) latestOpen.current(next.item);
  }, [openKey]);

  return {
    isClosing: openKey !== null && openKey === closingKey,
    open,
    goToList: () => {
      opensNext.current = null;
      setClosingKey(latestOpenKey.current);
      if (hasOwnEntry.current) {
        hasOwnEntry.current = false;
        isGoingBack.current = true;
        window.history.back();
      } else if (!isGoingBack.current) write(null);
    },
    forgetEntry: () => {
      hasOwnEntry.current = false;
    },
  };
}
