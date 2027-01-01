import {
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { canActAsParticipant } from "@nech/contracts";
import { Effect, Schema } from "effect";
import {
  GetApprovalResponseSchema,
  type GetApprovalResponse,
} from "./approvals";
import {
  ArtefactListItemWireSchema,
  type ArtefactListItemWire,
  type ArtefactScanStatus,
} from "./artefacts";
import { HandoffSummaryWireSchema, type HandoffSummaryWire } from "./handoffs";
import {
  KnowledgeRequestSummarySchema,
  type KnowledgeRequestSummaryWire,
} from "./knowledge";
import { MemoryRecordWireSchema, type MemoryRecordWire } from "./memory";
import {
  ConversationMessageSchema,
  DEFAULT_FEED_PAGE_LIMIT,
  DEFAULT_SEARCH_LIMIT,
  DEFAULT_THREAD_REPLY_LIMIT,
  HandleSchema,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_BIGINT_SEQUENCE,
  MAX_FEED_PAGE_LIMIT,
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_QUERY_CODE_POINTS,
  MAX_THREAD_REPLY_LIMIT,
  MessageRevisionSchema,
  NonNegativeSequenceStringSchema,
  SearchMessageHitSchema,
  SequenceStringSchema,
  StoredBlocksSchema,
  UuidStringSchema,
  toConversationMessageWireRecord,
  toListMessageRevisionsWireRecord,
  toListMessagesWireRecord,
  toListThreadMessagesWireRecord,
  toSearchMessagesWireRecord,
  type ConversationFeedSnapshot,
  type ConversationMessage,
  type ConversationUnavailable,
  type Forbidden,
  type MessageRevisionsListSnapshot,
  type MessageUnavailable,
  type OutputEncodingFailure,
  type SearchMessagesResultSnapshot,
  type StorageUnavailable,
  type ThreadMessagesSnapshot,
  type Unauthenticated,
} from "./messaging";
import {
  ParticipantKindSchema,
  ParticipantRoleSchema,
  type ParticipantKind,
  type ParticipantRole,
} from "./participant-profiles";
import { RequestSummarySchema, type RequestSummaryWire } from "./requests";
import {
  ChannelPurposeSchema,
  ChannelSlugSchema,
  ConversationKindSchema,
  ConversationMemberRoleSchema,
  GetChannelInstructionsResponseSchema,
  NonBlankNameSchema,
  toChannelInstructionsWireRecord,
  type ChannelInstructionsSnapshot,
  type ConversationKind,
  type ConversationMemberRole,
} from "./workspaces";

export const OVERSIGHT_AUDIT_DEDUP_WINDOW_MS = 15 * 60 * 1_000;
export const DEFAULT_OVERSIGHT_CONVERSATION_LIMIT = 50;
export const MAX_OVERSIGHT_CONVERSATION_LIMIT = 100;
export const DEFAULT_OVERSIGHT_ENTITY_LIMIT = 50;
export const MAX_OVERSIGHT_ENTITY_LIMIT = 100;

export const OVERSIGHT_ACCESS_SCOPES = ["member", "agent_owner"] as const;
export const OversightAccessScopeSchema = Schema.Literals([
  ...OVERSIGHT_ACCESS_SCOPES,
]);
export type OversightAccessScope = (typeof OVERSIGHT_ACCESS_SCOPES)[number];

export const OVERSIGHT_AUDIT_ACTIONS = [
  "oversight.conversation_viewed",
  "oversight.artefact_downloaded",
  "oversight.search_executed",
] as const;
export type OversightAuditAction = (typeof OVERSIGHT_AUDIT_ACTIONS)[number];

export type OversightAuthMode = "jwt" | "credential" | "adapter" | "unknown";

export interface OversightParticipantRecord {
  readonly participantId: ParticipantId;
  readonly workspaceId: WorkspaceId;
  readonly kind: ParticipantKind;
  readonly role: ParticipantRole;
  readonly active: boolean;
  readonly ownerParticipantId: ParticipantId | null;
}

export interface OversightMembershipRecord {
  readonly conversationId: ConversationId;
  readonly workspaceId: WorkspaceId;
  readonly participantId: ParticipantId;
  readonly active: boolean;
}

export interface OversightAccessState {
  readonly viewer: OversightParticipantRecord & {
    readonly authMode: OversightAuthMode;
  };
  readonly participants: readonly OversightParticipantRecord[];
  readonly memberships: readonly OversightMembershipRecord[];
  readonly readOnlyLocked: boolean;
}

export type OversightAccessDecision =
  | {
      readonly _tag: "Denied";
      readonly reason: "inactive_viewer" | "not_human" | "not_jwt";
    }
  | { readonly _tag: "NotFound" }
  | {
      readonly _tag: "Allowed";
      readonly accessScope: OversightAccessScope;
      readonly ownedAgentParticipantIds: readonly ParticipantId[];
    };

export interface OversightAuditState {
  readonly receipts: Readonly<Record<string, number>>;
}

export type OversightAuditEventKind =
  "content_read" | "artefact_download" | "search";

export interface OversightOpenEvent {
  readonly viewerParticipantId: string;
  readonly conversationId: string;
  readonly accessScope: OversightAccessScope;
  readonly eventKind: OversightAuditEventKind;
  readonly nowMs: number;
}

export type OversightAuditDecision =
  | {
      readonly _tag: "Skip";
      readonly reason: "member_read" | "deduplicated";
      readonly nextState: OversightAuditState;
    }
  | {
      readonly _tag: "Emit";
      readonly action: OversightAuditAction;
      readonly accessScope: "agent_owner";
      readonly nextState: OversightAuditState;
    };

export interface OversightAuditReplayInput {
  readonly state: OversightAuditState;
  readonly events: readonly OversightOpenEvent[];
}

export interface OversightAuditReplayResult {
  readonly state: OversightAuditState;
  readonly events: readonly [];
  readonly emitted: readonly OversightAuditAction[];
}

export interface MemberConnectionAccessTarget {
  readonly participantKind: ParticipantKind;
  readonly participantActive: boolean;
  readonly ownerParticipantId: string | null;
  readonly transport: string;
  readonly contactId: string | null;
  readonly destinationUrl: string | null;
  readonly payloadMode: string;
  readonly tokenPrefix?: string | null | undefined;
  readonly credentialPrincipalKind?: string | null | undefined;
}

export type MemberConnectionOperation =
  | "create"
  | "list"
  | "revoke"
  | "list_credentials"
  | "revoke_credential"
  | "oauth_approve"
  | "list_signing_secrets";

export interface MemberConnectionAccessInput {
  readonly actorParticipantId: string;
  readonly actorRole: ParticipantRole;
  readonly actorKind: ParticipantKind;
  readonly actorActive: boolean;
  readonly authMode: OversightAuthMode;
  readonly operation: MemberConnectionOperation;
  readonly target: MemberConnectionAccessTarget | null;
}

export function oversightAuditReceiptKey(
  viewerParticipantId: string,
  conversationId: string,
): string {
  return `${viewerParticipantId}:${conversationId}`;
}

export function evaluateOversightAccess(
  state: OversightAccessState,
  target: {
    readonly workspaceId: WorkspaceId;
    readonly conversationId: ConversationId;
  },
): OversightAccessDecision {
  if (!state.viewer.active) {
    return { _tag: "Denied", reason: "inactive_viewer" };
  }
  if (state.viewer.kind !== "human") {
    return { _tag: "Denied", reason: "not_human" };
  }
  if (state.viewer.authMode !== "jwt") {
    return { _tag: "Denied", reason: "not_jwt" };
  }
  if (state.viewer.workspaceId !== target.workspaceId) {
    return { _tag: "NotFound" };
  }

  const ownedActiveAgents = new Set<ParticipantId>();
  for (const participant of state.participants) {
    if (
      participant.workspaceId === state.viewer.workspaceId &&
      participant.active &&
      (participant.kind === "agent" || participant.kind === "service") &&
      participant.ownerParticipantId === state.viewer.participantId
    ) {
      ownedActiveAgents.add(participant.participantId);
    }
  }

  let viewerIsMember = false;
  const matchingOwnedAgents = new Set<ParticipantId>();
  for (const membership of state.memberships) {
    if (
      membership.workspaceId !== target.workspaceId ||
      membership.conversationId !== target.conversationId ||
      !membership.active
    ) {
      continue;
    }
    if (membership.participantId === state.viewer.participantId) {
      viewerIsMember = true;
    }
    if (ownedActiveAgents.has(membership.participantId)) {
      matchingOwnedAgents.add(membership.participantId);
    }
  }

  const sortedOwnedAgents = sortParticipantLockOrder([...matchingOwnedAgents]);
  if (viewerIsMember) {
    return {
      _tag: "Allowed",
      accessScope: "member",
      ownedAgentParticipantIds: sortedOwnedAgents,
    };
  }
  if (sortedOwnedAgents.length > 0) {
    return {
      _tag: "Allowed",
      accessScope: "agent_owner",
      ownedAgentParticipantIds: sortedOwnedAgents,
    };
  }
  return { _tag: "NotFound" };
}

export function decideOversightAudit(
  state: OversightAuditState,
  event: OversightOpenEvent,
): OversightAuditDecision {
  if (event.accessScope === "member") {
    return { _tag: "Skip", reason: "member_read", nextState: state };
  }
  switch (event.eventKind) {
    case "content_read": {
      const key = oversightAuditReceiptKey(
        event.viewerParticipantId,
        event.conversationId,
      );
      const previous = state.receipts[key];
      if (
        previous !== undefined &&
        event.nowMs - previous < OVERSIGHT_AUDIT_DEDUP_WINDOW_MS
      ) {
        return { _tag: "Skip", reason: "deduplicated", nextState: state };
      }
      return {
        _tag: "Emit",
        action: "oversight.conversation_viewed",
        accessScope: "agent_owner",
        nextState: {
          receipts: {
            ...state.receipts,
            [key]: event.nowMs,
          },
        },
      };
    }
    case "artefact_download":
      return {
        _tag: "Emit",
        action: "oversight.artefact_downloaded",
        accessScope: "agent_owner",
        nextState: state,
      };
    case "search":
      return {
        _tag: "Emit",
        action: "oversight.search_executed",
        accessScope: "agent_owner",
        nextState: state,
      };
    default: {
      const unhandled: never = event.eventKind;
      return unhandled;
    }
  }
}

export function replayOversightAuditEvents(
  input: OversightAuditReplayInput,
): OversightAuditReplayResult {
  let state = input.state;
  const emitted: OversightAuditAction[] = [];
  for (const event of input.events) {
    const decision = decideOversightAudit(state, event);
    state = decision.nextState;
    if (decision._tag === "Emit") {
      emitted.push(decision.action);
    }
  }
  return { state, events: [], emitted };
}

export function isMemoryVisibleInOversight(
  memory: {
    readonly scope: "personal" | "conversation" | "workspace";
    readonly ownerParticipantId: string | null;
  },
  viewerParticipantId: string,
): boolean {
  switch (memory.scope) {
    case "workspace":
    case "conversation":
      return true;
    case "personal":
      return memory.ownerParticipantId === viewerParticipantId;
    default: {
      const unhandled: never = memory.scope;
      return unhandled;
    }
  }
}

export function classifyArtefactOversightAccess(
  artefact: {
    readonly restrictedToParticipantId: string | null;
    readonly scanStatus: ArtefactScanStatus;
    readonly revokedAt: Date | null;
  },
  viewerParticipantId: string,
): {
  readonly restricted: boolean;
  readonly canDownload: boolean;
  readonly blockReason: "restricted" | "revoked" | "not_clean" | null;
} {
  const restricted = artefact.restrictedToParticipantId !== null;
  if (
    artefact.restrictedToParticipantId !== null &&
    artefact.restrictedToParticipantId !== viewerParticipantId
  ) {
    return { restricted, canDownload: false, blockReason: "restricted" };
  }
  if (artefact.revokedAt !== null) {
    return { restricted, canDownload: false, blockReason: "revoked" };
  }
  if (artefact.scanStatus !== "clean") {
    return { restricted, canDownload: false, blockReason: "not_clean" };
  }
  return { restricted, canDownload: true, blockReason: null };
}

export function isRealtimeFrameVisibleInOversight(
  frame: {
    readonly conversationId: string | null;
    readonly restrictedToParticipantId: string | null;
  },
  viewerParticipantId: string,
  eligibleConversationIds: ReadonlySet<string>,
): boolean {
  if (
    frame.restrictedToParticipantId !== null &&
    frame.restrictedToParticipantId !== viewerParticipantId
  ) {
    return false;
  }
  if (frame.conversationId === null) {
    return true;
  }
  return eligibleConversationIds.has(frame.conversationId);
}

export function purgeIneligibleOutboundFrames<
  T extends {
    readonly conversationId: string | null;
    readonly restrictedToParticipantId: string | null;
  },
>(
  queue: readonly T[],
  viewerParticipantId: string,
  eligibleConversationIds: ReadonlySet<string>,
): readonly T[] {
  return queue.filter((frame) =>
    isRealtimeFrameVisibleInOversight(
      frame,
      viewerParticipantId,
      eligibleConversationIds,
    ),
  );
}

export function evaluateMemberConnectionAccess(
  input: MemberConnectionAccessInput,
): "allowed" | "forbidden" | "not_found" {
  if (
    !input.actorActive ||
    input.actorKind !== "human" ||
    input.authMode !== "jwt"
  ) {
    return "forbidden";
  }
  const isAdmin = input.actorRole === "owner" || input.actorRole === "admin";
  if (input.operation === "list_signing_secrets") {
    return isAdmin ? "allowed" : "forbidden";
  }
  if (isAdmin) {
    const givesAccess =
      input.operation === "create" || input.operation === "oauth_approve";
    return givesAccess &&
      input.target !== null &&
      !canActAsParticipant(
        { participantId: input.actorParticipantId, role: input.actorRole },
        input.target,
      )
      ? "forbidden"
      : "allowed";
  }
  if (input.actorRole !== "member") {
    return "forbidden";
  }
  if (input.operation === "list") {
    return "allowed";
  }
  if (input.target === null) {
    return "not_found";
  }
  const baseAllowed =
    input.target.participantKind === "agent" &&
    input.target.participantActive &&
    input.target.ownerParticipantId === input.actorParticipantId &&
    input.target.transport === "mcp" &&
    input.target.contactId === null &&
    input.target.destinationUrl === null &&
    input.target.payloadMode === "full";
  if (!baseAllowed) {
    return "forbidden";
  }
  if (input.operation === "revoke_credential") {
    return input.target.tokenPrefix === "nech_mcp_" &&
      input.target.credentialPrincipalKind === "machine"
      ? "allowed"
      : "forbidden";
  }
  return "allowed";
}

export function sortParticipantLockOrder(
  ids: readonly ParticipantId[],
): readonly ParticipantId[] {
  const unique = new Set<ParticipantId>(ids);
  return [...unique].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

const POSITIVE_INT64_REGEX = /^[1-9][0-9]*$/;
const NON_NEGATIVE_INT64_REGEX = /^(0|[1-9][0-9]*)$/;
const BASE64URL_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const ISO_UTC_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

const NonNegativeIntSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

export interface OversightConversationCursor {
  readonly activityAt: string;
  readonly id: ConversationId;
}

export function encodeOversightConversationCursor(
  cursor: OversightConversationCursor,
): string {
  return Buffer.from(
    JSON.stringify({ activityAt: cursor.activityAt, id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeOversightConversationCursor(
  raw: string,
): Result<OversightConversationCursor, string> {
  if (!BASE64URL_CURSOR_PATTERN.test(raw)) {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).length !== 2) {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  const rawActivityAt = parsed.activityAt;
  const rawId = parsed.id;
  if (typeof rawActivityAt !== "string" || typeof rawId !== "string") {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  if (
    !ISO_UTC_TIMESTAMP_PATTERN.test(rawActivityAt) ||
    Number.isNaN(Date.parse(rawActivityAt))
  ) {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  const id = parseConversationId(rawId);
  if (!id.ok) {
    return { ok: false, error: "invalid oversight conversation cursor" };
  }
  return { ok: true, value: { activityAt: rawActivityAt, id: id.value } };
}

export const OversightConversationMemberSchema = Schema.Struct({
  participantId: UuidStringSchema,
  handle: HandleSchema,
  displayName: NonBlankNameSchema,
  kind: ParticipantKindSchema,
  workspaceRole: ParticipantRoleSchema,
  conversationRole: ConversationMemberRoleSchema,
  ownerParticipantId: Schema.NullOr(UuidStringSchema),
  active: Schema.Boolean,
});

export const OversightMessagePreviewSchema = Schema.Struct({
  messageId: UuidStringSchema,
  senderParticipantId: UuidStringSchema,
  senderDisplayName: Schema.String,
  senderHandle: Schema.NullOr(HandleSchema),
  sequence: SequenceStringSchema,
  snippet: Schema.String,
  postedAt: IsoUtcTimestampSchema,
});

export const OversightConversationSummarySchema = Schema.Struct({
  conversationId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  kind: ConversationKindSchema,
  slug: Schema.NullOr(ChannelSlugSchema),
  name: Schema.NullOr(NonBlankNameSchema),
  purpose: Schema.NullOr(ChannelPurposeSchema),
  groupPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  archivedAt: Schema.NullOr(IsoUtcTimestampSchema),
  lastSequence: NonNegativeSequenceStringSchema,
  lastMessageAt: Schema.NullOr(IsoUtcTimestampSchema),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  accessScope: OversightAccessScopeSchema,
  ownedAgentParticipantIds: Schema.Array(UuidStringSchema),
  members: Schema.Array(OversightConversationMemberSchema),
  latestMessagePreview: Schema.NullOr(OversightMessagePreviewSchema),
});

export const OversightListConversationsInputSchema = Schema.Struct({
  kind: Schema.optionalKey(ConversationKindSchema),
  agentParticipantId: Schema.optionalKey(UuidStringSchema),
  includeMemberConversations: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_OVERSIGHT_CONVERSATION_LIMIT),
    ),
  ),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
});

export const OversightListConversationsResponseSchema = Schema.Struct({
  conversations: Schema.Array(OversightConversationSummarySchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export const OversightGetConversationInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
});

export const OversightGetConversationResponseSchema = Schema.Struct({
  conversation: OversightConversationSummarySchema,
  instructions: Schema.NullOr(GetChannelInstructionsResponseSchema),
});

export const OversightListMessagesInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  beforeSequence: Schema.optionalKey(SequenceStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_FEED_PAGE_LIMIT),
    ),
  ),
});

export const OversightListMessagesResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  accessScope: OversightAccessScopeSchema,
  messages: Schema.Array(ConversationMessageSchema),
  hasMore: Schema.Boolean,
  nextBeforeSequence: Schema.NullOr(SequenceStringSchema),
});

