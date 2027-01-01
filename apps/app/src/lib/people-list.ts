import type { AiTasks } from "./ai-tasks";
import { needsPerson, type AiTrouble } from "./ai-trouble";
import type { GuestGroups, GuestRow } from "./guest-rows";
import type { PeopleFilters } from "./people-address";
import {
  groupPeopleDirectory,
  isRecent,
  type DirectoryGroup,
  type DirectoryInput,
  type DirectoryRow,
} from "./people-directory-model";

export type PersonGroup = Extract<DirectoryGroup, { readonly kind: "person" }>;

interface HeldFields {
  readonly itemId: string;
  readonly group: string;
  readonly changedAt: "";
}

export type PeopleRow = HeldFields &
  (
    | { readonly type: "person"; readonly person: PersonGroup }
    | {
        readonly type: "ai";
        readonly ai: DirectoryRow;
        readonly trouble: AiTrouble | null;
        readonly tasks: AiTasks | null;
      }
    | { readonly type: "guest"; readonly guest: GuestRow }
  );

export interface PeopleGroup {
  readonly id: string;
  readonly kind: "waiting" | "person" | "no_person" | "guests" | "stopped";
  readonly rows: readonly PeopleRow[];
}

export interface PeopleListInput {
  readonly participants: DirectoryInput["participants"];
  readonly viewerParticipantId: string;
  readonly nowMs: number;
  readonly filters: PeopleFilters;
  readonly guests: GuestGroups;
  readonly trouble: ReadonlyMap<string, AiTrouble>;
  readonly tasks: ReadonlyMap<string, AiTasks>;
}

const heldFields = (itemId: string, group: string): HeldFields => ({
  itemId,
  group,
  changedAt: "",
});

function matchesGuest(
  guest: GuestRow,
  { show, only, about }: PeopleFilters,
  nowMs: number,
): boolean {
  if (show === "yours") return false;
  if (only === "needs_you" && !guest.mayLetIn) return false;
  if (only === "recent" && !isRecent(guest.lastMessageAt, nowMs)) return false;
  return [
    guest.name,
    `@${guest.handle}`,
    guest.address,
    guest.place,
    guest.invitedByName,
    "guest",
  ]
    .join("\n")
    .toLowerCase()
    .includes(about.trim().toLowerCase());
}

export function buildPeopleList({
  participants,
  viewerParticipantId,
  nowMs,
  filters,
  guests,
  trouble,
  tasks,
}: PeopleListInput): readonly PeopleGroup[] {
  const directory = groupPeopleDirectory({
    participants,
    viewerParticipantId,
    nowMs,
    filters,
    needsYou: new Set(
      [...trouble].filter(([, it]) => needsPerson(it)).map(([id]) => id),
    ),
  });
  const aiRows = (rows: readonly DirectoryRow[], group: string) =>
    rows.map((ai): PeopleRow => ({
      ...heldFields(ai.participantId, group),
      type: "ai",
      ai,
      trouble: trouble.get(ai.participantId) ?? null,
      tasks: tasks.get(ai.participantId) ?? null,
    }));
  const guestGroup = (
    kind: "waiting" | "guests" | "stopped",
    rows: readonly GuestRow[],
  ): readonly PeopleGroup[] => {
    const shown = rows
      .filter((guest) => matchesGuest(guest, filters, nowMs))
      .map((guest): PeopleRow => ({
        ...heldFields(guest.participantId, kind),
        type: "guest",
        guest,
      }));
    return shown.length === 0 ? [] : [{ id: kind, kind, rows: shown }];
  };
  const people = directory.flatMap((group): readonly PeopleGroup[] => {
    switch (group.kind) {
      case "person":
        return [
          {
            id: group.participantId,
            kind: "person",
            rows: [
              {
                ...heldFields(group.participantId, group.participantId),
                type: "person",
                person: group,
              },
              ...aiRows(group.rows, group.participantId),
            ],
          },
        ];
      case "no_active_person":
        return [
          {
            id: "no_person",
            kind: "no_person",
            rows: aiRows(group.rows, "no_person"),
          },
        ];
      case "guests":
        return [];
      default: {
        const unhandled: never = group;
        return unhandled;
      }
    }
  });
  return [
    ...guestGroup("waiting", guests.waiting),
    ...people,
    ...guestGroup("guests", guests.inside),
    ...guestGroup("stopped", guests.stopped),
  ];
}

export function countNeeds(groups: readonly PeopleGroup[]): number {
  return groups
    .flatMap(({ rows }) => rows)
    .filter((row) =>
      row.type === "guest"
        ? row.guest.mayLetIn
        : row.type === "ai" && row.trouble !== null && needsPerson(row.trouble),
    ).length;
}

export function findPeopleRow(
  groups: readonly PeopleGroup[],
  itemId: string,
): PeopleRow | undefined {
  return groups
    .flatMap(({ rows }) => rows)
    .find((row) => row.itemId === itemId);
}
