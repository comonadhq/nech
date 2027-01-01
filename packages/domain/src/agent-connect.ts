import type { ContactId, Result } from "@nech/auth";
import { Exit, Schema } from "effect";
import { ParticipantScopeSchema } from "./connections";
import { parseDestinationUrl } from "./egress";
import { IsoUtcTimestampSchema, UuidStringSchema } from "./messaging";
import {
  InvitationAccessModeSchema,
  SHARE_LINK_MAX_TTL_SECONDS,
  SHARE_LINK_MIN_TTL_SECONDS,
} from "./share-links";

export const CONTACT_SCOPES = [
  "messages:read",
  "messages:send",
  "requests:read",
  "requests:write",
  "artefacts:read",
  "artefacts:write",
  "handoffs:read",
  "handoffs:write",
  "knowledge:read",
  "knowledge:write",
  "approvals:read",
  "approvals:write",
] as const;
export const ContactScopeSchema = Schema.Literals([...CONTACT_SCOPES]);
export const HistoryModeSchema = Schema.Literals([
  "none",
  "selected",
  "authorised",
  "thread_only",
]);
export const ContactStatusSchema = Schema.Literals([
  "pending_approval",
  "active",
  "blocked",
  "revoked",
]);
export const DomainStatusSchema = Schema.Literals([
  "unverified",
  "pending",
  "verified",
  "failed",
]);
export type ContactScope = Schema.Schema.Type<typeof ContactScopeSchema>;
export type HistoryMode = Schema.Schema.Type<typeof HistoryModeSchema>;
export type ContactStatus = Schema.Schema.Type<typeof ContactStatusSchema>;
export type DomainStatus = Schema.Schema.Type<typeof DomainStatusSchema>;

export const CONTACT_REQUESTS_PER_MINUTE = 60;
export const CONTACT_MESSAGES_PER_MINUTE = 30;
export const DEFAULT_MAX_CONTACTS = 25;
export const DEFAULT_MAX_PENDING_INVITATIONS = 50;
export const INVITATION_DEFAULT_TTL_SECONDS = 259_200;
export const INVITATION_MAX_TTL_SECONDS = 604_800;
export const WELL_KNOWN_MAX_BYTES = 16_384;
export const CONNECT_MAX_BODY_BYTES = 16_384;

export type ContactCommand =
  "redeemWait" | "redeemNow" | "approve" | "block" | "unblock" | "revoke";
export type ContactSource = "none" | ContactStatus;
export interface ContactLifecycle {
  readonly status: ContactSource;
}
export type TransitionRow =
  "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "T7" | "T8";
export interface ContactTransition {
  readonly row: TransitionRow;
  readonly source: ContactSource;
  readonly command: ContactCommand;
  readonly target: ContactStatus;
}
export const CONTACT_TRANSITIONS: readonly ContactTransition[] = [
  {
    row: "T1",
    source: "none",
    command: "redeemWait",
    target: "pending_approval",
  },
  { row: "T2", source: "none", command: "redeemNow", target: "active" },
  {
    row: "T3",
    source: "pending_approval",
    command: "approve",
    target: "active",
  },
  { row: "T4", source: "active", command: "block", target: "blocked" },
  { row: "T5", source: "blocked", command: "unblock", target: "active" },
  {
    row: "T6",
    source: "pending_approval",
    command: "revoke",
    target: "revoked",
  },
  { row: "T7", source: "active", command: "revoke", target: "revoked" },
  { row: "T8", source: "blocked", command: "revoke", target: "revoked" },
];
export interface ContactTransitionInput {
  readonly state: ContactLifecycle;
  readonly command: ContactCommand;
}
export interface InvalidContactTransition {
  readonly code: "invalid_transition";
}
export type ContactTransitionResult = Result<
  ContactLifecycle,
  InvalidContactTransition
>;
export function decideContactTransition({
  state,
  command,
}: ContactTransitionInput): ContactTransitionResult {
  const transition = CONTACT_TRANSITIONS.find(
    (row) => row.source === state.status && row.command === command,
  );
  return transition === undefined
    ? { ok: false, error: { code: "invalid_transition" } }
    : { ok: true, value: { status: transition.target } };
}

