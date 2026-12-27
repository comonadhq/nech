import type * as Contract from "@nech/contracts";
import type {
  PolicyLayerRulesDto,
  PolicyTargetDto,
  SetPolicyInputDto,
} from "@nech/contracts";
import { statuses } from "./approvals-model";
import { UUID_PATTERN } from "./return-url";
import { isRecord } from "./shared";
import { fetchWorkspaceApi } from "./workspace-fetch";
declare const utcClock: unique symbol;
export type UtcClock = string & { readonly [utcClock]: true };
export type QuietMinute = number;

export interface PolicyViewer {
  readonly role: "owner" | "admin" | "member";
  readonly managedConversationIds: ReadonlySet<string>;
  readonly channelIds: ReadonlySet<string>;
}

export type QuietDraft =
  | { readonly kind: "none" }
  | { readonly kind: "window"; readonly start: string; readonly end: string };
export type PolicyField =
  Exclude<keyof PolicyLayerRulesDto, "quietWindow" | "quietWindows"> | "quiet";
export interface PolicyForm {
  readonly rules: PolicyLayerRulesDto;
  readonly quiet: QuietDraft;
}
export function formOf({ rules }: SavedPolicy): PolicyForm {
  const window = rules.quietWindow ?? rules.quietWindows?.[0];
  if (window === undefined) return { rules, quiet: { kind: "none" } };
  const [start, end] = [window.startMinute, window.endMinute];
  return {
    rules,
    quiet: {
      kind: "window",
      start: minutesToClock(start),
      end: minutesToClock(end),
    },
  };
}
export function wordsOfField(form: PolicyForm, field: PolicyField): string {
  if (field === "paused") return form.rules.paused === true ? "on" : "off";
  if (field !== "quiet") {
    const value = form.rules[field] ?? "";
    return String(Array.isArray(value) ? value.toSorted() : value) || "not set";
  }
  return form.quiet.kind === "none"
    ? "not set"
    : `${form.quiet.start} to ${form.quiet.end} UTC`;
}
export type SavedPolicy = Pick<
  Contract.SetPolicyResponseDto,
  "version" | "rules"
>;
export const NO_POLICY: SavedPolicy = { version: 0, rules: {} };
interface PolicyDraft extends PolicyForm {
  readonly base: SavedPolicy;
}
export type PolicyDraftState =
  | { readonly kind: "viewing"; readonly saved: SavedPolicy }
  | (PolicyDraft & { readonly kind: "editing" })
  | (PolicyDraft & {
      readonly kind: "conflict";
      readonly newest: SavedPolicy;
      readonly choices: Partial<Record<PolicyField, "mine" | "saved">>;
    });
export type PolicyFieldErrors = Readonly<
  Partial<Record<"quietStart" | "quietEnd" | "rules", string>>
>;

