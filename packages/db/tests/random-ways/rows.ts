import type { TransactionSql } from "postgres";

export interface MessageRow {
  readonly id: string;
  readonly chat: string;
  readonly by: string;
  readonly kind: string;
  readonly sequence: number;
  readonly root: string | null;
  readonly cause: string | null;
  readonly isBroadcast: boolean;
  readonly isDeleted: boolean;
  readonly isRemoved: boolean;
  readonly question: string | null;
  readonly text: string;
  readonly files: string | null;
  readonly mentions: readonly string[];
  readonly postedAgo: number;
}

export interface QuestionRow {
  readonly id: string;
  readonly chat: string;
  readonly asker: string;
  readonly ai: string;
  readonly status: string;
  readonly origin: string | null;
  readonly isRemoved: boolean;
  readonly endedAgo: number | null;
  readonly answer: {
    readonly message: string;
    readonly outcome: string;
    readonly text: string | null;
    readonly ago: number;
  } | null;
}

export interface DecisionRow {
  readonly id: string;
  readonly ai: string;
  readonly chat: string;
  readonly text: string | null;
  readonly replacedBy: string | null;
  readonly replyTo: string | null;
  readonly question: string | null;
  readonly message: string | null;
  readonly status: string;
  readonly files: string | null;
  readonly key: string;
  readonly createdAgo: number;
  readonly decidedAgo: number | null;
}

export interface PermissionRow {
  readonly id: string;
  readonly ai: string;
  readonly audience: string;
  readonly chat: string | null;
  readonly guest: string | null;
}

export interface MemberRow {
  readonly chat: string;
  readonly id: string;
  readonly isGuest: boolean;
  readonly history: string;
  readonly floor: number;
  readonly pinned: string | null;
  readonly chosen: readonly string[];
}

export interface FileRow {
  readonly id: string;
  readonly artefact: string;
  readonly number: number;
  readonly by: string;
  readonly isOpen: boolean;
  readonly uses: readonly string[];
}

export interface Rows {
  readonly messages: readonly MessageRow[];
  readonly questions: readonly QuestionRow[];
  readonly decisions: readonly DecisionRow[];
  readonly permissions: readonly PermissionRow[];
  readonly members: readonly MemberRow[];
  readonly files: readonly FileRow[];
  readonly removed: readonly string[];
  readonly withoutAccess: readonly string[];
}

