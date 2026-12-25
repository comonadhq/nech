set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.channels, public.knowledge_requests, public.knowledge_responses, public.message_mentions, public.messages, public.participants
        in access exclusive mode;
      lock table public.conversations, public.workspaces
        in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table public.knowledge_requests
  add column if not exists waiting_for_person_since timestamptz;

grant select (waiting_for_person_since) on table public.knowledge_requests to nech_tenant;
grant update (waiting_for_person_since) on table public.knowledge_requests to nech_knowledge_writer;

alter table public.knowledge_responses
  add column if not exists decided_by_participant_id uuid,
  add column if not exists person_decision text;

alter table public.knowledge_responses
  drop constraint if exists knowledge_responses_decider_fkey,
  drop constraint if exists knowledge_responses_person_decision_check;
alter table public.knowledge_responses
  add constraint knowledge_responses_decider_fkey foreign key (workspace_id, decided_by_participant_id)
    references public.participants (workspace_id, id) not valid,
  add constraint knowledge_responses_person_decision_check check (
    (decided_by_participant_id is null) = (person_decision is null)
    and (person_decision is null or person_decision in ('sent', 'changed', 'refused'))
  ) not valid;

grant select (decided_by_participant_id, person_decision) on table public.knowledge_responses to nech_tenant;

create table if not exists private.pending_answers (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  knowledge_request_id uuid not null,
  agent_participant_id uuid not null,
  outcome text not null,
  answer text,
  note text,
  sources jsonb not null default '[]'::jsonb,
  uncertainties text[] not null default '{}'::text[],
  as_of_at timestamptz not null,
  idempotency_key text not null,
  payload_hash text not null,
  answer_hash text not null,
  status text not null default 'waiting',
  decided_by_participant_id uuid,
  decided_at timestamptz,
  decision_key text,
  decision_hash text,
  created_at timestamptz not null default now(),
  constraint pending_answers_pkey primary key (id),
  constraint pending_answers_workspace_id_id_key unique (workspace_id, id),
  constraint pending_answers_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint pending_answers_question_fkey foreign key (workspace_id, conversation_id, knowledge_request_id)
    references public.knowledge_requests (workspace_id, conversation_id, id) on delete cascade,
  constraint pending_answers_agent_fkey foreign key (workspace_id, knowledge_request_id, agent_participant_id)
    references public.knowledge_requests (workspace_id, id, recipient_participant_id) on delete cascade,
  constraint pending_answers_decider_fkey foreign key (workspace_id, decided_by_participant_id)
    references public.participants (workspace_id, id),
  constraint pending_answers_outcome_check check (outcome in ('answered', 'partial')),
  constraint pending_answers_status_check check (status in ('waiting', 'sent', 'changed', 'refused', 'ended')),
  constraint pending_answers_text_check check (
    (status = 'waiting' and answer is not null and char_length(answer) between 1 and 12000)
    or (status <> 'waiting' and answer is null and note is null
      and sources = '[]'::jsonb and uncertainties = '{}'::text[])
  ),
  constraint pending_answers_note_check check (note is null or char_length(note) between 1 and 2000),
  constraint pending_answers_sources_check check (util.are_valid_knowledge_sources(sources)),
  constraint pending_answers_uncertainties_check check (util.are_valid_knowledge_uncertainties(uncertainties)),
  constraint pending_answers_decision_check check (
    (status in ('sent', 'changed', 'refused')) = (decided_by_participant_id is not null)
    and (decided_by_participant_id is null) = (decision_key is null)
    and (decision_key is null) = (decision_hash is null)
    and (status = 'waiting') = (decided_at is null)
  ),
  constraint pending_answers_key_check check (
    char_length(idempotency_key) between 1 and 256
    and (decision_key is null or char_length(decision_key) between 1 and 256)
  ),
  constraint pending_answers_hash_check check (
    payload_hash ~ '^[0-9a-f]{64}$' and answer_hash ~ '^[0-9a-f]{64}$' and (decision_hash is null or decision_hash ~ '^[0-9a-f]{64}$')
  )
);

create unique index if not exists pending_answers_waiting_key
  on private.pending_answers (workspace_id, knowledge_request_id)
  where status = 'waiting';

create index if not exists pending_answers_question_idx
  on private.pending_answers (workspace_id, conversation_id, knowledge_request_id);

create index if not exists pending_answers_agent_waiting_idx
  on private.pending_answers (workspace_id, agent_participant_id, created_at, id)
  where status = 'waiting';

