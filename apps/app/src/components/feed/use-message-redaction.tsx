"use client";

import { Alert, AlertDescription } from "@nech/ui";
import * as React from "react";
import {
  askAboutRedaction,
  describeRedactionFailure,
  REDACTION_REASONS,
  type RedactionProblem,
  type RedactionReason,
} from "../../lib/message-redaction";
import {
  canRedactCorrelatedMessage,
  type WebConversationMessage,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { DangerQuestion } from "../activity/danger-question";
import { isMessageRedacted } from "./message-block-renderer";
import { submitMessageRedaction } from "./message-card-api";

interface AskedRedaction {
  readonly messageId: string;
  readonly reason: RedactionReason | null;
  readonly isOpen: boolean;
  readonly isRunning: boolean;
  readonly isGone: boolean;
  readonly isRead: boolean;
  readonly problem: RedactionProblem | null;
}

const startRedaction = (messageId: string): AskedRedaction => ({
  messageId,
  reason: null,
  isOpen: false,
  isRunning: false,
  isGone: false,
  isRead: false,
  problem: null,
});

export function useMessageRedaction({
  workspaceSlug,
  view,
  message,
  placeRef,
  onMutated,
}: {
  readonly workspaceSlug: string;
  readonly view: WorkspaceShellView;
  readonly message: WebConversationMessage;
  readonly placeRef: React.RefObject<HTMLElement | null>;
  readonly onMutated: () => Promise<void>;
}): {
  readonly isRedacted: boolean;
  readonly canRedact: boolean;
  readonly isRunning: boolean;
  readonly isAsked: boolean;
  readonly isChoosing: boolean;
  readonly problem: string | null;
  readonly toggleReasons: () => void;
  readonly ask: (reason: RedactionReason) => void;
  readonly question: React.JSX.Element | null;
} {
  const [choosingId, setChoosingId] = React.useState<string | null>(null);
  const [kept, setKept] = React.useState(() => startRedaction(message.id));
  const asked =
    kept.messageId === message.id ? kept : startRedaction(message.id);
  const change = (next: Partial<AskedRedaction>): void =>
    setKept((last) =>
      last.messageId === message.id ? { ...last, ...next } : last,
    );
  const words = askAboutRedaction(message.kind);
  const isRedacted = isMessageRedacted(message.blocks, asked.isGone);
  const canRedact =
    words !== null &&
    !isRedacted &&
    canRedactCorrelatedMessage(view.viewer.canManageWorkspace, message);
  const isOpen = asked.isOpen && canRedact;
  const { reason, problem, isRunning } = asked;

  async function confirm(): Promise<void> {
    if (reason === null || isRunning) return;
    change({ isRunning: true });
    const result = await submitMessageRedaction({
      workspaceSlug,
      expectedWorkspaceId: view.workspace.id,
      messageId: message.id,
      reason,
    });
    if (result.ok) {
      change({ isRunning: false, isGone: true, problem: null });
      setChoosingId(null);
    } else
      change({
        isRunning: false,
        isRead: false,
        problem: describeRedactionFailure(
          result.status,
          problem?.mayBeGone === true,
        ),
      });
    if (result.ok || result.status !== 401) void onMutated();
  }

  const label = REDACTION_REASONS.find(({ code }) => code === reason)?.label;
  return {
    isRedacted,
    canRedact,
    isRunning,
    isAsked: reason !== null,
    isChoosing: choosingId === message.id,
    problem:
      isOpen || isRedacted || asked.isRead ? null : (problem?.text ?? null),
    toggleReasons: () => {
      change({ isRead: true });
      setChoosingId((last) => (last === message.id ? null : message.id));
    },
    ask: (next) => setKept({ ...asked, reason: next, isOpen: true }),
    question:
      reason === null || words === null ? null : (
        <DangerQuestion
          isOpen={isOpen}
          title={words.title}
          text={words.text}
          keepLabel={problem === null ? "Keep the text" : "Close"}
          dangerLabel="Remove the text"
          isRunning={isRunning}
          finalFocus={() => (isRedacted ? placeRef.current : null)}
          onKeep={() => change({ isOpen: false })}
          onConfirm={() => void confirm()}
        >
          {problem === null ? null : (
            <Alert tone="danger">
              <AlertDescription>{problem.text}</AlertDescription>
            </Alert>
          )}
          <ul className="list-disc space-y-1.5 pl-5">
            {words.facts.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
          </ul>
          <p>{`Reason: ${label}. Nech records it with your name.`}</p>
        </DangerQuestion>
      ),
  };
}
