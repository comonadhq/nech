import { describe, expect, test } from "bun:test";
import type {
  WorkspaceShellChannelDto,
  WorkspaceShellDirectMessageDto,
} from "@nech/contracts";
import {
  countForYou,
  describeForYou,
  describeNews,
  growOrder,
  keepOrder,
  listChannelRows,
  listDirectRows,
  selectTalks,
  type ChatRow,
} from "../src/lib/chats-model";

const ALICE = {
  participantId: "alice",
  displayName: "Alice",
  handle: "alice",
  kind: "human",
} as const;

const channel = (
  slug: string,
  unreadCount = 0,
  unreadMentionCount = 0,
  more: Partial<WorkspaceShellChannelDto> = {},
): WorkspaceShellChannelDto => ({
  groupPath: null,
  conversationId: `channel-${slug}`,
  slug,
  name: slug,
  purpose: "",
  kind: "public_channel",
  archivedAt: null,
  instructionVersion: 0,
  lastReadSequence: "0",
  lastSequence: "0",
  unreadCount,
  unreadMentionCount,
  viewerRole: "member",
  ...more,
});

const direct = (
  handle: string,
  displayName: string,
  unreadCount = 0,
  unreadMentionCount = 0,
): WorkspaceShellDirectMessageDto => ({
  conversationId: `dm-${handle}`,
  kind: "dm",
  lastReadSequence: "0",
  lastSequence: "0",
  unreadCount,
  unreadMentionCount,
  participants: [
    ALICE,
    { participantId: handle, displayName, handle, kind: "agent" },
  ],
});

const viewOf = (
  channels: readonly WorkspaceShellChannelDto[],
  directMessages: readonly WorkspaceShellDirectMessageDto[],
) => ({
  workspace: { id: "w", slug: "acme", name: "Acme" },
  viewer: {
    ...ALICE,
    role: "member" as const,
    canCreateChannel: true,
    canCreateDm: true,
    canManageWorkspace: false,
    canSend: true,
    capabilities: [],
    description: null,
    knowledgeDomains: [],
    profileRevision: 1,
  },
  channels,
  directMessages,
  participants: [],
});

const row = (itemId: string, forYou = 0, others = 0): ChatRow => ({
  itemId,
  sign: "channel",
  name: itemId,
  href: `/w/acme/channels/${itemId}`,
  isArchived: false,
  forYou,
  others,
});

const ids = (rows: readonly ChatRow[]) => rows.map(({ itemId }) => itemId);

describe("the number on the tab Chats", () => {
  test("counts a mention in a direct message one time, and also a mention in an archived channel", () => {
    const view = viewOf(
      [
        channel("office", 8, 2),
        channel("old", 1, 1, { archivedAt: "2026-12-01T00:00:00.000Z" }),
        channel("money", 5),
      ],
      [direct("bob", "Bob", 3, 1), direct("maya", "Maya")],
    );
    expect(countForYou(view)).toEqual({ mentions: 3, directMessages: 3 });
    expect(
      listChannelRows(view).map(({ forYou, others }) => [forYou, others]),
    ).toEqual([
      [2, 6],
      [1, 0],
      [0, 5],
    ]);
    expect(
      listDirectRows(view).map(({ forYou, others }) => [forYou, others]),
    ).toEqual([
      [3, 0],
      [0, 0],
    ]);
  });

  test("[control:chats-sum] is the sum of the black badges for each mix of chats", () => {
    const amounts = [0, 1, 2, 120];
    for (const inOffice of amounts)
      for (const inMoney of amounts)
        for (const fromBob of amounts)
          for (const fromMaya of amounts) {
            const view = viewOf(
              [
                channel("office", inOffice + 3, inOffice),
                channel("money", inMoney, inMoney),
              ],
              [
                direct("bob", "Bob", fromBob, Math.min(1, fromBob)),
                direct("maya", "Maya", fromMaya),
              ],
            );
            const { mentions, directMessages } = countForYou(view);
            const badges = [...listChannelRows(view), ...listDirectRows(view)];
            expect(mentions + directMessages).toBe(
              badges.reduce((sum, { forYou }) => sum + forYou, 0),
            );
            expect(mentions + directMessages).toBe(
              inOffice + inMoney + fromBob + fromMaya,
            );
          }
  });

  test.each([
    [0, 0, ""],
    [1, 0, "1 mention"],
    [0, 1, "1 new direct message"],
    [2, 2, "2 mentions and 2 new direct messages"],
    [120, 5, "120 mentions and 5 new direct messages"],
  ])(
    "a screen reader hears what %i and %i are",
    (mentions, directMessages, words) => {
      expect(describeForYou({ mentions, directMessages })).toBe(words);
    },
  );
});