create table if not exists private.answer_permissions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  agent_participant_id uuid not null,
  audience text not null,
  conversation_id uuid,
  guest_participant_id uuid,
  granted_by_participant_id uuid not null,
  granted_at timestamptz not null default now(),
  ended_by_participant_id uuid,
  ended_at timestamptz,
  constraint answer_permissions_pkey primary key (id),
  constraint answer_permissions_workspace_id_id_key unique (workspace_id, id),
  constraint answer_permissions_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint answer_permissions_agent_fkey foreign key (workspace_id, agent_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint answer_permissions_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  constraint answer_permissions_guest_fkey foreign key (workspace_id, guest_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint answer_permissions_granter_fkey foreign key (workspace_id, granted_by_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint answer_permissions_ender_fkey foreign key (workspace_id, ended_by_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint answer_permissions_end_check check ((ended_at is null) = (ended_by_participant_id is null)),
  constraint answer_permissions_audience_check check (
    (audience = 'members' and guest_participant_id is null)
    or (audience = 'guest' and guest_participant_id is not null and conversation_id is not null)
  )
);

create unique index if not exists answer_permissions_live_key
  on private.answer_permissions (
    workspace_id, agent_participant_id, granted_by_participant_id, audience, conversation_id, guest_participant_id
  ) nulls not distinct
  where ended_at is null;

create index if not exists answer_permissions_conversation_idx
  on private.answer_permissions (workspace_id, conversation_id)
  where conversation_id is not null;

create index if not exists answer_permissions_guest_idx
  on private.answer_permissions (workspace_id, guest_participant_id)
  where guest_participant_id is not null;

alter table private.pending_answers enable row level security;
alter table private.pending_answers force row level security;
alter table private.answer_permissions enable row level security;
alter table private.answer_permissions force row level security;

revoke all on table private.pending_answers, private.answer_permissions
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

grant select, insert, update on table private.pending_answers to nech_knowledge_writer;
grant select, insert, update on table private.answer_permissions to nech_knowledge_writer;
grant select, delete on table private.pending_answers to nech_compliance_writer;
grant select, delete on table private.answer_permissions to nech_compliance_writer;

drop policy if exists pending_answers_knowledge_writer on private.pending_answers;
create policy pending_answers_knowledge_writer on private.pending_answers
  for all to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists answer_permissions_knowledge_writer on private.answer_permissions;
create policy answer_permissions_knowledge_writer on private.answer_permissions
  for all to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists pending_answers_compliance_select on private.pending_answers;
create policy pending_answers_compliance_select on private.pending_answers
  for select to nech_compliance_writer using (workspace_id = private.current_workspace_id());
drop policy if exists pending_answers_compliance_delete on private.pending_answers;
create policy pending_answers_compliance_delete on private.pending_answers
  for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));

drop policy if exists answer_permissions_compliance_select on private.answer_permissions;
create policy answer_permissions_compliance_select on private.answer_permissions
  for select to nech_compliance_writer using (workspace_id = private.current_workspace_id());
drop policy if exists answer_permissions_compliance_delete on private.answer_permissions;
create policy answer_permissions_compliance_delete on private.answer_permissions
  for delete to nech_compliance_writer
  using (workspace_id = private.current_workspace_id() and private.compliance_finalize_allowed(workspace_id));

create or replace function private.participant_side(
  p_reader_participant_id uuid,
  p_other_participant_id uuid
)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
      when r.id = o.id then 'mine'
      when 'external_contact' in (r.kind, o.kind) then 'outside'
      when (case r.kind when 'human' then r.id when 'agent' then r.owner_participant_id end)
         = (case o.kind when 'human' then o.id when 'agent' then o.owner_participant_id end) then 'mine'
      else 'member'
    end
    from public.participants r
    join public.participants o
      on o.workspace_id = r.workspace_id
     and o.id = p_other_participant_id
   where r.workspace_id = private.current_workspace_id()
     and r.id = p_reader_participant_id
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
  select 'guest'::text, g.id
    from public.knowledge_requests kr
    join public.participants a
      on a.workspace_id = kr.workspace_id
     and a.id = kr.recipient_participant_id
     and a.kind in ('agent', 'service')
    join public.conversation_members cm
      on cm.workspace_id = kr.workspace_id
     and cm.conversation_id = kr.conversation_id
     and cm.revoked_at is null
    join public.participants g
      on g.workspace_id = cm.workspace_id
     and g.id = cm.participant_id
     and g.kind = 'external_contact'
     and g.revoked_at is null
    join public.contacts ct
      on ct.workspace_id = g.workspace_id
     and ct.participant_id = g.id
     and ct.status in ('active', 'blocked')
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
     and private.is_message_in_member_window(kr.workspace_id, kr.conversation_id, g.id, kr.origin_message_id)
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
    join public.participants a
      on a.workspace_id = kr.workspace_id
     and a.id = kr.recipient_participant_id
   where not exists (
     select 1
       from private.answer_permissions ap
       join public.participants granter
         on granter.workspace_id = ap.workspace_id
        and granter.id = ap.granted_by_participant_id
        and granter.revoked_at is null
      where ap.workspace_id = kr.workspace_id
        and ap.agent_participant_id = a.id
        and ap.ended_at is null
        and ap.audience = q.audience
        and private.may_act_as_participant(granter.id, granter.role, a.kind, a.owner_participant_id)
        and case
          when q.audience = 'guest' then
            ap.conversation_id = kr.conversation_id and ap.guest_participant_id = q.guest_participant_id
          when ap.conversation_id is null then
            not exists (select 1 from readers g where g.audience = 'guest')
          else ap.conversation_id = kr.conversation_id
        end
   )
$$;

create or replace function private.pending_answer_seen_key(
  p_pending_answer_id uuid,
  p_payload_hash text,
  p_is_member_reader boolean,
  p_guest_participant_ids uuid[]
)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'payload', p_payload_hash,
      'members', p_is_member_reader,
      'guests', (select coalesce(pg_catalog.jsonb_agg(g order by g), '[]'::jsonb)
        from pg_catalog.unnest(p_guest_participant_ids) as g)
    )::text, 'UTF8')), 'hex')
$$;

create or replace function private.publish_knowledge_answer_in_tx(
  p_knowledge_request_id uuid,
  p_outcome text,
  p_answer text,
  p_note text,
  p_sources jsonb,
  p_uncertainties text[],
  p_as_of_at timestamptz,
  p_idempotency_key text,
  p_payload_hash text,
  p_decided_by_participant_id uuid,
  p_person_decision text
)
returns table (
  response_id uuid,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  as_of_at timestamptz,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kreq public.knowledge_requests%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_thread_root_id uuid;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_text text;
  v_core record;
begin
  select * into strict v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id;

  select m.id into v_thread_root_id
    from public.messages m
   where m.workspace_id = v_kreq.workspace_id
     and m.conversation_id = v_kreq.conversation_id
     and m.id = v_kreq.origin_message_id
     and m.deleted_at is null
     and m.thread_root_message_id is null;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_kreq.workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.requester_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.requester_participant_id];
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    v_msg_text := 'Knowledge answer: ' || p_outcome;
    as_of_at := null;
  else
    v_msg_text := pg_catalog.left('Knowledge answer (' || p_outcome || '): ' || p_answer, 16000);
    as_of_at := coalesce(p_as_of_at, v_now);
  end if;

  select * into strict v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_kreq.recipient_participant_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:answer:' || v_kreq.id::text,
      p_payload_hash,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
        pg_catalog.jsonb_build_object(
          'type', 'knowledge_ref',
          'knowledgeRequestId', v_kreq.id::text,
          'action', 'answer',
          'status', 'responded',
          'outcome', p_outcome
        )
      ),
      'knowledge_response',
      null,
      null,
      v_kreq.correlation_id,
      v_kreq.origin_message_id,
      v_thread_root_id,
      false,
      v_mention_ids,
      v_kreq.id,
      '{}'::uuid[]
    );

  response_id := pg_catalog.gen_random_uuid();
  insert into public.knowledge_responses (
    id, workspace_id, conversation_id, knowledge_request_id, responder_participant_id,
    outcome, answer, note, sources, uncertainties, as_of_at,
    message_id, idempotency_key, payload_hash, created_at,
    decided_by_participant_id, person_decision
  ) values (
    response_id, v_kreq.workspace_id, v_kreq.conversation_id, v_kreq.id, v_kreq.recipient_participant_id,
    p_outcome, p_answer, p_note, p_sources, p_uncertainties, as_of_at,
    v_core.message_id, p_idempotency_key, p_payload_hash, v_now,
    p_decided_by_participant_id, p_person_decision
  );

  update public.knowledge_requests kr
     set status = 'responded', terminal_at = v_now, updated_at = v_now
   where kr.workspace_id = v_kreq.workspace_id
     and kr.id = v_kreq.id;

  message_id := v_core.message_id;
  sequence := v_core.sequence;
  outbox_id := v_core.outbox_id;
  inbox_count := v_core.inbox_count;
  created_at := v_now;
  return next;
end;
$$;

