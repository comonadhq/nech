import { describe, expect, test } from "bun:test";
import type { PolicyLayerRulesDto } from "@nech/contracts";
import * as m from "../src/lib/governance-model";
import { mergePolicyDraft } from "../src/lib/policy-merge";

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
    ...change,
  };
}

function conflict(state: m.PolicyDraftState, newest: m.SavedPolicy) {
  const result = m.onPolicyConflict(state, newest);
  if (result.kind !== "conflict") throw new Error("Expected a conflict");
  return result;
}

function resolved(
  state: ReturnType<typeof conflict>,
  choices: typeof state.choices = {},
) {
  const { draft } = mergePolicyDraft({ ...state, choices });
  if (!draft) throw new Error("A choice is missing");
  return draft;
}

function sent(state: m.PolicyDraftState) {
  const input = m.toSetPolicyInput(state, TARGET);
  if (!input.ok) throw new Error("Expected rules to send");
  const { expectedVersion, rules } = input.value;
  return { expectedVersion, rules };
}

const asks = (state: ReturnType<typeof conflict>) =>
  mergePolicyDraft(state).questions.map(({ field, mine, now }) => [
    field,
    mine,
    now,
  ]);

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
    const merged = conflict(mine, newest);
    expect(asks(merged)).toEqual([]);
    expect(sent(resolved(merged))).toEqual({
      expectedVersion: 2,
      rules: { ...newest.rules, maxHopDepth: 4 },
    });
  });

  test("[control:rules-merge-same] each disputed rule needs an explicit choice before the draft changes", () => {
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
    const merged = conflict(mine, newest);
    expect(asks(merged)).toEqual([
      ["maxHopDepth", "8", "1"],
      ["quiet", "20:00 to 06:00 UTC", "22:00 to 06:00 UTC"],
    ]);
    expect(mergePolicyDraft(merged).draft).toBeNull();
    expect(
      mergePolicyDraft({ ...merged, choices: { maxHopDepth: "mine" } }).draft,
    ).toBeNull();
    expect(
      sent(resolved(merged, { maxHopDepth: "saved", quiet: "saved" })),
    ).toEqual({ expectedVersion: 2, rules: newest.rules });
    expect(
      sent(resolved(merged, { maxHopDepth: "mine", quiet: "saved" })).rules,
    ).toEqual({ ...newest.rules, maxHopDepth: 8 });
    expect(
      sent(resolved(merged, { maxHopDepth: "mine", quiet: "mine" })).rules,
    ).toEqual({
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
    const merged = conflict(
      edit(base, { rules: row.own }),
      saved(2, row.newest),
    );
    expect(asks(merged)).toEqual(row.clashes.map((one) => [...one]));
    expect(sent(resolved(merged, { maxHopDepth: "saved" })).rules).toEqual(
      row.goesOut,
    );
  });

  test("[control:rules-merge-again] a second person who saves between the reload and the press starts a new question", () => {
    const base = saved(1, { maxHopDepth: 5 });
    const once = conflict(
      edit(base, { rules: { maxHopDepth: 4 } }),
      saved(2, { maxHopDepth: 5, burstPerMinute: 3 }),
    );
    expect(sent(resolved(once))).toEqual({
      expectedVersion: 2,
      rules: { maxHopDepth: 4, burstPerMinute: 3 },
    });
    const twice = conflict(
      resolved(once),
      saved(3, { maxHopDepth: 2, burstPerMinute: 3 }),
    );
    expect(asks(twice)).toEqual([["maxHopDepth", "4", "2"]]);
    expect(sent(resolved(twice, { maxHopDepth: "saved" }))).toEqual({
      expectedVersion: 3,
      rules: { maxHopDepth: 2, burstPerMinute: 3 },
    });
  });

  test("[control:rules-merge-open] choices stay with the version shown, and the next conflict asks again", () => {
    const first = conflict(
      edit(saved(1, { maxHopDepth: 5 }), {
        rules: { maxHopDepth: 4, blockedActions: ["deploy"] },
      }),
      saved(2, { maxHopDepth: 2 }),
    );
    const answered = { ...first, choices: { maxHopDepth: "mine" } } as const;
    const newest = saved(3, { maxHopDepth: 1, burstPerMinute: 3 });
    expect(m.onPolicyRefresh(first, newest)).toEqual(first);
    expect(m.onPolicyRefresh(answered, newest)).toEqual(answered);
    expect(m.toSetPolicyInput(answered, TARGET).ok).toBe(false);
    const draft = resolved(first, answered.choices);
    expect(sent(draft)).toEqual({
      expectedVersion: 2,
      rules: { maxHopDepth: 4, blockedActions: ["deploy"] },
    });
    const again = conflict(draft, newest);
    expect(asks(again)).toEqual([["maxHopDepth", "4", "1"]]);
    expect(mergePolicyDraft(again).draft).toBeNull();
    expect(sent(resolved(again, { maxHopDepth: "saved" })).rules).toEqual({
      ...newest.rules,
      blockedActions: ["deploy"],
    });
  });

  test("[control:rules-merge-order] the same actions in a different order are the same rule", () => {
    const merged = conflict(
      edit(saved(1, { blockedActions: ["deploy"] }), {
        rules: { blockedActions: ["deploy", "pay"] },
      }),
      saved(2, { blockedActions: ["pay", "deploy"] }),
    );
    expect(asks(merged)).toEqual([]);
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
