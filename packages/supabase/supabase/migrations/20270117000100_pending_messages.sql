set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.pending_answers, public.conversation_members, public.invitations, public.message_mentions
        in access exclusive mode;
      lock table public.conversations, public.messages, public.participants
        in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table public.knowledge_responses validate constraint knowledge_responses_decider_fkey;
alter table public.knowledge_responses validate constraint knowledge_responses_person_decision_check;

alter table public.invitations
  add column if not exists ais_answer_alone boolean not null default false;

alter table private.pending_answers
  alter column knowledge_request_id drop not null,
  add column if not exists reply_to_participant_id uuid,
  add column if not exists reply_to_message_id uuid,
  add column if not exists reply_reason text,
  add column if not exists thread_root_message_id uuid,
  add column if not exists broadcast_to_channel boolean not null default false,
  add column if not exists causation_id uuid,
  add column if not exists correlation_id uuid,
  add column if not exists mention_participant_ids uuid[] not null default '{}'::uuid[],
  add column if not exists artefact_version_ids uuid[] not null default '{}'::uuid[],
  add column if not exists sender_harness text,
  add column if not exists message_id uuid,
  add column if not exists newer_text_at timestamptz,
  add column if not exists expires_at timestamptz;

alter table private.pending_answers
  drop constraint if exists pending_answers_kind_check,
  drop constraint if exists pending_answers_conversation_fkey,
  drop constraint if exists pending_answers_sender_fkey,
  drop constraint if exists pending_answers_reply_to_fkey;
