"use client";

import * as React from "react";
import { isSameAddress } from "../../lib/same-address";

export interface OpenItemHistory<Item> {
  readonly isClosing: boolean;
  readonly open: (item: Item) => void;
  readonly moveTo: (item: Item) => void;
  readonly goToList: () => void;
  readonly forgetEntry: () => void;
}

export function useOpenItemHistory<Item>({
  openKey,
  readKey,
  addressOf,
  write,
}: {
  readonly openKey: string | null;
  readonly readKey: (search: URLSearchParams) => string | null;
  readonly addressOf: (base: string, item: Item | null) => string;
  readonly write: (item: Item | null) => void;
}): OpenItemHistory<Item> {
  const [closingKey, setClosingKey] = React.useState<string | null>(null);
  if (openKey === null && closingKey !== null) setClosingKey(null);

  const ownAddress = React.useRef<string | null>(null);
  const isGoingBack = React.useRef(false);
  const opensNext = React.useRef<{ readonly item: Item } | null>(null);
  const latestOpenKey = React.useRef(openKey);

  const isOnOwnEntry = () =>
    ownAddress.current !== null &&
    isSameAddress(ownAddress.current, window.location.href);

  function moveTo(item: Item) {
    if (!isOnOwnEntry()) {
      write(item);
      return;
    }
    window.history.replaceState(
      null,
      "",
      addressOf(window.location.href, item),
    );
    ownAddress.current = window.location.href;
    queueMicrotask(() => write(item));
  }
  function open(item: Item) {
    if (isGoingBack.current) {
      opensNext.current = { item };
      return;
    }
    setClosingKey(null);
    if (latestOpenKey.current !== null || isOnOwnEntry()) {
      moveTo(item);
      return;
    }
    const listAddress = addressOf(window.location.href, null);
    window.history.replaceState(null, "", listAddress);
    window.history.pushState(null, "", addressOf(listAddress, item));
    ownAddress.current = window.location.href;
    queueMicrotask(() => write(item));
  }
  const latest = React.useRef({ open, readKey, write });
  React.useLayoutEffect(() => {
    latest.current = { open, readKey, write };
  });

  function openWhatWaits() {
    isGoingBack.current = false;
    const next = opensNext.current;
    opensNext.current = null;
    if (next !== null) latest.current.open(next.item);
  }
  const latestOpenWhatWaits = React.useRef(openWhatWaits);
  React.useLayoutEffect(() => {
    latestOpenWhatWaits.current = openWhatWaits;
  });

  React.useLayoutEffect(() => {
    latestOpenKey.current = openKey;
    if (openKey === null) {
      ownAddress.current = null;
      latestOpenWhatWaits.current();
    } else if (!isGoingBack.current) opensNext.current = null;
  }, [openKey]);

  React.useEffect(() => {
    const endOnAnItem = () => {
      if (!isGoingBack.current) return;
      const { searchParams } = new URL(window.location.href);
      const key = latest.current.readKey(searchParams);
      if (key === null) return;
      latestOpenKey.current = key;
      const hasNext = opensNext.current !== null;
      setClosingKey(hasNext ? null : key);
      latestOpenWhatWaits.current();
      if (!hasNext) latest.current.write(null);
    };
    window.addEventListener("popstate", endOnAnItem);
    return () => window.removeEventListener("popstate", endOnAnItem);
  }, []);

  return {
    isClosing: openKey !== null && openKey === closingKey,
    open,
    moveTo,
    goToList: () => {
      opensNext.current = null;
      if (isGoingBack.current) return;
      setClosingKey(latestOpenKey.current);
      if (isOnOwnEntry()) {
        ownAddress.current = null;
        isGoingBack.current = true;
        window.history.back();
      } else write(null);
    },
    forgetEntry: () => {
      ownAddress.current = null;
    },
  };
}
