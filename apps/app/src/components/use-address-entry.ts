"use client";

import * as React from "react";

export type AddressPatch = Readonly<Record<string, string | null>>;

export interface AddressEntry {
  readonly isLeaving: boolean;
  readonly open: (patch: AddressPatch) => void;
  readonly close: (patch: AddressPatch) => void;
}

interface OwnStep {
  readonly address: string;
  readonly below: string;
}

function addressWith(patch: AddressPatch): string {
  const address = new URL(window.location.href);
  for (const [name, value] of Object.entries(patch)) {
    if (value === null) address.searchParams.delete(name);
    else address.searchParams.set(name, value);
  }
  return address.href.replaceAll("%3A", ":");
}

function hasLayer(address: string, layer: string): boolean {
  return new URL(address).searchParams.has(layer);
}

function countStepsBack(
  layer: string,
  closed: string,
  own: OwnStep | null,
): number {
  const { href, pathname } = window.location;
  if (typeof window.navigation === "undefined")
    return own?.address === href ? 1 : 0;
  const index = window.navigation.currentEntry?.index ?? 0;
  const below = window.navigation.entries().slice(0, index).reverse();
  for (const [place, { url, sameDocument }] of below.entries()) {
    if (url === null || !sameDocument) return 0;
    if (url === closed || url === own?.below) return place + 1;
    if (new URL(url).pathname !== pathname || !hasLayer(url, layer)) return 0;
  }
  return 0;
}

export function useAddressEntry({
  layer,
  isOpen,
  write,
}: {
  readonly layer: string;
  readonly isOpen: boolean;
  readonly write: (patch: AddressPatch) => void;
}): AddressEntry {
  const [isLeaving, setIsLeaving] = React.useState(false);
  if (!isOpen && isLeaving) setIsLeaving(false);

  const latest = React.useRef({ isOpen, isLeaving, write });
  const own = React.useRef<OwnStep | null>(null);
  const opensNext = React.useRef<AddressPatch | null>(null);
  const [actions] = React.useState(() => {
    const change = (
      kind: "pushState" | "replaceState",
      patch: AddressPatch,
    ): void => {
      window.history[kind](null, "", addressWith(patch));
      queueMicrotask(() => latest.current.write(patch));
    };
    const open = (patch: AddressPatch): void => {
      const { href } = window.location;
      if (latest.current.isLeaving) {
        opensNext.current = patch;
      } else if (latest.current.isOpen) {
        const isOwn = own.current?.address === href;
        change("replaceState", patch);
        if (own.current !== null && isOwn)
          own.current = { ...own.current, address: window.location.href };
      } else {
        change("pushState", patch);
        own.current = { address: window.location.href, below: href };
      }
    };
    const close = (patch: AddressPatch): void => {
      if (latest.current.isLeaving) return;
      setIsLeaving(true);
      const steps = countStepsBack(layer, addressWith(patch), own.current);
      if (steps === 0) {
        change("replaceState", patch);
        return;
      }
      window.addEventListener(
        "popstate",
        () => {
          if (hasLayer(window.location.href, layer))
            change("replaceState", patch);
        },
        { once: true },
      );
      window.history.go(-steps);
    };
    return { open, close };
  });

  React.useLayoutEffect(() => {
    latest.current = { isOpen, isLeaving, write };
  });
  React.useLayoutEffect(() => {
    if (isOpen) return;
    own.current = null;
    const patch = opensNext.current;
    opensNext.current = null;
    if (patch !== null) actions.open(patch);
  }, [isOpen, actions]);

  return { isLeaving, ...actions };
}
