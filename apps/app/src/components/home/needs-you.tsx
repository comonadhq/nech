"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import * as React from "react";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";
import { NeedsYouCountProvider } from "./needs-you-count";
import { FOR_YOU, refreshReports, useReportsQuery } from "./use-agent-reports";

const HOME_GAP_MS = 10_000;
const OTHER_PAGE_GAP_MS = 30_000;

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

  const read = React.useRef({ isRunning: false, endedAt: 0, gapMs: 0 });
  React.useEffect(() => {
    read.current = {
      isRunning: query.isFetching,
      endedAt: Math.max(query.dataUpdatedAt, query.errorUpdatedAt),
      gapMs: isHome ? HOME_GAP_MS : OTHER_PAGE_GAP_MS,
    };
  }, [query.isFetching, query.dataUpdatedAt, query.errorUpdatedAt, isHome]);
  const waiting = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (waiting.current !== null) clearTimeout(waiting.current);
      waiting.current = null;
    },
    [isHome],
  );
  useWorkspaceEvent(["shell", "approvals"], () => {
    if (waiting.current !== null) return;
    const refreshWhenFree = () => {
      const { isRunning, endedAt, gapMs } = read.current;
      const leftMs = isRunning ? gapMs : endedAt + gapMs - Date.now();
      if (leftMs > 0) {
        waiting.current = setTimeout(refreshWhenFree, leftMs);
        return;
      }
      waiting.current = null;
      void refreshReports(queryClient, workspaceScope);
    };
    refreshWhenFree();
  });

  return (
    <NeedsYouCountProvider
      value={query.data?.pages[0]?.counts.needs_you ?? null}
    >
      {children}
    </NeedsYouCountProvider>
  );
}
