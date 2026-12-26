import {
  resolveAgentHarness,
  topicLabel,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { NO_PEOPLE_FILTERS, type PeopleFilters } from "./people-address";

export const ANSWERS_NOW_WINDOW_MS = 15 * 60 * 1000;
export const ROWS_BEFORE_BUTTON = 4;

export type AiKind = "Agent" | "Harness" | "App" | "Service" | "Guest";
export type AiState = "answers_now" | "quiet";

export interface DirectoryRow {
  readonly participantId: string;
  readonly participantKind: WorkspaceShellParticipantDto["kind"];
  readonly primaryProvider: string | null;
  readonly handle: string;
  readonly name: string;
  readonly ownerParticipantId: string | null;
  readonly personName: string | null;
  readonly description: string | null;
  readonly topics: readonly string[];
  readonly kind: AiKind;
  readonly worksThrough: readonly string[];
  readonly state: AiState;
  readonly openRequestCount: number | null;
  readonly lastMessageAt: string | null;
  readonly invitedById: string | null;
  readonly invitedByName: string | null;
  readonly searchText: string;
}

export type DirectoryGroup =
  | {
      readonly kind: "person";
      readonly participantId: string;
      readonly name: string;
      readonly handle: string;
      readonly isViewer: boolean;
      readonly topics: readonly string[];
      readonly rows: readonly DirectoryRow[];
    }
  | {
      readonly kind: "no_active_person" | "guests";
      readonly rows: readonly DirectoryRow[];
    };

export interface DirectoryInput {
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly viewerParticipantId: string;
  readonly nowMs: number;
  readonly filters?: PeopleFilters | undefined;
  readonly needsYou?: ReadonlySet<string> | undefined;
}

function resolveAgentKind(primaryProvider: string | null): AiKind {
  switch (resolveAgentHarness(primaryProvider)?.category) {
    case "coding_cli":
    case "ide":
      return "Harness";
    case "web_assistant":
    case "desktop_app":
      return "App";
    default:
      return "Agent";
  }
}

export function isRecent(lastMessageAt: string | null, nowMs: number): boolean {
  return (
    lastMessageAt !== null &&
    nowMs - Date.parse(lastMessageAt) <= ANSWERS_NOW_WINDOW_MS
  );
}

function byRecentContactThenName(a: DirectoryRow, b: DirectoryRow): number {
  return (
    (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") ||
    a.name.localeCompare(b.name) ||
    a.participantId.localeCompare(b.participantId)
  );
}

function listTopics({
  directory,
}: WorkspaceShellParticipantDto): readonly string[] {
  return (directory?.knowledgeDomains ?? []).map(topicLabel);
}

export function groupPeopleDirectory({
  participants,
  viewerParticipantId,
  nowMs,
  filters: { show, only, about } = NO_PEOPLE_FILTERS,
  needsYou = new Set(),
}: DirectoryInput): readonly DirectoryGroup[] {
  const needle = about.trim().toLowerCase();
  const people = new Map(
    participants
      .filter((item) => item.kind === "human")
      .map((item) => [item.participantId, item]),
  );
  const rowsByPerson = new Map<string, DirectoryRow[]>();
  const withoutActivePerson: DirectoryRow[] = [];
  const guests: DirectoryRow[] = [];

  for (const item of participants) {
    const facts = item.directory;
    if (item.kind === "human" || facts === undefined) continue;
    const isGuest = item.kind === "external_contact";
    if (isGuest && facts.guest === null) continue;
    const primaryProvider = item.primaryProvider ?? null;
    const person =
      facts.ownerParticipantId === null
        ? undefined
        : people.get(facts.ownerParticipantId);
    const invitedByName = facts.guest?.invitedByDisplayName ?? null;
    const topics = listTopics(item);
    const worksThrough = [
      ...new Set(
        facts.providers.map(
          (provider) => resolveAgentHarness(provider)?.displayName ?? provider,
        ),
      ),
    ];
    const kind: AiKind = isGuest
      ? "Guest"
      : item.kind === "service"
        ? "Service"
        : resolveAgentKind(primaryProvider);
    const row: DirectoryRow = {
      participantId: item.participantId,
      participantKind: item.kind,
      primaryProvider,
      handle: item.handle,
      name: item.displayName,
      ownerParticipantId: facts.ownerParticipantId,
      personName: facts.ownerDisplayName,
      description: facts.description,
      topics,
      kind,
      worksThrough,
      state: isRecent(facts.lastMessageAt, nowMs) ? "answers_now" : "quiet",
      openRequestCount: facts.openRequestCount,
      lastMessageAt: facts.lastMessageAt,
      invitedById: facts.guest?.invitedByParticipantId ?? null,
      invitedByName,
      searchText: [
        item.displayName,
        "@" + item.handle,
        facts.ownerDisplayName,
        person === undefined ? undefined : "@" + person.handle,
        invitedByName,
        kind,
        facts.description,
        ...worksThrough,
        ...facts.capabilities,
        ...topics,
      ]
        .join("\n")
        .toLowerCase(),
    };
    if (
      !row.searchText.includes(needle) ||
      (only === "recent" && row.state !== "answers_now") ||
      (only === "needs_you" && !needsYou.has(row.participantId)) ||
      (show === "guests" && !isGuest) ||
      (show === "yours" && person?.participantId !== viewerParticipantId)
    ) {
      continue;
    }
    if (isGuest) guests.push(row);
    else if (person === undefined) withoutActivePerson.push(row);
    else {
      const rows = rowsByPerson.get(person.participantId) ?? [];
      rows.push(row);
      rowsByPerson.set(person.participantId, rows);
    }
  }

  const personGroups = [...people.values()]
    .map((person) => ({
      kind: "person" as const,
      participantId: person.participantId,
      name: person.displayName,
      handle: person.handle,
      isViewer: person.participantId === viewerParticipantId,
      topics: listTopics(person),
      rows: (rowsByPerson.get(person.participantId) ?? []).sort(
        byRecentContactThenName,
      ),
    }))
    .filter(
      (group) =>
        group.rows.length > 0 ||
        (only === null &&
          (show === null || (show === "yours" && group.isViewer)) &&
          [group.name, `@${group.handle}`, ...group.topics]
            .join("\n")
            .toLowerCase()
            .includes(needle)),
    )
    .sort(
      (a, b) =>
        Number(b.isViewer) - Number(a.isViewer) ||
        Number(b.rows.length > 0) - Number(a.rows.length > 0) ||
        a.name.localeCompare(b.name) ||
        a.participantId.localeCompare(b.participantId),
    );

  return [
    ...personGroups,
    ...(withoutActivePerson.length > 0
      ? [
          {
            kind: "no_active_person" as const,
            rows: withoutActivePerson.sort(byRecentContactThenName),
          },
        ]
      : []),
    ...(guests.length > 0
      ? [
          {
            kind: "guests" as const,
            rows: guests.sort(byRecentContactThenName),
          },
        ]
      : []),
  ];
}

export function rowsBeforeButton<Row extends { readonly itemId: string }>(
  rows: readonly Row[],
  {
    showAll,
    selectedId,
    isNeeded = () => false,
  }: {
    readonly showAll: boolean;
    readonly selectedId: string | null;
    readonly isNeeded?: (row: Row) => boolean;
  },
): readonly Row[] {
  return showAll
    ? rows
    : rows.filter(
        (row, place) =>
          place < ROWS_BEFORE_BUTTON ||
          row.itemId === selectedId ||
          isNeeded(row),
      );
}

const RELATIVE_UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

export function formatLastContact(iso: string, nowMs: number): string {
  const elapsedMs = Math.max(0, nowMs - Date.parse(iso));
  const format = new Intl.RelativeTimeFormat("en-GB", { numeric: "always" });
  for (const [unit, size] of RELATIVE_UNITS) {
    if (elapsedMs >= size) {
      return format.format(-Math.floor(elapsedMs / size), unit);
    }
  }
  return "less than a minute ago";
}
