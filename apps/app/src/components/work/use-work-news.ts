"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import {
  describeNotDecided,
  HAS_NEWER_TEXT,
  isNewsOfPage,
  type NotDecidedItem,
} from "../../lib/decision-news";
import { readWorkAddress, type WorkPlace } from "../../lib/work-address";
import type { useDecisionStores } from "../home/decision-store";
import { useIsOnPage } from "../use-is-on-page";

interface NewsAction {
  readonly label: string;
  readonly onPress: () => void;
}

type News =
  | { readonly kind: "none" }
  | { readonly kind: "done"; readonly text: string }
  | {
      readonly kind: "discarded";
      readonly text: string;
      readonly bringBack: () => boolean;
    }
  | { readonly kind: "not_decided"; readonly item: NotDecidedItem };
const NO_NEWS: News = { kind: "none" };

function readPlace(href: string): WorkPlace {
  const { searchParams } = new URL(href, window.location.origin);
  const { open, form } = readWorkAddress(Object.fromEntries(searchParams));
  return { open, form };
}

export function useWorkNews({
  stores,
  workspaceId,
  workPath,
  openKey,
  onOpen,
}: {
  readonly stores: ReturnType<typeof useDecisionStores>;
  readonly workspaceId: string;
  readonly workPath: string;
  readonly openKey: string | null;
  readonly onOpen: (place: WorkPlace) => void;
}) {
  const router = useRouter();
  const [news, setNews] = React.useState(NO_NEWS);
  const isOnPage = useIsOnPage();
  const latestOpenKey = React.useRef(openKey);
  React.useLayoutEffect(() => {
    latestOpenKey.current = openKey;
  });
  React.useEffect(
    () =>
      stores.tellOnHome({
        workspaceId,
        show: (item) => {
          if (latestOpenKey.current !== item.itemId)
            setNews({ kind: "not_decided", item });
        },
      }),
    [stores, workspaceId],
  );
  React.useEffect(() => {
    if (openKey !== null) stores.forgetNotDecided(openKey);
  }, [stores, openKey]);

  function describe(): {
    readonly text: string;
    readonly action: NewsAction | null;
  } {
    switch (news.kind) {
      case "none":
        return { text: "", action: null };
      case "done":
        return { text: news.text, action: null };
      case "discarded":
        return {
          text: news.text,
          action: {
            label: "Bring it back",
            onPress: () => {
              setNews(
                news.bringBack() ? NO_NEWS : { ...news, text: HAS_NEWER_TEXT },
              );
            },
          },
        };
      case "not_decided":
        return {
          text: describeNotDecided(news.item, false),
          action: {
            label: "Open",
            onPress: () => {
              setNews(NO_NEWS);
              if (isNewsOfPage(news.item, workPath))
                onOpen(readPlace(news.item.href));
              else router.push(news.item.href);
            },
          },
        };
      default: {
        const unhandled: never = news;
        return unhandled;
      }
    }
  }

  return {
    ...describe(),
    isOpenNow: (key: string | null) =>
      isOnPage.current && latestOpenKey.current === key,
    clear: () => setNews(NO_NEWS),
    showDone: (text: string) => setNews({ kind: "done", text }),
    showDiscarded: (bringBack: () => boolean) =>
      setNews({ kind: "discarded", text: "Your text is gone.", bringBack }),
  };
}
