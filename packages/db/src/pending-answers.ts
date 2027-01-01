import {
  parseConversationId,
  parseKnowledgeRequestId,
  parseMessageId,
  parseOutboxId,
  parseParticipantId,
  type ConversationId,
  type IdempotencyKey,
  type KnowledgeRequestId,
  type MessageId,
  type OutboxId,
  type ParticipantId,
  type Result,
} from "@nech/auth";
import { isDataBlock, type DataBlockDto } from "@nech/contracts";
import { sql, type SQL } from "drizzle-orm";
import { mapQuotaError, type DbFailure } from "./billing";
import { mapPolicyBudgetError, type PolicyBudgetDbFailure } from "./governance";
import { toPgUuidArrayLiteral } from "./messaging";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";

export type ParticipantSideRecord = "mine" | "member" | "outside";
export type PendingAnswerDecisionRecord = "send" | "refuse";
export type AnswerAlwaysRecord = "chat" | "workspace";
export type AnswerBlockerRecord = "chat_archived" | "agent_left" | "asker_left";
export type DecidedAnswerStatusRecord = "sent" | "changed" | "refused";

export type PendingAnswerSourceRecord =
  | { readonly kind: "url"; readonly url: string }
  | {
      readonly kind: "message";
      readonly messageId: MessageId;
      readonly senderParticipantId: ParticipantId | null;
      readonly postedAt: Date | null;
      readonly quote: string | null;
      readonly isHiddenFromReaders: boolean;
    }
  | {
      readonly kind: "artefact_version";
      readonly artefactVersionId: string;
      readonly filename: string | null;
      readonly isHiddenFromReaders: boolean;
    };

export interface AnswerChatRecord {
  readonly conversationId: ConversationId;
  readonly kind: "public_channel" | "private_channel" | "dm" | "group_dm";
  readonly channelSlug: string | null;
  readonly channelName: string | null;
}

export interface PendingAnswerRecord {
  readonly id: string;
  readonly knowledgeRequestId: KnowledgeRequestId;
  readonly chat: AnswerChatRecord;
  readonly agentParticipantId: ParticipantId;
  readonly askerParticipantId: ParticipantId;
  readonly askerSide: ParticipantSideRecord;
  readonly question: string;
  readonly purpose: string;
  readonly askedAt: Date;
  readonly expiresAt: Date;
  readonly outcome: "answered" | "partial";
  readonly answer: string;
  readonly note: string | null;
  readonly uncertainties: readonly string[];
  readonly asOfAt: Date;
  readonly sources: readonly PendingAnswerSourceRecord[];
  readonly readerParticipantIds: readonly ParticipantId[];
  readonly mayPermitWorkspace: boolean;
  readonly blockedBy: AnswerBlockerRecord | null;
  readonly seenKey: string;
  readonly waitsSince: Date;
}

export interface DecidePendingAnswerRecord {
  readonly pendingAnswerId: string;
  readonly decision: PendingAnswerDecisionRecord;
  readonly answer: string | null;
  readonly always: AnswerAlwaysRecord | null;
  readonly seenKey: string;
  readonly idempotencyKey: IdempotencyKey;
}

export interface DecidedPendingAnswerRecord {
  readonly knowledgeRequestId: KnowledgeRequestId | null;
  readonly status: DecidedAnswerStatusRecord;
  readonly messageId: MessageId | null;
  readonly outboxId: OutboxId | null;
  readonly decidedAt: Date;
  readonly replayed: boolean;
}

export interface AnswerPermissionRecord {
  readonly id: string;
  readonly agentParticipantId: ParticipantId;
  readonly audience: "members" | "guest";
  readonly chat: AnswerChatRecord | null;
  readonly guestParticipantId: ParticipantId | null;
  readonly chatParticipantIds: readonly ParticipantId[];
  readonly chatParticipantCount: number;
  readonly grantedByParticipantId: ParticipantId;
  readonly grantedAt: Date;
}

