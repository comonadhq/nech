"use client";

import type { GetChannelInstructionsResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
  Textarea,
} from "@nech/ui";
import { BookOpen, LogOut, Shield, UserMinus, UserPlus } from "lucide-react";
import * as React from "react";
import { readApiError } from "../lib/shared";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "N";
  const second = parts[1]?.[0] ?? parts[0]?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}

function formatUtcTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

export function ConversationMembersPanel({
  view,
  onMutated,
  onLeft,
}: {
  readonly view: WorkspaceShellView;
  readonly onMutated: () => Promise<void>;
  readonly onLeft: () => void;
}): React.JSX.Element {
  const active = view.activeConversation;
  const [selectedParticipantId, setSelectedParticipantId] = React.useState("");
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  if (active === null) {
    return (
      <p className="text-sm text-ink-muted">No active conversation selected.</p>
    );
  }

  const isChannel = active.kind === "channel";
  const isArchived = isChannel && active.channel.archivedAt !== null;
  const isGroupDm =
    active.kind === "direct_message" &&
    active.directMessage.kind === "group_dm";
  const isOneToOneDm =
    active.kind === "direct_message" && active.directMessage.kind === "dm";
  const conversationId = isChannel
    ? active.channel.conversationId
    : active.directMessage.conversationId;

  const canManageChannel =
    isChannel &&
    !isArchived &&
    (active.channel.viewerRole === "owner" ||
      (active.channel.kind === "public_channel" &&
        view.viewer.canManageWorkspace));
  const canAddMember =
    !isArchived && (canManageChannel || (isGroupDm && view.viewer.canCreateDm));
  const canLeave = !isArchived && !isOneToOneDm;

  const currentMemberIds = new Set(
    active.members.map((member) => member.participantId),
  );
  const addableParticipants = view.participants.filter(
    (participant) =>
      !currentMemberIds.has(participant.participantId) &&
      (!isGroupDm || participant.kind !== "external_contact"),
  );

  async function handleAddMember(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (selectedParticipantId === "" || busyKey !== null) return;
    setBusyKey("add");
    setErrorMessage(null);
    try {
      const endpoint = isChannel
        ? `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels/members`
        : `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/direct-messages/members`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          conversationId,
          participantId: selectedParticipantId,
        }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to add member."));
        return;
      }
      setSelectedParticipantId("");
      await onMutated();
    } catch {
      setErrorMessage("Network error while adding member.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleRole(
    participantId: string,
    nextRole: "owner" | "member",
  ): Promise<void> {
    if (busyKey !== null) return;
    setBusyKey(`role:${participantId}`);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels/members`,
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            conversationId,
            participantId,
            role: nextRole,
          }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to update member role."));
        return;
      }
      await onMutated();
    } catch {
      setErrorMessage("Network error while updating role.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveMember(participantId: string): Promise<void> {
    if (busyKey !== null) return;
    setBusyKey(`remove:${participantId}`);
    setErrorMessage(null);
    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels/members?conversationId=${encodeURIComponent(conversationId)}&participantId=${encodeURIComponent(participantId)}`,
        { method: "DELETE", headers: { accept: "application/json" } },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to remove member."));
        return;
      }
      await onMutated();
    } catch {
      setErrorMessage("Network error while removing member.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleLeave(): Promise<void> {
    if (busyKey !== null || !canLeave) return;
    setBusyKey("leave");
    setErrorMessage(null);
    try {
      const endpoint = isChannel
        ? `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/channels/leave`
        : `/api/workspaces/${encodeURIComponent(view.workspace.slug)}/direct-messages/leave`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ conversationId }),
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(readApiError(payload, "Unable to leave conversation."));
        return;
      }
      onLeft();
    } catch {
      setErrorMessage("Network error while leaving conversation.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-5">
      {errorMessage !== null ? (
        <Alert tone="danger">
          <AlertTitle>Membership action failed</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {canAddMember && addableParticipants.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Add member</CardTitle>
            <CardDescription>
              Add an active workspace participant to this conversation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => void handleAddMember(e)}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-[220px] flex-1">
                <Select
                  value={selectedParticipantId}
                  onValueChange={(nextVal) => {
                    if (typeof nextVal === "string") {
                      setSelectedParticipantId(nextVal);
                    }
                  }}
                >
                  <SelectLabel className="mb-1.5 block text-sm font-medium text-ink">
                    Participant
                  </SelectLabel>
                  <SelectTrigger disabled={busyKey !== null}>
                    <SelectValue placeholder="Choose participant..." />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectList>
                      {addableParticipants.map((participant) => (
                        <SelectItem
                          key={participant.participantId}
                          value={participant.participantId}
                        >
                          {participant.displayName} ({participant.kind})
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              </div>
              <Button
                type="submit"
                variant="primary"
                disabled={selectedParticipantId === "" || busyKey !== null}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                <span>{busyKey === "add" ? "Adding..." : "Add member"}</span>
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle>Active members ({active.members.length})</CardTitle>
              <CardDescription>
                {isOneToOneDm
                  ? "1-to-1 direct messages stay open for both active workspace members."
                  : "Members can view history and post according to their scopes."}
              </CardDescription>
            </div>
            {canLeave ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void handleLeave()}
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {busyKey === "leave"
                    ? "Leaving..."
                    : isChannel
                      ? "Leave channel"
                      : "Leave group DM"}
                </span>
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2">
            {active.members.map((member) => {
              const isSelf = member.participantId === view.viewer.participantId;
              const isGuest = member.kind === "external_contact";
              return (
                <li
                  key={member.participantId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge bg-surface-subtle px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback>
                        {initialsFor(member.displayName)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">
                        {member.displayName}
                        {isSelf ? " (you)" : ""}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{member.kind}</Badge>
                        <Badge
                          tone={
                            member.conversationRole === "owner"
                              ? "accent"
                              : "neutral"
                          }
                        >
                          {member.conversationRole}
                        </Badge>
                      </div>
                    </div>
                  </div>

                  {canManageChannel && (!isGuest || !isSelf) ? (
                    <div className="flex items-center gap-2">
                      {!isGuest ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleToggleRole(
                              member.participantId,
                              member.conversationRole === "owner"
                                ? "member"
                                : "owner",
                            )
                          }
                        >
                          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {member.conversationRole === "owner"
                              ? "Demote"
                              : "Make owner"}
                          </span>
                        </Button>
                      ) : null}
                      {!isSelf ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handleRemoveMember(member.participantId)
                          }
                        >
                          <UserMinus
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                          <span>Remove</span>
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

export function ChannelInstructionsPanel({
  workspaceSlug,
  conversationId,
  instructions,
  canPublish,
  isArchived,
  onPublished,
}: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly instructions: GetChannelInstructionsResponseDto;
  readonly canPublish: boolean;
  readonly isArchived: boolean;
  readonly onPublished: () => Promise<void>;
}): React.JSX.Element {
  const [draftBody, setDraftBody] = React.useState(
    instructions.latest?.body ?? "",
  );
  const [publishing, setPublishing] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setDraftBody(instructions.latest?.body ?? "");
    setErrorMessage(null);
  }, [conversationId, instructions.latest?.version, instructions.latest?.body]);

  async function handlePublish(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (publishing || draftBody.trim() === "") return;
    setPublishing(true);
    setErrorMessage(null);

    try {
      const response = await fetch(
        `/api/workspaces/${encodeURIComponent(workspaceSlug)}/channels/instructions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            conversationId,
            body: draftBody,
          }),
        },
      );
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = undefined;
      }
      if (!response.ok) {
        setErrorMessage(
          readApiError(payload, "Unable to publish channel instructions."),
        );
        return;
      }
      await onPublished();
    } catch {
      setErrorMessage("Network error while publishing instructions.");
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="space-y-5">
      {errorMessage !== null ? (
        <Alert tone="danger">
          <AlertTitle>Publish failed</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>Current channel instructions</CardTitle>
              <CardDescription>
                Readable by active human and agent channel members across tRPC,
                REST, and MCP.
              </CardDescription>
            </div>
            <Badge tone={instructions.latest !== null ? "accent" : "neutral"}>
              {instructions.latest !== null
                ? `v${instructions.latest.version}`
                : "Unset"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {instructions.latest === null ? (
            <p className="text-sm text-ink-muted">
              No instructions published for this channel yet.
            </p>
          ) : (
            <div className="space-y-2">
              <p className="whitespace-pre-wrap rounded-lg border border-edge bg-surface-subtle p-4 text-sm leading-relaxed text-ink">
                {instructions.latest.body}
              </p>
              <p className="text-xs text-ink-muted">
                Published by {instructions.latest.authorDisplayName} ·{" "}
                {formatUtcTimestamp(instructions.latest.createdAt)} UTC
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {canPublish && !isArchived ? (
        <Card>
          <CardHeader>
            <CardTitle>Publish new instruction version</CardTitle>
            <CardDescription>
              Each publish appends an immutable numbered version. Previous
              versions stay preserved in history.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handlePublish(e)} className="space-y-3">
              <Label htmlFor="channel-instructions-editor">
                Instruction body
              </Label>
              <Textarea
                id="channel-instructions-editor"
                rows={5}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                placeholder="Define goals, escalation rules, and tool boundaries for this channel..."
                disabled={publishing}
              />
              <div className="flex justify-end">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={publishing || draftBody.trim() === ""}
                >
                  <BookOpen className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {publishing
                      ? "Publishing..."
                      : `Publish v${(instructions.latest?.version ?? 0) + 1}`}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {instructions.versions.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>
              Version history ({instructions.versions.length})
            </CardTitle>
            <CardDescription>
              Append-only audit trail of all published instruction versions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {instructions.versions.map((version) => (
                <li
                  key={version.id}
                  data-testid={`instruction-version-${version.version}`}
                  className="rounded-lg border border-edge bg-surface-subtle p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone="accent">v{version.version}</Badge>
                      <span className="text-xs font-medium text-ink">
                        {version.authorDisplayName}
                      </span>
                    </div>
                    <time
                      dateTime={version.createdAt}
                      className="text-xs text-ink-muted"
                    >
                      {formatUtcTimestamp(version.createdAt)} UTC
                    </time>
                  </div>
                  <p className="mt-2 whitespace-pre-wrap text-sm text-ink-secondary">
                    {version.body}
                  </p>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
