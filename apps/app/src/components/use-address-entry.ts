"use client";

import * as React from "react";

export type AddressPatch = Readonly<Record<string, string | null>>;

export interface AddressEntry {
  readonly isLeaving: boolean;
  readonly open: (patch: AddressPatch) => void;
  readonly close: (patch: AddressPatch) => void;
}

function addressWith(patch: AddressPatch): URL {
  const address = new URL(window.location.href);
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) address.searchParams.delete(name);
    else address.searchParams.set(name, value);
  }
  return address;
}

function isAddressBelow(address: URL): boolean {
  if (typeof window.navigation === "undefined") return false;
  const index = window.navigation.currentEntry?.index ?? 0;
  return window.navigation.entries()[index - 1]?.url === address.href;
}

export function useAddressEntry({
  isOpen,
  write,
}: {
  readonly isOpen: boolean;
  readonly write: (patch: AddressPatch) => void;
}): AddressEntry {
  const [isLeaving, setIsLeaving] = React.useState(false);
  if (!isOpen && isLeaving) setIsLeaving(false);

  const latest = React.useRef({ isOpen, isLeaving, write });
  const hasOwnEntry = React.useRef(false);
  const opensNext = React.useRef<AddressPatch | null>(null);
  const [actions] = React.useState(() => {
    const open = (patch: AddressPatch): void => {
      if (latest.current.isLeaving) {
        opensNext.current = patch;
      } else if (latest.current.isOpen) {
        latest.current.write(patch);
      } else {
        hasOwnEntry.current = true;
        window.history.pushState(null, "", addressWith(patch));
        queueMicrotask(() => latest.current.write(patch));
      }
    };
    const close = (patch: AddressPatch): void => {
      if (latest.current.isLeaving) return;
      setIsLeaving(true);
      if (hasOwnEntry.current || isAddressBelow(addressWith(patch)))
        window.history.back();
      else latest.current.write(patch);
    };
    return { open, close };
  });

  React.useLayoutEffect(() => {
    latest.current = { isOpen, isLeaving, write };
  });
  React.useLayoutEffect(() => {
    if (isOpen) return;
    hasOwnEntry.current = false;
    const patch = opensNext.current;
    opensNext.current = null;
    if (patch !== null) actions.open(patch);
  }, [isOpen, actions]);

  return { isLeaving, ...actions };
}