export type PendingAnswerDbFailure =
  | DbFailure
  | PolicyBudgetDbFailure
  | {
      readonly _tag:
        | "Forbidden"
        | "InvalidInput"
        | "KnowledgeRequestUnavailable"
        | "InvalidTransition"
        | "IdempotencyConflict"
        | "Conflict";
      readonly reason: string;
    };

type DbResult<T> = Result<T, PendingAnswerDbFailure>;

export function isDecidedAnswerStatus(
  value: unknown,
): value is DecidedAnswerStatusRecord {
  return value === "sent" || value === "changed" || value === "refused";
}

function isBlockerOrNull(value: unknown): value is AnswerBlockerRecord | null {
  return (
    value === null ||
    value === "chat_archived" ||
    value === "agent_left" ||
    value === "asker_left"
  );
}

function corrupt(what: string): { ok: false; error: StorageFailure } {
  return {
    ok: false,
    error: { _tag: "StorageUnavailable", reason: `corrupt ${what} row` },
  };
}

function toFailure(error: unknown): {
  ok: false;
  error: PendingAnswerDbFailure;
} {
  const known = mapPolicyBudgetError(error) ?? mapQuotaError(error);
  return {
    ok: false,
    error: known ?? {
      _tag: "StorageUnavailable",
      reason: error instanceof Error ? error.message : String(error),
    },
  };
}

async function setTimeouts(tx: RlsTx): Promise<void> {
  await tx.execute(sql`set local lock_timeout = '2s'`);
  await tx.execute(sql`set local statement_timeout = '5s'`);
}

function readId<T>(
  value: unknown,
  parse: (raw: string) => Result<T, string>,
): T | undefined {
  if (typeof value !== "string") return undefined;
  const parsed = parse(value);
  return parsed.ok ? parsed.value : undefined;
}

function readDate(value: unknown): Date | undefined {
  const parsed = parseOptionalDate(value);
  return parsed.ok ? (parsed.value ?? undefined) : undefined;
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isTextList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function readChat(
  row: Readonly<Record<string, unknown>>,
): AnswerChatRecord | undefined {
  const conversationId = readId(row.conversation_id, parseConversationId);
  const kind = row.conversation_kind;
  if (
    conversationId === undefined ||
    !(
      kind === "public_channel" ||
      kind === "private_channel" ||
      kind === "dm" ||
      kind === "group_dm"
    ) ||
    !isTextOrNull(row.channel_slug) ||
    !isTextOrNull(row.channel_name)
  )
    return undefined;
  return {
    conversationId,
    kind,
    channelSlug: row.channel_slug,
    channelName: row.channel_name,
  };
}

function readSource(value: unknown): PendingAnswerSourceRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "url")
    return typeof value.url === "string"
      ? { kind: "url", url: value.url }
      : undefined;
  if (typeof value.isHiddenFromReaders !== "boolean") return undefined;
  if (value.kind === "artefact_version")
    return typeof value.artefactVersionId === "string" &&
      isTextOrNull(value.filename)
      ? {
          kind: "artefact_version",
          artefactVersionId: value.artefactVersionId,
          filename: value.filename,
          isHiddenFromReaders: value.isHiddenFromReaders,
        }
      : undefined;
  const messageId = readId(value.messageId, parseMessageId);
  if (
    value.kind !== "message" ||
    messageId === undefined ||
    !isTextOrNull(value.quote)
  )
    return undefined;
  return {
    kind: "message",
    messageId,
    senderParticipantId:
      readId(value.senderParticipantId, parseParticipantId) ?? null,
    postedAt: readDate(value.postedAt) ?? null,
    quote: value.quote,
    isHiddenFromReaders: value.isHiddenFromReaders,
  };
}

function readAll<T>(
  value: unknown,
  read: (item: unknown) => T | undefined,
): readonly T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: T[] = [];
  for (const raw of value) {
    const item = read(raw);
    if (item === undefined) return undefined;
    items.push(item);
  }
  return items;
}

