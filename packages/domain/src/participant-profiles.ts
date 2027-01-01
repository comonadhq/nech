import { removeHiddenCharacters } from "@nech/contracts";
import type { QuotaExceeded } from "./billing";
import {
  type OutboxId,
  parseParticipantId,
  type ParticipantId,
  type ParticipantScope,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { Data, Effect, Schema } from "effect";
import { ParticipantScopeSchema } from "./connections";
import {
  Conflict,
  Forbidden,
  HANDLE_PATTERN,
  HandleSchema,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_HANDLE_LENGTH,
  MAX_INT4,
  MIN_HANDLE_LENGTH,
  OutputEncodingFailure,
  PrimaryProviderSchema,
  RESERVED_HANDLE_SET,
  RESERVED_HANDLES,
  StorageUnavailable,
  TAG_PATTERN,
  TagSchema,
  Unauthenticated,
  UuidStringSchema,
} from "./messaging";

export {
  HANDLE_PATTERN,
  HandleSchema,
  MAX_HANDLE_LENGTH,
  MIN_HANDLE_LENGTH,
  RESERVED_HANDLE_SET,
  RESERVED_HANDLES,
  TAG_PATTERN,
  TagSchema,
};

export const MAX_PROFILE_DESCRIPTION_CODE_POINTS = 500;
export const MAX_PROFILE_CAPABILITIES = 32;
export const MAX_PROFILE_KNOWLEDGE_DOMAINS = 32;
export const MAX_REQUEST_REQUIRED_CAPABILITIES = 16;
export const MAX_KNOWLEDGE_DOMAINS = 8;
export const MAX_DISCOVERY_QUERY_CODE_POINTS = 200;
export const MAX_DISCOVERY_FILTER_TAGS = 8;
export const DEFAULT_DISCOVERY_LIMIT = 50;
export const MAX_DISCOVERY_LIMIT = 50;

export const PARTICIPANT_KIND_VALUES = [
  "human",
  "agent",
  "service",
  "external_contact",
] as const;
export const ParticipantKindSchema = Schema.Literals([
  ...PARTICIPANT_KIND_VALUES,
]);
export type ParticipantKind = (typeof PARTICIPANT_KIND_VALUES)[number];

export const DISCOVERY_PARTICIPANT_KIND_VALUES = [
  "human",
  "agent",
  "service",
] as const;
export const DiscoveryParticipantKindSchema = Schema.Literals([
  ...DISCOVERY_PARTICIPANT_KIND_VALUES,
]);
export type DiscoveryParticipantKind =
  (typeof DISCOVERY_PARTICIPANT_KIND_VALUES)[number];

export const PARTICIPANT_ROLE_VALUES = [
  "owner",
  "admin",
  "member",
  "contact",
] as const;
export const ParticipantRoleSchema = Schema.Literals([
  ...PARTICIPANT_ROLE_VALUES,
]);
export type ParticipantRole = (typeof PARTICIPANT_ROLE_VALUES)[number];

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NON_BLANK_PATTERN = /^\s*\S[\s\S]*$/;

const ProfileDescriptionSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_PROFILE_DESCRIPTION_CODE_POINTS),
  Schema.makeFilter(
    (value: string) => !value.includes("\u0000") && value.isWellFormed(),
    {
      description:
        "string must contain well-formed Unicode without NUL characters",
      toJsonSchema: () => ({}),
    },
  ),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const DiscoveryQueryTextSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_DISCOVERY_QUERY_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export class ParticipantUnavailable extends Data.TaggedError(
  "ParticipantUnavailable",
)<{
  readonly reason: string;
}> {}

export class HandleTaken extends Data.TaggedError("HandleTaken")<{
  readonly reason: string;
}> {}

export type ParticipantProfileFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ParticipantUnavailable
  | HandleTaken
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

function compareAsciiCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function normalizeHandle(raw: string): Result<string, string> {
  const normalized = raw.trim().toLowerCase();
  if (
    normalized.length < MIN_HANDLE_LENGTH ||
    normalized.length > MAX_HANDLE_LENGTH ||
    !HANDLE_PATTERN.test(normalized)
  ) {
    return {
      ok: false,
      error: `handle must be ${MIN_HANDLE_LENGTH}..${MAX_HANDLE_LENGTH} lowercase ASCII characters matching ${HANDLE_PATTERN.source}`,
    };
  }
  if (RESERVED_HANDLE_SET.has(normalized)) {
    return { ok: false, error: `handle "${normalized}" is reserved` };
  }
  return { ok: true, value: normalized };
}

export function normalizeTags(
  raw: readonly string[],
  max: number,
  label: string,
): Result<readonly string[], string> {
  const unique = new Set<string>();
  for (const item of raw) {
    const normalized = item.trim().toLowerCase();
    if (!TAG_PATTERN.test(normalized)) {
      return {
        ok: false,
        error: `${label} entries must match ${TAG_PATTERN.source}`,
      };
    }
    unique.add(normalized);
  }
  const sorted = [...unique].sort(compareAsciiCodeUnit);
  if (sorted.length > max) {
    return {
      ok: false,
      error: `${label} must contain at most ${max} unique tags`,
    };
  }
  return { ok: true, value: sorted };
}

export const ParticipantProfileSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: Schema.String,
  kind: ParticipantKindSchema,
  role: ParticipantRoleSchema,
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  description: Schema.NullOr(Schema.String),
  capabilities: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_PROFILE_CAPABILITIES),
  ),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_PROFILE_KNOWLEDGE_DOMAINS),
  ),
  profileRevision: NonNegativeIntSchema,
  active: Schema.Boolean,
  primaryProvider: Schema.optionalKey(Schema.NullOr(PrimaryProviderSchema)),
});

export const KnowledgeSourceProfileSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: Schema.String,
  kind: ParticipantKindSchema,
  role: ParticipantRoleSchema,
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  description: Schema.NullOr(Schema.String),
  capabilities: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_PROFILE_CAPABILITIES),
  ),
  knowledgeDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_PROFILE_KNOWLEDGE_DOMAINS),
  ),
  profileRevision: NonNegativeIntSchema,
  active: Schema.Boolean,
  primaryProvider: Schema.optionalKey(Schema.NullOr(PrimaryProviderSchema)),
  matchedDomains: Schema.Array(TagSchema).check(
    Schema.isMaxLength(MAX_DISCOVERY_FILTER_TAGS),
  ),
});

export const GetParticipantInputSchema = Schema.Struct({
  participantId: UuidStringSchema,
});

export const GetParticipantResponseSchema = Schema.Struct({
  participant: ParticipantProfileSchema,
});

export const PRINCIPAL_KIND_VALUES = [
  "human",
  "machine",
  "external-contact",
] as const;
export const PrincipalKindSchema = Schema.Literals([...PRINCIPAL_KIND_VALUES]);
export type PrincipalKind = (typeof PRINCIPAL_KIND_VALUES)[number];

export const GetSelfProfileInputSchema = Schema.Record(
  Schema.String,
  Schema.Never,
);

export const GetSelfProfileResponseSchema = Schema.Struct({
  workspaceId: UuidStringSchema,
  participant: ParticipantProfileSchema,
  principalKind: PrincipalKindSchema,
  scopes: Schema.Array(ParticipantScopeSchema),
  sandbox: Schema.optionalKey(
    Schema.Struct({
      label: Schema.NullOr(Schema.String),
      allowedConversationIds: Schema.Array(UuidStringSchema),
      expiresAt: IsoUtcTimestampSchema,
    }),
  ),
  credentialExpiresAt: Schema.NullOr(IsoUtcTimestampSchema),
});

export const FindAgentsInputSchema = Schema.Struct({
  capabilities: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_DISCOVERY_FILTER_TAGS),
    ),
  ),
  query: Schema.optionalKey(DiscoveryQueryTextSchema),
  kinds: Schema.optionalKey(
    Schema.Array(DiscoveryParticipantKindSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(DISCOVERY_PARTICIPANT_KIND_VALUES.length),
    ),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_DISCOVERY_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
});

