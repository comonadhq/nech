"use client";

import { WORKFLOW_STATUS_TAGS } from "@nech/contracts";
import {
  Alert,
  Button,
  SegmentedControl,
  SegmentedControlItem,
  useShortcut,
} from "@nech/ui";
import {
  createSerializer,
  parseAsString,
  parseAsStringLiteral,
  useQueryStates,
} from "nuqs";
import Link from "next/link";
import * as React from "react";
import {
  findNextNeed,
  groupRows,
  holdRowOrder,
  parseReportId,
  STAGE_LABELS,
  type HomeRow,
  type HomeSection,
  type ReportFilters,
} from "../../lib/agent-reports-model";
import type { AiSetupLinks } from "../../lib/env";
import { formatSenderName } from "../../lib/sender-person";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { AiSetupDialog } from "../ai-setup/ai-setup-dialog";
import { useNow } from "../use-now";
import { Choice } from "../workspace-chrome";
import { useDecisionStores, useUnknownResults } from "./decision-store";
import { useNeedsYouCount } from "./needs-you-count";
import { formatReportConversation } from "./report-conversation";
import { ReportDetail } from "./report-detail";
import { ReportList } from "./report-list";
import { useAgentReports } from "./use-agent-reports";
import { useMayUseKeys } from "./use-may-use-keys";
import { WaitingDetail } from "./waiting-detail";

const EVERY = "every";
const MAX_SEARCHED_PAGES = 4;
const HOME_PARAMS = {
  whose: parseAsStringLiteral(["mine", "all"]).withDefault("mine"),
  ai: parseAsString.withDefault(""),
  in: parseAsString.withDefault(""),
  stage: parseAsStringLiteral(WORKFLOW_STATUS_TAGS),
  report: parseAsString.withDefault(""),
};
const serializeHome = createSerializer(HOME_PARAMS);

function ReportSkeleton(): React.JSX.Element {
  return (
    <div className="space-y-2" data-testid="reports-loading">
      <p className="sr-only">Loading the reports</p>
      {[1, 2, 3, 4].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="h-20 rounded-xl border border-edge bg-surface-subtle"
        />
      ))}
    </div>
  );
}

function describeNeeds(count: number): string {
  if (count === 0) return "Nothing needs you";
  return count === 1 ? "1 needs you" : `${count} need you`;
}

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

interface News {
  readonly text: string;
  readonly isDone: boolean;
}

const NO_NEWS: News = { text: "", isDone: true };

