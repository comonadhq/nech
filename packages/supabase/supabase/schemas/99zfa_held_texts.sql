set lock_timeout = '5s';

create or replace function private.find_outsiders_of_message(
  p_message_id uuid,
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_sequence bigint,
  p_thread_root_message_id uuid,
  p_causation_id uuid,
  p_is_broadcast boolean,
  p_mentioned_participant_ids uuid[],
  p_scope text
)
returns table (participant_id uuid, message_id uuid, reason text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_thread_id uuid := case when p_scope = 'edit' then coalesce(p_thread_root_message_id, p_message_id)
    else p_thread_root_message_id end;
  v_guests uuid[] := array(select private.guests_in_chat(p_conversation_id));
  v_askers uuid[];
begin
  if p_scope = 'edit' then
    return query
      select pa.reply_to_participant_id, pa.reply_to_message_id, pa.reply_reason
        from private.pending_answers pa
       where pa.workspace_id = v_workspace_id
         and pa.message_id = p_message_id
         and pa.status in ('sent', 'changed');
  end if;

  if v_guests <> '{}'::uuid[] and p_scope <> 'mention' then
    return query
      select said.sender_participant_id, said.id, 'answers'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.id = p_causation_id
         and said.sender_participant_id = any(v_guests);
    return query
      select said.sender_participant_id, said.id, 'thread'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.thread_root_message_id = v_thread_id
         and (p_scope = 'edit' or said.sequence < p_sequence)
         and said.sender_participant_id = any(v_guests)
         and said.deleted_at is null
       order by said.sequence desc
       limit 1;
    return query
      select said.sender_participant_id, said.id, 'thread'::text
        from public.messages said
       where said.workspace_id = v_workspace_id
         and said.conversation_id = p_conversation_id
         and said.id = v_thread_id
         and said.sender_participant_id = any(v_guests);
  end if;

  return query
    select g.id, null::uuid, 'mentions'::text
      from pg_catalog.unnest(v_guests) as g(id)
     where g.id = any(p_mentioned_participant_ids)
     order by g.id;

  if v_guests <> '{}'::uuid[] and p_scope <> 'mention'
     and (p_thread_root_message_id is null or p_is_broadcast) then
    return query
      select last_word.sender_participant_id, last_word.id, 'next'::text
        from (values (p_sequence), (case when p_scope = 'edit' then 9223372036854775807 end)) as place(before_sequence)
       cross join lateral (
         select said.id, said.sender_participant_id
           from public.messages said
          where said.workspace_id = v_workspace_id
            and said.conversation_id = p_conversation_id
            and said.sequence < place.before_sequence
            and said.id <> p_message_id
            and (said.thread_root_message_id is null or said.broadcast_to_channel)
            and said.deleted_at is null
            and case
              when said.sender_participant_id = p_agent_participant_id then
                said.kind = 'knowledge_response' or exists (
                  select 1 from private.pending_answers pa
                   where pa.workspace_id = v_workspace_id
                     and pa.message_id = said.id
                )
              else
                said.kind in ('message', 'knowledge_response') or exists (
                  select 1 from public.participants speaker
                   where speaker.workspace_id = v_workspace_id
                     and speaker.id = said.sender_participant_id
                     and speaker.kind in ('human', 'external_contact')
                )
            end
          order by said.sequence desc
          limit 1
       ) last_word
       where last_word.sender_participant_id = any(v_guests);
  end if;

  if p_scope <> 'mention' then
    return query
      select kr.requester_participant_id, kr.origin_message_id, 'question'::text
        from public.messages place
        join public.knowledge_requests kr
          on kr.workspace_id = place.workspace_id
         and kr.id = place.knowledge_request_id
         and kr.recipient_participant_id = p_agent_participant_id
         and least(kr.terminal_at, kr.expires_at) <= pg_catalog.clock_timestamp()
        join public.conversation_members cm
          on cm.workspace_id = kr.workspace_id
         and cm.conversation_id = kr.conversation_id
         and cm.participant_id = kr.requester_participant_id
         and cm.revoked_at is null
       where place.workspace_id = v_workspace_id
         and place.conversation_id = p_conversation_id
         and place.id in (p_thread_root_message_id, p_causation_id)
         and (
           private.participant_side(p_agent_participant_id, kr.requester_participant_id) <> 'mine'
           or exists (
             select 1 from private.pending_answers held
              where held.workspace_id = v_workspace_id
                and held.knowledge_request_id = kr.id
           )
         );
  end if;

  v_askers := p_mentioned_participant_ids || case when p_scope = 'mention' then '{}'::uuid[] else array(
    select cm.participant_id
      from public.conversations c
      join public.conversation_members cm
        on cm.workspace_id = c.workspace_id
       and cm.conversation_id = c.id
       and cm.participant_id <> p_agent_participant_id
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id
       and c.kind = 'dm'
  ) end;
  if v_askers <> '{}'::uuid[] then
    return query
      select a.participant_id, a.message_id, 'no_answer'::text
        from private.find_askers_without_answer(p_agent_participant_id, p_conversation_id, v_askers) a;
  end if;
end;
$$;

create or replace function private.refuse_message_in_place_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_message public.messages%rowtype;
  v_mentioned uuid[];
  v_scope text;
  v_question record;
  v_outsider record;
begin
  if tg_table_name = 'message_mentions' then
    select * into v_message
      from public.messages m
     where m.workspace_id = new.workspace_id
       and m.id = new.message_id;
    v_mentioned := array[(pg_catalog.to_jsonb(new) ->> 'mentioned_participant_id')::uuid];
    v_scope := 'mention';
  else
    v_message := new;
    v_scope := case when tg_op = 'UPDATE' then 'edit' else 'new' end;
  end if;

  if v_message.kind <> 'message' or v_message.deleted_at is not null or not exists (
    select 1 from public.participants p
     where p.workspace_id = v_message.workspace_id
       and p.id = v_message.sender_participant_id
       and p.kind in ('agent', 'service')
  ) or (coalesce(v_message.revision_count, 0) = 0 and exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.message_id = v_message.id
       and pa.status in ('sent', 'changed')
  )) or private.is_share_notice(
    v_message.conversation_id, v_message.sender_participant_id, v_message.idempotency_key) then
    return new;
  end if;

  if v_scope = 'edit' then
    v_mentioned := array(
      select mm.mentioned_participant_id
        from public.message_mentions mm
       where mm.workspace_id = v_message.workspace_id
         and mm.message_id = v_message.id
      union
      select pg_catalog.split_part(removed.pair, '/', 2)::uuid
        from pg_catalog.unnest(pg_catalog.string_to_array(
          pg_catalog.current_setting('nech.removed_mentions', true), ',')) as removed(pair)
       where pg_catalog.split_part(removed.pair, '/', 1) = v_message.id::text
    );
  end if;
  v_mentioned := coalesce(v_mentioned, '{}'::uuid[]);

  for v_question in
    select kr.id,
        case when kr.waiting_for_person_since is not null then 'waiting' else 'open' end as state
      from public.knowledge_requests kr
      join public.conversations c
        on c.workspace_id = kr.workspace_id
       and c.id = kr.conversation_id
     where kr.workspace_id = v_message.workspace_id
       and kr.conversation_id = v_message.conversation_id
       and kr.recipient_participant_id = v_message.sender_participant_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
       and (
         c.kind = 'dm'
         or kr.requester_participant_id = any(v_mentioned)
         or exists (
           select 1 from public.messages place
            where place.workspace_id = v_message.workspace_id
              and place.id in (v_message.thread_root_message_id, v_message.causation_id)
              and place.knowledge_request_id = kr.id
         )
       )
     order by kr.created_at desc
  loop
    if exists (select 1 from private.unpermitted_answer_audience(v_question.id)) then
      raise exception 'answer_waits_for_person:%:%', v_question.id, v_question.state using errcode = 'NB403';
    end if;
  end loop;

  if exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.conversation_id = v_message.conversation_id
       and private.participant_side(v_message.sender_participant_id, pa.agent_participant_id) = 'mine'
       and pa.status = 'refused'
       and pa.decided_at > pg_catalog.clock_timestamp() - interval '7 days'
       and pa.answer_hash = private.hash_message_text(v_message.blocks)
  ) then
    raise exception 'message_was_refused' using errcode = 'NB403';
  end if;

  for v_outsider in
    select o.participant_id, o.message_id, o.reason
      from private.find_outsiders_of_message(
        v_message.id, v_message.conversation_id, v_message.sender_participant_id, v_message.sequence,
        v_message.thread_root_message_id, v_message.causation_id, v_message.broadcast_to_channel,
        v_mentioned, v_scope) o
  loop
    if exists (
      select 1 from private.unpermitted_message_audience(
        v_message.sender_participant_id, v_message.conversation_id,
        case when v_scope = 'edit' then coalesce(v_message.thread_root_message_id, v_message.id)
          else v_message.thread_root_message_id end,
        v_outsider.participant_id)
    ) then
      raise exception 'message_waits_for_person:%:%:%', v_outsider.participant_id, v_outsider.reason,
        coalesce(v_outsider.message_id::text, '') using errcode = 'NB403';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function private.notify_pending_message()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_notify('nech_realtime', pg_catalog.jsonb_build_object(
      't', 'pending_message.updated', 'w', new.workspace_id, 'p', person.id)::text)
    from public.participants ai
    join public.participants person
      on person.workspace_id = ai.workspace_id
     and person.kind = 'human'
     and person.revoked_at is null
     and private.may_act_as_participant(person.id, person.role, ai.kind, ai.owner_participant_id)
   where ai.workspace_id = new.workspace_id
     and ai.id = new.agent_participant_id;
  return null;