export const FindAgentsResponseSchema = Schema.Struct({
  agents: Schema.Array(ParticipantProfileSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export const FindKnowledgeSourcesInputSchema = Schema.Struct({
  domains: Schema.NonEmptyArray(Schema.String).check(
    Schema.isMaxLength(MAX_DISCOVERY_FILTER_TAGS),
  ),
  kinds: Schema.optionalKey(
    Schema.Array(DiscoveryParticipantKindSchema).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(DISCOVERY_PARTICIPANT_KIND_VALUES.length),
    ),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_DISCOVERY_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
});

export const FindKnowledgeSourcesResponseSchema = Schema.Struct({
  sources: Schema.Array(KnowledgeSourceProfileSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export const UpdateParticipantProfileInputSchema = Schema.Struct({
  handle: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.NullOr(ProfileDescriptionSchema)),
  capabilities: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_PROFILE_CAPABILITIES * 2),
    ),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_PROFILE_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  expectedRevision: Schema.optionalKey(NonNegativeIntSchema),
});

export const UpdateParticipantProfileResponseSchema = Schema.Struct({
  participant: ParticipantProfileSchema,
});

export const RenameAgentInputSchema = Schema.Struct({
  participantId: UuidStringSchema,
  displayName: Schema.String,
  expectedRevision: NonNegativeIntSchema,
});
export const RenameAgentResponseSchema = UpdateParticipantProfileResponseSchema;
export type RenameAgentInput = Schema.Schema.Type<
  typeof RenameAgentInputSchema
>;
export type RenameAgentResponse = Schema.Schema.Type<
  typeof RenameAgentResponseSchema
>;
export type RenameAgentCommand = Omit<RenameAgentInput, "participantId"> & {
  readonly participantId: ParticipantId;
};

export type AgentNicknameResult = Result<string, string>;

export function normalizeAgentDisplayName(raw: string): AgentNicknameResult {
  const value = raw.trim();
  if (!value || Array.from(value).length > 120 || /\p{Cc}/u.test(raw)) {
    return {
      ok: false,
      error:
        "Agent nickname must contain 1 to 120 characters without control characters",
    };
  }
  return { ok: true, value };
}
export function agentRenameAuthority(
  role: "owner" | "admin" | "member",
  actor: string,
  target: {
    readonly active: boolean;
    readonly kind: string;
    readonly ownerParticipantId: string | null;
  },
) {
  if (!target.active || (target.kind !== "agent" && target.kind !== "service"))
    return null;
  if (target.kind === "agent" && target.ownerParticipantId === actor)
    return "via_owner";
  return role === "member" ? null : "via_admin";
}
export function parseRenameAgentCommand(
  input: RenameAgentInput,
): Effect.Effect<RenameAgentCommand, InvalidInput> {
  const participantId = parseParticipantId(input.participantId);
  if (!participantId.ok) return failInvalid("invalid participantId");
  if (input.expectedRevision > MAX_INT4)
    return failInvalid("invalid expectedRevision");
  const name = normalizeAgentDisplayName(input.displayName);
  if (!name.ok) return failInvalid(name.error);
  return Effect.succeed({
    participantId: participantId.value,
    displayName: name.value,
    expectedRevision: input.expectedRevision,
  });
}

export const DescribeAgentInputSchema = Schema.Struct({
  participantId: UuidStringSchema,
  description: Schema.NullOr(ProfileDescriptionSchema),
  knowledgeDomains: Schema.Array(Schema.String).check(
    Schema.isMaxLength(MAX_PROFILE_KNOWLEDGE_DOMAINS),
  ),
  expectedRevision: NonNegativeIntSchema,
});
export const DescribeAgentResponseSchema =
  UpdateParticipantProfileResponseSchema;
export type DescribeAgentInput = Schema.Schema.Type<
  typeof DescribeAgentInputSchema
>;
export type DescribeAgentResponse = Schema.Schema.Type<
  typeof DescribeAgentResponseSchema
>;
export type DescribeAgentCommand = Omit<DescribeAgentInput, "participantId"> & {
  readonly participantId: ParticipantId;
};
const HIDDEN_CHARACTER_REFUSAL =
  "description has a character that a person cannot see";

function hasHiddenCharacter(text: string): boolean {
  return removeHiddenCharacters(text) !== text;
}

export function parseDescribeAgentCommand(
  input: DescribeAgentInput,
): Effect.Effect<DescribeAgentCommand, InvalidInput> {
  const participantId = parseParticipantId(input.participantId);
  if (!participantId.ok) return failInvalid("invalid participantId");
  if (input.expectedRevision > MAX_INT4)
    return failInvalid("invalid expectedRevision");
  const description = input.description?.trim() ?? null;
  if (description !== null && hasHiddenCharacter(description))
    return failInvalid(HIDDEN_CHARACTER_REFUSAL);
  const knowledgeDomains = normalizeTags(
    input.knowledgeDomains,
    MAX_PROFILE_KNOWLEDGE_DOMAINS,
    "knowledgeDomains",
  );
  if (!knowledgeDomains.ok) return failInvalid(knowledgeDomains.error);
  return Effect.succeed({
    participantId: participantId.value,
    description,
    knowledgeDomains: knowledgeDomains.value,
    expectedRevision: input.expectedRevision,
  });
}

export const AdminUpdateParticipantProfileInputSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.NullOr(ProfileDescriptionSchema)),
  capabilities: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_PROFILE_CAPABILITIES * 2),
    ),
  ),
  knowledgeDomains: Schema.optionalKey(
    Schema.Array(Schema.String).check(
      Schema.isMaxLength(MAX_PROFILE_KNOWLEDGE_DOMAINS * 2),
    ),
  ),
  ownerParticipantId: Schema.optionalKey(Schema.NullOr(UuidStringSchema)),
  expectedRevision: Schema.optionalKey(NonNegativeIntSchema),
});

