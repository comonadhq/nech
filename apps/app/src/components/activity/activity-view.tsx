"use client";

import type {
  GetRetentionResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import { EXPORT_OWNER_ONLY } from "@nech/contracts";
import { Alert, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { parseAsStringLiteral, useQueryState } from "nuqs";
import { useRef, useState } from "react";
import { retentionBound } from "../../lib/compliance-model";
import { useOptionalQueryClient, useServerSeededQuery } from "../providers";
import {
  ACTIVITY_TABS,
  createComplianceExport,
  fetchComplianceExports,
  fetchRetention,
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
  readonly workspaceName: string;
  readonly viewerParticipantId: string;
  readonly retention: GetRetentionResponseDto;
  readonly initialExports:
    ListWorkspaceExportsResponseDto | "owner_only" | "not_loaded";
  readonly initialTab: string;
  readonly auditQuery: string;
}

export function ActivityClient({
  workspaceSlug,
  workspaceName,
  viewerParticipantId,
  retention: firstRetention,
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
    Object.fromEntries(
      RETENTION_WINDOWS.map((k) => [k, String(firstRetention[k])]),
    ),
  );
  const retentionQuery = useServerSeededQuery<GetRetentionResponseDto>({
    queryClient,
    queryKeyPrefix: ["compliance-retention", workspaceSlug],
    initialData: firstRetention,
    networkMode: "always",
    queryFn: ({ signal }) => fetchRetention(workspaceSlug, signal),
  });
  const retention = retentionQuery.data ?? firstRetention;
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const exportKeyRef = useRef<string | null>(null);

  const exportsQuery = useServerSeededQuery<ListWorkspaceExportsResponseDto>({
    queryClient,
    queryKeyPrefix: ["compliance-exports", workspaceSlug],
    initialData:
      typeof initialExports === "string" ? undefined : initialExports,
    enabled: initialExports !== "owner_only",
    queryFn: ({ signal }) => fetchComplianceExports(workspaceSlug, signal),
  });

  const retentionMutation = useMutation(
    {
      networkMode: "always",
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
      networkMode: "always",
      mutationFn: (cancel: boolean) =>
        updateWorkspaceDeletion(workspaceSlug, cancel),
    },
    queryClient,
  );

  const busy =
    retentionMutation.isPending ||
    exportMutation.isPending ||
    deletionMutation.isPending ||
    retentionQuery.isFetching ||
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

  async function readRetention(): Promise<GetRetentionResponseDto> {
    const { data, isError, error } = await retentionQuery.refetch();
    if (isError || data === undefined)
      throw error ?? new Error("Nech cannot read this page now.");
    return data;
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

  async function handleChangeDeletion(cancel: boolean) {
    await runAction(async () => {
      try {
        await deletionMutation.mutateAsync(cancel);
      } catch (failure) {
        const { deletionDueAt } = await readRetention();
        if ((deletionDueAt === null) !== cancel) throw failure;
        return;
      }
      await readRetention();
    });
  }

  return (
    <main className="space-y-4 p-4 sm:p-6">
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
          {initialExports === "owner_only" ? (
            <p>{EXPORT_OWNER_ONLY}</p>
          ) : (
            <ExportsTabPanel
              workspaceSlug={workspaceSlug}
              viewerParticipantId={viewerParticipantId}
              exportsList={exportsQuery.data?.exports ?? null}
              busy={busy}
              onCreate={handleCreateExport}
              onRefresh={refreshExports}
            />
          )}
        </TabsPanel>
        <TabsPanel value="deletion">
          <DeletionTabPanel
            workspaceName={workspaceName}
            deletionDueAt={retention.deletionDueAt}
            viewerIsOwner={retention.viewerIsOwner}
            isUnknown={retentionQuery.isRefetchError}
            busy={deletionMutation.isPending || retentionQuery.isFetching}
            onChangeDeletion={handleChangeDeletion}
            onLookAgain={() =>
              void runAction(async () => {
                await readRetention();
              })
            }
          />
        </TabsPanel>
      </Tabs>
      {error && <Alert tone="danger">{error}</Alert>}
      {notice && <Alert tone="info">{notice}</Alert>}
    </main>
  );
}
