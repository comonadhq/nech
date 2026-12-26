"use client";

import * as React from "react";
import { isRecord } from "../../lib/shared";
import { findStepOfChats } from "../../lib/step-of-chats";

export interface ChatsPlace {
  readonly order: readonly string[];
  readonly scrollTop: number;
  readonly row: { readonly itemId: string; readonly top: number } | null;
}

export interface ChatSteps {
  readonly chatsHref: string;
  readonly goBack: (press: { readonly preventDefault: () => void }) => void;
  readonly readPlace: () => ChatsPlace | null;
  readonly keepPlace: (place: ChatsPlace) => void;
}

const STEP_BELOW = "nechStepBelow";

const readStepBelow = (): unknown => {
  const state: unknown = window.history.state;
  return isRecord(state) ? state[STEP_BELOW] : undefined;
};

function goToStep(key: string): void {
  const { committed, finished } = window.navigation.traverseTo(key);
  void Promise.allSettled([committed, finished]);
}

export function useChatSteps(
  pathname: string | null,
  workspaceSlug: string,
): ChatSteps {
  const chatsHref = `/w/${workspaceSlug}/chats`;
  const isStepRef = React.useRef(false);
  const lastPathRef = React.useRef(pathname);
  const placeRef = React.useRef<ChatsPlace | null>(null);

  React.useEffect(() => {
    const noteStep = () => {
      isStepRef.current = window.location.pathname !== lastPathRef.current;
    };
    window.addEventListener("popstate", noteStep);
    return () => window.removeEventListener("popstate", noteStep);
  }, []);

  React.useEffect(() => {
    if (lastPathRef.current === pathname) return;
    if (
      typeof window.navigation === "undefined" &&
      lastPathRef.current === chatsHref &&
      !isStepRef.current
    )
      window.history.replaceState(
        { ...window.history.state, [STEP_BELOW]: chatsHref },
        "",
      );
    lastPathRef.current = pathname;
    isStepRef.current = false;
  }, [chatsHref, pathname]);

  return React.useMemo(
    () => ({
      chatsHref,
      goBack: (press) => {
        const here = window.location.pathname;
        if (here === chatsHref) {
          press.preventDefault();
          return;
        }
        if (typeof window.navigation !== "undefined") {
          const index = window.navigation.currentEntry?.index ?? 0;
          const key = findStepOfChats(
            window.navigation.entries().slice(0, index).reverse(),
            workspaceSlug,
          );
          if (key === null) return;
          press.preventDefault();
          goToStep(key);
          return;
        }
        if (readStepBelow() !== chatsHref) return;
        press.preventDefault();
        window.history.back();
      },
      readPlace: () => (isStepRef.current ? placeRef.current : null),
      keepPlace: (place) => {
        placeRef.current = place;
      },
    }),
    [chatsHref, workspaceSlug],
  );
}
