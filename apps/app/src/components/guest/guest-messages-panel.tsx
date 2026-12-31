"use client";
import type { ArtefactListItemDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  Field,
  FieldLabel,
  Label,
  Textarea,
} from "@nech/ui";
import { Lock, Paperclip, Send } from "lucide-react";
import type * as React from "react";
import { createFormSender, type FormSendResult } from "../../lib/form-send";
import { emptyDraft, type GuestDraft } from "../../lib/guest-drafts";
import { GuestFeed } from "./guest-feed";
import { describeUnsentMessage } from "../../lib/guest-notices";
import {
  resolveGuestThreadTarget,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import {
  filterAttachableCleanArtefacts,
  type AttachableArtefactOption,
} from "../../lib/m4-client-model";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
const MAX_FILES_OF_MESSAGE = 10;

export interface GuestMessagesPanelProps {
  readonly session: GuestSessionPublicView;
  readonly messages: readonly WebConversationMessage[];
  readonly pinnedRoot: WebConversationMessage | null;
  readonly activeThreadRootId: string | null;
  readonly loading: boolean;
  readonly sending: boolean;
  readonly error: string | null;
  readonly draft: GuestDraft;
  readonly history: {
    readonly hasMoreMessages: boolean;
    readonly loadingOlder: boolean;
    readonly olderError: string | null;
    readonly loadOlder: () => void;
  };
  readonly attachableArtefacts: readonly ArtefactListItemDto[];
  readonly onDraftChange: (draft: GuestDraft) => void;
  readonly onSelectThread: (threadRootId: string | null) => void;
  readonly onReaction: () => void;
  readonly onSendMessage: (input: {
    readonly text: string;
    readonly threadRootMessageId?: string | undefined;
    readonly artefactVersionIds?: readonly string[] | undefined;
    readonly idempotencyKey: string;
  }) => Promise<FormSendResult>;
}

export function keepPresentFiles(
  selectedVersionIds: readonly string[],
  files: readonly Pick<AttachableArtefactOption, "versionId">[],
): readonly string[] {
  return files
    .map(({ versionId }) => versionId)
    .filter((id) => selectedVersionIds.includes(id));
}

export function GuestMessagesPanel(
  props: GuestMessagesPanelProps,
): React.JSX.Element {
  const {
    session,
    activeThreadRootId,
    sending,
    draft,
    attachableArtefacts,
    onDraftChange,
    onSelectThread,
    onSendMessage,
  } = props;
  const { tickedVersionIds, failed } = draft;
  const files = filterAttachableCleanArtefacts(attachableArtefacts);
  const selectedVersionIds = keepPresentFiles(tickedVersionIds, files);
  const isFull = selectedVersionIds.length >= MAX_FILES_OF_MESSAGE;
  const canSend = session.scopes.includes("messages:send");
  const isThreadOnly = session.historyMode === "thread_only";
  const targetThreadId = resolveGuestThreadTarget({
    historyMode: session.historyMode,
    pinnedThreadRootId: session.pinnedThreadRootId,
    selectedThreadRootId: activeThreadRootId,
  });

  const text = draft.text.trim();
  const previous =
    failed?.text === text && failed.tickedVersionIds === tickedVersionIds
      ? failed
      : null;
  const notice = previous?.notice ?? null;
  const versionIds = previous?.retryFiles ?? selectedVersionIds;
  const hasLostFile = versionIds.length < tickedVersionIds.length;
  const hasContent = text !== "" || versionIds.length > 0;
  const message = {
    text,
    ...(targetThreadId !== null ? { threadRootMessageId: targetThreadId } : {}),
    ...(versionIds.length > 0 ? { artefactVersionIds: versionIds } : {}),
  };

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || sending || !hasContent) return;
    const sender = draft.sender ?? createFormSender(() => crypto.randomUUID());
    const pending = { text: draft.text, tickedVersionIds, sender };
    onDraftChange(pending);
    const outcome = await sender.send(
      JSON.stringify(message),
      (idempotencyKey) => onSendMessage({ ...message, idempotencyKey }),
    );
    if (outcome.kind === "sent") onDraftChange(emptyDraft);
    else if (!outcome.failure.hasEnded)
      onDraftChange({
        ...pending,
        failed: {
          text,
          tickedVersionIds,
          notice: describeUnsentMessage(
            outcome.failure,
            outcome.hadNoAnswerBefore,
          ),
          retryFiles: outcome.kind === "unclear" ? versionIds : null,
        },
      });
  }
  return (
    <section
      data-testid="guest-messages-panel"
      aria-label={targetThreadId ? "Thread" : "Chat"}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-surface lg:row-start-2 lg:col-start-1"
    >
      {isThreadOnly ? (
        <p className="border-b border-edge px-3 py-2 text-xs text-ink-secondary">
          {canSend
            ? "You can read and write in this thread only."
            : "You can read this thread only."}
        </p>
      ) : activeThreadRootId !== null ? (
        <div className="flex items-center justify-between border-b border-edge px-3">
          <h2 className="text-sm font-semibold">Thread</h2>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            disabled={sending}
            onClick={() => onSelectThread(null)}
          >
            Back to all messages
          </Button>
        </div>
      ) : null}
      <GuestFeed key={targetThreadId} {...props} />
      <div className="max-h-[45%] overflow-y-auto border-t border-edge p-3 sm:px-5">
        {!canSend ? (
          <Alert>
            <AlertDescription>
              You can read this chat. Your link does not let you write.
            </AlertDescription>
          </Alert>
        ) : (
          <form
            method="post"
            toolname="nech_post_message_form"
            tooldescription="Draft a reply or message in the shared Nech channel or pinned thread. Human confirmation via Submit is required."
            onSubmit={(event) => void handleSubmit(event)}
            className="space-y-2"
            data-testid="guest-message-composer-form"
          >
            {isThreadOnly ? (
              <div
                data-testid="guest-pinned-composer-lock"
                className="flex items-center gap-2 text-xs text-ink-secondary"
              >
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="break-all">
                  Your message goes into this thread.
                </span>
              </div>
            ) : null}

            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field name="text">
                  <FieldLabel className="sr-only" htmlFor="guest-message-input">
                    {targetThreadId !== null
                      ? "Reply in thread"
                      : `Post to #${session.conversationName}`}
                  </FieldLabel>
                  <Textarea
                    id="guest-message-input"
                    name="text"
                    rows={2}
                    className="resize-none text-base sm:text-sm"
                    maxLength={16000}
                    readOnly={sending}
                    value={draft.text}
                    toolparamdescription="Plain-text answer or update to post in Nech"
                    placeholder={
                      targetThreadId
                        ? "Reply in thread..."
                        : "Write a message..."
                    }
                    onChange={(event) =>
                      onDraftChange({ ...draft, text: event.target.value })
                    }
                  />
                </Field>
              </div>{" "}
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  data-testid="guest-send-message-button"
                  disabled={sending || !hasContent}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sr-only sm:not-sr-only">
                    {sending ? "Sending..." : "Send message"}
                  </span>
                </Button>
              </div>
            </div>

            {files.length > 0 ? (
              <fieldset className="max-h-24 min-w-0 overflow-y-auto">
                <legend className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                  <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add files to this message</span>
                </legend>
                <div className="flex flex-wrap gap-3">
                  {files.map(({ versionId, filename }) => {
                    const checkboxId = `attach-artefact-${versionId}`;
                    const isTicked = selectedVersionIds.includes(versionId);
                    return (
                      <div
                        key={versionId}
                        className="flex items-center gap-1.5"
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={isTicked}
                          disabled={sending || (isFull && !isTicked)}
                          onCheckedChange={(checked) =>
                            onDraftChange({
                              ...draft,
                              tickedVersionIds:
                                checked === true
                                  ? [...selectedVersionIds, versionId]
                                  : selectedVersionIds.filter(
                                      (id) => id !== versionId,
                                    ),
                            })
                          }
                        />
                        <Label
                          htmlFor={checkboxId}
                          className="cursor-pointer wrap-anywhere text-xs text-ink"
                        >
                          {filename}
                        </Label>
                      </div>
                    );
                  })}
                </div>
                {isFull ? (
                  <p className="text-xs text-ink-muted">
                    A message can have {MAX_FILES_OF_MESSAGE} files at most.
                  </p>
                ) : null}
              </fieldset>
            ) : null}

            {hasLostFile && notice === null ? (
              <Alert tone="warning">
                <AlertDescription>
                  A file that you chose is not in the list any more.
                  {hasContent ? " Your message goes out without it." : null}
                </AlertDescription>
              </Alert>
            ) : null}

            {notice !== null ? (
              <Alert tone="danger">
                <AlertDescription>{notice}</AlertDescription>
              </Alert>
            ) : null}
          </form>
        )}
      </div>
    </section>
  );
}