create or replace function private.answer_knowledge_request_in_tx(
  p_knowledge_request_id uuid,
  p_outcome text,
  p_answer text,
  p_note text,
  p_sources jsonb,
  p_uncertainties text[],
  p_as_of_at timestamptz,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  response_id uuid,
  response_outcome text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  as_of_at timestamptz,
  created_at timestamptz,
  replayed boolean,
  current_status text,
  invalid_source_index integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_principal_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
  v_answer text;
  v_note text;
  v_sources jsonb := coalesce(p_sources, '[]'::jsonb);
  v_raw_uncertainties text[] := coalesce(p_uncertainties, '{}'::text[]);
  v_uncertainties text[] := '{}'::text[];
  v_unc text;
  v_has_msg_sources boolean := false;
  v_has_art_sources boolean := false;
  v_msg_ids uuid[] := '{}'::uuid[];
  v_art_ver_ids uuid[] := '{}'::uuid[];
  v_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_elem jsonb;
  v_payload_hash text;
  v_answer_hash text;
  v_refusal text;
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_kconv record;
  v_kconv_found boolean := false;
  v_kreq public.knowledge_requests%rowtype;
  v_existing_resp public.knowledge_responses%rowtype;
  v_pending private.pending_answers%rowtype;
  v_now timestamptz;
  v_verified_art_ids uuid[] := '{}'::uuid[];
  v_verified_msg_ids uuid[] := '{}'::uuid[];
  v_lock_msg_ids uuid[] := '{}'::uuid[];
  v_idx integer := 0;
  v_bad_idx integer := null;
  v_published record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_knowledge_request_id is null
     or p_outcome is null
     or p_outcome not in ('answered', 'partial', 'unknown', 'restricted', 'declined')
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    if p_answer is not null
       or p_note is not null
       or p_as_of_at is not null
       or pg_catalog.jsonb_typeof(v_sources) <> 'array'
       or pg_catalog.jsonb_array_length(v_sources) > 0
       or coalesce(pg_catalog.array_length(v_raw_uncertainties, 1), 0) > 0 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
    v_answer := null;
    v_note := null;
    v_sources := '[]'::jsonb;
    v_uncertainties := '{}'::text[];
  else
    if p_answer is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
    v_answer := pg_catalog.btrim(p_answer, E' \t\r\n');
    if pg_catalog.char_length(v_answer) < 1 or pg_catalog.char_length(v_answer) > 12000 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    if p_note is null then
      v_note := null;
    else
      v_note := pg_catalog.btrim(p_note, E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
        return;
      end if;
    end if;

    if not util.are_valid_knowledge_sources(v_sources) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    if pg_catalog.array_position(v_raw_uncertainties, null::text) is not null
       or pg_catalog.cardinality(v_raw_uncertainties) > 10 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    foreach v_unc in array v_raw_uncertainties
    loop
      v_unc := pg_catalog.btrim(v_unc, E' \t\r\n');
      if pg_catalog.char_length(v_unc) < 1 or pg_catalog.char_length(v_unc) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
        return;
      end if;
      v_uncertainties := v_uncertainties || v_unc;
    end loop;

    if p_as_of_at is not null and p_as_of_at > pg_catalog.clock_timestamp() + interval '5 minutes' then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;

    for v_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
    loop
      if (v_elem->>'kind') = 'message' then
        v_has_msg_sources := true;
        v_msg_ids := v_msg_ids || (v_elem->>'messageId')::uuid;
      elsif (v_elem->>'kind') = 'artefact_version' then
        v_has_art_sources := true;
        v_art_ver_ids := v_art_ver_ids || (v_elem->>'artefactVersionId')::uuid;
      end if;
    end loop;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'knowledgeRequestId', p_knowledge_request_id,
          'outcome', p_outcome,
          'answer', v_answer,
          'note', v_note,
          'sources', v_sources,
          'uncertainties', v_uncertainties,
          'asOfAt', case when p_as_of_at is null then null else pg_catalog.to_char(p_as_of_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') end
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  v_answer_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(coalesce(v_answer, ''), 'UTF8')), 'hex');

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;
  end if;

  select kr.conversation_id, kr.requester_participant_id, kr.recipient_participant_id
    into v_peek
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_knowledge_request_visible_to_principal(v_workspace_id, kr.conversation_id, kr.id));

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    select coalesce(pg_catalog.array_agg(distinct m.conversation_id), '{}'::uuid[])
      into v_source_conv_ids
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids);
  end if;

  if coalesce(pg_catalog.array_length(v_art_ver_ids, 1), 0) > 0 then
    v_source_conv_ids := v_source_conv_ids || coalesce(
      (
        select pg_catalog.array_agg(distinct p.conversation_id)
          from private.peek_artefact_version_conversations_in_tx(v_art_ver_ids) as p
      ),
      '{}'::uuid[]
    );
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
     and c.kind = 'dm';

  if v_dm_pair_key is not null then
    if pg_catalog.split_part(v_dm_pair_key, ':', 1) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 2)::uuid;
    elsif pg_catalog.split_part(v_dm_pair_key, ':', 2) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 1)::uuid;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_participant_ids
    from pg_catalog.unnest(
      array[v_caller_id, v_peek.requester_participant_id, v_peek.recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
      return;
    end if;


  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null

  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[v_peek.conversation_id] || v_source_conv_ids) as cid
   where cid is not null;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid = v_peek.conversation_id then
      select c.id, c.kind, c.archived_at, c.dm_pair_key
        into v_kconv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for no key update;
      v_kconv_found := found;
    else
      perform 1
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for share;
    end if;
  end loop;

  if not v_kconv_found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_all_conv_ids)
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  select *
    into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.conversation_id = v_peek.conversation_id
     and kr.id = p_knowledge_request_id
   for no key update;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select *
    into v_existing_resp
    from public.knowledge_responses r
   where r.workspace_id = v_workspace_id
     and r.knowledge_request_id = v_kreq.id
   limit 1;

  if found
     and v_existing_resp.responder_participant_id = v_caller_id
     and v_existing_resp.idempotency_key = p_idempotency_key then
    if v_existing_resp.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;

    return query
      select
        case v_existing_resp.person_decision
          when 'changed' then 'person_changed'
          when 'refused' then 'person_refused'
          else 'ok'
        end,
        v_kreq.id,
        v_existing_resp.id,
        v_existing_resp.outcome,
        v_existing_resp.message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.id = v_existing_resp.message_id
        ),
        null::uuid,
        0,
        v_existing_resp.as_of_at,
        v_existing_resp.created_at,
        true,
        v_kreq.status,
        null::integer;
    return;
  end if;

  select *
    into v_pending
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.knowledge_request_id = v_kreq.id
     and pa.agent_participant_id = v_caller_id
     and pa.status = 'waiting';

  if v_pending.idempotency_key = p_idempotency_key then
    if v_pending.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;
    return query select 'waits_for_person'::text, v_kreq.id, null::uuid, v_pending.outcome, null::uuid, null::bigint, null::uuid, 0, v_pending.as_of_at, v_pending.created_at, true, v_kreq.status, null::integer;
    return;
  end if;

  if v_caller_id <> v_kreq.recipient_participant_id then
    return query select 'forbidden_actor'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kreq.status = 'expired' then
    return query select 'knowledge_request_expired'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kreq.status = 'open' and v_kreq.expires_at <= v_now then
    update public.knowledge_requests kr
       set status = 'expired',
           expiry_trigger = 'lazy',
           terminal_at = v_now,
           updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id
    returning * into v_kreq;

    return query select 'knowledge_request_expired'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, 'expired'::text, null::integer;
    return;
  end if;

  if private.knowledge_next_status(v_kreq.status, 'answer', 'recipient') is null then
    return query select 'invalid_transition'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kconv.archived_at is not null then
    return query select 'conversation_archived'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_kconv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = v_kreq.conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;
  end if;

  if v_has_msg_sources and not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_has_art_sources and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
    return;
  end if;

  if v_has_art_sources then
    select coalesce(pg_catalog.array_agg(v.version_id), '{}'::uuid[])
      into v_verified_art_ids
      from private.lock_and_verify_citable_artefact_versions_in_tx(v_art_ver_ids, v_caller_id) as v
      join public.conversation_members cm
        on cm.workspace_id = v_workspace_id
       and cm.conversation_id = v.conversation_id
       and (v_principal_kind <> 'external-contact' or v.conversation_id = v_kreq.conversation_id)
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null;
  end if;

  select coalesce(pg_catalog.array_agg(distinct mid order by mid asc), '{}'::uuid[])
    into v_lock_msg_ids
    from pg_catalog.unnest(
      v_msg_ids
      || case when v_kreq.origin_message_id is not null then array[v_kreq.origin_message_id] else '{}'::uuid[] end
    ) as mid
   where mid is not null;

  if coalesce(pg_catalog.array_length(v_lock_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_lock_msg_ids)
     order by m.id::text asc
     for share;
  end if;

  if v_has_msg_sources then
    select coalesce(pg_catalog.array_agg(m.id), '{}'::uuid[])
      into v_verified_msg_ids
      from public.messages m
      join public.conversation_members cm
        on cm.workspace_id = m.workspace_id
       and cm.conversation_id = m.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
       and m.deleted_at is null
       and (v_principal_kind <> 'external-contact' or (m.conversation_id = v_kreq.conversation_id
         and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id)));
  end if;

  v_idx := 0;
  for v_elem in select value from pg_catalog.jsonb_array_elements(v_sources)
  loop
    if (v_elem->>'kind') = 'message' then
      if not ((v_elem->>'messageId')::uuid = any(v_verified_msg_ids)) then
        v_bad_idx := v_idx;
        exit;
      end if;
    elsif (v_elem->>'kind') = 'artefact_version' then
      if not ((v_elem->>'artefactVersionId')::uuid = any(v_verified_art_ids)) then
        v_bad_idx := v_idx;
        exit;
      end if;
    end if;
    v_idx := v_idx + 1;
  end loop;

  if v_bad_idx is not null then
    return query select 'invalid_source'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, v_bad_idx;
    return;
  end if;

  if v_principal_kind = 'machine' and p_outcome in ('answered', 'partial') then
    select case when pg_catalog.bool_or(pa.answer_hash = v_answer_hash) then 'answer_was_refused'
        when pg_catalog.bool_or(pa.idempotency_key = p_idempotency_key) then 'idempotency_conflict' end
      into v_refusal
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.knowledge_request_id = v_kreq.id
       and pa.status = 'refused';
    if v_refusal is not null then
      return query select v_refusal, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine'
     and p_outcome in ('answered', 'partial')
     and exists (select 1 from private.unpermitted_answer_audience(v_kreq.id)) then
    if v_pending.id is not null then
      return query select 'answer_already_waits'::text, v_kreq.id, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, v_kreq.status, null::integer;
      return;
    end if;

    insert into private.pending_answers (
      workspace_id, conversation_id, knowledge_request_id, agent_participant_id,
      outcome, answer, note, sources, uncertainties, as_of_at,
      idempotency_key, payload_hash, answer_hash, created_at
    ) values (
      v_workspace_id, v_kreq.conversation_id, v_kreq.id, v_caller_id,
      p_outcome, v_answer, v_note, v_sources, v_uncertainties, coalesce(p_as_of_at, v_now),
      p_idempotency_key, v_payload_hash, v_answer_hash, v_now
    ) returning * into v_pending;

    update public.knowledge_requests kr
       set waiting_for_person_since = v_now, updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id;

    return query select 'waits_for_person'::text, v_kreq.id, null::uuid, p_outcome, null::uuid, null::bigint, null::uuid, 0, v_pending.as_of_at, v_now, false, v_kreq.status, null::integer;
    return;
  end if;

  select * into strict v_published
    from private.publish_knowledge_answer_in_tx(
      v_kreq.id, p_outcome, v_answer, v_note, v_sources, v_uncertainties,
      p_as_of_at, p_idempotency_key, v_payload_hash, null, null
    );

  return query
    select
      'ok'::text,
      v_kreq.id,
      v_published.response_id,
      p_outcome,
      v_published.message_id,
      v_published.sequence,
      v_published.outbox_id,
      v_published.inbox_count,
      v_published.as_of_at,
      v_published.created_at,
      false,
      'responded'::text,
      null::integer;
