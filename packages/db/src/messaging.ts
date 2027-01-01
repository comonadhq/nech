import type { DbFailure } from "./billing";
import { REFUSED_TEXT_REFUSAL } from "./access-refusal";
import { mapAnswerWaitsError, mapWriteRefusal } from "./answer-waits";
import { finishAdapterEvent, type AdapterEvent } from "./adapters";
import type { PolicyBudgetDbFailure } from "./governance";
import { createHash } from "node:crypto";
import {
  MAX_SENDER_HARNESS_CODE_POINTS,
  normalizeSenderHarness,
  isDataBlock,
  withinDataBlockLimits,
  toPlainMessagePreview,
} from "@nech/contracts";
import {
  parseConversationId,
  parseMessageId,
  parseMessageRevisionId,
  parseOutboxId,
  parseParticipantId,
  type ArtefactVersionId,
  type ConnectionId,
  type ConversationId,
  type DeliveryWorkerPrincipal,
  type IdempotencyKey,
  type MessageId,
  type MessageRevisionId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  FILE_STAYS_BECAUSE_VALUES,
  type ClientMessageBlock,
  canonicalJson,
  sharedFileState,
  type DeletedFileResult,
  type FileStaysBecause,
  type PictureShape,
  type ChangeMessageReaction,
  type ReactionChange,
  type ThreadLabel,
  type LabelChange,
  type ScheduleMessage,
  type ScheduleMessageResponse,
  type ListScheduledMessagesInput,
  type ListScheduledMessagesResponse,
  type CancelScheduledMessageInput,
  type CancelScheduledMessageResponse,
  isScheduledMessageList,
  isScheduleReceipt,
  type ChangeThreadPreference,
  type ThreadPreference,
  type ChangeThreadLabel,
  type ReactionSummary,
  type InboxPollQuery,
  type SharedFileState,
} from "@nech/domain";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { isArtefactScanStatus } from "./artefacts";
import {
  isRecord,
  parseOptionalDate,
  withRlsTransaction,
  type RlsDb,
  type RlsTransactionOptions,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  artefacts,
  artefactVersions,
  channels,
  connections,
  conversations,
  inboxItems,
  threadInboxPreferences,
  threadLabels,
  messageReactions,
  messageMentions,
  messageRevisions,
  messages,
  outboxEvents,
  participants,
} from "./schema/workspaces";

export const DEFAULT_INBOX_POLL_LIMIT = 50;
export const MAX_INBOX_POLL_LIMIT = 100;

export const MAX_MESSAGE_MENTIONS = 50;
export const MAX_MESSAGE_ARTEFACT_ATTACHMENTS = 10;
export const DEFAULT_THREAD_REPLY_LIMIT = 50;
export const MAX_THREAD_REPLY_LIMIT = 100;
export const MAX_FEED_PAGE_LIMIT = 100;

export const MESSAGE_READ_SNAPSHOT: RlsTransactionOptions = {
  isolationLevel: "repeatable read",
  accessMode: "read only",
};
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;
export const MAX_SEARCH_SNIPPET_CODE_POINTS = 240;

export type MessageKind =
  | "message"
  | "request"
  | "response"
  | "event"
  | "handoff"
  | "knowledge_request"
  | "knowledge_response"
  | "approval_request"
  | "approval_response";

export type StoredKnowledgeAction = "ask" | "answer" | "cancel";

export type StoredKnowledgeStatus = "open" | "responded" | "cancelled";

export type StoredKnowledgeOutcome =
  "answered" | "partial" | "unknown" | "restricted" | "declined";

export type StoredHandoffAction =
  | "create"
  | "accept"
  | "ask_clarification"
  | "provide_clarification"
  | "return_result"
  | "complete"
  | "decline"
  | "cancel";

export type StoredHandoffStatus =
  | "open"
  | "accepted"
  | "needs_clarification"
  | "returned"
  | "completed"
  | "declined"
  | "cancelled";

export const REQUEST_ACTION_VALUES = [
  "create",
  "accept",
  "decline",
  "ask_input",
  "provide_input",
  "respond",
  "complete",
  "return",
  "fail",
  "cancel",
  "expire",
  "claim",
  "release",
  "lease_expire",
] as const;

export type StoredRequestAction = (typeof REQUEST_ACTION_VALUES)[number];

export type StoredRequestStatus =
  | "requested"
  | "accepted"
  | "needs_input"
  | "submitted"
  | "completed"
  | "declined"
  | "failed"
  | "cancelled"
  | "expired";

export interface TextBlock {
  readonly type: "text";
  readonly text: string;
}

export interface RequestRefBlock {
  readonly type: "request_ref";
  readonly requestId: string;
  readonly action: StoredRequestAction;
  readonly status: StoredRequestStatus;
}

export interface ArtefactRefBlock {
  readonly type: "artefact_ref";
  readonly artefactId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly filename: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly state?: SharedFileState;
  readonly picture?: PictureShape;
}

export interface HandoffRefBlock {
  readonly type: "handoff_ref";
  readonly handoffId: string;
  readonly action: StoredHandoffAction;
  readonly status: StoredHandoffStatus;
}

export interface KnowledgeRefBlock {
  readonly type: "knowledge_ref";
  readonly knowledgeRequestId: string;
  readonly action: StoredKnowledgeAction;
  readonly status: StoredKnowledgeStatus;
  readonly outcome: StoredKnowledgeOutcome | null;
}

export type StoredBlock =
  | { readonly type: "redacted"; readonly reason: "correlated_redaction" }
  | ClientMessageBlock
  | RequestRefBlock
  | ArtefactRefBlock
  | HandoffRefBlock
  | KnowledgeRefBlock;

export interface MessageMentionRecord {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly handle: string | null;
  readonly source: "explicit" | "inline";
}

export interface LiveDeliveryMessageRecord {
  readonly status: "live" | "redacted";
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly kind: MessageKind;
  readonly requestId: string | null;
  readonly handoffId: string | null;
  readonly knowledgeRequestId: string | null;
  readonly correlationId: string | null;
  readonly causationId: string | null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly replyCount: number;
  readonly latestReplyAt: Date | null;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly deletedAt: null;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentions: readonly MessageMentionRecord[];
}

export interface DeletedDeliveryMessageRecord {
  readonly status: "deleted";
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly sequence: bigint;
  readonly kind: "message";
  readonly requestId: null;
  readonly handoffId: null;
  readonly knowledgeRequestId: null;
  readonly correlationId: null;
  readonly causationId: null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly replyCount: number;
  readonly latestReplyAt: Date | null;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly deletedAt: Date;
  readonly blocks: readonly [];
  readonly mentions: readonly [];
}

export type DeliveryMessageRecord =
  LiveDeliveryMessageRecord | DeletedDeliveryMessageRecord;

export interface ThreadReplyPreviewRecord {
  readonly messageId: MessageId;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly senderHandle: string | null;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderPrimaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly mentions?: readonly MessageMentionRecord[] | undefined;
  readonly postedAt: Date;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
}

export type MessageSenderKind =
  "human" | "agent" | "service" | "external_contact";

function isMessageSenderKind(value: unknown): value is MessageSenderKind {
  return (
    value === "human" ||
    value === "agent" ||
    value === "service" ||
    value === "external_contact"
  );
}

interface HydratedMessageRecordFields {
  readonly labels?: readonly ThreadLabel[];
  readonly reactions?: readonly ReactionSummary[];
  readonly senderHandle: string | null;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderPrimaryProvider?: string | null | undefined;
  readonly senderHarness?: string | null | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly latestReply: ThreadReplyPreviewRecord | null;
}

export interface LiveConversationMessageRecord
  extends LiveDeliveryMessageRecord, HydratedMessageRecordFields {}

export interface DeletedConversationMessageRecord
  extends DeletedDeliveryMessageRecord, HydratedMessageRecordFields {}

export type ConversationMessageRecord =
  LiveConversationMessageRecord | DeletedConversationMessageRecord;

export interface ConversationFeedRecord {
  readonly messages: readonly ConversationMessageRecord[];
  readonly hasMore: boolean;
  readonly nextBeforeSequence: bigint | null;
}

export interface ListConversationMessagesQuery {
  readonly label?: ThreadLabel;
  readonly conversationId: ConversationId;
  readonly beforeSequence?: bigint | undefined;
  readonly limit: number;
}

export interface WebhookEventToClaim {
  readonly provider: "chatgpt" | "grok";
  readonly connectionId: ConnectionId;
  readonly eventId: string;
}

export interface MessageToAppend {
  readonly syncExternal?: boolean | undefined;
  readonly expectedLatestMessageId?: MessageId;
  readonly conversationId: ConversationId;
  readonly idempotencyKey: IdempotencyKey;
  readonly blocks: readonly ClientMessageBlock[];
  readonly causationId?: MessageId | undefined;
  readonly correlationId?: MessageId | undefined;
  readonly threadRootMessageId?: MessageId | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly ParticipantId[] | undefined;
  readonly artefactVersionIds?: readonly ArtefactVersionId[] | undefined;
  readonly senderHarness?: string | undefined;
  readonly adapterEvent?: AdapterEvent;
  readonly webhookEvent?: WebhookEventToClaim | undefined;
}

export interface PostedMessage {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly postedAt: Date;
  readonly outboxId: OutboxId | undefined;
  readonly inboxCount: number;
  readonly replayed: boolean;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly mentionParticipantIds: readonly ParticipantId[];
  readonly waitsForPerson?: undefined;
  readonly wasChangedByPerson?: true;
  readonly tookPlaceOfReply?: true;
}

export interface HeldMessage {
  readonly waitsForPerson: true;
  readonly conversationId: ConversationId;
  readonly isNewerText: boolean;
  readonly tookPlaceOfReply?: true;
  readonly replayed: boolean;
  readonly threadRootMessageId: MessageId | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly mentionParticipantIds: readonly ParticipantId[];
}

export type AppendFailure =
  | { readonly _tag: "Conflict"; readonly reason: string }
  | PolicyBudgetDbFailure
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "ArtefactUnavailable"; readonly reason: string }
  | {
      readonly _tag: "IdempotencyConflict";
      readonly replayed?: true;
      readonly reason: string;
    };

export interface EditMessageInput {
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly blocks: readonly ClientMessageBlock[];
  readonly mentionParticipantIds?: readonly ParticipantId[] | undefined;
  readonly expectedRevision?: number | undefined;
}

export interface EditedMessageRecord {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly senderParticipantId: ParticipantId;
  readonly sequence: bigint;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly postedAt: Date;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentionParticipantIds: readonly ParticipantId[];
}

export interface DeleteMessageInput {
  readonly conversationId: ConversationId;
  readonly messageId: MessageId;
  readonly deleteFiles?: boolean | undefined;
  readonly artefactIds?: readonly string[] | undefined;
}

export interface DeletedFileRecord {
  readonly artefactId: string;
  readonly filename: string;
  readonly result: DeletedFileResult;
}

export interface DeletedMessageRecord {
  readonly id: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly deletedAt: Date;
  readonly deletedByParticipantId: ParticipantId;
  readonly alreadyDeleted: boolean;
  readonly files?: readonly DeletedFileRecord[] | undefined;
}

export interface MessageDeletionFileRecord {
  readonly artefactId: string;
  readonly filename: string;
  readonly staysBecause: FileStaysBecause | null;
  readonly uploadedByParticipantId: ParticipantId | null;
}

export interface MessageDeletionPreviewRecord {
  readonly files: readonly MessageDeletionFileRecord[];
}

export type MessageMutationFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string };

export interface MessageRevisionRecord {
  readonly id: MessageRevisionId;
  readonly revisionNumber: number;
  readonly previousBlocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly editedByParticipantId: ParticipantId;
  readonly editedByDisplayName: string;
  readonly createdAt: Date;
}

export interface MessageRevisionsListRecord {
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly revisionCount: number;
  readonly currentBlocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly editedAt: Date | null;
  readonly revisions: readonly MessageRevisionRecord[];
}

export interface ThreadMessagesRecord {
  readonly threadPreference?: ThreadPreference;
  readonly root: ConversationMessageRecord;
  readonly replies: readonly ConversationMessageRecord[];
  readonly hasMore: boolean;
  readonly nextAfterSequence: bigint | null;
}

export interface SearchMessagesQuery {
  readonly groupPrefix?: string | undefined;
  readonly query: string;
  readonly conversationId?: ConversationId | undefined;
  readonly senderParticipantId?: ParticipantId | undefined;
  readonly limit: number;
}

export type SearchConversationKind =
  "public_channel" | "private_channel" | "dm" | "group_dm";

export interface SearchMessageHitRecord {
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly conversationKind: SearchConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly senderParticipantId: ParticipantId;
  readonly senderDisplayName: string;
  readonly senderKind?: MessageSenderKind | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
  readonly sequence: bigint;
  readonly kind: MessageKind;
  readonly requestId: string | null;
  readonly handoffId: string | null;
  readonly knowledgeRequestId: string | null;
  readonly correlationId: string | null;
  readonly causationId: string | null;
  readonly threadRootMessageId: MessageId | null;
  readonly broadcastToChannel: boolean;
  readonly postedAt: Date;
  readonly editedAt: Date | null;
  readonly snippet: string;
  readonly blocks: readonly [StoredBlock, ...StoredBlock[]];
  readonly mentions: readonly MessageMentionRecord[];
}

export interface SearchMessagesResultRecord {
  readonly query: string;
  readonly hits: readonly SearchMessageHitRecord[];
}

export interface MarkConversationReadInput {
  readonly conversationId: ConversationId;
  readonly lastReadSequence?: bigint | undefined;
}

export interface ReadCursorRecord {
  readonly conversationId: ConversationId;
  readonly lastReadSequence: bigint;
  readonly unreadCount: number;
  readonly unreadMentionCount: number;
  readonly markedInboxCount: number;
}

export type MessageQueryFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string };

export interface PendingDeliveryRecord {
  readonly outboxId: OutboxId;
  readonly messageId: MessageId;
  readonly conversationId: ConversationId;
  readonly sequence: bigint;
  readonly status: string;
}

