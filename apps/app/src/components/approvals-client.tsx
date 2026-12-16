"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  Tabs,
  TabsList,
  TabsTab,
  TabsPanel,
  Card,
} from "@nech/ui";
import {
  approvalsForTab,
  mergeApprovalCards,
  statuses,
  toApprovalCard,
  type ApprovalCardState,
} from "../lib/approvals-model";
import { governanceResponses, workspaceRequest } from "../lib/governance-model";
import { createLatestRequestGuard } from "../lib/list-sync";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { ApprovalCard } from "./approval-card";
import { useWorkspaceEvent, Choice } from "./workspace-chrome";
export function ApprovalsClient({
  workspaceSlug,
  query,
  viewer,
  items,
  channels,
  initialNextCursor = null,
}: {
  workspaceSlug: string;
  query: string;
  viewer: string;
  items: readonly ApprovalCardState[];
  channels: WorkspaceShellView["channels"];
  initialNextCursor?: string | null;
}) {
  const router = useRouter(),
    params = new URLSearchParams(query);
  const statusFilter = params.get("status"),
    conversationFilter = params.get("conversationId");
  const [guard] = useState(createLatestRequestGuard);
  const [extraItems, setExtraItems] = useState<readonly ApprovalCardState[]>(
    [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    initialNextCursor,
  );
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    guard.cancel();
    setExtraItems([]);
    setNextCursor(initialNextCursor);
    setLoadingMore(false);
    setLoadError("");
  }, [guard, items, initialNextCursor, statusFilter, conversationFilter]);
  useEffect(() => guard.cancel, [guard]);
  const tabs = [
    ["awaiting", "Awaiting my decision"],
    ["requested", "Requested by me"],
    ["all", "All visible"],
  ] as const;
  const tab =
    tabs.find(([key]) => key === params.get("tab"))?.[0] ?? "awaiting";
  const approvalId = params.get("approvalId");
  const rows = approvalsForTab(
    mergeApprovalCards(items, extraItems),
    tab,
    viewer,
  );
  function change(key: string, value: string | null) {
    const next = new URLSearchParams(query);
    if (value) next.set(key, value);
    else next.delete(key);
    router.replace("/w/" + workspaceSlug + "/approvals?" + next);
  }
  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    const ticket = guard.begin();
    setLoadingMore(true);
    setLoadError("");
    const search = new URLSearchParams({ limit: "50", cursor: nextCursor });
    if (statusFilter) search.set("status", statusFilter);
    if (conversationFilter) search.set("conversationId", conversationFilter);
    const { status, data } = await workspaceRequest(
      workspaceSlug,
      "approvals?" + search,
      undefined,
      ticket.signal,
    );
    if (!ticket.isLatest()) return;
    setLoadingMore(false);
    if (status === 200 && governanceResponses.listApprovals(data)) {
      setExtraItems((prev) =>
        mergeApprovalCards(
          prev,
          data.items.map((row) => toApprovalCard(row, 0)),
        ),
      );
      setNextCursor(data.nextCursor);
    } else {
      setLoadError("Unable to load more approvals. Try again.");
    }
  }
  useWorkspaceEvent(["approvals"], () => router.refresh());
  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 overflow-y-auto p-6 text-ink">
      <h1 className="text-2xl font-semibold">Approvals</h1>
      <div className="flex flex-wrap gap-4">
        <Choice
          label="Status"
          value={params.get("status") ?? "any"}
          options={["any", ...statuses]}
          onChange={(v) => change("status", v === "any" ? null : v)}
        />
        <Choice
          label="Conversation"
          value={params.get("conversationId") ?? "any"}
          options={[
            "any",
            ...channels.map((c) => ({ id: c.conversationId, label: c.name })),
          ]}
          onChange={(v) => change("conversationId", v === "any" ? null : v)}
        />
      </div>
      <Tabs value={tab} onValueChange={(v) => change("tab", v)}>
        <TabsList>
          {tabs.map(([key, name]) => (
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
                  onClick={() => change("approvalId", row.approvalId)}
                >
                  {row.action}
                </Button>
                <span>{row.status}</span>
                <span>Expires {row.expiresAt}</span>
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
          if (!open) change("approvalId", null);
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
              onChange={() => router.refresh()}
            />
          ) : null}
          <DialogClose>Close</DialogClose>
        </DialogContent>
      </Dialog>
    </section>
  );
}
