"use client";

import {
  Alert,
  AlertDescription,
  Button,
  Menu,
  MenuTrigger,
  MenuContent,
  MenuItem,
} from "@nech/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Clock3, ChevronDown } from "lucide-react";
import { useEffect } from "react";
import { formatUtcDateTime } from "../lib/shared";
import type { ThreadPreference } from "../lib/workspace-shell-model";
import { fetchWorkspaceApi } from "../lib/workspace-fetch";

type Change =
  | { action: "snooze"; until: string }
  | { action: "unsnooze" | "follow" | "unfollow" };

export function ThreadInboxControls({
  workspaceSlug,
  conversationId,
  rootId,
  preference,
}: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly rootId: string;
  readonly preference: ThreadPreference;
}) {
  const client = useQueryClient();
  const { following, snoozedUntil } = preference;
  const change = useMutation({
    mutationFn: async (choice: Change) => {
      const response = await fetchWorkspaceApi(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/inbox/preferences`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ threadRootMessageId: rootId, ...choice }),
        },
      );
      if (response.status === 401) window.location.assign("/login");
      if (!response.ok) throw new Error("Unable to save your thread settings.");
    },
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: ["workspace-thread", workspaceSlug, conversationId, rootId],
      }),
  });
  useEffect(() => {
    if (snoozedUntil === null) return;
    const expiry = Date.parse(snoozedUntil);
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const remaining = expiry - Date.now();
      if (remaining > 0)
        timer = setTimeout(check, Math.min(remaining, 2147483647));
      else
        void client.invalidateQueries({
          queryKey: ["workspace-thread", workspaceSlug, conversationId, rootId],
        });
    }
    check();
    return () => clearTimeout(timer);
  }, [client, workspaceSlug, conversationId, rootId, snoozedUntil]);
  const snooze = (hours: number) =>
    change.mutate({
      action: "snooze",
      until: new Date(Date.now() + hours * 3600000).toISOString(),
    });
  const Icon = following ? BellOff : Bell;
  return (
    <div className="flex w-full min-w-0 flex-wrap items-center gap-1">
      <Menu>
        <MenuTrigger
          disabled={change.isPending}
          render={
            <Button type="button" size="sm" variant="ghost">
              <Clock3 className="size-4" aria-hidden="true" />
              Snooze
              <ChevronDown className="size-3" aria-hidden="true" />
            </Button>
          }
        />
        <MenuContent align="start">
          <MenuItem onSelect={() => snooze(1)}>1 hour</MenuItem>
          <MenuItem onSelect={() => snooze(3)}>3 hours</MenuItem>
          <MenuItem onSelect={() => snooze(24)}>Tomorrow</MenuItem>
          {snoozedUntil !== null ? (
            <MenuItem onSelect={() => change.mutate({ action: "unsnooze" })}>
              Wake now
            </MenuItem>
          ) : null}
        </MenuContent>
      </Menu>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={change.isPending}
        onClick={() =>
          change.mutate({ action: following ? "unfollow" : "follow" })
        }
      >
        <Icon className="size-4" aria-hidden="true" />
        {following ? "Mute thread" : "Follow thread"}
      </Button>
      {snoozedUntil !== null ? (
        <p className="w-full text-xs text-ink-secondary">
          Snoozed until{" "}
          <time dateTime={snoozedUntil}>
            {formatUtcDateTime(snoozedUntil)} UTC
          </time>
        </p>
      ) : null}
      {!following ? (
        <p className="w-full text-xs text-ink-secondary">
          Muted, mentions still reach you
        </p>
      ) : null}
      {change.isError ? (
        <Alert>
          <AlertDescription>
            Could not save your thread settings. Try again.
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
