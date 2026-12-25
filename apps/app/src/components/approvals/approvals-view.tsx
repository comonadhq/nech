"use client";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs";
import { useEffect, useRef, useState } from "react";
import {
  approvalsForTab,
  mergeApprovalCards,
  statuses,
  toApprovalCard,
  type ApprovalCardState,
} from "../../lib/approvals-model";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { APPROVAL_WORDS, formatExpiry } from "../../lib/item-words";
import { formatUtcDateTime } from "../../lib/shared";
import { useKnownReports } from "../home/use-agent-reports";
import { describeApprovalTalk } from "../../lib/approval-talk";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { useNow } from "../use-now";
import {
  Choice,
  useWorkspaceChrome,
  useWorkspaceEvent,
} from "../workspace-chrome";
import { nameParticipant } from "../../lib/participant-name";
import { ApprovalCard } from "./approval-card";
import {
  APPROVAL_TABS,
  fetchApprovalsMorePage,
  isApprovalQueueTab,
  type ApprovalQueueTab,
} from "./approvals-api";

const TAB_LABELS: readonly (readonly [ApprovalQueueTab, string])[] = [
  ["awaiting", "Awaiting my decision"],
  ["requested", "Requested by me"],
  ["all", "All visible"],
];

export interface ApprovalsClientProps {
  readonly workspaceSlug: string;
  readonly query: string;
  readonly viewer: string;
  readonly items: readonly ApprovalCardState[];
  readonly channels: WorkspaceShellView["channels"];
  readonly initialNextCursor?: string | null;
}

