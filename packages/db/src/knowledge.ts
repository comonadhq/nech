import { mapQuotaError, type DbFailure } from "./billing";
import { mapWriteRefusal } from "./answer-waits";
import { mapPolicyBudgetError, type PolicyBudgetDbFailure } from "./governance";
import {
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseKnowledgeRequestId,
  parseKnowledgeResponseId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  parseWorkspaceId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeExpiryWorkerPrincipal,
  type KnowledgeRequestId,
  type KnowledgeResponseId,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { and, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { parseBigIntString } from "./messaging";
import {
  isDecidedAnswerStatus,
  type DecidedAnswerStatusRecord,
} from "./pending-answers";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import {
  artefacts,
  artefactVersions,
  knowledgeRequests,
  knowledgeResponses,
  messages,
  participants,
} from "./schema/workspaces";

export const DEFAULT_KNOWLEDGE_LIST_LIMIT = 50;
export const MAX_KNOWLEDGE_LIST_LIMIT = 100;
export const DEFAULT_DUE_KNOWLEDGE_LIMIT = 200;
export const MAX_DUE_KNOWLEDGE_LIMIT = 500;

export const KNOWLEDGE_STATUS_VALUES = [
  "open",
  "responded",
  "cancelled",
  "expired",
] as const;
export type KnowledgeStatusRecord = (typeof KNOWLEDGE_STATUS_VALUES)[number];

export const KNOWLEDGE_TERMINAL_STATUSES = [
  "responded",
  "cancelled",
  "expired",
] as const;

export const KNOWLEDGE_OUTCOME_VALUES = [
  "answered",
  "partial",
  "unknown",
  "restricted",
  "declined",
] as const;
export type KnowledgeOutcomeRecord = (typeof KNOWLEDGE_OUTCOME_VALUES)[number];

export type KnowledgePersistencePreferenceRecord =
  "none" | "thread" | "personal" | "shared";

export type KnowledgeExpiryTriggerRecord = "lazy" | "sweep";
export type KnowledgeListRoleRecord = "requester" | "recipient" | "any";
export type KnowledgeListStatusFilterRecord =
  KnowledgeStatusRecord | "terminal";

export type KnowledgeRedactionReasonRecord =
  "access_lost" | "deleted" | "revoked" | "quarantined";

export type KnowledgeSourceInputRecord =
  | { readonly kind: "message"; readonly messageId: string }
  | { readonly kind: "artefact_version"; readonly artefactVersionId: string }
  | { readonly kind: "url"; readonly url: string };

export type KnowledgeSourceViewRecord =
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "message";
      readonly messageId: MessageId;
      readonly conversationId: ConversationId;
      readonly senderParticipantId: ParticipantId;
      readonly postedAt: string;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "artefact_version";
      readonly artefactId: ArtefactId;
      readonly artefactVersionId: ArtefactVersionId;
      readonly versionNumber: number;
      readonly conversationId: ConversationId;
      readonly filename: string;
      readonly detectedMimeType: string;
      readonly sizeBytes: number;
      readonly sha256: string;
    }
  | {
      readonly index: number;
      readonly redacted: false;
      readonly kind: "url";
      readonly url: string;
      readonly verified: false;
    }
  | {
      readonly index: number;
      readonly redacted: true;
      readonly reason: KnowledgeRedactionReasonRecord;
    };

export interface KnowledgeRequestSummaryRecord {
  readonly id: KnowledgeRequestId;
  readonly conversationId: ConversationId;
  readonly requesterParticipantId: ParticipantId;
  readonly recipientParticipantId: ParticipantId;
  readonly question: string;
  readonly purpose: string;
  readonly domains: readonly string[];
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly persistencePreference: KnowledgePersistencePreferenceRecord;
  readonly status: KnowledgeStatusRecord;
  readonly expiryTrigger: KnowledgeExpiryTriggerRecord | null;
  readonly originMessageId: MessageId | null;
  readonly correlationId: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly terminalAt: Date | null;
  readonly responseOutcome: KnowledgeOutcomeRecord | null;
  readonly waitsForPerson: boolean;
}

export interface KnowledgeResponseRecord {
  readonly id: KnowledgeResponseId;
  readonly responderParticipantId: ParticipantId;
  readonly outcome: KnowledgeOutcomeRecord;
  readonly answer: string | null;
  readonly note: string | null;
  readonly sources: readonly KnowledgeSourceViewRecord[];
  readonly uncertainties: readonly string[];
  readonly asOfAt: Date | null;
  readonly messageId: MessageId;
  readonly createdAt: Date;
  readonly personDecision: PersonDecisionRecord | null;
  readonly laterReplyMessageId: MessageId | null;
  readonly takesAnAnswer: boolean;
}

export interface PersonDecisionRecord {
  readonly decision: DecidedAnswerStatusRecord;
  readonly displayName: string | null;
}

export interface KnowledgeRequestDetailRecord {
  readonly request: KnowledgeRequestSummaryRecord;
  readonly response: KnowledgeResponseRecord | null;
}

export interface AskKnowledgeInputRecord {
  readonly conversationId: ConversationId;
  readonly recipientParticipantId: ParticipantId;
  readonly question: string;
  readonly purpose: string;
  readonly domains: readonly string[];
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly persistencePreference: KnowledgePersistencePreferenceRecord;
  readonly expiresInSeconds: number;
  readonly idempotencyKey: IdempotencyKey;
}

export interface AskedKnowledgeRecord {
  readonly request: KnowledgeRequestSummaryRecord;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly replayed: boolean;
}

export interface KnowledgeListCursorRecord {
  readonly createdAt: string;
  readonly id: KnowledgeRequestId;
}

export interface ListKnowledgeRequestsQueryRecord {
  readonly role: KnowledgeListRoleRecord;
  readonly status?: KnowledgeListStatusFilterRecord | undefined;
  readonly conversationId?: ConversationId | undefined;
  readonly cursor?: KnowledgeListCursorRecord | undefined;
  readonly limit: number;
}

export interface ListKnowledgeRequestsResultRecord {
  readonly requests: readonly KnowledgeRequestSummaryRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: KnowledgeListCursorRecord | null;
}

export interface AnswerKnowledgeInputRecord {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly outcome: KnowledgeOutcomeRecord;
  readonly answer: string | null;
  readonly note: string | null;
  readonly sources: readonly KnowledgeSourceInputRecord[];
  readonly uncertainties: readonly string[];
  readonly asOfAt: Date | null;
  readonly idempotencyKey: IdempotencyKey;
}

export interface AnsweredKnowledgeRecord {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly responseId: KnowledgeResponseId;
  readonly status: KnowledgeStatusRecord;
  readonly outcome: KnowledgeOutcomeRecord;
  readonly messageId: MessageId;
  readonly sequence: bigint;
  readonly outboxId: OutboxId | null;
  readonly asOfAt: Date | null;
  readonly createdAt: Date;
  readonly replayed: boolean;
  readonly personDecision: "changed" | "refused" | null;
  readonly tookPlaceOfReply?: true;
}

export interface WaitingAnswerRecord {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly outcome: KnowledgeOutcomeRecord;
  readonly asOfAt: Date | null;
  readonly createdAt: Date;
  readonly replayed: boolean;
  readonly tookPlaceOfReply?: true;
}

export interface CancelledKnowledgeRecord {
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly status: KnowledgeStatusRecord;
  readonly messageId: MessageId | null;
  readonly sequence: bigint | null;
  readonly outboxId: OutboxId | null;
  readonly terminalAt: Date;
  readonly replayed: boolean;
}

export type KnowledgeMutationFailure =
  | PolicyBudgetDbFailure
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "KnowledgeRequestUnavailable"; readonly reason: string }
  | { readonly _tag: "InvalidTransition"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string };