describe("a row of Chats", () => {
  test.each([
    ["channel", 0, 0, ""],
    ["channel", 2, 6, "2 mentions and 6 new messages"],
    ["private_channel", 0, 1, "1 new message"],
    ["direct", 1, 0, "1 new message"],
    ["group", 4, 0, "4 new messages"],
  ] as const)(
    "a %s with %i for the person and %i others says it in words",
    (sign, forYou, others, words) => {
      expect(describeNews({ ...row("x", forYou, others), sign })).toBe(words);
    },
  );

  test("two AIs with one name show their handles, and a different one does not", () => {
    const view = viewOf(
      [],
      [
        direct("claude", "Claude"),
        direct("claude-of-bob", "Claude"),
        direct("codex", "Codex"),
      ],
    );
    expect(listDirectRows(view).map(({ name }) => name)).toEqual([
      "Claude (@claude)",
      "Claude (@claude-of-bob)",
      "Codex",
    ]);
  });
});

describe("the order of Chats", () => {
  test("a new message moves no row, a new chat comes last, and a chat that is gone leaves", () => {
    const order = growOrder([], [row("a"), row("b"), row("c")]);
    expect(ids(keepOrder(order, [row("c", 1), row("a"), row("b")]))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(
      ids(keepOrder(order, [row("new", 1), row("c"), row("a"), row("b")])),
    ).toEqual(["a", "b", "c", "new"]);
    expect(ids(keepOrder(order, [row("c"), row("a")]))).toEqual(["a", "c"]);
  });

  test("a message in a talk that is not in the list takes no other talk away", () => {
    const talk = (place: number, minute: number) => ({
      conversationId: `talk-${place}`,
      accessScope: "agent_owner" as const,
      kind: "dm" as const,
      name: null,
      slug: null,
      purpose: null,
      archivedAt: null,
      createdAt: "2026-12-26T08:00:00.000Z",
      updatedAt: "2026-12-26T08:00:00.000Z",
      lastMessageAt: new Date(Date.UTC(2026, 11, 26, 9, minute)).toISOString(),
      latestMessagePreview: null,
      lastSequence: "1",
      ownedAgentParticipantIds: [],
      workspaceId: "w",
      members: [],
    });
    const before = Array.from({ length: 16 }, (_, n) => talk(n, 40 - n));
    const first = selectTalks([], before).map(
      ({ conversationId }) => conversationId,
    );
    expect(first).toEqual(Array.from({ length: 15 }, (_, n) => `talk-${n}`));
    const after = [...before.slice(0, 15), talk(15, 59)];
    expect(
      selectTalks(first, after)
        .map(({ conversationId }) => conversationId)
        .toSorted(),
    ).toEqual([...first, "talk-15"].toSorted());
  });

  test("[control:chats-order] each step of new, gone and moved chats keeps the places of the known rows", () => {
    const all = ["a", "b", "c", "d"];
    const subsets = Array.from({ length: 16 }, (_, bits) =>
      all.filter((_, place) => (bits >> place) % 2 === 1),
    );
    for (const first of subsets)
      for (const second of subsets)
        for (const third of subsets) {
          let order: readonly string[] = [];
          let before: readonly string[] = [];
          for (const latest of [first, second.toReversed(), third]) {
            const rows = latest.map((itemId) => row(itemId));
            order = growOrder(order, rows);
            const shown = ids(keepOrder(order, rows));
            expect(shown.toSorted()).toEqual(latest.toSorted());
            expect(shown.filter((itemId) => before.includes(itemId))).toEqual(
              before.filter((itemId) => shown.includes(itemId)),
            );
            before = shown;
          }
        }
  });
});
