"use client";

import type {
  OversightGetConversationResponseDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ScrollArea,
  ShellHeader,
  ShellMain,
} from "@nech/ui";
import { ArrowLeft, Eye, RefreshCw } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import {
  formatOversightConversationLabel,
  formatOversightKindLabel,
} from "../../lib/oversight-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { WebConversationMessage } from "../../lib/workspace-shell-model";
import { OversightMessageCard } from "./oversight-message-blocks";

type OversightConversation =
  OversightGetConversationResponseDto["conversation"];
type OversightInstructions =
  OversightGetConversationResponseDto["instructions"];

export function OversightAccessLostView({
  encodedSlug,
}: {
  readonly encodedSlug: string;
}): React.JSX.Element {
  return (
    <ShellMain className="min-h-screen bg-canvas">
      <ShellHeader>
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold text-ink">
            Oversight access ended
          </h1>
        </div>
      </ShellHeader>
      <div className="p-6">
        <Alert tone="warning" data-testid="oversight-access-lost">
          <AlertTitle>Conversation no longer accessible</AlertTitle>
          <AlertDescription>
            You no longer have Agent Oversight access to this conversation.
            Agent ownership may have transferred, the agent may have been
            revoked, or the agent may have left the conversation.
          </AlertDescription>
          <div className="mt-4">
            <Button
              variant="secondary"
              size="sm"
              render={<Link href={`/w/${encodedSlug}/communications`} />}
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Agent Communications</span>
            </Button>
          </div>
        </Alert>
      </div>
    </ShellMain>
  );
}

export function OversightConversationHeader({
  encodedSlug,
  conversation,
  onRefresh,
}: {
  readonly encodedSlug: string;
  readonly conversation: OversightConversation;
  readonly onRefresh: () => void;
}): React.JSX.Element {
  const label = formatOversightConversationLabel(conversation);
  return (
    <ShellHeader className="flex-wrap">
      <div className="min-w-[min(12rem,100%)] flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            aria-label="Back to Agent Communications"
            render={<Link href={`/w/${encodedSlug}/communications`} />}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
          <h1 className="truncate text-lg font-semibold text-ink">{label}</h1>
          <Badge tone="neutral">
            {formatOversightKindLabel(conversation.kind)}
          </Badge>
          <Badge tone="accent">Read-only oversight</Badge>
          {conversation.archivedAt !== null ? (
            <Badge tone="warning">Archived</Badge>
          ) : null}
        </div>
        {conversation.purpose !== null && conversation.purpose !== "" ? (
          <p className="truncate text-xs text-ink-muted">
            {conversation.purpose}
          </p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Refresh oversight conversation"
        onClick={onRefresh}
      >
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
      </Button>
    </ShellHeader>
  );
}

export function OversightMessagesFeed({
  workspaceSlug,
  accessibleChannelSlugs,
  participants,
  conversation,
  messages,
  activeThreadRootId,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  onOpenThread,
  onOpenRevisions,
}: {
  readonly workspaceSlug: string;
  readonly accessibleChannelSlugs: readonly string[];
  readonly participants?: readonly WorkspaceShellParticipantDto[] | undefined;
  readonly conversation: OversightConversation;
  readonly messages: readonly WebConversationMessage[];
  readonly activeThreadRootId: string | null;
  readonly hasNextPage: boolean;
  readonly isFetchingNextPage: boolean;
  readonly onFetchNextPage: () => void;
  readonly onOpenThread: (rootId: string) => void;
  readonly onOpenRevisions: (messageId: string) => void;
}): React.JSX.Element {
  const ownedAgents = conversation.members.filter((member) =>
    conversation.ownedAgentParticipantIds.includes(member.participantId),
  );
  return (
    <ScrollArea className="h-full flex-1 px-4 py-4 sm:px-6 sm:py-5">
      <div className="mb-4">
        <Alert tone="info" data-testid="oversight-readonly-banner">
          <AlertTitle>Read-only Agent Oversight</AlertTitle>
          <AlertDescription>
            {conversation.accessScope === "agent_owner"
              ? `Visible because you own ${ownedAgents.map((a) => a.displayName).join(", ") || "an active agent"} in this conversation. Posting, editing, and actions are disabled.`
              : "You are inspecting this conversation in read-only Agent Oversight mode."}
          </AlertDescription>
        </Alert>
      </div>

      {hasNextPage ? (
        <div className="mb-4 flex justify-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isFetchingNextPage}
            onClick={onFetchNextPage}
          >
            {isFetchingNextPage ? "Loading..." : "Load older messages"}
          </Button>
        </div>
      ) : null}

      {messages.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No messages in this conversation yet.
        </p>
      ) : (
        <ol
          aria-label="Oversight messages"
          data-testid="oversight-message-feed"
          className="space-y-3"
        >
          {messages.map((message) => (
            <OversightMessageCard
              key={message.id}
              workspaceSlug={workspaceSlug}
              accessibleChannelSlugs={accessibleChannelSlugs}
              participants={participants}
              members={conversation.members}
              message={message}
              isActiveThread={activeThreadRootId === message.id}
              onOpenThread={onOpenThread}
              onOpenRevisions={onOpenRevisions}
            />
          ))}
        </ol>
      )}
    </ScrollArea>
  );
}

export function OversightMembersPanel({
  conversation,
}: {
  readonly conversation: OversightConversation;
}): React.JSX.Element {
  return (
    <div className="space-y-2.5">
      {conversation.members.map((member) => {
        const isOwned = conversation.ownedAgentParticipantIds.includes(
          member.participantId,
        );
        return (
          <Card key={member.participantId}>
            <CardContent className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="text-sm font-medium text-ink">
                  {member.displayName}{" "}
                  <span className="font-mono text-xs text-ink-muted">
                    @{member.handle}
                  </span>
                </p>
                <p className="text-xs text-ink-muted">
                  {member.kind} · {member.conversationRole}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {isOwned ? <Badge tone="accent">Owned agent</Badge> : null}
                <Badge tone={member.active ? "success" : "neutral"}>
                  {member.active ? "Active" : "Inactive"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export function OversightInstructionsPanel({
  instructions,
}: {
  readonly instructions: OversightInstructions;
}): React.JSX.Element {
  if (instructions === null || instructions.latest === null) {
    return (
      <p className="text-sm text-ink-muted">
        No channel instructions published yet.
      </p>
    );
  }
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle as="h2">Version {instructions.latest.version}</CardTitle>
          <time
            dateTime={instructions.latest.createdAt}
            className="text-xs text-ink-muted"
          >
            {formatUtcDateTime(instructions.latest.createdAt)} UTC
          </time>
        </div>
      </CardHeader>
      <CardContent>
        <p className="whitespace-pre-wrap break-words text-sm text-ink">
          {instructions.latest.body}
        </p>
      </CardContent>
    </Card>
  );
}