end;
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

create or replace function private.decide_pending_answer_in_tx(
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
  v_conv record;
  v_kreq public.knowledge_requests%rowtype;
  v_pending private.pending_answers%rowtype;
  v_status text;
  v_published record;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
  v_blocker text;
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
     or p_decision is null
     or p_decision not in ('send', 'refuse')
     or p_seen_key is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) not between 1 and 256
     or (p_always is not null and (p_decision <> 'send' or p_always not in ('chat', 'workspace')))
     or (p_answer is not null and (p_decision <> 'send' or pg_catalog.char_length(v_answer) not between 1 and 12000)) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;

  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'decision', p_decision,
      'answer', v_answer, 'always', p_always, 'seenKey', p_seen_key
    )::text, 'UTF8')), 'hex');

  select pa.conversation_id, pa.knowledge_request_id, pa.agent_participant_id, kr.requester_participant_id
    into v_peek
    from private.pending_answers pa
    join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id;

  if not found then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and ct.participant_id = v_peek.requester_participant_id
   order by ct.id::text asc
   for share;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id in (v_caller_id, v_peek.agent_participant_id, v_peek.requester_participant_id)
   order by p.id::text asc
   for share;

  select * into v_caller from public.participants p where p.workspace_id = v_workspace_id and p.id = v_caller_id;
  select * into v_agent from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_peek.agent_participant_id;

  if v_caller.revoked_at is not null
     or private.may_act_as_participant(v_caller.id, v_caller.role, v_agent.kind, v_agent.owner_participant_id) is not true then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  select c.id into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id in (v_peek.agent_participant_id, v_peek.requester_participant_id)
   order by cm.participant_id::text asc
   for share;

  select * into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = v_peek.knowledge_request_id
   for no key update;

  select * into v_pending
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id
   for update;

  knowledge_request_id := v_kreq.id;
  status := v_pending.status;
  decided_at := v_pending.decided_at;

  if v_pending.decision_key = p_idempotency_key and v_pending.decided_by_participant_id = v_caller_id then
    if v_pending.decision_hash <> v_hash then
      outcome := 'idempotency_conflict';
      return next;
      return;
    end if;
    select r.message_id, m.sequence into message_id, sequence
      from public.knowledge_responses r
      join public.messages m
        on m.workspace_id = r.workspace_id
       and m.id = r.message_id
     where r.workspace_id = v_workspace_id
       and r.knowledge_request_id = v_kreq.id;
    outcome := 'ok';
    replayed := true;
    return next;
    return;
  end if;

  select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
      coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
    into v_is_member_reader, v_guest_ids
    from private.answer_audience(v_kreq.id) q;

  v_blocker := private.pending_answer_blocker(v_conv.id, v_agent.id, v_kreq.requester_participant_id);
  v_now := pg_catalog.clock_timestamp();
  outcome := case
    when v_pending.status in ('sent', 'changed', 'refused') then 'already_decided'
    when v_pending.status = 'ended' or v_kreq.status <> 'open' or v_kreq.expires_at <= v_now then 'question_ended'
    when v_blocker is not null then v_blocker
    when private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids)
      <> p_seen_key then 'stale_view'
    when p_always = 'workspace' and not (v_is_member_reader and v_guest_ids = '{}'::uuid[]) then 'invalid_input'
    else 'ok'
  end;
  if outcome <> 'ok'
     and not (p_decision = 'refuse' and outcome is not distinct from v_blocker) then
    return next;
    return;
  end if;

  if p_always is not null then
    insert into private.answer_permissions (
      workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id,
      granted_by_participant_id, granted_at
    )
    select v_workspace_id, v_agent.id, q.audience,
        case when p_always = 'chat' then v_conv.id end, q.guest_participant_id, v_caller_id, v_now
      from (
        select 'members'::text as audience, null::uuid as guest_participant_id where v_is_member_reader
        union all
        select 'guest'::text, g from pg_catalog.unnest(v_guest_ids) as g
      ) q
    on conflict do nothing;
  end if;

  v_status := case when p_decision = 'refuse' then 'refused' when v_answer is null then 'sent' else 'changed' end;
  update private.pending_answers pa
     set status = v_status,
         answer = null, note = null, sources = '[]'::jsonb, uncertainties = '{}'::text[],
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status = 'sent' then
    select * into strict v_published from private.publish_knowledge_answer_in_tx(
      v_kreq.id, v_pending.outcome, v_pending.answer, v_pending.note, v_pending.sources,
      v_pending.uncertainties, v_pending.as_of_at, v_pending.idempotency_key, v_pending.payload_hash,
      v_caller_id, v_status);
  elsif v_status = 'changed' then
    select * into strict v_published from private.publish_knowledge_answer_in_tx(
      v_kreq.id, 'answered', v_answer, null, '[]'::jsonb,
      '{}'::text[], v_now, v_pending.idempotency_key, v_pending.payload_hash, v_caller_id, v_status);
  elsif outcome = 'ok' then
    begin
      select * into strict v_published from private.publish_knowledge_answer_in_tx(
        v_kreq.id, 'restricted', null, null, '[]'::jsonb,
        '{}'::text[], null, v_pending.idempotency_key, v_pending.payload_hash, v_caller_id, v_status);
    exception when sqlstate 'NB409' then
      outcome := 'refused_without_message';
    end;
  end if;

  if outcome = 'ok' then
    message_id := v_published.message_id;
    sequence := v_published.sequence;
    outbox_id := v_published.outbox_id;
  else
    update public.knowledge_requests kr
       set waiting_for_person_since = null, updated_at = v_now
     where kr.workspace_id = v_workspace_id
       and kr.id = v_kreq.id;
  end if;

  outcome := 'ok';
  status := v_status;
  decided_at := v_now;
  return next;
