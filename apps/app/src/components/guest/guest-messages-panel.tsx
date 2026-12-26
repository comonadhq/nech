"use client";

import type { ArtefactListItemDto, RichTextDocument } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Field,
  FieldLabel,
  Label,
  ParticipantAvatar,
  Textarea,
} from "@nech/ui";
import { Lock, MessageSquare, Paperclip, Send } from "lucide-react";
import * as React from "react";
import type { FormSendResult } from "../../lib/form-send";
import { describeUnsentMessage } from "../../lib/guest-notices";
import {
  resolveGuestThreadTarget,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import { DEFAULT_CLIENT_TIME_CONTEXT } from "../../lib/message-feed-model";
import {
  buildRichMessageView,
  groupMessageBlockRuns,
  richTextDocumentAt,
  type BlockBesideFiles,
} from "../../lib/rich-message";
import {
  filterAttachableCleanArtefacts,
  type AttachableArtefactOption,
} from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { FileSurface } from "../../lib/shared-files";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { SenderBadge } from "../feed/sender-badge";
import { MessageFiles } from "../files/message-files";
import { PictureGallery } from "../files/picture-gallery";
import { RichTextView } from "../rich-message/rich-text-view";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";
import { useFormSend } from "./use-form-send";

const MAX_FILES_OF_MESSAGE = 10;

interface PressedMessage {
  readonly text: string;
  readonly threadId: string | null;
  readonly tickedVersionIds: readonly string[];
  readonly versionIds: readonly string[];
}

export interface GuestMessagesPanelProps {
  readonly session: GuestSessionPublicView;
  readonly messages: readonly WebConversationMessage[];
  readonly pinnedRoot: WebConversationMessage | null;
  readonly activeThreadRootId: string | null;
  readonly loading: boolean;
  readonly sending: boolean;
  readonly error: string | null;
  readonly draft: string;
  readonly attachableArtefacts: readonly ArtefactListItemDto[];
  readonly onDraftChange: (draft: string) => void;
  readonly onSelectThread: (threadRootId: string | null) => void;
  readonly onSendMessage: (input: {
    readonly text: string;
    readonly threadRootMessageId?: string | undefined;
    readonly artefactVersionIds?: readonly string[] | undefined;
    readonly idempotencyKey: string;
  }) => Promise<FormSendResult>;
}

function renderGuestBlock(
  block: BlockBesideFiles,
  index: number,
  documents: readonly (RichTextDocument | null)[],
): React.JSX.Element {
  switch (block.type) {
    case "text":
      return (
        <RichTextView
          key={index}
          document={richTextDocumentAt(documents, index, block.text)}
          surface="guest"
          className="text-sm text-ink"
        />
      );
    case "redacted":
      return (
        <p key={index} className="text-xs italic text-ink-muted">
          This text is not here any more.
        </p>
      );
    case "request_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Request {block.action} ({block.status})
        </Badge>
      );
    case "handoff_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Handoff {block.action} ({block.status})
        </Badge>
      );
    case "knowledge_ref":
      return (
        <Badge
          key={index}
          tone="neutral"
          className="inline-block max-w-full shrink whitespace-normal break-words"
        >
          Knowledge {block.action} ({block.status})
        </Badge>
      );
    case "unsupported":
      return (
        <p key={index} className="text-xs italic text-ink-muted">
          This page cannot show this part of the message.
        </p>
      );
    default: {
      const unreachable: never = block;
      return unreachable;
    }
  }
}

export function keepPresentFiles(
  selectedVersionIds: readonly string[],
  files: readonly Pick<AttachableArtefactOption, "versionId">[],
): readonly string[] {
  return files
    .map(({ versionId }) => versionId)
    .filter((id) => selectedVersionIds.includes(id));
}

