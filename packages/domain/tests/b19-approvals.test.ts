import { Schema } from "effect";
import { RequestApprovalInputSchema } from "../src";
import { expect, test } from "bun:test";
import {
  APPROVAL_STATUS_VALUES,
  APPROVAL_DECISION_VALUES,
  APPROVAL_STALE_REASONS,
  canonicalJson,
  parametersSha256,
  classifyConsume,
  nextApprovalState,
  TOP_POLICY,
  type ApprovalState,
  type ConsumeSnapshot,
  type ApprovalStaleReason,
} from "../src";

test("[control:b19-canonical-json] hash UTF-8 with UTF-16 key order and ECMAScript numbers", () => {
  const value = { z: "é", a: [-0, true, null, "💶"] };
  expect(canonicalJson(value)).toBe('{"a":[0,true,null,"💶"],"z":"é"}');
  expect(parametersSha256(value)).toBe(
    "8be1b36b8fdc4ff40cee3c3167094f0f075f781ddc0746e51a3609192a7ac8f8",
  );
  expect(
    canonicalJson({
      דּ: 7,
      "😀": 6,
      "€": 5,
      ö: 4,
      "\u0080": 3,
      "1": 2,
      "\r": 1,
    }),
  ).toBe('{"\\r":1,"1":2,"\u0080":3,"ö":4,"€":5,"😀":6,"דּ":7}');
  expect(
    canonicalJson([
      { "2": 2, "10": 10 },
      '\u000f\n"\\/',
      9007199254740991,
      0.002,
      1e-7,
      1e30,
    ]),
  ).toBe(
    '[{"10":10,"2":2},"\\u000f\\n\\"\\\\/",9007199254740991,0.002,1e-7,1e+30]',
  );
  for (const invalid of [NaN, Infinity, -Infinity, "\ud800", { "\udfff": 0 }])
    expect(() => canonicalJson([invalid])).toThrow(TypeError);
});

test("[control:b19-approval-matrix] only the designated role advances a live approval", () => {
  const legal: Readonly<Record<string, ApprovalState["status"]>> = {
    "pending:approver:approve": "approved",
    "pending:approver:decline": "declined",
    "pending:approver:request_clarification": "clarification_requested",
    "pending:requester:cancel": "cancelled",
    "pending:system:expire": "expired",
    "clarification_requested:approver:approve": "approved",
    "clarification_requested:approver:decline": "declined",
    "clarification_requested:requester:cancel": "cancelled",
    "clarification_requested:system:expire": "expired",
    "approved:requester:consume": "consumed",
    "approved:system:expire": "expired",
  };
  const triples = new Set<string>();
  for (const status of APPROVAL_STATUS_VALUES)
    for (const action of [
      ...APPROVAL_DECISION_VALUES,
      "consume",
      "cancel",
      "expire",
    ] as const)
      for (const role of [
        "approver",
        "requester",
        "other",
        "system",
      ] as const) {
        const key = [status, role, action].join(":");
        triples.add(key);
        expect(nextApprovalState(status, action, role), key).toBe(
          legal[key] ?? null,
        );
      }
  expect(triples.size).toBe(168);
});

test("consume orders stale reasons and rejects a shorter policy or blocked action", () => {
  const approval: ApprovalState = {
    status: "approved",
    action: "publish",
    parametersSha256: parametersSha256({}),
    artefact: { versionId: "v1", sha256: parametersSha256(1) },
    linked: { kind: "request", id: "r1" },
    requiredApproverParticipantId: "human",
    requesterParticipantId: "sender",
    expiresAt: 5000,
  };
  const snapshot: ConsumeSnapshot = {
    approval,
    binding: approval,
    now: 4999,
    ttlSeconds: 300,
    linkedTerminal: false,
    artefactStale: false,
    effectivePolicy: { ...TOP_POLICY, maxApprovalTtlSeconds: 300 },
  };
  expect(classifyConsume(snapshot)).toEqual({ _tag: "Consumed" });
  const cases: Record<ApprovalStaleReason, Partial<ConsumeSnapshot>> = {
    expired: { now: 5000 },
    consumed: {
      approval: { ...approval, status: "consumed" },
      now: 5000,
      binding: { ...approval, action: "send" },
    },
    cancelled: { approval: { ...approval, status: "cancelled" }, now: 5000 },
    declined: { approval: { ...approval, status: "declined" }, now: 5000 },
    pending: { approval: { ...approval, status: "pending" } },
    clarification_requested: {
      approval: { ...approval, status: "clarification_requested" },
    },
    binding_mismatch: {
      binding: { ...approval, artefact: null },
      linkedTerminal: true,
    },
    linked_terminal: { linkedTerminal: true, artefactStale: true },
    artefact_stale: { artefactStale: true },
    policy_stricter: { ttlSeconds: 301 },
  };
  for (const reason of APPROVAL_STALE_REASONS)
    expect(classifyConsume({ ...snapshot, ...cases[reason] })).toEqual({
      _tag: "Stale",
      reason,
    });
  for (const binding of [
    { ...approval, action: "send" },
    { ...approval, parametersSha256: parametersSha256({ key: 1 }) },
    { ...approval, artefact: { versionId: "v2", sha256: parametersSha256(1) } },
    { ...approval, artefact: { versionId: "v1", sha256: parametersSha256(2) } },
  ])
    expect(classifyConsume({ ...snapshot, binding })).toEqual({
      _tag: "Stale",
      reason: "binding_mismatch",
    });
  expect(
    classifyConsume({
      ...snapshot,
      effectivePolicy: { ...TOP_POLICY, blockedActions: new Set(["publish"]) },
    }),
  ).toEqual({ _tag: "Stale", reason: "policy_stricter" });
});

test("request validation pairs the artefact hash and version, rejects two linked objects and validates parameters", () => {
  const id = "91919191-9999-4999-8999-999999999999";
  const input = {
    conversationId: id,
    requiredApproverParticipantId: id,
    action: "publish",
    parameters: { data: [null, 0, "é"] },
    reason: "Review",
    consequences: "Publish",
    idempotencyKey: "review",
  };
  const valid = Schema.is(RequestApprovalInputSchema);
  expect(
    valid({
      ...input,
      artefactVersionId: id,
      artefactSha256: "a".repeat(64),
      requestId: id,
    }),
  ).toBe(true);
  for (const extra of [
    { artefactVersionId: id },
    { artefactSha256: "a".repeat(64) },
    { requestId: id, handoffId: id },
    { parameters: [] },
    { parameters: { bad: Infinity } },
    { parameters: { bad: "\ud800" } },
  ])
    expect(valid({ ...input, ...extra })).toBe(false);
});
