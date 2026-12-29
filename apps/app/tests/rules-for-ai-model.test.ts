import { describe, expect, test } from "bun:test";
import type {
  PolicyLayerRulesDto,
  PolicyRulesDto,
  PolicyTargetDto,
} from "@nech/contracts";
import {
  formOf,
  NO_POLICY,
  toSetPolicyInput,
} from "../src/lib/governance-model";
import { mergePolicyDraft } from "../src/lib/policy-merge";
import { sanitizeReturnUrl } from "../src/lib/return-url";
import * as m from "../src/lib/rules-for-ai-model";

const night = { startMinute: 1320, endMinute: 360 };
const saved = (rules: PolicyLayerRulesDto) => ({ version: 1, rules });
const form = (rules: PolicyLayerRulesDto) => formOf(saved(rules));
const example: PolicyRulesDto = {
  wakeMode: "mentions_and_requests",
  paused: true,
  quietWindows: [night],
  maxHopDepth: 3,
  maxWorkflowMessages: 20,
  burstPerMinute: 30,
  wakeRatePerMinute: 10,
  maxApprovalTtlSeconds: 604800,
  blockedActions: ["pay", "deploy-prod"],
  approvalRequiredActions: ["archive"],
};

function rows(
  rules: PolicyLayerRulesDto,
  scope: PolicyTargetDto["scope"] = "workspace",
) {
  return m.VISIBLE_RULE_IDS.map((id) => {
    const row = m.formatRuleSentence(id, form(rules), scope);
    expect(row.plain).toBe(row.before + row.emphasis + row.after);
    expect(row.emphasis).not.toBe("");
    expect(row.plain).not.toMatch(/[—–→·|]| - /);
    return row;
  });
}

describe("the rules on one target", () => {
  test("every saved value has emphasis and the complete sentence stands alone", () => {
    const result = rows(example);
    expect(result.map((row) => row.plain)).toEqual([
      "Mentions and requests can wake an AI.",
      "New wake-ups wait.",
      "Quiet hours run from 22:00 to 06:00 UTC.",
      "The longest chain has 3 automatic steps.",
      "One task allows 20 automatic messages.",
      "An AI can start work 30 times a minute in one chat.",
      "Each connection allows 10 wake-ups a minute.",
      "An approval can last up to 7 days.",
      "Nech refuses approvals for 2 actions.",
    ]);
    expect(result.map((row) => row.emphasis)).toEqual([
      "Mentions and requests",
      "wait",
      "22:00 to 06:00 UTC",
      "3 automatic steps",
      "20 automatic messages",
      "30 times a minute",
      "10 wake-ups a minute",
      "up to 7 days",
      "2 actions",
    ]);
    expect(result.every((row) => !row.isDefault)).toBe(true);
    expect(result.at(-1)?.detail).toEqual(example.blockedActions);
    expect(m.SETTINGS_RULE_PANES).toEqual([...m.VISIBLE_RULE_IDS, "effective"]);
    expect(m.VISIBLE_RULE_IDS).not.toContain("approvalRequiredActions");
  });

  test("workspace and channel defaults differ from an unset local value", () => {
    expect(
      rows({})
        .filter((row) => row.isDefault)
        .map((row) => row.plain),
    ).toEqual([
      "The default allows each message.",
      "The default is 3 automatic steps.",
      "The default is 20 automatic messages.",
      "The default is 30 times a minute in one chat.",
      "The default cap is up to 7 days.",
    ]);
    const unset = [
      "No wake rule set here.",
      "New wake-ups are not held here.",
      "No quiet hours set here.",
      "No step limit set here.",
      "No message limit set here.",
      "No start rate limit set here.",
      "No wake-up rate limit set here.",
      "No approval time limit set here.",
      "No actions blocked here.",
    ];
    for (const scope of ["participant", "request"] as const)
      expect(rows({}, scope).map((row) => row.plain)).toEqual(unset);
    const channel = rows({}, "channel");
    expect(channel[0]?.isDefault).toBe(true);
    expect(channel.map((row) => row.plain)).toEqual([
      "The default allows mentions and requests.",
      ...unset.slice(1),
    ]);
  });

  test("one, zero, an explicit release and no limit each have their own wording", () => {
    expect(
      rows({
        wakeMode: "manual",
        paused: false,
        quietWindow: night,
        maxHopDepth: 1,
        maxWorkflowMessages: 1,
        burstPerMinute: 1,
        wakeRatePerMinute: 1,
        maxApprovalTtlSeconds: 3600,
        blockedActions: ["pay"],
      }).map((row) => row.plain),
    ).toEqual([
      "Nothing can wake an AI.",
      "New wake-ups are not held.",
      "Quiet hours run from 22:00 to 06:00 UTC.",
      "The longest chain has 1 automatic step.",
      "One task allows 1 automatic message.",
      "An AI can start work 1 time a minute in one chat.",
      "Each connection allows 1 wake-up a minute.",
      "An approval can last up to 1 hour.",
      "Nech refuses approvals for 1 action.",
    ]);
    const explicit = form({
      wakeMode: "all_messages",
      maxHopDepth: 0,
      wakeRatePerMinute: null,
      blockedActions: [],
    });
    const read = (id: m.VisibleRuleId) =>
      m.formatRuleSentence(id, explicit, "workspace").plain;
    expect(read("wakeMode")).toBe("Each message can wake an AI.");
    expect(read("maxHopDepth")).toBe(
      "An AI cannot start an automatic step here.",
    );
    expect(read("wakeRatePerMinute")).toBe("No wake-up rate limit set here.");
    expect(read("blockedActions")).toBe("No actions blocked here.");
  });

  test("the largest exact time unit loses no seconds", () => {
    for (const [seconds, words] of [
      [300, "5 minutes"],
      [305, "305 seconds"],
      [3600, "1 hour"],
      [5400, "90 minutes"],
      [7200, "2 hours"],
      [86400, "1 day"],
      [604800, "7 days"],
    ] as const)
      expect(m.formatApprovalDuration(seconds)).toBe(words);
  });

  test("the preview keeps every quiet window and uses the combined limits", () => {
    const preview = m.formatEffectiveRuleSentences({
      ...example,
      quietWindows: [{ startMinute: 0, endMinute: 1 }, night],
      maxHopDepth: 0,
      maxWorkflowMessages: 1,
      wakeRatePerMinute: null,
      maxApprovalTtlSeconds: 305,
    });
    expect(preview.map((row) => row.ruleId)).toEqual([...m.VISIBLE_RULE_IDS]);
    expect(preview.map((row) => row.plain)).toEqual([
      "Mentions and requests can wake an AI.",
      "New wake-ups wait.",
      "Quiet hours run from 00:00 to 00:01 UTC and from 22:00 to 06:00 UTC.",
      "An AI cannot start an automatic step here.",
      "One task allows 1 automatic message.",
      "An AI can start work 30 times a minute in one chat.",
      "No wake-up rate limit set here.",
      "An approval can last up to 305 seconds.",
      "Nech refuses approvals for 2 actions.",
    ]);
  });
});

