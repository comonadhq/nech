"use client";

import { CompactButton, NoticeLine, useShortcut } from "@nech/ui";
import type * as React from "react";
import type { NotDecided } from "../../lib/decision-news";
import type { WorkPlace } from "../../lib/work-address";
import type { GroupOf, HeldRow } from "../../lib/work-order";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { useDecisionStores, useUnknownResults } from "../home/decision-store";
import { useListFocus } from "../list-page/use-list-focus";
import { useMayUseKeys } from "../list-page/use-may-use-keys";
import { useRowKeys } from "../list-page/use-row-keys";
import { useHeldWork } from "./use-held-work";
import type { useWorkAddress } from "./use-work-address";
import { useWorkNews } from "./use-work-news";

type WorkAddressState = ReturnType<typeof useWorkAddress>;

export interface WorkPageProps {
  readonly view: WorkspaceShellView;
  readonly address: WorkAddressState;
  readonly isPhone: boolean;
}

export function useWorkFrame<Row extends HeldRow, Group extends GroupOf<Row>>({
  view,
  address,
  latest,
  isSettled,
  orderKey,
  failure,
  thing,
  refresh,
  placeOf,
}: Pick<WorkPageProps, "view" | "address"> & {
  readonly latest: readonly (Group & GroupOf<Row>)[] | undefined;
  readonly isSettled: boolean;
  readonly orderKey: string;
  readonly failure: string;
  readonly thing: string;
  readonly refresh: () => Promise<void>;
  readonly placeOf: (row: Row) => WorkPlace;
}) {
  const { openKey, form, filters } = address;
  const focus = useListFocus({
    openId: openKey,
    hasRows: latest !== undefined,
  });
  const held = useHeldWork<Row, Group>({
    latest,
    isSettled,
    viewKey: orderKey,
    isItemOpen: openKey !== null && !address.isClosing,
    listRef: focus.listRef,
  });
  const mayUseKeys = useMayUseKeys();
  useRowKeys(focus.listRef, openKey, mayUseKeys);
  useShortcut("escape", address.goToList, {
    when: () => openKey !== null && form === null,
  });
  const stores = useDecisionStores();
  const workspaceId = view.workspace.id;
  const viewerId = view.viewer.participantId;
  const store = stores.find(workspaceId, viewerId);
  const unknownResults = useUnknownResults(store);
  const workPath = `/w/${view.workspace.slug}/work`;
  const news = useWorkNews({
    stores,
    workspaceId,
    workPath,
    openKey,
    onOpen: address.open,
  });

  function open(place: WorkPlace, { detail }: { readonly detail: number }) {
    if (detail > 0) focus.openWithOnePress();
    news.clear();
    address.open(place);
  }
  function moveOn(place: WorkPlace) {
    focus.readNextRow();
    focus.keepOnNextMove();
    address.moveOpenTo(place);
  }
  function showAfter(itemId: string, text: string) {
    news.showDone(text);
    if (!news.isOpenNow(itemId)) return;
    const isWaitingForViewer =
      filters.show === "waiting" && filters.who === viewerId;
    if (!isWaitingForViewer) {
      focus.readOpenRowAgain();
      return;
    }
    const waiting = held.groups.flatMap<Row>(({ rows }) => rows);
    const place = waiting.findIndex((row) => row.itemId === itemId);
    const next = waiting[place + 1] ?? waiting[place - 1];
    if (next !== undefined) moveOn(placeOf(next));
  }
  async function readNewOrder() {
    await refresh();
    held.takeNewOrder();
  }
  function tellNotDecided(notDecided: NotDecided) {
    if (openKey === null) return;
    const place = { open: address.openItem, form };
    stores.tellNotDecided({
      ...notDecided,
      workspaceId,
      itemId: openKey,
      href: `${workPath}${address.hrefOf(place)}`,
    });
  }

  const changesText =
    held.changes === 0
      ? ""
      : held.changes === 1
        ? `One ${thing} changed.`
        : `${held.changes} ${thing}s changed.`;
  const noticeAction =
    news.action ??
    (failure !== ""
      ? { label: "Try again", onPress: () => void refresh() }
      : held.changes > 0
        ? { label: "Show", onPress: held.takeNewOrder }
        : null);
  const notice: React.ReactNode = (
    <NoticeLine
      text={[news.text, failure, changesText]
        .filter((part) => part !== "")
        .join(" ")}
      action={
        noticeAction === null ? null : (
          <CompactButton variant="inverse" onClick={noticeAction.onPress}>
            {noticeAction.label}
          </CompactButton>
        )
      }
    />
  );

  return {
    focus,
    held,
    news,
    store,
    unknownResults,
    mayUseKeys,
    notice,
    open,
    moveOn,
    showAfter,
    readNewOrder,
    tellNotDecided,
  };
}
