import { Data, Schema } from "effect";
import {
  UuidStringSchema,
  IsoUtcTimestampSchema,
  SequenceStringSchema,
  MAX_INT4,
  type MessageKind,
} from "./messaging";

export const WAKE_MODE_VALUES = [
  "manual",
  "mentions_and_requests",
  "all_messages",
] as const;
export type WakeMode = (typeof WAKE_MODE_VALUES)[number];
const PolicyScopeSchema = Schema.Literals([
  "workspace",
  "channel",
  "participant",
  "request",
]);
export type PolicyScope = typeof PolicyScopeSchema.Type;
const bounded = (min: number, max: number) =>
  Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max),
  );
const minute = bounded(0, 1439);
export const QuietWindowSchema = Schema.Struct({
  startMinute: minute,
  endMinute: minute,
}).check(
  Schema.makeFilter(({ startMinute, endMinute }) => startMinute !== endMinute, {
    description: "Quiet window endpoints must differ",
    toJsonSchema: () => ({}),
  }),
);
export type QuietWindow = typeof QuietWindowSchema.Type;
const action = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9_.:-]{0,63}$/),
);
const actions = Schema.Array(action);
const layerActions = actions.check(Schema.isMaxLength(32));
const windows = Schema.Array(QuietWindowSchema);
const wakeMode = Schema.Literals(WAKE_MODE_VALUES);
const hop = bounded(0, 10);
const workflow = bounded(1, 200);
const burst = bounded(1, 120);
const rate = Schema.NullOr(bounded(1, 600));
const ttl = bounded(300, 604800);
export const PolicyRulesSchema = Schema.Struct({
  wakeMode,
  maxHopDepth: hop,
  maxWorkflowMessages: workflow,
  burstPerMinute: burst,
  wakeRatePerMinute: rate,
  quietWindows: windows,
  paused: Schema.Boolean,
  blockedActions: actions,
  approvalRequiredActions: actions,
  maxApprovalTtlSeconds: ttl,
});
export type PolicyRules = Omit<
  typeof PolicyRulesSchema.Type,
  "blockedActions" | "approvalRequiredActions"
> & {
  readonly blockedActions: ReadonlySet<string>;
  readonly approvalRequiredActions: ReadonlySet<string>;
};
export interface PolicyLayer {
  readonly scope: PolicyScope;
  readonly rules: Partial<PolicyRules>;
}
export const TOP_POLICY: PolicyRules = {
  wakeMode: "all_messages",
  maxHopDepth: 10,
  maxWorkflowMessages: 200,
  burstPerMinute: 120,
  wakeRatePerMinute: null,
  quietWindows: [],
  paused: false,
  blockedActions: new Set(),
  approvalRequiredActions: new Set(),
  maxApprovalTtlSeconds: 604800,
};
export const LAYER_DEFAULTS: Readonly<
  Record<PolicyScope, Partial<PolicyRules>>
> = {
  workspace: { maxHopDepth: 3, maxWorkflowMessages: 20, burstPerMinute: 30 },
  channel: { wakeMode: "mentions_and_requests" },
  participant: {},
  request: {},
};

export function meetPolicy(a: PolicyRules, b: PolicyRules): PolicyRules {
  const quietWindows = [...a.quietWindows, ...b.quietWindows]
    .sort((x, y) => x.startMinute - y.startMinute || x.endMinute - y.endMinute)
    .filter(
      (w, i, all) =>
        w.startMinute !== all[i - 1]?.startMinute ||
        w.endMinute !== all[i - 1]?.endMinute,
    );
  const left = a.wakeRatePerMinute;
  const right = b.wakeRatePerMinute;
  return {
    wakeMode:
      WAKE_MODE_VALUES.indexOf(a.wakeMode) <
      WAKE_MODE_VALUES.indexOf(b.wakeMode)
        ? a.wakeMode
        : b.wakeMode,
    maxHopDepth: Math.min(a.maxHopDepth, b.maxHopDepth),
    maxWorkflowMessages: Math.min(a.maxWorkflowMessages, b.maxWorkflowMessages),
    burstPerMinute: Math.min(a.burstPerMinute, b.burstPerMinute),
    wakeRatePerMinute:
      left === null ? right : right === null ? left : Math.min(left, right),
    quietWindows,
    paused: a.paused || b.paused,
    blockedActions: new Set([...a.blockedActions, ...b.blockedActions]),
    approvalRequiredActions: new Set([
      ...a.approvalRequiredActions,
      ...b.approvalRequiredActions,
    ]),
    maxApprovalTtlSeconds: Math.min(
      a.maxApprovalTtlSeconds,
      b.maxApprovalTtlSeconds,
    ),
  };
}