export type DeliveryLoadFailure =
  | StorageFailure
  | { readonly _tag: "OutboxUnavailable"; readonly reason: string };

export interface MessagePayloadHashOptions {
  readonly causationId?: MessageId | undefined;
  readonly correlationId?: MessageId | undefined;
  readonly threadRootMessageId?: MessageId | undefined;
  readonly broadcastToChannel?: boolean | undefined;
  readonly mentionParticipantIds?: readonly ParticipantId[] | undefined;
  readonly artefactVersionIds?: readonly ArtefactVersionId[] | undefined;
  readonly senderHarness?: string | undefined;
}

function normalizeMentionIds(
  ids: readonly ParticipantId[] | undefined,
): readonly ParticipantId[] {
  if (ids === undefined || ids.length === 0) return [];
  return [...new Set(ids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function normalizeArtefactVersionIds(
  ids: readonly ArtefactVersionId[] | undefined,
): readonly ArtefactVersionId[] {
  if (ids === undefined || ids.length === 0) return [];
  const ordered: ArtefactVersionId[] = [];
  const seen = new Set<ArtefactVersionId>();
  for (const id of ids) {
    if (!seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  return ordered;
}

export function hashMessagePayload(
  blocks: readonly ClientMessageBlock[],
  options?: MessagePayloadHashOptions,
): string {
  const canonicalBlocks = blocks.map((block) =>
    block.type === "data"
      ? {
          type: block.type,
          data: canonicalJson(block.data),
          title: block.title,
          schema: block.schema,
        }
      : { type: block.type, text: block.text },
  );
  const rootId = options?.threadRootMessageId ?? null;
  const broadcast = options?.broadcastToChannel === true;
  const mentions = normalizeMentionIds(options?.mentionParticipantIds);
  const artefactVersions = normalizeArtefactVersionIds(
    options?.artefactVersionIds,
  );

  const causationId = options?.causationId?.toLowerCase() ?? null;
  const correlationId = options?.correlationId?.toLowerCase() ?? null;
  const senderHarness = options?.senderHarness;
  if (senderHarness !== undefined) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          v: 5,
          blocks: canonicalBlocks,
          threadRootMessageId: rootId,
          broadcastToChannel: broadcast,
          mentionParticipantIds: mentions,
          artefactVersionIds: artefactVersions,
          causationId,
          correlationId,
          senderHarness,
        }),
      )
      .digest("hex");
  }
  if (causationId !== null || correlationId !== null) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          v: 4,
          blocks: canonicalBlocks,
          threadRootMessageId: rootId,
          broadcastToChannel: broadcast,
          mentionParticipantIds: mentions,
          artefactVersionIds: artefactVersions,
          causationId,
          correlationId,
        }),
      )
      .digest("hex");
  }
  if (
    rootId === null &&
    !broadcast &&
    mentions.length === 0 &&
    artefactVersions.length === 0
  ) {
    return createHash("sha256")
      .update(JSON.stringify(canonicalBlocks))
      .digest("hex");
  }

  if (artefactVersions.length === 0) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          v: 2,
          blocks: canonicalBlocks,
          threadRootMessageId: rootId,
          broadcastToChannel: broadcast,
          mentionParticipantIds: mentions,
        }),
      )
      .digest("hex");
  }

  return createHash("sha256")
    .update(
      JSON.stringify({
        v: 3,
        blocks: canonicalBlocks,
        threadRootMessageId: rootId,
        broadcastToChannel: broadcast,
        mentionParticipantIds: mentions,
        artefactVersionIds: artefactVersions,
      }),
    )
    .digest("hex");
}

export function toPgUuidArrayLiteral(ids: readonly string[]): string {
  return `{${ids.join(",")}}`;
}

const STORED_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STORED_SHA256_PATTERN = /^[0-9a-f]{64}$/;

function isMessageKind(value: unknown): value is MessageKind {
  return (
    value === "message" ||
    value === "request" ||
    value === "response" ||
    value === "event" ||
    value === "handoff" ||
    value === "knowledge_request" ||
    value === "knowledge_response" ||
    value === "approval_request" ||
    value === "approval_response"
  );
}

function isStoredKnowledgeAction(
  value: unknown,
): value is StoredKnowledgeAction {
  return value === "ask" || value === "answer" || value === "cancel";
}

function isStoredKnowledgeStatus(
  value: unknown,
): value is StoredKnowledgeStatus {
  return value === "open" || value === "responded" || value === "cancelled";
}

function isStoredKnowledgeOutcome(
  value: unknown,
): value is StoredKnowledgeOutcome {
  return (
    value === "answered" ||
    value === "partial" ||
    value === "unknown" ||
    value === "restricted" ||
    value === "declined"
  );
}

function isStoredHandoffAction(value: unknown): value is StoredHandoffAction {
  return (
    value === "create" ||
    value === "accept" ||
    value === "ask_clarification" ||
    value === "provide_clarification" ||
    value === "return_result" ||
    value === "complete" ||
    value === "decline" ||
    value === "cancel"
  );
}

function isStoredHandoffStatus(value: unknown): value is StoredHandoffStatus {
  return (
    value === "open" ||
    value === "accepted" ||
    value === "needs_clarification" ||
    value === "returned" ||
    value === "completed" ||
    value === "declined" ||
    value === "cancelled"
  );
}

function isStoredRequestAction(value: unknown): value is StoredRequestAction {
  if (typeof value !== "string") return false;
  for (const candidate of REQUEST_ACTION_VALUES) {
    if (candidate === value) return true;
  }
  return false;
}

function isStoredRequestStatus(value: unknown): value is StoredRequestStatus {
  return (
    value === "requested" ||
    value === "accepted" ||
    value === "needs_input" ||
    value === "submitted" ||
    value === "completed" ||
    value === "declined" ||
    value === "failed" ||
    value === "cancelled" ||
    value === "expired"
  );
}

export function parseStoredLiveBlocks(
  value: unknown,
): Result<readonly [ClientMessageBlock, ...ClientMessageBlock[]], string> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "stored message blocks must be an array" };
  }
  const parsed: ClientMessageBlock[] = [];
  for (const item of value) {
    if (isDataBlock(item)) {
      parsed.push(item);
      continue;
    }
    if (
      !isRecord(item) ||
      item.type !== "text" ||
      typeof item.text !== "string" ||
      item.text.length === 0
    ) {
      return { ok: false, error: "corrupt stored message block" };
    }
    parsed.push({ type: "text", text: item.text });
  }
  if (!withinDataBlockLimits(parsed))
    return { ok: false, error: "invalid stored data blocks" };
  const [first, ...rest] = parsed;
  if (first === undefined) {
    return { ok: false, error: "stored message blocks must not be empty" };
  }
  return { ok: true, value: [first, ...rest] };
}

export function parseStoredBlocks(
  value: unknown,
): Result<readonly [StoredBlock, ...StoredBlock[]], string> {
  if (!Array.isArray(value)) {
    return { ok: false, error: "stored message blocks must be an array" };
  }
  const parsed: StoredBlock[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      return { ok: false, error: "corrupt stored message block" };
    }
    if (isDataBlock(item)) {
      parsed.push(item);
      continue;
    }
    if (item.type === "text") {
      if (
        Object.keys(item).length !== 2 ||
        typeof item.text !== "string" ||
        item.text.length === 0
      ) {
        return { ok: false, error: "corrupt stored text block" };
      }
      parsed.push({ type: "text", text: item.text });
      continue;
    }
    if (
      item.type === "redacted" &&
      item.reason === "correlated_redaction" &&
      Object.keys(item).length === 2
    ) {
      parsed.push({ type: item.type, reason: item.reason });
      continue;
    }
    if (item.type === "request_ref") {
      if (
        Object.keys(item).length !== 4 ||
        typeof item.requestId !== "string" ||
        !STORED_UUID_PATTERN.test(item.requestId) ||
        !isStoredRequestAction(item.action) ||
        !isStoredRequestStatus(item.status)
      ) {
        return { ok: false, error: "corrupt stored request_ref block" };
      }
      parsed.push({
        type: "request_ref",
        requestId: item.requestId,
        action: item.action,
        status: item.status,
      });
      continue;
    }
    if (item.type === "artefact_ref") {
      if (
        Object.keys(item).length !== 8 ||
        typeof item.artefactId !== "string" ||
        !STORED_UUID_PATTERN.test(item.artefactId) ||
        typeof item.versionId !== "string" ||
        !STORED_UUID_PATTERN.test(item.versionId) ||
        typeof item.versionNumber !== "number" ||
        !Number.isSafeInteger(item.versionNumber) ||
        item.versionNumber < 1 ||
        typeof item.filename !== "string" ||
        item.filename.length === 0 ||
        typeof item.detectedMimeType !== "string" ||
        item.detectedMimeType.length === 0 ||
        typeof item.sizeBytes !== "number" ||
        !Number.isSafeInteger(item.sizeBytes) ||
        item.sizeBytes < 1 ||
        item.sizeBytes > 104_857_600 ||
        typeof item.sha256 !== "string" ||
        !STORED_SHA256_PATTERN.test(item.sha256)
      ) {
        return { ok: false, error: "corrupt stored artefact_ref block" };
      }
      parsed.push({
        type: "artefact_ref",
        artefactId: item.artefactId,
        versionId: item.versionId,
        versionNumber: item.versionNumber,
        filename: item.filename,
        detectedMimeType: item.detectedMimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
      });
      continue;
    }
    if (item.type === "handoff_ref") {
      if (
        Object.keys(item).length !== 4 ||
        typeof item.handoffId !== "string" ||
        !STORED_UUID_PATTERN.test(item.handoffId) ||
        !isStoredHandoffAction(item.action) ||
        !isStoredHandoffStatus(item.status)
      ) {
        return { ok: false, error: "corrupt stored handoff_ref block" };
      }
      parsed.push({
        type: "handoff_ref",
        handoffId: item.handoffId,
        action: item.action,
        status: item.status,
      });
      continue;
    }
    if (item.type === "knowledge_ref") {
      if (
        Object.keys(item).length !== 5 ||
        typeof item.knowledgeRequestId !== "string" ||
        !STORED_UUID_PATTERN.test(item.knowledgeRequestId) ||
        !isStoredKnowledgeAction(item.action) ||
        !isStoredKnowledgeStatus(item.status) ||
        (item.outcome !== null && !isStoredKnowledgeOutcome(item.outcome))
      ) {
        return { ok: false, error: "corrupt stored knowledge_ref block" };
      }
      parsed.push({
        type: "knowledge_ref",
        knowledgeRequestId: item.knowledgeRequestId,
        action: item.action,
        status: item.status,
        outcome: item.outcome,
      });
      continue;
    }
    return { ok: false, error: "corrupt stored message block" };
  }
  if (!withinDataBlockLimits(parsed))
    return { ok: false, error: "invalid stored data blocks" };
  const [first, ...rest] = parsed;
  if (first === undefined) {
    return { ok: false, error: "stored message blocks must not be empty" };
  }
  return { ok: true, value: [first, ...rest] };
}

export function parseBigIntString(value: unknown): Result<bigint, string> {
  if (typeof value === "bigint") {
    return { ok: true, value };
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return { ok: true, value: BigInt(value) };
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    return { ok: true, value: BigInt(value) };
  }
  return { ok: false, error: "invalid bigint value" };
}

function parseNonNegativeInt(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return { ok: true, value };
  }
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const parsed = Number.parseInt(value, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "invalid non-negative integer value" };
}

function buildSearchSnippet(
  blocks: readonly StoredBlock[],
  mentions?: readonly MessageMentionRecord[] | undefined,
): string {
  return toPlainMessagePreview({
    blocks,
    mentions,
    maxCodePoints: MAX_SEARCH_SNIPPET_CODE_POINTS,
  });
}

