import { expect, test } from "bun:test";
import {
  TOP_POLICY,
  WAKE_MODE_VALUES,
  decideSend,
  decideWake,
  isWakeTarget,
  meetPolicy,
  type PolicyRules,
  type SendBudgetInput,
  meetPolicies,
  resolvePolicyLayers,
} from "../src";

test("channels default to targeted wakes even without rows and DMs omit the channel layer", () => {
  expect(meetPolicies(resolvePolicyLayers([]))).toMatchObject({
    wakeMode: "mentions_and_requests",
    maxHopDepth: 3,
    maxWorkflowMessages: 20,
    burstPerMinute: 30,
    wakeRatePerMinute: null,
  });
  for (const kind of ["dm", "group_dm"] as const) {
    expect(
      meetPolicies(
        resolvePolicyLayers(
          [{ scope: "channel", rules: { wakeMode: "manual" } }],
          kind,
        ),
      ).wakeMode,
    ).toBe("all_messages");
  }
  expect(
    meetPolicies(
      resolvePolicyLayers([
        { scope: "channel", rules: { wakeMode: "all_messages" } },
        { scope: "request", rules: { maxHopDepth: 2 } },
        { scope: "request", rules: { maxHopDepth: 6 } },
      ]),
    ),
  ).toMatchObject({ wakeMode: "all_messages", maxHopDepth: 2 });
});

test("[control:b19-policy-lattice] meet forms a restrictive semilattice on 2000 seeded triples", () => {
  let seed = 19001;
  function next(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 4294967296) * n);
  }
  function sample(): PolicyRules {
    const startMinute = next(1439);
    return {
      wakeMode: WAKE_MODE_VALUES[next(3)] ?? "manual",
      maxHopDepth: next(11),
      maxWorkflowMessages: 1 + next(200),
      burstPerMinute: 1 + next(120),
      wakeRatePerMinute: next(2) ? null : 1 + next(600),
      paused: next(2) === 1,
      quietWindows: next(2)
        ? [{ startMinute, endMinute: startMinute + 1 }]
        : [],
      blockedActions: new Set(["a" + next(5)]),
      approvalRequiredActions: new Set(["b" + next(5)]),
      maxApprovalTtlSeconds: 300 + next(604501),
    };
  }
  for (let i = 0; i < 2000; i++) {
    const a = sample(),
      b = sample(),
      c = sample();
    const ab = meetPolicy(a, b);
    expect(meetPolicy(ab, c)).toEqual(meetPolicy(a, meetPolicy(b, c)));
    expect(ab).toEqual(meetPolicy(b, a));
    expect(meetPolicy(a, a)).toEqual(a);
    expect(meetPolicy(TOP_POLICY, a)).toEqual(a);
    expect(meetPolicy(a, TOP_POLICY)).toEqual(a);
    const tighter = meetPolicy(ab, c);
    expect(meetPolicy(tighter, meetPolicy(a, c))).toEqual(tighter);
    expect(ab.maxHopDepth).toBeLessThanOrEqual(a.maxHopDepth);
    expect(ab.maxWorkflowMessages).toBeLessThanOrEqual(a.maxWorkflowMessages);
    expect(ab.burstPerMinute).toBeLessThanOrEqual(a.burstPerMinute);
    expect(ab.wakeRatePerMinute ?? Infinity).toBeLessThanOrEqual(
      a.wakeRatePerMinute ?? Infinity,
    );
    expect(ab.maxApprovalTtlSeconds).toBeLessThanOrEqual(
      a.maxApprovalTtlSeconds,
    );
    expect(WAKE_MODE_VALUES.indexOf(ab.wakeMode)).toBeLessThanOrEqual(
      WAKE_MODE_VALUES.indexOf(a.wakeMode),
    );
    expect(ab.paused || !a.paused).toBe(true);
    for (const key of a.blockedActions)
      expect(ab.blockedActions.has(key)).toBe(true);
    for (const key of a.approvalRequiredActions)
      expect(ab.approvalRequiredActions.has(key)).toBe(true);
    for (const window of a.quietWindows)
      expect(ab.quietWindows).toContainEqual(window);
  }
  const early = { startMinute: 1, endMinute: 60 },
    late = { startMinute: 1300, endMinute: 10 };
  expect(
    meetPolicy(
      { ...TOP_POLICY, quietWindows: [late, early, late] },
      { ...TOP_POLICY, quietWindows: [early] },
    ).quietWindows,
  ).toEqual([early, late]);
});