type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
function isClock(text: string): text is UtcClock {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}
export function parseUtcClock(text: string) {
  return isClock(text) ? text : undefined;
}
export function minutesToClock(minute: QuietMinute): UtcClock {
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = parseUtcClock(
    pad(Math.floor(minute / 60)) + ":" + pad(minute % 60),
  );
  if (!clock) throw new RangeError("Invalid minute");
  return clock;
}
export function clockToMinutes(clock: UtcClock) {
  return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
}
function managingChannelId(
  viewer: PolicyViewer,
  target: PolicyTargetDto,
  requestConversationId: string | null,
): string | null {
  switch (target.scope) {
    case "workspace":
    case "participant":
      return null;
    case "channel":
      return target.conversationId;
    case "request":
      return requestConversationId !== null &&
        viewer.channelIds.has(requestConversationId)
        ? requestConversationId
        : null;
    default: {
      const unreachable: never = target;
      return unreachable;
    }
  }
}
export function canEditPolicy(
  viewer: PolicyViewer,
  target: PolicyTargetDto,
  requestConversationId: string | null,
) {
  const channelId = managingChannelId(viewer, target, requestConversationId);
  return channelId === null
    ? viewer.role !== "member"
    : viewer.managedConversationIds.has(channelId);
}
export function describePolicyEditors(
  viewer: PolicyViewer,
  target: PolicyTargetDto,
  requestConversationId: string | null,
) {
  return managingChannelId(viewer, target, requestConversationId) === null
    ? "Only an owner or admin of the Workspace can change this Policy."
    : "Only a person who manages this Channel can change this Policy.";
}
export function openPolicyDraft(
  state: PolicyDraftState,
  viewer: PolicyViewer,
  target: PolicyTargetDto,
  requestConversationId: string | null,
): PolicyDraftState {
  return state.kind === "viewing" &&
    canEditPolicy(viewer, target, requestConversationId)
    ? {
        kind: "editing",
        base: state.saved,
        ...formOf(state.saved),
      }
    : state;
}
export function toSetPolicyInput(
  state: PolicyDraftState,
  target: PolicyTargetDto,
): Result<SetPolicyInputDto, PolicyFieldErrors> {
  if (state.kind !== "editing")
    return { ok: false, error: { rules: "Open the editor first." } };
  const { quietWindow: _, quietWindows: _windows, ...rules } = state.rules;
  const input = { target, expectedVersion: state.base.version, rules };
  if (
    wordsOfField(state, "quiet") === wordsOfField(formOf(state.base), "quiet")
  )
    return { ok: true, value: { ...input, rules: state.rules } };
  if (state.quiet.kind === "none") return { ok: true, value: input };
  const start = parseUtcClock(state.quiet.start),
    end = parseUtcClock(state.quiet.end);
  if (!start || !end || start === end)
    return {
      ok: false,
      error: {
        quietStart: "Use distinct HH:MM times.",
        quietEnd: "Use distinct HH:MM times.",
      },
    };
  return {
    ok: true,
    value: {
      ...input,
      rules: {
        ...rules,
        quietWindow: {
          startMinute: clockToMinutes(start),
          endMinute: clockToMinutes(end),
        },
      },
    },
  };
}
export function onPolicyConflict(
  state: PolicyDraftState,
  newest: SavedPolicy,
): PolicyDraftState {
  return state.kind === "editing"
    ? { ...state, kind: "conflict", newest, choices: {} }
    : state;
}
export function onPolicyRefresh(
  state: PolicyDraftState,
  read: SavedPolicy,
): PolicyDraftState {
  if (state.kind === "viewing" && read.version > state.saved.version)
    return { kind: "viewing", saved: read };
  return state;
}
export function discardPolicyDraft(state: PolicyDraftState): PolicyDraftState {
  switch (state.kind) {
    case "viewing":
      return state;
    case "editing":
      return { kind: "viewing", saved: state.base };
    case "conflict":
      return { kind: "viewing", saved: state.newest };
    default: {
      const unreachable: never = state;
      return unreachable;
    }
  }
}
export function policyTargetKey(target: PolicyTargetDto): string {
  switch (target.scope) {
    case "workspace":
      return target.scope;
    case "participant":
      return target.participantId;
    case "request":
      return target.requestId;
    case "channel":
      return target.conversationId;
  }
  const unreachable: never = target;
  return unreachable;
}
export function policyMatchesTarget(
  row: Contract.ListPoliciesResponseDto["items"][number],
  target: PolicyTargetDto,
): boolean {
  return (
    row.target.scope === target.scope &&
    policyTargetKey(row.target) === policyTargetKey(target)
  );
}
export function resolvePolicyTarget(
  scope: string,
  ids: {
    readonly conversationId: string | null;
    readonly participantId: string | null;
    readonly requestId: string | null;
  },
): PolicyTargetDto | null {
  if (scope === "workspace") return { scope };
  if (scope === "participant" && ids.participantId)
    return { scope, participantId: ids.participantId };
  if (scope === "channel" && ids.conversationId)
    return { scope, conversationId: ids.conversationId };
  if (scope === "request" && ids.requestId)
    return { scope, requestId: ids.requestId };
  return null;
}
export async function findPolicyAcrossPages<E>(
  target: PolicyTargetDto,
  fetchPage: (
    cursor: string | undefined,
  ) => Promise<
    | { readonly ok: true; readonly data: Contract.ListPoliciesResponseDto }
    | { readonly ok: false; readonly error: E }
  >,
  maxPages = 50,
): Promise<
  | {
      readonly ok: true;
      readonly policy: Contract.ListPoliciesResponseDto["items"][number] | null;
      readonly items: readonly Contract.ListPoliciesResponseDto["items"][number][];
    }
  | { readonly ok: false; readonly error: E }
> {
  const items: Contract.ListPoliciesResponseDto["items"][number][] = [];
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await fetchPage(cursor);
    if (!result.ok) return result;
    let found: Contract.ListPoliciesResponseDto["items"][number] | null = null;
    for (const row of result.data.items) {
      if (!seenIds.has(row.policyId)) {
        seenIds.add(row.policyId);
        items.push(row);
      }
      if (found === null && policyMatchesTarget(row, target)) found = row;
    }
    if (found !== null) return { ok: true, policy: found, items };
    const next = result.data.nextCursor;
    if (next === null || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }
  return { ok: true, policy: null, items };
}
type Check = (value: unknown) => boolean;
const string: Check = (v) => typeof v === "string";
const id: Check = (v) => typeof v === "string" && UUID_PATTERN.test(v);
const integer: Check = (v) => Number.isSafeInteger(v);
const flag: Check = (v) => typeof v === "boolean";
const nullable =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);
const optional =
  (check: Check): Check =>
  (v) =>
    v === undefined || check(v);