function readPendingAnswer(row: unknown): PendingAnswerRecord | undefined {
  if (!isRecord(row)) return undefined;
  const knowledgeRequestId = readId(
    row.knowledge_request_id,
    parseKnowledgeRequestId,
  );
  const chat = readChat(row);
  const agentParticipantId = readId(
    row.agent_participant_id,
    parseParticipantId,
  );
  const askerParticipantId = readId(
    row.asker_participant_id,
    parseParticipantId,
  );
  const askedAt = readDate(row.asked_at);
  const expiresAt = readDate(row.expires_at);
  const asOfAt = readDate(row.as_of_at);
  const waitsSince = readDate(row.waits_since);
  const sources = readAll(row.sources, readSource);
  const readerParticipantIds = readAll(row.reader_participant_ids, (id) =>
    readId(id, parseParticipantId),
  );
  const { asker_side: askerSide, answer_outcome: outcome } = row;
  if (
    typeof row.pending_answer_id !== "string" ||
    knowledgeRequestId === undefined ||
    chat === undefined ||
    agentParticipantId === undefined ||
    askerParticipantId === undefined ||
    !(
      askerSide === "mine" ||
      askerSide === "member" ||
      askerSide === "outside"
    ) ||
    typeof row.question !== "string" ||
    typeof row.purpose !== "string" ||
    askedAt === undefined ||
    expiresAt === undefined ||
    !(outcome === "answered" || outcome === "partial") ||
    typeof row.answer !== "string" ||
    !isTextOrNull(row.note) ||
    !isTextList(row.uncertainties) ||
    asOfAt === undefined ||
    sources === undefined ||
    readerParticipantIds === undefined ||
    typeof row.may_permit_workspace !== "boolean" ||
    !isBlockerOrNull(row.blocked_by) ||
    typeof row.seen_key !== "string" ||
    waitsSince === undefined
  )
    return undefined;
  return {
    id: row.pending_answer_id,
    knowledgeRequestId,
    chat,
    agentParticipantId,
    askerParticipantId,
    askerSide,
    question: row.question,
    purpose: row.purpose,
    askedAt,
    expiresAt,
    outcome,
    answer: row.answer,
    note: row.note,
    uncertainties: row.uncertainties,
    asOfAt,
    sources,
    readerParticipantIds,
    mayPermitWorkspace: row.may_permit_workspace,
    blockedBy: row.blocked_by,
    seenKey: row.seen_key,
    waitsSince,
  };
}

