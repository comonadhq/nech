import {
  parseApprovalId,
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  type ApprovalId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
} from "@nech/auth";
import {
  toPlainMessagePreview,
  type PreviewMentionLike,
} from "@nech/contracts";
import { sql } from "drizzle-orm";
import type { DbFailure } from "./billing";
import {
  isRecord,
  parseUuidArray,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export type OversightAccessScopeDb = "member" | "agent_owner";

export type OversightConversationKindDb =
  "public_channel" | "private_channel" | "dm" | "group_dm";

export interface OversightConversationCursorDb {
  readonly activityAt: string;
  readonly id: ConversationId;
}

export interface OversightListConversationsDbQuery {
  readonly kind?: OversightConversationKindDb | null | undefined;
  readonly agentParticipantId?: ParticipantId | null | undefined;
  readonly includeMemberConversations?: boolean | undefined;
  readonly cursor?: OversightConversationCursorDb | null | undefined;
  readonly limit?: number | undefined;
}

export interface OversightListConversationsDbResult {
  readonly conversations: readonly unknown[];
  readonly hasMore: boolean;
  readonly nextCursor: OversightConversationCursorDb | null;
}

export interface OversightOpenConversationDbResult {
  readonly conversation: Readonly<Record<string, unknown>>;
  readonly instructions: Readonly<Record<string, unknown>> | null;
}

export interface OversightListMessagesDbQuery {
  readonly conversationId: ConversationId;
  readonly beforeSequence?: bigint | null | undefined;
  readonly limit?: number | undefined;
}

export interface OversightListMessagesDbResult {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScopeDb;
  readonly messages: readonly unknown[];
  readonly hasMore: boolean;
  readonly nextBeforeSequence: string | null;
}

export interface OversightListThreadDbQuery {
  readonly conversationId: ConversationId;
  readonly threadRootMessageId: MessageId;
  readonly afterSequence?: bigint | null | undefined;
  readonly limit?: number | undefined;
}

export interface OversightListThreadDbResult {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScopeDb;
  readonly root: Readonly<Record<string, unknown>>;
  readonly replies: readonly unknown[];
  readonly hasMore: boolean;
  readonly nextAfterSequence: string | null;
}

export interface OversightListRevisionsDbQuery {
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
}

export interface OversightListRevisionsDbResult {
  readonly messageId: string;
  readonly conversationId: string;
  readonly accessScope: OversightAccessScopeDb;
  readonly revisionCount: number;
  readonly currentBlocks: readonly unknown[];
  readonly editedAt: string | null;
  readonly revisions: readonly unknown[];
}

export interface OversightListEntitiesDbQuery {
  readonly conversationId: ConversationId;
  readonly limit?: number | undefined;
}

export interface OversightListEntitiesDbResult {
  readonly conversationId: ConversationId;
  readonly accessScope: OversightAccessScopeDb;
  readonly requests: readonly unknown[];
  readonly handoffs: readonly unknown[];
  readonly approvals: readonly unknown[];
  readonly knowledgeRequests: readonly unknown[];
  readonly memories: readonly unknown[];
  readonly artefacts: readonly unknown[];
}

export interface OversightSearchMessagesDbQuery {
  readonly query: string;
  readonly conversationId?: ConversationId | null | undefined;
  readonly senderParticipantId?: ParticipantId | null | undefined;
  readonly agentParticipantId?: ParticipantId | null | undefined;
  readonly limit?: number | undefined;
}

export interface OversightSearchMessagesDbResult {
  readonly query: string;
  readonly hits: readonly unknown[];
}

export interface OversightResolveDownloadDbQuery {
  readonly artefactId: ArtefactId;
  readonly versionNumber?: number | null | undefined;
}

export interface OversightResolvedArtefactDownloadRecord {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface OversightVerifyRealtimeDbQuery {
  readonly conversationIds?: readonly ConversationId[] | undefined;
  readonly approvalIds?: readonly ApprovalId[] | undefined;
}

export interface OversightVerifiedRealtimeRecord {
  readonly oversightConversationIds: readonly ConversationId[];
  readonly visibleApprovalIds: readonly ApprovalId[];
}

export type OversightDbFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string };

export type OversightArtefactDownloadDbFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ForbiddenRestricted"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ArtefactUnavailable"; readonly reason: string }
  | { readonly _tag: "ArtefactRevoked"; readonly reason: string }
  | { readonly _tag: "ArtefactNotReady"; readonly reason: string }
  | { readonly _tag: "ArtefactQuarantined"; readonly reason: string }
  | { readonly _tag: "ArtefactScanFailed"; readonly reason: string };

