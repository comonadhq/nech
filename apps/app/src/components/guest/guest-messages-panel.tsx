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
import { Download, Lock, MessageSquare, Paperclip, Send } from "lucide-react";
import * as React from "react";
import {
  resolveGuestThreadTarget,
  type GuestSessionPublicView,
} from "../../lib/guest-session-model";
import { formatByteSize } from "../../lib/m4-client-model";
import {
  buildRichMessageView,
  richTextDocumentAt,
} from "../../lib/rich-message";
import { formatUtcDateTime } from "../../lib/shared";
import type {
  WebConversationMessage,
  WebStoredBlock,
} from "../../lib/workspace-shell-model";
import { SenderBadge } from "../feed/sender-badge";
import { RichTextView } from "../rich-message/rich-text-view";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";

export interface GuestMessagesPanelProps {
  readonly session: GuestSessionPublicView;
  readonly messages: readonly WebConversationMessage[];
  readonly pinnedRoot: WebConversationMessage | null;
  readonly activeThreadRootId: string | null;
  readonly loading: boolean;
  readonly sending: boolean;
  readonly error: string | null;
  readonly attachableArtefacts: readonly ArtefactListItemDto[];
  readonly onSelectThread: (threadRootId: string | null) => void;
  readonly onSendMessage: (input: {
    readonly text: string;
    readonly threadRootMessageId?: string | undefined;
    readonly artefactVersionIds?: readonly string[] | undefined;
  }) => Promise<boolean>;
}

function renderGuestBlock(
  block: WebStoredBlock,
  contactId: string,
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
    case "artefact_ref":
      return (
        <div
          key={index}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-edge bg-surface-subtle px-3 py-2 text-xs"
        >
          <div className="min-w-0">
            <p className="truncate font-medium text-ink">{block.filename}</p>
            <p className="text-ink-muted">
              {block.detectedMimeType} · {formatByteSize(block.sizeBytes)} · v
              {block.versionNumber}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            render={
              <a
                href={`/api/guest/artefacts/${encodeURIComponent(block.artefactId)}/download?version=${block.versionNumber}&contactId=${encodeURIComponent(contactId)}`}
                download={block.filename}
              />
            }
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download</span>
          </Button>
        </div>
      );
    case "redacted":
      return (
        <p key={index} className="text-xs italic text-ink-muted">
          Message content redacted.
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
          Unsupported content block ({block.rawType}).
        </p>
      );
    default: {
      const unreachable: never = block;
      return unreachable;
    }
  }
}

export function GuestMessagesPanel({
  session,
  messages,
  pinnedRoot,
  activeThreadRootId,
  loading,
  sending,
  error,
  attachableArtefacts,
  onSelectThread,
  onSendMessage,
}: GuestMessagesPanelProps): React.JSX.Element {
  const { origins: workspaceOrigins, hasResolvedOrigin } =
    useWorkspaceOrigins();
  const [draft, setDraft] = React.useState("");
  const [selectedVersionIds, setSelectedVersionIds] = React.useState<
    readonly string[]
  >([]);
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

  async function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (!canSend || sending || draft.trim().length === 0) return;
    const ok = await onSendMessage({
      text: draft.trim(),
      ...(targetThreadId !== null
        ? { threadRootMessageId: targetThreadId }
        : {}),
      ...(selectedVersionIds.length > 0
        ? { artefactVersionIds: selectedVersionIds }
        : {}),
    });
    if (ok) {
      setDraft("");
      setSelectedVersionIds([]);
    }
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
                  ? "Pinned thread conversation"
                  : activeThreadRootId !== null
                    ? "Thread replies"
                    : "Channel messages"}
              </span>
            </CardTitle>
            <CardDescription className="text-xs">
              {isThreadOnly
                ? "You can only read and reply inside this pinned thread."
                : "Messages sync live via Nech events."}
            </CardDescription>
          </div>
          {!isThreadOnly && activeThreadRootId !== null ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => onSelectThread(null)}
            >
              Back to channel feed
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
            No messages visible yet in this history window.
          </p>
        ) : (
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
                      {isRoot ? <Badge tone="accent">Pinned root</Badge> : null}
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
                      msg.blocks.map((block, index) =>
                        renderGuestBlock(
                          block,
                          session.contactId,
                          index,
                          guestRich.documents,
                        ),
                      )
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
        )}

        <div className="border-t border-edge pt-4">
          {!canSend ? (
            <Alert>
              <AlertDescription>
                This share link is read-only (messages:send was not granted).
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
                    Composer locked to pinned thread{" "}
                    {session.pinnedThreadRootId ?? "unavailable"}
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
                  onChange={(event) => setDraft(event.target.value)}
                />
              </Field>

              {attachableArtefacts.length > 0 ? (
                <fieldset className="space-y-1.5 rounded-lg border border-edge bg-surface-subtle p-2.5">
                  <legend className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Attach uploaded files to this message</span>
                  </legend>
                  <div className="flex flex-wrap gap-3">
                    {attachableArtefacts.map((item) => {
                      const version = item.latestVersion;
                      if (version === null) return null;
                      const versionId = version.id;
                      const checkboxId = `attach-artefact-${versionId}`;
                      return (
                        <div
                          key={versionId}
                          className="flex items-center gap-1.5"
                        >
                          <Checkbox
                            id={checkboxId}
                            checked={selectedVersionIds.includes(versionId)}
                            disabled={sending}
                            onCheckedChange={(checked) => {
                              setSelectedVersionIds((current) =>
                                checked === true
                                  ? current.includes(versionId)
                                    ? current
                                    : [...current, versionId]
                                  : current.filter((id) => id !== versionId),
                              );
                            }}
                          />
                          <Label
                            htmlFor={checkboxId}
                            className="cursor-pointer text-xs text-ink"
                          >
                            {version.filename}
                          </Label>
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  data-testid="guest-send-message-button"
                  disabled={sending || draft.trim().length === 0}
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