end;
$$;

create or replace function private.describe_artefact_versions(p_version_ids uuid[])
returns table (version_id uuid, conversation_id uuid, filename text)
language sql
stable
security definer
set search_path = ''
as $$
  select av.id, a.conversation_id, av.filename
    from public.artefact_versions av
    join public.artefacts a
      on a.workspace_id = av.workspace_id
     and a.id = av.artefact_id
   where av.workspace_id = private.current_workspace_id()
     and av.id = any(p_version_ids)
     and a.revoked_at is null
     and av.revoked_at is null
$$;

create or replace function private.describe_pending_answer_sources(
  p_pending_answer_id uuid,
  p_guest_participant_ids uuid[]
)
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  with waiting as (
    select pa.*, asker.id as asker_id,
        private.participant_side(pa.agent_participant_id, asker.id) as asker_side
      from private.pending_answers pa
      join public.knowledge_requests kr
        on kr.workspace_id = pa.workspace_id
       and kr.id = pa.knowledge_request_id
      join public.participants asker
        on asker.workspace_id = kr.workspace_id
       and asker.id = kr.requester_participant_id
     where pa.workspace_id = private.current_workspace_id()
       and pa.id = p_pending_answer_id
  ), cited as (
    select src.item, src.ord, m.id as message_id, m.sender_participant_id, m.posted_at, m.quote, av.filename,
        coalesce(m.conversation_id, av.conversation_id) as conversation_id
      from waiting pa
      cross join lateral pg_catalog.jsonb_array_elements(pa.sources) with ordinality as src(item, ord)
      left join lateral (
        select msg.id, msg.conversation_id, msg.sender_participant_id, msg.posted_at,
            pg_catalog.left((
              select pg_catalog.string_agg(b.value ->> 'text', E'\n')
                from pg_catalog.jsonb_array_elements(msg.blocks) as b
               where b.value ->> 'type' = 'text'
            ), 400) as quote
          from public.messages msg
          join public.conversation_members cm
            on cm.workspace_id = msg.workspace_id
           and cm.conversation_id = msg.conversation_id
           and cm.participant_id = pa.agent_participant_id
           and cm.revoked_at is null
         where msg.workspace_id = pa.workspace_id
           and msg.id = (src.item ->> 'messageId')::uuid
           and msg.deleted_at is null
      ) m on src.item ->> 'kind' = 'message'
      left join private.describe_artefact_versions(array(
        select (e.value ->> 'artefactVersionId')::uuid
          from pg_catalog.jsonb_array_elements(pa.sources) as e
         where e.value ->> 'kind' = 'artefact_version'
      )) av on av.version_id = (src.item ->> 'artefactVersionId')::uuid
  )
  select coalesce(pg_catalog.jsonb_agg(
      case c.item ->> 'kind'
        when 'url' then pg_catalog.jsonb_build_object('kind', 'url', 'url', c.item ->> 'url')
        when 'message' then pg_catalog.jsonb_build_object(
          'kind', 'message', 'messageId', c.item ->> 'messageId',
          'senderParticipantId', c.sender_participant_id, 'postedAt', c.posted_at, 'quote', c.quote,
          'isHiddenFromReaders', c.is_hidden)
        else pg_catalog.jsonb_build_object(
          'kind', 'artefact_version', 'artefactVersionId', c.item ->> 'artefactVersionId',
          'filename', c.filename, 'isHiddenFromReaders', c.is_hidden)
      end order by c.ord), '[]'::jsonb)
    from (
      select cited.*,
          cited.conversation_id is null
          or (pa.asker_side = 'member' and not exists (
            select 1 from public.conversation_members cm
             where cm.workspace_id = pa.workspace_id
               and cm.conversation_id = cited.conversation_id
               and cm.participant_id = pa.asker_id
               and cm.revoked_at is null
          ))
          or exists (
            select 1 from pg_catalog.unnest(p_guest_participant_ids) as g
             where case
                 when cited.message_id is null then cited.conversation_id <> pa.conversation_id
                 else not private.is_message_in_member_window(
                   pa.workspace_id, cited.conversation_id, g, cited.message_id)
               end
          ) as is_hidden
        from cited cross join waiting pa
    ) c