function isSearchConversationKind(
  value: string,
): value is SearchConversationKind {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function parsePgParticipantIdArray(
  value: unknown,
): Result<readonly ParticipantId[], string> {
  let rawStrings: readonly unknown[];
  if (Array.isArray(value)) {
    rawStrings = value;
  } else if (
    typeof value === "string" &&
    value.startsWith("{") &&
    value.endsWith("}")
  ) {
    const inner = value.slice(1, -1);
    rawStrings = inner.length === 0 ? [] : inner.split(",");
  } else {
    return { ok: false, error: "corrupt mention_participant_ids array" };
  }
  const parsed: ParticipantId[] = [];
  for (const item of rawStrings) {
    if (typeof item !== "string") {
      return { ok: false, error: "corrupt mention_participant_ids element" };
    }
    const id = parseParticipantId(item);
    if (!id.ok) {
      return { ok: false, error: "corrupt mention_participant_ids UUID" };
    }
    parsed.push(id.value);
  }
  return { ok: true, value: parsed };
}

export interface RawStoredMessageRow {
  readonly id: string;
  readonly conversationId: string;
  readonly senderParticipantId: string;
  readonly senderDisplayName: string | null;
  readonly sequence: bigint;
  readonly kind: string;
  readonly requestId: string | null;
  readonly handoffId?: string | null | undefined;
  readonly knowledgeRequestId?: string | null | undefined;
  readonly approvalId?: string | null | undefined;
  readonly correlationId: string | null;
  readonly causationId: string | null;
  readonly postedAt: Date;
  readonly threadRootMessageId: string | null;
  readonly syncExternal?: boolean | undefined;
  readonly broadcastToChannel: boolean;
  readonly revisionCount: number;
  readonly editedAt: Date | null;
  readonly deletedAt: Date | null;
  readonly redactedAt?: Date | null;
  readonly redactedByParticipantId?: string | null;
  readonly blocks: unknown;
}

export interface RawHydrationRow extends RawStoredMessageRow {
  readonly senderHandle: string | null;
  readonly senderKind?: string | null | undefined;
  readonly senderPrimaryProvider?: string | null | undefined;
  readonly senderOwnerDisplayName?: string | null | undefined;
}

const senderOwnerDisplayNameForInsiders = sql<string | null>`(
  select sender_owner.display_name
  from public.participants sender_owner
  where sender_owner.workspace_id = ${participants.workspaceId}
    and sender_owner.id = ${participants.ownerParticipantId}
    and private.current_principal_kind() in ('human', 'machine')
)`;

function resolveSenderOwnerDisplayName(
  senderKind: MessageSenderKind | undefined,
  ownerDisplayName: string | null | undefined,
): string | null | undefined {
  if (senderKind === undefined) return undefined;
  return senderKind === "agent" || senderKind === "service"
    ? (ownerDisplayName ?? null)
    : null;
}

function buildSenderPrimaryConnectionSubquery(
  tx: RlsTx,
  workspaceId: WorkspaceId,
) {
  return tx
    .selectDistinctOn([connections.participantId], {
      workspaceId: connections.workspaceId,
      participantId: connections.participantId,
      provider: connections.provider,
    })
    .from(connections)
    .where(
      and(
        eq(connections.workspaceId, workspaceId),
        eq(connections.status, "active"),
        isNull(connections.revokedAt),
      ),
    )
    .orderBy(
      asc(connections.participantId),
      desc(connections.createdAt),
      desc(connections.id),
    )
    .as("sender_primary_conn");
}

function buildHydratedMessageColumns(
  senderPrimaryConn: ReturnType<typeof buildSenderPrimaryConnectionSubquery>,
) {
  return {
    id: messages.id,
    conversationId: messages.conversationId,
    senderParticipantId: messages.senderParticipantId,
    senderDisplayName: participants.displayName,
    senderHandle: participants.handle,
    senderKind: participants.kind,
    senderPrimaryProvider: senderPrimaryConn.provider,
    senderOwnerDisplayName: senderOwnerDisplayNameForInsiders,
    sequence: messages.sequence,
    kind: messages.kind,
    requestId: messages.requestId,
    handoffId: messages.handoffId,
    knowledgeRequestId: messages.knowledgeRequestId,
    correlationId: messages.correlationId,
    causationId: messages.causationId,
    postedAt: messages.postedAt,
    threadRootMessageId: messages.threadRootMessageId,
    syncExternal: messages.syncExternal,
    broadcastToChannel: messages.broadcastToChannel,
    revisionCount: messages.revisionCount,
    editedAt: messages.editedAt,
    deletedAt: messages.deletedAt,
    blocks: messages.blocks,
  };
}

function buildSenderPrimaryJoin(
  senderPrimaryConn: ReturnType<typeof buildSenderPrimaryConnectionSubquery>,
) {
  return and(
    eq(senderPrimaryConn.workspaceId, messages.workspaceId),
    eq(senderPrimaryConn.participantId, messages.senderParticipantId),
    inArray(participants.kind, ["agent", "service"]),
  );
}

const senderJoin = and(
  eq(participants.workspaceId, messages.workspaceId),
  eq(participants.id, messages.senderParticipantId),
);

export async function loadMentionsByMessageIdsInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  messageIds: readonly string[],
): Promise<
  Result<ReadonlyMap<string, readonly MessageMentionRecord[]>, StorageFailure>
> {
  const byMessage = new Map<string, MessageMentionRecord[]>();
  if (messageIds.length === 0) {
    return { ok: true, value: byMessage };
  }

  const rows = await tx
    .select({
      messageId: messageMentions.messageId,
      participantId: messageMentions.mentionedParticipantId,
      displayName: participants.displayName,
      handle: participants.handle,
      source: messageMentions.source,
    })
    .from(messageMentions)
    .leftJoin(
      participants,
      and(
        eq(participants.workspaceId, messageMentions.workspaceId),
        eq(participants.id, messageMentions.mentionedParticipantId),
      ),
    )
    .where(
      and(
        eq(messageMentions.workspaceId, workspaceId),
        inArray(messageMentions.messageId, [...messageIds]),
      ),
    )
    .orderBy(
      asc(messageMentions.messageId),
      asc(messageMentions.mentionedParticipantId),
    );

  for (const row of rows) {
    const parsedParticipant = parseParticipantId(row.participantId);
    if (!parsedParticipant.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt message mention participant identifier",
        },
      };
    }
    if (row.source !== "explicit" && row.source !== "inline") {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt message mention source",
        },
      };
    }
    const list = byMessage.get(row.messageId) ?? [];
    list.push({
      participantId: parsedParticipant.value,
      displayName: row.displayName ?? "Former Member",
      handle: row.handle ?? null,
      source: row.source,
    });
    byMessage.set(row.messageId, list);
  }

  return { ok: true, value: byMessage };
}

export interface RawMessageMentionInput {
  readonly participantId: ParticipantId;
  readonly displayName: string | null;
  readonly handle?: string | null | undefined;
  readonly source: "explicit" | "inline";
}

export interface ReplyStatsEntry {
  readonly count: number;
  readonly latestAt: Date | null;
}

export type InboxPollQueryRecord = InboxPollQuery;

export interface InboxItemRecord {
  readonly inboxCursor: bigint;
  readonly readAt: Date | null;
  readonly conversationKind: SearchConversationKind;
  readonly channelSlug: string | null;
  readonly channelName: string | null;
  readonly message: ConversationMessageRecord;
}

export interface InboxPollResultRecord {
  readonly recheckAfterMs?: number;
  readonly items: readonly InboxItemRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: bigint;
}

export function assembleConversationMessages(
  rawRows: readonly RawStoredMessageRow[],
  replyStatsByRoot: ReadonlyMap<string, ReplyStatsEntry>,
  mentionsByMessage: ReadonlyMap<string, readonly RawMessageMentionInput[]>,
): Result<readonly DeliveryMessageRecord[], StorageFailure> {
  const hydrated: DeliveryMessageRecord[] = [];
  for (const row of rawRows) {
    const parsedId = parseMessageId(row.id);
    const parsedConvId = parseConversationId(row.conversationId);
    const parsedSenderId = parseParticipantId(row.senderParticipantId);
    if (!parsedId.ok || !parsedConvId.ok || !parsedSenderId.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt stored message identifiers",
        },
      };
    }

    let parsedRootId: MessageId | null = null;
    if (row.threadRootMessageId !== null) {
      const checkedRoot = parseMessageId(row.threadRootMessageId);
      if (!checkedRoot.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt stored thread root identifier",
          },
        };
      }
      parsedRootId = checkedRoot.value;
    }

    const replyStats = replyStatsByRoot.get(row.id);
    const replyCount = parsedRootId === null ? (replyStats?.count ?? 0) : 0;
    const latestReplyAt =
      parsedRootId === null ? (replyStats?.latestAt ?? null) : null;
    const senderDisplayName = row.senderDisplayName ?? "Former Member";

    if (!isMessageKind(row.kind)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `corrupt stored message kind "${row.kind}"`,
        },
      };
    }

    if (row.deletedAt !== null) {
      if (
        row.kind !== "message" ||
        row.requestId !== null ||
        (row.handoffId ?? null) !== null ||
        (row.knowledgeRequestId ?? null) !== null ||
        (row.approvalId ?? null) !== null
      ) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt deleted message correlation metadata",
          },
        };
      }
      hydrated.push({
        status: "deleted",
        id: parsedId.value,
        conversationId: parsedConvId.value,
        senderParticipantId: parsedSenderId.value,
        senderDisplayName,
        sequence: row.sequence,
        kind: "message",
        requestId: null,
        handoffId: null,
        knowledgeRequestId: null,
        correlationId: null,
        causationId: null,
        postedAt: row.postedAt,
        threadRootMessageId: parsedRootId,
        syncExternal: row.syncExternal,
        broadcastToChannel: row.broadcastToChannel,
        replyCount,
        latestReplyAt,
        revisionCount: row.revisionCount,
        editedAt: row.editedAt,
        deletedAt: row.deletedAt,
        blocks: [],
        mentions: [],
      });
      continue;
    }

    const parsedBlocks = parseStoredBlocks(row.blocks);
    if (!parsedBlocks.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: parsedBlocks.error,
        },
      };
    }

    const [firstBlock, ref] = parsedBlocks.value;
    const isRedacted = firstBlock.type === "redacted";
    if (
      (row.redactedAt !== undefined &&
        (row.redactedAt !== null) !== isRedacted) ||
      (row.redactedByParticipantId != null &&
        !parseParticipantId(row.redactedByParticipantId).ok) ||
      (isRedacted &&
        ((row.kind === "message" && ref !== undefined) ||
          parsedBlocks.value.length > 2 ||
          (ref !== undefined &&
            !["request_ref", "handoff_ref", "knowledge_ref"].includes(
              ref.type,
            ))))
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt correlated redaction",
        },
      };
    }
    const rawMentions = mentionsByMessage.get(row.id) ?? [];
    const mentions: MessageMentionRecord[] = rawMentions.map((mention) => ({
      participantId: mention.participantId,
      displayName: mention.displayName ?? "Former Member",
      handle: mention.handle ?? null,
      source: mention.source,
    }));

    hydrated.push({
      status: isRedacted ? "redacted" : "live",
      id: parsedId.value,
      conversationId: parsedConvId.value,
      senderParticipantId: parsedSenderId.value,
      senderDisplayName,
      sequence: row.sequence,
      kind: row.kind,
      requestId: row.requestId,
      handoffId: row.handoffId ?? null,
      knowledgeRequestId: row.knowledgeRequestId ?? null,
      correlationId: row.correlationId,
      causationId: row.causationId,
      postedAt: row.postedAt,
      threadRootMessageId: parsedRootId,
      syncExternal: row.syncExternal,
      broadcastToChannel: row.broadcastToChannel,
      replyCount,
      latestReplyAt,
      revisionCount: row.revisionCount,
      editedAt: row.editedAt,
      deletedAt: null,
      blocks: parsedBlocks.value,
      mentions,
    });
  }

  return { ok: true, value: hydrated };
}

export function attachThreadPreviews(
  records: readonly DeliveryMessageRecord[],
  rows: readonly RawHydrationRow[],
  latestByRoot: ReadonlyMap<string, ThreadReplyPreviewRecord>,
  senderHarnessById?: ReadonlyMap<string, string> | undefined,
  mentionsByMessage?:
    ReadonlyMap<string, readonly MessageMentionRecord[]> | undefined,
): readonly ConversationMessageRecord[] {
  const rowById = new Map(rows.map((row) => [row.id, row]));
  return records.map((record) => {
    const row = rowById.get(record.id);
    const senderKind =
      row !== undefined && isMessageSenderKind(row.senderKind)
        ? row.senderKind
        : undefined;
    const senderPrimaryProvider =
      senderKind === "agent" || senderKind === "service"
        ? (row?.senderPrimaryProvider ?? null)
        : senderKind !== undefined
          ? null
          : undefined;
    const senderOwnerDisplayName = resolveSenderOwnerDisplayName(
      senderKind,
      row?.senderOwnerDisplayName,
    );
    const senderHarness =
      senderHarnessById !== undefined
        ? record.status === "deleted"
          ? null
          : (senderHarnessById.get(record.id) ?? null)
        : undefined;
    const rawLatest =
      record.threadRootMessageId === null
        ? (latestByRoot.get(record.id) ?? null)
        : null;
    const latestReply: ThreadReplyPreviewRecord | null =
      rawLatest === null
        ? null
        : {
            ...rawLatest,
            ...(senderHarnessById !== undefined
              ? {
                  senderHarness:
                    senderHarnessById.get(rawLatest.messageId) ?? null,
                }
              : {}),
            ...(mentionsByMessage !== undefined
              ? { mentions: mentionsByMessage.get(rawLatest.messageId) ?? [] }
              : {}),
          };
    return {
      ...record,
      senderHandle: row?.senderHandle ?? null,
      ...(senderKind !== undefined ? { senderKind } : {}),
      ...(senderPrimaryProvider !== undefined ? { senderPrimaryProvider } : {}),
      ...(senderOwnerDisplayName !== undefined
        ? { senderOwnerDisplayName }
        : {}),
      ...(senderHarness !== undefined ? { senderHarness } : {}),
      latestReply,
    };
  });
}

async function loadMessageSenderHarnessesInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  liveMessageIds: readonly string[],
): Promise<Result<ReadonlyMap<string, string>, StorageFailure>> {
  const byMessageId = new Map<string, string>();
  if (liveMessageIds.length === 0) {
    return { ok: true, value: byMessageId };
  }
  const idLiteral = toPgUuidArrayLiteral(liveMessageIds);
  const rows = await tx.execute(
    sql`select
      message_id::text as message_id,
      sender_harness
    from private.read_message_sender_harnesses_in_tx(
      ${workspaceId}::uuid,
      ${idLiteral}::uuid[]
    )`,
  );
  for (const row of rows) {
    if (
      !isRecord(row) ||
      typeof row.message_id !== "string" ||
      typeof row.sender_harness !== "string"
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt message sender harness row",
        },
      };
    }
    byMessageId.set(row.message_id, row.sender_harness);
  }
  return { ok: true, value: byMessageId };
}

async function loadLatestRepliesByRootInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  conversationIds: readonly string[],
  rootIds: readonly string[],
): Promise<
  Result<ReadonlyMap<string, ThreadReplyPreviewRecord>, StorageFailure>