const list =
  (check: Check): Check =>
  (v) =>
    Array.isArray(v) && v.every(check);
const oneOf =
  (...choices: string[]): Check =>
  (v) =>
    typeof v === "string" && choices.includes(v);
function shape<T>(fields: Readonly<Record<string, Check>>) {
  return (v: unknown): v is T =>
    isRecord(v) &&
    Object.keys(v).every((k) => Object.hasOwn(fields, k)) &&
    Object.entries(fields).every(([k, test]) => test(v[k]));
}
const windowFields = shape({ startMinute: integer, endMinute: integer });
const rules = {
  approvalRequiredActions: list(string),
  blockedActions: list(string),
  burstPerMinute: integer,
  maxApprovalTtlSeconds: integer,
  maxHopDepth: integer,
  maxWorkflowMessages: integer,
  paused: flag,
  quietWindows: list(windowFields),
  wakeMode: oneOf("manual", "mentions_and_requests", "all_messages"),
  wakeRatePerMinute: nullable(integer),
};
const layer = shape({
  ...Object.fromEntries(
    Object.entries(rules).map(([key, test]) => [key, optional(test)]),
  ),
  quietWindow: optional(windowFields),
});
const target: Check = (v) =>
  shape({ scope: oneOf("workspace") })(v) ||
  shape({ scope: oneOf("channel"), conversationId: id })(v) ||
  shape({ scope: oneOf("request"), requestId: id })(v) ||
  shape({ scope: oneOf("participant"), participantId: id })(v);
const policy = { policyId: id, rules: layer, target, version: integer };
const status = oneOf(...statuses);
const approval = {
  action: string,
  approvalId: id,
  artefactSha256: nullable(string),
  artefactVersionId: nullable(id),
  consequences: string,
  consumedAt: nullable(string),
  conversationId: id,
  createdAt: string,
  decidedAt: nullable(string),
  expiresAt: string,
  handoffId: nullable(id),
  parameters: isRecord,
  parametersSha256: string,
  reason: string,
  requestId: nullable(id),
  requesterParticipantId: id,
  requiredApproverParticipantId: id,
  status,
  terminalAt: nullable(string),
};
const binding = shape({
  adapterId: id,
  bindingId: id,
  emailAddress: nullable(string),
  kind: string,
  participantId: id,
  revokedAt: nullable(string),
  status: string,
  telegramUserId: nullable(integer),
  verifiedAt: string,
});
const kind = oneOf("email", "telegram");
const adapter = {
  adapterId: id,
  displayName: string,
  emailReplyDomain: nullable(string),
  kind,
  telegramBotUsername: nullable(string),
};
const page = {
  cursor: optional(id),
  limit: optional(
    (v) => typeof v === "number" && integer(v) && v >= 1 && v <= 200,
  ),
};
const nextCursor = nullable(string);
const outcome = { outcome: string };
const empty = {};
const held = { connectionId: id, conversationId: id };
const heldWake = shape({
  ...held,
  firstHeldAt: string,
  heldCount: integer,
  heldWakeId: id,
  holdReason: oneOf("paused", "quiet", "rate"),
  lastHeldAt: string,
  latestMessageId: id,
  latestSequence: string,
  releaseAfter: nullable(string),
});
const version: Check = (v) => typeof v === "number" && integer(v) && v >= 0;

