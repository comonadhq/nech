"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import * as React from "react";
import { findNextExpiryMs } from "../../lib/agent-reports-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { NeedsYouCountProvider } from "./needs-you-count";
import { FOR_YOU, refreshReports, useReportsQuery } from "./use-agent-reports";

const HOME_GAP_MS = 10_000;
const OTHER_PAGE_GAP_MS = 30_000;
const LOOK_AGAIN_MS = 1_000;
const LONGEST_WAIT_MS = 5 * 60_000;

export function NeedsYouProvider({
  workspaceSlug,
  children,
}: {
  readonly workspaceSlug: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const query = useReportsQuery(workspaceSlug, FOR_YOU);
  const isHome = usePathname() === `/w/${workspaceSlug}`;

  const read = React.useRef({ endedAt: 0, gapMs: 0 });
  React.useEffect(() => {
    read.current = {
      endedAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
      gapMs: isHome ? HOME_GAP_MS : OTHER_PAGE_GAP_MS,
    };
  }, [query.dataUpdatedAt, query.errorUpdatedAt, isHome]);
  const waiting = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshWhenFree = React.useCallback(() => {
    const isRunning =
      queryClient.isFetching({ queryKey: ["agent-reports", workspaceScope] }) >
      0;
    const { endedAt, gapMs } = read.current;
    const leftMs = isRunning ? LOOK_AGAIN_MS : endedAt + gapMs - Date.now();
    if (leftMs > 0) {
      waiting.current = setTimeout(refreshWhenFree, leftMs);
      return;
    }
    waiting.current = null;
    void refreshReports(queryClient, workspaceScope);
  }, [queryClient, workspaceScope]);
  React.useEffect(() => {
    if (waiting.current === null) return;
    clearTimeout(waiting.current);
    refreshWhenFree();
  }, [isHome, refreshWhenFree]);
  React.useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current);
      waiting.current = null;
    },
    [],
  );
  const refreshSoon = React.useCallback(() => {
    if (waiting.current === null) refreshWhenFree();
  }, [refreshWhenFree]);
  useWorkspaceEvent(["shell", "approvals"], refreshSoon);

  const pages = query.data?.pages;
  const nextExpiryMs = pages === undefined ? null : findNextExpiryMs(pages);
  const { dataUpdatedAt } = query;
  React.useEffect(() => {
    if (nextExpiryMs === null || nextExpiryMs > LONGEST_WAIT_MS) return;
    const timer = setTimeout(
      refreshSoon,
      Math.max(0, dataUpdatedAt + nextExpiryMs - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [nextExpiryMs, dataUpdatedAt, refreshSoon]);

  return (
    <NeedsYouCountProvider value={pages?.[0]?.counts.needs_you ?? null}>
      {children}
    </NeedsYouCountProvider>
  );
}