test("only the edited rows need attention and a save keeps the unseen rules", () => {
  const base = saved({ ...example, maxApprovalTtlSeconds: 305 });
  const edit = { kind: "editing", base, ...formOf(base) } as const;
  expect(m.hasUnsavedRuleChanges({ kind: "viewing", saved: base })).toBe(false);
  expect(m.hasUnsavedRuleChanges(edit)).toBe(false);
  expect(
    m.changedRuleFields(
      base,
      form({ ...base.rules, blockedActions: ["deploy-prod", "pay"] }),
    ),
  ).toEqual([]);
  expect(
    m.changedRuleFields(
      NO_POLICY,
      form({ paused: false, wakeRatePerMinute: null, blockedActions: [] }),
    ),
  ).toEqual([]);
  const draft = { ...edit, rules: { ...base.rules, maxHopDepth: 0 } };
  expect(m.changedRuleFields(base, draft)).toEqual(["maxHopDepth"]);
  expect(m.hasUnsavedRuleChanges(draft)).toBe(true);
  const target = { scope: "workspace" } as const;
  expect(toSetPolicyInput(draft, target)).toEqual({
    ok: true,
    value: {
      target,
      expectedVersion: 1,
      rules: { ...base.rules, maxHopDepth: 0 },
    },
  });
  expect(
    m.changedRuleFields(base, { ...draft, quiet: { kind: "none" } }),
  ).toEqual(["quiet", "maxHopDepth"]);
});