export type KnowledgeQueryFailure =
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "KnowledgeRequestUnavailable"; readonly reason: string };

export type AnswerKnowledgeTxOutcome =
  | {
      readonly _tag: "Answered";
      readonly value: AnsweredKnowledgeRecord;
    }
  | {
      readonly _tag: "WaitsForPerson";
      readonly value: WaitingAnswerRecord;
    }
  | {
      readonly _tag: "Expired";
      readonly knowledgeRequestId: KnowledgeRequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: KnowledgeMutationFailure;
    };

export type CancelKnowledgeTxOutcome =
  | {
      readonly _tag: "Cancelled";
      readonly value: CancelledKnowledgeRecord;
    }
  | {
      readonly _tag: "Expired";
      readonly knowledgeRequestId: KnowledgeRequestId;
      readonly reason: string;
    }
  | {
      readonly _tag: "Rejected";
      readonly error: KnowledgeMutationFailure;
    };

export interface DueKnowledgeRequestTarget {
  readonly workspaceId: WorkspaceId;
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly expiresAt: Date;
  readonly expiresAtCursor: string;
}

export interface ListDueKnowledgeRequestsOptions {
  readonly afterExpiresAt?: Date | string | undefined;
  readonly afterId?: KnowledgeRequestId | undefined;
  readonly limit?: number | undefined;
}

export type ExpireKnowledgeRequestResult =
  | { readonly kind: "expired" }
  | { readonly kind: "busy" }
  | { readonly kind: "not_due" }
  | { readonly kind: "already_terminal" }
  | { readonly kind: "forbidden" };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mapPgErrorToStorageFailure(error: unknown): StorageFailure {
  const quota = mapQuotaError(error);
  if (quota) return quota;
  const code = readPgErrorCode(error);
  if (code === "55P03") {
    return {
      _tag: "StorageUnavailable",
      reason: "knowledge lock timeout exceeded",
    };
  }
  if (code === "57014") {
    return {
      _tag: "StorageUnavailable",
      reason: "knowledge statement timeout exceeded",
    };
  }
  return { _tag: "StorageUnavailable", reason: errorMessage(error) };
}

function storageFailure(reason: string): {
  readonly ok: false;
  readonly error: StorageFailure;
} {
  return { ok: false, error: { _tag: "StorageUnavailable", reason } };
}

async function applyKnowledgeTxTimeouts(tx: RlsTx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
}

function isKnowledgeStatus(value: unknown): value is KnowledgeStatusRecord {
  return (
    value === "open" ||
    value === "responded" ||
    value === "cancelled" ||
    value === "expired"
  );
}

function isKnowledgeOutcome(value: unknown): value is KnowledgeOutcomeRecord {
  return (
    value === "answered" ||
    value === "partial" ||
    value === "unknown" ||
    value === "restricted" ||
    value === "declined"
  );
}

function isPersistencePreference(
  value: unknown,
): value is KnowledgePersistencePreferenceRecord {
  return (
    value === "none" ||
    value === "thread" ||
    value === "personal" ||
    value === "shared"
  );
}

function isExpiryTrigger(
  value: unknown,
): value is KnowledgeExpiryTriggerRecord {
  return value === "lazy" || value === "sweep";
}

function parseRequiredDate(
  value: unknown,
  label: string,
): Result<Date, string> {
  const parsed = parseOptionalDate(value);
  if (!parsed.ok || parsed.value === null) {
    return { ok: false, error: `missing or invalid ${label}` };
  }
  return { ok: true, value: parsed.value };
}

function parseOptionalId<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
  label: string,
): Result<T | null, string> {
  if (value === null || value === undefined) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `invalid ${label}` };
  }
  return parser(value);
}

function parseRequiredId<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
  label: string,
): Result<T, string> {
  if (typeof value !== "string") {
    return { ok: false, error: `missing ${label}` };
  }
  return parser(value);
}

function parsePgTextArray(value: unknown): Result<readonly string[], string> {
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") {
        return { ok: false, error: "non-string element in text array" };
      }
      items.push(item);
    }
    return { ok: true, value: items };
  }
  if (
    typeof value === "string" &&
    value.startsWith("{") &&
    value.endsWith("}")
  ) {
    const inner = value.slice(1, -1);
    if (inner.length === 0) return { ok: true, value: [] };
    const items: string[] = [];
    let current = "";
    let inQuotes = false;
    let escaped = false;
    for (let idx = 0; idx < inner.length; idx += 1) {
      const ch = inner[idx];
      if (ch === undefined) break;
      if (escaped) {
        current += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === "," && !inQuotes) {
        items.push(current);
        current = "";
        continue;
      }
      current += ch;
    }
    items.push(current);
    return { ok: true, value: items };
  }
  return { ok: false, error: "invalid text array column" };
}

function toPgTextArrayLiteral(items: readonly string[]): string {
  return `{${items.map((item) => `"${item.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

function parseRawStoredSources(
  value: unknown,
): Result<readonly KnowledgeSourceInputRecord[], string> {
  let raw: unknown = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: "corrupt knowledge response sources json" };
    }
  }
  if (!Array.isArray(raw)) {
    return { ok: false, error: "knowledge response sources must be an array" };
  }
  const parsed: KnowledgeSourceInputRecord[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.kind !== "string") {
      return { ok: false, error: "corrupt knowledge source entry" };
    }
    if (item.kind === "message") {
      if (
        typeof item.messageId !== "string" ||
        !UUID_PATTERN.test(item.messageId)
      ) {
        return { ok: false, error: "corrupt message source entry" };
      }
      parsed.push({ kind: "message", messageId: item.messageId.toLowerCase() });
      continue;
    }
    if (item.kind === "artefact_version") {
      if (
        typeof item.artefactVersionId !== "string" ||
        !UUID_PATTERN.test(item.artefactVersionId)
      ) {
        return { ok: false, error: "corrupt artefact_version source entry" };
      }
      parsed.push({
        kind: "artefact_version",
        artefactVersionId: item.artefactVersionId.toLowerCase(),
      });
      continue;
    }
    if (item.kind === "url") {
      if (typeof item.url !== "string" || item.url.length === 0) {
        return { ok: false, error: "corrupt url source entry" };
      }
      parsed.push({ kind: "url", url: item.url });
      continue;
    }
    return { ok: false, error: "unsupported knowledge source kind" };
  }
  return { ok: true, value: parsed };
}