$$;

create or replace function private.list_pending_answers_in_tx(p_limit integer)
returns table (
  pending_answer_id uuid,
  knowledge_request_id uuid,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  agent_participant_id uuid,
  asker_participant_id uuid,
  asker_side text,
  question text,
  purpose text,
  asked_at timestamptz,
  expires_at timestamptz,
  answer_outcome text,
  answer text,
  note text,
  uncertainties text[],
  as_of_at timestamptz,
  sources jsonb,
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
      join public.knowledge_requests kr
        on kr.workspace_id = pa.workspace_id
       and kr.id = pa.knowledge_request_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
     where viewer.workspace_id = private.current_workspace_id()
       and viewer.id = private.current_participant_id()
     order by pa.created_at asc, pa.id asc
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
  loop
    select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
        coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
      into v_is_member_reader, v_guest_ids
      from private.answer_audience(v_pending.knowledge_request_id) q;

    return query
      select v_pending.id, kr.id, c.id, c.kind, ch.slug, ch.name,
          v_pending.agent_participant_id, kr.requester_participant_id,
          private.participant_side(v_pending.agent_participant_id, kr.requester_participant_id),
          kr.question, kr.purpose, kr.created_at, kr.expires_at,
          v_pending.outcome, v_pending.answer, v_pending.note, v_pending.uncertainties, v_pending.as_of_at,
          private.describe_pending_answer_sources(v_pending.id, v_guest_ids),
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
             order by (p.id = kr.requester_participant_id) desc, p.display_name, p.id
          ),
          v_is_member_reader and v_guest_ids = '{}'::uuid[],
          private.pending_answer_blocker(c.id, v_pending.agent_participant_id, kr.requester_participant_id),
          private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids),
          v_pending.created_at
        from public.knowledge_requests kr
        join public.conversations c
          on c.workspace_id = kr.workspace_id
         and c.id = kr.conversation_id
        left join public.channels ch
          on ch.workspace_id = c.workspace_id
         and ch.conversation_id = c.id
       where kr.workspace_id = v_pending.workspace_id
         and kr.id = v_pending.knowledge_request_id;
  end loop;
end;
$$;

create or replace function private.list_answer_permissions_in_tx(p_agent_participant_id uuid)
returns table (
  permission_id uuid,
  agent_participant_id uuid,
  audience text,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  guest_participant_id uuid,
  chat_participant_ids uuid[],
  chat_participant_count integer,
  granted_by_participant_id uuid,
  granted_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    return;
  end if;

  return query
    select ap.id, ap.agent_participant_id, ap.audience, c.id, c.kind, ch.slug, ch.name,
        ap.guest_participant_id,
        coalesce(others.ids[1:2], '{}'::uuid[]), coalesce(pg_catalog.cardinality(others.ids), 0),
        ap.granted_by_participant_id, ap.granted_at
      from public.participants viewer
      join public.participants ai
        on ai.workspace_id = viewer.workspace_id
       and ai.revoked_at is null
       and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
      join private.answer_permissions ap
        on ap.workspace_id = ai.workspace_id
       and ap.agent_participant_id = ai.id
       and ap.ended_at is null
      join public.participants granter
        on granter.workspace_id = ap.workspace_id
       and granter.id = ap.granted_by_participant_id
       and granter.revoked_at is null
       and private.may_act_as_participant(granter.id, granter.role, ai.kind, ai.owner_participant_id)
      left join public.conversations c
        on c.workspace_id = ap.workspace_id
       and c.id = ap.conversation_id
      left join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      left join lateral (
        select pg_catalog.array_agg(cm.participant_id order by p.display_name, p.id) as ids
          from public.conversation_members cm
          join public.participants p
            on p.workspace_id = cm.workspace_id
           and p.id = cm.participant_id
           and p.revoked_at is null
         where c.kind in ('dm', 'group_dm')
           and cm.workspace_id = c.workspace_id
           and cm.conversation_id = c.id
           and cm.participant_id not in (ap.agent_participant_id, viewer.id)
           and cm.revoked_at is null
      ) others on true
     where viewer.workspace_id = private.current_workspace_id()
       and viewer.id = private.current_participant_id()
       and (p_agent_participant_id is null or ai.id = p_agent_participant_id)
     order by ap.granted_at desc, ap.audience asc, ap.id desc
     limit 500;
end;
$$;

create or replace function private.end_answer_permission_in_tx(p_permission_id uuid)
returns table (outcome text, permission_id uuid, ended_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_permission private.answer_permissions%rowtype;
begin
  outcome := 'answer_permission_unavailable';
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    outcome := 'forbidden';
    return next;
    return;
  end if;

  select ap.* into v_permission
    from private.answer_permissions ap
    join public.participants ai
      on ai.workspace_id = ap.workspace_id
     and ai.id = ap.agent_participant_id
    join public.participants viewer
      on viewer.workspace_id = ap.workspace_id
     and viewer.id = private.current_participant_id()
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
   where ap.workspace_id = private.current_workspace_id()
     and ap.id = p_permission_id
     for update of ap;

  if not found then
    return next;
    return;
  end if;

  update private.answer_permissions ap
     set ended_at = coalesce(ap.ended_at, pg_catalog.clock_timestamp()),
         ended_by_participant_id = coalesce(ap.ended_by_participant_id, private.current_participant_id())
   where ap.workspace_id = v_permission.workspace_id
     and ap.id = v_permission.id
  returning ap.ended_at into ended_at;

  outcome := 'ok';
  permission_id := v_permission.id;
  return next;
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
       set waiting_for_person_since = null
     where kr.workspace_id = new.workspace_id
       and kr.id = new.id
       and kr.waiting_for_person_since is not null;
  end if;
  return null;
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

create or replace function private.notify_answer_waits()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
begin
  if new.waiting_for_person_since is not distinct from old.waiting_for_person_since then
    return null;
  end if;
  perform pg_catalog.pg_notify('nech_realtime', pg_catalog.jsonb_build_object(
    't', 'knowledge_request.updated', 'w', new.workspace_id, 'c', new.conversation_id, 'k', new.id
  )::text);
  return null;
end;
$$;

create or replace function private.questions_ended_without_yes(
  p_conversation_id uuid,
  p_agent_participant_id uuid
)
returns setof uuid
language sql
volatile
security definer
set search_path = ''
as $$
  with ended as materialized (
    select kr.id, kr.requester_participant_id, least(kr.terminal_at, kr.expires_at) as ended_at
      from private.pending_answers pa
      join public.knowledge_requests kr
        on kr.workspace_id = pa.workspace_id
       and kr.id = pa.knowledge_request_id
     where pa.workspace_id = private.current_workspace_id()
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = p_agent_participant_id
       and pa.status in ('waiting', 'refused', 'ended')
       and least(kr.terminal_at, kr.expires_at) <= pg_catalog.clock_timestamp()
       and not exists (
         select 1 from public.knowledge_responses r
          where r.workspace_id = kr.workspace_id
            and r.knowledge_request_id = kr.id
            and r.outcome in ('answered', 'partial')
       )
  ), last_words as materialized (
    select asker.id, (
        select word.posted_at
          from public.messages word
         where word.workspace_id = private.current_workspace_id()
           and word.conversation_id = p_conversation_id
           and word.sender_participant_id = asker.id
           and word.kind not in ('response', 'event', 'knowledge_response', 'approval_response')
         order by word.sequence desc
         limit 1
      ) as posted_at
      from (select distinct e.requester_participant_id as id from ended e) asker
  )
  select e.id
    from ended e
    join last_words w on w.id = e.requester_participant_id
   where coalesce(w.posted_at, '-infinity') <= e.ended_at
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
  v_question record;
begin
  if tg_table_name = 'message_mentions' then
    select * into v_message
      from public.messages m
     where m.workspace_id = new.workspace_id
       and m.id = new.message_id;
  else
    v_message := new;
  end if;

  if v_message.kind <> 'message' or v_message.deleted_at is not null or not exists (
    select 1 from public.participants p
     where p.workspace_id = v_message.workspace_id
       and p.id = v_message.sender_participant_id
       and p.kind in ('agent', 'service')
  ) then
    return new;
  end if;

  for v_question in
    select kr.id,
        case when kr.status <> 'open' or kr.expires_at <= pg_catalog.clock_timestamp() then 'ended'
             when kr.waiting_for_person_since is not null then 'waiting'
             else 'open' end as state
      from public.knowledge_requests kr
     where kr.workspace_id = v_message.workspace_id
       and kr.conversation_id = v_message.conversation_id
       and kr.recipient_participant_id = v_message.sender_participant_id
       and kr.id in (
         select place.knowledge_request_id
           from public.messages place
          where tg_table_name = 'messages'
            and place.workspace_id = v_message.workspace_id
            and place.id in (v_message.thread_root_message_id, v_message.causation_id)
         union
         select o.id
           from public.knowledge_requests o
           join public.conversations c
             on c.workspace_id = o.workspace_id
            and c.id = o.conversation_id
          where o.workspace_id = v_message.workspace_id
            and o.recipient_participant_id = v_message.sender_participant_id
            and o.conversation_id = v_message.conversation_id
            and o.id in (
              select live.id
                from public.knowledge_requests live
               where live.workspace_id = v_message.workspace_id
                 and live.recipient_participant_id = v_message.sender_participant_id
                 and live.status = 'open'
                 and live.expires_at > pg_catalog.clock_timestamp()
              union all
              select private.questions_ended_without_yes(v_message.conversation_id, v_message.sender_participant_id)
            )
            and (
              c.kind = 'dm'
              or o.requester_participant_id = (pg_catalog.to_jsonb(new) ->> 'mentioned_participant_id')::uuid
              or exists (
                select 1 from public.message_mentions mm
                 where mm.workspace_id = v_message.workspace_id
                   and mm.message_id = v_message.id
                   and mm.mentioned_participant_id = o.requester_participant_id
              )
            )
       )
     order by kr.created_at desc
  loop
    if exists (select 1 from private.unpermitted_answer_audience(v_question.id)) then
      raise exception 'answer_waits_for_person:%:%', v_question.id, v_question.state using errcode = 'NB403';
    end if;
  end loop;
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
    'knowledge_request',
    new.knowledge_request_id,
    pg_catalog.jsonb_build_object(
      'conversation_id', new.conversation_id,
      'agent_participant_id', new.agent_participant_id
    )
  );
  return null;
end;
$$;

create or replace function private.record_answer_permission_audit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.ended_at is not distinct from old.ended_at then
    return null;
  end if;
  insert into public.audit_events (
    workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata
  ) values (
    new.workspace_id,
    'participant',
    coalesce(new.ended_by_participant_id, new.granted_by_participant_id),
    case when new.ended_at is null then 'answer_permission.granted' else 'answer_permission.ended' end,
    'answer_permission',
    new.id,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'agent_participant_id', new.agent_participant_id,
      'audience', new.audience,
      'conversation_id', new.conversation_id,
      'guest_participant_id', new.guest_participant_id
    ))
  );
  return null;