export function resolvePolicyLayers(
  layers: readonly PolicyLayer[],
  kind: "channel" | "dm" | "group_dm" = "channel",
): readonly PolicyRules[] {
  const scopes: PolicyScope[] = ["workspace"];
  if (kind === "channel") scopes.push("channel");
  scopes.push("participant", "request");
  return scopes.flatMap((scope) => {
    const rows = layers.filter((layer) => layer.scope === scope);
    const defaults = { ...TOP_POLICY, ...LAYER_DEFAULTS[scope] };
    return rows.length === 0
      ? [defaults]
      : rows.map((layer) => ({ ...defaults, ...layer.rules }));
  });
}
export function meetPolicies(resolved: readonly PolicyRules[]): PolicyRules {
  return resolved.reduce(meetPolicy, TOP_POLICY);
}

export interface WakeFacts {
  readonly direct: boolean;
  readonly mentioned: boolean;
  readonly requestRole: boolean;
  readonly handoffRole: boolean;
  readonly knowledgeRole: boolean;
  readonly approvalRole: boolean;
  readonly reply: boolean;
  readonly threadRoot: boolean;
}
export function isWakeTarget(facts: WakeFacts): boolean {
  return (
    facts.direct ||
    facts.mentioned ||
    facts.requestRole ||
    facts.handoffRole ||
    facts.knowledgeRole ||
    facts.approvalRole ||
    facts.reply ||
    facts.threadRoot
  );
}
export interface WakeInput {
  readonly policy: PolicyRules;
  readonly facts: WakeFacts;
  readonly sender: boolean;
  readonly held: boolean;
  readonly utcMinute: number;
  readonly rateAllowed: boolean;
}
export function decideWake({
  policy,
  facts,
  sender,
  held,
  utcMinute,
  rateAllowed,
}: WakeInput): "skip" | "coalesce" | "hold" | "wake" {
  if (
    sender ||
    policy.wakeMode === "manual" ||
    (policy.wakeMode === "mentions_and_requests" && !isWakeTarget(facts))
  )
    return "skip";
  if (held) return "coalesce";
  const quiet = policy.quietWindows.some(
    ({ startMinute: start, endMinute: end }) =>
      start < end
        ? utcMinute >= start && utcMinute < end
        : utcMinute >= start || utcMinute < end,
  );
  return policy.paused ||
    quiet ||
    (policy.wakeRatePerMinute !== null && !rateAllowed)
    ? "hold"
    : "wake";
}
export interface SendBudgetInput {
  readonly policy: PolicyRules;
  readonly automatic: boolean;
  readonly kind: MessageKind;
  readonly messageId: string;
  readonly cause: {
    readonly hopDepth: number;
    readonly workflowKey: string;
  } | null;
  readonly correlationId: string | null;
  readonly automaticCount: number;
  readonly burstAllowed: boolean;
}
interface BudgetBreach {
  readonly cap: "hop_depth" | "workflow_budget" | "burst";
  readonly value: number;
  readonly limit: number;
}
export class PolicyBudgetExceeded extends Data.TaggedError(
  "PolicyBudgetExceeded",
)<BudgetBreach & { readonly reason: string }> {}
export function decideSend({
  policy,
  automatic,
  kind,
  messageId,
  cause,
  correlationId,
  automaticCount,
  burstAllowed,
}: SendBudgetInput):
  | {
      readonly _tag: "Accepted";
      readonly hopDepth: number;
      readonly workflowKey: string;
    }
  | ({ readonly _tag: "Exceeded" } & BudgetBreach) {
  if (!automatic)
    return { _tag: "Accepted", hopDepth: 0, workflowKey: messageId };
  const start =
    kind === "message" ||
    kind === "request" ||
    kind === "approval_request" ||
    ((kind === "handoff" || kind === "knowledge_request") && cause === null);
  const hopDepth = (cause?.hopDepth ?? 0) + Number(start);
  if (start && hopDepth > policy.maxHopDepth)
    return {
      _tag: "Exceeded",
      cap: "hop_depth",
      value: hopDepth,
      limit: policy.maxHopDepth,
    };
  if (automaticCount >= policy.maxWorkflowMessages)
    return {
      _tag: "Exceeded",
      cap: "workflow_budget",
      value: policy.maxWorkflowMessages + 1,
      limit: policy.maxWorkflowMessages,
    };
  if (start && cause === null && !burstAllowed)
    return {
      _tag: "Exceeded",
      cap: "burst",
      value: policy.burstPerMinute + 1,
      limit: policy.burstPerMinute,
    };
  return {
    _tag: "Accepted",
    hopDepth,
    workflowKey: cause?.workflowKey ?? correlationId ?? messageId,
  };
}