alter table private.pending_answers
  add constraint pending_answers_kind_check check (
    (knowledge_request_id is null) = (reply_to_participant_id is not null)
    and (knowledge_request_id is null) = (expires_at is not null)
    and (knowledge_request_id is null) = (reply_reason is not null)
    and reply_reason in ('answers', 'thread', 'mentions', 'next', 'question', 'no_answer')
  ),
  add constraint pending_answers_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  add constraint pending_answers_sender_fkey foreign key (workspace_id, agent_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  add constraint pending_answers_reply_to_fkey foreign key (workspace_id, reply_to_participant_id)
    references public.participants (workspace_id, id) on delete cascade;

create index if not exists pending_answers_refused_text_idx
  on private.pending_answers (workspace_id, conversation_id, agent_participant_id, answer_hash)
  where status = 'refused';

create unique index if not exists pending_messages_waiting_key
  on private.pending_answers (workspace_id, agent_participant_id, conversation_id, thread_root_message_id, reply_to_participant_id)
  nulls not distinct
  where status = 'waiting' and knowledge_request_id is null;

create index if not exists pending_messages_sent_idx
  on private.pending_answers (workspace_id, message_id)
  where message_id is not null;

create index if not exists pending_messages_place_idx
  on private.pending_answers (workspace_id, conversation_id, agent_participant_id, created_at desc)
  where knowledge_request_id is null;

create index if not exists pending_messages_due_idx
  on private.pending_answers (expires_at)
  where status = 'waiting' and knowledge_request_id is null;

create index if not exists pending_answers_reply_to_idx
  on private.pending_answers (workspace_id, reply_to_participant_id)
  where reply_to_participant_id is not null;

create or replace function private.is_reader_permitted(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_audience text,
  p_guest_participant_id uuid,
  p_has_guest_reader boolean
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from private.answer_permissions ap
      join public.participants a
        on a.workspace_id = ap.workspace_id
       and a.id = ap.agent_participant_id
      join public.participants granter
        on granter.workspace_id = ap.workspace_id
       and granter.id = ap.granted_by_participant_id
       and granter.revoked_at is null
     where ap.workspace_id = private.current_workspace_id()
       and ap.agent_participant_id = p_agent_participant_id
       and ap.ended_at is null
       and ap.audience = p_audience
       and private.may_act_as_participant(granter.id, granter.role, a.kind, a.owner_participant_id)
       and case
         when p_audience = 'guest' then
           ap.conversation_id = p_conversation_id and ap.guest_participant_id = p_guest_participant_id
         when ap.conversation_id is null then not p_has_guest_reader
         else ap.conversation_id = p_conversation_id
       end
  )
$$;

create or replace function private.unpermitted_answer_audience(p_knowledge_request_id uuid)
returns table (audience text, guest_participant_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with readers as materialized (
    select q.audience, q.guest_participant_id from private.answer_audience(p_knowledge_request_id) q
  )
  select q.audience, q.guest_participant_id
    from readers q
    join public.knowledge_requests kr
      on kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
   where not private.is_reader_permitted(
     kr.recipient_participant_id, kr.conversation_id, q.audience, q.guest_participant_id,
     exists (select 1 from readers g where g.audience = 'guest'))
$$;

create or replace function private.can_guest_read_place(
  p_conversation_id uuid,
  p_guest_participant_id uuid,
  p_thread_root_message_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = private.current_workspace_id()
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = p_guest_participant_id
       and cm.revoked_at is null
       and case
         when cm.history_mode = 'thread_only' then
           p_thread_root_message_id is not null and cm.pinned_thread_root_id = p_thread_root_message_id
         when p_thread_root_message_id is null then true
         else exists (
           select 1 from public.messages root
            where root.workspace_id = cm.workspace_id
              and root.conversation_id = cm.conversation_id
              and root.id = p_thread_root_message_id
              and (root.sequence > cm.history_floor_sequence or exists (
                select 1 from private.contact_history_selections chosen
                 where chosen.workspace_id = cm.workspace_id
                   and chosen.conversation_id = cm.conversation_id
                   and chosen.participant_id = cm.participant_id
                   and chosen.root_message_id = root.id
              ))
         )
       end
  )
$$;

create or replace function private.guests_in_chat(p_conversation_id uuid)
returns setof uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select g.id
    from public.conversation_members cm
    join public.participants g
      on g.workspace_id = cm.workspace_id
     and g.id = cm.participant_id
     and g.kind = 'external_contact'
     and g.revoked_at is null
    join public.contacts ct
      on ct.workspace_id = g.workspace_id
     and ct.participant_id = g.id
     and ct.status in ('active', 'blocked')
     and (ct.hard_expires_at is null or ct.hard_expires_at > pg_catalog.clock_timestamp())
   where cm.workspace_id = private.current_workspace_id()
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
$$;

create or replace function private.guests_who_read(
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_asker_participant_id uuid
)
returns setof uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select g.id
    from private.guests_in_chat(p_conversation_id) g(id)
   where g.id = p_asker_participant_id
      or private.can_guest_read_place(p_conversation_id, g.id, p_thread_root_message_id)
$$;

create or replace function private.pending_answer_blocker(
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_asker_participant_id uuid
)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  with present as materialized (
    select p.id
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
       and p.revoked_at is null
     where cm.workspace_id = private.current_workspace_id()
       and cm.conversation_id = p_conversation_id
       and cm.participant_id in (p_agent_participant_id, p_asker_participant_id)
       and cm.revoked_at is null
       and (p.kind <> 'external_contact' or p.id in (select private.guests_in_chat(p_conversation_id)))
  )
  select case
      when c.archived_at is not null then 'chat_archived'
      when not exists (select 1 from present where id = p_agent_participant_id) then 'agent_left'
      when not exists (select 1 from present where id = p_asker_participant_id) then 'asker_left'
    end
    from public.conversations c
   where c.workspace_id = private.current_workspace_id()
     and c.id = p_conversation_id
$$;

create or replace function private.answer_audience(p_knowledge_request_id uuid)
returns table (audience text, guest_participant_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select 'members'::text, null::uuid
    from public.knowledge_requests kr
    join public.participants a
      on a.workspace_id = kr.workspace_id
     and a.id = kr.recipient_participant_id
     and a.kind = 'agent'
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
     and private.participant_side(a.id, kr.requester_participant_id) = 'member'
  union all
  select 'guest'::text, readers.id
    from public.knowledge_requests kr
    join public.participants a
      on a.workspace_id = kr.workspace_id
     and a.id = kr.recipient_participant_id
     and a.kind in ('agent', 'service')
    join public.messages origin
      on origin.workspace_id = kr.workspace_id
     and origin.id = kr.origin_message_id
   cross join lateral private.guests_who_read(
     kr.conversation_id, coalesce(origin.thread_root_message_id, origin.id), kr.requester_participant_id) readers(id)
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
$$;

create or replace function private.message_audience(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_reply_to_participant_id uuid
)
returns table (audience text, guest_participant_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select 'members'::text, null::uuid
    from public.participants a
   where a.workspace_id = private.current_workspace_id()
     and a.id = p_agent_participant_id
     and a.kind = 'agent'
     and private.participant_side(a.id, p_reply_to_participant_id) = 'member'
  union all
  select 'guest'::text, readers.id
    from private.guests_who_read(p_conversation_id, p_thread_root_message_id, p_reply_to_participant_id) readers(id)
$$;

create or replace function private.unpermitted_message_audience(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_reply_to_participant_id uuid
)
returns table (audience text, guest_participant_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with readers as materialized (
    select q.audience, q.guest_participant_id
      from private.message_audience(
        p_agent_participant_id, p_conversation_id, p_thread_root_message_id, p_reply_to_participant_id) q
  )
  select q.audience, q.guest_participant_id
    from readers q
   where not private.is_reader_permitted(
     p_agent_participant_id, p_conversation_id, q.audience, q.guest_participant_id,
     exists (select 1 from readers g where g.audience = 'guest'))
$$;

create or replace function private.find_askers_without_answer(
  p_agent_participant_id uuid,
  p_conversation_id uuid,
  p_asker_participant_ids uuid[]
)
returns table (participant_id uuid, message_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with newest as materialized (
    select distinct on (kr.requester_participant_id)
        kr.id, kr.requester_participant_id, kr.origin_message_id,
        least(kr.terminal_at, kr.expires_at) as ended_at
      from public.knowledge_requests kr
     where kr.workspace_id = private.current_workspace_id()
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = p_agent_participant_id
       and kr.requester_participant_id = any(p_asker_participant_ids)
       and least(kr.terminal_at, kr.expires_at) <= pg_catalog.clock_timestamp()
       and least(kr.terminal_at, kr.expires_at) > pg_catalog.clock_timestamp() - interval '7 days'
     order by kr.requester_participant_id, least(kr.terminal_at, kr.expires_at) desc
  )
  select n.requester_participant_id, n.origin_message_id
    from newest n
   where exists (
       select 1 from public.conversation_members cm
        where cm.workspace_id = private.current_workspace_id()
          and cm.conversation_id = p_conversation_id
          and cm.participant_id = n.requester_participant_id
          and cm.revoked_at is null
     )
     and (
       private.participant_side(p_agent_participant_id, n.requester_participant_id) <> 'mine'
       or exists (
         select 1 from private.pending_answers held
          where held.workspace_id = private.current_workspace_id()
            and held.knowledge_request_id = n.id
       )
     )
     and not exists (
       select 1 from public.knowledge_responses r
        where r.workspace_id = private.current_workspace_id()
          and r.knowledge_request_id = n.id
          and r.outcome in ('answered', 'partial')
     )
     and not exists (
       select 1 from private.pending_answers yes
        where yes.workspace_id = private.current_workspace_id()
          and yes.conversation_id = p_conversation_id
          and yes.agent_participant_id = p_agent_participant_id
          and yes.reply_to_participant_id = n.requester_participant_id
          and yes.status in ('sent', 'changed')
          and yes.decided_at >= n.ended_at
     )
   order by n.ended_at desc
$$;

create or replace function private.text_of_message(p_blocks jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.btrim(
      pg_catalog.string_agg(b.value ->> 'text', E'\n\n' order by b.ordinality), E' \t\r\n')
    from pg_catalog.jsonb_array_elements(p_blocks) with ordinality as b
   where b.value ->> 'type' = 'text'
$$;

create or replace function private.hash_message_text(p_blocks jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(private.text_of_message(p_blocks), 'UTF8')), 'hex')
$$;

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
         select recent.id, recent.sender_participant_id
           from (
             select said.id, said.sequence, said.sender_participant_id, said.kind
               from public.messages said
              where said.workspace_id = v_workspace_id
                and said.conversation_id = p_conversation_id
                and said.sequence < place.before_sequence
                and said.id <> p_message_id
                and (said.thread_root_message_id is null or said.broadcast_to_channel)
                and said.deleted_at is null
              order by said.sequence desc
              limit 50
           ) recent
          where recent.sender_participant_id <> p_agent_participant_id
             or recent.kind = 'knowledge_response'
             or exists (
               select 1 from private.pending_answers pa
                where pa.workspace_id = v_workspace_id
                  and pa.message_id = recent.id
             )
          order by recent.sequence desc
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

create or replace function private.remember_removed_mention()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform pg_catalog.set_config('nech.removed_mentions',
    coalesce(pg_catalog.current_setting('nech.removed_mentions', true), '')
      || old.message_id::text || '/' || old.mentioned_participant_id::text || ',', true);
  return null;
end;
$$;

create or replace function private.is_share_notice(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_idempotency_key text
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_idempotency_key like 'share-notice:%' and exists (
    select 1 from public.invitations i
     where i.workspace_id = private.current_workspace_id()
       and i.conversation_id = p_conversation_id
       and i.created_by_participant_id = p_sender_participant_id
       and i.created_at >= pg_catalog.transaction_timestamp()
       and p_idempotency_key = 'share-notice:' || i.id::text
  )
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
       and pa.agent_participant_id = v_message.sender_participant_id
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

create or replace function private.append_or_hold_message_in_tx(
  p_conversation_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_webhook_provider text,
  p_webhook_connection_id uuid,
  p_webhook_event_id text,
  p_artefact_version_ids uuid[],
  p_causation_id uuid,
  p_correlation_id uuid,
  p_sender_harness text
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer,
  replayed boolean,
  thread_root_message_id uuid,
  broadcast_to_channel boolean,
  mention_participant_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_agent_id uuid := private.current_participant_id();
  v_reason text;
  v_why text;
  v_reply_to uuid;
  v_mentioned uuid[];
  v_open_question text;
  v_text text;
  v_answer_hash text;
  v_earlier private.pending_answers%rowtype;
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'machine'
     or private.is_active_principal() is not true
     or not private.has_scope('messages:send') then
    return query
      select a.* from private.append_message_in_tx(
        p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
        p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
        p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
    return;
  end if;

  replayed := false;
  inbox_count := 0;
  thread_root_message_id := p_thread_root_message_id;
  broadcast_to_channel := p_broadcast_to_channel;
  mention_participant_ids := coalesce(p_mention_participant_ids, '{}'::uuid[]);

  for v_round in 1..2 loop
    select * into v_earlier
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and pa.knowledge_request_id is null
       and pa.idempotency_key = p_idempotency_key
       and pa.status <> 'ended'
       and (pa.status <> 'waiting' or pa.expires_at > pg_catalog.clock_timestamp())
     order by pa.created_at desc
     limit 1;
    if found then
      if v_earlier.payload_hash <> p_payload_hash then
        outcome := 'idempotency_conflict';
        return next;
        return;
      end if;
      replayed := true;
      posted_at := v_earlier.created_at;
      message_id := v_earlier.message_id;
      outcome := case v_earlier.status
        when 'waiting' then 'waits_for_person'
        when 'refused' then 'message_was_refused'
        when 'changed' then 'person_changed'
        else 'ok'
      end;
      if message_id is not null then
        select m.sequence, m.posted_at into sequence, posted_at
          from public.messages m
         where m.workspace_id = v_workspace_id
           and m.id = v_earlier.message_id;
      end if;
      return next;
      return;
    end if;
    exit when v_round = 2;

    begin
      return query
        select a.* from private.append_message_in_tx(
          p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
          p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
          p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
      return;
    exception when sqlstate 'NB403' then
      get stacked diagnostics v_reason = message_text;
    end;
    if v_reason = 'message_was_refused' then
      outcome := 'message_was_refused';
      return next;
      return;
    end if;
    if v_reason not like 'message_waits_for_person:%' then
      raise exception using message = v_reason, errcode = 'NB403';
    end if;
    v_reply_to := pg_catalog.split_part(v_reason, ':', 2)::uuid;
    v_why := pg_catalog.split_part(v_reason, ':', 3);
    v_mentioned := mention_participant_ids || private.find_inline_mentions(p_conversation_id, p_blocks);
    if v_why = 'next' and v_reply_to = any(v_mentioned) then
      v_why := 'mentions';
    end if;
    v_answer_hash := private.hash_message_text(p_blocks);
    select 'answer_waits_for_person:' || kr.id::text || ':'
        || case when kr.waiting_for_person_since is null then 'open' else 'waiting' end
      into v_open_question
      from public.knowledge_requests kr
     where kr.workspace_id = v_workspace_id
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = v_agent_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
       and (
         kr.requester_participant_id = any(v_mentioned)
         or exists (
           select 1 from private.pending_answers same
            where same.workspace_id = kr.workspace_id
              and same.knowledge_request_id = kr.id
              and same.status = 'waiting'
              and same.answer_hash = v_answer_hash
         )
       )
       and exists (select 1 from private.unpermitted_answer_audience(kr.id))
     order by kr.created_at desc
     limit 1;
    if found then
      raise exception using message = v_open_question, errcode = 'NB403';
    end if;

    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id in (v_agent_id, v_reply_to)
     order by p.id::text asc
     for share;
    if not exists (
      select 1 from public.participants p
       where p.workspace_id = v_workspace_id and p.id = v_agent_id and p.revoked_at is null
    ) then
      outcome := 'forbidden_participant';
      return next;
      return;
    end if;
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id
     for no key update;
  end loop;

  v_text := private.text_of_message(p_blocks);
  if v_text is null or pg_catalog.char_length(v_text) not between 1 and 12000 then
    outcome := 'message_too_long_to_wait';
    return next;
    return;
  end if;
  v_now := pg_catalog.clock_timestamp();

  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = v_now
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and pa.expires_at <= v_now;

  update private.pending_answers pa
     set newer_text_at = case when pa.payload_hash = p_payload_hash then pa.newer_text_at else v_now end
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.thread_root_message_id is not distinct from p_thread_root_message_id
     and pa.reply_to_participant_id = v_reply_to
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
  returning pa.payload_hash = p_payload_hash into replayed;
  if found then
    outcome := case when replayed then 'waits_for_person' else 'message_already_waits' end;
    return next;
    return;
  end if;
  replayed := false;

  insert into private.pending_answers (
    workspace_id, conversation_id, agent_participant_id, outcome, answer, as_of_at,
    idempotency_key, payload_hash, answer_hash, created_at, expires_at,
    reply_to_participant_id, reply_reason, reply_to_message_id, thread_root_message_id, broadcast_to_channel,
    causation_id, correlation_id, mention_participant_ids, artefact_version_ids, sender_harness
  ) values (
    v_workspace_id, p_conversation_id, v_agent_id, 'answered', v_text, v_now,
    p_idempotency_key, p_payload_hash, v_answer_hash, v_now, v_now + interval '7 days',
    v_reply_to, v_why, nullif(pg_catalog.split_part(v_reason, ':', 4), '')::uuid,
    p_thread_root_message_id, p_broadcast_to_channel,
    p_causation_id, p_correlation_id, mention_participant_ids, coalesce(p_artefact_version_ids, '{}'::uuid[]),
    p_sender_harness
  );
  outcome := 'waits_for_person';
  posted_at := v_now;
  return next;
end;
$$;

create or replace function private.end_pending_answers_of_agent()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_claim text := pg_catalog.current_setting('nech.workspace_id', true);
  v_question_id uuid;
begin
  if (old.owner_participant_id is null or new.owner_participant_id is not distinct from old.owner_participant_id)
     and (old.revoked_at is not null or new.revoked_at is null) then
    return null;
  end if;
  perform pg_catalog.set_config('nech.workspace_id', new.workspace_id::text, true);
  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = pg_catalog.clock_timestamp()
   where pa.workspace_id = new.workspace_id
     and pa.agent_participant_id = new.id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting';
  for v_question_id in
    select kr.id
      from public.knowledge_requests kr
     where kr.workspace_id = new.workspace_id
       and kr.id in (
         select pa.knowledge_request_id
           from private.pending_answers pa
          where pa.workspace_id = new.workspace_id
            and pa.agent_participant_id = new.id
            and pa.status = 'waiting'
       )
     order by kr.id
     for no key update
  loop
    update private.pending_answers pa
       set status = 'ended',
           answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
           decided_at = pg_catalog.clock_timestamp()
     where pa.workspace_id = new.workspace_id
       and pa.knowledge_request_id = v_question_id
       and pa.status = 'waiting';
    begin
      update public.knowledge_requests kr
         set waiting_for_person_since = null, updated_at = pg_catalog.clock_timestamp()
       where kr.workspace_id = new.workspace_id
         and kr.id = v_question_id;
    exception when sqlstate 'NB402' then
      null;
    end;
  end loop;
  perform pg_catalog.set_config('nech.workspace_id', coalesce(v_workspace_claim, ''), true);
  return null;
end;
$$;

create or replace function private.end_pending_answer_with_question()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if old.status <> 'open' or (new.status = 'open' and new.question = old.question) then
    return null;
  end if;
  update private.pending_answers pa
     set status = 'ended',
         answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
         decided_at = coalesce(new.terminal_at, new.updated_at)
   where pa.workspace_id = new.workspace_id
     and pa.knowledge_request_id = new.id
     and pa.status = 'waiting';
  if new.status = 'open' then
    update public.knowledge_requests kr
       set status = 'cancelled', terminal_at = new.updated_at, waiting_for_person_since = null
     where kr.workspace_id = new.workspace_id
       and kr.id = new.id;
  end if;
  return null;
end;
$$;

create or replace function private.end_messages_below_removed_data()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = new.redacted_at
   where pa.workspace_id = new.workspace_id
     and pa.conversation_id = new.conversation_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and new.id in (pa.thread_root_message_id, pa.causation_id, pa.reply_to_message_id);
  return null;
end;
$$;

create or replace function private.record_knowledge_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_removal boolean;
  v_actor_id uuid;
begin
  if tg_table_name = 'knowledge_requests' then
    if tg_op = 'INSERT' then
      insert into public.audit_events (
        workspace_id,
        actor_kind,
        actor_participant_id,
        event_type,
        entity_type,
        entity_id,
        metadata
      ) values (
        new.workspace_id,
        'participant',
        new.requester_participant_id,
        'knowledge.asked',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'recipient_participant_id', new.recipient_participant_id,
          'persistence_preference', new.persistence_preference
        )
      );
      return new;
    end if;

    if old.status is distinct from new.status and new.status = 'cancelled' then
      v_is_removal := private.compliance_op_active('redact', new.workspace_id);
      v_actor_id := case when v_is_removal then private.current_participant_id() else new.requester_participant_id end;
      insert into public.audit_events (
        workspace_id,
        actor_kind,
        actor_participant_id,
        event_type,
        entity_type,
        entity_id,
        metadata
      ) values (
        new.workspace_id,
        case when v_actor_id is null then 'system_worker' else 'participant' end,
        v_actor_id,
        'knowledge.cancelled',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'from', old.status,
          'to', new.status
        ) || case when v_is_removal then '{"cause": "data_removed"}'::jsonb else '{}'::jsonb end
      );
      return new;
    end if;

    if old.status is distinct from new.status and new.status = 'expired' then
      insert into public.audit_events (
        workspace_id,
        actor_kind,
        actor_participant_id,
        event_type,
        entity_type,
        entity_id,
        metadata
      ) values (
        new.workspace_id,
        'system_worker',
        null,
        'knowledge.expired',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'from', old.status,
          'to', new.status,
          'trigger', new.expiry_trigger
        )
      );
      return new;
    end if;

    return new;
  end if;

  if tg_table_name = 'knowledge_responses' then
    insert into public.audit_events (
      workspace_id,
      actor_kind,
      actor_participant_id,
      event_type,
      entity_type,
      entity_id,
      metadata
    ) values (
      new.workspace_id,
      'participant',
      new.responder_participant_id,
      'knowledge.answered:' || new.outcome,
      'knowledge_request',
      new.knowledge_request_id,
      pg_catalog.jsonb_build_object(
        'conversation_id', new.conversation_id,
        'response_id', new.id,
        'outcome', new.outcome,
        'source_count', pg_catalog.jsonb_array_length(new.sources)
      )
    );
    return new;
  end if;

  return new;
end;
$$;

create or replace function private.record_pending_answer_audit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status = old.status then
    return null;
  end if;
  insert into public.audit_events (
    workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata
  ) values (
    new.workspace_id,
    case when new.status = 'ended' then 'system_worker' else 'participant' end,
    case new.status when 'waiting' then new.agent_participant_id when 'ended' then null
      else new.decided_by_participant_id end,
    'pending_answer.' || new.status,
    case when new.knowledge_request_id is null then 'conversation' else 'knowledge_request' end,
    coalesce(new.knowledge_request_id, new.conversation_id),
    pg_catalog.jsonb_build_object(
      'conversation_id', new.conversation_id,
      'agent_participant_id', new.agent_participant_id
    ) || case when new.status = 'ended' and private.compliance_op_active('redact', new.workspace_id)
      then '{"cause": "data_removed"}'::jsonb else '{}'::jsonb end
  );
  return null;
end;
$$;

create or replace function private.end_due_pending_messages_for_worker(p_limit integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_due jsonb;
  v_item jsonb;
  v_count integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception 'p_limit must be between 1 and 500' using errcode = '22023';
  end if;
  if private.current_workspace_id() is not null then
    raise exception 'the sweep runs with no workspace' using errcode = '42501';
  end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('workspace', due.workspace_id, 'id', due.id)) into v_due
    from (
      select pa.workspace_id, pa.id
        from private.pending_answers pa
       where pa.status = 'waiting'
         and pa.knowledge_request_id is null
         and pa.expires_at <= pg_catalog.clock_timestamp()
       order by pa.expires_at, pa.id
       limit p_limit
    ) due;
  for v_item in select value from pg_catalog.jsonb_array_elements(coalesce(v_due, '[]'::jsonb)) loop
    perform pg_catalog.set_config('nech.workspace_id', v_item ->> 'workspace', true);
    perform 1
      from private.pending_answers pa
     where pa.workspace_id = (v_item ->> 'workspace')::uuid
       and pa.id = (v_item ->> 'id')::uuid
       and pa.status = 'waiting'
     for update skip locked;
    if found then
      update private.pending_answers pa
         set status = 'ended', answer = null, decided_at = pg_catalog.clock_timestamp()
       where pa.workspace_id = (v_item ->> 'workspace')::uuid
         and pa.id = (v_item ->> 'id')::uuid;
      v_count := v_count + 1;
    end if;
  end loop;
  perform pg_catalog.set_config('nech.workspace_id', '', true);
  return v_count;
end;
$$;

create or replace function private.let_ais_answer_guest_in_tx(p_invitation_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    return 'forbidden';
  end if;
  update public.invitations i
     set ais_answer_alone = true
   where i.workspace_id = private.current_workspace_id()
     and i.id = p_invitation_id
     and i.created_by_participant_id = private.current_participant_id()
     and i.redeemed_at is null
     and i.revoked_at is null;
  return case when found then 'ok' else 'invitation_unavailable' end;
end;
$$;

create or replace function private.permit_ais_for_new_guest()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if new.role <> 'guest' then
    return null;
  end if;
  insert into private.answer_permissions (
    workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id, granted_by_participant_id
  )
  select new.workspace_id, ai.id, 'guest', new.conversation_id, new.participant_id, i.created_by_participant_id
    from public.contacts ct
    join public.invitations i
      on i.workspace_id = ct.workspace_id
     and i.id = ct.invitation_id
     and i.conversation_id = new.conversation_id
     and i.ais_answer_alone
    join public.participants ai
      on ai.workspace_id = i.workspace_id
     and ai.kind = 'agent'
     and ai.owner_participant_id = i.created_by_participant_id
     and ai.revoked_at is null
    join public.conversation_members cm
      on cm.workspace_id = ai.workspace_id
     and cm.participant_id = ai.id
     and cm.conversation_id = new.conversation_id
     and cm.revoked_at is null
   where ct.workspace_id = new.workspace_id
     and ct.participant_id = new.participant_id
  on conflict do nothing;
  return null;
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
  if new.knowledge_request_id is not null then
    return null;
  end if;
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

create or replace function private.find_inline_mentions(p_conversation_id uuid, p_blocks jsonb)
returns uuid[]
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(pg_catalog.array_agg(distinct p.id), '{}'::uuid[])
    from private.extract_inline_mention_tokens(p_blocks, 50) t
    join public.participants p
      on p.workspace_id = private.current_workspace_id()
     and p.revoked_at is null
     and (p.handle = t.handle or p.id = t.participant_id)
    join public.conversation_members cm
      on cm.workspace_id = p.workspace_id
     and cm.participant_id = p.id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
   where p.kind <> 'external_contact' or exists (
     select 1 from public.contacts ct
      where ct.workspace_id = p.workspace_id and ct.participant_id = p.id and ct.status = 'active')
$$;

create or replace function private.pending_message_blocker(p_pending_answer_id uuid)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(
      private.pending_answer_blocker(pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id),
      case when exists (
        select 1 from public.messages root
         where root.workspace_id = pa.workspace_id
           and root.id = pa.thread_root_message_id
           and root.deleted_at is not null
      ) then 'thread_gone' end,
      case when pg_catalog.cardinality(pa.artefact_version_ids) <> (
        select count(*) from private.describe_artefact_versions(pa.artefact_version_ids, '{}'::uuid[])
      ) then 'file_gone' end)
    from private.pending_answers pa
   where pa.workspace_id = private.current_workspace_id()
     and pa.id = p_pending_answer_id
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
          select pg_catalog.left(pg_catalog.string_agg(b.value ->> 'text', E'\n'), 2000) as text, m.posted_at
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

create or replace function private.decide_pending_message_in_tx(
  p_pending_answer_id uuid,
  p_decision text,
  p_answer text,
  p_always text,
  p_seen_key text,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  status text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  decided_at timestamptz,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_answer text := pg_catalog.btrim(p_answer, E' \t\r\n');
  v_hash text;
  v_now timestamptz;
  v_peek record;
  v_caller public.participants%rowtype;
  v_agent public.participants%rowtype;
  v_pending private.pending_answers%rowtype;
  v_status text;
  v_blocker text;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
  v_files jsonb := '[]'::jsonb;
  v_blocks jsonb;
  v_core record;
begin
  replayed := false;
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    outcome := 'forbidden';
    return next;
    return;
  end if;
  if p_pending_answer_id is null
     or p_decision is null or p_decision not in ('send', 'refuse')
     or (p_always is not null and p_always not in ('chat', 'workspace'))
     or p_seen_key is null
     or p_idempotency_key is null or pg_catalog.char_length(p_idempotency_key) not between 1 and 256
     or (p_answer is not null and pg_catalog.char_length(v_answer) not between 1 and 12000)
     or (p_decision = 'refuse' and (p_answer is not null or p_always is not null)) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'decision', p_decision,
      'answer', v_answer, 'always', p_always, 'seenKey', p_seen_key
    )::text, 'UTF8')), 'hex');

  select pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id into v_peek
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id
     and pa.knowledge_request_id is null;
  if not found then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  perform 1 from public.contacts ct
   where ct.workspace_id = v_workspace_id and ct.participant_id = v_peek.reply_to_participant_id
   order by ct.id::text asc for share;
  perform 1 from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id in (v_caller_id, v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by p.id::text asc for share;
  select * into v_caller from public.participants p where p.workspace_id = v_workspace_id and p.id = v_caller_id;
  select * into v_agent from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_peek.agent_participant_id;
  if v_caller.revoked_at is not null
     or private.may_act_as_participant(v_caller.id, v_caller.role, v_agent.kind, v_agent.owner_participant_id) is not true then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;
  perform 1 from public.conversations c
   where c.workspace_id = v_workspace_id and c.id = v_peek.conversation_id for no key update;
  perform 1 from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id in (v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by cm.participant_id::text asc for share;
  select * into v_pending from private.pending_answers pa
   where pa.workspace_id = v_workspace_id and pa.id = p_pending_answer_id for update;

  status := v_pending.status;
  decided_at := v_pending.decided_at;
  if v_pending.decision_key = p_idempotency_key and v_pending.decided_by_participant_id = v_caller_id then
    if v_pending.decision_hash <> v_hash then
      outcome := 'idempotency_conflict';
      return next;
      return;
    end if;
    outcome := 'ok';
    replayed := true;
    message_id := v_pending.message_id;
    return next;
    return;
  end if;

  select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
      coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
    into v_is_member_reader, v_guest_ids
    from private.message_audience(v_pending.agent_participant_id, v_pending.conversation_id,
      v_pending.thread_root_message_id, v_pending.reply_to_participant_id) q;
  if pg_catalog.cardinality(v_pending.artefact_version_ids) > 0 then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'type', 'artefact_ref', 'artefactId', v.artefact_id, 'versionId', v.version_id,
          'versionNumber', v.version_number, 'filename', v.filename,
          'detectedMimeType', v.detected_mime_type, 'sizeBytes', v.size_bytes, 'sha256', v.sha256)
        order by pg_catalog.array_position(v_pending.artefact_version_ids, v.version_id)), '[]'::jsonb)
      into v_files
      from private.lock_and_verify_clean_artefact_versions_in_tx(
        v_pending.artefact_version_ids, v_pending.conversation_id) v;
  end if;
  v_blocker := coalesce(private.pending_message_blocker(v_pending.id),
    case when pg_catalog.jsonb_array_length(v_files) <> pg_catalog.cardinality(v_pending.artefact_version_ids)
      then 'file_gone' end);
  v_now := pg_catalog.clock_timestamp();
  outcome := case
    when v_pending.status in ('sent', 'changed', 'refused') then 'already_decided'
    when v_pending.status = 'ended' or v_pending.expires_at <= v_now then 'question_ended'
    when v_blocker is not null then v_blocker
    when private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids)
      <> p_seen_key then 'stale_view'
    when p_always = 'workspace' and not (v_is_member_reader and v_guest_ids = '{}'::uuid[]) then 'invalid_input'
    else 'ok'
  end;
  if outcome <> 'ok' and not (p_decision = 'refuse' and outcome is not distinct from v_blocker) then
    return next;
    return;
  end if;

  if p_always is not null then
    insert into private.answer_permissions (
      workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id,
      granted_by_participant_id, granted_at
    )
    select v_workspace_id, v_agent.id, q.audience,
        case when p_always = 'chat' then v_pending.conversation_id end, q.guest_participant_id, v_caller_id, v_now
      from (
        select 'members'::text as audience, null::uuid as guest_participant_id where v_is_member_reader
        union all
        select 'guest'::text, g from pg_catalog.unnest(v_guest_ids) as g
      ) q
    on conflict do nothing;
  end if;

  v_status := case when p_decision = 'refuse' then 'refused' when v_answer is null then 'sent' else 'changed' end;
  if v_status <> 'refused' then
    message_id := pg_catalog.gen_random_uuid();
  end if;
  update private.pending_answers pa
     set status = v_status, answer = null, message_id = decide_pending_message_in_tx.message_id,
         answer_hash = case when v_blocker = 'file_gone'
           then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pa.id::text, 'UTF8')), 'hex')
           else pa.answer_hash end,
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status <> 'refused' then
    v_blocks := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('type', 'text', 'text', coalesce(v_answer, v_pending.answer)))
      || v_files;
    select * into strict v_core
      from private.append_message_core_with_refs_in_tx(
        v_pending.conversation_id, v_pending.agent_participant_id, message_id,
        v_pending.idempotency_key, v_pending.payload_hash, v_blocks, 'message',
        null, null, v_pending.correlation_id, v_pending.causation_id, v_pending.thread_root_message_id,
        v_pending.broadcast_to_channel, array(
          select cm.participant_id
            from public.conversation_members cm
            join public.participants p
              on p.workspace_id = cm.workspace_id
             and p.id = cm.participant_id
             and p.revoked_at is null
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = v_pending.conversation_id
             and cm.participant_id = any(v_pending.mention_participant_ids)
             and cm.revoked_at is null
             and (p.kind <> 'external_contact' or p.id in (select private.guests_in_chat(v_pending.conversation_id)))
        ), null,
        private.find_inline_mentions(v_pending.conversation_id, v_blocks), null, null, v_pending.sender_harness);
    sequence := v_core.sequence;
    outbox_id := v_core.outbox_id;
  end if;
  outcome := 'ok';
  status := v_status;
  decided_at := v_now;
  return next;