end;
$$;

create or replace function private.list_pending_messages_in_tx(p_limit integer)
returns table (
  pending_answer_id uuid,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  agent_participant_id uuid,
  asker_participant_id uuid,
  asker_side text,
  reply_reason text,
  asker_text text,
  asker_text_at timestamptz,
  answer text,
  filenames text[],
  expires_at timestamptz,
  newer_text_at timestamptz,
  reader_participant_ids uuid[],
  may_permit_workspace boolean,
  blocked_by text,
  seen_key text,
  waits_since timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_pending private.pending_answers%rowtype;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    return;
  end if;
  for v_pending in
    select pa.*
      from public.participants viewer
      join public.participants ai
        on ai.workspace_id = viewer.workspace_id
       and ai.kind in ('agent', 'service')
       and ai.revoked_at is null
       and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
      join private.pending_answers pa
        on pa.workspace_id = ai.workspace_id
       and pa.agent_participant_id = ai.id
       and pa.status = 'waiting'
       and pa.knowledge_request_id is null
       and pa.expires_at > pg_catalog.clock_timestamp()
     where viewer.workspace_id = private.current_workspace_id()
       and viewer.id = private.current_participant_id()
     order by pa.created_at asc, pa.id asc
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
  loop
    select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
        coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
      into v_is_member_reader, v_guest_ids
      from private.message_audience(v_pending.agent_participant_id, v_pending.conversation_id,
        v_pending.thread_root_message_id, v_pending.reply_to_participant_id) q;
    return query
      select v_pending.id, c.id, c.kind, ch.slug, ch.name,
          v_pending.agent_participant_id, v_pending.reply_to_participant_id,
          private.participant_side(v_pending.agent_participant_id, v_pending.reply_to_participant_id),
          v_pending.reply_reason, said.text, said.posted_at, v_pending.answer,
          array(select f.filename from private.describe_artefact_versions(v_pending.artefact_version_ids, '{}'::uuid[]) f),
          v_pending.expires_at, v_pending.newer_text_at,
          v_guest_ids || array(
            select cm.participant_id
              from public.conversation_members cm
              join public.participants p
                on p.workspace_id = cm.workspace_id
               and p.id = cm.participant_id
               and p.revoked_at is null
               and p.kind <> 'external_contact'
             where cm.workspace_id = v_pending.workspace_id
               and cm.conversation_id = v_pending.conversation_id
               and cm.revoked_at is null
               and private.participant_side(v_pending.agent_participant_id, p.id) = 'member'
             order by (p.id = v_pending.reply_to_participant_id) desc, p.display_name, p.id
          ),
          v_is_member_reader and v_guest_ids = '{}'::uuid[],
          private.pending_message_blocker(v_pending.id),
          private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids),
          v_pending.created_at
        from public.conversations c
        left join public.channels ch
          on ch.workspace_id = c.workspace_id
         and ch.conversation_id = c.id
        left join lateral (
          select pg_catalog.left(coalesce(
              (select asked.question from public.knowledge_requests asked
                where asked.workspace_id = m.workspace_id
                  and asked.id = m.knowledge_request_id
                  and asked.origin_message_id = m.id),
              pg_catalog.string_agg(b.value ->> 'text', E'\n')
            ), 2000) as text, m.posted_at
            from public.messages m
            cross join lateral pg_catalog.jsonb_array_elements(m.blocks) b
           where m.workspace_id = c.workspace_id
             and m.id = v_pending.reply_to_message_id
             and m.deleted_at is null
             and b.value ->> 'type' = 'text'
           group by m.id
        ) said on true
       where c.workspace_id = v_pending.workspace_id
         and c.id = v_pending.conversation_id;
  end loop;
