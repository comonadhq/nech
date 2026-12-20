"use client";

import { Alert, AlertDescription, AlertTitle, Button, Label } from "@nech/ui";
import { RotateCcw, Send } from "lucide-react";
import type * as React from "react";
import type { AttachableArtefactOption } from "../../lib/m4-client-model";
import type { PendingSubmission } from "../../lib/pending-send";
import { MessageComposer, type ActiveMemberOption } from "../message-composer";
import { ArtefactAttachmentPicker } from "../message-feed";

interface ConversationComposerFooterProps {
  readonly activeLabel: string;
  readonly activeIsArchived: boolean;
  readonly canSend: boolean;
  readonly conversationReady: boolean;
  readonly activeMemberOptions: readonly ActiveMemberOption[];
  readonly attachableArtefacts: readonly AttachableArtefactOption[];
  readonly draftText: string;
  readonly selectedArtefactVersionIds: readonly string[];
  readonly pendingSend: PendingSubmission | null;
  readonly composerError: string | null;
  readonly isSending: boolean;
  readonly onDraftChange: (text: string) => void;
  readonly onSelectedArtefactsChange: (ids: readonly string[]) => void;
  readonly onRetryPending: (submission: PendingSubmission) => void;
  readonly onDiscardPending: () => void;
  readonly onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}

export function ConversationComposerFooter({
  activeLabel,
  activeIsArchived,
  canSend,
  conversationReady,
  activeMemberOptions,
  attachableArtefacts,
  draftText,
  selectedArtefactVersionIds,
  pendingSend,
  composerError,
  isSending,
  onDraftChange,
  onSelectedArtefactsChange,
  onRetryPending,
  onDiscardPending,
  onSubmit,
}: ConversationComposerFooterProps): React.JSX.Element {
  const inputDisabled =
    !canSend ||
    activeIsArchived ||
    !conversationReady ||
    pendingSend !== null ||
    isSending;

  return (
    <footer className="border-t border-edge bg-surface px-4 py-3 sm:px-6 sm:py-4">
      {pendingSend !== null && pendingSend.errorMessage !== null ? (
        <div className="mb-3">
          <Alert tone="danger">
            <AlertTitle>
              Message to {pendingSend.channelSlug} not sent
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
                onClick={() => onRetryPending(pendingSend)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {isSending
                    ? "Retrying..."
                    : `Retry send to ${pendingSend.channelSlug}`}
                </span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isSending}
                onClick={onDiscardPending}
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

      <form onSubmit={onSubmit} className="space-y-3">
        <Label htmlFor="channel-message-input">Message {activeLabel}</Label>
        <MessageComposer
          members={activeMemberOptions}
          id="channel-message-input"
          placeholder={
            activeIsArchived
              ? "This channel is archived and read-only."
              : "Write a message in " + activeLabel + "..."
          }
          value={draftText}
          onChange={onDraftChange}
          disabled={inputDisabled}
        />
        <ArtefactAttachmentPicker
          artefacts={attachableArtefacts}
          selectedVersionIds={selectedArtefactVersionIds}
          disabled={inputDisabled}
          onChange={onSelectedArtefactsChange}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-muted">
            {pendingSend !== null && pendingSend.errorMessage !== null
              ? "Retry or discard the unsent message above before sending another."
              : "Press Cmd/Ctrl + Enter to send"}
          </p>
          <Button
            type="submit"
            variant="primary"
            disabled={inputDisabled || draftText.trim() === ""}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>{isSending ? "Sending..." : "Send message"}</span>
          </Button>
        </div>
      </form>
    </footer>
  );
}