export const OversightListThreadInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  threadRootMessageId: UuidStringSchema,
  afterSequence: Schema.optionalKey(NonNegativeSequenceStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_THREAD_REPLY_LIMIT),
    ),
  ),
});

export const OversightListThreadResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  accessScope: OversightAccessScopeSchema,
  root: ConversationMessageSchema,
  replies: Schema.Array(ConversationMessageSchema),
  hasMore: Schema.Boolean,
  nextAfterSequence: Schema.NullOr(SequenceStringSchema),
});

export const OversightListRevisionsInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  messageId: UuidStringSchema,
});

export const OversightListRevisionsResponseSchema = Schema.Struct({
  messageId: UuidStringSchema,
  conversationId: UuidStringSchema,
  accessScope: OversightAccessScopeSchema,
  revisionCount: NonNegativeIntSchema,
  currentBlocks: StoredBlocksSchema,
  editedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revisions: Schema.Array(MessageRevisionSchema),
});

export const OversightArtefactItemSchema = Schema.Struct({
  ...ArtefactListItemWireSchema.fields,
  restricted: Schema.Boolean,
  canDownload: Schema.Boolean,
  restrictedToParticipantId: Schema.NullOr(UuidStringSchema),
});

export const OversightListEntitiesInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_OVERSIGHT_ENTITY_LIMIT),
    ),
  ),
});

export const OversightListEntitiesResponseSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  accessScope: OversightAccessScopeSchema,
  requests: Schema.Array(RequestSummarySchema),
  handoffs: Schema.Array(HandoffSummaryWireSchema),
  approvals: Schema.Array(GetApprovalResponseSchema),
  knowledgeRequests: Schema.Array(KnowledgeRequestSummarySchema),
  memories: Schema.Array(MemoryRecordWireSchema),
  artefacts: Schema.Array(OversightArtefactItemSchema),
});

export const OversightSearchMessagesInputSchema = Schema.Struct({
  query: Schema.String.check(
    Schema.isMinCodePoints(1),
    Schema.isMaxCodePoints(MAX_SEARCH_QUERY_CODE_POINTS),
  ),
  conversationId: Schema.optionalKey(UuidStringSchema),
  senderParticipantId: Schema.optionalKey(UuidStringSchema),
  agentParticipantId: Schema.optionalKey(UuidStringSchema),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_SEARCH_LIMIT),
    ),
  ),
});

export const OversightSearchMessagesResponseSchema = Schema.Struct({
  query: Schema.String,
  hits: Schema.Array(SearchMessageHitSchema),
});

export type OversightConversationMemberWire = Schema.Schema.Type<
  typeof OversightConversationMemberSchema
