import { test, expect } from "bun:test";
import { Schema } from "effect";
import { QuietWindowSchema, decideWake, TOP_POLICY } from "@nech/domain";
import * as m from "../src/lib/governance-model";
const target = { scope: "workspace" } as const;
const draft = {
  kind: "editing",
  baseVersion: 0,
  rules: { paused: true, maxHopDepth: 3 },
  quiet: { kind: "window", start: "22:00", end: "06:00" },
} as const;
function input(state: m.PolicyDraftState) {
  const result = m.toSetPolicyInput(state, target);
  if (!result.ok) throw Error("Missing policy");
  return result.value;
}
test("[control:b21-web-policy-model] refresh keeps the draft and reload uses only the banner version", () => {
  for (const role of ["owner", "admin", "member"] as const)
    for (const managed of [false, true])
      for (const dm of [false, true]) {
        const viewer = {
          role,
          managedConversationIds: new Set(managed ? ["c"] : []),
          directConversationIds: new Set(dm ? ["c"] : []),
        };
        for (const t of [
          target,
          { scope: "participant", participantId: "p" },
          { scope: "channel", conversationId: "c" },
          { scope: "request", requestId: "r" },
        ] as const) {
          const allowed =
            role !== "member" ||
            (managed &&
              !dm &&
              (t.scope === "channel" || t.scope === "request"));
          expect(m.canEditPolicy(viewer, t, "c")).toBe(allowed);
          expect(
            m.openPolicyDraft(
              { kind: "viewing", serverVersion: 0 },
              viewer,
              t,
              "c",
            ).kind,
          ).toBe(allowed ? "editing" : "viewing");
        }
      }
  let successes = 0;
  function save(state: m.PolicyDraftState, server: number, expected: number) {
    const sent = input(state);
    expect(sent.expectedVersion).toBe(expected);
    const conflict = sent.expectedVersion !== server;
    if (!conflict) successes++;
    return m.onPolicySaveResult(state, conflict ? 409 : 200, server);
  }
  for (const refresh of [false, true]) {
    const authored = { ...draft, baseVersion: 1 };
    const state = refresh ? m.onPolicyRefresh(authored, 2) : authored;
    expect(state).toEqual(authored);
    expect(save(state, 2, 1)).toEqual({
      ...authored,
      kind: "conflict",
      serverVersion: 2,
    });
  }
  const banner = save(draft, 1, 0);
  expect(banner).toEqual({ ...draft, kind: "conflict", serverVersion: 1 });
  const refreshed = m.onPolicyRefresh(banner, 2);
  expect(refreshed).toEqual(banner);
  const retry = m.rebasePolicyDraft(refreshed);
  expect(retry).toEqual({ ...draft, baseVersion: 1 });
  const next = save(retry, 2, 1);
  expect(next).toEqual({
    ...draft,
    kind: "conflict",
    baseVersion: 1,
    serverVersion: 2,
  });
  expect(successes).toBe(0);
  expect(m.discardPolicyDraft(next)).toEqual({
    kind: "viewing",
    serverVersion: 2,
  });
  expect(save(m.rebasePolicyDraft(next), 2, 2).kind).toBe("viewing");
  expect(successes).toBe(1);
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
