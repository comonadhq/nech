import {
  parseMessageId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  readReportTag,
  REPORT_START_CHARACTERS,
  REPORT_START_PATTERN,
  type ReportTag,
} from "@nech/contracts";
import { sql } from "drizzle-orm";
import { corrupt, type StorageResult } from "./agent-reports";
import { toPgUuidArrayLiteral } from "./messaging";
import { isRecord, withRlsTransaction, type RlsDb, type RlsTx } from "./rls";

export const MAX_STEP_REPLIES = 101;

export interface ReportPlace {
  readonly conversationId: ConversationId;
  readonly rootMessageId: MessageId;
  readonly aiParticipantId: ParticipantId;
}

export interface TaggedReportRecord {
  readonly tag: ReportTag;
  readonly stepName: string | null;
  readonly postedAt: Date;
}

export interface ReportRepliesRecord {
  readonly reports: readonly TaggedReportRecord[];
  readonly lastFromAiAt: Date | null;
  readonly isComplete: boolean;
}

function readTagged(said: readonly unknown[]): readonly TaggedReportRecord[] {
  return said.flatMap((message) => {
    if (
      !isRecord(message) ||
      typeof message.at !== "number" ||
      typeof message.text !== "string"
    )
      return [];
    const { tag, stepName } = readReportTag(message.text);
    return tag === null
      ? []
      : [{ tag, stepName, postedAt: new Date(message.at) }];
  });
}

export async function listReportRepliesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: readonly ReportPlace[],
): Promise<StorageResult<ReadonlyMap<MessageId, ReportRepliesRecord>>> {
  const replies = new Map<MessageId, ReportRepliesRecord>();
  if (places.length === 0) return { ok: true, value: replies };
  const rows = await tx.execute(sql`
    select root.id::text as root_id, talk.*
    from unnest(
      ${toPgUuidArrayLiteral(places.map((place) => place.conversationId))}::uuid[],
      ${toPgUuidArrayLiteral(places.map((place) => place.rootMessageId))}::uuid[],
      ${toPgUuidArrayLiteral(places.map((place) => place.aiParticipantId))}::uuid[]
    ) root(conversation_id, id, ai_id)
    cross join lateral (
      select
        max(reply.at) filter (where reply.sender_participant_id = root.ai_id) as last_from_ai_at,
        count(*)::int as reply_count,
        coalesce(jsonb_agg(jsonb_build_object('at', reply.at, 'text', reply.text) order by reply.sequence)
          filter (where reply.place <= ${MAX_STEP_REPLIES} and reply.text ~ ${REPORT_START_PATTERN}), '[]'::jsonb) as said
      from (
        select newest.*, row_number() over (order by newest.sequence desc) as place
        from (
          select m.sequence, m.sender_participant_id,
            floor(extract(epoch from m.posted_at) * 1000)::float8 as at,
            left(m.blocks->0->>'text', ${REPORT_START_CHARACTERS}) as text
          from public.messages m
          where m.workspace_id = ${principal.workspaceId}::uuid
            and m.conversation_id = root.conversation_id
            and m.thread_root_message_id = root.id and m.deleted_at is null
          order by m.sequence desc
          limit ${MAX_STEP_REPLIES + 1}
        ) newest
      ) reply
    ) talk`);
  for (const row of rows) {
    const id =
      isRecord(row) && typeof row.root_id === "string"
        ? parseMessageId(row.root_id)
        : null;
    if (
      !isRecord(row) ||
      id?.ok !== true ||
      !(
        row.last_from_ai_at === null || typeof row.last_from_ai_at === "number"
      ) ||
      typeof row.reply_count !== "number" ||
      !Array.isArray(row.said)
    )
      return corrupt("report replies");
    replies.set(id.value, {
      reports: readTagged(row.said),
      lastFromAiAt:
        row.last_from_ai_at === null ? null : new Date(row.last_from_ai_at),
      isComplete: row.reply_count <= MAX_STEP_REPLIES,
    });
  }
  return { ok: true, value: replies };
}

export async function listReportReplies(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  places: readonly ReportPlace[],
) {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => listReportRepliesInTx(tx, principal, places),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