function parseKnowledgeSummaryFromRow(row: {
  readonly id: unknown;
  readonly conversationId: unknown;
  readonly requesterParticipantId: unknown;
  readonly recipientParticipantId: unknown;
  readonly question: unknown;
  readonly purpose: unknown;
  readonly domains: unknown;
  readonly sourcesRequested: unknown;
  readonly followUpAllowed: unknown;
  readonly persistencePreference: unknown;
  readonly status: unknown;
  readonly expiryTrigger: unknown;
  readonly originMessageId: unknown;
  readonly correlationId: unknown;
  readonly expiresAt: unknown;
  readonly createdAt: unknown;
  readonly updatedAt: unknown;
  readonly terminalAt: unknown;
  readonly responseOutcome: unknown;
  readonly waitingForPersonSince: unknown;
  readonly replyPostedAt?: unknown;
}): Result<KnowledgeRequestSummaryRecord, string> {
  const id = parseRequiredId(
    row.id,
    parseKnowledgeRequestId,
    "knowledgeRequestId",
  );
  const conversationId = parseRequiredId(
    row.conversationId,
    parseConversationId,
    "conversationId",
  );
  const requesterParticipantId = parseRequiredId(
    row.requesterParticipantId,
    parseParticipantId,
    "requesterParticipantId",
  );
  const recipientParticipantId = parseRequiredId(
    row.recipientParticipantId,
    parseParticipantId,
    "recipientParticipantId",
  );
  const domains = parsePgTextArray(row.domains);
  const originMessageId = parseOptionalId(
    row.originMessageId,
    parseMessageId,
    "originMessageId",
  );
  const expiresAt = parseRequiredDate(row.expiresAt, "expiresAt");
  const createdAt = parseRequiredDate(row.createdAt, "createdAt");
  const updatedAt = parseRequiredDate(row.updatedAt, "updatedAt");
  const terminalAt = parseOptionalDate(row.terminalAt);
  const repliedAt = parseOptionalDate(row.replyPostedAt ?? null);

  if (
    !id.ok ||
    !conversationId.ok ||
    !repliedAt.ok ||
    !requesterParticipantId.ok ||
    !recipientParticipantId.ok ||
    typeof row.question !== "string" ||
    typeof row.purpose !== "string" ||
    !domains.ok ||
    typeof row.sourcesRequested !== "boolean" ||
    typeof row.followUpAllowed !== "boolean" ||
    !isPersistencePreference(row.persistencePreference) ||
    !isKnowledgeStatus(row.status) ||
    (row.expiryTrigger !== null && !isExpiryTrigger(row.expiryTrigger)) ||
    !originMessageId.ok ||
    typeof row.correlationId !== "string" ||
    !UUID_PATTERN.test(row.correlationId) ||
    !expiresAt.ok ||
    !createdAt.ok ||
    !updatedAt.ok ||
    !terminalAt.ok ||
    (row.responseOutcome !== null && !isKnowledgeOutcome(row.responseOutcome))
  ) {
    return { ok: false, error: "corrupt knowledge_requests summary row" };
  }

  return {
    ok: true,
    value: {
      id: id.value,
      conversationId: conversationId.value,
      requesterParticipantId: requesterParticipantId.value,
      recipientParticipantId: recipientParticipantId.value,
      question: row.question,
      purpose: row.purpose,
      domains: domains.value,
      sourcesRequested: row.sourcesRequested,
      followUpAllowed: row.followUpAllowed,
      persistencePreference: row.persistencePreference,
      status: row.status,
      expiryTrigger: row.expiryTrigger,
      originMessageId: originMessageId.value,
      correlationId: row.correlationId,
      expiresAt: expiresAt.value,
      createdAt: createdAt.value,
      updatedAt: updatedAt.value,
      terminalAt: terminalAt.value,
      responseOutcome: row.responseOutcome,
      waitsForPerson:
        row.status === "open" && row.waitingForPersonSince !== null,
      ...(repliedAt.value === null
        ? {}
        : {
            status: "responded",
            responseOutcome: "answered",
            expiryTrigger: null,
            terminalAt: repliedAt.value,
            waitsForPerson: false,
          }),
    },
  };
}

const replyOfQuestion = sql`lateral private.find_reply_to_question(
  ${knowledgeRequests.conversationId},
  case when ${knowledgeRequests.status} in ('open', 'expired') and ${knowledgeResponses.id} is null
    then ${knowledgeRequests.originMessageId} end,
  ${knowledgeRequests.requesterParticipantId},
  ${knowledgeRequests.recipientParticipantId},
  least(${knowledgeRequests.expiresAt}, ${knowledgeRequests.terminalAt})) as reply`;

const questionColumns = {
  id: knowledgeRequests.id,
  conversationId: knowledgeRequests.conversationId,
  requesterParticipantId: knowledgeRequests.requesterParticipantId,
  recipientParticipantId: knowledgeRequests.recipientParticipantId,
  question: knowledgeRequests.question,
  purpose: knowledgeRequests.purpose,
  domains: knowledgeRequests.domains,
  sourcesRequested: knowledgeRequests.sourcesRequested,
  followUpAllowed: knowledgeRequests.followUpAllowed,
  persistencePreference: knowledgeRequests.persistencePreference,
  status: knowledgeRequests.status,
  expiryTrigger: knowledgeRequests.expiryTrigger,
  originMessageId: knowledgeRequests.originMessageId,
  correlationId: knowledgeRequests.correlationId,
  expiresAt: knowledgeRequests.expiresAt,
  createdAt: knowledgeRequests.createdAt,
  updatedAt: knowledgeRequests.updatedAt,
  terminalAt: knowledgeRequests.terminalAt,
  waitingForPersonSince: knowledgeRequests.waitingForPersonSince,
};

const replyColumns = {
  replyMessageId: sql<unknown>`reply.message_id`,
  replyText: sql<unknown>`reply.text`,
  replyPostedAt: sql<unknown>`reply.posted_at`,
  laterReplyMessageId: sql<unknown>`reply.later_message_id`,
};

type StatusFilter = KnowledgeStatusRecord | "terminal";