test("choices keep their rows, use readable labels and leave the merge in charge", () => {
  const base = saved(example);
  const conflict = {
    kind: "conflict",
    base,
    choices: {},
    ...form({
      ...example,
      wakeMode: "manual",
      maxHopDepth: 2,
      maxApprovalTtlSeconds: 3600,
      blockedActions: ["pay"],
      quietWindows: [],
    }),
    newest: {
      version: 2,
      rules: {
        ...example,
        wakeMode: "all_messages",
        maxHopDepth: 1,
        maxApprovalTtlSeconds: 305,
        blockedActions: ["mail", "pay"],
        approvalRequiredActions: ["keep"],
        quietWindows: [{ startMinute: 1320, endMinute: 420 }],
      },
    },
  } as const;
  const { questions, draft } = m.describePolicyConflict(conflict);
  expect(m.hasUnsavedRuleChanges(conflict)).toBe(true);
  expect(draft).toBeNull();
  expect(
    questions.map((q) => [q.field, q.title, q.mineLabel, q.savedLabel]),
  ).toEqual([
    ["wakeMode", "Wake mode", "Nothing", "Each message"],
    ["maxHopDepth", "Longest chain", "2 automatic steps", "1 automatic step"],
    [
      "maxApprovalTtlSeconds",
      "Approval time limit",
      "Up to 1 hour",
      "Up to 305 seconds",
    ],
    ["blockedActions", "Blocked actions", "pay", "mail, pay"],
    ["quiet", "Quiet hours", "Not set", "22:00 to 07:00 UTC"],
  ]);
  const partial = m.describePolicyConflict({
    ...conflict,
    choices: { maxHopDepth: "mine" },
  });
  expect(partial).toEqual({ questions, draft: null });
  const answered = {
    ...conflict,
    choices: {
      wakeMode: "saved",
      maxHopDepth: "mine",
      maxApprovalTtlSeconds: "saved",
      blockedActions: "saved",
      quiet: "saved",
    },
  } as const;
  const result = m.describePolicyConflict(answered);
  expect(result.questions).toEqual(questions);
  expect(result.draft).toEqual(mergePolicyDraft(answered).draft);
  expect(result.draft?.rules).toEqual({
    ...conflict.newest.rules,
    maxHopDepth: 2,
  });
});

test("a reload keeps changes to other fields and asks nothing for identical edits", () => {
  const base = saved(example);
  const newest = {
    version: 2,
    rules: {
      ...example,
      maxHopDepth: 0,
      maxApprovalTtlSeconds: 305,
      approvalRequiredActions: ["pay", "mail"],
    },
  };
  const state = {
    kind: "conflict",
    base,
    newest,
    choices: {},
    ...form({ ...example, maxHopDepth: 0, burstPerMinute: 1 }),
  } as const;
  const { draft, questions } = m.describePolicyConflict(state);
  expect(questions).toEqual([]);
  if (!draft) throw new Error("Expected a merged draft");
  expect(m.changedRuleFields(draft.base, draft)).toEqual(["burstPerMinute"]);
  const target = { scope: "workspace" } as const;
  expect(toSetPolicyInput(draft, target)).toEqual({
    ok: true,
    value: {
      target,
      expectedVersion: 2,
      rules: { ...newest.rules, burstPerMinute: 1 },
    },
  });
});

test("only the target, preview and pane survive sign-in", () => {
  const id = "abcdef12-3456-4789-abcd-123456789012";
  const path = "/w/team/settings";
  const params = {
    scope: "request",
    conversationId: id,
    requestId: id,
    rule: "effective",
    choices: "mine",
    maxHopDepth: 3,
  } as const;
  const expected =
    path +
    `?open=rules&scope=request&conversationId=${id}&requestId=${id}&rule=effective`;
  expect(m.buildSettingsRulesHref("team", params)).toBe(expected);
  expect(m.buildSettingsRulesHref("team")).toBe(path + "?open=rules");
  expect(sanitizeReturnUrl(expected)).toBe(expected);
  for (const prefix of [path + "?open=rules&", "/w/team/governance?"]) {
    for (const rule of m.SETTINGS_RULE_PANES) {
      const link =
        prefix +
        `scope=participant&conversationId=${id}&participantId=${id}&rule=${rule}`;
      expect(
        sanitizeReturnUrl(link + "&choices=mine&maxHopDepth=8&value=written"),
      ).toBe(link);
    }
    for (const rule of [
      "unknown",
      "approvalRequiredActions",
      "quiet&rule=paused",
    ])
      expect(sanitizeReturnUrl(prefix + "scope=channel&rule=" + rule)).toBe(
        prefix + "scope=channel",
      );
  }
  expect(
    sanitizeReturnUrl(
      path +
        "?open=other&scope=other&requestId=x&participantId=x&conversationId=x",
    ),
  ).toBe(path);
  expect(
    sanitizeReturnUrl("/w/team/governance?open=rules&scope=workspace"),
  ).toBe("/w/team/governance?open=rules&scope=workspace");
});
