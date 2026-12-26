"use client";

import * as React from "react";
import {
  buildHomeRowHref,
  isNewsOfHomeRow,
  type NotDecided,
  type NotDecidedItem,
} from "../../lib/decision-news";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useStateForKey } from "../list-page/use-state-for-key";
import { useDecisionStores } from "./decision-store";
import { NO_NEWS } from "./home-news";

export function useHomeNews({
  workspace: { id: workspaceId, slug },
  viewKey,
  openId,
  allRows,
  onOpenRow,
}: {
  readonly workspace: WorkspaceShellView["workspace"];
  readonly viewKey: string;
  readonly openId: string | null;
  readonly allRows: readonly { readonly id: string }[] | undefined;
  readonly onOpenRow: (itemId: string) => void;
}) {
  const homePath = `/w/${slug}`;
  const stores = useDecisionStores();
  const [news, change] = useStateForKey(viewKey, NO_NEWS);
  const latestOpenId = React.useRef(openId);
  React.useLayoutEffect(() => {
    latestOpenId.current = openId;
  });
  React.useEffect(
    () =>
      stores.tellOnHome({
        workspaceId,
        show: (item) => {
          if (latestOpenId.current !== item.itemId)
            change(() => ({ kind: "not_decided", item }));
        },
      }),
    [stores, workspaceId, change],
  );
  React.useEffect(() => {
    if (openId !== null)
      stores.forgetNotDecided({ workspaceId, itemId: openId });
  }, [stores, workspaceId, openId]);
  const clear = () => change(() => NO_NEWS);

  return {
    news,
    isItemOver:
      news.kind === "not_decided" &&
      isNewsOfHomeRow(news.item, homePath) &&
      allRows?.some(({ id }) => id === news.item.itemId) === false,
    clear,
    clearFor: (itemId: string) =>
      change((now) =>
        now.kind === "not_decided" && now.item.itemId !== itemId
          ? now
          : NO_NEWS,
      ),
    showDone: (text: string) => change(() => ({ kind: "done", text })),
    tellNotDecided: (itemId: string, notDecided: NotDecided) =>
      stores.tellNotDecided({
        ...notDecided,
        workspaceId,
        itemId,
        href: buildHomeRowHref(homePath, itemId),
      }),
    openItem: (item: NotDecidedItem) => {
      clear();
      if (isNewsOfHomeRow(item, homePath)) onOpenRow(item.itemId);
      else stores.openItem(item);
    },
  };
}