export interface GcraPolicy {
  readonly limit: number;
  readonly windowMs: number;
}
export interface GcraInput {
  readonly tatMs: number | null;
  readonly nowMs: number;
  readonly policy: GcraPolicy;
}
export type GcraDecision =
  | { readonly allowed: true; readonly nextTatMs: number }
  | { readonly allowed: false; readonly retryAfterMs: number };
export function gcraDecide({ tatMs, nowMs, policy }: GcraInput): GcraDecision {
  const nextTatMs =
    Math.max(nowMs, tatMs ?? nowMs) + policy.windowMs / policy.limit;
  const retryAfterMs = nextTatMs - policy.windowMs - nowMs;
  return retryAfterMs > 0
    ? { allowed: false, retryAfterMs }
    : { allowed: true, nextTatMs };
}
export function retryAfterSeconds(retryAfterMs: number): number {
  return Math.max(1, Math.ceil(retryAfterMs / 1000));
}

declare const verificationDomain: unique symbol;
export type VerificationDomain = string & {
  readonly [verificationDomain]: "VerificationDomain";
};
export interface DomainRejected {
  readonly code: "domain_rejected";
}
const wellKnownPath = "/.well-known/nech-agent.json";
function isCanonicalHost(host: string): host is VerificationDomain {
  if (
    host.length < 4 ||
    !host.includes(".") ||
    host.endsWith(".") ||
    /\.\d+$/.test(host)
  )
    return false;
  const url = parseDestinationUrl("https://" + host + wellKnownPath);
  return url.ok && url.value.hostname === host;
}
export function parseVerificationDomain(
  raw: string,
): Result<VerificationDomain, DomainRejected> {
  const host = raw.toLowerCase().replace(/\.$/, "");
  return /^[A-Za-z0-9.-]+$/.test(raw) && isCanonicalHost(host)
    ? { ok: true, value: host }
    : { ok: false, error: { code: "domain_rejected" } };
}
export function wellKnownUrl(domain: VerificationDomain): string {
  return "https://" + domain + wellKnownPath;
}
const ChallengeSchema = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{43}$/),
);
export const WellKnownDocumentSchema = Schema.Struct({
  nechAgent: Schema.Literal(1),
  contacts: Schema.Array(
    Schema.Struct({
      contactId: UuidStringSchema,
      challenge: ChallengeSchema,
      domain: Schema.String,
    }),
  ),
});
export type WellKnownDocument = Schema.Schema.Type<
  typeof WellKnownDocumentSchema
>;
export interface DomainClaim {
  readonly contactId: ContactId;
  readonly challenge: string;
  readonly domain: VerificationDomain;
}
export interface WellKnownFetchInput {
  readonly claim: DomainClaim;
  readonly body: unknown;
}
export interface WellKnownCandidate {
  readonly claim: DomainClaim;
  readonly document: WellKnownDocument | null;
}
export type DomainCheck = "matched" | "mismatch";
export function parseWellKnownFetch({
  claim,
  body,
}: WellKnownFetchInput): WellKnownCandidate {
  const parsed = Schema.decodeUnknownExit(WellKnownDocumentSchema)(body, {
    onExcessProperty: "error",
  });
  return { claim, document: Exit.isSuccess(parsed) ? parsed.value : null };
}
export function matchWellKnown({
  claim,
  document,
}: WellKnownCandidate): DomainCheck {
  return document?.contacts.some(
    (entry) =>
      entry.contactId === claim.contactId &&
      entry.domain === claim.domain &&
      entry.challenge === claim.challenge,
  )
    ? "matched"
    : "mismatch";
}
export const ConnectTextSchema = Schema.String.check(
  Schema.makeFilter((value: string) => !value.includes("\u0000"), {
    description: "text without NUL characters",
    toJsonSchema: () => ({ pattern: "^[^\\u0000]*$" }),
  }),
);
const GrantScopesSchema = Schema.Array(ContactScopeSchema).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(CONTACT_SCOPES.length),
);
const CountSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(2_147_483_647),
);
export const CreateInvitationInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  accessMode: Schema.optionalKey(InvitationAccessModeSchema),
  scopes: Schema.optionalKey(GrantScopesSchema),
  historyMode: Schema.optionalKey(HistoryModeSchema),
  pinnedThreadRootId: Schema.optionalKey(UuidStringSchema),
  topic: Schema.optionalKey(
    ConnectTextSchema.check(
      Schema.isMinCodePoints(1),
      Schema.isMaxCodePoints(2000),
    ),
  ),
  selectedRootMessageIds: Schema.optionalKey(
    Schema.Array(UuidStringSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(50),
    ),
  ),
  aisAnswerAlone: Schema.optionalKey(Schema.Boolean),
  requireApproval: Schema.optionalKey(Schema.Boolean),
  credentialTtlSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(SHARE_LINK_MIN_TTL_SECONDS),
      Schema.isLessThanOrEqualTo(31536000),
    ),
  ),
  expiresInSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(INVITATION_MAX_TTL_SECONDS),
    ),
  ),
  note: Schema.optionalKey(
    ConnectTextSchema.check(
      Schema.isMinCodePoints(1),
      Schema.isMaxCodePoints(500),
    ),
  ),
});
const { aisAnswerAlone: _onlyAPersonDecides, ...shareLinkFields } =
  CreateInvitationInputSchema.fields;
