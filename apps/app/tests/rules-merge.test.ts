import { describe, expect, test } from "bun:test";
import type { PolicyLayerRulesDto } from "@nech/contracts";
import * as m from "../src/lib/governance-model";
import { mergePolicyDraft, takeOwnValue } from "../src/lib/policy-merge";

const TARGET = { scope: "workspace" } as const;
const NIGHT = { startMinute: 1320, endMinute: 360 };
const saved = (version: number, rules: PolicyLayerRulesDto) => ({
  version,
  rules,
});

function edit(
  base: m.SavedPolicy,
  change: Partial<m.PolicyForm>,
): m.PolicyDraftState {
  return {
    kind: "editing",
    base,
    ...m.formOf(base),
    clashes: [],
    ...change,
  };
}

const reload = (state: m.PolicyDraftState, newest: m.SavedPolicy) =>
  mergePolicyDraft(m.onPolicyConflict(state, newest));

function sent(state: m.PolicyDraftState) {
  const input = m.toSetPolicyInput(state, TARGET);
  if (!input.ok) throw new Error("Expected rules to send");
  const { expectedVersion, rules } = input.value;
  return { expectedVersion, rules };
}

const clashesOf = (state: m.PolicyDraftState) =>
  state.kind === "editing"
    ? state.clashes.map(({ field, mine }) => [
        field,
        m.wordsOfField(mine, field),
        m.wordsOfField(m.formOf(state.base), field),
      ])
    : null;

describe("a reload after a conflict", () => {
  test("[control:rules-merge-other] it takes the newest rules and puts only the changed rules on top", () => {
    const base = saved(1, {
      maxHopDepth: 5,
      maxWorkflowMessages: 40,
      burstPerMinute: 9,
      blockedActions: ["deploy"],
    });
    const mine = edit(base, { rules: { ...base.rules, maxHopDepth: 4 } });
    const newest = saved(2, {
      maxHopDepth: 5,
      maxWorkflowMessages: 10,
      paused: true,
      blockedActions: ["deploy", "pay"],
      quietWindows: [NIGHT],
    });
    const merged = reload(mine, newest);
    expect(clashesOf(merged)).toEqual([]);
    expect(sent(merged)).toEqual({
      expectedVersion: 2,
      rules: { ...newest.rules, maxHopDepth: 4 },
    });
  });

  test("[control:rules-merge-same] when both changed the same rule, the newest value stands until the person takes the own one", () => {
    const base = saved(1, { maxHopDepth: 5, paused: false });
    const mine = edit(base, {
      rules: { maxHopDepth: 8, paused: true },
      quiet: { kind: "window", start: "20:00", end: "06:00" },
    });
    const newest = saved(2, {
      maxHopDepth: 1,
      paused: true,
      quietWindows: [NIGHT],
    });
    const merged = reload(mine, newest);
    expect(clashesOf(merged)).toEqual([
      ["maxHopDepth", "8", "1"],
      ["quiet", "20:00 to 06:00 UTC", "22:00 to 06:00 UTC"],
    ]);
    expect(sent(merged)).toEqual({ expectedVersion: 2, rules: newest.rules });
    const taken = takeOwnValue(merged, "maxHopDepth");
    expect(clashesOf(taken)?.map(([field]) => field)).toEqual(["quiet"]);
    expect(sent(taken).rules).toEqual({ ...newest.rules, maxHopDepth: 8 });
    expect(sent(takeOwnValue(taken, "quiet")).rules).toEqual({
      maxHopDepth: 8,
      paused: true,
      quietWindow: { startMinute: 1200, endMinute: 360 },
    });
  });

  test.each([
    {
      name: "a rule that the other person removed goes away",
      base: { maxHopDepth: 5, maxWorkflowMessages: 40 },
      own: { maxHopDepth: 5, maxWorkflowMessages: 40 },
      newest: { maxHopDepth: 5 },
      goesOut: { maxHopDepth: 5 },
      clashes: [],
    },
    {
      name: "a rule that this person removed stays away",
      base: { maxHopDepth: 5, maxWorkflowMessages: 20 },
      own: { maxWorkflowMessages: 20 },
      newest: { maxHopDepth: 5, maxWorkflowMessages: 20, wakeMode: "manual" },
      goesOut: { maxWorkflowMessages: 20, wakeMode: "manual" },
      clashes: [],
    },
    {
      name: "a rule that got stricter stays strict, also when this person removed it",
      base: { maxHopDepth: 5, maxWorkflowMessages: 20 },
      own: { maxWorkflowMessages: 20 },
      newest: { maxHopDepth: 1, maxWorkflowMessages: 20 },
      goesOut: { maxHopDepth: 1, maxWorkflowMessages: 20 },
      clashes: [["maxHopDepth", "not set", "1"]],
    },
    {
      name: "the same change of both people is no question",
      base: { maxHopDepth: 5, maxWorkflowMessages: 20 },
      own: { maxHopDepth: 2, maxWorkflowMessages: 20 },
      newest: { maxHopDepth: 2, maxWorkflowMessages: 20 },
      goesOut: { maxHopDepth: 2, maxWorkflowMessages: 20 },
      clashes: [],
    },
  ] as const)("[control:rules-merge-removed] $name", (row) => {
    const base = saved(1, row.base);
    const merged = reload(edit(base, { rules: row.own }), saved(2, row.newest));
    expect(clashesOf(merged)).toEqual(row.clashes.map((one) => [...one]));
    expect(sent(merged).rules).toEqual(row.goesOut);
  });

  test("[control:rules-merge-again] a second person who saves between the reload and the press starts a new question", () => {
    const base = saved(1, { maxHopDepth: 5 });
    const once = reload(
      edit(base, { rules: { maxHopDepth: 4 } }),
      saved(2, { maxHopDepth: 5, burstPerMinute: 3 }),
    );
    expect(sent(once)).toEqual({
      expectedVersion: 2,
      rules: { maxHopDepth: 4, burstPerMinute: 3 },
    });
    const twice = reload(once, saved(3, { maxHopDepth: 2, burstPerMinute: 3 }));
    expect(clashesOf(twice)).toEqual([["maxHopDepth", "4", "2"]]);
    expect(sent(twice)).toEqual({
      expectedVersion: 3,
      rules: { maxHopDepth: 2, burstPerMinute: 3 },
    });
  });

  test("[control:rules-quiet-stays] a save that does not change the quiet time sends the stored one back", () => {
    const base = saved(4, { quietWindows: [NIGHT], maxHopDepth: 5 });
    expect(
      sent(edit(base, { rules: { ...base.rules, maxHopDepth: 3 } })),
    ).toEqual({
      expectedVersion: 4,
      rules: { quietWindows: [NIGHT], maxHopDepth: 3 },
    });
    expect(sent(edit(base, { quiet: { kind: "none" } })).rules).toEqual({
      maxHopDepth: 5,
    });
  });
});
