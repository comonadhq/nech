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
  const latestOpenKey = React.useRef(openKey);
  React.useLayoutEffect(() => {
    latestOpenKey.current = openKey;
    isGoingBack.current = false;
    if (openKey === null) hasOwnEntry.current = false;
  }, [openKey]);

  return {
    isClosing: openKey !== null && openKey === closingKey,
    open: (item) => {
      if (latestOpenKey.current !== null || hasOwnEntry.current) {
        write(item);
        return;
      }
      hasOwnEntry.current = true;
      const listAddress = addressOf(window.location.href, null);
      window.history.replaceState(null, "", listAddress);
      window.history.pushState(null, "", addressOf(listAddress, item));
      queueMicrotask(() => write(item));
    },
    goToList: () => {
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