export const governanceInputs = {
  listApprovals: shape<Contract.ListApprovalsInputDto>({
    ...page,
    status: optional(status),
    conversationId: optional(id),
  }),
  getApproval: shape<Contract.GetApprovalInputDto>({ approvalId: id }),
  decideApproval: shape<Contract.DecideApprovalInputDto>({
    approvalId: id,
    decision: oneOf("approve", "decline", "request_clarification"),
    note: optional(
      (v) => typeof v === "string" && Array.from(v).length <= 2000,
    ),
    idempotencyKey: (v) =>
      typeof v === "string" && v.length > 0 && v.length <= 256,
  }),
  cancelApproval: shape<Contract.CancelApprovalInputDto>({ approvalId: id }),
  listPolicies: shape<Contract.ListPoliciesInputDto>({
    ...page,
    conversationId: optional(id),
    scope: optional(oneOf("workspace", "participant", "channel", "request")),
  }),
  setPolicy: shape<Contract.SetPolicyInputDto>({
    target,
    rules: layer,
    expectedVersion: version,
  }),
  getEffectivePolicy: shape<Contract.GetEffectivePolicyInputDto>({
    conversationId: id,
    requestId: optional(id),
  }),
  listHeldWakes: shape<Contract.ListHeldWakesInputDto>({
    ...page,
    connectionId: optional(id),
  }),
  releaseHeldWake: shape<Contract.ReleaseHeldWakeInputDto>(held),
  listAdapters: shape<Contract.ListAdaptersInputDto>(empty),
  setAdapter: shape<Contract.SetAdapterInputDto>({
    adapterId: nullable(id),
    expectedVersion: version,
    kind,
    settings: shape({
      displayName: string,
      emailFrom: optional(string),
      emailReplyDomain: optional(string),
      status: optional(oneOf("active", "disabled")),
      telegramBotUsername: optional(string),
    }),
  }),
  setAdapterCredential: shape<Contract.SetAdapterCredentialInputDto>({
    adapterId: id,
    purpose: oneOf(
      "resend_api_key",
      "resend_webhook_secret",
      "telegram_bot_token",
      "telegram_secret_token",
      "reply_token_key",
    ),
    secret: string,
  }),
  listAdapterBindings: shape<Contract.ListAdapterBindingsInputDto>({
    adapterId: id,
  }),
  revokeAdapterBinding: shape<Contract.RevokeAdapterBindingInputDto>({
    bindingId: id,
  }),
  listAvailableAdapters: shape<Contract.ListAvailableAdaptersInputDto>(empty),
  listMyAdapterBindings: shape<Contract.ListMyAdapterBindingsInputDto>(empty),
  bindMyEmailAdapter: shape<Contract.BindMyEmailAdapterInputDto>({
    adapterId: id,
    email: string,
  }),
  createMyAdapterLinkCode: shape<Contract.CreateMyAdapterLinkCodeInputDto>({
    adapterId: id,
  }),
  revokeMyAdapterBinding: shape<Contract.RevokeMyAdapterBindingInputDto>({
    bindingId: id,
  }),
};
export const governanceResponses = {
  listApprovals: shape<Contract.ListApprovalsResponseDto>({
    items: list(shape(approval)),
    nextCursor,
  }),
  getApproval: shape<Contract.GetApprovalResponseDto>(approval),
  decideApproval: shape<Contract.DecideApprovalResponseDto>({
    approvalId: id,
    messageId: id,
    replayed: flag,
    status,
  }),
  cancelApproval: shape<Contract.CancelApprovalResponseDto>({
    approvalId: id,
    status: oneOf("cancelled"),
  }),
  listPolicies: shape<Contract.ListPoliciesResponseDto>({
    items: list(shape(policy)),
    nextCursor,
  }),
  setPolicy: shape<Contract.SetPolicyResponseDto>(policy),
  getEffectivePolicy: shape<Contract.GetEffectivePolicyResponseDto>({
    rules: shape(rules),
    versions: (v) => isRecord(v) && Object.values(v).every(integer),
  }),
  listHeldWakes: shape<Contract.ListHeldWakesResponseDto>({
    items: list(heldWake),
    nextCursor,
  }),
  releaseHeldWake: (v: unknown): v is Contract.ReleaseHeldWakeResponseDto =>
    shape({ outcome: oneOf("released"), outboxId: id })(v) ||
    shape({
      outcome: oneOf("missing", "busy", "dropped", "held"),
      outboxId: (v) => v === null,
    })(v),
  listAdapters: shape<Contract.ListAdaptersResponseDto>({
    adapters: list(
      shape({
        ...adapter,
        emailFrom: nullable(string),
        status: string,
        version,
      }),
    ),
  }),
  setAdapter: shape<Contract.SetAdapterResponseDto>({ adapterId: id, version }),
  setAdapterCredential:
    shape<Contract.SetAdapterCredentialResponseDto>(outcome),
  listAdapterBindings: shape<Contract.ListAdapterBindingsResponseDto>({
    bindings: list(binding),
  }),
  revokeAdapterBinding:
    shape<Contract.RevokeAdapterBindingResponseDto>(outcome),
  listAvailableAdapters: shape<Contract.ListAvailableAdaptersResponseDto>({
    adapters: list(shape(adapter)),
  }),
  listMyAdapterBindings: shape<Contract.ListMyAdapterBindingsResponseDto>({
    bindings: list(binding),
  }),
  bindMyEmailAdapter: shape<Contract.BindMyEmailAdapterResponseDto>({
    bindingId: id,
  }),
  createMyAdapterLinkCode: shape<Contract.CreateMyAdapterLinkCodeResponseDto>({
    code: string,
    expiresAt: string,
  }),
  revokeMyAdapterBinding:
    shape<Contract.RevokeMyAdapterBindingResponseDto>(outcome),
};
export async function workspaceRequest(
  slug: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
) {
  try {
    const response = await fetchWorkspaceApi(
      "/api/workspaces/" + encodeURIComponent(slug) + "/" + path,
      {
        cache: "no-store",
        signal: signal ?? null,
        ...(body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      },
    );
    if (response.status === 401) {
      window.location.assign("/login");
      return { status: 401, data: undefined };
    }
    const data: unknown = await response.json().catch(() => undefined);
    return { status: response.status, data };
  } catch {
    return { status: null, data: undefined };
  }
}