export const PolicyTargetSchema = Schema.Union([
  Schema.Struct({ scope: Schema.Literal("workspace") }),
  Schema.Struct({
    scope: Schema.Literal("participant"),
    participantId: UuidStringSchema,
  }),
  Schema.Struct({
    scope: Schema.Literal("channel"),
    conversationId: UuidStringSchema,
  }),
  Schema.Struct({
    scope: Schema.Literal("request"),
    requestId: UuidStringSchema,
  }),
]);
export type PolicyTarget = typeof PolicyTargetSchema.Type;
export const PolicyLayerRulesSchema = Schema.Struct({
  wakeMode: Schema.optionalKey(wakeMode),
  maxHopDepth: Schema.optionalKey(hop),
  maxWorkflowMessages: Schema.optionalKey(workflow),
  burstPerMinute: Schema.optionalKey(burst),
  wakeRatePerMinute: Schema.optionalKey(rate),
  paused: Schema.optionalKey(Schema.Boolean),
  quietWindow: Schema.optionalKey(QuietWindowSchema),
  quietWindows: Schema.optionalKey(windows.check(Schema.isMaxLength(1))),
  blockedActions: Schema.optionalKey(layerActions),
  approvalRequiredActions: Schema.optionalKey(layerActions),
  maxApprovalTtlSeconds: Schema.optionalKey(ttl),
}).check(
  Schema.makeFilter(
    (rules) =>
      rules.quietWindow === undefined || rules.quietWindows === undefined,
    { description: "Specify one quiet window", toJsonSchema: () => ({}) },
  ),
);
const version = bounded(1, MAX_INT4);
const page = {
  cursor: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(bounded(1, 200)),
};
const nextCursor = Schema.NullOr(UuidStringSchema);
export const SetPolicyInputSchema = Schema.Struct({
  target: PolicyTargetSchema,
  rules: PolicyLayerRulesSchema,
  expectedVersion: bounded(0, MAX_INT4 - 1),
});
export const SetPolicyResponseSchema = Schema.Struct({
  target: PolicyTargetSchema,
  rules: PolicyLayerRulesSchema,
  policyId: UuidStringSchema,
  version,
});
export const ListPoliciesInputSchema = Schema.Struct({
  ...page,
  scope: Schema.optionalKey(PolicyScopeSchema),
  conversationId: Schema.optionalKey(UuidStringSchema),
});
export const ListPoliciesResponseSchema = Schema.Struct({
  items: Schema.Array(SetPolicyResponseSchema),
  nextCursor,
});
export const GetEffectivePolicyInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  requestId: Schema.optionalKey(UuidStringSchema),
});
export const GetEffectivePolicyResponseSchema = Schema.Struct({
  rules: PolicyRulesSchema,
  versions: Schema.Record(UuidStringSchema, version),
});
export const HeldWakeSchema = Schema.Struct({
  heldWakeId: UuidStringSchema,
  connectionId: UuidStringSchema,
  conversationId: UuidStringSchema,
  latestMessageId: UuidStringSchema,
  latestSequence: SequenceStringSchema,
  heldCount: bounded(1, MAX_INT4),
  holdReason: Schema.Literals(["paused", "quiet", "rate"]),
  firstHeldAt: IsoUtcTimestampSchema,
  lastHeldAt: IsoUtcTimestampSchema,
  releaseAfter: Schema.NullOr(IsoUtcTimestampSchema),
});
export type HeldWake = typeof HeldWakeSchema.Type;
export const ListHeldWakesInputSchema = Schema.Struct({
  ...page,
  connectionId: Schema.optionalKey(UuidStringSchema),
});
export const ListHeldWakesResponseSchema = Schema.Struct({
  items: Schema.Array(HeldWakeSchema),
  nextCursor,
});
export const ReleaseHeldWakeInputSchema = Schema.Struct({
  connectionId: UuidStringSchema,
  conversationId: UuidStringSchema,
});
export const ReleaseHeldWakeResponseSchema = Schema.Union([
  Schema.Struct({
    outcome: Schema.Literal("released"),
    outboxId: UuidStringSchema,
  }),
  Schema.Struct({
    outcome: Schema.Literals(["missing", "busy", "dropped", "held"]),
    outboxId: Schema.Null,
  }),
]);
export type SetPolicyInput = typeof SetPolicyInputSchema.Type;
export type SetPolicyResponse = typeof SetPolicyResponseSchema.Type;
export type ListPoliciesInput = typeof ListPoliciesInputSchema.Type;
export type ListPoliciesResponse = typeof ListPoliciesResponseSchema.Type;
export type GetEffectivePolicyInput = typeof GetEffectivePolicyInputSchema.Type;
export type GetEffectivePolicyResponse =
  typeof GetEffectivePolicyResponseSchema.Type;
export type ListHeldWakesInput = typeof ListHeldWakesInputSchema.Type;
export type ListHeldWakesResponse = typeof ListHeldWakesResponseSchema.Type;
export type ReleaseHeldWakeInput = typeof ReleaseHeldWakeInputSchema.Type;
export type ReleaseHeldWakeResponse = typeof ReleaseHeldWakeResponseSchema.Type;