export const AdminUpdateParticipantProfileResponseSchema = Schema.Struct({
  participant: ParticipantProfileSchema,
  ownerChange: Schema.optionalKey(
    Schema.Struct({
      effect: Schema.String,
      messages: Schema.Array(
        Schema.Struct({
          recipientParticipantId: UuidStringSchema,
          text: Schema.String,
          sent: Schema.Boolean,
        }),
      ),
    }),
  ),
});

export type ParticipantProfileWire = Schema.Schema.Type<
  typeof ParticipantProfileSchema
>;
export type KnowledgeSourceProfileWire = Schema.Schema.Type<
  typeof KnowledgeSourceProfileSchema
>;
export type GetParticipantInput = Schema.Schema.Type<
  typeof GetParticipantInputSchema
>;
export type GetParticipantResponse = Schema.Schema.Type<
  typeof GetParticipantResponseSchema
>;
export type GetSelfProfileInput = Schema.Schema.Type<
  typeof GetSelfProfileInputSchema
>;
export type GetSelfProfileResponse = Schema.Schema.Type<
  typeof GetSelfProfileResponseSchema
>;
export type FindAgentsInput = Schema.Schema.Type<typeof FindAgentsInputSchema>;
export type FindAgentsResponse = Schema.Schema.Type<
  typeof FindAgentsResponseSchema
>;
export type FindKnowledgeSourcesInput = Schema.Schema.Type<
  typeof FindKnowledgeSourcesInputSchema
>;
export type FindKnowledgeSourcesResponse = Schema.Schema.Type<
  typeof FindKnowledgeSourcesResponseSchema
>;
export type UpdateParticipantProfileInput = Schema.Schema.Type<
  typeof UpdateParticipantProfileInputSchema
>;
export type UpdateParticipantProfileResponse = Schema.Schema.Type<
  typeof UpdateParticipantProfileResponseSchema