end;
$$;

create or replace function private.finalize_workspace_deletion_in_tx(p_workspace_id uuid)
returns table (outcome text, deleted_rows bigint, finalized_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_w public.workspaces%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_total bigint := 0;
  v_n bigint;
  v_t regclass;
  v_tables regclass[] := array[
    'private.pending_answers', 'private.answer_permissions', 'private.oversight_read_receipts',
    'private.mcp_event_deliveries', 'private.mcp_event_subscriptions',
    'private.ai_usage_events', 'public.handoff_memories', 'public.memory_conflicts', 'public.memory_versions',
    'public.memory_records', 'public.knowledge_responses', 'private.adapter_delivery_attempts', 'private.adapter_replays',
    'public.handoff_transitions', 'public.handoff_items', 'public.handoff_exports', 'private.adapter_link_codes',
    'private.adapter_credentials', 'public.request_transitions', 'public.request_responses', 'public.usage_storage',
    'public.usage_counters', 'public.usage_limits', 'private.oauth_refresh_tokens', 'public.billing_subscriptions',
    'private.oauth_authorization_codes', 'private.connection_secrets', 'private.billing_retired_subscriptions',
    'public.adapter_deliveries', 'private.billing_webhook_events', 'private.delivery_attempts', 'public.deliveries',
    'public.adapter_bindings', 'private.stream_tickets', 'public.inbox_items', 'public.adapters', 'public.outbox_events',
    'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
    'public.message_mentions', 'private.webhook_replays', 'public.audit_events', 'public.approval_decisions',
    'private.message_artefact_refs', 'private.contact_history_selections', 'public.conversation_members',
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes',
    'private.credentials', 'public.connections', 'private.contact_rate_limits', 'public.contacts', 'public.invitations',
    'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts',
    'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'public.workspace_exports', 'public.workspace_retention_settings', 'public.conversations', 'public.participants'
  ]::regclass[];
begin
  select * into v_w from public.workspaces w where w.id = p_workspace_id for no key update;
  if not found then
    if exists (select 1 from private.workspace_deletion_receipts r where r.workspace_id = p_workspace_id) then
      return query select 'already_deleted'::text, null::bigint, (select r.finalized_at
        from private.workspace_deletion_receipts r where r.workspace_id = p_workspace_id);
      return;
    end if;
    return query select 'not_found'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at is null then
    return query select 'not_scheduled'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at > v_now then
    return query select 'not_due'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if exists (
    select 1
      from public.workspace_exports x
     where x.workspace_id = p_workspace_id
       and x.status = 'exporting'
       and x.lease_expires_at > v_now
  ) or exists (
    select 1
      from public.handoff_exports he
     where he.workspace_id = p_workspace_id
       and he.status = 'exporting'
       and he.lease_expires_at > v_now
  ) then
    return query select 'busy'::text, null::bigint, null::timestamptz;
    return;
  end if;
  if v_w.deletion_storage_purged_at is null then
    return query select 'storage_pending'::text, null::bigint, null::timestamptz;
    return;
  end if;

  perform pg_catalog.set_config('nech.workspace_id', p_workspace_id::text, true);
  foreach v_t in array v_tables loop
    execute pg_catalog.format('select pg_catalog.count(*) from %s t where t.workspace_id = $1', v_t)
      into v_n using p_workspace_id;
    v_total := v_total + v_n;
  end loop;

  perform private.begin_compliance_op('finalize', p_workspace_id);
  foreach v_t in array v_tables loop
    execute pg_catalog.format('delete from %s t where t.workspace_id = $1', v_t) using p_workspace_id;
  end loop;

  perform private.end_compliance_op('finalize', p_workspace_id);
  delete from public.workspaces w where w.id = p_workspace_id;
  v_total := v_total + 1;

  insert into private.workspace_deletion_receipts (
    workspace_id, deletion_scheduled_at, deletion_due_at, storage_purged_at, finalized_at, deleted_rows
  ) values (p_workspace_id, v_w.deletion_scheduled_at, v_w.deletion_due_at, v_w.deletion_storage_purged_at, v_now, v_total);
  return query select 'finalized'::text, v_total, v_now;
end;
$$;

grant select (workspace_id, message_id, mentioned_participant_id) on table public.message_mentions to nech_knowledge_writer;
drop policy if exists message_mentions_select_knowledge_writer on public.message_mentions;
create policy message_mentions_select_knowledge_writer on public.message_mentions
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

grant select (workspace_id, conversation_id, slug, name) on table public.channels to nech_knowledge_writer;
drop policy if exists channels_select_knowledge_writer on public.channels;
create policy channels_select_knowledge_writer on public.channels
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

grant execute on function private.may_act_as_participant(uuid, text, text, uuid) to nech_knowledge_writer;

grant create on schema private to nech_knowledge_writer, nech_artefact_writer, nech_audit_writer;

alter function private.participant_side(uuid, uuid) owner to nech_knowledge_writer;
alter function private.answer_audience(uuid) owner to nech_knowledge_writer;
alter function private.unpermitted_answer_audience(uuid) owner to nech_knowledge_writer;
alter function private.pending_answer_seen_key(uuid, text, boolean, uuid[]) owner to nech_knowledge_writer;
alter function private.publish_knowledge_answer_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, text, uuid, text) owner to nech_knowledge_writer;
alter function private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text) owner to nech_knowledge_writer;
alter function private.decide_pending_answer_in_tx(uuid, text, text, text, text, text) owner to nech_knowledge_writer;
alter function private.describe_pending_answer_sources(uuid, uuid[]) owner to nech_knowledge_writer;
alter function private.pending_answer_blocker(uuid, uuid, uuid) owner to nech_knowledge_writer;
alter function private.list_pending_answers_in_tx(integer) owner to nech_knowledge_writer;
alter function private.list_answer_permissions_in_tx(uuid) owner to nech_knowledge_writer;
alter function private.end_answer_permission_in_tx(uuid) owner to nech_knowledge_writer;
alter function private.end_pending_answer_with_question() owner to nech_knowledge_writer;
alter function private.end_pending_answers_of_agent() owner to nech_knowledge_writer;
alter function private.questions_ended_without_yes(uuid, uuid) owner to nech_knowledge_writer;
alter function private.refuse_message_in_place_of_answer() owner to nech_knowledge_writer;
alter function private.describe_artefact_versions(uuid[]) owner to nech_artefact_writer;
alter function private.record_pending_answer_audit() owner to nech_audit_writer;
alter function private.record_answer_permission_audit() owner to nech_audit_writer;