> {
  const latestByRoot = new Map<string, ThreadReplyPreviewRecord>();
  if (rootIds.length === 0) {
    return { ok: true, value: latestByRoot };
  }
  const senderPrimaryConn = buildSenderPrimaryConnectionSubquery(
    tx,
    workspaceId,
  );
  const rows = await tx
    .selectDistinctOn([messages.threadRootMessageId], {
      rootId: messages.threadRootMessageId,
      id: messages.id,
      senderParticipantId: messages.senderParticipantId,
      senderDisplayName: participants.displayName,
      senderHandle: participants.handle,
      senderKind: participants.kind,
      senderPrimaryProvider: senderPrimaryConn.provider,
      senderOwnerDisplayName: senderOwnerDisplayNameForInsiders,
      postedAt: messages.postedAt,
      blocks: messages.blocks,
    })
    .from(messages)
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, buildSenderPrimaryJoin(senderPrimaryConn))
    .where(
      and(
        eq(messages.workspaceId, workspaceId),
        inArray(messages.conversationId, [...conversationIds]),
        inArray(messages.threadRootMessageId, [...rootIds]),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.threadRootMessageId), desc(messages.sequence));

  for (const row of rows) {
    const parsedId = parseMessageId(row.id);
    const parsedSender = parseParticipantId(row.senderParticipantId);
    const parsedBlocks = parseStoredBlocks(row.blocks);
    if (
      row.rootId === null ||
      !parsedId.ok ||
      !parsedSender.ok ||
      !parsedBlocks.ok
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt latest thread reply row",
        },
      };
    }
    const senderKind = isMessageSenderKind(row.senderKind)
      ? row.senderKind
      : undefined;
    const senderPrimaryProvider =
      senderKind === "agent" || senderKind === "service"
        ? (row.senderPrimaryProvider ?? null)
        : senderKind !== undefined
          ? null
          : undefined;
    const senderOwnerDisplayName = resolveSenderOwnerDisplayName(
      senderKind,
      row.senderOwnerDisplayName,
    );
    latestByRoot.set(row.rootId, {
      messageId: parsedId.value,
      senderParticipantId: parsedSender.value,
      senderDisplayName: row.senderDisplayName ?? "Former Member",
      senderHandle: row.senderHandle,
      ...(senderKind !== undefined ? { senderKind } : {}),
      ...(senderPrimaryProvider !== undefined ? { senderPrimaryProvider } : {}),
      ...(senderOwnerDisplayName !== undefined
        ? { senderOwnerDisplayName }
        : {}),
      postedAt: row.postedAt,
      blocks: parsedBlocks.value,
    });
  }
  return { ok: true, value: latestByRoot };
}

async function assertMessageReadActiveInTx(
  tx: RlsTx,
): Promise<
  Result<true, { readonly _tag: "Forbidden"; readonly reason: string }>
> {
  const authRows = await tx.execute(
    sql`select
      private.is_active_principal() as active,
      private.has_scope('messages:read') as can_read`,
  );
  const authRow = authRows[0];
  if (
    !isRecord(authRow) ||
    authRow.active !== true ||
    authRow.can_read !== true
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal authorization expired during hydration",
      },
    };
  }
  return { ok: true, value: true };
}

type SharedFileFacts = Pick<ArtefactRefBlock, "state" | "picture">;

async function loadSharedFilesInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  records: readonly DeliveryMessageRecord[],
): Promise<Result<ReadonlyMap<string, SharedFileFacts>, StorageFailure>> {
  const versionIds = new Set<string>();
  for (const record of records) {
    for (const block of record.blocks) {
      if (block.type === "artefact_ref") versionIds.add(block.versionId);
    }
  }
  const byVersionId = new Map<string, SharedFileFacts>();
  if (versionIds.size === 0) {
    return { ok: true, value: byVersionId };
  }

  const rows = await tx
    .select({
      versionId: artefactVersions.id,
      scanStatus: artefactVersions.scanStatus,
      scanVerdict: artefactVersions.scanVerdict,
      versionRevokedAt: artefactVersions.revokedAt,
      artefactRevokedAt: artefacts.revokedAt,
      width: artefactVersions.pictureWidth,
      height: artefactVersions.pictureHeight,
    })
    .from(artefactVersions)
    .innerJoin(
      artefacts,
      and(
        eq(artefacts.workspaceId, artefactVersions.workspaceId),
        eq(artefacts.id, artefactVersions.artefactId),
      ),
    )
    .where(
      and(
        eq(artefactVersions.workspaceId, workspaceId),
        inArray(artefactVersions.id, [...versionIds]),
      ),
    );

  for (const row of rows) {
    if (!isArtefactScanStatus(row.scanStatus)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt shared file scan status",
        },
      };
    }
    byVersionId.set(row.versionId, {
      state: sharedFileState({
        scanStatus: row.scanStatus,
        scanVerdict: row.scanVerdict,
        revoked:
          row.versionRevokedAt !== null || row.artefactRevokedAt !== null,
      }),
      ...(row.width !== null && row.height !== null
        ? { picture: { width: row.width, height: row.height } }
        : {}),
    });
  }
  return { ok: true, value: byVersionId };
}

function describeSharedFiles(
  record: DeliveryMessageRecord,
  factsByVersionId: ReadonlyMap<string, SharedFileFacts>,
): DeliveryMessageRecord {
  if (record.status === "deleted") return record;
  const describe = (block: StoredBlock): StoredBlock =>
    block.type === "artefact_ref"
      ? { ...block, ...factsByVersionId.get(block.versionId) }
      : block;
  const [first, ...rest] = record.blocks;
  return { ...record, blocks: [describe(first), ...rest.map(describe)] };
}

function matchesLabel(label: ThreadLabel | undefined, inbox = false) {
  if (!label) return undefined;
  const root = inbox
    ? sql`coalesce(${messages.threadRootMessageId}, ${messages.id})`
    : messages.id;
  return sql`exists (select 1 from ${threadLabels}
    where ${threadLabels.workspaceId} = ${messages.workspaceId}
      and ${threadLabels.conversationId} = ${messages.conversationId}
      and ${threadLabels.threadRootMessageId} = ${root}
      and ${threadLabels.labelKey} = ${label.key}
      and ${threadLabels.labelValue} = ${label.value})`;
}

async function readLabels(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  ids: readonly string[],
) {
  const byRoot = new Map<string, ThreadLabel[]>();
  if (!ids.length) return byRoot;
  const {
    threadRootMessageId: root,
    labelKey: key,
    labelValue: value,
  } = threadLabels;
  const rows = await tx
    .select({ root, key, value })
    .from(threadLabels)
    .where(and(eq(threadLabels.workspaceId, workspaceId), inArray(root, ids)))
    .orderBy(root, sql`${key} collate "C"`);
  for (const row of rows) {
    const list = byRoot.get(row.root) ?? [];
    list.push({ key: row.key, value: row.value });
    byRoot.set(row.root, list);
  }
  return byRoot;
}

const preference = threadInboxPreferences;
const activeSnooze = sql`private.active_thread_snooze(thread_inbox_preferences)`;
function ownPreference(principal: ParticipantPrincipal) {
  return and(
    eq(preference.workspaceId, principal.workspaceId),
    eq(preference.participantId, principal.participantId),
  );
}

export async function changeThreadPreferenceInTx(
  tx: RlsTx,
  command: ChangeThreadPreference,
): Promise<Result<ThreadPreference, MessageMutationFailure | StorageFailure>> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const until = command.action === "snooze" ? command.until : null;
  const [row] =
    await tx.execute(sql`select outcome, following, snoozed_until from private.change_thread_preference_in_tx(
 ${command.threadRootMessageId}::uuid, ${command.action}::text, ${until}::timestamptz)`);
  if (isRecord(row)) {
    if (row.outcome === "forbidden")
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "You cannot change this thread." },
      };
    if (row.outcome === "invalid_input")
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "Check the first message and the snooze time.",
        },
      };
    const expiry = parseOptionalDate(row.snoozed_until);
    if (row.outcome === "ok" && typeof row.following === "boolean" && expiry.ok)
      return {
        ok: true,
        value: {
          following: row.following,
          snoozedUntil: expiry.value?.toISOString() ?? null,
        },
      };
  }
  return {
    ok: false,
    error: {
      _tag: "StorageUnavailable",
      reason: "Invalid thread preference result",
    },
  };
}

export async function changeThreadLabelInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  command: ChangeThreadLabel,
): Promise<Result<LabelChange, MessageMutationFailure | StorageFailure>> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const [row] = await tx.execute(
    command.action === "set"
      ? sql`select outcome,changed from private.set_thread_label_in_tx(${command.messageId}::uuid,${command.key}::text,${command.value}::text,${command.expectedValue ?? null}::text,${command.ifUnset}::boolean)`
      : sql`select outcome,removed as changed from private.remove_thread_label_in_tx(${command.messageId}::uuid,${command.key}::text,${command.expectedValue ?? null}::text)`,
  );
  if (isRecord(row)) {
    switch (row.outcome) {
      case "ok":
        if (typeof row.changed === "boolean") {
          const labels = await readLabels(tx, principal.workspaceId, [
            command.messageId,
          ]);
          return {
            ok: true,
            value: {
              changed: row.changed,
              labels: labels.get(command.messageId) ?? [],
            },
          };
        }
        break;
      case "limit":
        return {
          ok: false,
          error: {
            _tag: "Conflict",
            reason: "A thread can have up to 20 labels. Remove one first.",
          },
        };
      case "conflict":
        return {
          ok: false,
          error: {
            _tag: "Conflict",
            reason:
              "The label changed. Read the thread again before trying again.",
          },
        };
      case "forbidden":
        return {
          ok: false,
          error: { _tag: "Forbidden", reason: "You cannot label this thread." },
        };
      case "invalid_target":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "Choose the first message in the thread.",
          },
        };
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "Check the label name and value.",
          },
        };
    }
  }
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason: "Invalid label receipt" },
  };
}

async function readReactions(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  ids: readonly string[],
) {
  const byMessage = new Map<string, ReactionSummary[]>();
  if (ids.length === 0) return byMessage;
  const { messageId, reaction, participantId } = messageReactions;
  const rows = await tx
    .select({
      messageId,
      reaction,
      count: sql<number>`count(*)::integer`,
      reactedByMe: sql<boolean>`bool_or(${participantId} = (select private.current_participant_id()))`,
    })
    .from(messageReactions)
    .where(
      and(
        eq(messageReactions.workspaceId, workspaceId),
        inArray(messageId, ids),
      ),
    )
    .groupBy(messageId, reaction)
    .orderBy(messageId, sql`min(${messageReactions.createdAt})`, reaction);
  for (const row of rows) {
    const list = byMessage.get(row.messageId) ?? [];
    list.push({
      reaction: row.reaction,
      count: row.count,
      reactedByMe: row.reactedByMe,
    });
    byMessage.set(row.messageId, list);
  }
  return byMessage;
}

export async function changeMessageReactionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  command: ChangeMessageReaction,
): Promise<Result<ReactionChange, MessageMutationFailure | StorageFailure>> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
  const [row] = await tx.execute(
    sql`select outcome,changed from private.change_message_reaction_in_tx(${command.messageId}::uuid,${command.reaction}::text,${command.action === "add"}::boolean)`,
  );
  if (isRecord(row)) {
    switch (row.outcome) {
      case "ok":
        if (typeof row.changed === "boolean") {
          const summaries = await readReactions(tx, principal.workspaceId, [
            command.messageId,
          ]);
          return {
            ok: true,
            value: {
              changed: row.changed,
              reactions: summaries.get(command.messageId) ?? [],
            },
          };
        }
        break;
      case "limit":
        return {
          ok: false,
          error: {
            _tag: "Conflict",
            reason:
              "You can use up to 20 reactions on one message. Remove one before adding another.",
          },
        };
      case "forbidden":
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "You cannot react to this message.",
          },
        };
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason:
              "Use 1 to 32 characters without spaces or control characters.",
          },
        };
    }
  }
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason: "Invalid reaction receipt" },
  };
}

export async function hydrateConversationMessagesInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  rawRows: readonly RawHydrationRow[],
): Promise<
  Result<
    readonly ConversationMessageRecord[],
    { readonly _tag: "Forbidden"; readonly reason: string } | StorageFailure
  >
> {
  if (rawRows.length === 0) {
    const authCheck = await assertMessageReadActiveInTx(tx);
    if (!authCheck.ok) return authCheck;
    return { ok: true, value: [] };
  }

  const conversationIds = [
    ...new Set(rawRows.map((row) => row.conversationId)),
  ];
  const rootIds = rawRows
    .filter((row) => row.threadRootMessageId === null)
    .map((row) => row.id);
  const liveIds = rawRows
    .filter((row) => row.deletedAt === null)
    .map((row) => row.id);

  const replyStatsByRoot = new Map<string, ReplyStatsEntry>();
  if (rootIds.length > 0 && conversationIds.length > 0) {
    const statsRows = await tx
      .select({
        rootId: messages.threadRootMessageId,
        replyCount: sql<number>`count(*)::integer`,
        latestReplyAt: sql<Date | null>`max(${messages.postedAt})`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, workspaceId),
          inArray(messages.conversationId, conversationIds),
          inArray(messages.threadRootMessageId, rootIds),
          isNull(messages.deletedAt),
        ),
      )
      .groupBy(messages.threadRootMessageId);

    for (const row of statsRows) {
      if (row.rootId === null) continue;
      const parsedLatest = parseOptionalDate(row.latestReplyAt);
      if (!parsedLatest.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt thread reply timestamp",
          },
        };
      }
      replyStatsByRoot.set(row.rootId, {
        count: Number(row.replyCount),
        latestAt: parsedLatest.value,
      });
    }
  }

  const latestResult = await loadLatestRepliesByRootInTx(
    tx,
    workspaceId,
    conversationIds,
    rootIds,
  );
  if (!latestResult.ok) return latestResult;

  const latestReplyIds = Array.from(
    latestResult.value.values(),
    (reply) => reply.messageId,
  );
  const hydrationMessageIds = [...new Set([...liveIds, ...latestReplyIds])];

  const mentionsResult = await loadMentionsByMessageIdsInTx(
    tx,
    workspaceId,
    hydrationMessageIds,
  );
  if (!mentionsResult.ok) return mentionsResult;

  const senderHarnessesResult = await loadMessageSenderHarnessesInTx(
    tx,
    workspaceId,
    hydrationMessageIds,
  );
  if (!senderHarnessesResult.ok) return senderHarnessesResult;

  const assembled = assembleConversationMessages(
    rawRows,
    replyStatsByRoot,
    mentionsResult.value,
  );
  if (!assembled.ok) return assembled;

  const sharedFilesResult = await loadSharedFilesInTx(
    tx,
    workspaceId,
    assembled.value,
  );
  if (!sharedFilesResult.ok) return sharedFilesResult;

  const labels = await readLabels(tx, workspaceId, rootIds);
  const reactions = await readReactions(tx, workspaceId, liveIds);
  const authCheck = await assertMessageReadActiveInTx(tx);
  if (!authCheck.ok) return authCheck;

  for (const [rootId, stats] of replyStatsByRoot) {
    if (stats.count > 0 && !latestResult.value.has(rootId)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "inconsistent thread reply preview hydration",
        },
      };
    }
  }

  return {
    ok: true,
    value: attachThreadPreviews(
      assembled.value.map((record) =>
        describeSharedFiles(record, sharedFilesResult.value),
      ),
      rawRows,
      latestResult.value,
      senderHarnessesResult.value,
      mentionsResult.value,
    ).map((message) => {
      const summary = reactions.get(message.id);
      return {
        ...message,
        labels: labels.get(message.id) ?? [],
        ...(summary ? { reactions: summary } : {}),
      };
    }),
  };
}

