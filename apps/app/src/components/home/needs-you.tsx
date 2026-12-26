"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import * as React from "react";
import { findNextExpiryMs } from "../../lib/agent-reports-model";
import { useRefreshAt, useSlowRefresh } from "../list-page/use-slow-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { NeedsYouCountProvider } from "./needs-you-count";
import { FOR_YOU, refreshReports, useReportsQuery } from "./use-agent-reports";

const SHORT_GAP_MS = 10_000;
const LONG_GAP_MS = 30_000;

export function NeedsYouProvider({
  workspaceSlug,
  children,
}: {
  readonly workspaceSlug: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { query, pages } = useReportsQuery(workspaceSlug, FOR_YOU);
  const isHome = usePathname() === `/w/${workspaceSlug}`;

  const refreshSoon = useSlowRefresh({
    endedAtMs: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
    isReading: React.useCallback(
      () =>
        queryClient.isFetching({
          queryKey: ["agent-reports", workspaceScope],
        }) > 0,
      [queryClient, workspaceScope],
    ),
    gapMs: React.useCallback(
      (isOwnChange: boolean) =>
        isOwnChange || isHome ? SHORT_GAP_MS : LONG_GAP_MS,
      [isHome],
    ),
    refresh: React.useCallback(
      () => void refreshReports(queryClient, workspaceScope),
      [queryClient, workspaceScope],
    ),
  });
  useWorkspaceEvent(["shell", "approvals", "knowledge"], () =>
    refreshSoon(false),
  );
  React.useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success")
          refreshSoon(true);
      }),
    [queryClient, refreshSoon],
  );

  useRefreshAt(
    pages === undefined ? null : findNextExpiryMs(pages),
    query.dataUpdatedAt,
    refreshSoon,
  );

  return (
    <NeedsYouCountProvider value={pages?.[0]?.counts.needs_you ?? null}>
      {children}
    </NeedsYouCountProvider>
  );
}