function whereStoredStatus(status: StatusFilter): SQL | undefined {
  switch (status) {
    case "open":
    case "expired":
    case "cancelled":
      return eq(knowledgeRequests.status, status);
    case "responded":
      return ne(knowledgeRequests.status, "cancelled");
    case "terminal":
      return undefined;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

function whereReplied(status: StatusFilter): SQL | undefined {
  switch (status) {
    case "open":
    case "expired":
      return sql`reply.message_id is null`;
    case "responded":
      return sql`(${knowledgeRequests.status} = 'responded' or reply.message_id is not null)`;
    case "terminal":
      return sql`(${knowledgeRequests.status} <> 'open' or reply.message_id is not null)`;
    case "cancelled":
      return undefined;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

async function findLaterReplyInTx(
  tx: RlsTx,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<Result<MessageId | null, StorageFailure>> {
  const [row] = await tx.execute(sql`
    select later.id::text as id
      from public.knowledge_requests kr
      join public.knowledge_responses r
        on r.workspace_id = kr.workspace_id and r.knowledge_request_id = kr.id
      join public.messages answer
        on answer.workspace_id = r.workspace_id and answer.id = r.message_id
      join public.messages later
        on later.workspace_id = kr.workspace_id
       and later.conversation_id = kr.conversation_id
       and later.thread_root_message_id = kr.origin_message_id
       and later.sender_participant_id = r.responder_participant_id
       and later.sequence > answer.sequence
       and later.kind = 'message'
       and later.deleted_at is null
       and later.id <> all (private.share_notices_in_thread(kr.conversation_id, kr.origin_message_id))
     where kr.id = ${knowledgeRequestId}::uuid
       and private.came_as_reply(kr.id)
       and private.text_of_message(later.blocks) <> ''
     order by later.sequence desc
     limit 1`);
  if (row === undefined) return { ok: true, value: null };
  const id = parseMessageId(
    isRecord(row) && typeof row.id === "string" ? row.id : "",
  );
  return id.ok ? id : storageFailure("corrupt later reply");
}

async function resolveRedactedSourcesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
  canReadMessages: boolean,
  canReadArtefacts: boolean,
): Promise<Result<readonly KnowledgeSourceViewRecord[], StorageFailure>> {
  const idArrayLiteral = `{${knowledgeRequestId}}`;
  const rawSourceRows = await tx.execute(
    sql`select knowledge_request_id, sources
      from private.read_knowledge_response_sources_in_tx(${idArrayLiteral}::uuid[])`,
  );
  const firstRaw = rawSourceRows[0];
  if (firstRaw === undefined) {
    return { ok: true, value: [] };
  }
  if (!isRecord(firstRaw)) {
    return storageFailure(
      "corrupt read_knowledge_response_sources_in_tx response",
    );
  }
  const parsedRawSources = parseRawStoredSources(firstRaw.sources);
  if (!parsedRawSources.ok) {
    return storageFailure(parsedRawSources.error);
  }
  const rawSources = parsedRawSources.value;
  if (rawSources.length === 0) {
    return { ok: true, value: [] };
  }

  const citedMessageIds: string[] = [];
  const citedArtefactVersionIds: string[] = [];
  for (const src of rawSources) {
    if (src.kind === "message" && canReadMessages) {
      citedMessageIds.push(src.messageId);
    } else if (src.kind === "artefact_version" && canReadArtefacts) {
      citedArtefactVersionIds.push(src.artefactVersionId);
    }
  }

  const messageById = new Map<
    string,
    {
      readonly id: string;
      readonly conversationId: string;
      readonly senderParticipantId: string;
      readonly postedAt: Date;
      readonly deletedAt: Date | null;
    }
  >();
  if (citedMessageIds.length > 0) {
    const uniqueMsgIds = [...new Set(citedMessageIds)];
    const msgRows = await tx
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        senderParticipantId: messages.senderParticipantId,
        postedAt: messages.postedAt,
        deletedAt: messages.deletedAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.workspaceId, principal.workspaceId),
          inArray(messages.id, uniqueMsgIds),
        ),
      );
    for (const m of msgRows) {
      messageById.set(m.id.toLowerCase(), m);
    }
  }

  const artefactByVersionId = new Map<
    string,
    {
      readonly versionId: string;
      readonly artefactId: string;
      readonly conversationId: string;
      readonly versionNumber: number;
      readonly filename: string;
      readonly detectedMimeType: string;
      readonly sizeBytes: number;
      readonly sha256: string;
      readonly scanStatus: string;
      readonly artefactRevokedAt: Date | null;
      readonly versionRevokedAt: Date | null;
    }
  >();
  if (citedArtefactVersionIds.length > 0) {
    const uniqueAvIds = [...new Set(citedArtefactVersionIds)];
    const avRows = await tx
      .select({
        versionId: artefactVersions.id,
        artefactId: artefactVersions.artefactId,
        conversationId: artefacts.conversationId,
        versionNumber: artefactVersions.versionNumber,
        filename: artefactVersions.filename,
        detectedMimeType: artefactVersions.detectedMimeType,
        sizeBytes: artefactVersions.sizeBytes,
        sha256: artefactVersions.sha256,
        scanStatus: artefactVersions.scanStatus,
        artefactRevokedAt: artefacts.revokedAt,
        versionRevokedAt: artefactVersions.revokedAt,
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
          eq(artefactVersions.workspaceId, principal.workspaceId),
          inArray(artefactVersions.id, uniqueAvIds),
        ),
      );
    for (const av of avRows) {
      const sizeBytes = Number(av.sizeBytes);
      if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1) {
        return storageFailure("cited artefact version size_bytes out of range");
      }
      artefactByVersionId.set(av.versionId.toLowerCase(), {
        ...av,
        sizeBytes,
      });
    }
  }

  const views: KnowledgeSourceViewRecord[] = [];
  for (let index = 0; index < rawSources.length; index += 1) {
    const src = rawSources[index];
    if (src === undefined) continue;
    switch (src.kind) {
      case "url":
        views.push({
          index,
          redacted: false,
          kind: "url",
          url: src.url,
          verified: false,
        });
        break;
      case "message": {
        if (!canReadMessages) {
          views.push({ index, redacted: true, reason: "access_lost" });
          break;
        }
        const msg = messageById.get(src.messageId);
        if (msg === undefined) {
          views.push({ index, redacted: true, reason: "access_lost" });
          break;
        }
        if (msg.deletedAt !== null) {
          views.push({ index, redacted: true, reason: "deleted" });
          break;
        }
        const parsedMsgId = parseMessageId(msg.id);
        const parsedConvId = parseConversationId(msg.conversationId);
        const parsedSenderId = parseParticipantId(msg.senderParticipantId);
        if (!parsedMsgId.ok || !parsedConvId.ok || !parsedSenderId.ok) {
          return storageFailure("corrupt cited message identifiers");
        }
        views.push({
          index,
          redacted: false,
          kind: "message",
          messageId: parsedMsgId.value,
          conversationId: parsedConvId.value,
          senderParticipantId: parsedSenderId.value,
          postedAt: msg.postedAt.toISOString(),
        });
        break;
      }
      case "artefact_version": {
        if (!canReadArtefacts) {
          views.push({ index, redacted: true, reason: "access_lost" });
          break;
        }
        const av = artefactByVersionId.get(src.artefactVersionId);
        if (av === undefined) {
          views.push({ index, redacted: true, reason: "access_lost" });
          break;
        }
        if (av.artefactRevokedAt !== null || av.versionRevokedAt !== null) {
          views.push({ index, redacted: true, reason: "revoked" });
          break;
        }
        if (av.scanStatus !== "clean") {
          views.push({ index, redacted: true, reason: "quarantined" });
          break;
        }
        const parsedArtId = parseArtefactId(av.artefactId);
        const parsedVerId = parseArtefactVersionId(av.versionId);
        const parsedConvId = parseConversationId(av.conversationId);
        if (!parsedArtId.ok || !parsedVerId.ok || !parsedConvId.ok) {
          return storageFailure("corrupt cited artefact identifiers");
        }
        views.push({
          index,
          redacted: false,
          kind: "artefact_version",
          artefactId: parsedArtId.value,
          artefactVersionId: parsedVerId.value,
          versionNumber: av.versionNumber,
          conversationId: parsedConvId.value,
          filename: av.filename,
          detectedMimeType: av.detectedMimeType,
          sizeBytes: av.sizeBytes,
          sha256: av.sha256,
        });
        break;
      }
      default: {
        const unhandled: never = src;
        return unhandled;
      }
    }
  }

  return { ok: true, value: Object.freeze(views) };
}

export async function askKnowledgeInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AskKnowledgeInputRecord,
): Promise<
  Result<AskedKnowledgeRecord, KnowledgeMutationFailure | StorageFailure>