end;
$$;

create or replace function private.list_held_texts_in_tx(p_limit integer)
returns table (
  held_text_id uuid,
  form text,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  is_archived boolean,
  agent_participant_id uuid,
  asker_participant_id uuid,
  title text,
  origin_message_id uuid,
  waits_since timestamptz,
  closes_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select pa.id, case when pa.knowledge_request_id is null then 'message' else 'answer' end,
      c.id, c.kind, ch.slug, ch.name, c.archived_at is not null,
      pa.agent_participant_id, coalesce(kr.requester_participant_id, pa.reply_to_participant_id),
      pg_catalog.left(coalesce(kr.question, asked.question, private.text_of_message(said.blocks)), 121),
      coalesce(kr.origin_message_id, pa.thread_root_message_id, said.thread_root_message_id, said.id),
      pa.created_at, coalesce(kr.expires_at, pa.expires_at)
    from public.participants viewer
    join public.participants ai
      on ai.workspace_id = viewer.workspace_id
     and ai.kind in ('agent', 'service')
     and ai.revoked_at is null
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
    join private.pending_answers pa
      on pa.workspace_id = ai.workspace_id
     and pa.agent_participant_id = ai.id
     and pa.status = 'waiting'
    join public.conversations c
      on c.workspace_id = pa.workspace_id
     and c.id = pa.conversation_id
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
    left join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
    left join public.messages said
      on said.workspace_id = pa.workspace_id
     and said.id = pa.reply_to_message_id
     and said.deleted_at is null
    left join public.knowledge_requests asked
      on asked.workspace_id = said.workspace_id
     and asked.id = said.knowledge_request_id
     and asked.origin_message_id = said.id
   where private.current_principal_kind() = 'human'
     and private.current_auth_mode() = 'jwt'
     and private.is_active_principal()
     and viewer.workspace_id = private.current_workspace_id()
     and viewer.id = private.current_participant_id()
     and coalesce(kr.status, 'open') = 'open'
     and coalesce(kr.expires_at, pa.expires_at) > pg_catalog.clock_timestamp()
   order by pa.created_at desc, pa.id
   limit least(greatest(coalesce(p_limit, 1), 1), 501)
$$;

grant create on schema private to nech_knowledge_writer;
alter function private.list_held_texts_in_tx(integer) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;
revoke all on function private.list_held_texts_in_tx(integer)
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;
grant execute on function private.list_held_texts_in_tx(integer) to nech_tenant;

reset lock_timeout;