end;
$$;

grant create on schema private to nech_knowledge_writer, nech_connect_writer, nech_audit_writer, nech_message_writer;
alter function private.can_guest_read_place(uuid, uuid, uuid) owner to nech_message_writer;
alter function private.guests_who_read(uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.guests_in_chat(uuid) owner to nech_knowledge_writer;
alter function private.pending_answer_blocker(uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.is_share_notice(uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.answer_audience(uuid) owner to nech_knowledge_writer;
alter function private.is_reader_permitted(uuid, uuid, text, uuid, boolean) owner to nech_knowledge_writer;
alter function private.unpermitted_answer_audience(uuid) owner to nech_knowledge_writer;
alter function private.message_audience(uuid, uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.unpermitted_message_audience(uuid, uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.find_askers_without_answer(uuid, uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.find_outsiders_of_message(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text) owner to nech_knowledge_writer;
alter function private.refuse_message_in_place_of_answer() owner to nech_knowledge_writer;
alter function private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.end_pending_answers_of_agent() owner to nech_knowledge_writer;
alter function private.find_inline_mentions(uuid, jsonb) owner to nech_knowledge_writer;
alter function private.pending_message_blocker(uuid) owner to nech_knowledge_writer;
alter function private.list_pending_messages_in_tx(integer) owner to nech_knowledge_writer;
alter function private.decide_pending_message_in_tx(uuid, text, text, text, text, text) owner to nech_knowledge_writer;
alter function private.text_of_message(jsonb) owner to nech_knowledge_writer;
alter function private.hash_message_text(jsonb) owner to nech_knowledge_writer;
alter function private.end_due_pending_messages_for_worker(integer) owner to nech_knowledge_writer;
alter function private.permit_ais_for_new_guest() owner to nech_knowledge_writer;
alter function private.notify_pending_message() owner to nech_knowledge_writer;
alter function private.end_messages_below_removed_data() owner to nech_knowledge_writer;
alter function private.let_ais_answer_guest_in_tx(uuid) owner to nech_connect_writer;
alter function private.record_pending_answer_audit() owner to nech_audit_writer;
revoke create on schema private from nech_knowledge_writer, nech_connect_writer, nech_audit_writer, nech_message_writer;

revoke all on function
  private.can_guest_read_place(uuid, uuid, uuid),
  private.guests_who_read(uuid, uuid, uuid),
  private.guests_in_chat(uuid),
  private.pending_answer_blocker(uuid, uuid, uuid),
  private.remember_removed_mention(),
  private.is_share_notice(uuid, uuid, text),
  private.answer_audience(uuid),
  private.is_reader_permitted(uuid, uuid, text, uuid, boolean),
  private.unpermitted_answer_audience(uuid),
  private.message_audience(uuid, uuid, uuid, uuid),
  private.unpermitted_message_audience(uuid, uuid, uuid, uuid),
  private.find_askers_without_answer(uuid, uuid, uuid[]),
  private.find_outsiders_of_message(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text),
  private.refuse_message_in_place_of_answer(),
  private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text),
  private.end_pending_answers_of_agent(),
  private.find_inline_mentions(uuid, jsonb),
  private.pending_message_blocker(uuid),
  private.list_pending_messages_in_tx(integer),
  private.decide_pending_message_in_tx(uuid, text, text, text, text, text),
  private.text_of_message(jsonb),
  private.hash_message_text(jsonb),
  private.end_due_pending_messages_for_worker(integer),
  private.permit_ais_for_new_guest(),
  private.notify_pending_message(),
  private.end_messages_below_removed_data(),
  private.let_ais_answer_guest_in_tx(uuid),
  private.record_pending_answer_audit()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

drop policy if exists pending_answers_due_for_worker on private.pending_answers;
create policy pending_answers_due_for_worker on private.pending_answers
  for select to nech_knowledge_writer
  using (
    private.current_workspace_id() is null
    and status = 'waiting'
    and knowledge_request_id is null
    and expires_at <= clock_timestamp()
  );

drop policy if exists invitations_select_knowledge_writer on public.invitations;
create policy invitations_select_knowledge_writer on public.invitations
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop trigger if exists message_mentions_remember_removed on public.message_mentions;
create trigger message_mentions_remember_removed
  after delete on public.message_mentions
  for each row
  execute function private.remember_removed_mention();

drop trigger if exists conversation_members_permit_ais on public.conversation_members;
create trigger conversation_members_permit_ais
  after insert on public.conversation_members
  for each row
  execute function private.permit_ais_for_new_guest();

drop trigger if exists pending_answers_notify_message on private.pending_answers;
create trigger pending_answers_notify_message
  after insert or update of status, newer_text_at on private.pending_answers
  for each row
  execute function private.notify_pending_message();

create or replace trigger messages_end_waiting_below_removed_data
  after update of redacted_at on public.messages
  for each row
  when (((old.redacted_at is null) and (new.redacted_at is not null)))
  execute function private.end_messages_below_removed_data();

grant execute on function private.can_guest_read_place(uuid, uuid, uuid) to nech_knowledge_writer;
grant execute on function private.current_participant_id() to nech_audit_writer;
grant execute on function private.read_uuid_claim(text) to nech_audit_writer;
grant select (workspace_id, id, conversation_id, created_by_participant_id, ais_answer_alone, created_at) on table public.invitations to nech_knowledge_writer;
grant update (ais_answer_alone) on table public.invitations to nech_connect_writer;
grant execute on function private.end_due_pending_messages_for_worker(integer) to nech_worker_runtime;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) to nech_knowledge_writer;
grant execute on function private.extract_inline_mention_tokens(jsonb, integer) to nech_knowledge_writer;
grant execute on function private.lock_and_verify_clean_artefact_versions_in_tx(uuid[], uuid) to nech_knowledge_writer;
grant execute on function private.let_ais_answer_guest_in_tx(uuid) to nech_tenant;
grant execute on function private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) to nech_tenant;
grant execute on function private.list_pending_messages_in_tx(integer) to nech_tenant;
grant execute on function private.decide_pending_message_in_tx(uuid, text, text, text, text, text) to nech_tenant;

drop function if exists private.questions_ended_without_yes(uuid, uuid);

do $removed$
declare
  v_workspace_id uuid;
begin
  for v_workspace_id in
    select distinct kr.workspace_id
      from public.knowledge_requests kr
      join public.messages origin
        on origin.workspace_id = kr.workspace_id
       and origin.id = kr.origin_message_id
     where kr.status = 'open'
       and origin.redacted_at is not null
  loop
    perform private.begin_compliance_op('redact', v_workspace_id);
    update public.knowledge_requests kr
       set status = 'cancelled', terminal_at = pg_catalog.clock_timestamp(),
           updated_at = pg_catalog.clock_timestamp(), waiting_for_person_since = null
      from public.messages origin
     where kr.workspace_id = v_workspace_id
       and kr.status = 'open'
       and origin.workspace_id = kr.workspace_id
       and origin.id = kr.origin_message_id
       and origin.redacted_at is not null;
    perform private.end_compliance_op('redact', v_workspace_id);
  end loop;
end $removed$;

reset lock_timeout;