> {
  if (!principal.scopes.includes("knowledge:write")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:write scope" },
    };
  }

  const domainsLiteral = toPgTextArrayLiteral(input.domains);

  let rows: Iterable<unknown>;
  try {
    await applyKnowledgeTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          knowledge_request_id,
          origin_message_id,
          sequence::text as sequence,
          outbox_id,
          inbox_count,
          status,
          correlation_id,
          expires_at,
          created_at,
          updated_at,
          terminal_at,
          replayed
        from private.ask_knowledge_in_tx(
          ${input.conversationId}::uuid,
          ${input.recipientParticipantId}::uuid,
          ${input.question}::text,
          ${input.purpose}::text,
          ${domainsLiteral}::text[],
          ${input.sourcesRequested}::boolean,
          ${input.followUpAllowed}::boolean,
          ${input.persistencePreference}::text,
          ${input.expiresInSeconds}::integer,
          ${input.idempotencyKey}::text
        )`,
    );
  } catch (error) {
    return {
      ok: false,
      error:
        mapWriteRefusal(error, "step") ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt ask_knowledge_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:write scope" },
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
    case "forbidden_actor":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "external contacts cannot ask knowledge requests",
        },
      };
    case "forbidden_membership":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "participant is not an active conversation member",
        },
      };
    case "conversation_archived":
      return {
        ok: false,
        error: { _tag: "Conflict", reason: "conversation is archived" },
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
          reason: "idempotency key reused with different payload",
        },
      };
    case "invalid_recipient":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason:
            "recipient must be an active non-external conversation member other than the requester",
        },
      };
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid knowledge request payload",
        },
      };
    default:
      return storageFailure(
        `unexpected ask_knowledge_in_tx outcome "${row.outcome}"`,
      );
  }

  const kreqId = parseRequiredId(
    row.knowledge_request_id,
    parseKnowledgeRequestId,
    "knowledgeRequestId",
  );
  const messageId = parseRequiredId(
    row.origin_message_id,
    parseMessageId,
    "originMessageId",
  );
  const sequence = parseBigIntString(row.sequence);
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");
  if (
    !kreqId.ok ||
    !messageId.ok ||
    !sequence.ok ||
    !outboxId.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt ask_knowledge_in_tx receipt");
  }

  const liveSummary = await loadKnowledgeSummaryByIdInTx(
    tx,
    principal.workspaceId,
    kreqId.value,
  );
  if (!liveSummary.ok) return liveSummary;
  if (liveSummary.value === null) {
    const fallback = parseKnowledgeSummaryFromRow({
      id: row.knowledge_request_id,
      conversationId: input.conversationId,
      requesterParticipantId: principal.participantId,
      recipientParticipantId: input.recipientParticipantId,
      question: input.question,
      purpose: input.purpose,
      domains: input.domains,
      sourcesRequested: input.sourcesRequested,
      followUpAllowed: input.followUpAllowed,
      persistencePreference: input.persistencePreference,
      status: row.status,
      expiryTrigger: null,
      originMessageId: row.origin_message_id,
      correlationId: row.correlation_id,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      terminalAt: row.terminal_at,
      responseOutcome: null,
      waitingForPersonSince: null,
    });
    if (!fallback.ok) return storageFailure(fallback.error);
    return {
      ok: true,
      value: {
        request: fallback.value,
        messageId: messageId.value,
        sequence: sequence.value,
        outboxId: outboxId.value,
        replayed: row.replayed,
      },
    };
  }

  return {
    ok: true,
    value: {
      request: liveSummary.value.summary,
      messageId: messageId.value,
      sequence: sequence.value,
      outboxId: outboxId.value,
      replayed: row.replayed,
    },
  };
}

export async function askKnowledge(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: AskKnowledgeInputRecord,
): Promise<Result<AskedKnowledgeRecord, KnowledgeMutationFailure | DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    askKnowledgeInTx(tx, principal, input),
  );
}

interface QuestionReply {
  readonly messageId: MessageId;
  readonly text: string;
  readonly postedAt: Date;
  readonly laterMessageId: MessageId | null;
  readonly takesAnAnswer: boolean;
}

function parseQuestionReply(row: {
  readonly replyMessageId: unknown;
  readonly replyText: unknown;
  readonly replyPostedAt: unknown;
  readonly laterReplyMessageId: unknown;
  readonly status: string;
  readonly waitingForPersonSince: unknown;
}): Result<QuestionReply | null, StorageFailure> {
  if (row.replyMessageId === null) return { ok: true, value: null };
  const messageId = parseRequiredId(
    row.replyMessageId,
    parseMessageId,
    "replyMessageId",
  );
  const postedAt = parseRequiredDate(row.replyPostedAt, "replyPostedAt");
  const laterMessageId = parseOptionalId(
    row.laterReplyMessageId,
    parseMessageId,
    "laterReplyMessageId",
  );
  return messageId.ok &&
    postedAt.ok &&
    laterMessageId.ok &&
    typeof row.replyText === "string"
    ? {
        ok: true,
        value: {
          messageId: messageId.value,
          text: row.replyText,
          postedAt: postedAt.value,
          laterMessageId: laterMessageId.value,
          takesAnAnswer:
            row.status === "open" && row.waitingForPersonSince === null,
        },
      }
    : storageFailure("corrupt reply of a question");
}

async function loadKnowledgeSummaryByIdInTx(
  tx: RlsTx,
  workspaceId: WorkspaceId,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<
  Result<
    {
      readonly summary: KnowledgeRequestSummaryRecord;
      readonly reply: QuestionReply | null;
    } | null,
    StorageFailure
  >
> {
  try {
    const rows = await tx
      .select({
        ...questionColumns,
        responseOutcome: knowledgeResponses.outcome,
        ...replyColumns,
      })
      .from(knowledgeRequests)
      .leftJoin(
        knowledgeResponses,
        and(
          eq(knowledgeResponses.workspaceId, knowledgeRequests.workspaceId),
          eq(knowledgeResponses.knowledgeRequestId, knowledgeRequests.id),
        ),
      )
      .leftJoin(replyOfQuestion, sql`true`)
      .where(
        and(
          eq(knowledgeRequests.workspaceId, workspaceId),
          eq(knowledgeRequests.id, knowledgeRequestId),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (row === undefined) {
      return { ok: true, value: null };
    }
    const parsed = parseKnowledgeSummaryFromRow({
      ...row,
      responseOutcome: row.responseOutcome ?? null,
    });
    if (!parsed.ok) return storageFailure(parsed.error);
    const reply = parseQuestionReply(row);
    if (!reply.ok) return reply;
    return {
      ok: true,
      value: { summary: parsed.value, reply: reply.value },
    };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function listKnowledgeRequestsInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  query: ListKnowledgeRequestsQueryRecord,
): Promise<
  Result<
    ListKnowledgeRequestsResultRecord,
    KnowledgeQueryFailure | StorageFailure
  >
> {
  if (!principal.scopes.includes("knowledge:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
    };
  }
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > MAX_KNOWLEDGE_LIST_LIMIT
  ) {
    return {
      ok: false,
      error: {
        _tag: "InvalidInput",
        reason: `limit must be between 1 and ${MAX_KNOWLEDGE_LIST_LIMIT}`,
      },
    };
  }

  try {
    await applyKnowledgeTxTimeouts(tx);
    const scopeRows = await tx.execute(
      sql`select
        private.is_active_principal() as active,
        private.has_scope('knowledge:read') as can_read`,
    );
    const status = scopeRows[0];
    if (!isRecord(status)) {
      return storageFailure("corrupt knowledge read access check");
    }
    if (status.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "principal is not active" },
      };
    }
    if (status.can_read !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
      };
    }

    const conditions: SQL[] = [
      eq(knowledgeRequests.workspaceId, principal.workspaceId),
    ];
    switch (query.role) {
      case "requester":
        conditions.push(
          eq(knowledgeRequests.requesterParticipantId, principal.participantId),
        );
        break;
      case "recipient":
        conditions.push(
          eq(knowledgeRequests.recipientParticipantId, principal.participantId),
        );
        break;
      case "any":
        break;
      default: {
        const unhandled: never = query.role;
        return unhandled;
      }
    }

    if (query.conversationId !== undefined) {
      conditions.push(
        eq(knowledgeRequests.conversationId, query.conversationId),
      );
    }

    if (query.status !== undefined) {
      const stored = whereStoredStatus(query.status);
      if (stored !== undefined) conditions.push(stored);
    }

    if (query.cursor !== undefined) {
      conditions.push(
        sql`(${knowledgeRequests.createdAt}, ${knowledgeRequests.id}) < (${query.cursor.createdAt}::timestamptz, ${query.cursor.id}::uuid)`,
      );
    }

    const newestFirst = [
      desc(knowledgeRequests.createdAt),
      desc(knowledgeRequests.id),
    ];
    const sortedBeforeReplies = tx
      .select({
        workspaceId: knowledgeRequests.workspaceId,
        ...questionColumns,
      })
      .from(knowledgeRequests)
      .where(and(...conditions))
      .orderBy(...newestFirst)
      .as("knowledge_requests");

    const rows = await tx
      .select({
        ...questionColumns,
        createdAtCursor: sql<string>`to_char(${knowledgeRequests.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        responseOutcome: knowledgeResponses.outcome,
        ...replyColumns,
      })
      .from(sortedBeforeReplies)
      .leftJoin(
        knowledgeResponses,
        and(
          eq(knowledgeResponses.workspaceId, knowledgeRequests.workspaceId),
          eq(knowledgeResponses.knowledgeRequestId, knowledgeRequests.id),
        ),
      )
      .leftJoin(replyOfQuestion, sql`true`)
      .where(
        query.status === undefined ? undefined : whereReplied(query.status),
      )
      .orderBy(...newestFirst)
      .limit(query.limit + 1);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const items: KnowledgeRequestSummaryRecord[] = [];
    let lastCreatedAtCursor: string | null = null;
    for (const row of pageRows) {
      const parsed = parseKnowledgeSummaryFromRow({
        ...row,
        responseOutcome: row.responseOutcome ?? null,
      });
      if (!parsed.ok) return storageFailure(parsed.error);
      items.push(parsed.value);
      lastCreatedAtCursor = row.createdAtCursor;
    }

    const last = items[items.length - 1];
    const nextCursor: KnowledgeListCursorRecord | null =
      hasMore && last !== undefined && lastCreatedAtCursor !== null
        ? { createdAt: lastCreatedAtCursor, id: last.id }
        : null;

    return {
      ok: true,
      value: {
        requests: Object.freeze(items),
        hasMore,
        nextCursor,
      },
    };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function listKnowledgeRequests(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListKnowledgeRequestsQueryRecord,
): Promise<
  Result<ListKnowledgeRequestsResultRecord, KnowledgeQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listKnowledgeRequestsInTx(tx, principal, query),
  );
}

async function loadKnowledgeDetailInternalInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
  canReadMessages: boolean,
  canReadArtefacts: boolean,
): Promise<Result<KnowledgeRequestDetailRecord | null, StorageFailure>> {
  const summaryRes = await loadKnowledgeSummaryByIdInTx(
    tx,
    principal.workspaceId,
    knowledgeRequestId,
  );
  if (!summaryRes.ok) return summaryRes;
  if (summaryRes.value === null) {
    return { ok: true, value: null };
  }
  const { summary, reply } = summaryRes.value;

  const respRows = await tx
    .select({
      id: knowledgeResponses.id,
      responderParticipantId: knowledgeResponses.responderParticipantId,
      outcome: knowledgeResponses.outcome,
      answer: knowledgeResponses.answer,
      note: knowledgeResponses.note,
      uncertainties: knowledgeResponses.uncertainties,
      asOfAt: knowledgeResponses.asOfAt,
      messageId: knowledgeResponses.messageId,
      createdAt: knowledgeResponses.createdAt,
      personDecision: knowledgeResponses.personDecision,
      deciderDisplayName: participants.displayName,
    })
    .from(knowledgeResponses)
    .leftJoin(
      participants,
      and(
        eq(participants.workspaceId, knowledgeResponses.workspaceId),
        eq(participants.id, knowledgeResponses.decidedByParticipantId),
      ),
    )
    .where(
      and(
        eq(knowledgeResponses.workspaceId, principal.workspaceId),
        eq(knowledgeResponses.knowledgeRequestId, knowledgeRequestId),
      ),
    )
    .limit(1);

  const respRow = respRows[0];
  if (respRow === undefined) {
    const id = parseKnowledgeResponseId(reply?.messageId ?? "");
    return {
      ok: true,
      value: {
        request: summary,
        response:
          reply === null || !id.ok
            ? null
            : {
                id: id.value,
                responderParticipantId: summary.recipientParticipantId,
                outcome: "answered",
                answer: reply.text,
                note: null,
                sources: [],
                uncertainties: [],
                asOfAt: reply.postedAt,
                messageId: reply.messageId,
                createdAt: reply.postedAt,
                personDecision: null,
                laterReplyMessageId: reply.laterMessageId,
                takesAnAnswer: reply.takesAnAnswer,
              },
      },
    };
  }

  const respId = parseRequiredId(
    respRow.id,
    parseKnowledgeResponseId,
    "knowledgeResponseId",
  );
  const responderId = parseRequiredId(
    respRow.responderParticipantId,
    parseParticipantId,
    "responderParticipantId",
  );
  const messageId = parseRequiredId(
    respRow.messageId,
    parseMessageId,
    "messageId",
  );
  const uncertainties = parsePgTextArray(respRow.uncertainties);
  const asOfAt = parseOptionalDate(respRow.asOfAt);
  const createdAt = parseRequiredDate(respRow.createdAt, "createdAt");
  if (
    !respId.ok ||
    !responderId.ok ||
    !messageId.ok ||
    !isKnowledgeOutcome(respRow.outcome) ||
    !uncertainties.ok ||
    !asOfAt.ok ||
    !createdAt.ok ||
    !(
      respRow.personDecision === null ||
      isDecidedAnswerStatus(respRow.personDecision)
    )
  ) {
    return storageFailure("corrupt knowledge_responses row");
  }

  const redactedSources = await resolveRedactedSourcesInTx(
    tx,
    principal,
    knowledgeRequestId,
    canReadMessages,
    canReadArtefacts,
  );
  if (!redactedSources.ok) return redactedSources;
  const laterReply = await findLaterReplyInTx(tx, knowledgeRequestId);
  if (!laterReply.ok) return laterReply;

  return {
    ok: true,
    value: {
      request: summary,
      response: {
        id: respId.value,
        responderParticipantId: responderId.value,
        outcome: respRow.outcome,
        answer: respRow.answer,
        note: respRow.note,
        sources: redactedSources.value,
        uncertainties: uncertainties.value,
        asOfAt: asOfAt.value,
        messageId: messageId.value,
        createdAt: createdAt.value,
        personDecision:
          respRow.personDecision === null
            ? null
            : {
                decision: respRow.personDecision,
                displayName: respRow.deciderDisplayName,
              },
        laterReplyMessageId: laterReply.value,
        takesAnAnswer: false,
      },
    },
  };
}

export async function getKnowledgeRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<
  Result<KnowledgeRequestDetailRecord, KnowledgeQueryFailure | StorageFailure>
> {
  if (!principal.scopes.includes("knowledge:read")) {
    return {
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
    };
  }

  try {
    await applyKnowledgeTxTimeouts(tx);
    const scopeRows = await tx.execute(
      sql`select
        private.is_active_principal() as active,
        private.has_scope('knowledge:read') as can_read,
        private.has_scope('messages:read') as can_read_messages,
        private.has_scope('artefacts:read') as can_read_artefacts`,
    );
    const status = scopeRows[0];
    if (!isRecord(status)) {
      return storageFailure("corrupt knowledge read access check");
    }
    if (status.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "principal is not active" },
      };
    }
    if (status.can_read !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
      };
    }

    const detailRes = await loadKnowledgeDetailInternalInTx(
      tx,
      principal,
      knowledgeRequestId,
      status.can_read_messages === true,
      status.can_read_artefacts === true,
    );
    if (!detailRes.ok) return detailRes;
    if (detailRes.value === null) {
      return {
        ok: false,
        error: {
          _tag: "KnowledgeRequestUnavailable",
          reason: "knowledge request not found or not accessible",
        },
      };
    }
    return { ok: true, value: detailRes.value };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function getKnowledgeRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<
  Result<KnowledgeRequestDetailRecord, KnowledgeQueryFailure | DbFailure>
> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getKnowledgeRequestInTx(tx, principal, knowledgeRequestId),
  );
}

function rejectedAnswer(
  error: KnowledgeMutationFailure,
): Result<AnswerKnowledgeTxOutcome, StorageFailure> {
  return { ok: true, value: { _tag: "Rejected", error } };
}

export async function answerKnowledgeRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  input: AnswerKnowledgeInputRecord,
): Promise<
  Result<AnswerKnowledgeTxOutcome, StorageFailure | PolicyBudgetDbFailure>
