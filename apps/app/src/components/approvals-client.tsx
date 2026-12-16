"use client";
import { useRouter } from "next/navigation";
import {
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
  statuses,
  type ApprovalCardState,
} from "../lib/approvals-model";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { ApprovalCard } from "./approval-card";
import { useWorkspaceEvent, Choice } from "./workspace-chrome";
export function ApprovalsClient({
  workspaceSlug,
  query,
  viewer,
  items,
  channels,
}: {
  workspaceSlug: string;
  query: string;
  viewer: string;
  items: readonly ApprovalCardState[];
  channels: WorkspaceShellView["channels"];
}) {
  const router = useRouter(),
    params = new URLSearchParams(query);
  const tabs = [
    ["awaiting", "Awaiting my decision"],
    ["requested", "Requested by me"],
    ["all", "All visible"],
  ] as const;
  const tab =
    tabs.find(([key]) => key === params.get("tab"))?.[0] ?? "awaiting";
  const approvalId = params.get("approvalId");
  const rows = approvalsForTab(items, tab, viewer);
  function change(key: string, value: string | null) {
    if (value) params.set(key, value);
    else params.delete(key);
    router.replace("/w/" + workspaceSlug + "/approvals?" + params);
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
