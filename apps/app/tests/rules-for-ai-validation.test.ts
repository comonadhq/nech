import { expect, test } from "bun:test";
import type { PolicyLayerRulesDto, PolicyTargetDto } from "@nech/contracts";
import { formOf, NO_POLICY } from "../src/lib/governance-model";
import * as m from "../src/lib/rules-for-ai-model";

function errors(rules: PolicyLayerRulesDto) {
  return m.validateRuleForm(formOf({ rules, version: 1 }), NO_POLICY);
}

test("limits allow both endpoints and reject fractions and values outside the range", () => {
  expect(errors({})).toEqual({});
  expect(errors({ wakeRatePerMinute: null })).toEqual({});
  for (const [key, min, max] of [
    ["maxHopDepth", 0, 10],
    ["maxWorkflowMessages", 1, 200],
    ["burstPerMinute", 1, 120],
    ["wakeRatePerMinute", 1, 600],
    ["maxApprovalTtlSeconds", 300, 604800],
  ] as const) {
    for (const value of [min, max])
      expect(errors({ [key]: value })).toEqual({});
    for (const value of [min - 1, min + 0.5, max + 1, NaN, Infinity])
      expect(errors({ [key]: value })).toEqual({
        [key]: `Enter a whole number from ${min} to ${max}.`,
      });
  }
});

test("action names keep their order and invalid entries stay visible", () => {
  expect(
    m.parseBlockedActionsInput(" pay, deploy-prod  \r\n\n pay , ,a_1.b:c, "),
  ).toEqual({
    actions: ["pay", "deploy-prod", "a_1.b:c"],
    error: undefined,
  });
  expect(m.parseBlockedActionsInput(" , \n")).toEqual({
    actions: [],
    error: undefined,
  });
  const many = Array.from({ length: 32 }, (_, index) => "a" + index);
  expect(errors({ blockedActions: many })).toEqual({});
  expect(
    errors({ blockedActions: [...many, "more"] }).blockedActions,
  ).toContain("32");
  expect(errors({ blockedActions: ["a".repeat(64)] })).toEqual({});
  for (const invalid of [
    "Pay",
    "a".repeat(65),
    "2pay",
    "pay now",
    "mail+send",
    "_pay",
    "é",
  ]) {
    const parsed = m.parseBlockedActionsInput(`pay, ${invalid} `);
    expect(parsed.actions).toEqual(["pay", invalid]);
    expect(parsed.error).toContain(invalid);
    expect(errors({ blockedActions: parsed.actions }).blockedActions).toBe(
      parsed.error,
    );
  }
  expect(errors({ blockedActions: ["pay "] }).blockedActions).toBeDefined();
});

test("quiet hours use distinct UTC times and can cross midnight or be removed", () => {
  const base = {
    version: 2,
    rules: { quietWindow: { startMinute: 60, endMinute: 120 } },
  };
  const validate = (start: string, end: string) =>
    m.validateRuleForm(
      {
        rules: base.rules,
        quiet: { kind: "window", start, end },
      },
      base,
    );
  expect(m.validateRuleForm(formOf(base), base)).toEqual({});
  expect(m.validateRuleForm(formOf(NO_POLICY), base)).toEqual({});
  expect(validate("00:00", "23:59")).toEqual({});
  expect(validate("22:00", "06:00")).toEqual({});
  for (const bad of ["", "0:00", "00:0", "00:60", "24:00", "23:59 ", "12:00"]) {
    expect(validate(bad, "12:00").quiet).toBeDefined();
    expect(validate("12:00", bad).quiet).toBeDefined();
  }
  expect(m.isOvernightQuietWindow("22:00", "06:00")).toBe(true);
  expect(m.isOvernightQuietWindow("23:59", "00:00")).toBe(true);
  expect(m.isOvernightQuietWindow("06:00", "22:00")).toBe(false);
  expect(m.isOvernightQuietWindow("22:00", "22:00")).toBe(false);
  expect(m.isOvernightQuietWindow("22:00", "")).toBe(false);
});

test("approval warnings cover a newly set or shorter cap and newly blocked actions", () => {
  const warn = m.needsApprovalImpactWarning;
  const cap = { maxApprovalTtlSeconds: 3600 };
  const day = { maxApprovalTtlSeconds: 86400 };
  expect(warn({}, cap)).toBe(true);
  expect(warn({}, { maxApprovalTtlSeconds: 604800 })).toBe(false);
  expect(warn(day, cap)).toBe(true);
  expect(warn(cap, day)).toBe(false);
  expect(warn(cap, cap)).toBe(false);
  expect(warn(cap, {})).toBe(false);
  const one = { blockedActions: ["pay"] };
  const two = { blockedActions: ["pay", "mail"] };
  expect(warn({}, one)).toBe(true);
  expect(warn(one, two)).toBe(true);
  expect(warn(one, { blockedActions: ["mail"] })).toBe(true);
  expect(warn(two, one)).toBe(false);
  expect(warn(two, { blockedActions: ["mail", "pay"] })).toBe(false);
  expect(warn(one, {})).toBe(false);
});

test("only a new workspace hold needs confirmation", () => {
  const confirm = m.needsWorkspaceHoldConfirm;
  const workspace = { scope: "workspace" } as const;
  const hold = { paused: true };
  expect(confirm(workspace, {}, hold)).toBe(true);
  expect(confirm(workspace, { paused: false }, hold)).toBe(true);
  expect(confirm(workspace, hold, hold)).toBe(false);
  expect(confirm(workspace, hold, { paused: false })).toBe(false);
  expect(confirm(workspace, {}, {})).toBe(false);
  const others: PolicyTargetDto[] = [
    { scope: "channel", conversationId: "chat" },
    { scope: "participant", participantId: "person" },
    { scope: "request", requestId: "request" },
  ];
  for (const target of others) expect(confirm(target, {}, hold)).toBe(false);
});
