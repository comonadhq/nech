"use client";

import type {
  RichTextDocument,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { Badge, Button, HarnessIcon, ParticipantAvatar } from "@nech/ui";
import { History, MessageSquare } from "lucide-react";
import * as React from "react";
import {
  identifyOversightSender,
  type OversightConversationSummary,
} from "../../lib/oversight-model";
import {
  buildRichMessageView,
  richTextDocumentAt,
} from "../../lib/rich-message";
import { formatUtcDateTime } from "../../lib/shared";
import type {
  WebConversationMessage,
  WebStoredBlock,
} from "../../lib/workspace-shell-model";
import { LatestReplySummaryBar } from "../feed/latest-reply-summary-bar";
import { SenderBadge } from "../feed/sender-badge";
import { SenderName } from "../feed/sender-name";
import {
  indexMentionParticipants,
  isAgentLikeParticipant,
  type RichMentionParticipantInfo,
} from "../rich-message/rich-inline";
import { RichTextView } from "../rich-message/rich-text-view";
import { useWorkspaceOrigins } from "../rich-message/use-workspace-origins";

function renderReadOnlyBlock(
  block: WebStoredBlock,
  key: string,
  documents: readonly (RichTextDocument | null)[],
  index: number,
  participantsById: ReadonlyMap<string, RichMentionParticipantInfo> | undefined,
): React.JSX.Element {
  switch (block.type) {
    case "text":
      return (
        <RichTextView
          key={key}
          document={richTextDocumentAt(documents, index, block.text)}
          participantsById={participantsById}
          className="text-sm text-ink"
        />
      );
    case "redacted":
      return (
        <p key={key} className="text-sm italic text-ink-muted">
          Content redacted
        </p>
      );
    case "artefact_ref":
      return (
        <div
          key={key}
          className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-md border border-edge bg-surface-subtle px-2.5 py-1.5 text-xs text-ink-secondary"
        >
          <Badge tone="neutral">Artefact</Badge>
          <span className="break-all font-medium text-ink">
            {block.filename}
          </span>
          <span>v{block.versionNumber}</span>
        </div>
      );
    case "request_ref":
      return (
        <div
          key={key}
          className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-md border border-edge bg-surface-subtle px-2.5 py-1 text-xs text-ink-secondary"
        >
          <Badge tone="neutral">Request</Badge>
          <span>
            {block.action} · {block.status}
          </span>
        </div>
      );
    case "handoff_ref":
      return (
        <div
          key={key}
          className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-md border border-edge bg-surface-subtle px-2.5 py-1 text-xs text-ink-secondary"
        >
          <Badge tone="neutral">Handoff</Badge>
          <span>
            {block.action} · {block.status}
          </span>
        </div>
      );
    case "knowledge_ref":
      return (
        <div
          key={key}
          className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-md border border-edge bg-surface-subtle px-2.5 py-1 text-xs text-ink-secondary"
        >
          <Badge tone="neutral">Knowledge</Badge>
          <span>
            {block.action} · {block.status}
          </span>
        </div>
      );
    case "unsupported":
      return (
        <p key={key} className="text-xs italic text-ink-muted">
          [{block.rawType}]
        </p>
      );
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

interface OversightMessageCardProps {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs?: readonly string[] | undefined;
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly members?: OversightConversationSummary["members"] | undefined;
  readonly message: WebConversationMessage;
  readonly isActiveThread?: boolean | undefined;
  readonly isHighlighted?: boolean | undefined;
  readonly inThreadView?: boolean | undefined;
  readonly onOpenThread?: ((rootId: string) => void) | undefined;
  readonly onOpenRevisions?: ((messageId: string) => void) | undefined;
}

export function OversightMessageCard({
  workspaceSlug,
  accessibleChannelSlugs = [],
  participants,
  members = [],
  message,
  isActiveThread = false,
  isHighlighted = false,
  inThreadView = false,
  onOpenThread,
  onOpenRevisions,
}: OversightMessageCardProps): React.JSX.Element {
  const people = participants ?? [];
  const participantsById = indexMentionParticipants(participants);
  const { origins: workspaceOrigins } = useWorkspaceOrigins();
  const richView =
    message.status !== "deleted"
      ? buildRichMessageView({
          cacheId: `oversight:${message.id}:${message.revisionCount}`,
          blocks: message.blocks,
          mentions: message.mentions,
          surface: {
            kind: "workspace",
            workspaceSlug,
            workspaceOrigins,
            accessibleChannelSlugs,
            linkMentions: true,
          },
        })
      : { documents: [], unlinkedChips: [] };
  const mentionChips = richView.unlinkedChips;
  const replyCountLabel = `${message.replyCount} ${message.replyCount === 1 ? "reply" : "replies"}`;
  return (
    <li
      data-message-id={message.id}
      data-testid={
        inThreadView ? "oversight-thread-message" : "oversight-message-item"
      }
      aria-current={isActiveThread ? "true" : undefined}
      className={
        isHighlighted || isActiveThread
          ? "rounded-xl border border-accent bg-surface p-4 shadow-card"
          : "rounded-xl border border-edge bg-surface p-4"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ParticipantAvatar
            participantId={message.senderParticipantId}
            displayName={message.senderDisplayName}
            senderKind={message.senderKind}
            primaryProvider={message.senderPrimaryProvider}
            senderHarness={message.senderHarness}
            surface="member"
            size="sm"
          />
          <SenderName
            sender={identifyOversightSender(message, members, people)}
          />
          <SenderBadge
            senderKind={message.senderKind}
            senderPrimaryProvider={message.senderPrimaryProvider}
            senderHarness={message.senderHarness}
          />
          {message.senderHandle !== null ? (
            <span className="font-mono text-xs text-ink-muted">
              @{message.senderHandle}
            </span>
          ) : null}
          <span className="font-mono text-xs text-ink-muted">
            #{message.sequence}
          </span>
          {message.status === "deleted" ? (
            <Badge tone="neutral">Deleted</Badge>
          ) : message.revisionCount > 0 ? (
            <Badge tone="neutral">Edited</Badge>
          ) : null}
        </div>
        <time dateTime={message.postedAt} className="text-xs text-ink-muted">
          {formatUtcDateTime(message.postedAt)} UTC
        </time>
      </div>

      <div className="mt-2 space-y-2">
        {message.status === "deleted" ? (
          <p className="text-sm italic text-ink-muted">Message deleted.</p>
        ) : (
          message.blocks.map((block, index) =>
            renderReadOnlyBlock(
              block,
              `${message.id}-block-${index}`,
              richView.documents,
              index,
              participantsById,
            ),
          )
        )}
      </div>

      {message.status !== "deleted" && mentionChips.length > 0 ? (
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {mentionChips.map((mention) => {
            const info = participantsById?.get(mention.participantId);
            return (
              <Badge
                key={mention.participantId}
                tone="neutral"
                className="inline-block max-w-full shrink whitespace-normal break-words"
                data-testid="mention-chip"
              >
                {isAgentLikeParticipant(info) ? (
                  <HarnessIcon
                    harness={info.primaryProvider}
                    colorMode="brand"
                    className="mr-1 inline-block h-3 w-3 align-[-0.15em]"
                  />
                ) : null}
                @{mention.handle ?? mention.displayName}
              </Badge>
            );
          })}
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!inThreadView &&
        message.replyCount > 0 &&
        onOpenThread !== undefined ? (
          message.latestReply !== null ? (
            <LatestReplySummaryBar
              latestReply={identifyOversightSender(
                message.latestReply,
                members,
                people,
              )}
              replyCount={message.replyCount}
              variant="secondary"
              testId="oversight-latest-reply-bar"
              onOpenThread={() => onOpenThread(message.id)}
            />
          ) : (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => onOpenThread(message.id)}
            >
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{replyCountLabel}</span>
            </Button>
          )
        ) : null}
        {message.status !== "deleted" &&
        message.revisionCount > 0 &&
        onOpenRevisions !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onOpenRevisions(message.id)}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit history</span>
          </Button>
        ) : null}
      </div>
    </li>
  );
}