export async function assertConversationReadableInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
): Promise<Result<true, MessageQueryFailure | StorageFailure>> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  const scopeRows = await tx.execute(
    sql`select
      private.has_scope('messages:read') as can_read,
      private.is_conversation_member(${principal.workspaceId}::uuid, ${conversationId}::uuid) as is_member`,
  );
  const firstScope = scopeRows[0];
  if (!isRecord(firstScope) || firstScope.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active messages:read scope",
      },
    };
  }
  if (firstScope.is_member !== true) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }
  return { ok: true, value: true };
}

export async function listChannelFeedInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  query: ListConversationMessagesQuery,
): Promise<
  Result<
    ConversationFeedRecord,
    { readonly _tag: "Forbidden"; readonly reason: string } | StorageFailure
  >
> {
  const senderPrimaryConn = buildSenderPrimaryConnectionSubquery(
    tx,
    workspaceId,
  );
  const rows = await tx
    .select(buildHydratedMessageColumns(senderPrimaryConn))
    .from(messages)
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, buildSenderPrimaryJoin(senderPrimaryConn))
    .where(
      and(
        eq(messages.workspaceId, workspaceId),
        eq(messages.conversationId, query.conversationId),
        or(
          isNull(messages.threadRootMessageId),
          eq(messages.broadcastToChannel, true),
        ),
        matchesLabel(query.label),
        ...(query.beforeSequence !== undefined
          ? [lt(messages.sequence, query.beforeSequence)]
          : []),
      ),
    )
    .orderBy(desc(messages.sequence), desc(messages.id))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const pageRows = (hasMore ? rows.slice(0, query.limit) : rows).reverse();
  const hydrated = await hydrateConversationMessagesInTx(
    tx,
    workspaceId,
    pageRows,
  );
  if (!hydrated.ok) return hydrated;

  const oldest = hydrated.value[0];
  return {
    ok: true,
    value: {
      messages: hydrated.value,
      hasMore,
      nextBeforeSequence:
        hasMore && oldest !== undefined ? oldest.sequence : null,
    },
  };
}

export async function listCorrelatedMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListConversationMessagesQuery,
  correlationId: string,
) {
  const readable = await assertConversationReadableInTx(
    tx,
    principal,
    query.conversationId,
  );
  if (readable.ok === false) return readable;
  const senderPrimaryConn = buildSenderPrimaryConnectionSubquery(
    tx,
    principal.workspaceId,
  );
  const rows = await tx
    .select(buildHydratedMessageColumns(senderPrimaryConn))
    .from(messages)
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, buildSenderPrimaryJoin(senderPrimaryConn))
    .where(
      and(
        eq(messages.workspaceId, principal.workspaceId),
        eq(messages.conversationId, query.conversationId),
        eq(messages.correlationId, correlationId),
        isNull(messages.deletedAt),
      ),
    )
    .orderBy(desc(messages.sequence))
    .limit(query.limit);
  const hydrated = await hydrateConversationMessagesInTx(
    tx,
    principal.workspaceId,
    rows.reverse(),
  );
  if (hydrated.ok === false) return hydrated;
  return {
    ok: true,
    value: {
      messages: hydrated.value,
      hasMore: false,
      nextBeforeSequence: null,
    },
  } as const;
}
export async function listConversationMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListConversationMessagesQuery,
): Promise<
  Result<ConversationFeedRecord, MessageQueryFailure | StorageFailure>
> {
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_FEED_PAGE_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${String(MAX_FEED_PAGE_LIMIT)}`,
      },
    };
  }
  const readable = await assertConversationReadableInTx(
    tx,
    principal,
    query.conversationId,
  );
  if (!readable.ok) return readable;
  return listChannelFeedInTx(tx, principal.workspaceId, query);
}

export async function listConversationMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListConversationMessagesQuery,
): Promise<Result<ConversationFeedRecord, MessageQueryFailure | DbFailure>> {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => listConversationMessagesInTx(tx, principal, query),
    MESSAGE_READ_SNAPSHOT,
  );
}

export async function appendOrHoldMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
): Promise<
  Result<PostedMessage | HeldMessage, AppendFailure | StorageFailure>
> {
  return await runAppendInTx(
    tx,
    principal,
    input,
    principal.kind === "machine"
      ? sql`private.append_or_hold_message_in_tx`
      : sql`private.append_message_in_tx`,
  );
}

export async function appendMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
): Promise<Result<PostedMessage, AppendFailure | StorageFailure>> {
  const appended = await runAppendInTx(
    tx,
    principal,
    input,
    sql`private.append_message_in_tx`,
  );
  if (!appended.ok) return appended;
  return appended.value.waitsForPerson === true
    ? {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "append_message_in_tx held a message",
        },
      }
    : { ok: true, value: appended.value };
}

async function runAppendInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
  append: ReturnType<typeof sql>,
): Promise<
  Result<PostedMessage | HeldMessage, AppendFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:send")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:send scope" },
    };
  }
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);

  const normalizedMentions = normalizeMentionIds(input.mentionParticipantIds);
  if (normalizedMentions.length > MAX_MESSAGE_MENTIONS) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `at most ${MAX_MESSAGE_MENTIONS} mentions are allowed per message`,
      },
    };
  }

  const normalizedArtefactVersions = normalizeArtefactVersionIds(
    input.artefactVersionIds,
  );
  if (normalizedArtefactVersions.length > MAX_MESSAGE_ARTEFACT_ATTACHMENTS) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `at most ${MAX_MESSAGE_ARTEFACT_ATTACHMENTS} artefact attachments are allowed per message`,
      },
    };
  }
  if (
    normalizedArtefactVersions.length > 0 &&
    !principal.scopes.includes("artefacts:read")
  ) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "missing artefacts:read scope for artefact attachments",
      },
    };
  }

  const broadcastToChannel = input.broadcastToChannel === true;
  if (broadcastToChannel && input.threadRootMessageId === undefined) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "broadcastToChannel requires threadRootMessageId",
      },
    };
  }

  let normalizedSenderHarness: string | undefined;
  if (input.senderHarness !== undefined) {
    if (principal.kind !== "machine") {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "senderHarness is only allowed for machine agent or service principals",
        },
      };
    }
    const normalizedHarness = normalizeSenderHarness(input.senderHarness);
    if (!normalizedHarness.ok) {
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: `senderHarness must normalize to 1..${MAX_SENDER_HARNESS_CODE_POINTS} visible characters without control, bidi, or separator characters`,
        },
      };
    }
    normalizedSenderHarness = normalizedHarness.value;
  }

  const baseHash = hashMessagePayload(input.blocks, {
    causationId: input.causationId,
    correlationId: input.correlationId,
    threadRootMessageId: input.threadRootMessageId,
    broadcastToChannel,
    mentionParticipantIds: normalizedMentions,
    artefactVersionIds: normalizedArtefactVersions,
    senderHarness: normalizedSenderHarness,
  });

  const payloadHash =
    input.syncExternal === false
      ? createHash("sha256")
          .update("no-sync:" + baseHash)
          .digest("hex")
      : baseHash;
  const blocksJson = JSON.stringify(input.blocks);
  const mentionLiteral = toPgUuidArrayLiteral(normalizedMentions);
  const artefactVersionLiteral =
    normalizedArtefactVersions.length > 0
      ? toPgUuidArrayLiteral(normalizedArtefactVersions)
      : null;

  let rows;
  try {
    if (input.syncExternal === false)
      await tx.execute(
        sql`select set_config('nech.sync_external','false',true)`,
      );
    rows = await tx.execute(
      sql`select
        outcome,
        message_id,
        sequence::text as sequence,
        posted_at,
        outbox_id,
        inbox_count,
        replayed,
        thread_root_message_id,
        broadcast_to_channel,
        mention_participant_ids,
        private.did_replace_reply(${input.threadRootMessageId ?? null}::uuid) as did_replace_reply
      from ${input.expectedLatestMessageId === undefined ? append : sql`private.append_guarded_message_in_tx`}(
        ${input.conversationId}::uuid,
        ${input.idempotencyKey}::text,
        ${payloadHash}::text,
        ${blocksJson}::jsonb,
        ${input.threadRootMessageId ?? null}::uuid,
        ${broadcastToChannel}::boolean,
        ${mentionLiteral}::uuid[],
        ${input.webhookEvent?.provider ?? null}::text,
        ${input.webhookEvent?.connectionId ?? null}::uuid,
        ${input.webhookEvent?.eventId ?? null}::text,
        ${artefactVersionLiteral}::uuid[],
        ${input.causationId ?? null}::uuid,
        ${input.correlationId ?? null}::uuid,
        ${normalizedSenderHarness ?? null}::text${input.expectedLatestMessageId === undefined ? sql`` : sql`, ${input.expectedLatestMessageId}::uuid`}
      )`,
    );
    if (input.syncExternal === false)
      await tx.execute(
        sql`select set_config('nech.sync_external','true',true)`,
      );
  } catch (error) {
    const failure = mapWriteRefusal(error, "message");
    if (failure === undefined) throw error;
    return { ok: false, error: failure };
  }

  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt append_message_in_tx response",
      },
    };
  }

  const replacement =
    row.did_replace_reply === true ? ({ tookPlaceOfReply: true } as const) : {};
  switch (row.outcome) {
    case "ok":
    case "person_changed":
      break;
    case "latest_changed": {
      const where = input.threadRootMessageId ? "thread" : "conversation";
      const latest =
        typeof row.message_id === "string"
          ? `The latest message is ${row.message_id}.`
          : "There is no visible message.";
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: `This ${where} changed. ${latest} Read it again before replying.`,
        },
      };
    }

    case "waits_for_person":
    case "message_already_waits":
      return {
        ok: true,
        value: {
          waitsForPerson: true,
          conversationId: input.conversationId,
          isNewerText: row.outcome === "message_already_waits",
          ...replacement,
          replayed: row.replayed === true,
          threadRootMessageId: input.threadRootMessageId ?? null,
          syncExternal: input.syncExternal ?? true,
          broadcastToChannel,
          mentionParticipantIds: normalizedMentions,
        },
      };
    case "message_was_refused":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: REFUSED_TEXT_REFUSAL,
        },
      };
    case "message_too_long_to_wait":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "your person reads this message first, and it can have 12,000 characters at most",
        },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing messages:send scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "forbidden_membership":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "participant is not an active conversation member",
        },
      };
    case "forbidden_webhook":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "webhook event authorization failed",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is archived",
        },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "idempotency_conflict":
      return {
        ok: false,
        error: {
          _tag: "IdempotencyConflict",
          reason:
            input.webhookEvent !== undefined
              ? "duplicate webhook event rejected"
              : "idempotency key reused with different payload",
        },
      };
    case "invalid_causation_message":
    case "invalid_correlation_message":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "referenced message not found",
        },
      };
    case "invalid_thread_root":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "thread root message not found",
        },
      };
    case "nested_thread_forbidden":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "cannot reply to a thread reply; threads are single-level",
        },
      };
    case "deleted_thread_root":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "cannot reply to a deleted message",
        },
      };
    case "invalid_broadcast":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "broadcastToChannel is only supported on thread replies in channels",
        },
      };
    case "invalid_mention_target":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "mention target is not an active member of this conversation",
        },
      };
    case "mention_limit_exceeded":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: `at most ${MAX_MESSAGE_MENTIONS} mentions are allowed per message`,
        },
      };
    case "artefact_limit_exceeded":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: `at most ${MAX_MESSAGE_ARTEFACT_ATTACHMENTS} artefact attachments are allowed per message`,
        },
      };
    case "artefact_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ArtefactUnavailable",
          reason:
            "attached artefact version must be clean, unrevoked, unrestricted, and in this conversation",
        },
      };
    case "invalid_blocks":
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid message payload",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected append outcome "${row.outcome}"`,
        },
      };
  }

  const parsedId =
    typeof row.message_id === "string"
      ? parseMessageId(row.message_id)
      : { ok: false as const, error: "missing message_id" };
  const parsedSeq = parseBigIntString(row.sequence);
  const parsedPostedAt = parseOptionalDate(row.posted_at);
  const parsedInboxCount = parseNonNegativeInt(row.inbox_count);
  const parsedOutbox =
    row.outbox_id === null || row.outbox_id === undefined
      ? { ok: true as const, value: undefined }
      : typeof row.outbox_id === "string"
        ? parseOutboxId(row.outbox_id)
        : { ok: false as const, error: "invalid outbox_id" };
  const parsedRoot =
    row.thread_root_message_id === null ||
    row.thread_root_message_id === undefined
      ? { ok: true as const, value: null }
      : typeof row.thread_root_message_id === "string"
        ? parseMessageId(row.thread_root_message_id)
        : { ok: false as const, error: "invalid thread_root_message_id" };
  const parsedMentions = parsePgParticipantIdArray(row.mention_participant_ids);

  if (
    !parsedId.ok ||
    !parsedSeq.ok ||
    !parsedPostedAt.ok ||
    parsedPostedAt.value === null ||
    !parsedInboxCount.ok ||
    !parsedOutbox.ok ||
    !parsedRoot.ok ||
    !parsedMentions.ok ||
    typeof row.replayed !== "boolean" ||
    typeof row.broadcast_to_channel !== "boolean"
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt append_message_in_tx receipt",
      },
    };
  }

  if (input.adapterEvent) {
    const denied = await finishAdapterEvent(tx, input.adapterEvent);
    if (denied) return denied;
  }
  return {
    ok: true,
    value: {
      id: parsedId.value,
      conversationId: input.conversationId,
      sequence: parsedSeq.value,
      postedAt: parsedPostedAt.value,
      outboxId: parsedOutbox.value,
      inboxCount: parsedInboxCount.value,
      replayed: row.replayed,
      threadRootMessageId: parsedRoot.value,
      syncExternal: input.syncExternal ?? true,
      broadcastToChannel: row.broadcast_to_channel,
      mentionParticipantIds: parsedMentions.value,
      ...(row.outcome === "person_changed" ? { wasChangedByPerson: true } : {}),
      ...replacement,
    },
  };
}