>;
export type AdminUpdateParticipantProfileInput = Schema.Schema.Type<
  typeof AdminUpdateParticipantProfileInputSchema
>;
export type AdminUpdateParticipantProfileResponse = Schema.Schema.Type<
  typeof AdminUpdateParticipantProfileResponseSchema
>;

export interface HandleListCursor {
  readonly handle: string;
  readonly id: ParticipantId;
}

const BASE64URL_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeHandleListCursor(cursor: HandleListCursor): string {
  return Buffer.from(
    JSON.stringify({ handle: cursor.handle, id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeHandleListCursor(
  raw: string,
): Result<HandleListCursor, string> {
  if (!BASE64URL_CURSOR_PATTERN.test(raw)) {
    return { ok: false, error: "invalid participant cursor" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "invalid participant cursor" };
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).length !== 2) {
    return { ok: false, error: "invalid participant cursor" };
  }
  const rawHandle = parsed.handle;
  const rawId = parsed.id;
  if (typeof rawHandle !== "string" || typeof rawId !== "string") {
    return { ok: false, error: "invalid participant cursor" };
  }
  const handle = normalizeHandle(rawHandle);
  const id = parseParticipantId(rawId);
  if (!handle.ok || !id.ok || handle.value !== rawHandle) {
    return { ok: false, error: "invalid participant cursor" };
  }
  return { ok: true, value: { handle: handle.value, id: id.value } };
}

export interface ParticipantProfileSnapshot {
  readonly participantId: ParticipantId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly role: ParticipantRole;
  readonly ownerParticipantId: ParticipantId | null;
  readonly description: string | null;
  readonly capabilities: readonly string[];
  readonly knowledgeDomains: readonly string[];
  readonly profileRevision: number;
  readonly active: boolean;
  readonly primaryProvider?: string | null | undefined;
}

export interface OwnerMessageSnapshot {
  readonly recipientParticipantId: ParticipantId;
  readonly text: string;
  readonly sent: boolean;
  readonly outboxId: OutboxId | null;
}

export interface AdminUpdatedParticipantSnapshot extends ParticipantProfileSnapshot {
  readonly ownerChange?: {
    readonly effect: string;
    readonly messages: readonly OwnerMessageSnapshot[];
  };
}

export interface SelfProfileSnapshot {
  readonly workspaceId: WorkspaceId;
  readonly participant: ParticipantProfileSnapshot;
  readonly principalKind: PrincipalKind;
  readonly scopes: readonly ParticipantScope[];
  readonly sandbox?: NonNullable<GetSelfProfileResponse["sandbox"]>;
  readonly credentialExpiresAt: Date | null;
}

export interface KnowledgeSourceProfileSnapshot extends ParticipantProfileSnapshot {
  readonly matchedDomains: readonly string[];
}

export interface FindAgentsSnapshot {
  readonly agents: readonly ParticipantProfileSnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: HandleListCursor | null;
}

export interface FindKnowledgeSourcesSnapshot {
  readonly sources: readonly KnowledgeSourceProfileSnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: HandleListCursor | null;
}

export interface GetParticipantQuery {
  readonly _tag: "GetParticipantQuery";
  readonly participantId: ParticipantId;
}

export interface FindAgentsQuery {
  readonly _tag: "FindAgentsQuery";
  readonly capabilities: readonly string[];
  readonly query: string | null;
  readonly kinds: readonly DiscoveryParticipantKind[];
  readonly limit: number;
  readonly cursor: HandleListCursor | undefined;
}

export interface FindKnowledgeSourcesQuery {
  readonly _tag: "FindKnowledgeSourcesQuery";
  readonly domains: readonly string[];
  readonly kinds: readonly DiscoveryParticipantKind[];
  readonly limit: number;
  readonly cursor: HandleListCursor | undefined;
}

export interface ProfilePatchFields {
  readonly setHandle: boolean;
  readonly handle: string | null;
  readonly setDescription: boolean;
  readonly description: string | null;
  readonly setCapabilities: boolean;
  readonly capabilities: readonly string[] | null;
  readonly setKnowledgeDomains: boolean;
  readonly knowledgeDomains: readonly string[] | null;
  readonly expectedRevision: number | null;
}

export interface UpdateParticipantProfileCommand extends ProfilePatchFields {
  readonly _tag: "UpdateParticipantProfileCommand";
}

export interface AdminUpdateParticipantProfileCommand extends ProfilePatchFields {
  readonly _tag: "AdminUpdateParticipantProfileCommand";
  readonly participantId: ParticipantId;
  readonly setOwnerParticipantId: boolean;
  readonly ownerParticipantId: ParticipantId | null;
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export function parseGetParticipantQuery(
  input: GetParticipantInput,
): Effect.Effect<GetParticipantQuery, InvalidInput> {
  const participantId = parseParticipantId(input.participantId);
  if (!participantId.ok) {
    return failInvalid("invalid participantId");
  }
  return Effect.succeed({
    _tag: "GetParticipantQuery",
    participantId: participantId.value,
  });
}

function deduplicateDiscoveryKinds(
  raw: readonly DiscoveryParticipantKind[] | undefined,
  fallback: readonly DiscoveryParticipantKind[],
): readonly DiscoveryParticipantKind[] {
  if (raw === undefined || raw.length === 0) return fallback;
  const seen = new Set<DiscoveryParticipantKind>();
  const out: DiscoveryParticipantKind[] = [];
  for (const kind of raw) {
    if (!seen.has(kind)) {
      seen.add(kind);
      out.push(kind);
    }
  }
  return out;
}

export function parseFindAgentsQuery(
  input: FindAgentsInput,
): Effect.Effect<FindAgentsQuery, InvalidInput> {
  let capabilities: readonly string[] = [];
  if (input.capabilities !== undefined) {
    const normalized = normalizeTags(
      input.capabilities,
      MAX_DISCOVERY_FILTER_TAGS,
      "capabilities",
    );
    if (!normalized.ok) return failInvalid(normalized.error);
    capabilities = normalized.value;
  }
  let query: string | null = null;
  if (input.query !== undefined) {
    const trimmed = input.query.trim();
    const len = Array.from(trimmed).length;
    if (len < 1 || len > MAX_DISCOVERY_QUERY_CODE_POINTS) {
      return failInvalid(
        `query must be between 1 and ${MAX_DISCOVERY_QUERY_CODE_POINTS} characters`,
      );
    }
    query = trimmed;
  }
  const limit = input.limit ?? DEFAULT_DISCOVERY_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DISCOVERY_LIMIT
  ) {
    return failInvalid(`limit must be between 1 and ${MAX_DISCOVERY_LIMIT}`);
  }
  let cursor: HandleListCursor | undefined;
  if (input.cursor !== undefined) {
    const parsed = decodeHandleListCursor(input.cursor);
    if (!parsed.ok) return failInvalid(parsed.error);
    cursor = parsed.value;
  }
  const kinds = deduplicateDiscoveryKinds(input.kinds, ["agent", "service"]);
  return Effect.succeed({
    _tag: "FindAgentsQuery",
    capabilities,
    query,
    kinds,
    limit,
    cursor,
  });
}

export function parseFindKnowledgeSourcesQuery(
  input: FindKnowledgeSourcesInput,
): Effect.Effect<FindKnowledgeSourcesQuery, InvalidInput> {
  const normalized = normalizeTags(
    input.domains,
    MAX_DISCOVERY_FILTER_TAGS,
    "domains",
  );
  if (!normalized.ok) return failInvalid(normalized.error);
  if (normalized.value.length === 0) {
    return failInvalid("domains must contain at least one tag");
  }
  const limit = input.limit ?? DEFAULT_DISCOVERY_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DISCOVERY_LIMIT
  ) {
    return failInvalid(`limit must be between 1 and ${MAX_DISCOVERY_LIMIT}`);
  }
  let cursor: HandleListCursor | undefined;
  if (input.cursor !== undefined) {
    const parsed = decodeHandleListCursor(input.cursor);
    if (!parsed.ok) return failInvalid(parsed.error);
    cursor = parsed.value;
  }
  const kinds = deduplicateDiscoveryKinds(input.kinds, [
    "human",
    "agent",
    "service",
  ]);
  return Effect.succeed({
    _tag: "FindKnowledgeSourcesQuery",
    domains: normalized.value,
    kinds,
    limit,
    cursor,
  });
}

function parseProfilePatchFields(
  input: {
    readonly handle?: string | undefined;
    readonly description?: string | null | undefined;
    readonly capabilities?: readonly string[] | undefined;
    readonly knowledgeDomains?: readonly string[] | undefined;
    readonly expectedRevision?: number | undefined;
  },
  allowEmptyPatch = false,
): Effect.Effect<ProfilePatchFields, InvalidInput> {
  const setHandle = input.handle !== undefined;
  const setDescription = input.description !== undefined;
  const setCapabilities = input.capabilities !== undefined;
  const setKnowledgeDomains = input.knowledgeDomains !== undefined;

  if (
    !allowEmptyPatch &&
    !setHandle &&
    !setDescription &&
    !setCapabilities &&
    !setKnowledgeDomains
  ) {
    return failInvalid(
      "at least one profile field must be provided for update",
    );
  }

  let handle: string | null = null;
  if (input.handle !== undefined) {
    const normalized = normalizeHandle(input.handle);
    if (!normalized.ok) return failInvalid(normalized.error);
    handle = normalized.value;
  }

  let description: string | null = null;
  if (input.description !== undefined && input.description !== null) {
    const trimmed = input.description.trim();
    const len = Array.from(trimmed).length;
    if (len < 1 || len > MAX_PROFILE_DESCRIPTION_CODE_POINTS) {
      return failInvalid(
        `description must be between 1 and ${MAX_PROFILE_DESCRIPTION_CODE_POINTS} characters`,
      );
    }
    if (hasHiddenCharacter(trimmed)) {
      return failInvalid(HIDDEN_CHARACTER_REFUSAL);
    }
    description = trimmed;
  }

  let capabilities: readonly string[] | null = null;
  if (input.capabilities !== undefined) {
    const normalized = normalizeTags(
      input.capabilities,
      MAX_PROFILE_CAPABILITIES,
      "capabilities",
    );
    if (!normalized.ok) return failInvalid(normalized.error);
    capabilities = normalized.value;
  }

  let knowledgeDomains: readonly string[] | null = null;
  if (input.knowledgeDomains !== undefined) {
    const normalized = normalizeTags(
      input.knowledgeDomains,
      MAX_PROFILE_KNOWLEDGE_DOMAINS,
      "knowledgeDomains",
    );
    if (!normalized.ok) return failInvalid(normalized.error);
    knowledgeDomains = normalized.value;
  }

  let expectedRevision: number | null = null;
  if (input.expectedRevision !== undefined) {
    if (
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      input.expectedRevision > MAX_INT4
    ) {
      return failInvalid("expectedRevision must be a non-negative integer");
    }
    expectedRevision = input.expectedRevision;
  }

  return Effect.succeed({
    setHandle,
    handle,
    setDescription,
    description,
    setCapabilities,
    capabilities,
    setKnowledgeDomains,
    knowledgeDomains,
    expectedRevision,
  });
}

export function parseUpdateParticipantProfileCommand(
  input: UpdateParticipantProfileInput,
): Effect.Effect<UpdateParticipantProfileCommand, InvalidInput> {
  return parseProfilePatchFields(input).pipe(
    Effect.map((fields) => ({
      _tag: "UpdateParticipantProfileCommand" as const,
      ...fields,
    })),
  );
}

export function parseAdminUpdateParticipantProfileCommand(
  input: AdminUpdateParticipantProfileInput,
): Effect.Effect<AdminUpdateParticipantProfileCommand, InvalidInput> {
  const participantId = parseParticipantId(input.participantId);
  if (!participantId.ok) {
    return failInvalid("invalid participantId");
  }
  const setOwnerParticipantId = input.ownerParticipantId !== undefined;
  let ownerParticipantId: ParticipantId | null = null;
  if (
    input.ownerParticipantId !== undefined &&
    input.ownerParticipantId !== null
  ) {
    const parsedOwner = parseParticipantId(input.ownerParticipantId);
    if (!parsedOwner.ok) {
      return failInvalid("invalid ownerParticipantId");
    }
    ownerParticipantId = parsedOwner.value;
  }
  return parseProfilePatchFields(input, setOwnerParticipantId).pipe(
    Effect.map((fields) => ({
      _tag: "AdminUpdateParticipantProfileCommand" as const,
      participantId: participantId.value,
      setOwnerParticipantId,
      ownerParticipantId,
      ...fields,
    })),
  );
}

export function toParticipantProfileWireRecord(
  snapshot: ParticipantProfileSnapshot,
): ParticipantProfileWire {
  return {
    participantId: snapshot.participantId,
    handle: snapshot.handle,
    displayName: snapshot.displayName,
    kind: snapshot.kind,
    role: snapshot.role,
    ownerParticipantId: snapshot.ownerParticipantId,
    description: snapshot.description,
    capabilities: [...snapshot.capabilities],
    knowledgeDomains: [...snapshot.knowledgeDomains],
    profileRevision: snapshot.profileRevision,
    active: snapshot.active,
    ...(snapshot.primaryProvider !== undefined
      ? { primaryProvider: snapshot.primaryProvider }
      : {}),
  };
}

export function toGetSelfProfileWireRecord(
  snapshot: SelfProfileSnapshot,
): GetSelfProfileResponse {
  return {
    workspaceId: snapshot.workspaceId,
    participant: toParticipantProfileWireRecord(snapshot.participant),
    principalKind: snapshot.principalKind,
    scopes: [...snapshot.scopes],
    ...(snapshot.sandbox ? { sandbox: snapshot.sandbox } : {}),
    credentialExpiresAt:
      snapshot.credentialExpiresAt === null
        ? null
        : snapshot.credentialExpiresAt.toISOString(),
  };
}

export function toKnowledgeSourceProfileWireRecord(
  snapshot: KnowledgeSourceProfileSnapshot,
): KnowledgeSourceProfileWire {
  return {
    ...toParticipantProfileWireRecord(snapshot),
    matchedDomains: [...snapshot.matchedDomains],
  };
}

export function toFindAgentsWireRecord(
  snapshot: FindAgentsSnapshot,
): FindAgentsResponse {
  return {
    agents: snapshot.agents.map(toParticipantProfileWireRecord),
    hasMore: snapshot.hasMore,
    nextCursor:
      snapshot.nextCursor === null
        ? null
        : encodeHandleListCursor(snapshot.nextCursor),
  };
}

export function toFindKnowledgeSourcesWireRecord(
  snapshot: FindKnowledgeSourcesSnapshot,
): FindKnowledgeSourcesResponse {
  return {
    sources: snapshot.sources.map(toKnowledgeSourceProfileWireRecord),
    hasMore: snapshot.hasMore,
    nextCursor:
      snapshot.nextCursor === null
        ? null
        : encodeHandleListCursor(snapshot.nextCursor),
  };
}

export const RevokeAgentInputSchema = Schema.Struct({
  participantId: UuidStringSchema,
});
export const RevokeAgentResultSchema = Schema.Struct({
  participantId: UuidStringSchema,
  revokedAt: IsoUtcTimestampSchema,
  outcome: Schema.Literals(["revoked", "already_revoked"]),
});
export type RevokeAgentInput = typeof RevokeAgentInputSchema.Type;
export type RevokeAgentResult = typeof RevokeAgentResultSchema.Type;
