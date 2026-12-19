"use client";

import type {
  GetRetentionResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import { Alert, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { retentionBound } from "../../lib/compliance-model";
import { useOptionalQueryClient } from "../providers";
import {
  ACTIVITY_TABS,
  createComplianceExport,
  fetchComplianceExports,
  isActivityTab,
  saveRetentionWindows,
  updateWorkspaceDeletion,
  type ActivityTab,
} from "./activity-api";
import { ChannelAuditPanel } from "./channel-audit-panel";
import { DeletionTabPanel } from "./deletion-tab-panel";
import { ExportsTabPanel } from "./exports-tab-panel";
import { RETENTION_WINDOWS, RetentionTabPanel } from "./retention-tab-panel";

export interface ActivityClientProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly retention: GetRetentionResponseDto;
  readonly initialExports: ListWorkspaceExportsResponseDto;
  readonly initialTab: string;
  readonly auditQuery: string;
}

export function ActivityClient({
  workspaceSlug,
  viewerParticipantId,
  retention,
  initialExports,
  initialTab,
  auditQuery,
}: ActivityClientProps) {
  const queryClient = useOptionalQueryClient();
  const [urlTab, setUrlTab] = useQueryState(
    "tab",
    parseAsStringLiteral(ACTIVITY_TABS).withOptions({ history: "replace" }),
  );
  const fallbackTab: ActivityTab = isActivityTab(initialTab)
    ? initialTab
    : "audit";
  const activeTab: ActivityTab = urlTab ?? fallbackTab;

  const [draft, setDraft] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(RETENTION_WINDOWS.map((k) => [k, String(retention[k])])),
  );
  const [deletion, setDeletion] = useState(retention.deletionDueAt);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const exportKeyRef = useRef<string | null>(null);

  const mountId = useId();
  const exportsQueryKey = useMemo(
    () => ["compliance-exports", workspaceSlug, mountId] as const,
    [workspaceSlug, mountId],
  );
  const prevInitialExportsRef = useRef(initialExports);

  const exportsQuery = useQuery<ListWorkspaceExportsResponseDto, Error>(
    {
      queryKey: exportsQueryKey,
      initialData: initialExports,
      staleTime: Infinity,
      gcTime: 0,
      queryFn: ({ signal }) => fetchComplianceExports(workspaceSlug, signal),
    },
    queryClient,
  );

  useEffect(() => {
    if (prevInitialExportsRef.current === initialExports) return;
    prevInitialExportsRef.current = initialExports;
    queryClient.setQueryData(exportsQueryKey, initialExports);
  }, [exportsQueryKey, initialExports, queryClient]);

  const retentionMutation = useMutation(
    {
      mutationFn: (values: Readonly<Record<string, number>>) =>
        saveRetentionWindows(workspaceSlug, values),
    },
    queryClient,
  );
  const exportMutation = useMutation(
    {
      gcTime: 0,
      networkMode: "always",
      mutationFn: async () => {
        const key = exportKeyRef.current;
        if (key === null) {
          throw new Error("Export idempotency key unavailable.");
        }
        await createComplianceExport(workspaceSlug, key);
      },
    },
    queryClient,
  );
  const deletionMutation = useMutation(
    {
      mutationFn: (cancel: boolean) =>
        updateWorkspaceDeletion(workspaceSlug, cancel),
    },
    queryClient,
  );

  const busy =
    retentionMutation.isPending ||
    exportMutation.isPending ||
    deletionMutation.isPending ||
    exportsQuery.isFetching;

  async function runAction(run: () => Promise<void>) {
    setNotice("");
    setError("");
    try {
      await run();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    }
  }

  async function refreshExports() {
    await runAction(async () => {
      const result = await exportsQuery.refetch();
      if (result.isError) throw result.error;
    });
  }

  async function handleSaveRetention() {
    await runAction(async () => {
      const values: Record<string, number> = {};
      for (const k of RETENTION_WINDOWS) {
        const bound = retentionBound(retention.bounds[k]);
        const value = Number(draft[k]);
        if (
          !bound ||
          !Number.isSafeInteger(value) ||
          value < bound.min ||
          value > bound.max
        ) {
          throw Error("Invalid retention window: " + k);
        }
        values[k] = value;
      }
      await retentionMutation.mutateAsync(values);
      setNotice("Retention saved.");
    });
  }

  async function handleCreateExport() {
    await runAction(async () => {
      exportKeyRef.current ??= crypto.randomUUID();
      try {
        await exportMutation.mutateAsync();
        exportKeyRef.current = null;
      } finally {
        exportMutation.reset();
      }
      const result = await exportsQuery.refetch();
      if (result.isError) throw result.error;
    });
  }

  async function handleChangeDeletion() {
    await runAction(async () => {
      const receipt = await deletionMutation.mutateAsync(Boolean(deletion));
      setDeletion(receipt.deletionDueAt);
      setConfirm(false);
    });
  }

  return (
    <main className="space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Activity</h1>
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (isActivityTab(value)) void setUrlTab(value);
        }}
      >
        <TabsList aria-label="Activity views">
          {["Audit", "Retention", "Exports", "Deletion"].map((label) => (
            <TabsTab key={label} value={label.toLowerCase()}>
              {label}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="audit">
          <ChannelAuditPanel
            workspaceSlug={workspaceSlug}
            initialQuery={auditQuery}
          />
        </TabsPanel>
        <TabsPanel value="retention">
          <RetentionTabPanel
            retention={retention}
            draft={draft}
            setDraft={setDraft}
            busy={busy}
            onSave={handleSaveRetention}
          />
        </TabsPanel>
        <TabsPanel value="exports">
          <ExportsTabPanel
            workspaceSlug={workspaceSlug}
            viewerParticipantId={viewerParticipantId}
            exportsList={exportsQuery.data.exports}
            busy={busy}
            onCreate={handleCreateExport}
            onRefresh={refreshExports}
          />
        </TabsPanel>
        <TabsPanel value="deletion">
          <DeletionTabPanel
            deletionDueAt={deletion}
            viewerIsOwner={retention.viewerIsOwner}
            confirm={confirm}
            setConfirm={setConfirm}
            busy={busy}
            onChangeDeletion={handleChangeDeletion}
          />
        </TabsPanel>
      </Tabs>
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
    </main>
  );
}
