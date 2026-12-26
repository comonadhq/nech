"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { countActiveExternalAccess } from "../contacts/external-access";
import {
  peopleDirectoryQuery,
  usePeopleDirectory,
} from "../agents/use-people-directory";
import { useOptionalWorkspaceId } from "../providers";
import { groupGuests } from "../../lib/guest-rows";
import {
  NO_PEOPLE_FILTERS,
  type PeopleFilters,
} from "../../lib/people-address";
import { groupPeopleDirectory } from "../../lib/people-directory-model";
import { buildPeopleList, countNeeds } from "../../lib/people-list";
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
  const { slug } = view.workspace;
  const queryClient = useQueryClient();
  const directoryKey = peopleDirectoryQuery(
    slug,
    useOptionalWorkspaceId() ?? slug,
  ).queryKey;
  const directory = usePeopleDirectory(slug);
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
    const all = buildPeopleList({ ...common, filters: NO_PEOPLE_FILTERS });
    return {
      all,
      shown: buildPeopleList({ ...common, filters }),
      numbers: {
        needYou: countNeeds(all),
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

  const refreshRest = () => Promise.all([guests.refresh(), facts.refresh()]);

  return {
    list: built,
    guests,
    connections: facts.connections,
    openLinkCount: countActiveExternalAccess({
      contacts,
      invitations: links ?? NO_LINKS,
      nowMs,
    }).liveLinks,
    isSettled: guests.isSettled && facts.isSettled,
    error: directory.error,
    readError: [guests.readError, facts.readError]
      .filter((text) => text !== "")
      .join(" "),
    refresh: async () => {
      await Promise.all([directory.refresh(), refreshRest()]);
    },
    readPeopleFirst: async () => {
      void refreshRest();
      await directory.refresh();
      return queryClient.getQueryData(directoryKey);
    },
  };
}