export async function appendMessage(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: MessageToAppend,
): Promise<Result<PostedMessage, AppendFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    appendMessageInTx(tx, principal, input),
  );
}

export async function editMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: EditMessageInput,
): Promise<
  Result<EditedMessageRecord, MessageMutationFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:send")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:send scope" },
    };
  }
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);

  const parsedBlocks = parseStoredLiveBlocks(input.blocks);
  if (!parsedBlocks.ok) {
    return {
      ok: false,
      error: { _tag: "InvalidInput", reason: parsedBlocks.error },
    };
  }

  const replaceMentions = input.mentionParticipantIds !== undefined;
  const normalizedMentions = replaceMentions
    ? normalizeMentionIds(input.mentionParticipantIds)
    : [];
  if (normalizedMentions.length > MAX_MESSAGE_MENTIONS) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `at most ${MAX_MESSAGE_MENTIONS} mentions are allowed per message`,
      },
    };
  }

  const blocksJson = JSON.stringify(parsedBlocks.value);
  const mentionLiteral = toPgUuidArrayLiteral(normalizedMentions);

  let rows;
  try {
    rows = await tx.execute(
      sql`select
          outcome,
          message_id,
          sequence::text as sequence,
          revision_count,
          edited_at,
          posted_at,
          thread_root_message_id,
          broadcast_to_channel,
          sender_participant_id,
          blocks,
          mention_participant_ids
        from private.edit_message_in_tx(
          ${input.conversationId}::uuid,
          ${input.messageId}::uuid,
          ${blocksJson}::jsonb,
          ${replaceMentions}::boolean,
          ${mentionLiteral}::uuid[],
          ${input.expectedRevision ?? null}::integer
        )`,
    );
  } catch (error) {
    const failure = mapAnswerWaitsError(error, "edit");
    if (failure === undefined) throw error;
    return { ok: false, error: failure };
  }

  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt edit_message_in_tx response",
      },
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing messages:send scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "forbidden_membership":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "participant is not an active conversation member",
        },
      };
    case "forbidden_author":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "only the message author can edit a message",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is archived",
        },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "message_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "message not found",
        },
      };
    case "message_immutable":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "correlated request, handoff, or knowledge messages cannot be edited",
        },
      };
    case "message_deleted":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "deleted messages cannot be edited",
        },
      };
    case "stale_revision":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "message was edited concurrently; refresh and retry",
        },
      };
    case "invalid_mention_target":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "mention target is not an active member of this conversation",
        },
      };
    case "mention_limit_exceeded":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: `at most ${MAX_MESSAGE_MENTIONS} mentions are allowed per message`,
        },
      };
    case "invalid_blocks":
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid edit message payload",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected edit outcome "${row.outcome}"`,
        },
      };
  }

  const parsedId =
    typeof row.message_id === "string"
      ? parseMessageId(row.message_id)
      : { ok: false as const, error: "missing message_id" };
  const parsedSenderId =
    typeof row.sender_participant_id === "string"
      ? parseParticipantId(row.sender_participant_id)
      : { ok: false as const, error: "missing sender_participant_id" };
  const parsedSeq = parseBigIntString(row.sequence);
  const parsedRevCount = parseNonNegativeInt(row.revision_count);
  const parsedPostedAt = parseOptionalDate(row.posted_at);
  const parsedEditedAt = parseOptionalDate(row.edited_at);
  const parsedRoot =
    row.thread_root_message_id === null ||
    row.thread_root_message_id === undefined
      ? { ok: true as const, value: null }
      : typeof row.thread_root_message_id === "string"
        ? parseMessageId(row.thread_root_message_id)
        : { ok: false as const, error: "invalid thread_root_message_id" };

  if (
    !parsedId.ok ||
    !parsedSenderId.ok ||
    !parsedSeq.ok ||
    !parsedRevCount.ok ||
    !parsedPostedAt.ok ||
    parsedPostedAt.value === null ||
    !parsedEditedAt.ok ||
    !parsedRoot.ok ||
    typeof row.broadcast_to_channel !== "boolean"
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt edit_message_in_tx receipt",
      },
    };
  }

  const parsedSaved = parseStoredBlocks(row.blocks);
  if (!parsedSaved.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: parsedSaved.error,
      },
    };
  }
  const parsedEditedMentions = parsePgParticipantIdArray(
    row.mention_participant_ids,
  );
  if (!parsedEditedMentions.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: parsedEditedMentions.error,
      },
    };
  }
  const finalBlocks: readonly [StoredBlock, ...StoredBlock[]] =
    parsedSaved.value;

  return {
    ok: true,
    value: {
      id: parsedId.value,
      conversationId: input.conversationId,
      senderParticipantId: parsedSenderId.value,
      sequence: parsedSeq.value,
      revisionCount: parsedRevCount.value,
      editedAt: parsedEditedAt.value,
      postedAt: parsedPostedAt.value,
      threadRootMessageId: parsedRoot.value,
      broadcastToChannel: row.broadcast_to_channel,
      blocks: finalBlocks,
      mentionParticipantIds: parsedEditedMentions.value,
    },
  };
}

export async function editMessage(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: EditMessageInput,
): Promise<Result<EditedMessageRecord, MessageMutationFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    editMessageInTx(tx, principal, input),
  );
}

function refuseDeletion(outcome: string): {
  readonly ok: false;
  readonly error: MessageMutationFailure | StorageFailure;
} {
  switch (outcome) {
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing messages:send scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "forbidden_membership":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "participant is not an active conversation member",
        },
      };
    case "forbidden_moderator":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason:
            "only the message author, workspace admin, or channel owner can delete this message",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation is archived",
        },
      };
    case "dm_peer_revoked":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "direct message participant is revoked",
        },
      };
    case "message_immutable":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "correlated request, handoff, or knowledge messages cannot be deleted",
        },
      };
    case "message_unavailable":
      return {
        ok: false,
        error: {
          _tag: "MessageUnavailable",
          reason: "message not found",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid delete message request",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected delete outcome "${outcome}"`,
        },
      };
  }
}

const KEPT_FILE_RESULTS = ["kept", ...FILE_STAYS_BECAUSE_VALUES] as const;

function parseDeletedFiles(
  value: unknown,
): readonly DeletedFileRecord[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const files: DeletedFileRecord[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      Object.keys(item).length !== 3 ||
      typeof item.artefactId !== "string" ||
      !STORED_UUID_PATTERN.test(item.artefactId) ||
      typeof item.filename !== "string" ||
      item.filename.length === 0
    )
      return undefined;
    const result =
      item.staysBecause === null
        ? "gone"
        : KEPT_FILE_RESULTS.find((known) => known === item.staysBecause);
    if (result === undefined) return undefined;
    files.push({
      artefactId: item.artefactId,
      filename: item.filename,
      result,
    });
  }
  return files;
}

export async function deleteMessageInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: DeleteMessageInput,
): Promise<
  Result<DeletedMessageRecord, MessageMutationFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:send")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:send scope" },
    };
  }
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);

  const rows = await tx.execute(
    sql`select
        outcome,
        message_id,
        sequence::text as sequence,
        deleted_at,
        deleted_by_participant_id,
        already_deleted,
        files
      from private.delete_message_with_files_in_tx(
        ${input.conversationId}::uuid,
        ${input.messageId}::uuid,
        ${input.deleteFiles === true}::boolean,
        ${input.artefactIds === undefined ? null : `{${input.artefactIds.join(",")}}`}::uuid[]
      )`,
  );

  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt delete_message_with_files_in_tx response",
      },
    };
  }

  if (row.outcome !== "ok") return refuseDeletion(row.outcome);

  const parsedId =
    typeof row.message_id === "string"
      ? parseMessageId(row.message_id)
      : { ok: false as const, error: "missing message_id" };
  const parsedSeq = parseBigIntString(row.sequence);
  const parsedDeletedAt = parseOptionalDate(row.deleted_at);
  const parsedDeletedBy =
    typeof row.deleted_by_participant_id === "string"
      ? parseParticipantId(row.deleted_by_participant_id)
      : { ok: false as const, error: "missing deleted_by_participant_id" };
  const files = parseDeletedFiles(row.files);

  if (
    !parsedId.ok ||
    !parsedSeq.ok ||
    !parsedDeletedAt.ok ||
    parsedDeletedAt.value === null ||
    !parsedDeletedBy.ok ||
    typeof row.already_deleted !== "boolean" ||
    files === undefined
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt delete_message_with_files_in_tx receipt",
      },
    };
  }

  return {
    ok: true,
    value: {
      id: parsedId.value,
      conversationId: input.conversationId,
      sequence: parsedSeq.value,
      deletedAt: parsedDeletedAt.value,
      deletedByParticipantId: parsedDeletedBy.value,
      alreadyDeleted: row.already_deleted,
      ...(files.length > 0 ? { files } : {}),
    },
  };
}

const corruptDeletionPreview = {
  ok: false,
  error: {
    _tag: "StorageUnavailable",
    reason: "corrupt preview_message_deletion_in_tx row",
  },
} as const;

function parseDeletionFile(
  row: unknown,
  mayCloseFiles: boolean,
): MessageDeletionFileRecord | undefined {
  if (
    !isRecord(row) ||
    typeof row.artefact_id !== "string" ||
    typeof row.filename !== "string" ||
    row.filename.length === 0
  )
    return undefined;
  const staysBecause =
    row.stays_because === null
      ? null
      : FILE_STAYS_BECAUSE_VALUES.find((known) => known === row.stays_because);
  const uploader =
    row.uploaded_by_participant_id === null
      ? { ok: true as const, value: null }
      : typeof row.uploaded_by_participant_id === "string"
        ? parseParticipantId(row.uploaded_by_participant_id)
        : undefined;
  if (staysBecause === undefined || uploader?.ok !== true) return undefined;
  return {
    artefactId: row.artefact_id,
    filename: row.filename,
    staysBecause: staysBecause ?? (mayCloseFiles ? null : "no_right"),
    uploadedByParticipantId: uploader.value,
  };
}

export async function previewMessageDeletionInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: Pick<DeleteMessageInput, "conversationId" | "messageId">,
): Promise<
  Result<MessageDeletionPreviewRecord, MessageMutationFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:send")) {
    return refuseDeletion("forbidden_scope");
  }
  const mayCloseFiles = principal.scopes.includes("artefacts:write");
  const rows = await tx.execute(
    sql`select artefact_id, filename, stays_because, uploaded_by_participant_id
      from private.preview_message_deletion_in_tx(
        ${input.conversationId}::uuid,
        ${input.messageId}::uuid
      )`,
  );
  const files: MessageDeletionFileRecord[] = [];
  for (const row of rows) {
    const file = parseDeletionFile(row, mayCloseFiles);
    if (file === undefined) return corruptDeletionPreview;
    files.push(file);
  }
  return { ok: true, value: { files } };
}

export async function deleteMessage(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: DeleteMessageInput,
): Promise<Result<DeletedMessageRecord, MessageMutationFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    deleteMessageInTx(tx, principal, input),
  );
}

export async function listThreadMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
  threadRootMessageId: MessageId,
  limit: number,
  afterSequence?: bigint | undefined,
): Promise<Result<ThreadMessagesRecord, MessageQueryFailure | StorageFailure>> {
  const readable = await assertConversationReadableInTx(
    tx,
    principal,
    conversationId,
  );
  if (!readable.ok) return readable;

  const senderPrimaryConn = buildSenderPrimaryConnectionSubquery(
    tx,
    principal.workspaceId,
  );
  const hydratedColumns = buildHydratedMessageColumns(senderPrimaryConn);
  const senderPrimaryJoin = buildSenderPrimaryJoin(senderPrimaryConn);
  const rootRows = await tx
    .select({
      ...hydratedColumns,
      following: preference.following,
      snoozedUntil: activeSnooze,
    })
    .from(messages)
    .leftJoin(
      preference,
      and(
        ownPreference(principal),
        eq(preference.threadRootMessageId, messages.id),
      ),
    )
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, senderPrimaryJoin)
    .where(
      and(
        eq(messages.workspaceId, principal.workspaceId),
        eq(messages.conversationId, conversationId),
        eq(messages.id, threadRootMessageId),
      ),
    )
    .limit(1);

  const rootRow = rootRows[0];
  if (rootRow === undefined) {
    return {
      ok: false,
      error: {
        _tag: "MessageUnavailable",
        reason: "thread root message not found",
      },
    };
  }
  if (rootRow.threadRootMessageId !== null) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "specified message is a thread reply, not a thread root",
      },
    };
  }

  const replyRows = await tx
    .select(hydratedColumns)
    .from(messages)
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, senderPrimaryJoin)
    .where(
      and(
        eq(messages.workspaceId, principal.workspaceId),
        eq(messages.conversationId, conversationId),
        eq(messages.threadRootMessageId, threadRootMessageId),
        ...(afterSequence !== undefined
          ? [gt(messages.sequence, afterSequence)]
          : []),
      ),
    )
    .orderBy(asc(messages.sequence), asc(messages.id))
    .limit(limit + 1);

  const hasMore = replyRows.length > limit;
  const pageRows = hasMore ? replyRows.slice(0, limit) : replyRows;

  const hydrated = await hydrateConversationMessagesInTx(
    tx,
    principal.workspaceId,
    [rootRow, ...pageRows],
  );
  if (!hydrated.ok) return hydrated;

  const [root, ...replies] = hydrated.value;
  if (root === undefined) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "missing hydrated thread root",
      },
    };
  }

  const expiry = parseOptionalDate(rootRow.snoozedUntil);
  if (!expiry.ok)
    return {
      ok: false,
      error: { _tag: "StorageUnavailable", reason: "Invalid snooze time" },
    };
  const lastReply = replies[replies.length - 1];
  const nextAfterSequence =
    hasMore && lastReply !== undefined ? lastReply.sequence : null;

  return {
    ok: true,
    value: {
      root,
      replies,
      hasMore,
      nextAfterSequence,
      threadPreference: {
        following: rootRow.following ?? true,
        snoozedUntil: expiry.value?.toISOString() ?? null,
      },
    },
  };
}

