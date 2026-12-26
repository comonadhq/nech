"use client";

import type {
  GetMemoryResponseDto,
  MemoryVersionViewDto,
} from "@nech/contracts";
import {
  Alert,
  Badge,
  Button,
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@nech/ui";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import * as React from "react";
import { mergePaginatedItems } from "../../lib/list-sync";
import { formatUtcDateTime } from "../../lib/shared";
import { SourceList } from "../knowledge/source-controls";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceChrome, useWorkspaceEvent } from "../workspace-chrome";
import {
  fetchMemoryDetail,
  fetchMemoryVersionsPage,
  MemoryHttpError,
} from "./memory-api";
import { FactState } from "./fact-state";
import { MemoryEditor } from "./memory-editor";
import {
  availableMemoryActions,
  memoryVisibilitySummary,
  type MemoryAction,
} from "./memory-model";

function errorStatus(error: Error | null): number | undefined {
  return error instanceof MemoryHttpError ? error.status : undefined;
}

export function MemoryDetail({
  id,
  human,
  onChange,
}: {
  readonly id: string;
  readonly human: boolean;
  readonly onChange: () => void;
}): React.JSX.Element {
  const { workspaceSlug } = useWorkspaceChrome();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const [action, setAction] = React.useState<MemoryAction | null>(null);
  const [opened, setOpened] = React.useState<GetMemoryResponseDto | null>(null);

  const detailQuery = useQuery<GetMemoryResponseDto, Error>({
    queryKey: ["memory-detail", workspaceScope, id] as const,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      fetchMemoryDetail({ workspaceSlug, memoryId: id, signal }),
  });

  const detailData = detailQuery.isError ? undefined : detailQuery.data;
  const replaceId = detailData?.record.replacesMemoryId ?? null;

  const targetQuery = useQuery<GetMemoryResponseDto, Error>({
    queryKey: ["memory-detail", workspaceScope, replaceId ?? ""] as const,
    enabled: replaceId !== null,
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) => {
      if (replaceId === null) {
        throw new Error("No replacement memory ID.");
      }
      return fetchMemoryDetail({ workspaceSlug, memoryId: replaceId, signal });
    },
  });

  const targetData = targetQuery.isError ? undefined : targetQuery.data;

  const versionsQuery = useInfiniteQuery({
    queryKey: ["memory-versions", workspaceScope, id] as const,
    initialPageParam: 0,
    retry: false,
    queryFn: ({ pageParam, signal }) =>
      fetchMemoryVersionsPage({
        workspaceSlug,
        memoryId: id,
        beforeVersion: pageParam > 0 ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextBeforeVersion !== null
        ? lastPage.nextBeforeVersion
        : undefined,
  });

  const versionRows = React.useMemo<readonly MemoryVersionViewDto[]>(() => {
    const pages = versionsQuery.data?.pages ?? [];
    let merged: readonly MemoryVersionViewDto[] = [];
    for (const page of pages) {
      merged = mergePaginatedItems(merged, page.versions, (item) =>
        String(item.version),
      );
    }
    return merged;
  }, [versionsQuery.data]);

  const reload = React.useCallback(async () => {
    await Promise.all([
      detailQuery.refetch(),
      replaceId !== null ? targetQuery.refetch() : Promise.resolve(),
      versionsQuery.refetch(),
    ]);
  }, [detailQuery, targetQuery, versionsQuery, replaceId]);

  useWorkspaceEvent(["memory-detail"], () => void reload(), {
    memoryId: id,
    replacementId: replaceId,
  });

  const record = detailData?.record;
  const actions = availableMemoryActions(record?.status, human);
  const detailErrStatus = errorStatus(detailQuery.error);
  const targetErrStatus = errorStatus(targetQuery.error);
  const lost =
    detailQuery.isError || (targetQuery.isError && action === "confirm");
  const current = detailData ?? opened;

  return (
    <section
      className="min-w-0 space-y-4 rounded-xl border border-edge bg-surface p-5"
      data-testid="memory-detail"
    >
      {lost ? (
        <Alert tone="danger">
          {detailErrStatus === 404 || targetErrStatus === 404
            ? "This memory is no longer available."
            : (detailQuery.error?.message ?? targetQuery.error?.message)}
        </Alert>
      ) : null}
      {record && detailData ? (
        <>
          <h2 className="text-xl font-semibold">{record.title}</h2>
          <div className="flex flex-wrap gap-2">
            <Badge>{record.status}</Badge>
            <Badge>Version {record.currentVersion}</Badge>
            <Badge>{record.kind}</Badge>
          </div>
          <p className="text-sm text-ink-muted">
            {record.scope} ·{" "}
            {memoryVisibilitySummary(record.scope, record.kind)}
          </p>
          <p>{record.summary}</p>
          <p className="whitespace-pre-wrap break-words">{record.body}</p>
          <p>{[...record.tags, ...record.knowledgeDomains].join(" · ")}</p>
          <SourceList sources={detailData.latestSources} />
          {record.fact !== undefined && human && !action ? (
            <FactState
              record={record}
              fact={record.fact}
              onConfirmed={() => {
                void reload();
                onChange();
              }}
              onStale={() => void reload()}
              onWrong={() => {
                setAction(record.status === "proposed" ? "reject" : "dispute");
                setOpened(detailData);
              }}
            />
          ) : null}
          {detailData.openConflict ? (
            <Alert tone="warning">
              Open dispute · {detailData.openConflict.reason}{" "}
              {detailData.openConflict.claim}
            </Alert>
          ) : null}
          {replaceId ? (
            <p>
              Replaces {targetData?.record.title ?? replaceId} · version{" "}
              {targetData?.record.currentVersion ?? "unavailable"}
            </p>
          ) : null}
          {!action ? (
            <div className="flex flex-wrap gap-2">
              {actions.map((item) => (
                <Button
                  key={item}
                  variant="secondary"
                  size="sm"
                  disabled={item === "confirm" && !!replaceId && !targetData}
                  onClick={() => {
                    setAction(item);
                    setOpened(detailData);
                  }}
                >
                  {item.slice(0, 1).toUpperCase() + item.slice(1)}
                </Button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      {action && current ? (
        <MemoryEditor
          key={action}
          action={action}
          detail={current}
          target={targetData?.record ?? null}
          unavailable={lost || !record}
          reload={reload}
          onClose={() => {
            setAction(null);
            setOpened(null);
          }}
          onSaved={() => {
            setAction(null);
            setOpened(null);
            void reload();
            onChange();
          }}
        />
      ) : null}
      {record ? (
        <Collapsible defaultOpen={false}>
          <CollapsibleTrigger className="w-auto">
            Version history
          </CollapsibleTrigger>
          <CollapsiblePanel>
            {versionRows.map((version) => (
              <div
                className="space-y-1 border-b border-edge py-3 text-sm"
                key={version.version}
              >
                Version {version.version} ·{" "}
                {formatUtcDateTime(version.createdAt)} UTC · {version.action} ·{" "}
                {version.title}
                <p>{version.summary}</p>
                <p>{version.body}</p>
                <SourceList sources={version.sources} />
              </div>
            ))}
            {versionsQuery.hasNextPage ? (
              <Button
                disabled={versionsQuery.isFetchingNextPage}
                onClick={() => void versionsQuery.fetchNextPage()}
              >
                Older versions
              </Button>
            ) : null}
            {versionsQuery.isError ? versionsQuery.error.message : null}
          </CollapsiblePanel>
        </Collapsible>
      ) : null}
    </section>
  );
}
