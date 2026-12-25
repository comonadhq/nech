set lock_timeout = '5s';

alter table public.knowledge_responses validate constraint knowledge_responses_decider_fkey;
alter table public.knowledge_responses validate constraint knowledge_responses_person_decision_check;

alter table private.pending_answers
  alter column knowledge_request_id drop not null,
  add column if not exists reply_to_participant_id uuid,
  add column if not exists reply_to_message_id uuid,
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
  ),
  add constraint pending_answers_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  add constraint pending_answers_sender_fkey foreign key (workspace_id, agent_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  add constraint pending_answers_reply_to_fkey foreign key (workspace_id, reply_to_participant_id)
    references public.participants (workspace_id, id) on delete cascade;

create unique index if not exists pending_messages_waiting_key
  on private.pending_answers (workspace_id, agent_participant_id, conversation_id, thread_root_message_id)
  nulls not distinct
  where status = 'waiting' and knowledge_request_id is null;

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
  select 'guest'::text, g.id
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
   where cm.workspace_id = private.current_workspace_id()
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and case
       when p_thread_root_message_id is null then cm.history_mode <> 'thread_only'
       else private.is_message_in_member_window(
         cm.workspace_id, cm.conversation_id, g.id, p_thread_root_message_id)
     end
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

create or replace function private.find_asker_without_answer(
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
   where private.participant_side(p_agent_participant_id, n.requester_participant_id) <> 'mine'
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
   limit 1
$$;

create or replace function private.find_outsider_of_reply(
  p_message public.messages,
  p_mentioned_participant_id uuid
)
returns table (participant_id uuid, message_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_mentioned uuid[];
  v_is_direct boolean;
  v_question public.knowledge_requests%rowtype;
begin
  select pg_catalog.array_remove(pg_catalog.array_agg(mm.mentioned_participant_id), null) into v_mentioned
    from public.message_mentions mm
   where mm.workspace_id = p_message.workspace_id
     and mm.message_id = p_message.id;
  v_mentioned := coalesce(v_mentioned, '{}'::uuid[])
    || case when p_mentioned_participant_id is null then '{}'::uuid[] else array[p_mentioned_participant_id] end;

  return query
    select said.sender_participant_id, said.id
      from public.messages said
      join public.participants g
        on g.workspace_id = said.workspace_id
       and g.id = said.sender_participant_id
       and g.kind = 'external_contact'
     where said.workspace_id = p_message.workspace_id
       and said.conversation_id = p_message.conversation_id
       and said.sequence < p_message.sequence
       and (
         said.id in (p_message.causation_id, p_message.thread_root_message_id)
         or said.thread_root_message_id = p_message.thread_root_message_id
         or (p_message.thread_root_message_id is null and said.sequence = (
           select max(earlier.sequence)
             from public.messages earlier
            where earlier.workspace_id = p_message.workspace_id
              and earlier.conversation_id = p_message.conversation_id
              and earlier.sequence < p_message.sequence
              and (earlier.thread_root_message_id is null or earlier.broadcast_to_channel)
         ))
       )
     order by said.sequence desc
     limit 1;
  if found then
    return;
  end if;

  return query
    select g.id, null::uuid
      from public.participants g
     where g.workspace_id = p_message.workspace_id
       and g.id = any(v_mentioned)
       and g.kind = 'external_contact'
     order by g.id
     limit 1;
  if found then
    return;
  end if;

  select kr.* into v_question
    from public.messages place
    join public.knowledge_requests kr
      on kr.workspace_id = place.workspace_id
     and kr.id = place.knowledge_request_id
     and kr.recipient_participant_id = p_message.sender_participant_id
     and least(kr.terminal_at, kr.expires_at) <= pg_catalog.clock_timestamp()
   where place.workspace_id = p_message.workspace_id
     and place.conversation_id = p_message.conversation_id
     and place.id in (p_message.thread_root_message_id, p_message.causation_id)
   order by kr.created_at desc
   limit 1;
  if found then
    participant_id := v_question.requester_participant_id;
    message_id := v_question.origin_message_id;
    return next;
    return;
  end if;

  select c.kind = 'dm' into v_is_direct
    from public.conversations c
   where c.workspace_id = p_message.workspace_id
     and c.id = p_message.conversation_id;
  return query
    select a.participant_id, a.message_id
      from private.find_asker_without_answer(
        p_message.sender_participant_id,
        p_message.conversation_id,
        case when v_is_direct then array(
          select cm.participant_id
            from public.conversation_members cm
           where cm.workspace_id = p_message.workspace_id
             and cm.conversation_id = p_message.conversation_id
             and cm.participant_id <> p_message.sender_participant_id
        ) else v_mentioned end
      ) a;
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
  v_mentioned uuid;
  v_question record;
  v_outsider record;
begin
  if tg_table_name = 'message_mentions' then
    select * into v_message
      from public.messages m
     where m.workspace_id = new.workspace_id
       and m.id = new.message_id;
    v_mentioned := (pg_catalog.to_jsonb(new) ->> 'mentioned_participant_id')::uuid;
  else
    v_message := new;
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
  )) then
    return new;
  end if;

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
         or kr.requester_participant_id = v_mentioned
         or exists (
           select 1 from public.message_mentions mm
            where mm.workspace_id = v_message.workspace_id
              and mm.message_id = v_message.id
              and mm.mentioned_participant_id = kr.requester_participant_id
         )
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

  select * into v_outsider from private.find_outsider_of_reply(v_message, v_mentioned);
  if v_outsider.participant_id is not null and exists (
    select 1 from private.unpermitted_message_audience(
      v_message.sender_participant_id, v_message.conversation_id,
      v_message.thread_root_message_id, v_outsider.participant_id)
  ) then
    raise exception 'message_waits_for_person:%:%', v_outsider.participant_id, coalesce(v_outsider.message_id::text, '')
      using errcode = 'NB403';
  end if;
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
  v_reply_to uuid;
  v_reply_message uuid;
  v_text text;
  v_answer_hash text;
  v_earlier private.pending_answers%rowtype;
  v_refusal text;
  v_now timestamptz;
begin
  begin
    return query
      select a.* from private.append_message_in_tx(
        p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
        p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
        p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
    return;
  exception when sqlstate 'NB403' then
    get stacked diagnostics v_reason = message_text;
    if v_reason not like 'message_waits_for_person:%' or private.current_principal_kind() is distinct from 'machine' then
      raise;
    end if;
  end;

  v_reply_to := pg_catalog.split_part(v_reason, ':', 2)::uuid;
  v_reply_message := nullif(pg_catalog.split_part(v_reason, ':', 3), '')::uuid;
  replayed := false;
  inbox_count := 0;
  thread_root_message_id := p_thread_root_message_id;
  broadcast_to_channel := p_broadcast_to_channel;
  mention_participant_ids := coalesce(p_mention_participant_ids, '{}'::uuid[]);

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

  select pg_catalog.btrim(pg_catalog.string_agg(b.value ->> 'text', E'\n\n' order by b.ordinality), E' \t\r\n')
    into v_text
    from pg_catalog.jsonb_array_elements(p_blocks) with ordinality as b;
  if v_text is null or pg_catalog.char_length(v_text) not between 1 and 12000 then
    outcome := 'message_too_long_to_wait';
    return next;
    return;
  end if;
  v_answer_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_text, 'UTF8')), 'hex');
  v_now := pg_catalog.clock_timestamp();

  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = v_now
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and pa.expires_at <= v_now;

  select * into v_earlier
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.knowledge_request_id is null
     and pa.idempotency_key = p_idempotency_key
     and pa.status <> 'ended'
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

  v_refusal := (
    select case when pg_catalog.bool_or(pa.status = 'refused' and pa.answer_hash = v_answer_hash) then 'message_was_refused'
        when pg_catalog.bool_or(pa.status = 'waiting'
          and pa.thread_root_message_id is not distinct from p_thread_root_message_id) then 'message_already_waits' end
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and pa.knowledge_request_id is null
  );
  if v_refusal is not null then
    update private.pending_answers pa
       set newer_text_at = v_now
     where v_refusal = 'message_already_waits'
       and pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and pa.thread_root_message_id is not distinct from p_thread_root_message_id
       and pa.knowledge_request_id is null
       and pa.status = 'waiting'
       and pa.answer_hash <> v_answer_hash;
    outcome := v_refusal;
    return next;
    return;
  end if;

  insert into private.pending_answers (
    workspace_id, conversation_id, agent_participant_id, outcome, answer, as_of_at,
    idempotency_key, payload_hash, answer_hash, created_at, expires_at,
    reply_to_participant_id, reply_to_message_id, thread_root_message_id, broadcast_to_channel,
    causation_id, correlation_id, mention_participant_ids, artefact_version_ids, sender_harness
  ) values (
    v_workspace_id, p_conversation_id, v_agent_id, 'answered', v_text, v_now,
    p_idempotency_key, p_payload_hash, v_answer_hash, v_now, v_now + interval '7 days',
    v_reply_to, v_reply_message, p_thread_root_message_id, p_broadcast_to_channel,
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
    )
  );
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
          said.text, said.posted_at, v_pending.answer,
          array(select f.filename from private.describe_artefact_versions(v_pending.artefact_version_ids) f),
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
          private.pending_answer_blocker(c.id, v_pending.agent_participant_id, v_pending.reply_to_participant_id),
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
  v_blocker := private.pending_answer_blocker(
    v_pending.conversation_id, v_agent.id, v_pending.reply_to_participant_id);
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
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status <> 'refused' then
    v_blocks := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('type', 'text', 'text', coalesce(v_answer, v_pending.answer)))
      || coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'type', 'artefact_ref', 'artefactId', v.artefact_id, 'versionId', v.version_id,
            'versionNumber', v.version_number, 'filename', v.filename,
            'detectedMimeType', v.detected_mime_type, 'sizeBytes', v.size_bytes, 'sha256', v.sha256)
          order by pg_catalog.array_position(v_pending.artefact_version_ids, v.version_id))
          from private.lock_and_verify_clean_artefact_versions_in_tx(
            v_pending.artefact_version_ids, v_pending.conversation_id) v
         where pg_catalog.cardinality(v_pending.artefact_version_ids) > 0
      ), '[]'::jsonb);
    select * into strict v_core
      from private.append_message_core_with_refs_in_tx(
        v_pending.conversation_id, v_pending.agent_participant_id, message_id,
        'pending:' || v_pending.id::text, v_pending.payload_hash, v_blocks, 'message',
        null, null, v_pending.correlation_id, v_pending.causation_id, v_pending.thread_root_message_id,
        v_pending.broadcast_to_channel, v_pending.mention_participant_ids, null,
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

grant create on schema private to nech_knowledge_writer, nech_audit_writer;
alter function private.is_reader_permitted(uuid, uuid, text, uuid, boolean) owner to nech_knowledge_writer;
alter function private.unpermitted_answer_audience(uuid) owner to nech_knowledge_writer;
alter function private.message_audience(uuid, uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.unpermitted_message_audience(uuid, uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.find_asker_without_answer(uuid, uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.find_outsider_of_reply(public.messages, uuid) owner to nech_knowledge_writer;
alter function private.refuse_message_in_place_of_answer() owner to nech_knowledge_writer;
alter function private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) owner to nech_knowledge_writer;
alter function private.end_pending_answers_of_agent() owner to nech_knowledge_writer;
alter function private.find_inline_mentions(uuid, jsonb) owner to nech_knowledge_writer;
alter function private.list_pending_messages_in_tx(integer) owner to nech_knowledge_writer;
alter function private.decide_pending_message_in_tx(uuid, text, text, text, text, text) owner to nech_knowledge_writer;
alter function private.record_pending_answer_audit() owner to nech_audit_writer;
revoke create on schema private from nech_knowledge_writer, nech_audit_writer;

revoke all on function
  private.is_reader_permitted(uuid, uuid, text, uuid, boolean),
  private.unpermitted_answer_audience(uuid),
  private.message_audience(uuid, uuid, uuid, uuid),
  private.unpermitted_message_audience(uuid, uuid, uuid, uuid),
  private.find_asker_without_answer(uuid, uuid, uuid[]),
  private.find_outsider_of_reply(public.messages, uuid),
  private.refuse_message_in_place_of_answer(),
  private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text),
  private.end_pending_answers_of_agent(),
  private.find_inline_mentions(uuid, jsonb),
  private.list_pending_messages_in_tx(integer),
  private.decide_pending_message_in_tx(uuid, text, text, text, text, text),
  private.record_pending_answer_audit()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) to nech_knowledge_writer;
grant execute on function private.extract_inline_mention_tokens(jsonb, integer) to nech_knowledge_writer;
grant execute on function private.lock_and_verify_clean_artefact_versions_in_tx(uuid[], uuid) to nech_knowledge_writer;
grant execute on function private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) to nech_tenant;
grant execute on function private.list_pending_messages_in_tx(integer) to nech_tenant;
grant execute on function private.decide_pending_message_in_tx(uuid, text, text, text, text, text) to nech_tenant;

drop function if exists private.questions_ended_without_yes(uuid, uuid);

reset lock_timeout;