export function HomeClient({
  view,
  aiSetupLinks,
}: {
  readonly view: WorkspaceShellView;
  readonly aiSetupLinks: AiSetupLinks;
}): React.JSX.Element {
  const [url, setUrl] = useQueryStates(HOME_PARAMS, {
    history: "replace",
  });
  const filters: ReportFilters = {
    whose: url.whose,
    ai: parseReportId(url.ai),
    conversation: parseReportId(url.in),
    stage: url.stage,
  };
  const hasFilter =
    filters.ai !== null ||
    filters.conversation !== null ||
    filters.stage !== null;
  const openId = parseReportId(url.report);
  const data = useAgentReports(view.workspace.slug, filters);
  const { rows: latest, firstPage } = data;
  const [addAiOpen, setAddAiOpen] = React.useState(false);
  const stores = useDecisionStores();
  const store = stores.find(view.workspace.id, view.viewer.participantId);
  const unknownResults = useUnknownResults(store);
  const mayUseKeys = useMayUseKeys();
  const [news, setNews] = React.useState(NO_NEWS);
  const ownNowMs = useNow();
  const nowMs = ownNowMs === null ? null : ownNowMs + data.clockOffsetMs;
  const hasRoomForPane = useHasRoomForPane();
  const allNeeds = useNeedsYouCount();

  const [held, setHeld] = React.useState<readonly HomeSection[] | null>(null);
  const [kept, setKept] = React.useState<HomeRow | null>(null);
  const [closingId, setClosingId] = React.useState<string | null>(null);
  if (openId === null && closingId !== null) setClosingId(null);
  const viewKey = [url.whose, url.ai, url.in, url.stage].join();
  const [lastView, setLastView] = React.useState(viewKey);
  if (viewKey !== lastView) {
    setLastView(viewKey);
    setHeld(null);
    setKept(null);
    setNews(NO_NEWS);
  }
  const shown = React.useMemo(
    () =>
      held === null
        ? { sections: groupRows(latest ?? []), hasNewOrder: false, newNeeds: 0 }
        : holdRowOrder(held, latest ?? [], data.isComplete),
    [held, latest, data.isComplete],
  );
  const rows = shown.sections.flatMap((section) => section.rows);
  const firstRow = rows[0] ?? null;
  const activeId = openId ?? kept?.id ?? firstRow?.id ?? null;
  const live = latest?.find((row) => row.id === activeId);
  const isPaneShown = openId !== null || hasRoomForPane;
  if (isPaneShown && live !== undefined && live !== kept) setKept(live);
  if (!isPaneShown && kept !== null) setKept(null);
  const listed = rows.find((row) => row.id === activeId);
  const active = listed ?? (kept?.id === activeId ? kept : undefined);
  const hasLeftTheList =
    openId === null && kept !== null && listed === undefined && data.isComplete;
  const paneId = isPaneShown ? activeId : null;

  if (openId !== null && held === null && latest !== undefined)
    setHeld(groupRows(latest));
  if (openId === null && held !== null) setHeld(null);
  if (
    held !== null &&
    openId !== null &&
    latest !== undefined &&
    active === undefined &&
    latest.length !== rows.length
  )
    setHeld(groupRows(latest));

  const isSearching =
    openId !== null &&
    active === undefined &&
    data.hasMore &&
    !data.error &&
    data.pageCount < MAX_SEARCHED_PAGES;
  const { loadMore, loadingMore } = data;
  React.useEffect(() => {
    if (isSearching && !loadingMore) void loadMore();
  }, [isSearching, loadingMore, loadMore]);

  const listRef = React.useRef<HTMLDivElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const summaryRef = React.useRef<HTMLHeadingElement>(null);
  const shouldReadNext = React.useRef(false);
  const hasOwnHistoryEntry = React.useRef(false);
  const isGoingBack = React.useRef(false);
  const keepsFocus = React.useRef(false);
  const lastOpenId = React.useRef(openId);
  React.useEffect(() => {
    const closedId = lastOpenId.current;
    lastOpenId.current = openId;
    isGoingBack.current = false;
    if (keepsFocus.current || closedId === openId) {
      keepsFocus.current = false;
      return;
    }
    if (openId === null) {
      hasOwnHistoryEntry.current = false;
      listRef.current
        ?.querySelector<HTMLElement>(
          `[data-report-row="${CSS.escape(closedId ?? "")}"]`,
        )
        ?.focus();
      return;
    }
    if (listRef.current?.offsetParent === null) headingRef.current?.focus();
  }, [openId]);

  const isOnPage = React.useRef(false);
  React.useEffect(() => {
    isOnPage.current = true;
    return () => {
      isOnPage.current = false;
    };
  }, []);
  const current = React.useRef({ sections: shown.sections, paneId, openId });
  React.useLayoutEffect(() => {
    current.current = { sections: shown.sections, paneId, openId };
  });

  function changeFilters(next: Parameters<typeof setUrl>[0]) {
    keepsFocus.current = openId !== null;
    hasOwnHistoryEntry.current = false;
    void setUrl({ ...next, report: null });
  }
  function open(row: HomeRow) {
    setKept(row);
    setNews(NO_NEWS);
    const next = { ...url, report: row.id };
    if (openId !== null || hasOwnHistoryEntry.current) {
      void setUrl(next);
      return;
    }
    hasOwnHistoryEntry.current = true;
    const listAddress = serializeHome(window.location.href, {
      ...url,
      report: null,
    });
    window.history.replaceState(null, "", listAddress);
    window.history.pushState(null, "", serializeHome(listAddress, next));
    queueMicrotask(() => void setUrl(next));
  }
  function goToList() {
    setClosingId(current.current.openId);
    if (hasOwnHistoryEntry.current) {
      hasOwnHistoryEntry.current = false;
      isGoingBack.current = true;
      window.history.back();
    } else if (!isGoingBack.current) void setUrl({ report: null });
  }
  function close() {
    if (openId !== null) goToList();
  }
  useShortcut("escape", close, { when: () => openId !== null });
  async function showAfterDecision(decidedId: string, text: string) {
    const { sections } = current.current;
    await data.forget(decidedId);
    if (!isOnPage.current) return;
    const now = current.current;
    setNews({ text, isDone: true });
    setHeld((heldSections) =>
      heldSections === null
        ? null
        : heldSections.map((section) => ({
            ...section,
            rows: section.rows.filter((row) => row.id !== decidedId),
          })),
    );
    if (now.paneId !== decidedId) {
      setKept((row) => (row?.id === decidedId ? null : row));
      return;
    }
    const next = findNextNeed(sections, decidedId);
    setKept(next);
    shouldReadNext.current = true;
    if (now.openId === null) return;
    if (next === null) goToList();
    else {
      keepsFocus.current = true;
      void setUrl({ report: next.id });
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
      setNews({ text, isDone: false });
  }
  React.useEffect(() => {
    if (paneId !== null) stores.forgetNotDecided(paneId);
  }, [stores, paneId]);
  React.useEffect(() => {
    if (!shouldReadNext.current) return;
    shouldReadNext.current = false;
    const title = headingRef.current;
    (title === null || title.offsetParent === null
      ? summaryRef.current
      : title
    )?.focus();
  }, [activeId]);

  const observedAtMs =
    firstPage === undefined ? 0 : Date.parse(firstPage.observedAt);
  const total =
    firstPage === undefined
      ? 0
      : Object.values(firstPage.counts).reduce((sum, count) => sum + count, 0);
  const canAddAi = view.viewer.role !== "contact";
  const isWholeView = filters.whose === "mine" && !hasFilter;
  const summary =
    firstPage === undefined
      ? "What needs you, and what each AI does"
      : isWholeView
        ? describeNeeds(firstPage.counts.needs_you)
        : [
            ...(allNeeds === null ? [] : [describeNeeds(allNeeds)]),
            `This list has ${total} ${total === 1 ? "row" : "rows"}`,
          ]
            .map((sentence) => `${sentence}.`)
            .join(" ");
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1
              ref={summaryRef}
              tabIndex={-1}
              className="text-2xl font-semibold"
            >
              Home
            </h1>
            <p
              className="text-sm text-ink-secondary"
              data-testid="home-summary"
            >
              {summary}
            </p>
            {data.isReadOnly ? (
              <p className="text-sm font-medium text-warning">
                This Workspace is read-only now.{" "}
                {view.viewer.canManageWorkspace ? (
                  <Link
                    href={`/w/${view.workspace.slug}/billing`}
                    className="underline"
                  >
                    See the plan
                  </Link>
                ) : (
                  "Ask an owner to look at the plan."
                )}
              </p>
            ) : null}
          </div>
          {shown.hasNewOrder ? (
            <Button
              variant="secondary"
              onClick={() => setHeld(groupRows(latest ?? []))}
            >
              {shown.newNeeds === 0
                ? "Show new order"
                : `Show new order, ${shown.newNeeds} more ${shown.newNeeds === 1 ? "needs" : "need"} you`}
            </Button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedControl<"mine" | "all">
            aria-label="Whose AI"
            value={filters.whose}
            onValueChange={(whose) => {
              if (whose !== null)
                changeFilters({ whose, ai: null, in: null, stage: null });
            }}
          >
            <SegmentedControlItem value="mine" className="max-sm:min-h-10">
              For you
            </SegmentedControlItem>
            <SegmentedControlItem value="all" className="max-sm:min-h-10">
              All AI
            </SegmentedControlItem>
          </SegmentedControl>
          <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:min-w-[32rem] sm:grid-cols-3">
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <Choice
                label="AI"
                value={filters.ai ?? EVERY}
                options={[
                  { id: EVERY, label: "Every AI" },
                  ...(firstPage?.ais ?? []).map((ai) => ({
                    id: ai.participantId,
                    label: formatSenderName({
                      senderDisplayName: ai.displayName,
                      senderKind: ai.kind,
                      senderOwnerDisplayName: ai.ownerDisplayName,
                    }),
                  })),
                ]}
                onChange={(ai) =>
                  changeFilters({ ai: ai === EVERY ? null : ai })
                }
              />
            </div>
            <div className="min-w-0">
              <Choice
                label="Channel"
                value={filters.conversation ?? EVERY}
                options={[
                  { id: EVERY, label: "Every chat" },
                  ...(firstPage?.conversations ?? []).map((conversation) => ({
                    id: conversation.conversationId,
                    label: formatReportConversation(conversation, view),
                  })),
                ]}
                onChange={(id) =>
                  changeFilters({ in: id === EVERY ? null : id })
                }
              />
            </div>
            <div className="min-w-0">
              <Choice
                label="Stage"
                value={filters.stage ?? EVERY}
                options={[
                  { id: EVERY, label: "Every stage" },
                  ...WORKFLOW_STATUS_TAGS.map((tag) => ({
                    id: tag,
                    label: STAGE_LABELS[tag],
                  })),
                ]}
                onChange={(id) =>
                  changeFilters({
                    stage:
                      WORKFLOW_STATUS_TAGS.find((tag) => tag === id) ?? null,
                  })
                }
              />
            </div>
          </div>
          {hasFilter ? (
            <Button
              variant="ghost"
              onClick={() => changeFilters({ ai: null, in: null, stage: null })}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-ink-secondary">
          &quot;For you&quot; has each item that waits for you, the tasks of
          your own AI, and each task whose newest Message mentions you.
        </p>
      </div>

      <div
        className={
          news.text === "" && !hasLeftTheList
            ? "sr-only"
            : "sticky top-12 z-10 -mx-2 flex flex-wrap items-center gap-3 rounded-lg bg-canvas px-2 py-1 md:top-0"
        }
      >
        <p
          aria-live="polite"
          data-testid="home-decided"
          className={`text-sm font-medium [overflow-wrap:anywhere] ${news.isDone && !hasLeftTheList ? "text-success" : "text-ink"}`}
        >
          {hasLeftTheList && isPaneShown && news.text === ""
            ? "The row that you see left the list."
            : news.text}
        </p>
        {hasLeftTheList && isPaneShown && firstRow !== null ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setNews(NO_NEWS);
              setKept(firstRow);
              shouldReadNext.current = true;
            }}
          >
            Show the next one
          </Button>
        ) : null}
      </div>
      {firstPage === undefined ? (
        (failure ?? <ReportSkeleton />)
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div
            ref={listRef}
            className={
              openId === null ? "space-y-4" : "hidden space-y-4 lg:block"
            }
          >
            {failure}
            {total === 0 && rows.length === 0 ? (
              <div
                data-testid="reports-empty"
                className="space-y-3 rounded-xl border border-edge bg-surface p-5"
              >
                <p className="text-sm text-ink-secondary">
                  {hasFilter
                    ? "No task matches these filters."
                    : "Nothing needs you now. Approvals, Requests, Handoffs and questions that wait for you show here. A task of an AI shows here when the AI starts a Thread with a tag, such as [START]."}
                </p>
                {hasFilter ? null : (
                  <div className="flex flex-wrap gap-2">
                    {filters.whose === "mine" ? (
                      <Button
                        variant="secondary"
                        onClick={() => changeFilters({ whose: "all" })}
                      >
                        Show all AI
                      </Button>
                    ) : null}
                    {canAddAi ? (
                      <Button onClick={() => setAddAiOpen(true)}>
                        Add your AI
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            ) : (
              <ReportList
                sections={shown.sections}
                counts={firstPage.counts}
                hasFilter={hasFilter}
                view={view}
                nowMs={nowMs ?? observedAtMs}
                unknownResults={unknownResults}
                mayUseKeys={mayUseKeys}
                activeId={paneId}
                onOpen={open}
              />
            )}
            {data.hasMore ? (
              <Button
                variant="secondary"
                className="w-full"
                disabled={data.loadingMore}
                onClick={async () => {
                  await data.loadMore();
                  setHeld(null);
                }}
              >
                {data.loadingMore
                  ? "Loading more"
                  : `Show more (${total - (latest?.length ?? 0)} left)`}
              </Button>
            ) : null}
            {firstPage.hasOlderReports ? (
              <p className="text-xs text-ink-secondary">
                This Workspace has much to show. Home has only the newest part.
              </p>
            ) : null}
          </div>
          {active === undefined ? (
            openId === null || openId === closingId ? null : isSearching ? (
              <p className="text-sm text-ink-secondary">Looking for the row</p>
            ) : (
              <div className="space-y-3 rounded-xl border border-edge bg-surface p-5">
                <p className="text-sm text-ink-secondary">
                  This is not in the list that you see now. Perhaps somebody
                  decided it, or it expired.
                </p>
                {data.hasMore ? (
                  <Button
                    variant="secondary"
                    disabled={data.loadingMore}
                    onClick={() => void loadMore()}
                  >
                    Look further back
                  </Button>
                ) : null}{" "}
                {filters.whose === "all" && !hasFilter ? null : (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setHeld(null);
                      void setUrl({
                        whose: "all",
                        ai: null,
                        in: null,
                        stage: null,
                      });
                    }}
                  >
                    Look in all AI
                  </Button>
                )}{" "}
                <Button variant="ghost" onClick={close}>
                  Close
                </Button>
              </div>
            )
          ) : isPaneShown ? (
            <div
              key={active.id}
              className="lg:sticky lg:top-12 lg:max-h-[calc(100vh-4rem)] lg:overflow-y-auto"
            >
              {active.kind === "item" ? (
                <WaitingDetail
                  item={active.item}
                  isGone={
                    listed === undefined ? data.isComplete : active.isGone
                  }
                  isReadOnly={data.isReadOnly}
                  mayUseKeys={mayUseKeys}
                  view={view}
                  nowMs={nowMs}
                  store={store}
                  headingRef={headingRef}
                  onBack={close}
                  onEngage={() => {
                    if (openId === null) open(active);
                  }}
                  onDecided={(text) => void showAfterDecision(active.id, text)}
                  onNotDecided={(text) => showNoDecision(active.id, text)}
                  onChanged={() => void data.refresh()}
                />
              ) : (
                <ReportDetail
                  report={
                    listed === undefined
                      ? { ...active.report, need: null }
                      : active.report
                  }
                  view={view}
                  observedAtMs={observedAtMs}
                  headingRef={headingRef}
                  onBack={close}
                  onWrite={() => {
                    if (openId === null) open(active);
                  }}
                  onChanged={() => void data.refresh()}
                />
              )}
            </div>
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
