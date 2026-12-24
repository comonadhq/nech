"use client";

import type { AgentReportDto } from "@nech/contracts";
import { Alert, Button, Label, Textarea } from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import * as React from "react";
import {
  createPendingSubmission,
  toRetrySendInput,
  type PendingSubmission,
} from "../../lib/pending-send";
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
  onWrite,
  onSent,
}: {
  readonly workspaceSlug: string;
  readonly workspaceId: string;
  readonly report: AgentReportDto;
  readonly canSend: boolean;
  readonly onWrite: () => void;
  readonly onSent: () => void;
}): React.JSX.Element {
  const { conversationId, channelSlug, channelName, archived } =
    report.conversation;
  const { pendingReply, setPendingReply } = usePendingThreadReply(
    workspaceId,
    conversationId,
    report.rootMessageId,
  );
  const [text, setText] = React.useState(pendingReply?.text ?? "");
  const [wasSent, setWasSent] = React.useState(false);
  const submission = React.useRef<PendingSubmission | null>(null);
  const isSending = pendingReply !== null && pendingReply.errorMessage === null;
  const [seenPending, setSeenPending] = React.useState(pendingReply);
  if (seenPending !== pendingReply) {
    setSeenPending(pendingReply);
    if (seenPending !== null && pendingReply === null) {
      setWasSent(true);
      if (text.trim() === seenPending.text) setText("");
    }
  }
  const send = useMutation({
    mutationFn: async () => {
      if (submission.current !== null)
        await postReply(workspaceSlug, submission.current);
    },
    onSuccess: () => {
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
      className="space-y-2 border-t border-edge pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Label htmlFor={fieldId}>Steer {report.ai.displayName}</Label>
      <Textarea
        id={fieldId}
        value={text}
        disabled={isBlocked}
        placeholder="Your text goes to the Thread as a reply"
        onChange={(event) => {
          setText(event.target.value);
          setWasSent(false);
          onWrite();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {isBlocked ? (
        <p className="text-sm text-ink-secondary">
          {archived
            ? "This Channel is archived, so nobody can reply."
            : "You cannot send Messages in this Workspace now."}
        </p>
      ) : null}
      {pendingReply?.errorMessage ? (
        <Alert tone="danger">
          {pendingReply.errorMessage} Your text is still here.
        </Alert>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p aria-live="polite" className="text-sm text-ink-secondary">
          {wasSent
            ? "Reply sent. The AI reads it at its next pause."
            : "A reply is not an Approval."}
        </p>
        <Button
          type="submit"
          size="lg"
          disabled={isBlocked || isSending || text.trim() === ""}
        >
          {isSending
            ? "Sending"
            : pendingReply?.errorMessage
              ? "Send again"
              : "Send reply"}
        </Button>
      </div>
    </form>
  );
}