export interface OversightStore {
  listConversations(
    principal: ParticipantPrincipal,
    query: OversightListConversationsDbQuery,
  ): Promise<
    Result<OversightListConversationsDbResult, OversightDbFailure | DbFailure>
  >;
  openConversation(
    principal: ParticipantPrincipal,
    conversationId: ConversationId,
  ): Promise<
    Result<OversightOpenConversationDbResult, OversightDbFailure | DbFailure>
  >;
  listMessages(
    principal: ParticipantPrincipal,
    query: OversightListMessagesDbQuery,
  ): Promise<
    Result<OversightListMessagesDbResult, OversightDbFailure | DbFailure>
  >;
  listThread(
    principal: ParticipantPrincipal,
    query: OversightListThreadDbQuery,
  ): Promise<
    Result<OversightListThreadDbResult, OversightDbFailure | DbFailure>
  >;
  listRevisions(
    principal: ParticipantPrincipal,
    query: OversightListRevisionsDbQuery,
  ): Promise<
    Result<OversightListRevisionsDbResult, OversightDbFailure | DbFailure>
  >;
  listEntities(
    principal: ParticipantPrincipal,
    query: OversightListEntitiesDbQuery,
  ): Promise<
    Result<OversightListEntitiesDbResult, OversightDbFailure | DbFailure>
  >;
  searchMessages(
    principal: ParticipantPrincipal,
    query: OversightSearchMessagesDbQuery,
  ): Promise<
    Result<OversightSearchMessagesDbResult, OversightDbFailure | DbFailure>
  >;
  resolveDownload(
    principal: ParticipantPrincipal,
    query: OversightResolveDownloadDbQuery,
  ): Promise<
    Result<
      OversightResolvedArtefactDownloadRecord,
      OversightArtefactDownloadDbFailure | DbFailure
    >
  >;
  verifyRealtime(
    principal: ParticipantPrincipal,
    query: OversightVerifyRealtimeDbQuery,
  ): Promise<
    Result<OversightVerifiedRealtimeRecord, OversightDbFailure | DbFailure>
  >;
}

const TIMESTAMP_KEYS = new Set<string>([
  "archivedAt",
  "lastMessageAt",
  "createdAt",
  "updatedAt",
  "postedAt",
  "editedAt",
  "deletedAt",
  "latestReplyAt",
  "expiresAt",
  "terminalAt",
  "closedAt",
  "decidedAt",
  "consumedAt",
  "confirmedAt",
  "scannedAt",
  "revokedAt",
  "activityAt",
]);

function normalizeTimestampValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toISOString();
}

function normalizeJsonTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeJsonTimestamps(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  const normalized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (TIMESTAMP_KEYS.has(key)) {
      normalized[key] = normalizeTimestampValue(entry);
    } else {
      normalized[key] = normalizeJsonTimestamps(entry);
    }
  }
  return normalized;
}

function parseJsonObject(
  value: unknown,
): Readonly<Record<string, unknown>> | null {
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      const normalized = normalizeJsonTimestamps(parsed);
      return isRecord(normalized) ? normalized : null;
    } catch {
      return null;
    }
  }
  const normalized = normalizeJsonTimestamps(value);
  return isRecord(normalized) ? normalized : null;
}

