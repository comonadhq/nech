"use client";

import {
  canActAsParticipant,
  type ParticipantProfileDto,
} from "@nech/contracts";
import {
  CompactButton,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  ParticipantAvatar,
} from "@nech/ui";
import { useMutation } from "@tanstack/react-query";
import { MessageSquare, MoreHorizontal, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type * as React from "react";
import {
  formatLastContact,
  type DirectoryRow,
} from "../../lib/people-directory-model";
import { formatUtcDateTime } from "../../lib/shared";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import {
  canAdminEditProfile,
  canMessageOrAskProfile,
} from "../agents/agents-model";
import { createDirectMessage } from "../knowledge/knowledge-api";
import type { PeopleNews } from "./pane-props";
import type { ProfileForm } from "./profile-draft";

export type PaneKind = "own_ai" | "other_ai" | "you" | "person" | "guest";

export interface ProfileRights {
  readonly kind: PaneKind;
  readonly mayWrite: boolean;
  readonly mayRename: boolean;
  readonly mayEdit: boolean;
  readonly seesConnections: boolean;
  readonly actsForIt: boolean;
}

function findKind(
  { kind, ownerParticipantId, participantId }: ParticipantProfileDto,
  viewerId: string,
): PaneKind {
  switch (kind) {
    case "human":
      return participantId === viewerId ? "you" : "person";
    case "external_contact":
      return "guest";
    case "agent":
      return ownerParticipantId === viewerId ? "own_ai" : "other_ai";
    case "service":
      return "other_ai";
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function findProfileRights(
  profile: ParticipantProfileDto,
  viewer: WorkspaceShellView["viewer"],
): ProfileRights {
  const kind = findKind(profile, viewer.participantId);
  const isManager = viewer.canManageWorkspace;
  const { active } = profile;
  const isAi = kind === "own_ai" || kind === "other_ai";
  const isOwn = kind === "own_ai";
  const mayManage = active && canAdminEditProfile(isManager, profile.kind);
  return {
    kind,
    mayWrite:
      viewer.canCreateDm &&
      canMessageOrAskProfile(profile, viewer.participantId),
    mayRename: active && (isOwn || mayManage),
    mayEdit: mayManage || (active && kind === "you"),
    seesConnections: isAi && (isOwn || isManager),
    actsForIt:
      active &&
      canActAsParticipant(viewer, {
        participantKind: profile.kind,
        ownerParticipantId: profile.ownerParticipantId,
      }),
  };
}

export function findNewestOwner(
  { ownerParticipantId }: ParticipantProfileDto,
  row: Pick<DirectoryRow, "ownerParticipantId"> | null,
  viewerId: string,
): string | null {
  return row === null || row.ownerParticipantId === viewerId
    ? ownerParticipantId
    : row.ownerParticipantId;
}

export const findPersonName = (
  { participants }: WorkspaceShellView,
  { ownerParticipantId }: ParticipantProfileDto,
): string | undefined =>
  participants.find(({ participantId }) => participantId === ownerParticipantId)
    ?.displayName;

export function nameRole({
  kind,
  role,
  active,
}: Pick<ParticipantProfileDto, "kind" | "role" | "active">): string | null {
  return kind === "human" && active && (role === "owner" || role === "admin")
    ? `${role} of this Workspace`
    : null;
}

export function ProfileSign({
  profile: { participantId, displayName, kind, primaryProvider = null },
}: {
  readonly profile: Pick<
    ParticipantProfileDto,
    "participantId" | "displayName" | "kind" | "primaryProvider"
  >;
}): React.JSX.Element {
  return kind === "service" ? (
    <Store aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-muted" />
  ) : (
    <ParticipantAvatar
      size="row"
      displayName={displayName}
      participantId={participantId}
      senderKind={kind}
      primaryProvider={primaryProvider}
    />
  );
}

export function LastMessage({
  at,
  nowMs,
}: {
  readonly at: string | null;
  readonly nowMs: number;
}): React.JSX.Element | null {
  return at === null || nowMs === 0 ? null : (
    <time dateTime={at} title={`${formatUtcDateTime(at)} UTC`}>
      last message {formatLastContact(at, nowMs)}
    </time>
  );
}

const readAddress = (): string =>
  `${window.location.pathname}${window.location.search}`;

export function OpenInChat({
  workspaceSlug,
  participantId,
  onNews,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly onNews: (news: PeopleNews) => void;
}): React.JSX.Element {
  const router = useRouter();
  const opening = useMutation({
    mutationFn: () => createDirectMessage({ workspaceSlug, participantId }),
  });
  async function open() {
    const pressedAt = readAddress();
    const chat = await opening.mutateAsync();
    if (!chat.ok) {
      onNews({
        text: "Nech could not open the chat.",
        action: { label: "Try again", onPress: tryAgain },
      });
      return;
    }
    const goToChat = () => router.push(`/w/${workspaceSlug}/dm/${chat.data}`);
    if (readAddress() === pressedAt) goToChat();
    else
      onNews({
        text: "The chat is ready.",
        action: { label: "Open chat", onPress: goToChat },
      });
  }
  function tryAgain() {
    onNews({ text: "Nech opens the chat." });
    void open();
  }
  return (
    <CompactButton
      variant="ghost"
      disabled={opening.isPending}
      onClick={() => void open()}
    >
      <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
      <span className="@max-[40rem]/page:sr-only">Open in chat</span>
    </CompactButton>
  );
}

export function ProfileMenu({
  workspaceSlug,
  participantId,
  rights: { mayRename, mayEdit, seesConnections },
  isFormOpen,
  onEdit,
}: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly rights: ProfileRights;
  readonly isFormOpen: boolean;
  readonly onEdit: (form: ProfileForm) => void;
}): React.JSX.Element | null {
  if (!mayRename && !mayEdit && !seesConnections) return null;
  const connections = `/w/${workspaceSlug}/connections`;
  return (
    <Menu>
      <MenuTrigger
        render={
          <CompactButton
            variant="ghost"
            size="bar-icon"
            aria-label="More actions"
          >
            <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
          </CompactButton>
        }
      />
      <MenuContent>
        {mayRename ? (
          <MenuItem disabled={isFormOpen} onSelect={() => onEdit("name")}>
            Rename
          </MenuItem>
        ) : null}
        {mayEdit ? (
          <MenuItem disabled={isFormOpen} onSelect={() => onEdit("details")}>
            Edit details
          </MenuItem>
        ) : null}
        {seesConnections ? (
          <>
            <MenuItem
              render={<Link href={`${connections}?agent=${participantId}`} />}
            >
              Connections and keys
            </MenuItem>
            <MenuItem
              render={
                <Link
                  href={`${connections}?tab=deliveries&agent=${participantId}`}
                />
              }
            >
              Wake-ups that failed
            </MenuItem>
          </>
        ) : null}
      </MenuContent>
    </Menu>
  );
}