export async function listThreadMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
  threadRootMessageId: MessageId,
  limit: number = DEFAULT_THREAD_REPLY_LIMIT,
  afterSequence?: bigint | undefined,
): Promise<Result<ThreadMessagesRecord, MessageQueryFailure | DbFailure>> {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) =>
      listThreadMessagesInTx(
        tx,
        principal,
        conversationId,
        threadRootMessageId,
        limit,
        afterSequence,
      ),
    MESSAGE_READ_SNAPSHOT,
  );
}

export async function listMessageRevisionsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
  messageId: MessageId,
): Promise<
  Result<MessageRevisionsListRecord, MessageQueryFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  const scopeRows = await tx.execute(
    sql`select
      private.has_scope('messages:read') as can_read,
      private.is_conversation_member(${principal.workspaceId}::uuid, ${conversationId}::uuid) as is_member`,
  );
  const firstScope = scopeRows[0];
  if (!isRecord(firstScope) || firstScope.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active messages:read scope",
      },
    };
  }
  if (firstScope.is_member !== true) {
    return {
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    };
  }

  const messageRows = await tx
    .select({
      id: messages.id,
      kind: messages.kind,
      revisionCount: messages.revisionCount,
      editedAt: messages.editedAt,
      deletedAt: messages.deletedAt,
      blocks: messages.blocks,
    })
    .from(messages)
    .where(
      and(
        eq(messages.workspaceId, principal.workspaceId),
        eq(messages.conversationId, conversationId),
        eq(messages.id, messageId),
      ),
    )
    .limit(1);

  const msgRow = messageRows[0];
  if (
    msgRow === undefined ||
    msgRow.deletedAt !== null ||
    msgRow.kind !== "message"
  ) {
    return {
      ok: false,
      error: {
        _tag: "MessageUnavailable",
        reason: "message not found",
      },
    };
  }

  const currentBlocks = parseStoredBlocks(msgRow.blocks);
  if (!currentBlocks.ok) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: currentBlocks.error,
      },
    };
  }

  const revRows = await tx
    .select({
      id: messageRevisions.id,
      revisionNumber: messageRevisions.revisionNumber,
      previousBlocks: messageRevisions.previousBlocks,
      editedByParticipantId: messageRevisions.editedByParticipantId,
      editedByDisplayName: participants.displayName,
      createdAt: messageRevisions.createdAt,
    })
    .from(messageRevisions)
    .leftJoin(
      participants,
      and(
        eq(participants.workspaceId, messageRevisions.workspaceId),
        eq(participants.id, messageRevisions.editedByParticipantId),
      ),
    )
    .where(
      and(
        eq(messageRevisions.workspaceId, principal.workspaceId),
        eq(messageRevisions.conversationId, conversationId),
        eq(messageRevisions.messageId, messageId),
      ),
    )
    .orderBy(asc(messageRevisions.revisionNumber), asc(messageRevisions.id));

  const revisions: MessageRevisionRecord[] = [];
  for (const row of revRows) {
    const parsedRevId = parseMessageRevisionId(row.id);
    const parsedEditorId = parseParticipantId(row.editedByParticipantId);
    const parsedPrevBlocks = parseStoredBlocks(row.previousBlocks);
    if (!parsedRevId.ok || !parsedEditorId.ok || !parsedPrevBlocks.ok) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt message revision row",
        },
      };
    }
    revisions.push({
      id: parsedRevId.value,
      revisionNumber: row.revisionNumber,
      previousBlocks: parsedPrevBlocks.value,
      editedByParticipantId: parsedEditorId.value,
      editedByDisplayName: row.editedByDisplayName ?? "Former Member",
      createdAt: row.createdAt,
    });
  }

  return {
    ok: true,
    value: {
      messageId,
      conversationId,
      revisionCount: msgRow.revisionCount,
      currentBlocks: currentBlocks.value,
      editedAt: msgRow.editedAt,
      revisions,
    },
  };
}

export async function listMessageRevisions(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  conversationId: ConversationId,
  messageId: MessageId,
): Promise<
  Result<MessageRevisionsListRecord, MessageQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listMessageRevisionsInTx(tx, principal, conversationId, messageId),
  );
}

export async function searchMessagesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: SearchMessagesQuery,
): Promise<
  Result<SearchMessagesResultRecord, MessageQueryFailure | StorageFailure>
> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  const trimmedQuery = query.query.trim();
  const queryCodePoints = Array.from(trimmedQuery).length;
  if (queryCodePoints < 1 || queryCodePoints > 256) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "search query must be between 1 and 256 characters",
      },
    };
  }

  const scopeRows = await tx.execute(
    sql`select private.has_scope('messages:read') as can_read`,
  );
  const firstScope = scopeRows[0];
  if (!isRecord(firstScope) || firstScope.can_read !== true) {
    return {
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "principal lacks active messages:read scope",
      },
    };
  }

  if (query.conversationId !== undefined) {
    const memberRows = await tx.execute(
      sql`select private.is_conversation_member(${principal.workspaceId}::uuid, ${query.conversationId}::uuid) as is_member`,
    );
    const firstMember = memberRows[0];
    if (!isRecord(firstMember) || firstMember.is_member !== true) {
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation not found",
        },
      };
    }
  }

  const parsedQueryRows = await tx.execute(
    sql`select
        pg_catalog.numnode(q) as node_count,
        pg_catalog.querytree(q) as query_tree
      from (
        select pg_catalog.websearch_to_tsquery('english', ${trimmedQuery}) as q
      ) parsed`,
  );
  const parsedQuery = parsedQueryRows[0];
  if (!isRecord(parsedQuery)) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "failed to parse search query",
      },
    };
  }
  const nodeCount = Number(parsedQuery.node_count ?? 0);
  const queryTree =
    typeof parsedQuery.query_tree === "string" ? parsedQuery.query_tree : "";
  if (nodeCount === 0 || queryTree === "T" || queryTree === "") {
    return {
      ok: true,
      value: {
        query: trimmedQuery,
        hits: [],
      },
    };
  }

  const conditions = [
    query.groupPrefix === undefined
      ? undefined
      : sql`util.channel_group_matches_prefix(${channels.groupPath},${query.groupPrefix})`,
    eq(messages.workspaceId, principal.workspaceId),
    isNull(messages.deletedAt),
    sql`(
      (pg_catalog.cardinality(${messages.searchVectorOverflow}) = 0
        and ${messages.searchVector} @@ pg_catalog.websearch_to_tsquery('english', ${trimmedQuery}))
      or (pg_catalog.cardinality(${messages.searchVectorOverflow}) > 0
        and util.project_message_search_overflow(
          ${messages.searchVector},
          ${messages.searchVectorOverflow},
          pg_catalog.websearch_to_tsquery('english', ${trimmedQuery})
        ) @@ pg_catalog.websearch_to_tsquery('english', ${trimmedQuery}))
    )`,
  ];
  if (query.conversationId !== undefined) {
    conditions.push(eq(messages.conversationId, query.conversationId));
  }
  if (query.senderParticipantId !== undefined) {
    conditions.push(
      eq(messages.senderParticipantId, query.senderParticipantId),
    );
  }

  const rows = await tx
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      conversationKind: conversations.kind,
      channelSlug: channels.slug,
      channelName: channels.name,
      senderParticipantId: messages.senderParticipantId,
      senderDisplayName: participants.displayName,
      senderKind: participants.kind,
      senderOwnerDisplayName: senderOwnerDisplayNameForInsiders,
      sequence: messages.sequence,
      kind: messages.kind,
      requestId: messages.requestId,
      handoffId: messages.handoffId,
      knowledgeRequestId: messages.knowledgeRequestId,
      correlationId: messages.correlationId,
      causationId: messages.causationId,
      threadRootMessageId: messages.threadRootMessageId,
      broadcastToChannel: messages.broadcastToChannel,
      postedAt: messages.postedAt,
      editedAt: messages.editedAt,
      blocks: messages.blocks,
    })
    .from(messages)
    .innerJoin(
      conversations,
      and(
        eq(conversations.workspaceId, messages.workspaceId),
        eq(conversations.id, messages.conversationId),
      ),
    )
    .leftJoin(
      channels,
      and(
        eq(channels.workspaceId, messages.workspaceId),
        eq(channels.conversationId, messages.conversationId),
      ),
    )
    .leftJoin(
      participants,
      and(
        eq(participants.workspaceId, messages.workspaceId),
        eq(participants.id, messages.senderParticipantId),
      ),
    )
    .where(and(...conditions))
    .orderBy(
      desc(
        sql`pg_catalog.ts_rank_cd(
          case
            when pg_catalog.cardinality(${messages.searchVectorOverflow}) = 0
              then ${messages.searchVector}
            else util.project_message_search_overflow(
              ${messages.searchVector},
              ${messages.searchVectorOverflow},
              pg_catalog.websearch_to_tsquery('english', ${trimmedQuery})
            )
          end,
          pg_catalog.websearch_to_tsquery('english', ${trimmedQuery})
        )`,
      ),
      desc(messages.postedAt),
      desc(messages.sequence),
      asc(messages.id),
    )
    .limit(query.limit);

  const mentionsResult = await loadMentionsByMessageIdsInTx(
    tx,
    principal.workspaceId,
    rows.map((row) => row.id),
  );
  if (!mentionsResult.ok) return mentionsResult;

  const hits: SearchMessageHitRecord[] = [];
  for (const row of rows) {
    const parsedMsgId = parseMessageId(row.id);
    const parsedConvId = parseConversationId(row.conversationId);
    const parsedSenderId = parseParticipantId(row.senderParticipantId);
    const parsedBlocks = parseStoredBlocks(row.blocks);
    if (
      !parsedMsgId.ok ||
      !parsedConvId.ok ||
      !parsedSenderId.ok ||
      !parsedBlocks.ok ||
      !isMessageKind(row.kind) ||
      !isSearchConversationKind(row.conversationKind)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "corrupt search result row",
        },
      };
    }

    let parsedRootId: MessageId | null = null;
    if (row.threadRootMessageId !== null) {
      const checkedRoot = parseMessageId(row.threadRootMessageId);
      if (!checkedRoot.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt search result thread root identifier",
          },
        };
      }
      parsedRootId = checkedRoot.value;
    }

    const hitMentions = mentionsResult.value.get(row.id) ?? [];
    const senderKind = isMessageSenderKind(row.senderKind)
      ? row.senderKind
      : undefined;
    const senderOwnerDisplayName = resolveSenderOwnerDisplayName(
      senderKind,
      row.senderOwnerDisplayName,
    );
    hits.push({
      messageId: parsedMsgId.value,
      conversationId: parsedConvId.value,
      conversationKind: row.conversationKind,
      channelSlug: row.channelSlug ?? null,
      channelName: row.channelName ?? null,
      senderParticipantId: parsedSenderId.value,
      senderDisplayName: row.senderDisplayName ?? "Former Member",
      ...(senderKind !== undefined ? { senderKind } : {}),
      ...(senderOwnerDisplayName !== undefined
        ? { senderOwnerDisplayName }
        : {}),
      sequence: row.sequence,
      kind: row.kind,
      requestId: row.requestId,
      handoffId: row.handoffId ?? null,
      knowledgeRequestId: row.knowledgeRequestId ?? null,
      correlationId: row.correlationId,
      causationId: row.causationId,
      threadRootMessageId: parsedRootId,
      broadcastToChannel: row.broadcastToChannel,
      postedAt: row.postedAt,
      editedAt: row.editedAt,
      snippet: buildSearchSnippet(parsedBlocks.value, hitMentions),
      blocks: parsedBlocks.value,
      mentions: hitMentions,
    });
  }

  return {
    ok: true,
    value: {
      query: trimmedQuery,
      hits,
    },
  };
}

export async function searchMessages(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: SearchMessagesQuery,
): Promise<
  Result<SearchMessagesResultRecord, MessageQueryFailure | DbFailure>
> {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => searchMessagesInTx(tx, principal, query),
    MESSAGE_READ_SNAPSHOT,
  );
}

export async function markConversationReadInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: MarkConversationReadInput,
): Promise<Result<ReadCursorRecord, MessageQueryFailure | StorageFailure>> {
  if (!principal.scopes.includes("messages:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing messages:read scope" },
    };
  }

  if (input.lastReadSequence !== undefined && input.lastReadSequence < 0n) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: "lastReadSequence must be a non-negative integer",
      },
    };
  }

  const targetSeqParam =
    input.lastReadSequence === undefined
      ? null
      : input.lastReadSequence.toString();

  const rows = await tx.execute(
    sql`select
        outcome,
        last_read_sequence::text as last_read_sequence,
        unread_count,
        unread_mention_count,
        marked_inbox_count
      from private.mark_conversation_read_in_tx(
        ${input.conversationId}::uuid,
        ${targetSeqParam}::bigint
      )`,
  );

  const row = rows[0];
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt mark_conversation_read_in_tx response",
      },
    };
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing messages:read scope" },
      };
    case "forbidden_credential":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "credential revoked or expired" },
      };
    case "forbidden_connection":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "connection revoked" },
      };
    case "forbidden_contact":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "external contact revoked" },
      };
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "participant revoked" },
      };
    case "conversation_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation not found",
        },
      };
    case "invalid_sequence":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "lastReadSequence cannot be negative or exceed conversation lastSequence",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid mark read input",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `unexpected mark read outcome "${row.outcome}"`,
        },
      };
  }

  const parsedCursor = parseBigIntString(row.last_read_sequence);
  const parsedUnread = parseNonNegativeInt(row.unread_count);
  const parsedUnreadMentions = parseNonNegativeInt(row.unread_mention_count);
  const parsedMarked = parseNonNegativeInt(row.marked_inbox_count);

  if (
    !parsedCursor.ok ||
    !parsedUnread.ok ||
    !parsedUnreadMentions.ok ||
    !parsedMarked.ok
  ) {
    return {
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "corrupt mark_conversation_read_in_tx receipt",
      },
    };
  }

  return {
    ok: true,
    value: {
      conversationId: input.conversationId,
      lastReadSequence: parsedCursor.value,
      unreadCount: parsedUnread.value,
      unreadMentionCount: parsedUnreadMentions.value,
      markedInboxCount: parsedMarked.value,
    },
  };
}