export function ApprovalsClient({
  workspaceSlug,
  query,
  viewer,
  items,
  channels,
  initialNextCursor = null,
}: ApprovalsClientProps) {
  const router = useRouter();
  const queryClient = useOptionalQueryClient();
  const chrome = useWorkspaceChrome();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const ownNowMs = useNow();
  const participants =
    chrome.status === "ready" ? chrome.sidebar.participants : [];
  const nameOf = (participantId: string) =>
    nameParticipant(participants, viewer, participantId);
  const known = useKnownReports(queryClient, workspaceScope);
  const nowMs = ownNowMs === null ? null : ownNowMs + known.clockOffsetMs;
  const describeState = (row: ApprovalCardState) =>
    describeApprovalTalk(row, viewer, nameOf, known.find(row.approvalId))
      ?.state ?? null;
  const params = new URLSearchParams(query);
  const initialTabParam = params.get("tab");
  const initialTab: ApprovalQueueTab = isApprovalQueueTab(initialTabParam)
    ? initialTabParam
    : "awaiting";

  const [filterState, setFilterState] = useQueryStates(
    {
      status: parseAsString,
      conversationId: parseAsString,
    },
    { shallow: false, history: "replace" },
  );

  const [uiState, setUiState] = useQueryStates(
    {
      tab: parseAsStringLiteral(APPROVAL_TABS)
        .withDefault(initialTab)
        .withOptions({ clearOnDefault: false }),
      approvalId: parseAsString,
    },
    { shallow: true, history: "replace" },
  );

  const statusFilter = filterState.status;
  const conversationFilter = filterState.conversationId;
  const tab = uiState.tab;
  const approvalId = uiState.approvalId;

  const [extraItems, setExtraItems] = useState<readonly ApprovalCardState[]>(
    [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    initialNextCursor,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const filterVersionRef = useRef(0);
  const loadMoreAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    loadMoreAbortRef.current?.abort();
    loadMoreAbortRef.current = null;
    setExtraItems([]);
    setNextCursor(initialNextCursor);
    setLoadingMore(false);
    setLoadError("");
    filterVersionRef.current += 1;
  }, [items, initialNextCursor, statusFilter, conversationFilter]);

  useEffect(() => {
    return () => {
      loadMoreAbortRef.current?.abort();
      loadMoreAbortRef.current = null;
    };
  }, []);

  const loadMoreMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: (input: {
        readonly cursor: string;
        readonly version: number;
        readonly signal: AbortSignal;
      }) =>
        fetchApprovalsMorePage(
          workspaceSlug,
          {
            cursor: input.cursor,
            statusFilter,
            conversationFilter,
          },
          input.signal,
        ).then((data) => ({ data, version: input.version })),
    },
    queryClient,
  );

  const rows = approvalsForTab(
    mergeApprovalCards(items, extraItems),
    tab,
    viewer,
  );

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    const version = filterVersionRef.current;
    setLoadingMore(true);
    setLoadError("");
    try {
      const result = await loadMoreMutation.mutateAsync({
        cursor: nextCursor,
        version,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        result.version !== filterVersionRef.current
      ) {
        return;
      }
      setExtraItems((prev) =>
        mergeApprovalCards(
          prev,
          result.data.items.map((row) => toApprovalCard(row, 0)),
        ),
      );
      setNextCursor(result.data.nextCursor);
    } catch (err) {
      if (controller.signal.aborted || version !== filterVersionRef.current) {
        return;
      }
      setLoadError(
        err instanceof Error
          ? err.message
          : "Unable to load more approvals. Try again.",
      );
    } finally {
      if (version === filterVersionRef.current) {
        setLoadingMore(false);
      }
    }
  }

  useWorkspaceEvent(["approvals"], () => router.refresh());

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 overflow-y-auto p-4 sm:p-6 text-ink">
      <h1 className="text-2xl font-semibold">Approvals</h1>
      <div className="flex flex-wrap gap-4">
        <Choice
          label="Status"
          value={statusFilter ?? "any"}
          options={[
            { id: "any", label: "Any" },
            ...statuses.map((id) => ({ id, label: APPROVAL_WORDS[id].text })),
          ]}
          onChange={(v) =>
            void setFilterState({ status: v === "any" ? null : v })
          }
        />
        <Choice
          label="Conversation"
          value={conversationFilter ?? "any"}
          options={[
            "any",
            ...channels.map((c) => ({ id: c.conversationId, label: c.name })),
          ]}
          onChange={(v) =>
            void setFilterState({ conversationId: v === "any" ? null : v })
          }
        />
      </div>
      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (isApprovalQueueTab(v)) void setUiState({ tab: v });
        }}
      >
        <TabsList>
          {TAB_LABELS.map(([key, name]) => (
            <TabsTab key={key} value={key}>
              {name}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value={tab} className="space-y-3 pt-4">
          {rows.length ? (
            rows.map((row) => (
              <Card
                key={row.approvalId}
                className="flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <Button
                  variant="secondary"
                  className="h-auto min-h-10 max-w-full whitespace-normal break-words text-left"
                  onClick={() =>
                    void setUiState({ approvalId: row.approvalId })
                  }
                >
                  {row.action}
                </Button>
                <span className="min-w-0 text-sm text-ink-secondary [overflow-wrap:anywhere]">
                  From {nameOf(row.requesterParticipantId)}
                </span>
                <Badge tone={APPROVAL_WORDS[row.status].tone}>
                  {APPROVAL_WORDS[row.status].text}
                </Badge>
                {row.status === "pending" ||
                row.status === "clarification_requested" ? (
                  <time
                    dateTime={row.expiresAt}
                    title={`${formatUtcDateTime(row.expiresAt)} UTC`}
                    className="text-sm text-ink-secondary"
                  >
                    {formatExpiry(row.expiresAt, nowMs)}
                  </time>
                ) : null}
                {describeState(row) === null ? null : (
                  <p className="w-full text-sm text-ink-secondary [overflow-wrap:anywhere]">
                    {describeState(row)}
                  </p>
                )}
              </Card>
            ))
          ) : (
            <p>No approvals in this view.</p>
          )}
          {loadError ? (
            <Alert>
              <AlertDescription>{loadError}</AlertDescription>
            </Alert>
          ) : null}
          {nextCursor ? (
            <Button
              variant="secondary"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? "Loading more…" : "Load more"}
            </Button>
          ) : null}
        </TabsPanel>
      </Tabs>
      <Dialog
        open={Boolean(approvalId)}
        onOpenChange={(open) => {
          if (!open) void setUiState({ approvalId: null });
        }}
      >
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>Approval details</DialogTitle>
          <DialogDescription>
            Review the action and its consequences.
          </DialogDescription>
          {approvalId ? (
            <ApprovalCard
              key={approvalId}
              approvalId={approvalId}
              workspaceSlug={workspaceSlug}
              viewer={viewer}
              place="page"
              onChange={() => router.refresh()}
            />
          ) : null}
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
    </section>
  );
}
