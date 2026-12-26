import { describe, expect, test } from "bun:test";
import type { WorkspaceShellParticipantDto } from "@nech/contracts";
import type { GuestRow, GuestState } from "../src/lib/guest-rows";
import {
  NO_PEOPLE_FILTERS,
  type PeopleFilters,
} from "../src/lib/people-address";
import {
  buildPeopleList,
  countNeeds,
  findPeopleRow,
} from "../src/lib/people-list";

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();

const participant = (
  id: string,
  kind: "human" | "agent" | "service",
  over: Partial<NonNullable<WorkspaceShellParticipantDto["directory"]>> = {},
): WorkspaceShellParticipantDto => ({
  participantId: id,
  handle: id.toLowerCase(),
  displayName: id,
  kind,
  role: "member",
  primaryProvider: null,
  directory: {
    ownerParticipantId: null,
    ownerDisplayName: null,
    description: null,
    capabilities: [],
    knowledgeDomains: [],
    providers: [],
    lastMessageAt: null,
    openRequestCount: 0,
    guest: null,
    ...over,
  },
});

const guest = (
  id: string,
  state: GuestState,
  over: Partial<GuestRow> = {},
): GuestRow => ({
  participantId: id,
  contact: null,
  name: id,
  handle: id.toLowerCase(),
  state,
  mayLetIn: state === "waits",
  address: null,
  isAddressKnown: false,
  isInvitedByViewer: false,
  place: null,
  endsAt: null,
  invitedByName: null,
  lastMessageAt: null,
  ...over,
});

const of = (owner: string) => ({
  ownerParticipantId: owner,
  ownerDisplayName: owner,
});
const PARTICIPANTS = [
  participant("Alice", "human", { knowledgeDomains: ["contracts"] }),
  participant("Bob", "human", { knowledgeDomains: ["prices"] }),
  participant("Claude", "agent", {
    ...of("Alice"),
    lastMessageAt: minutesAgo(4),
  }),
  participant("Codex", "agent", {
    ...of("Bob"),
    knowledgeDomains: ["orders"],
    lastMessageAt: minutesAgo(60),
  }),
  participant("Shop", "service"),
];
const GUESTS = {
  waiting: [guest("Harbour", "waits")],
  inside: [
    guest("Acme", "in", {
      place: "#acme-order",
      lastMessageAt: minutesAgo(2),
      invitedByName: "Alice",
      isInvitedByViewer: true,
    }),
  ],
  stopped: [guest("Old", "ended")],
};

const build = (filters: Partial<PeopleFilters> = {}) =>
  buildPeopleList({
    participants: PARTICIPANTS,
    viewerParticipantId: "Alice",
    nowMs: NOW,
    filters: { ...NO_PEOPLE_FILTERS, ...filters },
    guests: GUESTS,
    trouble: new Map([
      ["Claude", { kind: "access_ended", text: "connect it again" }],
      ["Codex", { kind: "stopped", text: "no access" }],
    ]),
    tasks: new Map([["Codex", { count: 2, first: null }]]),
  });
const outline = (filters: Partial<PeopleFilters> = {}) =>
  build(filters).map(({ kind, rows }) => [
    kind,
    ...rows.map(({ itemId }) => itemId),
  ]);

describe("the list of People and AI", () => {
  test("[control:people-list-order] a guest who waits stands first, then the viewer, and each person, AI and guest has one row", () => {
    expect(outline()).toEqual([
      ["waiting", "Harbour"],
      ["person", "Alice", "Claude"],
      ["person", "Bob", "Codex"],
      ["no_person", "Shop"],
      ["guests", "Acme"],
      ["stopped", "Old"],
    ]);
    const ids = build().flatMap(({ rows }) => rows.map(({ itemId }) => itemId));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("[control:people-list-filters] each choice keeps only what it names", () => {
    expect(outline({ show: "yours" })).toEqual([["person", "Alice", "Claude"]]);
    expect(outline({ show: "guests" })).toEqual([
      ["waiting", "Harbour"],
      ["guests", "Acme"],
      ["stopped", "Old"],
    ]);
    expect(outline({ only: "needs_you" })).toEqual([
      ["waiting", "Harbour"],
      ["person", "Alice", "Claude"],
    ]);
    expect(outline({ only: "recent" })).toEqual([
      ["person", "Alice", "Claude"],
      ["guests", "Acme"],
    ]);
  });

  test("[control:people-list-needs] an access that its person stopped needs nobody, and an AI with no row counts for nothing", () => {
    expect(countNeeds(build())).toBe(2);
    expect(countNeeds(build({ show: "yours" }))).toBe(1);
    const withRemovedAi = buildPeopleList({
      participants: PARTICIPANTS,
      viewerParticipantId: "Alice",
      nowMs: NOW,
      filters: NO_PEOPLE_FILTERS,
      guests: { waiting: [], inside: [], stopped: [] },
      trouble: new Map([
        ["Removed", { kind: "access_ended", text: "connect it again" }],
      ]),
      tasks: new Map(),
    });
    expect(countNeeds(withRemovedAi)).toBe(0);
  });

  test("[control:people-list-search] a topic finds the person or the AI that knows it, and a chat finds its guest", () => {
    expect(outline({ about: "prices" })).toEqual([["person", "Bob"]]);
    expect(outline({ about: "Orders" })).toEqual([["person", "Bob", "Codex"]]);
    expect(outline({ about: "#acme" })).toEqual([["guests", "Acme"]]);
    expect(outline({ about: "alice" })).toEqual([
      ["person", "Alice", "Claude"],
      ["guests", "Acme"],
    ]);
    expect(outline({ about: "nobody knows this" })).toEqual([]);
  });

  test("[control:people-list-facts] the row of an AI carries its trouble and its tasks", () => {
    expect(findPeopleRow(build(), "Claude")).toMatchObject({
      trouble: { text: "connect it again" },
      tasks: null,
    });
    expect(findPeopleRow(build(), "Codex")).toMatchObject({
      trouble: { text: "no access" },
      tasks: { count: 2 },
    });
    expect(findPeopleRow(build(), "Nobody")).toBeUndefined();
  });
});