export async function markConversationRead(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: MarkConversationReadInput,
): Promise<Result<ReadCursorRecord, MessageQueryFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    markConversationReadInTx(tx, principal, input),
  );
}

export async function loadOutboxForWorker(
  rlsDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
): Promise<Result<PendingDeliveryRecord, DeliveryLoadFailure | DbFailure>> {
  return withRlsTransaction<PendingDeliveryRecord, DeliveryLoadFailure>(
    rlsDb,
    principal,
    async (tx) => {
      const outboxRows = await tx
        .select({
          id: outboxEvents.id,
          messageId: outboxEvents.messageId,
          conversationId: outboxEvents.conversationId,
          status: outboxEvents.status,
        })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.workspaceId, principal.workspaceId),
            eq(outboxEvents.id, principal.outboxId),
          ),
        )
        .limit(1);

      const outboxRow = outboxRows[0];
      if (outboxRow === undefined) {
        return {
          ok: false,
          error: {
            _tag: "OutboxUnavailable",
            reason: "outbox row not visible",
          },
        };
      }

      const messageRows = await tx
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          sequence: messages.sequence,
        })
        .from(messages)
        .where(
          and(
            eq(messages.workspaceId, principal.workspaceId),
            eq(messages.id, outboxRow.messageId),
          ),
        )
        .limit(1);

      const messageRow = messageRows[0];
      if (messageRow === undefined) {
        return {
          ok: false,
          error: {
            _tag: "OutboxUnavailable",
            reason: "message row not visible",
          },
        };
      }

      const parsedOutbox = parseOutboxId(outboxRow.id);
      const parsedMessage = parseMessageId(messageRow.id);
      const parsedConversation = parseConversationId(messageRow.conversationId);
      if (!parsedOutbox.ok || !parsedMessage.ok || !parsedConversation.ok) {
        return {
          ok: false,
          error: {
            _tag: "StorageUnavailable",
            reason: "corrupt worker outbox identifiers",
          },
        };
      }

      return {
        ok: true,
        value: {
          outboxId: parsedOutbox.value,
          messageId: parsedMessage.value,
          conversationId: parsedConversation.value,
          sequence: messageRow.sequence,
          status: outboxRow.status,
        },
      };
    },
  );
}

export async function pollInboxInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: InboxPollQueryRecord,
): Promise<
  Result<InboxPollResultRecord, MessageQueryFailure | StorageFailure>
> {
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_INBOX_POLL_LIMIT ||
    query.afterCursor < 0n
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${String(MAX_INBOX_POLL_LIMIT)} and afterCursor non-negative`,
      },
    };
  }

  const active = await assertMessageReadActiveInTx(tx);
  if (!active.ok) return active;
  const wait = query.wait;
  if (wait?.conversationId !== undefined) {
    const [row] = await tx.execute(
      sql`select private.is_conversation_member(${principal.workspaceId}::uuid, ${wait.conversationId}::uuid) as is_member`,
    );
    if (!isRecord(row) || row.is_member !== true)
      return {
        ok: false,
        error: {
          _tag: "ConversationUnavailable",
          reason: "conversation not found",
        },
      };
  }
  const inGroup = (
    id: typeof inboxItems.conversationId | typeof preference.conversationId,
  ) =>
    query.groupPrefix === undefined
      ? undefined
      : sql`${id} in (
          select conversation_id from public.channels
          where workspace_id = ${principal.workspaceId}::uuid
            and util.channel_group_matches_prefix(group_path, ${query.groupPrefix})
        )`;
  const recipient = and(
    eq(inboxItems.workspaceId, principal.workspaceId),
    inGroup(inboxItems.conversationId),
    eq(inboxItems.recipientParticipantId, principal.participantId),
  );
  if (wait?.startAtLatest) {
    const [latest] = await tx
      .select({ cursor: inboxItems.inboxCursor })
      .from(inboxItems)
      .where(recipient)
      .orderBy(desc(inboxItems.inboxCursor))
      .limit(1);
    return {
      ok: true,
      value: { items: [], hasMore: false, nextCursor: latest?.cursor ?? 0n },
    };
  }

  const senderPrimaryConn = buildSenderPrimaryConnectionSubquery(
    tx,
    principal.workspaceId,
  );
  const rows = await tx
    .select({
      inboxCursor: inboxItems.inboxCursor,
      readAt: inboxItems.readAt,
      conversationKind: conversations.kind,
      channelSlug: channels.slug,
      channelName: channels.name,
      ...buildHydratedMessageColumns(senderPrimaryConn),
    })
    .from(inboxItems)
    .innerJoin(
      messages,
      and(
        eq(messages.workspaceId, inboxItems.workspaceId),
        eq(messages.conversationId, inboxItems.conversationId),
        eq(messages.id, inboxItems.messageId),
      ),
    )
    .innerJoin(
      conversations,
      and(
        eq(conversations.workspaceId, inboxItems.workspaceId),
        eq(conversations.id, inboxItems.conversationId),
      ),
    )
    .leftJoin(
      preference,
      and(
        ownPreference(principal),
        eq(
          preference.threadRootMessageId,
          sql`coalesce(${messages.threadRootMessageId}, ${messages.id})`,
        ),
      ),
    )
    .leftJoin(
      channels,
      and(
        eq(channels.workspaceId, inboxItems.workspaceId),
        eq(channels.conversationId, inboxItems.conversationId),
      ),
    )
    .leftJoin(participants, senderJoin)
    .leftJoin(senderPrimaryConn, buildSenderPrimaryJoin(senderPrimaryConn))
    .where(
      and(
        recipient,
        sql`(${preference.snoozedUntil} is not null and ${messages.sequence} <= ${preference.snoozedAtSequence}
          and ${activeSnooze} is not null) = ${query.snoozedOnly ?? false}`,
        sql`(${preference.following} is not false or ${messages.threadRootMessageId} is null or exists (
          select 1 from ${messageMentions}
           where ${messageMentions.workspaceId} = ${messages.workspaceId}
             and ${messageMentions.messageId} = ${messages.id}
             and ${messageMentions.mentionedParticipantId} = ${principal.participantId}
        ))`,
        matchesLabel(query.label, true),
        gt(inboxItems.inboxCursor, query.afterCursor),
        wait
          ? sql`${messages.senderParticipantId} <> ${principal.participantId}`
          : undefined,
        wait?.conversationId
          ? eq(inboxItems.conversationId, wait.conversationId)
          : undefined,
        wait?.threadRootMessageId
          ? or(
              eq(messages.id, wait.threadRootMessageId),
              eq(messages.threadRootMessageId, wait.threadRootMessageId),
            )
          : undefined,
        ...(query.unreadOnly ? [isNull(inboxItems.readAt)] : []),
      ),
    )
    .orderBy(asc(inboxItems.inboxCursor))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
  if (pageRows.length === 0) {
    const [expiry] = wait
      ? await tx
          .select({
            ms: sql<number>`ceil(extract(epoch from (${preference.snoozedUntil} - now())) * 1000)::float8`,
          })
          .from(preference)
          .where(
            and(
              ownPreference(principal),
              inGroup(preference.conversationId),
              sql`${preference.snoozedUntil} > now()`,
            ),
          )
          .orderBy(asc(preference.snoozedUntil))
          .limit(1)
      : [];
    return {
      ok: true,
      value: {
        items: [],
        hasMore: false,
        nextCursor: query.afterCursor,
        ...(expiry ? { recheckAfterMs: expiry.ms } : {}),
      },
    };
  }

  for (const row of pageRows) {
    if (!isSearchConversationKind(row.conversationKind)) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: `corrupt conversation kind ${row.conversationKind}`,
        },
      };
    }
  }

  const hydrated = await hydrateConversationMessagesInTx(
    tx,
    principal.workspaceId,
    pageRows,
  );
  if (!hydrated.ok) return hydrated;

  const byMessageId = new Map<string, ConversationMessageRecord>(
    hydrated.value.map((msg) => [msg.id, msg]),
  );

  const items: InboxItemRecord[] = [];
  for (const row of pageRows) {
    const message = byMessageId.get(row.id);
    if (
      message === undefined ||
      !isSearchConversationKind(row.conversationKind)
    ) {
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "missing hydrated inbox message",
        },
      };
    }
    items.push({
      inboxCursor: row.inboxCursor,
      readAt: row.readAt,
      conversationKind: row.conversationKind,
      channelSlug: row.channelSlug,
      channelName: row.channelName,
      message,
    });
  }

  const last = items[items.length - 1];
  return {
    ok: true,
    value: {
      items: Object.freeze(items),
      hasMore,
      nextCursor: last !== undefined ? last.inboxCursor : query.afterCursor,
    },
  };
}

export async function pollInbox(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: InboxPollQueryRecord,
): Promise<Result<InboxPollResultRecord, MessageQueryFailure | DbFailure>> {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => pollInboxInTx(tx, principal, query),
    MESSAGE_READ_SNAPSHOT,
  );
}

type ScheduleResult<A> = Promise<
  Result<A, MessageMutationFailure | StorageFailure>
>;
function scheduleFailure(
  outcome: unknown,
): Result<never, MessageMutationFailure | StorageFailure> {
  switch (outcome) {
    case "forbidden":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "You cannot schedule or cancel this message.",
        },
      };
    case "conflict":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason:
            "The scheduled message changed. Check your scheduled messages.",
        },
      };
    case "limit":
      return {
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "Cancel a pending message before scheduling another.",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "Check the time, thread and mentions.",
        },
      };
    default:
      return {
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "Invalid scheduled message result",
        },
      };
  }
}
export async function scheduleMessageInTx(
  tx: RlsTx,
  input: ScheduleMessage,
): ScheduleResult<ScheduleMessageResponse> {
  const mentions = normalizeMentionIds(input.mentionParticipantIds);
  const [row] =
    await tx.execute(sql`select outcome,scheduled_message_id,status,replayed from private.schedule_message_in_tx(
 ${input.conversationId}::uuid,${input.idempotencyKey}::text,${hashMessagePayload(input.blocks, input)}::text,
 ${JSON.stringify(input.blocks)}::jsonb,${input.threadRootMessageId ?? null}::uuid,${input.broadcastToChannel ?? false}::boolean,
 ${toPgUuidArrayLiteral(mentions)}::uuid[],${input.senderHarness ?? null}::text,${input.sendAt}::timestamptz,${input.receivedAt}::timestamptz)`);
  if (!isRecord(row) || row.outcome !== "ok")
    return scheduleFailure(row?.outcome);
  const receipt = {
    scheduledMessageId: row.scheduled_message_id,
    status: row.status,
    replayed: row.replayed,
  };
  return isScheduleReceipt(receipt)
    ? { ok: true, value: receipt }
    : scheduleFailure(null);
}
export async function cancelScheduledMessageInTx(
  tx: RlsTx,
  input: CancelScheduledMessageInput,
): ScheduleResult<CancelScheduledMessageResponse> {
  const [row] = await tx.execute(
    sql`select outcome from private.cancel_scheduled_message_in_tx(${input.scheduledMessageId}::uuid)`,
  );
  if (row?.outcome !== "ok") return scheduleFailure(row?.outcome);
  return {
    ok: true,
    value: {
      scheduledMessageId: input.scheduledMessageId,
      status: "cancelled",
    },
  };
}
export async function listScheduledMessagesInTx(
  tx: RlsTx,
  input: ListScheduledMessagesInput,
): ScheduleResult<ListScheduledMessagesResponse> {
  const status = input.status ?? "pending";
  const rows =
    await tx.execute(sql`select s.id,s.conversation_id,s.sender_participant_id,p.display_name,s.sender_harness,s.thread_root_message_id,
 s.broadcast_to_channel,to_jsonb(s.mention_participant_ids) mentions,s.blocks,s.send_at,s.status,s.sent_at,s.sent_message_id,
 s.held_pending_answer_id,s.held_at,s.cancelled_at,s.cancelled_by_participant_id,s.failure_reason,s.failed_at
 from public.scheduled_messages s join public.participants p on p.workspace_id=s.workspace_id and p.id=s.sender_participant_id
 where s.workspace_id=private.current_workspace_id()
 ${input.conversationId === undefined ? sql`` : sql`and s.conversation_id=${input.conversationId}::uuid`}
 ${status === "all" ? sql`` : sql`and s.status=${status}::text`}
 order by s.send_at,s.id limit ${input.limit ?? 50}`);
  const iso = (value: unknown) => {
    const date = parseOptionalDate(value);
    return date.ok ? date.value?.toISOString() : undefined;
  };
  const items = Array.from(rows, (row) => {
    const fields = {
      scheduledMessageId: row.id,
      conversationId: row.conversation_id,
      senderParticipantId: row.sender_participant_id,
      senderDisplayName: row.display_name,
      senderHarness: row.sender_harness,
      threadRootMessageId: row.thread_root_message_id,
      broadcastToChannel: row.broadcast_to_channel,
      mentionParticipantIds: row.mentions,
      blocks: row.blocks,
      sendAt: iso(row.send_at),
      status: row.status,
    };
    switch (row.status) {
      case "sent":
        return {
          ...fields,
          sentMessageId: row.sent_message_id,
          sentAt: iso(row.sent_at),
        };
      case "held":
        return {
          ...fields,
          heldPendingAnswerId: row.held_pending_answer_id,
          heldAt: iso(row.held_at),
        };
      case "cancelled":
        return {
          ...fields,
          cancelledByParticipantId: row.cancelled_by_participant_id,
          cancelledAt: iso(row.cancelled_at),
        };
      case "failed":
        return {
          ...fields,
          failureReason: row.failure_reason,
          failedAt: iso(row.failed_at),
        };
      default:
        return fields;
    }
  });
  const result = { items };
  return isScheduledMessageList(result)
    ? { ok: true, value: result }
    : scheduleFailure(null);
}