export function GuestMessagesPanel({
  session,
  messages,
  pinnedRoot,
  activeThreadRootId,
  loading,
  sending,
  error,
  draft,
  attachableArtefacts,
  onDraftChange,
  onSelectThread,
  onSendMessage,
}: GuestMessagesPanelProps): React.JSX.Element {
  const { origins: workspaceOrigins, hasResolvedOrigin } =
    useWorkspaceOrigins();
  const [tickedVersionIds, setTickedVersionIds] = React.useState<
    readonly string[]
  >([]);
  const [pressed, setPressed] = React.useState<PressedMessage | null>(null);
  const files = filterAttachableCleanArtefacts(attachableArtefacts);
  const selectedVersionIds = keepPresentFiles(tickedVersionIds, files);
  const isFull = selectedVersionIds.length >= MAX_FILES_OF_MESSAGE;
  const surface: FileSurface = {
    kind: "guest",
    contactId: session.contactId,
  };
  const canSend = session.scopes.includes("messages:send");
  const isThreadOnly = session.historyMode === "thread_only";
  const targetThreadId = resolveGuestThreadTarget({
    historyMode: session.historyMode,
    pinnedThreadRootId: session.pinnedThreadRootId,
    selectedThreadRootId: activeThreadRootId,
  });

  const displayedMessages = React.useMemo(() => {
    if (pinnedRoot === null) return messages;
    const withoutDup = messages.filter((item) => item.id !== pinnedRoot.id);
    return [pinnedRoot, ...withoutDup];
  }, [messages, pinnedRoot]);

  const text = draft.trim();
  const isSamePress =
    pressed !== null &&
    pressed.text === text &&
    pressed.threadId === targetThreadId &&
    pressed.tickedVersionIds === tickedVersionIds;
  const versionIds = isSamePress ? pressed.versionIds : selectedVersionIds;
  const hasLostFile =
    !isSamePress && selectedVersionIds.length < tickedVersionIds.length;
  const hasContent = text !== "" || versionIds.length > 0;
  const message = {
    text,
    ...(targetThreadId !== null ? { threadRootMessageId: targetThreadId } : {}),
    ...(versionIds.length > 0 ? { artefactVersionIds: versionIds } : {}),
  };
  const { notice, send } = useFormSend({
    content: hasContent ? JSON.stringify(message) : null,
    shown:
      text === "" && tickedVersionIds.length === 0
        ? null
        : JSON.stringify([text, targetThreadId, tickedVersionIds]),
    endsKeysWhenEmpty: true,
    describe: describeUnsentMessage,
  });

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!canSend || sending) return;
    setPressed({
      text,
      threadId: targetThreadId,
      tickedVersionIds,
      versionIds,
    });
    const outcome = await send((idempotencyKey) =>
      onSendMessage({ ...message, idempotencyKey }),
    );
    if (outcome !== "unclear") setPressed(null);
    if (outcome !== "sent") return;
    onDraftChange("");
    setTickedVersionIds([]);
  }

  return (
    <Card data-testid="guest-messages-panel">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <CardTitle as="h2" className="flex items-center gap-2 text-base">
              <MessageSquare
                className="h-4 w-4 text-accent"
                aria-hidden="true"
              />
              <span>
                {isThreadOnly
                  ? "Your thread"
                  : activeThreadRootId !== null
                    ? "Thread"
                    : "Messages"}
              </span>
            </CardTitle>
            <CardDescription className="text-xs">
              {isThreadOnly
                ? canSend
                  ? "You can read and write in this thread only."
                  : "You can read this thread only."
                : "New messages show here by themselves."}
            </CardDescription>
          </div>
          {!isThreadOnly && activeThreadRootId !== null ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={sending}
              onClick={() => onSelectThread(null)}
            >
              Back to all messages
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error !== null ? (
          <Alert tone="danger">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {loading && displayedMessages.length === 0 ? (
          <p className="text-sm text-ink-muted">Loading messages...</p>
        ) : displayedMessages.length === 0 ? (
          <p className="text-sm text-ink-muted" data-testid="guest-empty-feed">
            You see no message yet. New messages show here.
          </p>
        ) : (
          <PictureGallery
            messages={displayedMessages}
            hasMoreMessages={false}
            surface={surface}
            timeContext={DEFAULT_CLIENT_TIME_CONTEXT}
          >
            <ul className="space-y-3" data-testid="guest-message-list">
              {displayedMessages.map((msg) => {
                const isRoot =
                  isThreadOnly && msg.id === session.pinnedThreadRootId;
                const guestRich =
                  msg.status !== "deleted"
                    ? buildRichMessageView({
                        cacheId: `guest:${msg.id}:${msg.revisionCount}`,
                        blocks: msg.blocks,
                        mentions: msg.mentions,
                        surface: {
                          kind: "guest",
                          workspaceOrigins,
                          hasResolvedOrigin,
                        },
                      })
                    : { documents: [], unlinkedChips: [] };
                return (
                  <li
                    key={msg.id}
                    data-testid={`guest-message-${msg.id}`}
                    className="space-y-2 rounded-lg border border-edge bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <ParticipantAvatar
                          participantId={msg.senderParticipantId}
                          displayName={msg.senderDisplayName}
                          senderKind={msg.senderKind}
                          primaryProvider={msg.senderPrimaryProvider}
                          senderHarness={msg.senderHarness}
                          surface="guest"
                          size="sm"
                        />
                        <span className="truncate text-sm font-medium text-ink">
                          {msg.senderDisplayName}
                        </span>
                        <SenderBadge
                          senderKind={msg.senderKind}
                          senderPrimaryProvider={msg.senderPrimaryProvider}
                          senderHarness={msg.senderHarness}
                          surface="guest"
                        />
                        {isRoot ? (
                          <Badge tone="accent">First message</Badge>
                        ) : null}
                      </div>
                      <span className="text-xs text-ink-muted">
                        {formatUtcDateTime(msg.postedAt)} UTC
                      </span>
                    </div>
                    <div className="space-y-2">
                      {msg.status === "deleted" ? (
                        <p className="text-xs italic text-ink-muted">
                          Message deleted.
                        </p>
                      ) : (
                        groupMessageBlockRuns(msg.blocks).flatMap((run) => {
                          switch (run.kind) {
                            case "text_run":
                              return run.entries.map(({ block, index }) =>
                                renderGuestBlock(
                                  block,
                                  index,
                                  guestRich.documents,
                                ),
                              );
                            case "file_run":
                              return (
                                <MessageFiles
                                  key={`files-${run.files[0]?.index}`}
                                  messageId={msg.id}
                                  files={run.files}
                                  surface={surface}
                                />
                              );
                            case "block":
                              return renderGuestBlock(
                                run.block,
                                run.index,
                                guestRich.documents,
                              );
                            default: {
                              const unreachable: never = run;
                              return unreachable;
                            }
                          }
                        })
                      )}
                    </div>
                    {!isThreadOnly &&
                    msg.threadRootMessageId === null &&
                    activeThreadRootId === null ? (
                      <div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={sending}
                          onClick={() => onSelectThread(msg.id)}
                        >
                          {msg.replyCount > 0
                            ? `Open thread (${msg.replyCount})`
                            : "Reply in thread"}
                        </Button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </PictureGallery>
        )}

        <div className="border-t border-edge pt-4">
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
              className="space-y-3"
              data-testid="guest-message-composer-form"
            >
              {isThreadOnly ? (
                <div
                  data-testid="guest-pinned-composer-lock"
                  className="flex items-center gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2 text-xs text-ink-secondary"
                >
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="break-all">
                    Your message goes into this thread.
                  </span>
                </div>
              ) : null}

              <Field name="text">
                <FieldLabel htmlFor="guest-message-input">
                  {targetThreadId !== null
                    ? "Reply in thread"
                    : `Post to #${session.conversationName}`}
                </FieldLabel>
                <Textarea
                  id="guest-message-input"
                  name="text"
                  rows={3}
                  maxLength={16000}
                  disabled={sending}
                  value={draft}
                  toolparamdescription="Plain-text answer or update to post in Nech"
                  placeholder="Write an answer or update..."
                  onChange={(event) => onDraftChange(event.target.value)}
                />
              </Field>

              {files.length > 0 ? (
                <fieldset className="space-y-1.5 rounded-lg border border-edge bg-surface-subtle p-2.5">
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
                              setTickedVersionIds(
                                checked === true
                                  ? [...selectedVersionIds, versionId]
                                  : selectedVersionIds.filter(
                                      (id) => id !== versionId,
                                    ),
                              )
                            }
                          />
                          <Label
                            htmlFor={checkboxId}
                            className="cursor-pointer text-xs text-ink"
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

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  data-testid="guest-send-message-button"
                  disabled={sending || !hasContent}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{sending ? "Sending..." : "Send message"}</span>
                </Button>
              </div>
            </form>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
