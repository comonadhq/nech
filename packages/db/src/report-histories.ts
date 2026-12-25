import {
  type ConversationId,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  readReportTag,
  REPORT_START_CHARACTERS,
  type ReportTag,
} from "@nech/contracts";
import { sql } from "drizzle-orm";
import { corrupt, type StorageResult } from "./agent-reports";
import { toPgUuidArrayLiteral } from "./messaging";
import { isRecord, withRlsTransaction, type RlsDb, type RlsTx } from "./rls";

export const MAX_STEP_REPLIES = 101;

const TASK_AUTHORS = ["ai", "other_ai", "person"] as const;
export type TaskAuthor = (typeof TASK_AUTHORS)[number];

export interface ReportPlace {
  readonly conversationId: ConversationId;
  readonly rootMessageId: MessageId;
  readonly aiParticipantId: ParticipantId;
}

export interface TaskMessageRecord {
  readonly tag: ReportTag | null;
  readonly stepName: string | null;
  readonly author: TaskAuthor;
  readonly postedAt: Date;
}

export interface TaskRepliesRecord {
  readonly messages: readonly TaskMessageRecord[];
  readonly isComplete: boolean;
}

interface StoredReply {
  readonly sequence: number;
  readonly author: TaskAuthor;
  readonly at: number;
  readonly text: string;
}

function readTaskReplies(newest: readonly StoredReply[]): TaskRepliesRecord {
  const oldestFirst = [...newest].sort((a, b) => a.sequence - b.sequence);
  return {
    messages: oldestFirst
      .slice(-MAX_STEP_REPLIES)
      .map(({ author, at, text }) => ({
        ...readReportTag(text),
        author,
        postedAt: new Date(at),
      })),
    isComplete: newest.length <= MAX_STEP_REPLIES,
  };
}

export async function listReportRepliesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: readonly ReportPlace[],
): Promise<StorageResult<ReadonlyMap<MessageId, TaskRepliesRecord>>> {
  if (places.length === 0) return { ok: true, value: new Map() };
  const rows = await tx.execute(sql`
    with reply as materialized (
      select root.place, root.ai_id, newest.*
      from unnest(
        ${toPgUuidArrayLiteral(places.map((place) => place.conversationId))}::uuid[],
        ${toPgUuidArrayLiteral(places.map((place) => place.rootMessageId))}::uuid[],
        ${toPgUuidArrayLiteral(places.map((place) => place.aiParticipantId))}::uuid[]
      ) with ordinality root(conversation_id, id, ai_id, place)
      cross join lateral (
        select m.sequence, m.sender_participant_id as sender_id, m.posted_at,
          left(m.blocks->0->>'text', ${REPORT_START_CHARACTERS}) as text
        from public.messages m
        where m.workspace_id = ${principal.workspaceId}::uuid
          and m.conversation_id = root.conversation_id
          and m.thread_root_message_id = root.id and m.deleted_at is null
        order by m.sequence desc
        limit ${MAX_STEP_REPLIES + 1}
      ) newest
    ), person as materialized (
      select p.id
      from public.participants p
      where p.workspace_id = ${principal.workspaceId}::uuid and p.kind = 'human'
        and p.id = any(array(select distinct sender_id from reply where sender_id <> ai_id))
    )
    select
      place::int as place,
      sequence::float8 as sequence,
      case when sender_id = ai_id then 'ai'
        when sender_id in (select id from person) then 'person'
        else 'other_ai' end as author,
      floor(extract(epoch from posted_at) * 1000)::float8 as at,
      coalesce(text, '') as text
    from reply`);
  const newestByPlace = places.map((): StoredReply[] => []);
  for (const row of rows) {
    const author = isRecord(row)
      ? TASK_AUTHORS.find((known) => known === row.author)
      : undefined;
    if (
      !isRecord(row) ||
      typeof row.place !== "number" ||
      typeof row.sequence !== "number" ||
      author === undefined ||
      typeof row.at !== "number" ||
      typeof row.text !== "string"
    )
      return corrupt("report replies");
    newestByPlace[row.place - 1]?.push({
      sequence: row.sequence,
      author,
      at: row.at,
      text: row.text,
    });
  }
  return {
    ok: true,
    value: new Map(
      places.map(({ rootMessageId }, index) => [
        rootMessageId,
        readTaskReplies(newestByPlace[index] ?? []),
      ]),
    ),
  };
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