> {
  if (!principal.scopes.includes("knowledge:write")) {
    return rejectedAnswer({
      _tag: "Forbidden",
      reason: "missing knowledge:write scope",
    });
  }

  const sourcesJson = JSON.stringify(input.sources);
  const uncertaintiesLiteral = toPgTextArrayLiteral(input.uncertainties);
  const asOfAtIso = input.asOfAt === null ? null : input.asOfAt.toISOString();

  let rows: Iterable<unknown>;
  try {
    await applyKnowledgeTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          knowledge_request_id,
          response_id,
          response_outcome,
          message_id,
          sequence::text as sequence,
          outbox_id,
          inbox_count,
          as_of_at,
          created_at,
          replayed,
          current_status,
          invalid_source_index,
          private.did_replace_reply(${input.knowledgeRequestId}::uuid) as did_replace_reply
        from private.answer_or_replace_in_tx(
          ${input.knowledgeRequestId}::uuid,
          ${input.outcome}::text,
          ${input.answer}::text,
          ${input.note}::text,
          ${sourcesJson}::jsonb,
          ${uncertaintiesLiteral}::text[],
          ${asOfAtIso}::timestamptz,
          ${input.idempotencyKey}::text,
          false
        )`,
    );
  } catch (error) {
    return {
      ok: false,
      error: mapPolicyBudgetError(error) ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt answer_knowledge_request_in_tx response");
  }

  const replacement =
    row.did_replace_reply === true ? ({ tookPlaceOfReply: true } as const) : {};
  switch (row.outcome) {
    case "ok":
    case "person_changed":
    case "person_refused":
      break;
    case "waits_for_person": {
      const asOfAt = parseOptionalDate(row.as_of_at);
      const createdAt = parseRequiredDate(row.created_at, "created_at");
      if (
        !asOfAt.ok ||
        !createdAt.ok ||
        !isKnowledgeOutcome(row.response_outcome) ||
        typeof row.replayed !== "boolean"
      ) {
        return storageFailure("corrupt waiting answer receipt");
      }
      return {
        ok: true,
        value: {
          _tag: "WaitsForPerson",
          value: {
            knowledgeRequestId: input.knowledgeRequestId,
            outcome: row.response_outcome,
            asOfAt: asOfAt.value,
            createdAt: createdAt.value,
            replayed: row.replayed,
            ...replacement,
          },
        },
      };
    }
    case "answer_already_waits":
      return rejectedAnswer({
        _tag: "InvalidTransition",
        reason:
          "your first answer already waits for your person, so continue with other work",
      });
    case "answer_was_refused":
      return rejectedAnswer({
        _tag: "InvalidTransition",
        reason:
          "your person did not send this text, so do not send it again. Ask your person what to say",
      });
    case "knowledge_request_expired":
      return {
        ok: true,
        value: {
          _tag: "Expired",
          knowledgeRequestId: input.knowledgeRequestId,
          reason: "knowledge request has expired",
        },
      };
    case "forbidden_scope":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason: "missing required scope for knowledge answer or cited sources",
      });
    case "forbidden_credential":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason: "credential revoked or expired",
      });
    case "forbidden_connection":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason: "connection revoked",
      });
    case "forbidden_contact":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason: "external contact revoked",
      });
    case "forbidden_participant":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason: "participant revoked",
      });
    case "forbidden_actor":
      return rejectedAnswer({
        _tag: "Forbidden",
        reason:
          "only the designated recipient can answer this knowledge request",
      });
    case "knowledge_request_unavailable":
      return rejectedAnswer({
        _tag: "KnowledgeRequestUnavailable",
        reason: "knowledge request not found or not accessible",
      });
    case "idempotency_conflict":
      return rejectedAnswer({
        _tag: "IdempotencyConflict",
        reason: "idempotency key reused with different payload",
      });
    case "invalid_transition": {
      const statusLabel =
        typeof row.current_status === "string"
          ? ` (current status: ${row.current_status})`
          : "";
      return rejectedAnswer({
        _tag: "InvalidTransition",
        reason: `knowledge request can no longer be answered${statusLabel}`,
      });
    }
    case "conversation_archived":
      return rejectedAnswer({
        _tag: "Conflict",
        reason: "conversation is archived",
      });
    case "dm_peer_revoked":
      return rejectedAnswer({
        _tag: "ConversationUnavailable",
        reason: "direct message participant is revoked",
      });
    case "invalid_source": {
      const idx =
        typeof row.invalid_source_index === "number"
          ? ` at index ${row.invalid_source_index}`
          : "";
      return rejectedAnswer({
        _tag: "InvalidInput",
        reason: `cited source${idx} is missing, deleted, revoked, quarantined, or not readable by the responder`,
      });
    }
    case "invalid_input":
      return rejectedAnswer({
        _tag: "InvalidInput",
        reason: "invalid knowledge answer payload",
      });
    default:
      return storageFailure(
        `unexpected answer_knowledge_request_in_tx outcome "${row.outcome}"`,
      );
  }

  const parsedKrId = parseRequiredId(
    row.knowledge_request_id,
    parseKnowledgeRequestId,
    "knowledgeRequestId",
  );
  const messageId = parseRequiredId(
    row.message_id,
    parseMessageId,
    "messageId",
  );
  const sequence = parseBigIntString(row.sequence);
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");
  const respId = parseRequiredId(
    row.response_id,
    parseKnowledgeResponseId,
    "responseId",
  );
  const parsedAsOfAt = parseOptionalDate(row.as_of_at);
  const parsedCreatedAt = parseRequiredDate(row.created_at, "created_at");
  if (
    !parsedKrId.ok ||
    !messageId.ok ||
    !sequence.ok ||
    !outboxId.ok ||
    !respId.ok ||
    !isKnowledgeStatus(row.current_status) ||
    !isKnowledgeOutcome(row.response_outcome) ||
    !parsedAsOfAt.ok ||
    !parsedCreatedAt.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt answer_knowledge_request_in_tx receipt");
  }

  return {
    ok: true,
    value: {
      _tag: "Answered",
      value: {
        knowledgeRequestId: parsedKrId.value,
        responseId: respId.value,
        status: row.current_status,
        outcome: row.response_outcome,
        messageId: messageId.value,
        sequence: sequence.value,
        outboxId: outboxId.value,
        asOfAt: parsedAsOfAt.value,
        createdAt: parsedCreatedAt.value,
        replayed: row.replayed,
        personDecision:
          row.outcome === "person_changed"
            ? "changed"
            : row.outcome === "person_refused"
              ? "refused"
              : null,
        ...replacement,
      },
    },
  };
}

export async function answerKnowledgeRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: AnswerKnowledgeInputRecord,
): Promise<
  Result<
    Exclude<AnswerKnowledgeTxOutcome, { readonly _tag: "Rejected" }>,
    KnowledgeMutationFailure | DbFailure
  >
> {
  const txResult = await withRlsTransaction(rlsDb, principal, (tx) =>
    answerKnowledgeRequestInTx(tx, principal, input),
  );
  if (!txResult.ok) return txResult;
  if (txResult.value._tag === "Rejected") {
    return { ok: false, error: txResult.value.error };
  }
  return { ok: true, value: txResult.value };
}

function rejectedCancel(
  error: KnowledgeMutationFailure,
): Result<CancelKnowledgeTxOutcome, StorageFailure> {
  return { ok: true, value: { _tag: "Rejected", error } };
}

export async function cancelKnowledgeRequestInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<
  Result<CancelKnowledgeTxOutcome, StorageFailure | PolicyBudgetDbFailure>
> {
  if (!principal.scopes.includes("knowledge:write")) {
    return rejectedCancel({
      _tag: "Forbidden",
      reason: "missing knowledge:write scope",
    });
  }

  let rows: Iterable<unknown>;
  try {
    await applyKnowledgeTxTimeouts(tx);
    rows = await tx.execute(
      sql`select
          outcome,
          knowledge_request_id,
          status,
          message_id,
          sequence::text as sequence,
          outbox_id,
          inbox_count,
          terminal_at,
          replayed
        from private.cancel_knowledge_request_in_tx(${knowledgeRequestId}::uuid)`,
    );
  } catch (error) {
    return {
      ok: false,
      error: mapPolicyBudgetError(error) ?? mapPgErrorToStorageFailure(error),
    };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt cancel_knowledge_request_in_tx response");
  }

  switch (row.outcome) {
    case "ok":
      break;
    case "knowledge_request_expired":
      return {
        ok: true,
        value: {
          _tag: "Expired",
          knowledgeRequestId,
          reason: "knowledge request has expired",
        },
      };
    case "forbidden_scope":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "missing knowledge:write scope",
      });
    case "forbidden_credential":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "credential revoked or expired",
      });
    case "forbidden_connection":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "connection revoked",
      });
    case "forbidden_contact":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "external contact revoked",
      });
    case "forbidden_participant":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "participant revoked",
      });
    case "forbidden_actor":
      return rejectedCancel({
        _tag: "Forbidden",
        reason: "only the requester can cancel this knowledge request",
      });
    case "knowledge_request_unavailable":
      return rejectedCancel({
        _tag: "KnowledgeRequestUnavailable",
        reason: "knowledge request not found or not accessible",
      });
    case "invalid_transition":
      return rejectedCancel({
        _tag: "InvalidTransition",
        reason: "knowledge request is already terminal and cannot be cancelled",
      });
    case "conversation_archived":
      return rejectedCancel({
        _tag: "Conflict",
        reason: "conversation is archived",
      });
    case "invalid_input":
      return rejectedCancel({
        _tag: "InvalidInput",
        reason: "invalid cancel knowledge request payload",
      });
    default:
      return storageFailure(
        `unexpected cancel_knowledge_request_in_tx outcome "${row.outcome}"`,
      );
  }

  const parsedId = parseRequiredId(
    row.knowledge_request_id,
    parseKnowledgeRequestId,
    "knowledgeRequestId",
  );
  const messageId = parseOptionalId(
    row.message_id,
    parseMessageId,
    "messageId",
  );
  const sequence =
    row.sequence === null || row.sequence === undefined
      ? { ok: true as const, value: null }
      : parseBigIntString(row.sequence);
  const outboxId = parseOptionalId(row.outbox_id, parseOutboxId, "outboxId");
  const terminalAt = parseRequiredDate(row.terminal_at, "terminalAt");

  if (
    !parsedId.ok ||
    !isKnowledgeStatus(row.status) ||
    !messageId.ok ||
    !sequence.ok ||
    !outboxId.ok ||
    !terminalAt.ok ||
    typeof row.replayed !== "boolean"
  ) {
    return storageFailure("corrupt cancel_knowledge_request_in_tx receipt");
  }

  return {
    ok: true,
    value: {
      _tag: "Cancelled",
      value: {
        knowledgeRequestId: parsedId.value,
        status: row.status,
        messageId: messageId.value,
        sequence: sequence.value,
        outboxId: outboxId.value,
        terminalAt: terminalAt.value,
        replayed: row.replayed,
      },
    },
  };
}

export async function cancelKnowledgeRequest(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<
  Result<
    Exclude<CancelKnowledgeTxOutcome, { readonly _tag: "Rejected" }>,
    KnowledgeMutationFailure | DbFailure
  >
> {
  const txResult = await withRlsTransaction(rlsDb, principal, (tx) =>
    cancelKnowledgeRequestInTx(tx, principal, knowledgeRequestId),
  );
  if (!txResult.ok) return txResult;
  if (txResult.value._tag === "Rejected") {
    return { ok: false, error: txResult.value.error };
  }
  return { ok: true, value: txResult.value };
}

export async function listDueKnowledgeRequestsForWorker(
  rlsDb: RlsDb,
  options: ListDueKnowledgeRequestsOptions = {},
): Promise<Result<readonly DueKnowledgeRequestTarget[], StorageFailure>> {
  const limit = options.limit ?? DEFAULT_DUE_KNOWLEDGE_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_DUE_KNOWLEDGE_LIMIT
  ) {
    return storageFailure(
      `due knowledge requests limit must be between 1 and ${MAX_DUE_KNOWLEDGE_LIMIT}`,
    );
  }
  if (
    (options.afterExpiresAt === undefined) !==
    (options.afterId === undefined)
  ) {
    return storageFailure("afterExpiresAt and afterId must be paired");
  }
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return storageFailure("unrecognized database handle rejected at boundary");
  }

  const afterExpiresAtIso =
    options.afterExpiresAt === undefined
      ? null
      : typeof options.afterExpiresAt === "string"
        ? options.afterExpiresAt
        : options.afterExpiresAt.toISOString();
  const afterId = options.afterId ?? null;

  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          workspace_id,
          knowledge_request_id,
          expires_at,
          to_char(expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as expires_at_cursor
        from private.list_due_knowledge_requests_for_worker(
          ${afterExpiresAtIso}::timestamptz,
          ${afterId}::uuid,
          ${limit}::integer
        )`;
    });

    const targets: DueKnowledgeRequestTarget[] = [];
    for (const row of rows) {
      if (!isRecord(row)) {
        return storageFailure("malformed due knowledge request row");
      }
      const ws = parseRequiredId(
        row.workspace_id,
        parseWorkspaceId,
        "workspace_id",
      );
      const krId = parseRequiredId(
        row.knowledge_request_id,
        parseKnowledgeRequestId,
        "knowledge_request_id",
      );
      const expiresAt = parseRequiredDate(row.expires_at, "expires_at");
      const expiresAtCursor =
        typeof row.expires_at_cursor === "string"
          ? row.expires_at_cursor
          : null;
      if (!ws.ok || !krId.ok || !expiresAt.ok || expiresAtCursor === null) {
        return storageFailure("corrupt due knowledge request row");
      }
      targets.push({
        workspaceId: ws.value,
        knowledgeRequestId: krId.value,
        expiresAt: expiresAt.value,
        expiresAtCursor,
      });
    }
    return { ok: true, value: Object.freeze(targets) };
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }
}