function isAccessScope(value: unknown): value is OversightAccessScopeDb {
  return value === "member" || value === "agent_owner";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mapPgErrorToStorageFailure(error: unknown): StorageFailure {
  const code = readPgErrorCode(error);
  if (code === "55P03") {
    return {
      _tag: "StorageUnavailable",
      reason: "oversight lock timeout exceeded",
    };
  }
  if (code === "57014") {
    return {
      _tag: "StorageUnavailable",
      reason: "oversight statement timeout exceeded",
    };
  }
  return { _tag: "StorageUnavailable", reason: errorMessage(error) };
}

function storageFailure(reason: string): Result<never, StorageFailure> {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

function requireHumanJwtPrincipal(
  principal: ParticipantPrincipal,
): Result<void, OversightDbFailure> {
  if (principal.kind !== "human" || principal.authMode !== "jwt") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "active human JWT principal is required for agent oversight",
      },
    };
  }
  return { ok: true, value: undefined };
}

async function applyOversightTxTimeouts(tx: RlsTx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
}

const OVERSIGHT_CONVERSATION_PREVIEW_MAX_CODE_POINTS = 200;
const OVERSIGHT_REPLY_SNIPPET_MAX_CODE_POINTS = 160;
const OVERSIGHT_SEARCH_SNIPPET_MAX_CODE_POINTS = 240;

function parseOversightPreviewMentions(
  raw: unknown,
): readonly PreviewMentionLike[] {
  if (!Array.isArray(raw)) return [];
  const out: PreviewMentionLike[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item.participantId !== "string" ||
      typeof item.displayName !== "string"
    ) {
      continue;
    }
    out.push({
      participantId: item.participantId,
      displayName: item.displayName,
      handle: typeof item.handle === "string" ? item.handle : null,
    });
  }
  return out;
}

function formatOversightPreviewSnippet(
  preview: Readonly<Record<string, unknown>>,
  maxCodePoints: number,
): string {
  const mentions = parseOversightPreviewMentions(preview.mentions);
  if (preview.redacted === true) {
    return toPlainMessagePreview({
      blocks: [{ type: "redacted" }],
      mentions,
      maxCodePoints,
    });
  }
  if (preview.rawText === "" && typeof preview.snippet === "string") {
    return toPlainMessagePreview({
      blocks: [{ type: "artefact_ref", filename: preview.snippet }],
      maxCodePoints,
    });
  }
  if (typeof preview.rawText === "string") {
    return toPlainMessagePreview({
      text: preview.rawText,
      mentions,
      maxCodePoints,
    });
  }
  if (typeof preview.snippet === "string") {
    return toPlainMessagePreview({
      text: preview.snippet,
      mentions,
      maxCodePoints,
    });
  }
  return "";
}

function stripInternalPreviewFields(
  preview: Readonly<Record<string, unknown>>,
  snippet: string,
): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(preview)) {
    if (key === "rawText" || key === "redacted" || key === "mentions") {
      continue;
    }
    cleaned[key] = value;
  }
  cleaned.snippet = snippet;
  return cleaned;
}

function normalizeOversightConversationSummary(item: unknown): unknown {
  if (!isRecord(item) || !isRecord(item.latestMessagePreview)) {
    return item;
  }
  const preview = item.latestMessagePreview;
  const snippet = formatOversightPreviewSnippet(
    preview,
    OVERSIGHT_CONVERSATION_PREVIEW_MAX_CODE_POINTS,
  );
  return {
    ...item,
    latestMessagePreview: stripInternalPreviewFields(preview, snippet),
  };
}

function normalizeOversightMessage(item: Readonly<Record<string, unknown>>) {
  const message = { ...item, labels: [] };
  if (!isRecord(item.latestReply)) return message;
  const latestReply = item.latestReply;
  const snippet = formatOversightPreviewSnippet(
    latestReply,
    OVERSIGHT_REPLY_SNIPPET_MAX_CODE_POINTS,
  );
  return {
    ...message,
    latestReply: stripInternalPreviewFields(latestReply, snippet),
  };
}

function normalizeOversightSearchHit(item: unknown): unknown {
  if (!isRecord(item)) return item;
  const mentions = parseOversightPreviewMentions(item.mentions);
  const snippet = Array.isArray(item.blocks)
    ? toPlainMessagePreview({
        blocks: item.blocks,
        mentions,
        maxCodePoints: OVERSIGHT_SEARCH_SNIPPET_MAX_CODE_POINTS,
      })
    : toPlainMessagePreview({
        text: typeof item.snippet === "string" ? item.snippet : "",
        mentions,
        maxCodePoints: OVERSIGHT_SEARCH_SNIPPET_MAX_CODE_POINTS,
      });
  return {
    ...item,
    snippet,
  };
}

function parseNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return undefined;
}

export async function listOversightConversationsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightListConversationsDbQuery,
): Promise<
  Result<
    OversightListConversationsDbResult,
    OversightDbFailure | StorageFailure
  >
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, payload
        from private.oversight_list_conversations_in_tx(
          ${query.kind ?? null}::text,
          ${query.agentParticipantId ?? null}::uuid,
          ${query.includeMemberConversations ?? false}::boolean,
          ${query.cursor?.activityAt ?? null}::timestamptz,
          ${query.cursor?.id ?? null}::uuid,
          ${query.limit ?? 50}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure(
      "corrupt oversight_list_conversations_in_tx response",
    );
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid oversight conversations query",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "oversight agent or conversation is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (
        payload === null ||
        !Array.isArray(payload.conversations) ||
        typeof payload.hasMore !== "boolean"
      ) {
        return storageFailure("corrupt oversight conversations payload");
      }
      let nextCursor: OversightConversationCursorDb | null = null;
      if (payload.nextCursor !== null && payload.nextCursor !== undefined) {
        if (
          !isRecord(payload.nextCursor) ||
          typeof payload.nextCursor.activityAt !== "string" ||
          typeof payload.nextCursor.id !== "string"
        ) {
          return storageFailure("corrupt oversight conversations cursor");
        }
        const parsedId = parseConversationId(payload.nextCursor.id);
        if (!parsedId.ok) {
          return storageFailure("corrupt oversight conversations cursor id");
        }
        nextCursor = {
          activityAt: payload.nextCursor.activityAt,
          id: parsedId.value,
        };
      }
      return {
        ok: true,
        value: {
          conversations: payload.conversations.map(
            normalizeOversightConversationSummary,
          ),
          hasMore: payload.hasMore,
          nextCursor,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_list_conversations_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function openOversightConversationInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<OversightOpenConversationDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, payload
        from private.oversight_get_conversation_in_tx(${conversationId}::uuid)`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_get_conversation_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (payload === null || !isRecord(payload.conversation)) {
        return storageFailure("corrupt oversight conversation payload");
      }
      const instructions =
        payload.instructions === null || payload.instructions === undefined
          ? null
          : isRecord(payload.instructions)
            ? payload.instructions
            : undefined;
      if (instructions === undefined) {
        return storageFailure("corrupt oversight instructions payload");
      }
      const normalizedConversation = normalizeOversightConversationSummary(
        payload.conversation,
      );
      if (!isRecord(normalizedConversation)) {
        return storageFailure("corrupt oversight conversation payload");
      }
      return {
        ok: true,
        value: {
          conversation: normalizedConversation,
          instructions,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_get_conversation_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function listOversightMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightListMessagesDbQuery,
): Promise<
  Result<OversightListMessagesDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, access_scope, payload
        from private.oversight_list_messages_in_tx(
          ${query.conversationId}::uuid,
          ${query.beforeSequence !== undefined && query.beforeSequence !== null ? query.beforeSequence.toString() : null}::bigint,
          ${query.limit ?? 50}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_list_messages_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (
        !isAccessScope(row.access_scope) ||
        payload === null ||
        !Array.isArray(payload.messages) ||
        !payload.messages.every(isRecord) ||
        typeof payload.hasMore !== "boolean" ||
        (payload.nextBeforeSequence !== null &&
          typeof payload.nextBeforeSequence !== "string")
      ) {
        return storageFailure("corrupt oversight messages payload");
      }
      return {
        ok: true,
        value: {
          conversationId: query.conversationId,
          accessScope: row.access_scope,
          messages: payload.messages.map(normalizeOversightMessage),
          hasMore: payload.hasMore,
          nextBeforeSequence: payload.nextBeforeSequence,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_list_messages_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function listOversightThreadInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightListThreadDbQuery,
): Promise<
  Result<OversightListThreadDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, access_scope, payload
        from private.oversight_list_thread_in_tx(
          ${query.conversationId}::uuid,
          ${query.threadRootMessageId}::uuid,
          ${query.afterSequence !== undefined && query.afterSequence !== null ? query.afterSequence.toString() : null}::bigint,
          ${query.limit ?? 50}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_list_thread_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "message_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "thread root message is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (
        !isAccessScope(row.access_scope) ||
        payload === null ||
        !isRecord(payload.root) ||
        !Array.isArray(payload.replies) ||
        !payload.replies.every(isRecord) ||
        typeof payload.hasMore !== "boolean" ||
        (payload.nextAfterSequence !== null &&
          typeof payload.nextAfterSequence !== "string")
      ) {
        return storageFailure("corrupt oversight thread payload");
      }
      return {
        ok: true,
        value: {
          conversationId: query.conversationId,
          accessScope: row.access_scope,
          root: normalizeOversightMessage(payload.root),
          replies: payload.replies.map(normalizeOversightMessage),
          hasMore: payload.hasMore,
          nextAfterSequence: payload.nextAfterSequence,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_list_thread_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function listOversightRevisionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightListRevisionsDbQuery,
): Promise<
  Result<OversightListRevisionsDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, access_scope, payload
        from private.oversight_list_revisions_in_tx(
          ${query.conversationId}::uuid,
          ${query.messageId}::uuid
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_list_revisions_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "message_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "message is unavailable or deleted",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      const revisionCount =
        payload === null
          ? undefined
          : parseNonNegativeInt(payload.revisionCount);
      if (
        !isAccessScope(row.access_scope) ||
        payload === null ||
        typeof payload.messageId !== "string" ||
        typeof payload.conversationId !== "string" ||
        revisionCount === undefined ||
        !Array.isArray(payload.currentBlocks) ||
        (payload.editedAt !== null && typeof payload.editedAt !== "string") ||
        !Array.isArray(payload.revisions)
      ) {
        return storageFailure("corrupt oversight revisions payload");
      }
      return {
        ok: true,
        value: {
          messageId: payload.messageId,
          conversationId: payload.conversationId,
          accessScope: row.access_scope,
          revisionCount,
          currentBlocks: payload.currentBlocks,
          editedAt: payload.editedAt,
          revisions: payload.revisions,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_list_revisions_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function listOversightEntitiesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightListEntitiesDbQuery,
): Promise<
  Result<OversightListEntitiesDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, access_scope, payload
        from private.oversight_list_entities_in_tx(
          ${query.conversationId}::uuid,
          ${query.limit ?? 50}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_list_entities_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (
        !isAccessScope(row.access_scope) ||
        payload === null ||
        !Array.isArray(payload.requests) ||
        !Array.isArray(payload.handoffs) ||
        !Array.isArray(payload.approvals) ||
        !Array.isArray(payload.knowledgeRequests) ||
        !Array.isArray(payload.memories) ||
        !Array.isArray(payload.artefacts)
      ) {
        return storageFailure("corrupt oversight entities payload");
      }
      return {
        ok: true,
        value: {
          conversationId: query.conversationId,
          accessScope: row.access_scope,
          requests: payload.requests,
          handoffs: payload.handoffs,
          approvals: payload.approvals,
          knowledgeRequests: payload.knowledgeRequests,
          memories: payload.memories,
          artefacts: payload.artefacts,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_list_entities_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function searchOversightMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightSearchMessagesDbQuery,
): Promise<
  Result<OversightSearchMessagesDbResult, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, payload
        from private.oversight_search_messages_in_tx(
          ${query.query}::text,
          ${query.conversationId ?? null}::uuid,
          ${query.senderParticipantId ?? null}::uuid,
          ${query.agentParticipantId ?? null}::uuid,
          ${query.limit ?? 20}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt oversight_search_messages_in_tx response");
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "active human JWT principal is required for agent oversight",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid oversight search query",
        },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is unavailable",
        },
      };
    case "ok": {
      const payload = parseJsonObject(row.payload);
      if (
        payload === null ||
        typeof payload.query !== "string" ||
        !Array.isArray(payload.hits)
      ) {
        return storageFailure("corrupt oversight search payload");
      }
      return {
        ok: true,
        value: {
          query: payload.query,
          hits: payload.hits.map(normalizeOversightSearchHit),
        },
      };
    }
    default:
      return storageFailure(
        `unexpected oversight_search_messages_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function resolveOversightArtefactDownloadInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightResolveDownloadDbQuery,
): Promise<
  Result<
    OversightResolvedArtefactDownloadRecord,
    OversightArtefactDownloadDbFailure | StorageFailure
  >
> {
  if (principal.kind !== "human" || principal.authMode !== "jwt") {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "active human JWT principal is required for oversight download",
      },
    };
  }

  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          artefact_id,
          version_id,
          version_number,
          storage_bucket,
          storage_object_key,
          filename,
          declared_mime_type,
          detected_mime_type,
          size_bytes,
          sha256
        from private.resolve_oversight_artefact_download_in_tx(
          ${query.artefactId}::uuid,
          ${query.versionNumber ?? null}::integer
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure(
      "corrupt resolve_oversight_artefact_download_in_tx response",
    );
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "active human JWT principal is required for oversight download",
        },
      };
    case "forbidden_restricted":
      return {
        ok: false,
        error: {
          _tag: "ForbiddenRestricted",
          reason: "artefact binary is restricted to another participant",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid artefact download parameters",
        },
      };
    case "artefact_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ArtefactUnavailable",
          reason: "artefact is unavailable",
        },
      };
    case "artefact_revoked":
      return {
        ok: false,
        error: {
          _tag: "ArtefactRevoked",
          reason: "artefact has been revoked",
        },
      };
    case "artefact_not_ready":
      return {
        ok: false,
        error: {
          _tag: "ArtefactNotReady",
          reason: "artefact scan is not yet clean",
        },
      };
    case "artefact_quarantined":
      return {
        ok: false,
        error: {
          _tag: "ArtefactQuarantined",
          reason: "artefact is quarantined",
        },
      };
    case "artefact_scan_failed":
      return {
        ok: false,
        error: {
          _tag: "ArtefactScanFailed",
          reason: "artefact scan failed",
        },
      };
    case "ok": {
      const versionNumber = parseNonNegativeInt(row.version_number);
      const sizeBytes = parseNonNegativeInt(row.size_bytes);
      if (
        typeof row.artefact_id !== "string" ||
        typeof row.version_id !== "string" ||
        versionNumber === undefined ||
        versionNumber < 1 ||
        typeof row.storage_bucket !== "string" ||
        typeof row.storage_object_key !== "string" ||
        typeof row.filename !== "string" ||
        typeof row.declared_mime_type !== "string" ||
        typeof row.detected_mime_type !== "string" ||
        sizeBytes === undefined ||
        typeof row.sha256 !== "string"
      ) {
        return storageFailure("corrupt oversight artefact download metadata");
      }
      const artefactId = parseArtefactId(row.artefact_id);
      const versionId = parseArtefactVersionId(row.version_id);
      if (!artefactId.ok || !versionId.ok) {
        return storageFailure("corrupt oversight artefact identifiers");
      }
      return {
        ok: true,
        value: {
          artefactId: artefactId.value,
          versionId: versionId.value,
          versionNumber,
          storageBucket: row.storage_bucket,
          storageObjectKey: row.storage_object_key,
          filename: row.filename,
          declaredMimeType: row.declared_mime_type,
          detectedMimeType: row.detected_mime_type,
          sizeBytes,
          sha256: row.sha256,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected resolve_oversight_artefact_download_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function verifyOversightRealtimeAccessInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: OversightVerifyRealtimeDbQuery,
): Promise<
  Result<OversightVerifiedRealtimeRecord, OversightDbFailure | StorageFailure>
> {
  const humanCheck = requireHumanJwtPrincipal(principal);
  if (!humanCheck.ok) return humanCheck;

  const convLiteral = `{${(query.conversationIds ?? []).join(",")}}`;
  const approvalLiteral = `{${(query.approvalIds ?? []).join(",")}}`;
  let rows: Iterable<unknown>;
  try {
    await applyOversightTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, oversight_conversation_ids, visible_approval_ids
        from private.verify_oversight_realtime_access_in_tx(
          ${convLiteral}::uuid[],
          ${approvalLiteral}::uuid[]
        )`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure(
      "corrupt verify_oversight_realtime_access_in_tx response",
    );
  }

  switch (row.outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "active human JWT principal is required for oversight realtime",
        },
      };
    case "ok": {
      const rawConvs = parseUuidArray(row.oversight_conversation_ids);
      const rawApprovals = parseUuidArray(row.visible_approval_ids);
      if (rawConvs === undefined || rawApprovals === undefined) {
        return storageFailure("corrupt oversight realtime arrays");
      }
      const oversightConversationIds: ConversationId[] = [];
      for (const rawId of rawConvs) {
        const parsed = parseConversationId(rawId);
        if (!parsed.ok) {
          return storageFailure("corrupt oversight conversation id");
        }
        oversightConversationIds.push(parsed.value);
      }
      const visibleApprovalIds: ApprovalId[] = [];
      for (const rawId of rawApprovals) {
        const parsed = parseApprovalId(rawId);
        if (!parsed.ok) {
          return storageFailure("corrupt oversight approval id");
        }
        visibleApprovalIds.push(parsed.value);
      }
      return {
        ok: true,
        value: {
          oversightConversationIds,
          visibleApprovalIds,
        },
      };
    }
    default:
      return storageFailure(
        `unexpected verify_oversight_realtime_access_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function listOversightConversations(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightListConversationsDbQuery,
): Promise<
  Result<OversightListConversationsDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listOversightConversationsInTx(tx, principal, query),
  );
}

export async function openOversightConversation(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<
  Result<OversightOpenConversationDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    openOversightConversationInTx(tx, principal, conversationId),
  );
}

export async function listOversightMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightListMessagesDbQuery,
): Promise<
  Result<OversightListMessagesDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listOversightMessagesInTx(tx, principal, query),
  );
}

