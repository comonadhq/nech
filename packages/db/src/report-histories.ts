import {
  parseMessageId,
  type ConversationId,
  type MessageId,
  type ParticipantPrincipal,
} from "@nech/auth";
import { readReportTag, REPORT_TAGS, type ReportTag } from "@nech/contracts";
import { sql } from "drizzle-orm";
import { corrupt, type StorageResult } from "./agent-reports";
import { toPgUuidArrayLiteral } from "./messaging";
import { isRecord, withRlsTransaction, type RlsDb, type RlsTx } from "./rls";

export const MAX_STEP_REPLIES = 100;
const MAX_CHECKED_CHARACTERS = 600;
const TAG_TEXT_PATTERN = `\\[(${REPORT_TAGS.join("|")})\\]`;

export interface ReportPlace {
  readonly conversationId: ConversationId;
  readonly rootMessageId: MessageId;
}

export interface TaggedReportRecord {
  readonly tag: ReportTag;
  readonly stepName: string | null;
  readonly postedAt: Date;
}

export interface ReportHistoryRecord {
  readonly reports: readonly TaggedReportRecord[];
  readonly lastReportAt: Date;
  readonly isCut: boolean;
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

export async function listReportHistoriesInTx(
  tx: RlsTx,
  principal: ParticipantPrincipal,
  places: readonly ReportPlace[],
): Promise<StorageResult<ReadonlyMap<MessageId, ReportHistoryRecord>>> {
  const histories = new Map<MessageId, ReportHistoryRecord>();
  if (places.length === 0) return { ok: true, value: histories };
  const inWorkspace = sql`m.workspace_id = ${principal.workspaceId}::uuid`;
  const said = sql`m.sequence, m.sender_participant_id,
    floor(extract(epoch from m.posted_at) * 1000)::float8 as at,
    left(m.blocks->0->>'text', ${MAX_CHECKED_CHARACTERS}) as text`;
  const rows = await tx.execute(sql`
    select root.id::text as root_id, history.*
    from unnest(
      ${toPgUuidArrayLiteral(places.map((place) => place.conversationId))}::uuid[],
      ${toPgUuidArrayLiteral(places.map((place) => place.rootMessageId))}::uuid[]
    ) root(conversation_id, id)
    cross join lateral (
      select ${said} from public.messages m
      where ${inWorkspace} and m.conversation_id = root.conversation_id
        and m.id = root.id and m.deleted_at is null
    ) first
    cross join lateral (
      select
        coalesce(max(reply.at) filter (where reply.sender_participant_id = first.sender_participant_id), first.at) as last_report_at,
        count(*)::int as reply_count,
        jsonb_build_array(jsonb_build_object('at', first.at, 'text', first.text))
          || coalesce(jsonb_agg(jsonb_build_object('at', reply.at, 'text', reply.text) order by reply.sequence)
            filter (where reply.place <= ${MAX_STEP_REPLIES} and reply.text ~ ${TAG_TEXT_PATTERN}), '[]'::jsonb) as said
      from (
        select newest.*, row_number() over (order by newest.sequence desc) as place
        from (
          select ${said} from public.messages m
          where ${inWorkspace} and m.conversation_id = root.conversation_id
            and m.thread_root_message_id = root.id and m.deleted_at is null
          order by m.sequence desc
          limit ${MAX_STEP_REPLIES + 1}
        ) newest
      ) reply
    ) history`);
  for (const row of rows) {
    const id =
      isRecord(row) && typeof row.root_id === "string"
        ? parseMessageId(row.root_id)
        : null;
    if (
      !isRecord(row) ||
      id?.ok !== true ||
      typeof row.last_report_at !== "number" ||
      typeof row.reply_count !== "number" ||
      !Array.isArray(row.said)
    )
      return corrupt("report history");
    histories.set(id.value, {
      reports: readTagged(row.said),
      lastReportAt: new Date(row.last_report_at),
      isCut: row.reply_count > MAX_STEP_REPLIES,
    });
  }
  return { ok: true, value: histories };
}

export async function listReportHistories(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  places: readonly ReportPlace[],
) {
  return withRlsTransaction(
    rlsDb,
    principal,
    (tx) => listReportHistoriesInTx(tx, principal, places),
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
