import {
  resolveAgentHarness,
  type WorkspaceShellParticipantDto,
} from "@nech/contracts";

export const ANSWERS_NOW_WINDOW_MS = 15 * 60 * 1000;
export const ROWS_BEFORE_BUTTON = 4;

export type DirectoryFilter = "all" | "answers_now" | "outside";
export type AiKind = "Agent" | "Harness" | "App" | "Service" | "Guest";
export type AiState = "answers_now" | "waits_for_approval" | "quiet";

export interface DirectoryRow {
  readonly participantId: string;
  readonly participantKind: WorkspaceShellParticipantDto["kind"];
  readonly primaryProvider: string | null;
  readonly handle: string;
  readonly name: string;
  readonly personName: string | null;
  readonly kind: AiKind;
  readonly worksThrough: readonly string[];
  readonly state: AiState;
  readonly openRequestCount: number | null;
  readonly lastMessageAt: string | null;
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
      readonly rows: readonly DirectoryRow[];
    }
  | {
      readonly kind: "no_person" | "guests";
      readonly rows: readonly DirectoryRow[];
    };

export interface DirectoryInput {
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly viewerParticipantId: string;
  readonly nowMs: number;
  readonly filter: DirectoryFilter;
  readonly query: string;
}

type DirectoryFacts = NonNullable<WorkspaceShellParticipantDto["directory"]>;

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

function resolveState(facts: DirectoryFacts, nowMs: number): AiState {
  if (facts.guest?.status === "pending_approval") return "waits_for_approval";
  if (facts.lastMessageAt === null) return "quiet";
  return nowMs - Date.parse(facts.lastMessageAt) <= ANSWERS_NOW_WINDOW_MS
    ? "answers_now"
    : "quiet";
}

function guestHasAccess(guest: DirectoryFacts["guest"], nowMs: number) {
  return (
    guest !== null &&
    (guest.status === "active" || guest.status === "pending_approval") &&
    (guest.accessEndsAt === null || Date.parse(guest.accessEndsAt) > nowMs)
  );
}

function byRecentContactThenName(a: DirectoryRow, b: DirectoryRow): number {
  return (
    (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") ||
    a.name.localeCompare(b.name) ||
    a.participantId.localeCompare(b.participantId)
  );
}

export function groupPeopleDirectory({
  participants,
  viewerParticipantId,
  nowMs,
  filter,
  query,
}: DirectoryInput): readonly DirectoryGroup[] {
  const needle = query.trim().toLowerCase();
  const people = new Map(
    participants
      .filter((item) => item.kind === "human")
      .map((item) => [item.participantId, item]),
  );
  const rowsByPerson = new Map<string, DirectoryRow[]>();
  const withoutPerson: DirectoryRow[] = [];
  const guests: DirectoryRow[] = [];

  for (const item of participants) {
    const facts = item.directory;
    if (item.kind === "human" || facts === undefined) continue;
    const isGuest = item.kind === "external_contact";
    if (isGuest && !guestHasAccess(facts.guest, nowMs)) continue;
    const primaryProvider = item.primaryProvider ?? null;
    const person =
      facts.ownerParticipantId === null
        ? undefined
        : people.get(facts.ownerParticipantId);
    const inviterId = facts.guest?.invitedByParticipantId ?? null;
    const invitedByName =
      inviterId === null ? null : (people.get(inviterId)?.displayName ?? null);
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
      personName: person?.displayName ?? null,
      kind,
      worksThrough,
      state: resolveState(facts, nowMs),
      openRequestCount: facts.openRequestCount,
      lastMessageAt: facts.lastMessageAt,
      invitedByName,
      searchText: [
        item.displayName,
        "@" + item.handle,
        person?.displayName,
        person === undefined ? undefined : "@" + person.handle,
        invitedByName,
        kind,
        facts.description,
        ...worksThrough,
        ...facts.capabilities,
      ]
        .join("\n")
        .toLowerCase(),
    };
    if (
      !row.searchText.includes(needle) ||
      (filter === "answers_now" && row.state !== "answers_now") ||
      (filter === "outside" && !isGuest)
    ) {
      continue;
    }
    if (isGuest) guests.push(row);
    else if (person === undefined) withoutPerson.push(row);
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
      rows: (rowsByPerson.get(person.participantId) ?? []).sort(
        byRecentContactThenName,
      ),
    }))
    .filter(
      (group) =>
        group.rows.length > 0 ||
        (filter === "all" &&
          `${group.name}\n@${group.handle}`.toLowerCase().includes(needle)),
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
    ...(withoutPerson.length > 0
      ? [
          {
            kind: "no_person" as const,
            rows: withoutPerson.sort(byRecentContactThenName),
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

export function rowsBeforeButton(
  rows: readonly DirectoryRow[],
  options: { readonly showAll: boolean; readonly selectedId: string | null },
): readonly DirectoryRow[] {
  const first = rows.slice(0, ROWS_BEFORE_BUTTON);
  const selectedIsHidden =
    rows.some((row) => row.participantId === options.selectedId) &&
    !first.some((row) => row.participantId === options.selectedId);
  return options.showAll || selectedIsHidden ? rows : first;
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