>;
export type OversightMessagePreviewWire = Schema.Schema.Type<
  typeof OversightMessagePreviewSchema
>;
export type OversightConversationSummaryWire = Schema.Schema.Type<
  typeof OversightConversationSummarySchema
>;
export type OversightListConversationsInput = Schema.Schema.Type<
  typeof OversightListConversationsInputSchema
>;
export type OversightListConversationsResponse = Schema.Schema.Type<
  typeof OversightListConversationsResponseSchema
>;
export type OversightGetConversationInput = Schema.Schema.Type<
  typeof OversightGetConversationInputSchema
>;
export type OversightConversationView = Schema.Schema.Type<
  typeof OversightGetConversationResponseSchema
>;
export type OversightListMessagesInput = Schema.Schema.Type<
  typeof OversightListMessagesInputSchema
>;
export type OversightListMessagesResponse = Schema.Schema.Type<
  typeof OversightListMessagesResponseSchema
>;
export type OversightListThreadInput = Schema.Schema.Type<
  typeof OversightListThreadInputSchema
>;
export type OversightListThreadResponse = Schema.Schema.Type<
  typeof OversightListThreadResponseSchema
>;
export type OversightListRevisionsInput = Schema.Schema.Type<
  typeof OversightListRevisionsInputSchema
>;
export type OversightListRevisionsResponse = Schema.Schema.Type<
  typeof OversightListRevisionsResponseSchema
