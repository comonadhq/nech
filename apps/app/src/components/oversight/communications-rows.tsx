import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import { Badge, Button, ParticipantAvatar } from "@nech/ui";
import Link from "next/link";
import type * as React from "react";
import {
  formatConversationSide,
  formatOversightConversationLabel,
  formatOversightKindLabel,
  listConversationSides,
  type OversightConversationSummary,
  type WebOversightSearchHit,
  identifyOversightSender,
} from "../../lib/oversight-model";
import { buildPeopleHref } from "../../lib/people-address";
import { formatSenderName } from "../../lib/sender-person";
import { formatUtcDateTime } from "../../lib/shared";

export function EmptyList({
  reason,
  encodedSlug,
}: {
  readonly reason: "no_ai" | "no_match" | "no_conversation";
  readonly encodedSlug: string;
}): React.JSX.Element {
  const text = {
    no_ai:
      "You have no active AI in this Workspace. Connect your AI, and its conversations show here.",
    no_match: "No conversation matches these filters.",
    no_conversation:
      "Your AI did not talk to anybody without you yet. A conversation shows here when it does.",
  }[reason];
  return (
    <div
      data-testid="oversight-list-empty"
      className="space-y-3 rounded-xl border border-edge bg-surface p-5"
    >
      <p className="text-sm text-ink-secondary">{text}</p>
      {reason === "no_ai" ? (
        <Button
          variant="secondary"
          render={<Link href={buildPeopleHref(encodedSlug, {})} />}
        >
          Open People and AI
        </Button>
      ) : null}
    </div>
  );
}

export function ConversationRow({
  conversation,
  encodedSlug,
  participants,
}: {
  readonly conversation: OversightConversationSummary;
  readonly encodedSlug: string;
  readonly participants: readonly WorkspaceShellParticipantDto[];
}): React.JSX.Element {
  const isChannel =
    conversation.kind === "public_channel" ||
    conversation.kind === "private_channel";
  const sides = listConversationSides(conversation, participants).filter(
    (side) => !isChannel || side.isYourAi,
  );
  const preview = conversation.latestMessagePreview;
  return (
    <li>
      <Button
        variant="ghost"
        data-testid={`oversight-conversation-card-${conversation.conversationId}`}
        className="h-auto w-full items-start justify-start gap-3 whitespace-normal px-3 py-2.5 text-left font-normal"
        render={
          <Link
            href={`/w/${encodedSlug}/communications/${encodeURIComponent(conversation.conversationId)}`}
          />
        }
      >
        <span className="flex shrink-0 gap-1 pt-0.5">
          {sides.slice(0, 2).map((side) => (
            <ParticipantAvatar
              key={side.participantId}
              participantId={side.participantId}
              displayName={side.name}
              senderKind={side.kind}
              primaryProvider={side.primaryProvider}
              surface="member"
              size="sm"
            />
          ))}
        </span>
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 font-semibold text-ink [overflow-wrap:anywhere]">
              {formatOversightConversationLabel(conversation, participants)}
            </span>
            {conversation.kind === "dm" ? null : (
              <Badge tone="neutral">
                {formatOversightKindLabel(conversation.kind)}
              </Badge>
            )}
            {conversation.accessScope === "member" ? (
              <Badge tone="neutral">You are in it</Badge>
            ) : null}
            {conversation.archivedAt !== null ? (
              <Badge tone="warning">Archived</Badge>
            ) : null}
          </span>
          {isChannel ? (
            <span className="block text-xs text-ink-secondary [overflow-wrap:anywhere]">
              With {sides.map(formatConversationSide).join(", ")}
            </span>
          ) : null}
          {preview === null ? (
            <span className="block text-xs text-ink-secondary">
              No Message yet
            </span>
          ) : (
            <span className="flex min-w-0 justify-between gap-1 text-xs text-ink-secondary max-md:flex-col md:items-center md:gap-2">
              <span
                data-testid="oversight-latest-preview"
                className="min-w-0 max-md:line-clamp-2 md:flex-1 md:truncate"
              >
                <span className="font-semibold text-ink">
                  {formatSenderName(
                    identifyOversightSender(
                      preview,
                      conversation.members,
                      participants,
                    ),
                  )}
                  :
                </span>{" "}
                {preview.snippet}
              </span>
              <time dateTime={preview.postedAt} className="shrink-0">
                {formatUtcDateTime(preview.postedAt)} UTC
              </time>
            </span>
          )}
        </span>
      </Button>
    </li>
  );
}

export function SearchHitRow({
  hit,
  encodedSlug,
  conversation,
  participants,
}: {
  readonly hit: WebOversightSearchHit;
  readonly encodedSlug: string;
  readonly conversation: OversightConversationSummary | undefined;
  readonly participants: readonly WorkspaceShellParticipantDto[];
}): React.JSX.Element {
  const base = `/w/${encodedSlug}/communications/${encodeURIComponent(hit.conversationId)}`;
  const href =
    hit.threadRootMessageId === null
      ? base
      : `${base}?thread=${encodeURIComponent(hit.threadRootMessageId)}&message=${encodeURIComponent(hit.messageId)}`;
  const place =
    hit.channelSlug !== null
      ? `#${hit.channelSlug}`
      : conversation === undefined
        ? formatOversightKindLabel(hit.conversationKind)
        : formatOversightConversationLabel(conversation, participants);
  return (
    <li data-testid="oversight-search-hit" className="min-w-0">
      <Button
        variant="ghost"
        className="h-auto w-full min-w-0 flex-col items-start justify-start gap-1 whitespace-normal px-3 py-2.5 text-left font-normal"
        render={<Link href={href} />}
      >
        <span className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-secondary">
          <span className="font-semibold text-ink">
            {formatSenderName(
              identifyOversightSender(
                hit,
                conversation?.members ?? [],
                participants,
              ),
            )}
          </span>
          <span className="[overflow-wrap:anywhere]">{place}</span>
        </span>
        <span
          data-testid="oversight-search-hit-snippet"
          className="block w-full min-w-0 truncate text-sm text-ink-secondary"
        >
          {hit.snippet}
        </span>
      </Button>
    </li>
  );
}
