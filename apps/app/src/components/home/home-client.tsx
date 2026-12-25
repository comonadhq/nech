"use client";

import { Alert, Button, useShortcut } from "@nech/ui";
import * as React from "react";
import {
  findNextNeed,
  type HomeRow,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import type { AiSetupLinks } from "../../lib/env";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { useNow } from "../use-now";
import { useDecisionStores, useUnknownResults } from "./decision-store";
import { HomeFilters, HomeHeader, summarizeHome } from "./home-header";
import { HomeList, HomeListSkeleton } from "./home-list";
import { HomeNews, NO_NEWS } from "./home-news";
import { HomePane, MissingRow } from "./home-pane";
import { useNeedsYouCount } from "./needs-you-count";
import { useAgentReports } from "./use-agent-reports";
import { useHomeAddress } from "./use-home-address";
import { useHomeFocus } from "./use-home-focus";
import { useHomeRows } from "./use-home-rows";
import { useMayUseKeys } from "./use-may-use-keys";
import { useRowSearch } from "./use-row-search";
import { useStateForKey } from "./use-state-for-key";

const WIDE = "(min-width: 64rem)";

function subscribeToWidth(listener: () => void): () => void {
  const wide = window.matchMedia(WIDE);
  wide.addEventListener("change", listener);
  return () => wide.removeEventListener("change", listener);
}

function useHasRoomForPane(): boolean {
  return React.useSyncExternalStore(
    subscribeToWidth,
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

function useIsOnPage(): React.RefObject<boolean> {
  const isOnPage = React.useRef(false);
  React.useEffect(() => {
    isOnPage.current = true;
    return () => {
      isOnPage.current = false;
    };
  }, []);
  return isOnPage;
}

export function HomeClient({
  view,
  aiSetupLinks,
}: {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}): React.JSX.Element {
  const address = useHomeAddress();
  const { filters, hasFilter, openId } = address;
  const data = useAgentReports(view.workspace.slug, filters);
  const { rows: latest, firstPage } = data;
  const list = useHomeRows({
    latest,
    isComplete: data.isComplete,
    viewKey: address.viewKey,
    openId,
    hasRoomForPane: useHasRoomForPane(),
  });
  const { active, isPaneShown } = list;
  const isSearching = useRowSearch(
    openId !== null && active === undefined && !address.isClosing,
    data,
  );
  const paneId = isPaneShown ? list.activeId : null;
  const focus = useHomeFocus({ openId, activeId: list.activeId });
  const [news, changeNews] = useStateForKey(address.viewKey, NO_NEWS);
  const stores = useDecisionStores();
  const store = stores.find(view.workspace.id, view.viewer.participantId);
  const unknownResults = useUnknownResults(store);
  const mayUseKeys = useMayUseKeys();
  const allNeeds = useNeedsYouCount();
  const [addAiOpen, setAddAiOpen] = React.useState(false);
  const ownNowMs = useNow();
  const nowMs = ownNowMs === null ? null : ownNowMs + data.clockOffsetMs;

  const isOnPage = useIsOnPage();
  const current = React.useRef({ sections: list.sections, paneId, openId });
  React.useLayoutEffect(() => {
    current.current = { sections: list.sections, paneId, openId };
  });

  function changeFilters(next: Partial<ReportFilters>) {
    if (openId !== null) focus.keepOnNextMove();
    address.changeFilters(next);
  }
  function open(row: HomeRow) {
    list.showInPane(row);
    changeNews(() => NO_NEWS);
    address.open(row.id);
  }
  function close() {
    if (openId !== null) address.goToList();
  }
  useShortcut("escape", close, { when: () => openId !== null });

  async function showAfterDecision(decidedId: string, text: string) {
    const { sections } = current.current;
    await data.forget(decidedId);
    if (!isOnPage.current) return;
    const now = current.current;
    changeNews(() => ({ text, isDone: true }));
    list.dropRow(decidedId);
    if (now.paneId !== decidedId) {
      list.leavePane(decidedId);
      return;
    }
    const next = findNextNeed(sections, decidedId);
    list.showInPane(next);
    focus.readNextRow();
    if (now.openId === null) return;
    if (next === null) address.goToList();
    else {
      focus.keepOnNextMove();
      address.moveOpenTo(next.id);
    }
  }
  function showNoDecision(itemId: string, text: string) {
    if (!isOnPage.current)
      stores.tellNotDecided({
        itemId,
        text,
        href: `/w/${view.workspace.slug}?report=${itemId}`,
      });
    else if (current.current.paneId !== itemId)
      changeNews(() => ({ text, isDone: false }));
  }
  React.useEffect(() => {
    if (paneId !== null) stores.forgetNotDecided(paneId);
  }, [stores, paneId]);

  const observedAtMs =
    firstPage === undefined ? 0 : Date.parse(firstPage.observedAt);
  const total = Object.values(firstPage?.counts ?? {}).reduce(
    (sum, count) => sum + count,
    0,
  );
  const canAddAi = view.viewer.role !== "contact";
  const [firstRow] = list.rows;
  const failure = data.error ? (
    <Alert tone="danger">
      <span>{data.error}</span>{" "}
      <Button variant="secondary" size="sm" onClick={() => void data.refresh()}>
        Try again
      </Button>
    </Alert>
  ) : null;

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
      <div
        className={openId === null ? "space-y-5" : "hidden space-y-5 lg:block"}
      >
        <HomeHeader
          view={view}
          titleRef={focus.summaryRef}
          summary={
            firstPage === undefined
              ? "What needs you, and what each AI does"
              : summarizeHome({
                  needs: firstPage.counts.needs_you,
                  total,
                  allNeeds,
                  isWholeView: filters.whose === "mine" && !hasFilter,
                })
          }
          isReadOnly={data.isReadOnly}
          newOrder={
            list.hasNewOrder
              ? { newNeeds: list.newNeeds, onShow: list.takeNewOrder }
              : null
          }
        />
        <HomeFilters
          view={view}
          filters={filters}
          hasFilter={hasFilter}
          choices={firstPage}
          onChange={changeFilters}
        />
      </div>
      <HomeNews
        news={news}
        hasLeftTheList={list.hasLeftTheList}
        isPaneShown={isPaneShown}
        onShowNext={
          firstRow === undefined
            ? null
            : () => {
                changeNews(() => NO_NEWS);
                list.showInPane(firstRow);
                focus.readNextRow();
              }
        }
      />
      {firstPage === undefined ? (
        (failure ?? <HomeListSkeleton />)
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div
            ref={focus.listRef}
            className={
              openId === null ? "space-y-4" : "hidden space-y-4 lg:block"
            }
          >
            {failure}
            <HomeList
              sections={list.sections}
              hasFilter={hasFilter}
              view={view}
              nowMs={nowMs ?? observedAtMs}
              unknownResults={unknownResults}
              mayUseKeys={mayUseKeys}
              activeId={paneId}
              onOpen={open}
              firstPage={firstPage}
              total={total}
              loadedCount={latest?.length ?? 0}
              hasMore={data.hasMore}
              isLoadingMore={data.loadingMore}
              onLoadMore={() => void data.loadMore().then(list.takeNewOrder)}
              onShowAll={
                filters.whose === "mine"
                  ? () => changeFilters({ whose: "all" })
                  : null
              }
              onAddAi={canAddAi ? () => setAddAiOpen(true) : null}
            />
          </div>
          {active === undefined ? (
            openId === null || address.isClosing ? null : (
              <MissingRow
                isSearching={isSearching}
                hasMore={data.hasMore}
                isLoadingMore={data.loadingMore}
                loadMore={data.loadMore}
                onLookInAll={
                  filters.whose === "all" && !hasFilter
                    ? null
                    : address.lookInAll
                }
                onClose={close}
              />
            )
          ) : isPaneShown ? (
            <HomePane
              key={active.id}
              row={active}
              isListed={list.isActiveListed}
              isListComplete={data.isComplete}
              isReadOnly={data.isReadOnly}
              mayUseKeys={mayUseKeys}
              view={view}
              nowMs={nowMs}
              observedAtMs={observedAtMs}
              store={store}
              headingRef={focus.headingRef}
              onBack={close}
              onEngage={() => {
                if (openId === null) open(active);
              }}
              onDecided={(text) => void showAfterDecision(active.id, text)}
              onNotDecided={(text) => showNoDecision(active.id, text)}
              onChanged={() => void data.refresh()}
            />
          ) : null}
        </div>
      )}
      {canAddAi ? (
        <AiSetupDialog
          open={addAiOpen}
          onOpenChange={setAddAiOpen}
          workspaceSlug={view.workspace.slug}
          links={aiSetupLinks}
          onClosed={() => void data.refresh()}
        />
      ) : null}
    </div>
  );
}