>;
export type OversightArtefactItemWire = Schema.Schema.Type<
  typeof OversightArtefactItemSchema
>;
export type OversightListEntitiesInput = Schema.Schema.Type<
  typeof OversightListEntitiesInputSchema
>;
export type OversightListEntitiesResponse = Schema.Schema.Type<
  typeof OversightListEntitiesResponseSchema
>;
export type OversightSearchMessagesInput = Schema.Schema.Type<
  typeof OversightSearchMessagesInputSchema
>;
export type OversightSearchMessagesResponse = Schema.Schema.Type<
  typeof OversightSearchMessagesResponseSchema
>;

export type OversightOperationFailure =
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | OutputEncodingFailure
  | StorageUnavailable;

export interface OversightListConversationsQuery {
  readonly _tag: "OversightListConversationsQuery";
  readonly kind?: ConversationKind | undefined;
  readonly agentParticipantId?: ParticipantId | undefined;
  readonly includeMemberConversations: boolean;
  readonly limit: number;
  readonly cursor?: OversightConversationCursor | undefined;
}

export interface OversightOpenCommand {
  readonly _tag: "OversightOpenCommand";
  readonly conversationId: ConversationId;
}

export interface OversightListMessagesQuery {
  readonly _tag: "OversightListMessagesQuery";
  readonly conversationId: ConversationId;
  readonly beforeSequence?: bigint | undefined;
  readonly limit: number;
}

export interface OversightListThreadQuery {
  readonly _tag: "OversightListThreadQuery";
  readonly conversationId: ConversationId;
  readonly threadRootMessageId: MessageId;
  readonly afterSequence?: bigint | undefined;
  readonly limit: number;
}

