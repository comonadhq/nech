set lock_timeout = '5s';

create index if not exists messages_written_by_sender_idx
  on public.messages (workspace_id, conversation_id, sender_participant_id, (greatest(posted_at, edited_at)))
  where deleted_at is null;

create or replace function private.find_text_after_question(p_pending_answer_ids uuid[])
returns table (
  pending_answer_id uuid,
  writer_participant_id uuid,
  message_id uuid,
  thread_root_message_id uuid,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text
)
language sql
volatile
security definer
rows 50
set search_path = ''
as $$
  with cards as materialized (
    select pa.id, pa.workspace_id, viewer.id as viewer_id, asked.at as asked_at,
        case
          when private.participant_side(pa.agent_participant_id, asked.by_id) is distinct from 'mine'
            then private.side_in_chat(asked.by_id, pa.conversation_id)
          when pa.knowledge_request_id is null
            then array(select private.guests_who_read(pa.conversation_id, pa.thread_root_message_id, asked.by_id))
          else array(
            select q.guest_participant_id from private.answer_audience(pa.knowledge_request_id) q where q.audience = 'guest'
          )
        end as reader_ids,
        array(
          select p.id from public.participants p
           where p.workspace_id = pa.workspace_id
             and p.id = any(private.side_of(pa.agent_participant_id))
             and p.kind in ('agent', 'service')
        ) as writer_ids
      from public.participants viewer
      join private.pending_answers pa
        on pa.workspace_id = viewer.workspace_id
       and pa.id = any(p_pending_answer_ids)
       and pa.status = 'waiting'
      join public.participants ai
        on ai.workspace_id = pa.workspace_id
       and ai.id = pa.agent_participant_id
       and ai.kind in ('agent', 'service')
       and ai.revoked_at is null
       and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
     cross join lateral (
       select kr.requester_participant_id as by_id, kr.created_at as at
         from public.knowledge_requests kr
        where kr.workspace_id = pa.workspace_id
          and kr.id = pa.knowledge_request_id
          and kr.status = 'open'
          and kr.expires_at > pg_catalog.clock_timestamp()
       union all
       select pa.reply_to_participant_id, said.posted_at
         from public.messages said
        where pa.knowledge_request_id is null
          and pa.expires_at > pg_catalog.clock_timestamp()
          and said.workspace_id = pa.workspace_id
          and said.id = pa.reply_to_message_id
     ) asked
     where viewer.workspace_id = private.current_workspace_id()
       and viewer.id = private.current_participant_id()
       and private.current_principal_kind() = 'human'
       and private.current_auth_mode() = 'jwt'
       and private.is_active_principal()
  )
  select card.id, wrote.sender_participant_id, wrote.id, wrote.thread_root_message_id,
      c.id, c.kind, ch.slug, ch.name
    from cards card
    cross join lateral (
      select first_text.*
        from public.conversation_members reads
        join public.participants reader
          on reader.workspace_id = reads.workspace_id
         and reader.id = reads.participant_id
         and reader.revoked_at is null
       cross join lateral pg_catalog.unnest(card.writer_ids) as writer(id)
       cross join lateral (
         select m.id, m.sender_participant_id, m.conversation_id, m.thread_root_message_id,
             greatest(m.posted_at, m.edited_at) as written_at
           from public.messages m
          where m.workspace_id = card.workspace_id
            and m.conversation_id = reads.conversation_id
            and m.sender_participant_id = writer.id
            and greatest(m.posted_at, m.edited_at) > card.asked_at
            and m.deleted_at is null
            and m.redacted_at is null
            and (reader.kind <> 'external_contact' or (
              exists (
                select 1 from public.messages root
                 where root.workspace_id = m.workspace_id
                   and root.id = case when m.thread_root_message_id is null then m.id else m.thread_root_message_id end
                   and case reads.history_mode
                     when 'thread_only' then root.id = reads.pinned_thread_root_id
                     when 'selected' then private.can_guest_read_place(m.conversation_id, reader.id, root.id)
                     else root.sequence > reads.history_floor_sequence
                   end
              )
              and private.contact_has_message_scopes(m.workspace_id, m.conversation_id, reader.id, m.id)
              and private.is_message_in_member_window(m.workspace_id, m.conversation_id, reader.id, m.id)
            ))
            and not (m.idempotency_key like 'share-notice:%'
              and private.was_share_notice(m.conversation_id, m.sender_participant_id, m.idempotency_key))
            and not exists (
              select 1 from private.pending_answers seen
               where seen.workspace_id = m.workspace_id
                 and seen.message_id = m.id
                 and (m.edited_at is null or m.edited_at <= seen.decided_at)
            )
            and not exists (
              select 1 from public.knowledge_responses seen
               where seen.workspace_id = m.workspace_id
                 and seen.knowledge_request_id = m.knowledge_request_id
                 and seen.message_id = m.id
                 and seen.decided_by_participant_id is not null
            )
          order by greatest(m.posted_at, m.edited_at)
          limit 1
       ) first_text
       where reads.workspace_id = card.workspace_id
         and reads.participant_id = any(card.reader_ids)
         and reads.revoked_at is null
         and exists (
           select 1
             from public.conversation_members opens
             join public.participants own
               on own.workspace_id = opens.workspace_id
              and own.id = opens.participant_id
              and own.revoked_at is null
            where opens.workspace_id = reads.workspace_id
              and opens.conversation_id = reads.conversation_id
              and opens.revoked_at is null
              and (own.id = card.viewer_id
                or (own.kind in ('agent', 'service') and own.owner_participant_id = card.viewer_id))
         )
       order by first_text.written_at, first_text.id
       limit 1
    ) wrote
    join public.conversations c
      on c.workspace_id = card.workspace_id
     and c.id = wrote.conversation_id
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
$$;

grant create on schema private to nech_knowledge_writer;
alter function private.find_text_after_question(uuid[]) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;

revoke all on function private.find_text_after_question(uuid[])
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;
grant execute on function private.find_text_after_question(uuid[]) to nech_tenant;
grant execute on function private.contact_has_message_scopes(uuid, uuid, uuid, uuid) to nech_knowledge_writer;

reset lock_timeout;