export async function listPendingAnswersInTx(
  tx: RlsTx,
  limit: number,
): Promise<DbResult<readonly PendingAnswerRecord[]>> {
  let rows: Iterable<unknown>;
  try {
    await setTimeouts(tx);
    rows = await tx.execute(
      sql`select * from private.list_pending_answers_in_tx(${limit}::integer)`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const items = readAll(Array.from(rows), readPendingAnswer);
  return items === undefined
    ? corrupt("pending answer")
    : { ok: true, value: items };
}

export type MessageBlockerRecord = "file_gone" | "thread_gone";

function isMessageBlocker(value: unknown): value is MessageBlockerRecord {
  return value === "file_gone" || value === "thread_gone";
}

const HOLD_REASONS = [
  "answers",
  "thread",
  "mentions",
  "next",
  "question",
  "no_answer",
] as const;
export type HoldReasonRecord = (typeof HOLD_REASONS)[number];

function isHoldReason(value: unknown): value is HoldReasonRecord {
  return HOLD_REASONS.some((reason) => reason === value);
}

export interface PendingMessageRecord {
  readonly dataBlocks: readonly DataBlockDto[];
  readonly id: string;
  readonly chat: AnswerChatRecord;
  readonly agentParticipantId: ParticipantId;
  readonly askerParticipantId: ParticipantId;
  readonly askerSide: ParticipantSideRecord;
  readonly reason: HoldReasonRecord;
  readonly askerText: string | null;
  readonly askerTextAt: Date | null;
  readonly answer: string;
  readonly filenames: readonly string[];
  readonly expiresAt: Date;
  readonly newerTextAt: Date | null;
  readonly readerParticipantIds: readonly ParticipantId[];
  readonly mayPermitWorkspace: boolean;
  readonly blockedBy: AnswerBlockerRecord | MessageBlockerRecord | null;
  readonly seenKey: string;
  readonly waitsSince: Date;
}

function readPendingMessage(row: unknown): PendingMessageRecord | undefined {
  if (!isRecord(row)) return undefined;
  const chat = readChat(row);
  const agentParticipantId = readId(
    row.agent_participant_id,
    parseParticipantId,
  );
  const askerParticipantId = readId(
    row.asker_participant_id,
    parseParticipantId,
  );
  const expiresAt = readDate(row.expires_at);
  const waitsSince = readDate(row.waits_since);
  const readerParticipantIds = readAll(row.reader_participant_ids, (id) =>
    readId(id, parseParticipantId),
  );
  const { asker_side: askerSide } = row;
  if (
    typeof row.pending_answer_id !== "string" ||
    chat === undefined ||
    agentParticipantId === undefined ||
    askerParticipantId === undefined ||
    !(
      askerSide === "mine" ||
      askerSide === "member" ||
      askerSide === "outside"
    ) ||
    !isHoldReason(row.reply_reason) ||
    !isTextOrNull(row.asker_text) ||
    typeof row.answer !== "string" ||
    !Array.isArray(row.data_blocks) ||
    !row.data_blocks.every(isDataBlock) ||
    row.data_blocks.length > 8 ||
    !isTextList(row.filenames) ||
    expiresAt === undefined ||
    readerParticipantIds === undefined ||
    typeof row.may_permit_workspace !== "boolean" ||
    !(isBlockerOrNull(row.blocked_by) || isMessageBlocker(row.blocked_by)) ||
    typeof row.seen_key !== "string" ||
    waitsSince === undefined
  )
    return undefined;
  return {
    id: row.pending_answer_id,
    chat,
    agentParticipantId,
    askerParticipantId,
    askerSide,
    reason: row.reply_reason,
    askerText: row.asker_text,
    askerTextAt: readDate(row.asker_text_at) ?? null,
    answer: row.answer,
    dataBlocks: row.data_blocks,
    filenames: row.filenames,
    expiresAt,
    newerTextAt: readDate(row.newer_text_at) ?? null,
    readerParticipantIds,
    mayPermitWorkspace: row.may_permit_workspace,
    blockedBy: row.blocked_by,
    seenKey: row.seen_key,
    waitsSince,
  };
}

export interface HeldMessageExtrasRecord {
  readonly senderHarness: string | null;
  readonly mentionParticipantIds: readonly ParticipantId[];
  readonly mentionCount: number;
  readonly mentionParticipantIdsAfterChange: readonly ParticipantId[];
  readonly isAlsoInChannel: boolean;
}

function readHeldMessageExtras(
  row: unknown,
): readonly [string, HeldMessageExtrasRecord] | undefined {
  if (!isRecord(row)) return undefined;
  const readIds = (ids: unknown) =>
    readAll(ids, (id) => readId(id, parseParticipantId));
  const mentionParticipantIds = readIds(row.mention_participant_ids);
  const mentionParticipantIdsAfterChange = readIds(
    row.mention_participant_ids_after_change,
  );
  return typeof row.pending_answer_id !== "string" ||
    !isTextOrNull(row.sender_harness) ||
    mentionParticipantIds === undefined ||
    typeof row.mention_count !== "number" ||
    mentionParticipantIdsAfterChange === undefined ||
    typeof row.is_also_in_channel !== "boolean"
    ? undefined
    : [
        row.pending_answer_id,
        {
          senderHarness: row.sender_harness,
          mentionParticipantIds,
          mentionCount: row.mention_count,
          mentionParticipantIdsAfterChange,
          isAlsoInChannel: row.is_also_in_channel,
        },
      ];
}

export async function readHeldMessageExtrasInTx(
  tx: RlsTx,
  pendingAnswerIds: readonly string[],
): Promise<DbResult<ReadonlyMap<string, HeldMessageExtrasRecord>>> {
  if (pendingAnswerIds.length === 0) return { ok: true, value: new Map() };
  let rows: Iterable<unknown>;
  try {
    rows = await tx.execute(
      sql`select * from private.read_held_message_extras(${toPgUuidArrayLiteral(pendingAnswerIds)}::uuid[])`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const extras = readAll(Array.from(rows), readHeldMessageExtras);
  return extras === undefined
    ? corrupt("what goes out with a pending message")
    : { ok: true, value: new Map(extras) };
}

export interface TextAfterQuestionRecord {
  readonly writerParticipantId: ParticipantId;
  readonly messageId: MessageId;
  readonly threadRootMessageId: MessageId | null;
  readonly chat: AnswerChatRecord;
}

function readTextAfterQuestion(
  row: unknown,
): readonly [string, TextAfterQuestionRecord] | undefined {
  if (!isRecord(row)) return undefined;
  const writerParticipantId = readId(
    row.writer_participant_id,
    parseParticipantId,
  );
  const messageId = readId(row.message_id, parseMessageId);
  const threadRootMessageId =
    row.thread_root_message_id === null
      ? null
      : readId(row.thread_root_message_id, parseMessageId);
  const chat = readChat(row);
  return typeof row.pending_answer_id !== "string" ||
    writerParticipantId === undefined ||
    messageId === undefined ||
    threadRootMessageId === undefined ||
    chat === undefined
    ? undefined
    : [
        row.pending_answer_id,
        { writerParticipantId, messageId, threadRootMessageId, chat },
      ];
}

export async function findTextsAfterQuestionInTx(
  tx: RlsTx,
  pendingAnswerIds: readonly string[],
): Promise<DbResult<ReadonlyMap<string, TextAfterQuestionRecord>>> {
  if (pendingAnswerIds.length === 0) return { ok: true, value: new Map() };
  let rows: Iterable<unknown>;
  try {
    rows = await tx.execute(
      sql`select * from private.find_text_after_question(${toPgUuidArrayLiteral(pendingAnswerIds)}::uuid[])`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const texts = readAll(Array.from(rows), readTextAfterQuestion);
  return texts === undefined
    ? corrupt("the text after a question")
    : { ok: true, value: new Map(texts) };
}

export async function listPendingMessagesInTx(
  tx: RlsTx,
  limit: number,
): Promise<DbResult<readonly PendingMessageRecord[]>> {
  let rows: Iterable<unknown>;
  try {
    await setTimeouts(tx);
    rows = await tx.execute(
      sql`select * from private.list_pending_messages_with_blocks_in_tx(${limit}::integer)`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const items = readAll(Array.from(rows), readPendingMessage);
  return items === undefined
    ? corrupt("pending message")
    : { ok: true, value: items };
}

function refuse(
  _tag: Exclude<
    PendingAnswerDbFailure["_tag"],
    "StorageUnavailable" | "PolicyBudgetExceeded" | "QuotaExceeded"
  >,
  reason: string,
): { ok: false; error: PendingAnswerDbFailure } {
  return { ok: false, error: { _tag, reason } };
}

export async function endDuePendingMessagesForWorker(
  workerDb: RlsDb,
  limit: number,
): Promise<DbResult<number>> {
  const client = getInternalRlsClient(workerDb);
  if (client === undefined) return corrupt("database handle");
  try {
    const [row] = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return await tx`select private.end_due_pending_messages_for_worker(${limit}::integer) as ended`;
    });
    return isRecord(row) && typeof row.ended === "number"
      ? { ok: true, value: row.ended }
      : corrupt("count of ended messages");
  } catch (error) {
    return toFailure(error);
  }
}

function refuseDecision(outcome: unknown): {
  ok: false;
  error: PendingAnswerDbFailure;
} {
  switch (outcome) {
    case "forbidden":
      return refuse("Forbidden", "only a signed-in person can decide this");
    case "pending_answer_unavailable":
      return refuse(
        "KnowledgeRequestUnavailable",
        "waiting answer not found or not yours to decide",
      );
    case "invalid_input":
      return refuse("InvalidInput", "invalid decision for this answer");
    case "idempotency_conflict":
      return refuse(
        "IdempotencyConflict",
        "idempotency key reused with different payload",
      );
    case "already_decided":
      return refuse("InvalidTransition", "this answer already has a decision");
    case "question_ended":
      return refuse(
        "InvalidTransition",
        "the question ended before the decision",
      );
    case "agent_left":
      return refuse("Conflict", "the AI is no longer in this conversation");
    case "chat_archived":
      return refuse("Conflict", "the conversation is archived");
    case "asker_left":
      return refuse("Conflict", "the asker is no longer in this conversation");
    case "file_gone":
      return refuse("Conflict", "a file of this message is no longer here");
    case "thread_gone":
      return refuse("Conflict", "the first message of this thread is deleted");
    case "stale_view":
      return refuse(
        "Conflict",
        "the answer or its readers changed, so read it again",
      );
    default:
      return corrupt("decided answer");
  }
}

async function runDecisionInTx(
  tx: RlsTx,
  input: DecidePendingAnswerRecord,
  decide: SQL,
): Promise<DbResult<DecidedPendingAnswerRecord>> {
  const rows = Array.from(
    await tx.execute(
      sql`select outcome, knowledge_request_id, status, message_id,
          outbox_id, decided_at, replayed
        from ${decide}(
          ${input.pendingAnswerId}::uuid,
          ${input.decision}::text,
          ${input.answer}::text,
          ${input.always}::text,
          ${input.seenKey}::text,
          ${input.idempotencyKey}::text
        )`,
    ),
  );
  const [row] = rows;
  if (!isRecord(row)) return corrupt("decided answer");
  if (row.outcome !== "ok") return refuseDecision(row.outcome);
  const messageId = readId(row.message_id, parseMessageId) ?? null;
  const decidedAt = readDate(row.decided_at);
  const { status } = row;
  if (
    decidedAt === undefined ||
    !isDecidedAnswerStatus(status) ||
    (messageId === null && status !== "refused") ||
    typeof row.replayed !== "boolean"
  )
    return corrupt("decided answer");
  return {
    ok: true,
    value: {
      knowledgeRequestId:
        readId(row.knowledge_request_id, parseKnowledgeRequestId) ?? null,
      status,
      messageId,
      outboxId: readId(row.outbox_id, parseOutboxId) ?? null,
      decidedAt,
      replayed: row.replayed,
    },
  };
}

export async function decidePendingAnswerInTx(
  tx: RlsTx,
  input: DecidePendingAnswerRecord,
): Promise<DbResult<DecidedPendingAnswerRecord>> {
  try {
    await setTimeouts(tx);
    const answer = await runDecisionInTx(
      tx,
      input,
      sql`private.decide_pending_answer_in_tx`,
    );
    return answer.ok || answer.error._tag !== "KnowledgeRequestUnavailable"
      ? answer
      : await runDecisionInTx(
          tx,
          input,
          sql`private.decide_pending_message_in_tx`,
        );
  } catch (error) {
    return toFailure(error);
  }
}

export interface AnswerPartyRecord {
  readonly participantId: ParticipantId;
  readonly displayName: string;
  readonly kind: "human" | "agent" | "service" | "external_contact";
  readonly primaryProvider: string | null;
  readonly ownerDisplayName: string | null;
}

function readParty(row: unknown): AnswerPartyRecord | undefined {
  if (!isRecord(row)) return undefined;
  const participantId = readId(row.id, parseParticipantId);
  const { kind } = row;
  if (
    participantId === undefined ||
    typeof row.display_name !== "string" ||
    !(
      kind === "human" ||
      kind === "agent" ||
      kind === "service" ||
      kind === "external_contact"
    ) ||
    !isTextOrNull(row.provider) ||
    !isTextOrNull(row.owner_display_name)
  )
    return undefined;
  return {
    participantId,
    displayName: row.display_name,
    kind,
    primaryProvider: row.provider,
    ownerDisplayName: row.owner_display_name,
  };
}

export async function loadAnswerPartiesInTx(
  tx: RlsTx,
  participantIds: readonly ParticipantId[],
): Promise<DbResult<ReadonlyMap<ParticipantId, AnswerPartyRecord>>> {
  if (participantIds.length === 0) return { ok: true, value: new Map() };
  let rows: Iterable<unknown>;
  try {
    rows = await tx.execute(
      sql`select p.id, p.display_name, p.kind, owner.display_name as owner_display_name,
          case when p.kind in ('agent', 'service') then (
            select c.provider from public.connections c
             where c.workspace_id = p.workspace_id and c.participant_id = p.id
               and c.status = 'active' and c.revoked_at is null
             order by c.created_at desc, c.id desc limit 1
          ) end as provider
        from public.participants p
        left join public.participants owner
          on owner.workspace_id = p.workspace_id and owner.id = p.owner_participant_id
       where p.id = any(${toPgUuidArrayLiteral([...new Set(participantIds)])}::uuid[])`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const parties = readAll(Array.from(rows), readParty);
  return parties === undefined
    ? corrupt("answer party")
    : {
        ok: true,
        value: new Map(parties.map((party) => [party.participantId, party])),
      };
}

function readPermission(row: unknown): AnswerPermissionRecord | undefined {
  if (!isRecord(row)) return undefined;
  const agentParticipantId = readId(
    row.agent_participant_id,
    parseParticipantId,
  );
  const grantedByParticipantId = readId(
    row.granted_by_participant_id,
    parseParticipantId,
  );
  const grantedAt = readDate(row.granted_at);
  const chat = row.conversation_id === null ? null : readChat(row);
  const chatParticipantIds = readAll(row.chat_participant_ids, (id) =>
    readId(id, parseParticipantId),
  );
  const { audience } = row;
  if (
    typeof row.permission_id !== "string" ||
    agentParticipantId === undefined ||
    grantedByParticipantId === undefined ||
    grantedAt === undefined ||
    chat === undefined ||
    chatParticipantIds === undefined ||
    typeof row.chat_participant_count !== "number" ||
    !(audience === "members" || audience === "guest")
  )
    return undefined;
  return {
    id: row.permission_id,
    agentParticipantId,
    audience,
    chat,
    guestParticipantId:
      readId(row.guest_participant_id, parseParticipantId) ?? null,
    chatParticipantIds,
    chatParticipantCount: row.chat_participant_count,
    grantedByParticipantId,
    grantedAt,
  };
}

export async function listAnswerPermissionsInTx(
  tx: RlsTx,
  agentParticipantId: ParticipantId | null,
): Promise<DbResult<readonly AnswerPermissionRecord[]>> {
  let rows: Iterable<unknown>;
  try {
    await setTimeouts(tx);
    rows = await tx.execute(
      sql`select * from private.list_answer_permissions_in_tx(${agentParticipantId}::uuid)`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const items = readAll(Array.from(rows), readPermission);
  return items === undefined
    ? corrupt("answer permission")
    : { ok: true, value: items };
}

export async function endAnswerPermissionInTx(
  tx: RlsTx,
  permissionId: string,
): Promise<DbResult<{ readonly id: string; readonly endedAt: Date }>> {
  let rows: Iterable<unknown>;
  try {
    await setTimeouts(tx);
    rows = await tx.execute(
      sql`select outcome, permission_id, ended_at from private.end_answer_permission_in_tx(${permissionId}::uuid)`,
    );
  } catch (error) {
    return toFailure(error);
  }
  const [row] = Array.from(rows);
  if (!isRecord(row)) return corrupt("ended permission");
  if (row.outcome === "forbidden")
    return refuse("Forbidden", "only a signed-in person can end a permission");
  if (row.outcome === "answer_permission_unavailable")
    return refuse(
      "KnowledgeRequestUnavailable",
      "permission not found or not yours to end",
    );
  const endedAt = readDate(row.ended_at);
  if (
    row.outcome !== "ok" ||
    typeof row.permission_id !== "string" ||
    endedAt === undefined
  )
    return corrupt("ended permission");
  return { ok: true, value: { id: row.permission_id, endedAt } };
}