export interface OversightListRevisionsQuery {
  readonly _tag: "OversightListRevisionsQuery";
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
}

export interface OversightListEntitiesQuery {
  readonly _tag: "OversightListEntitiesQuery";
  readonly conversationId: ConversationId;
  readonly limit: number;
}

export interface OversightSearchMessagesQuery {
  readonly _tag: "OversightSearchMessagesQuery";
  readonly query: string;
  readonly conversationId?: ConversationId | undefined;
  readonly senderParticipantId?: ParticipantId | undefined;
  readonly agentParticipantId?: ParticipantId | undefined;
  readonly limit: number;
}

export interface OversightConversationMemberSnapshot {
  readonly participantId: ParticipantId;
  readonly handle: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly workspaceRole: ParticipantRole;
  readonly conversationRole: ConversationMemberRole;
  readonly ownerParticipantId: ParticipantId | null;
  readonly active: boolean;
}

export interface OversightMessagePreviewSnapshot {
  readonly messageId: MessageId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly sequence: bigint;
  readonly snippet: string;
  readonly postedAt: Date;
}

export interface OversightConversationSummarySnapshot {
  readonly conversationId: ConversationId;
  readonly workspaceId: WorkspaceId;
  readonly kind: ConversationKind;
  readonly slug: string | null;
  readonly name: string | null;
  readonly purpose: string | null;
  readonly groupPath: string | null;
  readonly archivedAt: Date | null;
  readonly lastSequence: bigint;
  readonly lastMessageAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly accessScope: OversightAccessScope;
  readonly ownedAgentParticipantIds: readonly ParticipantId[];
  readonly members: readonly OversightConversationMemberSnapshot[];
  readonly latestMessagePreview: OversightMessagePreviewSnapshot | null;
}

export interface OversightListConversationsSnapshot {
  readonly conversations: readonly OversightConversationSummarySnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: OversightConversationCursor | null;
}

export interface OversightConversationDetailSnapshot {
  readonly conversation: OversightConversationSummarySnapshot;
  readonly instructions: ChannelInstructionsSnapshot | null;
}

export interface OversightMessagesSnapshot {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScope;
  readonly feed: ConversationFeedSnapshot;
}

export interface OversightThreadSnapshot {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScope;
  readonly thread: ThreadMessagesSnapshot;
}

export interface OversightRevisionsSnapshot {
  readonly accessScope: OversightAccessScope;
  readonly revisions: MessageRevisionsListSnapshot;
}

export interface OversightEntitiesSnapshot {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScope;
  readonly requests: readonly RequestSummaryWire[];
  readonly handoffs: readonly HandoffSummaryWire[];
  readonly approvals: readonly GetApprovalResponse[];
  readonly knowledgeRequests: readonly KnowledgeRequestSummaryWire[];
  readonly memories: readonly MemoryRecordWire[];
  readonly artefacts: readonly (ArtefactListItemWire & {
    readonly restricted: boolean;
    readonly canDownload: boolean;
    readonly restrictedToParticipantId: string | null;
  })[];
}

export function parseOversightListConversationsQuery(
  input: OversightListConversationsInput,
): Effect.Effect<OversightListConversationsQuery, InvalidInput> {
  let agentParticipantId: ParticipantId | undefined;
  if (input.agentParticipantId !== undefined) {
    const parsed = parseParticipantId(input.agentParticipantId);
    if (!parsed.ok) return failInvalid("invalid agentParticipantId");
    agentParticipantId = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_OVERSIGHT_CONVERSATION_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_OVERSIGHT_CONVERSATION_LIMIT
  ) {
    return failInvalid(
      `limit must be between 1 and ${MAX_OVERSIGHT_CONVERSATION_LIMIT}`,
    );
  }
  let cursor: OversightConversationCursor | undefined;
  if (input.cursor !== undefined) {
    const decoded = decodeOversightConversationCursor(input.cursor);
    if (!decoded.ok) return failInvalid(decoded.error);
    cursor = decoded.value;
  }
  return Effect.succeed({
    _tag: "OversightListConversationsQuery",
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(agentParticipantId !== undefined ? { agentParticipantId } : {}),
    includeMemberConversations: input.includeMemberConversations ?? false,
    limit,
    ...(cursor !== undefined ? { cursor } : {}),
  });
}

export function parseOversightOpenCommand(
  input: OversightGetConversationInput,
): Effect.Effect<OversightOpenCommand, InvalidInput> {
  const parsed = parseConversationId(input.conversationId);
  if (!parsed.ok) return failInvalid("invalid conversationId");
  return Effect.succeed({
    _tag: "OversightOpenCommand",
    conversationId: parsed.value,
  });
}

