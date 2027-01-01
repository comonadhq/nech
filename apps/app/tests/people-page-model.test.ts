import { describe, expect, test } from "bun:test";
import type {
  ConnectionSummaryDto,
  DeliverySummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { groupTasksByHolder } from "../src/lib/ai-tasks";
import { findAiTrouble } from "../src/lib/ai-trouble";
import type { ContactRow } from "../src/lib/contacts-model";
import {
  describeAddress,
  groupGuests,
  nameChatForViewer,
  nameGuestRights,
  nameInviter,
} from "../src/lib/guest-rows";
import {
  buildPeopleHref,
  NO_PEOPLE_FILTERS,
  readPeopleAddress,
  writePeopleAddress,
} from "../src/lib/people-address";
import { groupPeopleDirectory } from "../src/lib/people-directory-model";
import type { WorkPageDto, WorkRowDto } from "../src/lib/work-words";
import type { WorkspaceShellView } from "../src/lib/workspace-shell-model";

const NOW = Date.parse("2026-12-26T09:00:00.000Z");
const id = (part: number) =>
  `30000000-0000-4000-8000-${String(part).padStart(12, "0")}`;
const [ALICE, BOB, CLAUDE, CODEX, SHOP, GUEST, OTHER_GUEST] = [
  id(1),
  id(2),
  id(3),
  id(4),
  id(5),
  id(6),
  id(7),
];
const [OFFICE, WAGES] = [id(20), id(21)];

describe("the address of People and AI", () => {
  test("[control:people-address] an old link to one person still opens it, and unknown words change nothing", () => {
    expect(readPeopleAddress({ participantId: ALICE.toUpperCase() })).toEqual({
      ...NO_PEOPLE_FILTERS,
      open: { kind: "participant", participantId: ALICE },
    });
    expect(
      readPeopleAddress({ participantId: "me", show: "all", only: "x" }),
    ).toEqual({ ...NO_PEOPLE_FILTERS, open: null });
  });

  test("[control:people-address-round-trip] each choice comes back from the address that it wrote", () => {
    const address = {
      open: { kind: "links" },
      show: "guests",
      only: "needs_you",
      about: "late invoices",
    } as const;
    expect(readPeopleAddress(writePeopleAddress(address))).toEqual(address);
    expect(buildPeopleHref("northwind", { show: "guests" })).toBe(
      "/w/northwind/agents?show=guests",
    );
    expect(buildPeopleHref("northwind", {})).toBe("/w/northwind/agents");
  });
});

function connection(
  part: number,
  over: Partial<ConnectionSummaryDto> = {},
): ConnectionSummaryDto {
  return {
    connectionId: id(part),
    workspaceId: id(90),
    participantId: CLAUDE,
    participantDisplayName: "Claude",
    participantKind: "agent",
    ownerParticipantId: ALICE,
    contactId: null,
    payloadMode: "pointer",
    transport: "mcp",
    provider: "claude",
    status: "active",
    destinationUrl: null,
    revokedAt: null,
    revokeReason: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    activeInboundSecretCount: 0,
    activeOutboundSecretCount: 0,
    ...over,
  };
}

const notSent = (part: number, connectionPart: number): DeliverySummaryDto => ({
  id: id(part),
  connectionId: id(connectionPart),
  recipientParticipantId: SHOP,
  outboxId: id(91),
  messageId: id(92),
  conversationId: OFFICE,
  status: "dead_letter",
  attempts: 8,
  redriveGeneration: 0,
  nextAttemptAt: "2026-12-26T08:00:00.000Z",
  expiresAt: "2026-12-27T08:00:00.000Z",
  lastFailureCode: null,
  deadLetterReason: null,
  createdAt: "2026-12-26T08:00:00.000Z",
  updatedAt: "2026-12-26T08:00:00.000Z",
});

describe("what goes wrong with an AI", () => {
  const alice = { participantId: ALICE, role: "member" } as const;
  const admin = { participantId: BOB, role: "admin" } as const;
  const find = (
    viewer: typeof alice | typeof admin,
    connections: readonly ConnectionSummaryDto[],
    items: readonly DeliverySummaryDto[] = [],
    hasMore = false,
  ) =>
    Object.fromEntries(
      [
        ...findAiTrouble({ viewer, connections, failed: { items, hasMore } }),
      ].map(([key, { text }]) => [key, text]),
    );

  test("[control:people-trouble] an AI has trouble only when no connection of it works", () => {
    const stopped = connection(30, { status: "revoked" });
    const newOwner = connection(31, { revokeReason: "agent_owner_changed" });
    expect(find(alice, [stopped])).toEqual({ [CLAUDE]: "no access" });
    expect(find(alice, [stopped, connection(32)])).toEqual({});
    expect(find(alice, [newOwner])).toEqual({
      [CLAUDE]: "connect it again",
    });
    expect(find(alice, [newOwner, connection(32)])).toEqual({});
  });

  test("[control:people-trouble-who-sees] only the person who can repair it sees the trouble", () => {
    const stopped = connection(30, { status: "revoked" });
    const shop = connection(33, {
      participantId: SHOP,
      participantKind: "service",
      ownerParticipantId: null,
      transport: "webhook",
    });
    const failed = [notSent(40, 33), notSent(41, 33)];
    expect(find(admin, [stopped, shop], failed)).toEqual({
      [SHOP]: "2 wake-ups failed",
    });
    expect(find(admin, [shop], failed, true)).toEqual({
      [SHOP]: "2+ wake-ups failed",
    });
    expect(find(alice, [shop], failed)).toEqual({});
  });
});

describe("what an AI works on", () => {
  const row = (part: number, holder: string, title: string): WorkRowDto => ({
    ...ROW,
    itemId: id(part),
    title,
    holder: { ...HOLDER, participantId: holder },
  });
  const HOLDER = {
    participantId: CLAUDE,
    displayName: "Claude",
    kind: "agent",
    primaryProvider: "claude",
    ownerParticipantId: ALICE,
    ownerDisplayName: "Alice Morgan",
  } as const;
  const ROW: WorkRowDto = {
    kind: "request",
    itemId: id(50),
    title: "",
    group: "in_progress",
    status: "accepted",
    starter: { ...HOLDER, participantId: ALICE },
    holder: HOLDER,
    conversation: {
      conversationId: OFFICE,
      kind: "public_channel",
      channelSlug: "office",
      channelName: "Office",
      archived: false,
    },
    goneSide: null,
    line: null,
    nextAction: null,
    request: null,
    waitsForParticipantId: null,
    changedAt: "2026-12-26T08:00:00.000Z",
  };

  test("[control:people-works-on] a task that needs a person comes first, and the number is the complete one", () => {
    const groups: WorkPageDto["groups"] = [
      { group: "in_progress", count: 2, rows: [row(51, CLAUDE, "Trip")] },
      { group: "needs_you", count: 1, rows: [row(52, CLAUDE, "Invoices")] },
      { group: "finished", count: 1, rows: [row(53, CODEX, "Old")] },
    ];
    const tasks = groupTasksByHolder({
      groups,
      openCounts: {
        holders: [
          { id: CLAUDE, count: 3 },
          { id: SHOP, count: 1 },
        ],
        starters: [],
        conversations: [],
        kinds: { request: 4, handoff: 0 },
      },
    });
    expect(tasks.get(CLAUDE)?.first?.title).toBe("Invoices");
    expect(tasks.get(CLAUDE)?.count).toBe(3);
    expect(tasks.get(SHOP)).toEqual({ count: 1, first: null });
    expect(tasks.has(CODEX)).toBe(false);
  });
});

const channel = (
  conversationId: string,
  slug: string,
  viewerRole: "owner" | "member",
): WorkspaceShellView["channels"][number] => ({
  groupPath: null,
  conversationId,
  slug,
  name: slug,
  purpose: "",
  kind: "private_channel",
  viewerRole,
  archivedAt: null,
  unreadCount: 0,
  unreadMentionCount: 0,
  instructionVersion: 0,
  lastSequence: "0",
  lastReadSequence: "0",
});

function shell(over: Partial<WorkspaceShellView>): WorkspaceShellView {
  return {
    ...EMPTY_SHELL,
    ...over,
  };
}
const EMPTY_SHELL: WorkspaceShellView = {
  workspace: { id: id(90), slug: "northwind", name: "Northwind Studio" },
  viewer: {
    participantId: ALICE,
    handle: "alice",
    displayName: "Alice Morgan",
    kind: "human",
    role: "member",
    canManageWorkspace: false,
    canCreateChannel: true,
    canCreateDm: true,
    canSend: true,
    capabilities: [],
    description: null,
    knowledgeDomains: [],
    profileRevision: 1,
  },
  channels: [],
  discoverableChannels: [],
  directMessages: [],
  participants: [],
  activeChannel: null,
  activeConversation: null,
  messages: [],
  nextBeforeSequence: null,
  memberships: [],
};

const contact = (over: Partial<ContactRow> = {}): ContactRow => ({
  id: id(60),
  participantId: GUEST,
  conversationId: WAGES,
  scopes: ["messages:read"],
  createdAt: "2026-12-20T09:00:00.000Z",
  status: "active",
  historyMode: "authorised",
  pinnedThreadRootId: null,
  hardExpiresAt: null,
  domain: null,
  domainStatus: "unverified",
  handle: "acme",
  displayName: "Acme purchasing",
  canReplaceCredential: true,
  ...over,
});

describe("the guests", () => {
  const admin = shell({
    viewer: { ...EMPTY_SHELL.viewer, role: "admin", canManageWorkspace: true },
    channels: [channel(OFFICE, "office", "member")],
  });
  const manager = shell({ channels: [channel(WAGES, "wages", "owner")] });
  const group = (view: WorkspaceShellView, contacts: readonly ContactRow[]) =>
    groupGuests({ view, contacts, directory: [], nowMs: NOW });

  test("[control:people-private-chat] the name of a private channel shows only to a person who is in it", () => {
    const inside = (view: WorkspaceShellView, over: Partial<ContactRow> = {}) =>
      group(view, [contact(over)]).inside[0]?.place;
    expect(inside(manager)).toBe("#wages");
    expect(inside(admin)).toBe("a private channel");
    expect(inside(admin, { historyMode: "thread_only" })).toBe(
      "one thread in a private channel",
    );
    expect(nameChatForViewer(admin, WAGES)).not.toContain("wages");
    expect(JSON.stringify(group(admin, [contact()]))).not.toContain("wages");
  });

  test("[control:people-guest-managed-only] a stored guest of a channel that the person does not manage shows no company, no right and no end", () => {
    const [known] = groupPeopleDirectory({
      participants: [
        {
          participantId: GUEST,
          handle: "acme",
          displayName: "Acme purchasing",
          kind: "external_contact",
          role: "contact",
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
            guest: {
              status: "active",
              invitedByParticipantId: BOB,
              invitedByDisplayName: "Bob Chen",
              accessEndsAt: null,
            },
          },
        },
      ],
      viewerParticipantId: ALICE,
      nowMs: NOW,
    }).flatMap(({ rows }) => rows);
    const show = (view: WorkspaceShellView, conversationId: string | null) =>
      groupGuests({
        view,
        contacts: [
          contact({
            conversationId,
            domain: "acme.example",
            hardExpiresAt: "2026-12-28T17:55:00.000Z",
          }),
        ],
        directory: known === undefined ? [] : [known],
        nowMs: NOW,
      }).inside.map(({ contact: record, address, place, endsAt }) => ({
        hasRecord: record !== null,
        address,
        place,
        endsAt,
      }));
    const nothing = {
      hasRecord: false,
      address: null,
      place: null,
      endsAt: null,
    };
    expect(show(manager, OFFICE)).toEqual([nothing]);
    expect(show(manager, null)).toEqual([nothing]);
    expect(show(manager, WAGES)[0]?.address).toBe(
      "says acme.example, not checked",
    );
    expect(show(admin, null)[0]?.hasRecord).toBe(true);
  });

  test("[control:people-guest-rights-name] each change of the role or of the managed channels has a different name, and the order of the channels has not", () => {
    const [office, wages] = [
      channel(OFFICE, "office", "owner"),
      channel(WAGES, "wages", "owner"),
    ];
    const name = (over: Partial<WorkspaceShellView>) =>
      nameGuestRights(shell(over));
    expect(name({ channels: [office, wages] })).toBe(
      name({ channels: [{ ...wages, unreadCount: 3 }, office] }),
    );
    const names = [
      name({}),
      name({ channels: [office] }),
      name({ channels: [office, wages] }),
      name({ channels: [{ ...office, archivedAt: "2026-12-25T09:00:00Z" }] }),
      name({ viewer: admin.viewer, channels: [office] }),
    ];
    expect(new Set(names).size).toBe(names.length);
  });

  test("[control:people-guest-waits] a guest who waits stands first only for a person who can let it in", () => {
    const waiting = contact({ status: "pending_approval" });
    expect(
      group(manager, [waiting]).waiting.map(({ mayLetIn }) => mayLetIn),
    ).toEqual([true]);
    const forAdmin = group(admin, [waiting]);
    expect(forAdmin.waiting).toEqual([]);
    expect(forAdmin.inside.map(({ state }) => state)).toEqual(["waits"]);
  });

  test("[control:people-guest-archived] nobody can let a guest into an archived channel, so the guest needs no decision", () => {
    const archived = shell({
      channels: [
        {
          ...channel(WAGES, "wages", "owner"),
          archivedAt: "2026-12-25T09:00:00.000Z",
        },
      ],
    });
    const groups = group(archived, [contact({ status: "pending_approval" })]);
    expect(groups.waiting).toEqual([]);
    expect(groups.inside.map(({ state }) => state)).toEqual(["waits"]);
  });

  test("[control:people-guest-once] each guest has one row, and a guest whose time is over cannot be let in", () => {
    const participants: readonly WorkspaceShellParticipantDto[] = [
      GUEST,
      OTHER_GUEST,
    ].map((participantId) => ({
      participantId,
      handle: participantId === GUEST ? "acme" : "lind",
      displayName: participantId === GUEST ? "Acme purchasing" : "Lind orders",
      kind: "external_contact",
      role: "contact",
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
        guest: {
          status: "active",
          invitedByParticipantId: BOB,
          invitedByDisplayName: "Bob Chen",
          accessEndsAt: null,
        },
      },
    }));
    const directory = groupPeopleDirectory({
      participants,
      viewerParticipantId: ALICE,
      nowMs: NOW,
    }).flatMap(({ rows }) => rows);
    const groups = groupGuests({
      view: manager,
      contacts: [
        contact(),
        contact({
          id: id(61),
          participantId: id(8),
          displayName: "Late",
          status: "pending_approval",
          hardExpiresAt: "2026-12-26T08:59:59.000Z",
        }),
        contact({
          id: id(62),
          participantId: id(9),
          displayName: "Barred",
          status: "blocked",
        }),
      ],
      directory,
      nowMs: NOW,
    });
    expect(groups.waiting).toEqual([]);
    expect(
      groups.inside.map(({ name, invitedByName, contact: record }) => [
        name,
        invitedByName,
        record !== null,
      ]),
    ).toEqual([
      ["Acme purchasing", "Bob Chen", true],
      ["Lind orders", "Bob Chen", false],
    ]);
    expect(groups.stopped.map(({ name, state }) => [name, state])).toEqual([
      ["Barred", "blocked"],
      ["Late", "ended"],
    ]);
  });

  test("[control:people-guest-inviter] a person reads that they invited the guest themselves", () => {
    const [row] = groupPeopleDirectory({
      participants: [
        {
          participantId: GUEST,
          handle: "acme",
          displayName: "Acme purchasing",
          kind: "external_contact",
          role: "contact",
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
            guest: {
              status: "active",
              invitedByParticipantId: ALICE,
              invitedByDisplayName: "Alice Morgan",
              accessEndsAt: null,
            },
          },
        },
      ],
      viewerParticipantId: ALICE,
      nowMs: NOW,
    }).flatMap(({ rows }) => rows);
    const inviterFor = (participantId: string) =>
      groupGuests({
        view: shell({ viewer: { ...EMPTY_SHELL.viewer, participantId } }),
        contacts: [],
        directory: row === undefined ? [] : [row],
        nowMs: NOW,
      }).inside.map(nameInviter);
    expect(inviterFor(ALICE)).toEqual(["you"]);
    expect(inviterFor(BOB)).toEqual(["Alice Morgan"]);
    expect(row?.invitedByName).toBe("Alice Morgan");
  });

  test("[control:people-guest-address] an address counts as checked only after Nech checked it", () => {
    const say = (
      domain: string | null,
      domainStatus: ContactRow["domainStatus"],
    ) => describeAddress({ domain, domainStatus });
    expect(say("acme.example", "verified")).toBe("acme.example, checked");
    expect(say("acme.example", "pending")).toBe(
      "says acme.example, not checked",
    );
    expect(say(null, "unverified")).toBe("company not known");
  });
});
