"use client";

import type { AgentReportDto } from "@nech/contracts";
import { Alert, CompactButton, Label, Textarea } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../../lib/pending-send";
import type { ItemMemory } from "../../lib/item-memory";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { parseSendMessageResponse } from "../../lib/workspace-shell-model";
import { usePendingThreadReply } from "../providers";

async function postReply(
  workspaceSlug: string,
  submission: PendingSubmission,
): Promise<void> {
  const response = await fetchWorkspaceApi(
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
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const payload = await readJsonSafe(response);
  if (!response.ok)
    throw new Error(readApiError(payload, "Unable to send the reply."));
  if (parseSendMessageResponse(payload) === undefined)
    throw new Error("Received an invalid reply confirmation.");
}

export function ReportReply({
  workspaceSlug,
  workspaceId,
  report,
  canSend,
  drafts,
  onSent,
}: {
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly report: AgentReportDto;
  readonly canSend: boolean;
  readonly drafts: ItemMemory<string>;
  readonly onSent: () => void;
}): React.JSX.Element {
  const { conversationId, channelSlug, channelName, archived } =
    report.conversation;
  const { pendingReply, setPendingReply } = usePendingThreadReply(
    workspaceId,
    conversationId,
    report.rootMessageId,
  );
  const [text, showText] = React.useState(
    drafts.read(report.rootMessageId) ?? pendingReply?.text ?? "",
  );
  function setText(next: string) {
    showText(next);
    if (next === "") drafts.forget(report.rootMessageId);
    else drafts.write(report.rootMessageId, next);
  }
  const [wasSent, setWasSent] = React.useState(false);
  const submission = React.useRef<PendingSubmission | null>(null);
  const isSending = pendingReply !== null && pendingReply.errorMessage === null;
  const [seenPending, setSeenPending] = React.useState(pendingReply);
  if (seenPending !== pendingReply) {
    setSeenPending(pendingReply);
    if (seenPending !== null && pendingReply === null) {
      setWasSent(true);
      if (text.trim() === seenPending.text) showText("");
    }
  }
  const send = useMutation({
    mutationFn: async () => {
      if (submission.current !== null)
        await postReply(workspaceSlug, submission.current);
    },
    onSuccess: () => {
      if (
        drafts.read(report.rootMessageId)?.trim() === submission.current?.text
      )
        drafts.forget(report.rootMessageId);
      submission.current = null;
      setPendingReply(null);
      onSent();
    },
    onError: (error) => {
      if (submission.current !== null)
        setPendingReply({ ...submission.current, errorMessage: error.message });
    },
  });
  const fieldId = `report-reply-${report.rootMessageId}`;
  const isBlocked = archived || !canSend;

  function submit() {
    const trimmed = text.trim();
    if (trimmed === "" || isSending || isBlocked) return;
    submission.current =
      pendingReply?.text === trimmed
        ? { ...pendingReply, errorMessage: null }
        : createPendingSubmission({
            idempotencyKey: crypto.randomUUID(),
            conversationId,
            channelSlug: channelSlug ?? "thread",
            channelName: channelName ?? "Thread",
            text: trimmed,
            threadRootMessageId: report.rootMessageId,
          });
    setPendingReply(submission.current);
    setWasSent(false);
    send.mutate();
  }

  return (
    <form
      method="post"
      className="flex w-full flex-wrap items-end gap-2 py-1"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {pendingReply?.errorMessage ? (
        <Alert tone="danger" className="basis-full">
          {pendingReply.errorMessage} Your text is still here.
        </Alert>
      ) : null}
      <Label htmlFor={fieldId} className="sr-only">
        Reply to {report.ai.displayName}
      </Label>
      <Textarea
        id={fieldId}
        rows={1}
        value={text}
        disabled={isBlocked}
        placeholder={
          archived
            ? "This channel is archived, so nobody can reply"
            : isBlocked
              ? "You cannot send messages in this workspace now"
              : `Reply to ${report.ai.displayName}`
        }
        className="field-sizing-content max-h-40 min-h-(--nech-size-form) min-w-0 flex-1 resize-none px-2.5 py-1.5"
        onChange={(event) => {
          setText(event.target.value);
          setWasSent(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <CompactButton
        type="submit"
        size="form"
        disabled={isBlocked || isSending || text.trim() === ""}
      >
        {isSending
          ? "Sending"
          : pendingReply?.errorMessage
            ? "Send again"
            : "Send reply"}
      </CompactButton>
      <p
        aria-live="polite"
        className={wasSent ? "basis-full text-ink-secondary" : "sr-only"}
      >
        {wasSent ? "Reply sent. The AI reads it at its next pause." : ""}
      </p>
    </form>
  );
}