export async function expireKnowledgeRequestInTx(
  tx: RlsTx,
  principal: KnowledgeExpiryWorkerPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<Result<ExpireKnowledgeRequestResult, StorageFailure>> {
  if (principal.knowledgeRequestId !== knowledgeRequestId) {
    return { ok: true, value: { kind: "forbidden" } };
  }

  let rows: Iterable<unknown>;
  try {
    await applyKnowledgeTxTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome from private.expire_knowledge_request_in_tx(${knowledgeRequestId}::uuid)`,
    );
  } catch (error) {
    return { ok: false, error: mapPgErrorToStorageFailure(error) };
  }

  const [row] = Array.from(rows);
  if (!isRecord(row) || typeof row.outcome !== "string") {
    return storageFailure("corrupt expire_knowledge_request_in_tx response");
  }

  switch (row.outcome) {
    case "expired":
      return { ok: true, value: { kind: "expired" } };
    case "busy":
      return { ok: true, value: { kind: "busy" } };
    case "not_due":
      return { ok: true, value: { kind: "not_due" } };
    case "already_terminal":
      return { ok: true, value: { kind: "already_terminal" } };
    case "forbidden":
      return { ok: true, value: { kind: "forbidden" } };
    default:
      return storageFailure(
        `unexpected expire_knowledge_request_in_tx outcome "${row.outcome}"`,
      );
  }
}

export async function expireKnowledgeRequest(
  rlsDb: RlsDb,
  principal: KnowledgeExpiryWorkerPrincipal,
  knowledgeRequestId: KnowledgeRequestId,
): Promise<Result<ExpireKnowledgeRequestResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    expireKnowledgeRequestInTx(tx, principal, knowledgeRequestId),
  );
}