export function parseOversightListMessagesQuery(
  input: OversightListMessagesInput,
): Effect.Effect<OversightListMessagesQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) return failInvalid("invalid conversationId");
  const limit = input.limit ?? DEFAULT_FEED_PAGE_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_FEED_PAGE_LIMIT
  ) {
    return failInvalid(`limit must be between 1 and ${MAX_FEED_PAGE_LIMIT}`);
  }
  let beforeSequence: bigint | undefined;
  if (input.beforeSequence !== undefined) {
    if (!POSITIVE_INT64_REGEX.test(input.beforeSequence)) {
      return failInvalid("invalid beforeSequence");
    }
    const seq = BigInt(input.beforeSequence);
    if (seq < 1n || seq > MAX_BIGINT_SEQUENCE) {
      return failInvalid("beforeSequence is out of valid range");
    }
    beforeSequence = seq;
  }
  return Effect.succeed({
    _tag: "OversightListMessagesQuery",
    conversationId: parsedConv.value,
    limit,
    ...(beforeSequence !== undefined ? { beforeSequence } : {}),
  });
}

export function parseOversightListThreadQuery(
  input: OversightListThreadInput,
): Effect.Effect<OversightListThreadQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) return failInvalid("invalid conversationId");
  const parsedRoot = parseMessageId(input.threadRootMessageId);
  if (!parsedRoot.ok) return failInvalid("invalid threadRootMessageId");
  const limit = input.limit ?? DEFAULT_THREAD_REPLY_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_THREAD_REPLY_LIMIT
  ) {
    return failInvalid(`limit must be between 1 and ${MAX_THREAD_REPLY_LIMIT}`);
  }
  let afterSequence: bigint | undefined;
  if (input.afterSequence !== undefined) {
    if (!NON_NEGATIVE_INT64_REGEX.test(input.afterSequence)) {
      return failInvalid("invalid afterSequence");
    }
    const seq = BigInt(input.afterSequence);
    if (seq < 0n || seq > MAX_BIGINT_SEQUENCE) {
      return failInvalid("afterSequence is out of valid range");
    }
    afterSequence = seq;
  }
  return Effect.succeed({
    _tag: "OversightListThreadQuery",
    conversationId: parsedConv.value,
    threadRootMessageId: parsedRoot.value,
    limit,
    ...(afterSequence !== undefined ? { afterSequence } : {}),
  });
}

export function parseOversightListRevisionsQuery(
  input: OversightListRevisionsInput,
): Effect.Effect<OversightListRevisionsQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) return failInvalid("invalid conversationId");
  const parsedMsg = parseMessageId(input.messageId);
  if (!parsedMsg.ok) return failInvalid("invalid messageId");
  return Effect.succeed({
    _tag: "OversightListRevisionsQuery",
    conversationId: parsedConv.value,
    messageId: parsedMsg.value,
  });
}

export function parseOversightListEntitiesQuery(
  input: OversightListEntitiesInput,
): Effect.Effect<OversightListEntitiesQuery, InvalidInput> {
  const parsedConv = parseConversationId(input.conversationId);
  if (!parsedConv.ok) return failInvalid("invalid conversationId");
  const limit = input.limit ?? DEFAULT_OVERSIGHT_ENTITY_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_OVERSIGHT_ENTITY_LIMIT
  ) {
    return failInvalid(
      `limit must be between 1 and ${MAX_OVERSIGHT_ENTITY_LIMIT}`,
    );
  }
  return Effect.succeed({
    _tag: "OversightListEntitiesQuery",
    conversationId: parsedConv.value,
    limit,
  });
}

export function parseOversightSearchMessagesQuery(
  input: OversightSearchMessagesInput,
): Effect.Effect<OversightSearchMessagesQuery, InvalidInput> {
  const trimmed = input.query.trim();
  const codePoints = Array.from(trimmed).length;
  if (codePoints < 1 || codePoints > MAX_SEARCH_QUERY_CODE_POINTS) {
    return failInvalid(
      `query must be between 1 and ${MAX_SEARCH_QUERY_CODE_POINTS} characters`,
    );
  }
  let conversationId: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) return failInvalid("invalid conversationId");
    conversationId = parsed.value;
  }
  let senderParticipantId: ParticipantId | undefined;
  if (input.senderParticipantId !== undefined) {
    const parsed = parseParticipantId(input.senderParticipantId);
    if (!parsed.ok) return failInvalid("invalid senderParticipantId");
    senderParticipantId = parsed.value;
  }
  let agentParticipantId: ParticipantId | undefined;
  if (input.agentParticipantId !== undefined) {
    const parsed = parseParticipantId(input.agentParticipantId);
    if (!parsed.ok) return failInvalid("invalid agentParticipantId");
    agentParticipantId = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_SEARCH_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
    return failInvalid(`limit must be between 1 and ${MAX_SEARCH_LIMIT}`);
  }
  return Effect.succeed({
    _tag: "OversightSearchMessagesQuery",
    query: trimmed,
    ...(conversationId !== undefined ? { conversationId } : {}),
    ...(senderParticipantId !== undefined ? { senderParticipantId } : {}),
    ...(agentParticipantId !== undefined ? { agentParticipantId } : {}),
    limit,
  });
}