revoke create on schema private from nech_knowledge_writer, nech_artefact_writer, nech_audit_writer;

revoke all on function
  private.participant_side(uuid, uuid),
  private.answer_audience(uuid),
  private.unpermitted_answer_audience(uuid),
  private.pending_answer_seen_key(uuid, text, boolean, uuid[]),
  private.publish_knowledge_answer_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, text, uuid, text),
  private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text),
  private.decide_pending_answer_in_tx(uuid, text, text, text, text, text),
  private.describe_pending_answer_sources(uuid, uuid[]),
  private.pending_answer_blocker(uuid, uuid, uuid),
  private.list_pending_answers_in_tx(integer),
  private.list_answer_permissions_in_tx(uuid),
  private.end_answer_permission_in_tx(uuid),
  private.end_pending_answer_with_question(),
  private.end_pending_answers_of_agent(),
  private.notify_answer_waits(),
  private.questions_ended_without_yes(uuid, uuid),
  private.refuse_message_in_place_of_answer(),
  private.describe_artefact_versions(uuid[]),
  private.record_pending_answer_audit(),
  private.record_answer_permission_audit()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function private.participant_side(uuid, uuid) to nech_tenant;
grant execute on function private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text) to nech_tenant;
grant execute on function private.decide_pending_answer_in_tx(uuid, text, text, text, text, text) to nech_tenant;
grant execute on function private.list_pending_answers_in_tx(integer) to nech_tenant;
grant execute on function private.list_answer_permissions_in_tx(uuid) to nech_tenant;
grant execute on function private.end_answer_permission_in_tx(uuid) to nech_tenant;
grant execute on function private.describe_artefact_versions(uuid[]) to nech_knowledge_writer;

drop trigger if exists knowledge_requests_end_pending_answer on public.knowledge_requests;
create trigger knowledge_requests_end_pending_answer
  after update of status, question on public.knowledge_requests
  for each row execute function private.end_pending_answer_with_question();

drop trigger if exists participants_end_pending_answers on public.participants;
create trigger participants_end_pending_answers
  after update of owner_participant_id, revoked_at on public.participants
  for each row execute function private.end_pending_answers_of_agent();

drop trigger if exists knowledge_requests_notify_answer_waits on public.knowledge_requests;
create trigger knowledge_requests_notify_answer_waits
  after update of waiting_for_person_since on public.knowledge_requests
  for each row execute function private.notify_answer_waits();

drop trigger if exists pending_answers_audit on private.pending_answers;
create trigger pending_answers_audit
  after insert or update of status on private.pending_answers
  for each row execute function private.record_pending_answer_audit();

drop trigger if exists answer_permissions_audit on private.answer_permissions;
create trigger answer_permissions_audit
  after insert or update of ended_at on private.answer_permissions
  for each row execute function private.record_answer_permission_audit();

drop trigger if exists messages_refuse_in_place_of_answer on public.messages;
create trigger messages_refuse_in_place_of_answer
  before insert or update of blocks on public.messages
  for each row execute function private.refuse_message_in_place_of_answer();

drop trigger if exists message_mentions_refuse_in_place_of_answer on public.message_mentions;
create trigger message_mentions_refuse_in_place_of_answer
  after insert on public.message_mentions
  for each row execute function private.refuse_message_in_place_of_answer();

reset lock_timeout;
