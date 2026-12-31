"use client";
import { Alert, AlertDescription, Button } from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useState, type ReactNode } from "react";
import {
  canManageSync,
  parseReceipt,
  parseSyncList,
  type Destination,
} from "../../lib/channel-sync";
import { restartQueries } from "../../lib/restart-queries";
import { readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";

export async function readSync<T>(
  url: string,
  signal: AbortSignal,
  parse: (raw: unknown) => T | undefined,
) {
  const response = await fetchWorkspaceApi(url, { signal, cache: "no-store" });
  const result = response.ok ? parse(await readJsonSafe(response)) : undefined;
  if (!result) throw new Error("Nech could not check channel sync.");
  return result;
}
export async function saveSync(
  url: string,
  body: object,
  method: "POST" | "PATCH" = "POST",
) {
  const response = await fetchWorkspaceApi(url, {
    method,
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok || !parseReceipt(await readJsonSafe(response)))
    throw new Error("Nech could not save this change.");
}

function useChannelSync(
  view: WorkspaceShellView,
  channel: NonNullable<WorkspaceShellView["activeChannel"]>,
  apiOrigin: string,
) {
  const client = useQueryClient();
  const { workspace, viewer } = view;
  const { conversationId } = channel;
  const base =
    "/api/workspaces/" + encodeURIComponent(workspace.slug) + "/channel-syncs";
  const key = [
    "channel-sync",
    workspace.id,
    viewer.participantId,
    conversationId,
  ];
  const [disabled, setDisabled] = useState<Destination[]>([]);
  const query = useQuery({
    queryKey: [...key, "destinations"],
    queryFn: ({ signal }) =>
      readSync(
        base + "?conversationId=" + conversationId,
        signal,
        parseSyncList,
      ),
    refetchInterval: 30000,
  });
  const destinations = (query.data?.items ?? []).filter(
    (item) =>
      item.conversationId === conversationId &&
      !disabled.some((row) => row.id === item.id),
  );
  return {
    base,
    key,
    query,
    view,
    apiOrigin,
    channel,
    destinations,
    disabled,
    rememberDisabled: (item: Destination) =>
      setDisabled((rows) => [...rows, { ...item, status: "disabled" }]),
    canManage: canManageSync(
      viewer.kind,
      channel.viewerRole,
      viewer.canManageWorkspace,
    ),
    refresh: () => restartQueries(client, key),
  };
}
export type Sync = ReturnType<typeof useChannelSync>;
const Context = createContext<Sync | null>(null);
export const useSync = () => useContext(Context);
export function ChannelSyncProvider({
  view,
  channel,
  apiOrigin,
  children,
}: {
  view: WorkspaceShellView;
  channel: NonNullable<WorkspaceShellView["activeChannel"]>;
  apiOrigin: string;
  children: ReactNode;
}) {
  const sync = useChannelSync(view, channel, apiOrigin);
  return <Context.Provider value={sync}>{children}</Context.Provider>;
}
export function ReadError({ retry }: { retry: () => void }) {
  return (
    <Alert tone="danger">
      <AlertDescription>
        Nech could not check channel sync.{" "}
        <Button type="button" size="sm" variant="ghost" onClick={retry}>
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}
export function NechOnly() {
  const sync = useSync();
  return sync?.destinations.length ? (
    <span className="block text-xs text-ink-muted">Nech only</span>
  ) : null;
}
