import { test, expect } from "bun:test";
import { Schema } from "effect";
import { QuietWindowSchema, decideWake, TOP_POLICY } from "@nech/domain";
import { managedChannelIds } from "../src/lib/contacts-model";
import * as m from "../src/lib/governance-model";
const target = { scope: "workspace" } as const;
const draft = {
  kind: "editing",
  base: m.NO_POLICY,
  rules: { paused: true, maxHopDepth: 3 },
  quiet: { kind: "window", start: "22:00", end: "06:00" },
} as const;
function input(state: m.PolicyDraftState) {
  const result = m.toSetPolicyInput(state, target);
  if (!result.ok) throw Error("Missing policy");
  return result.value;
}
const byWorkspace = "Only a workspace owner or admin can change this rule.";
const byChannel =
  "Only a person who manages this channel can change this rule.";
test("[control:policy-page-editors] the page offers a Policy to the same persons as the server and names them", () => {
  const channel = (
    conversationId: string,
    kind: "public_channel" | "private_channel",
    viewerRole: "owner" | "member",
  ) => ({
    groupPath: null,
    conversationId,
    kind,
    viewerRole,
    slug: conversationId,
    name: conversationId,
    purpose: "",
    lastSequence: "0",
    lastReadSequence: "0",
    unreadCount: 0,
    unreadMentionCount: 0,
    instructionVersion: 0,
    archivedAt: null,
  });
  const channels = [
    channel("own-private", "private_channel", "owner"),
    channel("joined-private", "private_channel", "member"),
    channel("own-public", "public_channel", "owner"),
    channel("joined-public", "public_channel", "member"),
  ];
  for (const role of ["owner", "admin", "member"] as const) {
    const manages = role !== "member";
    const viewer = {
      role,
      managedConversationIds: managedChannelIds(channels, manages),
      channelIds: new Set(channels.map((c) => c.conversationId)),
    };
    const cases: readonly (readonly [
      Parameters<typeof m.canEditPolicy>[1],
      string | null,
      boolean,
      string,
    ])[] = [
      [target, "own-private", manages, byWorkspace],
      [
        { scope: "participant", participantId: "p" },
        "own-private",
        manages,
        byWorkspace,
      ],
      [{ scope: "request", requestId: "r" }, "direct", manages, byWorkspace],
      [{ scope: "request", requestId: "r" }, null, manages, byWorkspace],
      ...(
        [
          ["own-private", true],
          ["joined-private", false],
          ["own-public", true],
          ["joined-public", manages],
        ] as const
      ).flatMap(
        ([conversationId, allowed]) =>
          [
            [
              { scope: "channel", conversationId },
              conversationId,
              allowed,
              byChannel,
            ],
            [
              { scope: "request", requestId: "r" },
              conversationId,
              allowed,
              byChannel,
            ],
          ] as const,
      ),
    ];
    for (const [t, conversationId, allowed, editors] of cases) {
      const label = `${role} ${t.scope} ${conversationId}`;
      expect(m.canEditPolicy(viewer, t, conversationId), label).toBe(allowed);
      expect(m.describePolicyEditors(viewer, t, conversationId), label).toBe(
        editors,
      );
      expect(
        m.openPolicyDraft(
          { kind: "viewing", saved: m.NO_POLICY },
          viewer,
          t,
          conversationId,
        ).kind,
        label,
      ).toBe(allowed ? "editing" : "viewing");
    }
  }
});
test("[control:b21-web-policy-model] a refresh keeps the draft, a conflict keeps both forms, and Discard leads to the newest one", () => {
  const [first, second, third] = [1, 2, 3].map((version) => ({
    version,
    rules: { maxHopDepth: 10 - version },
  }));
  if (!first || !second || !third) throw Error("Expected three versions");
  const authored = { ...draft, base: first };
  expect(m.onPolicyRefresh(authored, second)).toEqual(authored);
  expect(input(authored).expectedVersion).toBe(1);
  const conflict = m.onPolicyConflict(authored, second);
  expect(conflict).toEqual({
    ...authored,
    kind: "conflict",
    newest: second,
    choices: {},
  });
  expect(m.onPolicyRefresh(conflict, third)).toEqual(conflict);
  const viewing = m.discardPolicyDraft(conflict);
  expect(viewing).toEqual({ kind: "viewing", saved: second });
  expect(m.onPolicyRefresh(viewing, first)).toEqual(viewing);
  expect(m.onPolicyRefresh(viewing, third)).toEqual({
    kind: "viewing",
    saved: third,
  });
});
test("[control:b21-web-quiet-window] UTC minutes and overnight wake boundaries", () => {
  for (let i = 0; i < 1440; i++)
    expect(m.clockToMinutes(m.minutesToClock(i))).toBe(i);
  for (const text of [
    "",
    "0:00",
    "24:00",
    "00:60",
    "-1:00",
    "12:3",
    "12:000",
    " 12:00",
    "12:00 ",
    "12.00",
  ])
    expect(m.parseUtcClock(text)).toBeUndefined();
  const equal = m.toSetPolicyInput(
    { ...draft, quiet: { ...draft.quiet, end: "22:00" } },
    target,
  );
  if (equal.ok) throw Error("Equal endpoints");
  expect(Object.keys(equal.error)).toEqual(["quietStart", "quietEnd"]);
  const w = input(draft).rules.quietWindow;
  expect(w).toEqual({ startMinute: 1320, endMinute: 360 });
  if (!Schema.is(QuietWindowSchema)(w)) throw Error("Invalid window");
  expect([
    String(m.minutesToClock(w.startMinute)),
    String(m.minutesToClock(w.endMinute)),
  ]).toEqual(["22:00", "06:00"]);
  const facts = {
    direct: true,
    mentioned: false,
    requestRole: false,
    handoffRole: false,
    knowledgeRole: false,
    approvalRole: false,
    reply: false,
    threadRoot: false,
  };
  expect(
    [1319, 1320, 0, 359, 360].map((utcMinute) =>
      decideWake({
        policy: { ...TOP_POLICY, quietWindows: [w] },
        facts,
        sender: false,
        held: false,
        rateAllowed: true,
        utcMinute,
      }),
    ),
  ).toEqual(["wake", "hold", "hold", "hold", "wake"]);
});

