"use client";

import { resolveAgentHarness } from "@nech/contracts";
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
  HarnessIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { LogOut, Shield, UserMinus, UserPlus } from "lucide-react";
import * as React from "react";
import { initialsFor } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { InviteAgentDialog } from "../invite-agent-dialog";
import {
  submitAddConversationMember,
  submitLeaveConversation,
  submitRemoveChannelMember,
  submitUpdateChannelMemberRole,
} from "./conversation-panels-api";
import {
  canRemoveMember,
  canToggleMemberRole,
  deriveConversationPermissions,
  filterAddableParticipants,
} from "./conversation-panels-model";

type MemberMutationInput =
  | { readonly kind: "add"; readonly participantId: string }
  | {
      readonly kind: "role";
      readonly participantId: string;
      readonly role: "owner" | "member";
    }
  | { readonly kind: "remove"; readonly participantId: string }
  | { readonly kind: "leave" };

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

  const permissions =
    active !== null
      ? deriveConversationPermissions({ active, viewer: view.viewer })
      : null;

  const memberMutation = useMutation({
    mutationFn: async (input: MemberMutationInput) => {
      if (permissions === null) {
        return { ok: false as const, message: "No active conversation." };
      }
      switch (input.kind) {
        case "add":
          return submitAddConversationMember({
            workspaceSlug: view.workspace.slug,
            isChannel: permissions.isChannel,
            conversationId: permissions.conversationId,
            participantId: input.participantId,
          });
        case "role":
          return submitUpdateChannelMemberRole({
            workspaceSlug: view.workspace.slug,
            conversationId: permissions.conversationId,
            participantId: input.participantId,
            role: input.role,
          });
        case "remove":
          return submitRemoveChannelMember({
            workspaceSlug: view.workspace.slug,
            conversationId: permissions.conversationId,
            participantId: input.participantId,
          });
        case "leave":
          return submitLeaveConversation({
            workspaceSlug: view.workspace.slug,
            isChannel: permissions.isChannel,
            conversationId: permissions.conversationId,
          });
      }
      const unreachable: never = input;
      return unreachable;
    },
    onMutate: (input) => {
      setErrorMessage(null);
      setBusyKey(
        input.kind === "role" || input.kind === "remove"
          ? `${input.kind}:${input.participantId}`
          : input.kind,
      );
    },
    onSuccess: async (result, input) => {
      if (!result.ok) {
        setErrorMessage(result.message);
        return;
      }
      if (input.kind === "leave") {
        onLeft();
        return;
      }
      if (input.kind === "add") {
        setSelectedParticipantId("");
      }
      try {
        await onMutated();
      } catch {
        setErrorMessage("Unable to refresh conversation members.");
      }
    },
    onSettled: () => {
      setBusyKey(null);
    },
  });

  if (active === null || permissions === null) {
    return (
      <p className="text-sm text-ink-muted">No active conversation selected.</p>
    );
  }

  const addableParticipants = filterAddableParticipants(
    active,
    view.participants,
    permissions.isGroupDm,
  );

  function handleAddSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedParticipantId === "" || busyKey !== null) return;
    void memberMutation.mutateAsync({
      kind: "add",
      participantId: selectedParticipantId,
    });
  }

  return (
    <div className="space-y-5">
      {errorMessage !== null ? (
        <Alert tone="danger">
          <AlertTitle>Membership action failed</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      {permissions.canManageChannel ? (
        <InviteAgentDialog
          key={permissions.conversationId}
          view={view}
          conversationId={permissions.conversationId}
        />
      ) : null}
      {permissions.canAddMember && addableParticipants.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Add member</CardTitle>
            <CardDescription>
              Add an active workspace participant to this conversation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleAddSubmit}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-0 flex-1 sm:min-w-[220px]">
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
                          leading={
                            participant.kind === "agent" ||
                            participant.kind === "service" ? (
                              <HarnessIcon
                                harness={participant.primaryProvider}
                                className="h-3.5 w-3.5"
                              />
                            ) : undefined
                          }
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>Active members ({active.members.length})</CardTitle>
              <CardDescription>
                {permissions.isOneToOneDm
                  ? "1-to-1 direct messages stay open for both active workspace members."
                  : "Members can view history and post according to their scopes."}
              </CardDescription>
            </div>
            {permissions.canLeave ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busyKey !== null}
                onClick={() =>
                  void memberMutation.mutateAsync({ kind: "leave" })
                }
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {busyKey === "leave"
                    ? "Leaving..."
                    : permissions.isChannel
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
              const allowRoleToggle = canToggleMemberRole(
                permissions.canManageChannel,
                member.kind,
              );
              const allowRemove = canRemoveMember(
                permissions.canManageChannel,
                member.participantId,
                view.viewer.participantId,
              );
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
                        <Badge
                          tone="neutral"
                          className="inline-flex items-center gap-1"
                        >
                          {member.kind === "agent" ||
                          member.kind === "service" ? (
                            <HarnessIcon
                              harness={member.primaryProvider}
                              className="h-3 w-3"
                            />
                          ) : null}
                          <span>{member.kind}</span>
                        </Badge>
                        {(member.kind === "agent" ||
                          member.kind === "service") &&
                        member.primaryProvider ? (
                          <Badge
                            tone="accent"
                            className="inline-flex items-center gap-1"
                          >
                            <HarnessIcon
                              harness={member.primaryProvider}
                              className="h-3 w-3"
                            />
                            <span>
                              {resolveAgentHarness(member.primaryProvider)
                                ?.displayName ?? member.primaryProvider}
                            </span>
                          </Badge>
                        ) : null}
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

                  {allowRoleToggle || allowRemove ? (
                    <div className="flex items-center gap-2">
                      {allowRoleToggle ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void memberMutation.mutateAsync({
                              kind: "role",
                              participantId: member.participantId,
                              role:
                                member.conversationRole === "owner"
                                  ? "member"
                                  : "owner",
                            })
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
                      {allowRemove ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void memberMutation.mutateAsync({
                              kind: "remove",
                              participantId: member.participantId,
                            })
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