function vector(i: number) {
  return {
    direct: Boolean(i & 1),
    mentioned: Boolean(i & 2),
    requestRole: Boolean(i & 4),
    handoffRole: Boolean(i & 8),
    knowledgeRole: Boolean(i & 16),
    approvalRole: Boolean(i & 32),
    reply: Boolean(i & 64),
    threadRoot: Boolean(i & 128),
  };
}
test("all 256 wake vectors obey targeting, self exclusion and hold precedence", () => {
  for (let i = 0; i < 256; i++) {
    const facts = vector(i);
    const input = {
      facts,
      policy: meetPolicies(resolvePolicyLayers([])),
      sender: false,
      held: false,
      utcMinute: 0,
      rateAllowed: true,
    };
    expect(isWakeTarget(facts)).toBe(i !== 0);
    expect(decideWake(input)).toBe(i === 0 ? "skip" : "wake");
    expect(decideWake({ ...input, sender: true })).toBe("skip");
    expect(decideWake({ ...input, held: true })).toBe(
      i === 0 ? "skip" : "coalesce",
    );
    expect(
      decideWake({
        ...input,
        held: true,
        policy: { ...TOP_POLICY, wakeMode: "manual" },
      }),
    ).toBe("skip");
  }
  const input = {
    facts: vector(0),
    policy: TOP_POLICY,
    sender: false,
    held: false,
    utcMinute: 0,
    rateAllowed: false,
  };
  expect(decideWake(input)).toBe("wake");
  expect(
    decideWake({ ...input, policy: { ...TOP_POLICY, paused: true } }),
  ).toBe("hold");
  expect(
    decideWake({ ...input, policy: { ...TOP_POLICY, wakeRatePerMinute: 2 } }),
  ).toBe("hold");
  for (const [startMinute, endMinute, at, expected] of [
    [30, 60, 30, "hold"],
    [30, 60, 60, "wake"],
    [1380, 30, 0, "hold"],
    [1380, 30, 30, "wake"],
    [1380, 30, 1439, "hold"],
  ] as const) {
    expect(
      decideWake({
        ...input,
        utcMinute: at,
        policy: { ...TOP_POLICY, quietWindows: [{ startMinute, endMinute }] },
      }),
    ).toBe(expected);
  }
});
test("automatic work pays hop, workflow and root burst charges in order, while humans reset", () => {
  const input: SendBudgetInput = {
    policy: meetPolicies(resolvePolicyLayers([])),
    automatic: true,
    kind: "message",
    messageId: "new",
    cause: { hopDepth: 3, workflowKey: "old" },
    correlationId: "label",
    automaticCount: 20,
    burstAllowed: false,
  };
  for (const kind of ["request", "approval_request", "message"] as const)
    expect(decideSend({ ...input, kind })).toEqual({
      _tag: "Exceeded",
      cap: "hop_depth",
      value: 4,
      limit: 3,
    });
  for (const kind of [
    "response",
    "event",
    "handoff",
    "knowledge_request",
    "knowledge_response",
    "approval_response",
  ] as const) {
    expect(decideSend({ ...input, kind })).toEqual({
      _tag: "Exceeded",
      cap: "workflow_budget",
      value: 21,
      limit: 20,
    });
    expect(decideSend({ ...input, kind, automaticCount: 19 })).toEqual({
      _tag: "Accepted",
      hopDepth: 3,
      workflowKey: "old",
    });
  }
  for (const kind of ["message", "handoff", "knowledge_request"] as const)
    expect(
      decideSend({ ...input, kind, cause: null, automaticCount: 0 }),
    ).toEqual({ _tag: "Exceeded", cap: "burst", value: 31, limit: 30 });
  expect(
    decideSend({
      ...input,
      cause: null,
      automaticCount: 0,
      burstAllowed: true,
    }),
  ).toEqual({ _tag: "Accepted", hopDepth: 1, workflowKey: "label" });
  expect(decideSend({ ...input, automatic: false })).toEqual({
    _tag: "Accepted",
    hopDepth: 0,
    workflowKey: "new",
  });
});
