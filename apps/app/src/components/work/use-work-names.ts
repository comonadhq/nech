"use client";

import * as React from "react";
import type { WorkNames } from "../../lib/work-address";
import { formatWorkParty } from "../../lib/work-row";
import type { WorkGroupDto, WorkRowDto } from "../../lib/work-words";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { formatDirectMessageLabel } from "../chrome/mobile-shell-model";

export function useWorkNames(
  view: WorkspaceShellView,
  groups: readonly WorkGroupDto[] | undefined,
): WorkNames {
  return React.useMemo(() => {
    const viewerId = view.viewer.participantId;
    const people = new Map<string, WorkRowDto["starter"]>();
    for (const {
      participantId,
      displayName,
      kind,
      directory,
    } of view.participants)
      people.set(participantId, {
        participantId,
        displayName,
        kind,
        primaryProvider: null,
        ownerParticipantId: directory?.ownerParticipantId ?? null,
        ownerDisplayName: directory?.ownerDisplayName ?? null,
      });
    for (const { starter, holder } of (groups ?? []).flatMap(
      ({ rows }) => rows,
    ))
      for (const person of holder === null ? [starter] : [starter, holder])
        people.set(person.participantId, person);
    const chats = new Map([
      ...view.channels.map(
        ({ conversationId, slug }) => [conversationId, `#${slug}`] as const,
      ),
      ...view.directMessages.map(
        (chat) =>
          [
            chat.conversationId,
            formatDirectMessageLabel(chat, viewerId),
          ] as const,
      ),
    ]);
    return {
      viewerId,
      person: (id) => {
        const person = people.get(id);
        return person === undefined ? null : formatWorkParty(person, viewerId);
      },
      chat: (id) => chats.get(id) ?? null,
    };
  }, [view, groups]);
}
