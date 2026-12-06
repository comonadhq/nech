"use client";

import type { SendMessageResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Label,
  ScrollArea,
  ShellFrame,
  ShellHeader,
  ShellMain,
  ShellSidebar,
  Textarea,
} from "@nech/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Hash,
  Info,
  Lock,
  LogOut,
  RotateCcw,
  Send,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../lib/pending-send";
import {
  composeShellMessage,
  type WorkspaceShellView,
} from "../lib/workspace-shell-model";

interface WorkspaceShellClientProps {
  readonly initialView: WorkspaceShellView;
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "N";
  const second = parts[1]?.[0] ?? parts[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

function formatUtcTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkspaceShellView(value: unknown): value is WorkspaceShellView {
  return (
    isRecord(value) &&
    isRecord(value.workspace) &&
    isRecord(value.viewer) &&
    Array.isArray(value.channels) &&
    Array.isArray(value.messages) &&
    Array.isArray(value.memberships)
  );
}

function readApiError(payload: unknown, fallback: string): string {
  if (
    isRecord(payload) &&
    isRecord(payload.error) &&
    typeof payload.error.message === "string"
  ) {
    return payload.error.message;
  }
  return fallback;
}

export function WorkspaceShellClient({
  initialView,
}: WorkspaceShellClientProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const workspaceSlug = initialView.workspace.slug;
  const initialChannelSlug = initialView.activeChannel?.slug ?? null;

  const [channelQuery, setChannelQuery] = useQueryState(
    "channel",
    parseAsString.withOptions({ history: "push", shallow: true }),
  );
  const selectedChannelSlug = channelQuery ?? initialChannelSlug;

  const shellQuery = useQuery<WorkspaceShellView>({
    queryKey: ["workspace-shell", workspaceSlug, selectedChannelSlug],
    queryFn: async () => {
      const url = new URL(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/shell`,
        window.location.origin,
      );
      if (selectedChannelSlug !== null) {
        url.searchParams.set("channel", selectedChannelSlug);
      }
      const response = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      if (response.status === 401) {
        queryClient.clear();
        window.location.assign("/login");
        throw new Error("Session expired.");
      }
      const data: unknown = await response.json();
      if (!response.ok) {
        throw new Error(readApiError(data, "Unable to load channel."));
      }
      if (!isWorkspaceShellView(data)) {
        throw new Error("Invalid workspace shell payload.");
      }
      return data;
    },
    ...(selectedChannelSlug === initialChannelSlug
      ? { initialData: initialView }
      : {}),
    placeholderData: (previous) => previous,
  });

  const view = shellQuery.data ?? initialView;
  const activeChannel = view.activeChannel;

  const [draftText, setDraftText] = React.useState("");
  const [composerError, setComposerError] = React.useState<string | null>(null);
  const [pendingSend, setPendingSend] =
    React.useState<PendingSubmission | null>(null);
  const [isSending, setIsSending] = React.useState(false);
  const [signingOut, setSigningOut] = React.useState(false);

  async function postSubmission(submission: PendingSubmission): Promise<void> {
    setIsSending(true);
    setComposerError(null);
    setPendingSend(submission);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/messages`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(toRetrySendInput(submission)),
        },
      );
      if (response.status === 401) {
        queryClient.clear();
        window.location.assign("/login");
        return;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setPendingSend({
          ...submission,
          errorMessage: readApiError(
            payload,
            "Message delivery failed. Retry to preserve order without duplicates.",
          ),
        });
        return;
      }

      const posted: SendMessageResponseDto | undefined =
        isRecord(payload) &&
        typeof payload.id === "string" &&
        typeof payload.conversationId === "string" &&
        typeof payload.sequence === "string" &&
        typeof payload.postedAt === "string" &&
        typeof payload.inboxCount === "number" &&
        typeof payload.replayed === "boolean"
          ? {
              id: payload.id,
              conversationId: payload.conversationId,
              sequence: payload.sequence,
              postedAt: payload.postedAt,
              inboxCount: payload.inboxCount,
              replayed: payload.replayed,
            }
          : undefined;

      if (posted === undefined) {
        setPendingSend({
          ...submission,
          errorMessage: "Received an invalid confirmation from the API.",
        });
        return;
      }

      setPendingSend(null);
      await queryClient.invalidateQueries({
        queryKey: ["workspace-shell", workspaceSlug],
      });
    } catch {
      setPendingSend({
        ...submission,
        errorMessage:
          "Network error while sending. Retry will reuse the original channel and idempotency key.",
      });
    } finally {
      setIsSending(false);
    }
  }

  async function handleSendMessage(
    event?: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event?.preventDefault();
    if (isSending) return;
    const key = crypto.randomUUID();
    const composed = composeShellMessage(view, draftText, key);
    if (!composed.ok) {
      setComposerError(composed.reason);
      return;
    }
    if (activeChannel === null) {
      setComposerError("Select a channel before sending a message.");
      return;
    }
    const submission = createPendingSubmission({
      idempotencyKey: composed.input.idempotencyKey,
      conversationId: composed.input.conversationId,
      channelSlug: activeChannel.slug,
      channelName: activeChannel.name,
      text: draftText,
    });
    setDraftText("");
    await postSubmission(submission);
  }

  async function handleSignOut(): Promise<void> {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      queryClient.clear();
      window.location.assign("/login");
    }
  }

  return (
    <ShellFrame>
      <ShellSidebar>
        <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-4 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-sidebar-ink">
              {view.workspace.name}
            </p>
            <p className="truncate font-mono text-xs text-sidebar-muted">
              /{view.workspace.slug}
            </p>
          </div>
          <div className="flex items-center gap-1">
            <Dialog>
              <DialogTrigger
                aria-label="Workspace details"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-ink cursor-pointer"
              >
                <Info className="h-4 w-4" aria-hidden="true" />
              </DialogTrigger>
              <DialogBackdrop />
              <DialogContent>
                <DialogTitle>{view.workspace.name}</DialogTitle>
                <DialogDescription>
                  Tenant-isolated Nech workspace routed through the API with
                  PostgreSQL row-level security.
                </DialogDescription>
                <dl className="mt-4 space-y-2 rounded-lg border border-edge bg-surface-subtle p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Slug</dt>
                    <dd className="font-mono font-medium text-ink">
                      {view.workspace.slug}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Participant</dt>
                    <dd className="font-medium text-ink">
                      {view.viewer.displayName} ({view.viewer.role})
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Visible channels</dt>
                    <dd className="font-medium text-ink">
                      {view.channels.length}
                    </dd>
                  </div>
                </dl>
                <div className="mt-5 flex justify-end">
                  <DialogClose>Close</DialogClose>
                </div>
              </DialogContent>
            </Dialog>

            <Button
              variant="sidebar"
              size="icon"
              aria-label="Switch workspace"
              className="h-8 w-8 justify-center"
              render={<Link href="/onboarding" />}
            >
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        <nav aria-label="Channels" className="flex-1 overflow-y-auto px-3 py-4">
          <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-sidebar-muted">
            Channels
          </p>
          {view.channels.length === 0 ? (
            <p className="px-2 text-xs text-sidebar-muted">
              No channels available.
            </p>
          ) : (
            <ul className="space-y-1">
              {view.channels.map((channel) => {
                const isActive = activeChannel?.slug === channel.slug;
                return (
                  <li key={channel.conversationId}>
                    <Button
                      type="button"
                      variant="sidebar"
                      size="sm"
                      data-active={isActive ? "true" : "false"}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => {
                        setComposerError(null);
                        void setChannelQuery(channel.slug);
                      }}
                      className="justify-between px-2.5"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {channel.kind === "private_channel" ? (
                          <Lock
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        ) : (
                          <Hash
                            className="h-3.5 w-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{channel.slug}</span>
                      </span>
                      <Badge tone="sidebar">{channel.lastSequence}</Badge>
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <div className="flex items-center justify-between gap-2 rounded-lg bg-sidebar-surface px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Avatar className="h-8 w-8 border-sidebar-border bg-accent text-accent-ink">
                <AvatarFallback>
                  {initialsFor(view.viewer.displayName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-sidebar-ink">
                  {view.viewer.displayName}
                </p>
                <p className="truncate text-[11px] text-sidebar-muted">
                  {view.viewer.role}
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="sidebar"
              size="sm"
              aria-label="Sign out"
              onClick={() => void handleSignOut()}
              disabled={signingOut}
              className="w-auto px-2"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Sign out</span>
            </Button>
          </div>
        </div>
      </ShellSidebar>

      <ShellMain>
        <ShellHeader>
          <div className="min-w-0">
            <div className="flex shrink-0 items-center gap-2">
              <h1 className="truncate text-lg font-semibold text-ink">
                {activeChannel !== null
                  ? `#${activeChannel.slug}`
                  : view.workspace.name}
              </h1>
              {activeChannel !== null ? (
                <Badge
                  tone={
                    activeChannel.kind === "private_channel"
                      ? "warning"
                      : "neutral"
                  }
                >
                  {activeChannel.kind === "private_channel"
                    ? "Private"
                    : "Public"}
                </Badge>
              ) : null}
            </div>
            {activeChannel !== null && activeChannel.purpose !== "" ? (
              <p className="truncate text-xs text-ink-muted">
                {activeChannel.purpose}
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Badge tone="success">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>RLS active</span>
            </Badge>
          </div>
        </ShellHeader>

        {shellQuery.isError ? (
          <div className="p-5">
            <Alert tone="danger">
              <AlertTitle>Unable to refresh channel</AlertTitle>
              <AlertDescription>
                {shellQuery.error instanceof Error
                  ? shellQuery.error.message
                  : "Channel request failed."}
              </AlertDescription>
              <div className="mt-3">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void shellQuery.refetch()}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </Button>
              </div>
            </Alert>
          </div>
        ) : null}

        <ScrollArea className="flex-1 px-6 py-5">
          {activeChannel === null ? (
            <div className="rounded-xl border border-edge bg-surface p-8 text-center">
              <h2 className="text-base font-semibold text-ink">
                No accessible channels
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Join a channel in this workspace to view and post messages.
              </p>
            </div>
          ) : view.messages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-edge-strong bg-surface p-8 text-center">
              <h2 className="text-base font-semibold text-ink">
                Start the conversation in #{activeChannel.slug}
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Messages posted here are persisted atomically through the Nech
                API with monotonic sequence numbers.
              </p>
            </div>
          ) : (
            <ol aria-label="Channel messages" className="space-y-3">
              {view.messages.map((message) => (
                <li
                  key={message.id}
                  data-testid="message-item"
                  data-sequence={message.sequence}
                  className="rounded-xl border border-edge bg-surface p-4 shadow-xs"
                >
                  <div className="flex items-start gap-3">
                    <Avatar className="mt-0.5 h-8 w-8">
                      <AvatarFallback>
                        {initialsFor(message.senderDisplayName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-sm font-semibold text-ink">
                          {message.senderDisplayName}
                        </span>
                        <span className="font-mono text-xs text-ink-muted">
                          #{message.sequence}
                        </span>
                        <time
                          dateTime={message.postedAt}
                          className="text-xs text-ink-muted"
                        >
                          {formatUtcTime(message.postedAt)} UTC
                        </time>
                      </div>
                      <div className="mt-1.5 space-y-1 text-sm leading-relaxed text-ink-secondary">
                        {message.blocks.map((block, index) => (
                          <p
                            key={`${message.id}-${index}`}
                            className="whitespace-pre-wrap break-words"
                          >
                            {block.text}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </ScrollArea>

        <footer className="border-t border-edge bg-surface px-6 py-4">
          {pendingSend !== null && pendingSend.errorMessage !== null ? (
            <div className="mb-3">
              <Alert tone="danger">
                <AlertTitle>
                  Message to #{pendingSend.channelSlug} not sent
                </AlertTitle>
                <AlertDescription>{pendingSend.errorMessage}</AlertDescription>
                <p className="mt-1 truncate text-xs text-ink-secondary">
                  Queued text: &ldquo;{pendingSend.text}&rdquo;
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={isSending}
                    onClick={() => void postSubmission(pendingSend)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isSending
                        ? "Retrying..."
                        : `Retry send to #${pendingSend.channelSlug}`}
                    </span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={isSending}
                    onClick={() => setPendingSend(null)}
                  >
                    Discard
                  </Button>
                </div>
              </Alert>
            </div>
          ) : null}

          {composerError !== null ? (
            <div className="mb-3">
              <Alert tone="warning">
                <AlertDescription>{composerError}</AlertDescription>
              </Alert>
            </div>
          ) : null}

          <form
            onSubmit={(e) => void handleSendMessage(e)}
            className="space-y-3"
          >
            <Label htmlFor="channel-message-input">
              {activeChannel !== null
                ? `Message #${activeChannel.slug}`
                : "Message"}
            </Label>
            <Textarea
              id="channel-message-input"
              name="message"
              rows={3}
              placeholder={
                activeChannel !== null
                  ? `Write a message in #${activeChannel.slug}...`
                  : "Select a channel first..."
              }
              value={draftText}
              onChange={(e) => {
                setDraftText(e.target.value);
                if (composerError !== null) setComposerError(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void handleSendMessage();
                }
              }}
              disabled={
                !view.viewer.canSend || activeChannel === null || isSending
              }
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-muted">
                Press Cmd/Ctrl + Enter to send
              </p>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  !view.viewer.canSend ||
                  activeChannel === null ||
                  isSending ||
                  draftText.trim() === ""
                }
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{isSending ? "Sending..." : "Send message"}</span>
              </Button>
            </div>
          </form>
        </footer>
      </ShellMain>
    </ShellFrame>
  );
}