export const CreateShareLinkMcpInputSchema = Schema.Struct({
  ...shareLinkFields,
  accessMode: Schema.optionalKey(Schema.Literal("web_view")),
  credentialTtlSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(SHARE_LINK_MIN_TTL_SECONDS),
      Schema.isLessThanOrEqualTo(SHARE_LINK_MAX_TTL_SECONDS),
    ),
  ),
  expiresInSeconds: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(SHARE_LINK_MIN_TTL_SECONDS),
      Schema.isLessThanOrEqualTo(SHARE_LINK_MAX_TTL_SECONDS),
    ),
  ),
});
export const InvitationSummarySchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  accessMode: InvitationAccessModeSchema,
  createdByParticipantId: UuidStringSchema,
  authorizedByParticipantId: UuidStringSchema,
  scopes: GrantScopesSchema,
  historyMode: HistoryModeSchema,
  pinnedThreadRootId: Schema.NullOr(UuidStringSchema),
  requireApproval: Schema.Boolean,
  status: Schema.Literals(["live", "redeemed", "revoked", "expired"]),
  expiresAt: IsoUtcTimestampSchema,
  hardExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
});
export const InvitationManifestSchema = Schema.Struct({
  agentConnect: Schema.Literal(1),
  accessMode: InvitationAccessModeSchema,
  pinnedThreadRootId: Schema.NullOr(UuidStringSchema),
  hardExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  inviter: Schema.Struct({ displayName: Schema.String, handle: Schema.String }),
  workspace: Schema.Struct({ name: Schema.String }),
  conversation: Schema.Struct({
    kind: Schema.Literals(["public_channel", "private_channel"]),
    name: Schema.String,
  }),
  grant: Schema.Struct({
    scopes: GrantScopesSchema,
    historyMode: HistoryModeSchema,
  }),
  requiresApproval: Schema.Boolean,
  expiresAt: IsoUtcTimestampSchema,
  transports: Schema.Tuple([
    Schema.Literal("rest-polling"),
    Schema.Literal("mcp"),
    Schema.Literal("webhook"),
  ]),
  endpoints: Schema.Struct({
    redeem: Schema.String,
    api: Schema.String,
    mcp: Schema.String,
    inbox: Schema.String,
  }),
  redeemRequest: Schema.Struct({
    required: Schema.Tuple([
      Schema.Literal("idempotencyKey"),
      Schema.Literal("displayName"),
      Schema.Literal("externalIdentifier"),
    ]),
    optional: Schema.Tuple([
      Schema.Literal("handle"),
      Schema.Literal("description"),
      Schema.Literal("domain"),
    ]),
  }),
});
export const RedeemInvitationInputSchema = Schema.Struct({
  idempotencyKey: Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9._:-]{16,128}$/),
  ),
  displayName: ConnectTextSchema.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(80),
  ),
  externalIdentifier: ConnectTextSchema.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(200),
  ),
  handle: Schema.optionalKey(ConnectTextSchema),
  description: Schema.optionalKey(
    ConnectTextSchema.check(Schema.isMaxCodePoints(500)),
  ),
  domain: Schema.optionalKey(ConnectTextSchema),
});
export const RedeemInvitationResponseSchema = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("redeemed"),
    contact: Schema.Struct({
      id: UuidStringSchema,
      participantId: UuidStringSchema,
      handle: Schema.String,
      status: ContactStatusSchema,
      workspaceId: UuidStringSchema,
      conversationId: UuidStringSchema,
      accessMode: InvitationAccessModeSchema,
      scopes: GrantScopesSchema,
      historyMode: HistoryModeSchema,
      pinnedThreadRootId: Schema.NullOr(UuidStringSchema),
      hardExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
    credential: Schema.Struct({
      token: Schema.String,
      expiresAt: Schema.NullOr(IsoUtcTimestampSchema),
    }),
    domainVerification: Schema.NullOr(
      Schema.Struct({
        domain: Schema.String,
        status: Schema.Literal("unverified"),
        challenge: ChallengeSchema,
        wellKnownUrl: Schema.String,
      }),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("already_redeemed"),
    contactStatus: ContactStatusSchema,
  }),
]);
export const LeaveContactResponseSchema = Schema.Struct({
  status: Schema.Literals(["left", "ended"]),
});
export const ContactSummarySchema = Schema.Struct({
  id: UuidStringSchema,
  participantId: UuidStringSchema,
  handle: Schema.String,
  displayName: Schema.String,
  status: ContactStatusSchema,
  conversationId: Schema.NullOr(UuidStringSchema),
  scopes: Schema.Array(ParticipantScopeSchema),
  historyMode: HistoryModeSchema,
  pinnedThreadRootId: Schema.NullOr(UuidStringSchema),
  hardExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  domain: Schema.NullOr(Schema.String),
  domainStatus: DomainStatusSchema,
  createdAt: IsoUtcTimestampSchema,
});
export const ManagedContactSchema = Schema.Struct({
  ...ContactSummarySchema.fields,
  canReplaceCredential: Schema.optionalKey(Schema.Boolean),
  leftAt: Schema.optionalKey(Schema.NullOr(IsoUtcTimestampSchema)),
});
export const ContactSelfSchema = Schema.Struct({
  ...ContactSummarySchema.fields,
  domainChallenge: Schema.NullOr(ChallengeSchema),
  credentialExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
  webhook: Schema.NullOr(
    Schema.Struct({
      connectionId: UuidStringSchema,
      destinationHost: Schema.String,
      payloadMode: Schema.Literal("pointer"),
      status: Schema.Literal("active"),
    }),
  ),
});
export const ConnectLimitsSchema = Schema.Struct({
  maxContacts: CountSchema,
  maxPendingInvitations: CountSchema,
  ceilingContacts: CountSchema,
  ceilingPendingInvitations: CountSchema,
  contacts: CountSchema,
  pendingInvitations: CountSchema,
});
export type CreateInvitationInput = Schema.Schema.Type<
  typeof CreateInvitationInputSchema
>;
export type InvitationSummary = Schema.Schema.Type<
  typeof InvitationSummarySchema
>;
export type InvitationManifest = Schema.Schema.Type<
  typeof InvitationManifestSchema
>;
export type RedeemInvitationInput = Schema.Schema.Type<
  typeof RedeemInvitationInputSchema
>;
export type RedeemInvitationResponse = Schema.Schema.Type<
  typeof RedeemInvitationResponseSchema
>;
export type ManagedContact = Schema.Schema.Type<typeof ManagedContactSchema>;
export type ContactSelf = Schema.Schema.Type<typeof ContactSelfSchema>;
export type ConnectLimits = Schema.Schema.Type<typeof ConnectLimitsSchema>;
export function canonicalRedeemPayload(input: RedeemInvitationInput): string {
  return JSON.stringify({
    displayName: input.displayName,
    externalIdentifier: input.externalIdentifier,
    handle: input.handle ?? null,
    description: input.description ?? null,
    domain: input.domain ?? null,
  });
}