export async function listOversightThread(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightListThreadDbQuery,
): Promise<
  Result<OversightListThreadDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listOversightThreadInTx(tx, principal, query),
  );
}

export async function listOversightRevisions(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightListRevisionsDbQuery,
): Promise<
  Result<OversightListRevisionsDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listOversightRevisionsInTx(tx, principal, query),
  );
}

export async function listOversightEntities(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightListEntitiesDbQuery,
): Promise<
  Result<OversightListEntitiesDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listOversightEntitiesInTx(tx, principal, query),
  );
}

export async function searchOversightMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightSearchMessagesDbQuery,
): Promise<
  Result<OversightSearchMessagesDbResult, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    searchOversightMessagesInTx(tx, principal, query),
  );
}

export async function resolveOversightArtefactDownload(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightResolveDownloadDbQuery,
): Promise<
  Result<
    OversightResolvedArtefactDownloadRecord,
    OversightArtefactDownloadDbFailure | DbFailure
  >
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    resolveOversightArtefactDownloadInTx(tx, principal, query),
  );
}

export async function verifyOversightRealtimeAccess(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: OversightVerifyRealtimeDbQuery,
): Promise<
  Result<OversightVerifiedRealtimeRecord, OversightDbFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    verifyOversightRealtimeAccessInTx(tx, principal, query),
  );
}

export function createOversightStore(rlsDb: RlsDb): OversightStore {
  return {
    listConversations: (principal, query) =>
      listOversightConversations(rlsDb, principal, query),
    openConversation: (principal, conversationId) =>
      openOversightConversation(rlsDb, principal, conversationId),
    listMessages: (principal, query) =>
      listOversightMessages(rlsDb, principal, query),
    listThread: (principal, query) =>
      listOversightThread(rlsDb, principal, query),
    listRevisions: (principal, query) =>
      listOversightRevisions(rlsDb, principal, query),
    listEntities: (principal, query) =>
      listOversightEntities(rlsDb, principal, query),
    searchMessages: (principal, query) =>
      searchOversightMessages(rlsDb, principal, query),
    resolveDownload: (principal, query) =>
      resolveOversightArtefactDownload(rlsDb, principal, query),
    verifyRealtime: (principal, query) =>
      verifyOversightRealtimeAccess(rlsDb, principal, query),
  };
}
