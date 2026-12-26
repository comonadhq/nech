"use client";

import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";
import {
  listChatsWith,
  type ChatChoice,
  type Reader,
} from "../../lib/new-work";
import { listChatsWithout } from "../../lib/new-handoff";
import { namePartyFor } from "../../lib/sender-person";
import { parseListWorkChatsResponse } from "../../lib/work-doors";
import {
  parseWorkspaceShellView,
  type WorkspaceShellView,
} from "../../lib/workspace-shell-model";
import { usePeopleDirectory } from "../agents/use-people-directory";
import { formatConversationName } from "../list-page/conversation-name";
import { readWorkspace } from "../list-page/read-workspace";
import { useOptionalWorkspaceId } from "../providers";

const FEW_CAPABILITIES = 3;

export interface PersonChoice {
  readonly id: string;
  readonly name: string;
  readonly detail: string;
  readonly isOwn: boolean;
  readonly party: WorkspaceShellParticipantDto;
}

function toOwner({ directory }: WorkspaceShellParticipantDto): Reader["owner"] {
  const participantId = directory?.ownerParticipantId ?? null;
  const displayName = directory?.ownerDisplayName ?? null;
  return participantId === null || displayName === null
    ? null
    : { participantId, displayName };
}

function toPersonChoice(
  viewerId: string,
  party: WorkspaceShellParticipantDto,
): PersonChoice {
  const { participantId, displayName, kind, handle, directory } = party;
  const owner = toOwner(party);
  const capabilities = directory?.capabilities ?? [];
  return {
    id: participantId,
    name: namePartyFor(viewerId, {
      displayName,
      kind,
      ownerParticipantId: owner?.participantId ?? null,
      ownerDisplayName: owner?.displayName ?? null,
    }),
    detail:
      capabilities.length === 0
        ? `@${handle}`
        : `knows ${capabilities.slice(0, FEW_CAPABILITIES).join(", ")}`,
    isOwn: owner?.participantId === viewerId,
    party,
  };
}

export function usePersonChoices(view: WorkspaceShellView) {
  const viewerId = view.viewer.participantId;
  const { participants, error, refresh } = usePeopleDirectory(
    view.workspace.slug,
  );
  const people = React.useMemo(
    () =>
      participants
        ?.filter(({ participantId }) => participantId !== viewerId)
        .map((party) => toPersonChoice(viewerId, party))
        .toSorted(
          (a, b) =>
            Number(b.isOwn) - Number(a.isOwn) || a.name.localeCompare(b.name),
        ),
    [participants, viewerId],
  );
  return { people, error, refresh };
}

export function useChatChoices(
  view: WorkspaceShellView,
  person: PersonChoice | null,
  isForAnyone: boolean,
) {
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const personId = person?.id ?? null;
  const { data, isError, refetch } = useQuery({
    queryKey: ["work-chats", scope, personId],
    enabled: personId !== null && !isForAnyone,
    retry: false,
    queryFn: ({ signal }) =>
      readWorkspace({
        workspaceSlug,
        path: `work/chats?with=${personId}`,
        parse: parseListWorkChatsResponse,
        failure: "Unable to read the chats.",
        signal,
      }),
  });
  const chats: readonly ChatChoice[] | undefined = isForAnyone
    ? view.channels
        .filter(({ archivedAt }) => archivedAt === null)
        .map(({ conversationId, slug, kind }) => ({
          id: conversationId,
          label: `#${slug}`,
          kind,
        }))
    : person === null || data === undefined
      ? undefined
      : listChatsWith(
          data.conversations,
          (chat) => formatConversationName(chat, view),
          person.party.displayName,
        );
  const conversations = person === null ? undefined : data?.conversations;
  const withoutPerson = React.useMemo(
    () =>
      listChatsWithout(
        [
          ...view.channels.filter(({ archivedAt }) => archivedAt === null),
          ...view.directMessages,
        ],
        conversations,
      ),
    [view.channels, view.directMessages, conversations],
  );
  return {
    chats,
    withoutPerson,
    hasFailed: isError && !isForAnyone,
    refresh: () => void refetch(),
  };
}

export function useChatMembers(
  view: WorkspaceShellView,
  conversationId: string | null,
) {
  const workspaceSlug = view.workspace.slug;
  const scope = useOptionalWorkspaceId() ?? workspaceSlug;
  const { data, isError, refetch } = useQuery({
    queryKey: ["chat-members", scope, conversationId],
    enabled: conversationId !== null,
    retry: false,
    queryFn: async ({ signal }) => {
      const shell = await readWorkspace({
        workspaceSlug,
        path: `shell?members=1&strict=1&conversationId=${conversationId}`,
        parse: parseWorkspaceShellView,
        failure: "Unable to read who is in this chat.",
        signal,
      });
      return shell.activeConversation?.members ?? [];
    },
  });
  return {
    members: data,
    hasFailed: isError,
    refresh: () => void refetch(),
  };
}

export interface ReadersOfChat {
  readonly list: readonly Reader[] | undefined;
  readonly hasFailed: boolean;
  readonly refresh: () => void;
}

export function useReaders(
  view: WorkspaceShellView,
  chat: ChatChoice | null,
  person: PersonChoice | null,
  people: readonly PersonChoice[] | undefined,
): ReadersOfChat {
  const inChat = useChatMembers(
    view,
    chat === null || chat.kind === "new" ? null : chat.id,
  );
  const members =
    chat?.kind === "new"
      ? [
          { ...view.viewer, kind: "human" as const },
          ...(person === null ? [] : [person.party]),
        ]
      : inChat.members;
  const list =
    members === undefined || people === undefined
      ? undefined
      : members.map(({ participantId, displayName, kind }) => {
          const known = people.find(({ id }) => id === participantId);
          return {
            participantId,
            displayName,
            kind,
            owner: known === undefined ? null : toOwner(known.party),
          };
        });
  return { list, hasFailed: inChat.hasFailed, refresh: inChat.refresh };
}
