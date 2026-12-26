"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import {
  parseGetHandoffResponse,
  parseGetRequestStatusResponse,
} from "../../lib/m4-client-model";
import { describeExport } from "../../lib/handoff-package";
import type { OpenTask } from "../../lib/work-address";
import {
  readHandoffContent,
  readRequestContent,
  type NameOf,
  type WorkContent,
} from "../../lib/work-content";
import { parseOpenWorkItemResponse } from "../../lib/work-doors";
import { formatWorkParty } from "../../lib/work-row";
import { AccessLostError, readWorkspace } from "../list-page/read-workspace";
import { useIsTabVisible } from "../list-page/use-is-tab-visible";
import { useQueryRefresh } from "../list-page/use-query-refresh";
import { useOptionalWorkspaceId } from "../providers";
import { useWorkspaceEvent } from "../workspace-chrome";

const FAILURE = "Unable to read this now.";
const REFRESH_INTERVAL_MS = 5 * 60_000;
const LOOK_AT_FILE_EACH_MS = 3_000;
const MOST_LOOKS_AT_FILE = 60;

export async function readWorkItem(
  workspaceSlug: string,
  { kind, itemId }: OpenTask,
  signal: AbortSignal,
) {
  const read = { workspaceSlug, failure: FAILURE, signal };
  const [opened, detail] = await Promise.all([
    readWorkspace({
      ...read,
      path: `work/${kind}/${itemId}`,
      parse: parseOpenWorkItemResponse,
    }),
    kind === "request"
      ? readWorkspace({
          ...read,
          path: `requests/${itemId}`,
          parse: parseGetRequestStatusResponse,
        }).then((request) => ({ kind: "request" as const, request }))
      : readWorkspace({
          ...read,
          path: `handoffs/${itemId}`,
          parse: parseGetHandoffResponse,
        }).then((handoff) => ({ kind: "handoff" as const, handoff })),
  ]);
  return { opened, detail };
}

export function useWorkItem(
  workspaceSlug: string,
  { kind, itemId }: OpenTask,
  viewerId: string,
  nameOf: NameOf,
) {
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const isTabVisible = useIsTabVisible();
  const { data, error, dataUpdatedAt, errorUpdatedAt } = useQuery({
    queryKey: ["work-item", workspaceScope, kind, itemId],
    enabled: isTabVisible,
    retry: false,
    gcTime: 0,
    queryFn: ({ signal }) =>
      readWorkItem(workspaceSlug, { kind, itemId }, signal),
    refetchInterval: ({ state }) =>
      state.dataUpdateCount < MOST_LOOKS_AT_FILE &&
      state.data?.detail.kind === "handoff" &&
      state.data.detail.handoff.exports.some(
        (one) => describeExport(one).isMoving,
      )
        ? LOOK_AT_FILE_EACH_MS
        : REFRESH_INTERVAL_MS,
  });
  const hasAccess = !(error instanceof AccessLostError);
  const opened = hasAccess ? data?.opened : undefined;
  const observedAtMs = opened === undefined ? 0 : Date.parse(opened.observedAt);
  const ends = [
    opened?.item.request?.expiresAt,
    opened?.item.request?.leaseExpiresAt,
  ]
    .flatMap((at) => (at === null || at === undefined ? [] : [Date.parse(at)]))
    .filter((atMs) => atMs > observedAtMs);
  const { refresh, refreshSoon } = useQueryRefresh({
    queryKey: ["work-item", workspaceScope, kind, itemId],
    dataUpdatedAt,
    errorUpdatedAt,
    nextEndMs: ends.length === 0 ? null : Math.min(...ends),
    clockOffsetMs: observedAtMs - dataUpdatedAt,
  });
  useWorkspaceEvent(["requests", "handoffs"], refreshSoon);
  const content: WorkContent | undefined = React.useMemo(() => {
    if (data === undefined || !hasAccess) return undefined;
    const { starter, holder } = data.opened.item;
    const nameInTask: NameOf = (id) => {
      const party = [starter, holder].find((one) => one?.participantId === id);
      return party === undefined || party === null
        ? nameOf(id)
        : formatWorkParty(party, viewerId);
    };
    return data.detail.kind === "request"
      ? readRequestContent(data.detail.request, nameInTask)
      : readHandoffContent(data.detail.handoff, nameInTask);
  }, [data, hasAccess, nameOf, viewerId]);
  const passedOn =
    hasAccess && data?.detail.kind === "handoff" ? data.detail.handoff : null;
  return { opened, content, passedOn, error, hasAccess, refresh };
}
