"use client";

import * as React from "react";
import { countActiveExternalAccess } from "../contacts/external-access";
import { usePeopleDirectory } from "../agents/use-people-directory";
import { groupGuests } from "../../lib/guest-rows";
import type { PeopleFilters } from "../../lib/people-address";
import { groupPeopleDirectory } from "../../lib/people-directory-model";
import { buildPeopleList } from "../../lib/people-list";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import type { PeopleNews } from "./pane-props";
import { useGuests } from "./use-guests";
import { usePeopleFacts } from "./use-people-facts";

const NO_LINKS = [] as const;

export function usePeopleList(
  view: WorkspaceShellView,
  filters: PeopleFilters,
  nowMs: number,
  onNews: (news: PeopleNews) => void,
) {
  const viewerParticipantId = view.viewer.participantId;
  const directory = usePeopleDirectory(view.workspace.slug);
  const guests = useGuests(view, onNews);
  const facts = usePeopleFacts(view);
  const { participants, loadedAtMs } = directory;
  const { contacts, links } = guests;

  const built = React.useMemo(() => {
    if (participants === undefined) return undefined;
    const every = { participants, viewerParticipantId, nowMs: loadedAtMs };
    const guestGroups = groupGuests({
      view,
      contacts,
      directory: groupPeopleDirectory(every).flatMap((group) =>
        group.kind === "guests" ? group.rows : [],
      ),
      nowMs,
    });
    const common = {
      ...every,
      guests: guestGroups,
      trouble: facts.trouble,
      tasks: facts.tasks,
    };
    return {
      all: buildPeopleList({
        ...common,
        filters: { show: null, only: null, about: "" },
      }),
      shown: buildPeopleList({ ...common, filters }),
      numbers: {
        needYou: facts.trouble.size + guestGroups.waiting.length,
        people: participants.filter(({ kind }) => kind === "human").length,
        ais: participants.filter(({ kind }) => kind === "agent").length,
        guests: guestGroups.inside.length,
      },
      topics: [
        ...new Set(
          groupPeopleDirectory(every).flatMap((group) => [
            ...(group.kind === "person" ? group.topics : []),
            ...group.rows.flatMap(({ topics }) => topics),
          ]),
        ),
      ].toSorted((a, b) => a.localeCompare(b)),
    };
  }, [
    participants,
    viewerParticipantId,
    loadedAtMs,
    view,
    contacts,
    nowMs,
    facts.trouble,
    facts.tasks,
    filters.show,
    filters.only,
    filters.about,
  ]);

  return {
    list: built,
    guests,
    connections: facts.connections,
    openLinkCount: countActiveExternalAccess({
      contacts,
      invitations: links ?? NO_LINKS,
      nowMs,
    }).liveLinks,
    error: directory.error,
    refresh: async () => {
      await Promise.all([
        directory.refresh(),
        guests.refresh(),
        facts.refresh(),
      ]);
    },
  };
}
