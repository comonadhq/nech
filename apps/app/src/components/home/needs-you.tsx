"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import * as React from "react";
import { findNextExpiryMs } from "../../lib/agent-reports-model";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { NeedsYouCountProvider } from "./needs-you-count";
import {
  FOR_YOU,
  readablePages,
  refreshReports,
  useReportsQuery,
} from "./use-agent-reports";

const SHORT_GAP_MS = 10_000;
const LONG_GAP_MS = 30_000;
const LOOK_AGAIN_MS = 1_000;
const LONGEST_WAIT_MS = 5 * 60_000;

interface Waiting {
  readonly isOwnChange: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
}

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

  const read = React.useRef({ endedAt: 0, isHome });
  React.useEffect(() => {
    read.current = {
      endedAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
      isHome,
    };
  }, [query.dataUpdatedAt, query.errorUpdatedAt, isHome]);
  const waiting = React.useRef<Waiting | null>(null);
  const refreshWhenFree = React.useCallback(
    (isOwnChange: boolean) => {
      const isRunning =
        queryClient.isFetching({
          queryKey: ["agent-reports", workspaceScope],
        }) > 0;
      const gapMs =
        isOwnChange || read.current.isHome ? SHORT_GAP_MS : LONG_GAP_MS;
      const leftMs = isRunning
        ? LOOK_AGAIN_MS
        : read.current.endedAt + gapMs - Date.now();
      waiting.current =
        leftMs > 0
          ? {
              isOwnChange,
              timer: setTimeout(() => refreshWhenFree(isOwnChange), leftMs),
            }
          : null;
      if (leftMs <= 0) void refreshReports(queryClient, workspaceScope);
    },
    [queryClient, workspaceScope],
  );
  const refreshSoon = React.useCallback(
    (isOwnChange: boolean) => {
      if (waiting.current !== null) {
        if (waiting.current.isOwnChange || !isOwnChange) return;
        clearTimeout(waiting.current.timer);
      }
      refreshWhenFree(isOwnChange);
    },
    [refreshWhenFree],
  );
  React.useEffect(() => {
    if (waiting.current === null) return;
    clearTimeout(waiting.current.timer);
    refreshWhenFree(waiting.current.isOwnChange);
  }, [isHome, refreshWhenFree]);
  React.useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current.timer);
      waiting.current = null;
    },
    [],
  );
  useWorkspaceEvent(["shell", "approvals"], () => refreshSoon(false));
  React.useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success")
          refreshSoon(true);
      }),
    [queryClient, refreshSoon],
  );

  const pages = readablePages(query);
  const nextExpiryMs = pages === undefined ? null : findNextExpiryMs(pages);
  const { dataUpdatedAt } = query;
  React.useEffect(() => {
    if (nextExpiryMs === null) return;
    const leftMs = Math.max(0, nextExpiryMs - Date.now());
    if (leftMs > LONGEST_WAIT_MS) return;
    const timer = setTimeout(() => refreshSoon(false), leftMs);
    return () => clearTimeout(timer);
  }, [nextExpiryMs, dataUpdatedAt, refreshSoon]);

  return (
    <NeedsYouCountProvider value={pages?.[0]?.counts.needs_you ?? null}>
      {children}
    </NeedsYouCountProvider>
  );
}