export async function readRows(tx: TransactionSql, workspaceId: string) {
  const [row] = await tx<{ readonly rows: Rows }[]>`
    with now as materialized (select clock_timestamp() as at)
    select json_build_object(
      'messages', (
        select coalesce(json_agg(json_build_object(
            'id', m.id, 'chat', m.conversation_id, 'by', m.sender_participant_id, 'kind', m.kind,
            'sequence', m.sequence::int, 'root', m.thread_root_message_id, 'cause', m.causation_id,
            'isBroadcast', m.broadcast_to_channel, 'isDeleted', m.deleted_at is not null,
            'isRemoved', m.redacted_at is not null,
            'question', m.knowledge_request_id,
            'postedAgo', extract(epoch from now.at - m.posted_at),
            'text', coalesce(said.text, ''),
            'files', said.files,
            'mentions', array(select mm.mentioned_participant_id from public.message_mentions mm
              where mm.message_id = m.id order by 1)) order by c.created_at, m.sequence), '[]')
          from public.messages m
          join public.conversations c on c.workspace_id = m.workspace_id and c.id = m.conversation_id
         cross join lateral (
           select string_agg(b ->> 'text', E'\n\n') filter (where b ->> 'type' = 'text') as text,
               string_agg('only ' || (b ->> 'versionId'), ' ') filter (where b ->> 'type' = 'artefact_ref') as files
             from jsonb_array_elements(m.blocks) b) said
         where m.workspace_id = ${workspaceId}),
      'questions', (
        select coalesce(json_agg(json_build_object(
            'id', q.id, 'chat', q.conversation_id, 'asker', q.requester_participant_id,
            'ai', q.recipient_participant_id, 'status', q.status, 'origin', q.origin_message_id,
            'isRemoved', o.redacted_at is not null,
            'endedAgo', case when least(q.terminal_at, q.expires_at) <= now.at
              then extract(epoch from now.at - least(q.terminal_at, q.expires_at)) end,
            'answer', (select json_build_object('message', r.message_id, 'outcome', r.outcome,
                'text', nullif(concat_ws(' ', r.answer, r.note), ''),
                'ago', extract(epoch from now.at - r.created_at))
              from public.knowledge_responses r where r.knowledge_request_id = q.id))
            order by q.created_at, o.sequence), '[]')
          from public.knowledge_requests q
          left join public.messages o on o.workspace_id = q.workspace_id and o.id = q.origin_message_id
         where q.workspace_id = ${workspaceId}),
      'decisions', (
        select coalesce(json_agg(json_build_object(
            'id', d.id, 'ai', d.agent_participant_id, 'chat', d.conversation_id, 'text', d.answer,
            'question', d.knowledge_request_id,
            'key', d.idempotency_key,
            'createdAgo', extract(epoch from now.at - d.created_at), 'replacedBy', d.replaced_by_message_id, 'replyTo', d.reply_to_participant_id,
            'message', d.message_id, 'status', d.status,
            'files', (select string_agg('only ' || file_id, ' ') from unnest(d.artefact_version_ids) file_id),
            'decidedAgo', extract(epoch from now.at - d.decided_at)) order by d.created_at), '[]')
          from private.pending_answers d where d.workspace_id = ${workspaceId}),
      'permissions', (
        select coalesce(json_agg(json_build_object(
            'id', a.id, 'ai', a.agent_participant_id, 'audience', a.audience,
            'chat', a.conversation_id, 'guest', a.guest_participant_id)
            order by ai.created_at, a.audience, a.conversation_id is null, guest.created_at), '[]')
          from private.answer_permissions a
          join public.participants ai on ai.workspace_id = a.workspace_id and ai.id = a.agent_participant_id
          left join public.participants guest on guest.workspace_id = a.workspace_id and guest.id = a.guest_participant_id
         where a.workspace_id = ${workspaceId} and a.ended_at is null),
      'members', (
        select coalesce(json_agg(json_build_object(
            'chat', cm.conversation_id, 'id', cm.participant_id, 'isGuest', p.kind = 'external_contact',
            'history', cm.history_mode, 'floor', cm.history_floor_sequence::int, 'pinned', cm.pinned_thread_root_id,
            'chosen', array(select s.root_message_id from private.contact_history_selections s
              where s.conversation_id = cm.conversation_id and s.participant_id = cm.participant_id))
            order by c.created_at, p.created_at), '[]')
          from public.conversation_members cm
          join public.conversations c on c.workspace_id = cm.workspace_id and c.id = cm.conversation_id
          join public.participants p on p.workspace_id = cm.workspace_id and p.id = cm.participant_id
         where cm.workspace_id = ${workspaceId} and cm.revoked_at is null and p.revoked_at is null),
      'withoutAccess', array(select ct.participant_id from public.contacts ct
         where ct.workspace_id = ${workspaceId} and ct.status = 'revoked' order by ct.participant_id),
      'removed', array(select p.id from public.participants p
        where p.workspace_id = ${workspaceId} and p.revoked_at is not null),
      'files', (
        select coalesce(json_agg(json_build_object(
            'id', v.id, 'artefact', a.id, 'number', v.version_number, 'by', v.uploaded_by_participant_id,
            'isOpen', a.revoked_at is null and v.revoked_at is null,
            'uses', array(
              select u.kind from (
                select 'a message' as kind, m.blocks::text as said from public.messages m
                 where m.workspace_id = v.workspace_id and m.deleted_at is null
                union all
                select 'a held text', concat(d.artefact_version_ids, d.sources) from private.pending_answers d
                 where d.workspace_id = v.workspace_id and d.status = 'waiting'
                union all
                select 'an answer', r.sources::text from public.knowledge_responses r where r.workspace_id = v.workspace_id
                union all
                select 'a fact', f.sources::text from public.memory_versions f where f.workspace_id = v.workspace_id
                union all
                select 'an open approval', p.artefact_version_id::text from public.approvals p
                 where p.workspace_id = v.workspace_id and p.status in ('pending', 'approved') and p.expires_at > now.at
                union all
                select 'a handoff', h.artefact_version_id::text from public.handoff_items h where h.workspace_id = v.workspace_id
              ) u where position(v.id::text in u.said) > 0)) order by a.created_at, v.version_number), '[]')
          from public.artefact_versions v
          join public.artefacts a on a.workspace_id = v.workspace_id and a.id = v.artefact_id
         where v.workspace_id = ${workspaceId})
    ) as rows from now`;
  if (row === undefined) throw new Error("the read of the rows gave nothing");
  return row.rows;
}

export async function readWhatGuestsSee(
  tx: TransactionSql,
  workspaceId: string,
): Promise<readonly string[]> {
  await tx`select set_config('nech.workspace_id', ${workspaceId}, true)`;
  const seen = await tx<{ readonly pair: string }[]>`
    select cm.participant_id || ' ' || m.id as pair
      from public.conversation_members cm
      join public.participants p on p.workspace_id = cm.workspace_id and p.id = cm.participant_id
      join public.messages m on m.workspace_id = cm.workspace_id and m.conversation_id = cm.conversation_id
     where cm.workspace_id = ${workspaceId} and p.kind = 'external_contact' and cm.revoked_at is null
       and m.kind <> 'approval_request'
       and private.is_message_in_member_window(cm.workspace_id, cm.conversation_id, cm.participant_id, m.id)
     order by 1`;
  return seen.map(({ pair }) => pair);
}