test("findPolicyAcrossPages follows nextCursor until the selected target policy is found and stops early", async () => {
  const selectedParticipantId = crypto.randomUUID();
  const selectedTarget = {
    scope: "participant" as const,
    participantId: selectedParticipantId,
  };
  const pageOne = Array.from({ length: 200 }, () => ({
    policyId: crypto.randomUUID(),
    target: {
      scope: "participant" as const,
      participantId: crypto.randomUUID(),
    },
    rules: {},
    version: 1,
  }));
  const targetRow = {
    policyId: crypto.randomUUID(),
    target: selectedTarget,
    rules: { paused: true },
    version: 4,
  };
  const seenCursors: (string | undefined)[] = [];
  const found = await m.findPolicyAcrossPages(
    selectedTarget,
    async (cursor) => {
      seenCursors.push(cursor);
      if (cursor === undefined)
        return { ok: true, data: { items: pageOne, nextCursor: "page-2" } };
      if (cursor === "page-2")
        return { ok: true, data: { items: [targetRow], nextCursor: "page-3" } };
      throw Error("Should stop once target policy is found");
    },
  );
  expect(seenCursors).toEqual([undefined, "page-2"]);
  if (!found.ok) throw Error("Expected policy lookup to succeed");
  expect(found.policy).toEqual(targetRow);

  const missing = await m.findPolicyAcrossPages(
    selectedTarget,
    async (cursor) => ({
      ok: true,
      data: {
        items: pageOne.slice(0, 1),
        nextCursor: cursor === undefined ? "loop" : "loop",
      },
    }),
  );
  if (!missing.ok) throw Error("Expected missing lookup to finish cleanly");
  expect(missing.policy).toBeNull();
});