export function toOversightConversationSummaryWireRecord(
  snapshot: OversightConversationSummarySnapshot,
): OversightConversationSummaryWire {
  return {
    conversationId: snapshot.conversationId,
    workspaceId: snapshot.workspaceId,
    kind: snapshot.kind,
    slug: snapshot.slug,
    name: snapshot.name,
    purpose: snapshot.purpose,
    groupPath: snapshot.groupPath,
    archivedAt:
      snapshot.archivedAt === null ? null : snapshot.archivedAt.toISOString(),
    lastSequence: snapshot.lastSequence.toString(),
    lastMessageAt:
      snapshot.lastMessageAt === null
        ? null
        : snapshot.lastMessageAt.toISOString(),
    createdAt: snapshot.createdAt.toISOString(),
    updatedAt: snapshot.updatedAt.toISOString(),
    accessScope: snapshot.accessScope,
    ownedAgentParticipantIds: [...snapshot.ownedAgentParticipantIds],
    members: snapshot.members.map((member) => ({
      participantId: member.participantId,
      handle: member.handle,
      displayName: member.displayName,
      kind: member.kind,
      workspaceRole: member.workspaceRole,
      conversationRole: member.conversationRole,
      ownerParticipantId: member.ownerParticipantId,
      active: member.active,
    })),
    latestMessagePreview:
      snapshot.latestMessagePreview === null
        ? null
        : {
            messageId: snapshot.latestMessagePreview.messageId,
            senderParticipantId:
              snapshot.latestMessagePreview.senderParticipantId,
            senderDisplayName: snapshot.latestMessagePreview.senderDisplayName,
            senderHandle: snapshot.latestMessagePreview.senderHandle,
            sequence: snapshot.latestMessagePreview.sequence.toString(),
            snippet: snapshot.latestMessagePreview.snippet,
            postedAt: snapshot.latestMessagePreview.postedAt.toISOString(),
          },
  };
}

export function toOversightListConversationsWireRecord(
  snapshot: OversightListConversationsSnapshot,
): OversightListConversationsResponse {
  return {
    conversations: snapshot.conversations.map(
      toOversightConversationSummaryWireRecord,
    ),
    hasMore: snapshot.hasMore,
    nextCursor:
      snapshot.nextCursor === null
        ? null
        : encodeOversightConversationCursor(snapshot.nextCursor),
  };
}

export function toOversightConversationViewWireRecord(
  snapshot: OversightConversationDetailSnapshot,
): OversightConversationView {
  return {
    conversation: toOversightConversationSummaryWireRecord(
      snapshot.conversation,
    ),
    instructions:
      snapshot.instructions === null
        ? null
        : toChannelInstructionsWireRecord(snapshot.instructions),
  };
}

export function toOversightListMessagesWireRecord(
  snapshot: OversightMessagesSnapshot,
): OversightListMessagesResponse {
  const feed = toListMessagesWireRecord(snapshot.feed);
  return {
    conversationId: snapshot.conversationId,
    accessScope: snapshot.accessScope,
    messages: feed.messages,
    hasMore: feed.hasMore,
    nextBeforeSequence: feed.nextBeforeSequence,
  };
}

export function toOversightListThreadWireRecord(
  snapshot: OversightThreadSnapshot,
): OversightListThreadResponse {
  const thread = toListThreadMessagesWireRecord(snapshot.thread);
  return {
    conversationId: snapshot.conversationId,
    accessScope: snapshot.accessScope,
    root: thread.root,
    replies: thread.replies,
    hasMore: thread.hasMore,
    nextAfterSequence: thread.nextAfterSequence,
  };
}

export function toOversightListRevisionsWireRecord(
  snapshot: OversightRevisionsSnapshot,
): OversightListRevisionsResponse {
  const rev = toListMessageRevisionsWireRecord(snapshot.revisions);
  return {
    messageId: rev.messageId,
    conversationId: rev.conversationId,
    accessScope: snapshot.accessScope,
    revisionCount: rev.revisionCount,
    currentBlocks: rev.currentBlocks,
    editedAt: rev.editedAt,
    revisions: rev.revisions,
  };
}

export function toOversightListEntitiesWireRecord(
  snapshot: OversightEntitiesSnapshot,
): OversightListEntitiesResponse {
  return {
    conversationId: snapshot.conversationId,
    accessScope: snapshot.accessScope,
    requests: [...snapshot.requests],
    handoffs: [...snapshot.handoffs],
    approvals: [...snapshot.approvals],
    knowledgeRequests: [...snapshot.knowledgeRequests],
    memories: [...snapshot.memories],
    artefacts: [...snapshot.artefacts],
  };
}

export function toOversightSearchMessagesWireRecord(
  snapshot: SearchMessagesResultSnapshot,
): OversightSearchMessagesResponse {
  return toSearchMessagesWireRecord(snapshot);
}

export type OversightConversationMessageWire = ConversationMessage;
export { toConversationMessageWireRecord };
