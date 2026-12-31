"use client";

import {
  Alert,
  AlertDescription,
  announce,
  Button,
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  toast,
} from "@nech/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { EMPTY_DRAFT, type ChatScope, type Draft } from "../../lib/chat-memory";
import {
  parseScheduledPreviews,
  presetTime,
  sendTime,
  submitSchedule,
} from "../../lib/scheduled-messages";
import { EPHEMERAL_MUTATION_OPTIONS } from "../../lib/ephemeral-mutation";
import { restartQueries } from "../../lib/restart-queries";
import { readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { useChatMemory, useTextKeeper } from "../chat-memory-provider";

function endpoint(scope: ChatScope) {
  return `/api/workspaces/${encodeURIComponent(scope.workspaceSlug)}/messages/scheduled`;
}
function queryKey(scope: ChatScope) {
  return [
    "scheduled-messages",
    scope.workspaceId,
    scope.participantId,
    scope.conversationId,
  ];
}
function formatTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CancelMessage({ scope, id }: { scope: ChatScope; id: string }) {
  const client = useQueryClient();
  const cancel = useMutation({
    mutationFn: async () => {
      const res = await fetchWorkspaceApi(
        endpoint(scope) + "?scheduledMessageId=" + encodeURIComponent(id),
        { method: "DELETE" },
      ).catch(() => null);
      if (!res?.ok)
        throw new Error("Nech could not cancel the message. Try again.");
    },
    onSuccess: () => announce("Message cancelled."),
    onSettled: () => client.invalidateQueries({ queryKey: queryKey(scope) }),
  });
  return (
    <div className="shrink-0">
      <Button
        size="sm"
        type="button"
        variant="ghost"
        className="max-sm:min-h-11"
        disabled={cancel.isPending}
        onClick={() => cancel.mutate()}
      >
        {cancel.isError ? "Try again" : "Cancel"}
      </Button>
      {cancel.isError ? (
        <Alert tone="danger">
          <AlertDescription>{cancel.error.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

export function ScheduledMessages({ scope }: { scope: ChatScope }) {
  const [open, setOpen] = useState(false);
  const scheduled = useQuery({
    queryKey: queryKey(scope),
    queryFn: async ({ signal }) => {
      const res = await fetchWorkspaceApi(
        endpoint(scope) +
          "?conversationId=" +
          encodeURIComponent(scope.conversationId),
        { signal },
      );
      const items = res.ok
        ? parseScheduledPreviews(await readJsonSafe(res))
        : undefined;
      if (!items) throw new Error("Nech could not check scheduled messages.");
      return items;
    },
    refetchInterval: 30000,
  });
  const items = scheduled.data ?? [];
  if (scheduled.isError)
    return (
      <Alert tone="danger">
        <AlertDescription>
          Nech could not check scheduled messages.{" "}
          <Button
            type="button"
            variant="ghost"
            onClick={() => void scheduled.refetch()}
          >
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  if (!items.length) return null;
  return (
    <div className="mb-1 min-w-0">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="max-sm:min-h-11"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <CalendarClock className="size-4" aria-hidden="true" />
        {items.length === 1
          ? "1 scheduled message"
          : items.length + " scheduled messages"}
        <ChevronDown
          className={open ? "size-4 rotate-180" : "size-4"}
          aria-hidden="true"
        />
      </Button>
      {open ? (
        <ul className="max-h-40 overflow-y-auto rounded-lg border border-edge bg-surface-subtle">
          {items.map((item) => (
            <li
              className="flex min-w-0 items-center gap-2 border-b border-edge px-3 py-1 last:border-0"
              key={item.id}
            >
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
                  <time
                    className="shrink-0"
                    dateTime={item.time}
                    title={new Date(item.time).toUTCString()}
                  >
                    {formatTime(item.time)}
                  </time>
                  {item.senderId !== scope.participantId ? (
                    <span className="truncate rounded border border-edge px-1 text-ink">
                      AI, {item.sender}
                    </span>
                  ) : null}
                </p>
                <p className="truncate text-sm text-ink">{item.text}</p>
              </div>
              <CancelMessage id={item.id} scope={scope} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function useSchedulePost(scope: ChatScope, draft: Draft) {
  const memory = useChatMemory();
  const keeper = useTextKeeper();
  const client = useQueryClient();
  return useMutation({
    ...EPHEMERAL_MUTATION_OPTIONS,
    mutationFn: async (sendAt: string | null) => {
      if (!sendAt)
        throw new Error("Choose a time from 1 minute to 30 days ahead.");
      if (memory.getDraft(scope) !== draft) return;
      const checking = draft.scheduleAt !== undefined;
      if (!checking) memory.setDraft(scope, { scheduleAt: sendAt });
      const locked = memory.getDraft(scope);
      await keeper.save();
      const body = JSON.stringify({
        conversationId: scope.conversationId,
        threadRootMessageId: scope.threadRootMessageId,
        broadcastToChannel: draft.isAlsoForChannel,
        idempotencyKey: draft.messageKey,
        text: draft.text.trim(),
        sendAt,
      });
      const result = await submitSchedule(
        () =>
          fetchWorkspaceApi(endpoint(scope), {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal: AbortSignal.timeout(30000),
            body,
          }),
        checking ? "check" : "schedule",
      );
      if (result.kind === "rejected") {
        if (memory.getDraft(scope) === locked)
          memory.setDraft(scope, { scheduleAt: undefined });
        throw new Error(
          result.status === 409
            ? "Check your scheduled messages before you try again."
            : "Nech could not schedule this message. Check the time and try again.",
        );
      }
      if (result.kind === "uncertain") return;
      if (memory.getDraft(scope) === locked)
        memory.setDraft(scope, EMPTY_DRAFT);
      const words = {
        pending: "Message scheduled for " + formatTime(sendAt) + ".",
        sent: "Message sent.",
        held: "Your message is waiting for approval.",
        cancelled: "Message cancelled.",
        failed: "Nech could not send this message.",
      };
      toast(words[result.status]);
    },
    onSettled: () => {
      void keeper.save();
      void restartQueries(client, queryKey(scope));
    },
  });
}

type SchedulePost = ReturnType<typeof useSchedulePost>;

export function ScheduleNotice({
  save,
  sendAt,
  clear,
}: {
  save: SchedulePost;
  sendAt: string;
  clear: () => void;
}) {
  return (
    <Alert tone="warning" className="mb-2 shrink-0">
      <AlertDescription>
        {save.isPending
          ? "Checking your schedule."
          : "Nech could not confirm the schedule. Check again to retry. Clearing this draft keeps any scheduled message."}
      </AlertDescription>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="max-sm:min-h-11"
          disabled={save.isPending}
          onClick={() => save.mutate(sendAt)}
        >
          Check again
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="max-sm:min-h-11"
          disabled={save.isPending}
          onClick={clear}
        >
          Clear draft
        </Button>
      </div>
    </Alert>
  );
}

export function ScheduleAction({
  save,
  draft,
}: {
  save: SchedulePost;
  draft: Draft;
}) {
  const field = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  if (draft.scheduleAt !== undefined && (!open || !save.isPending)) return null;
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="max-sm:min-h-11"
        onClick={() => {
          setValue(presetTime(1));
          save.reset();
          setOpen(true);
        }}
      >
        <CalendarClock className="size-4" aria-hidden="true" />
        Schedule
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!save.isPending) setOpen(next);
        }}
      >
        <DialogBackdrop />
        <DialogContent className="max-h-[85vh] space-y-4 overflow-y-auto">
          <DialogTitle>Schedule message</DialogTitle>
          <DialogDescription>
            Choose a time from 1 minute to 30 days ahead.
          </DialogDescription>
          <p className="line-clamp-3 text-sm text-ink [overflow-wrap:anywhere]">
            {draft.text}
          </p>
          <div className="flex flex-wrap gap-1">
            {(
              [
                [1, "In 1 hour"],
                [24, "Tomorrow"],
                [72, "In 3 days"],
              ] as const
            ).map(([hours, label]) => (
              <Button
                type="button"
                key={label}
                size="sm"
                variant="secondary"
                className="max-sm:min-h-11"
                onClick={() => {
                  setValue(presetTime(hours));
                  save.reset();
                }}
                disabled={save.isPending}
              >
                {label}
              </Button>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor={field}>Local date and time</Label>
            <Input
              id={field}
              className="min-w-0 max-sm:min-h-11"
              type="datetime-local"
              value={value}
              disabled={save.isPending}
              onChange={(e) => {
                setValue(e.currentTarget.value);
                save.reset();
              }}
            />
          </div>
          {save.isError ? (
            <Alert tone="danger">
              <AlertDescription>{save.error.message}</AlertDescription>
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              className="max-sm:min-h-11"
              disabled={save.isPending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="max-sm:min-h-11"
              onClick={() =>
                save.mutate(sendTime(value, Date.now()), {
                  onSuccess: () => setOpen(false),
                })
              }
              disabled={!value || save.isPending}
            >
              Schedule message
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
