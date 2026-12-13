do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_knowledge_writer') then
    create role nech_knowledge_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_knowledge_writer from nech_runtime;
revoke nech_knowledge_writer from nech_worker_runtime;
grant nech_knowledge_writer to postgres with inherit true, set true;

grant usage on schema public to nech_knowledge_writer;
grant usage on schema private to nech_knowledge_writer;
grant usage on schema util to nech_knowledge_writer;

create or replace function private.current_knowledge_request_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.knowledge_request_id')
$$;

create or replace function private.participant_scopes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'messages:send',
    'messages:read',
    'channels:write',
    'conversations:write',
    'requests:read',
    'requests:write',
    'artefacts:read',
    'artefacts:write',
    'handoffs:read',
    'handoffs:write',
    'knowledge:read',
    'knowledge:write',
    'memory:read',
    'memory:write'
  ]::text[]
$$;

revoke all on function private.current_knowledge_request_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.participant_scopes() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

grant execute on function private.current_knowledge_request_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_knowledge_writer;
grant execute on function private.participant_scopes() to nech_oauth_writer, nech_connection_writer, nech_request_writer;

revoke all on function private.notify_realtime_row() from nech_knowledge_writer;
revoke all on function private.notify_realtime_truncate() from nech_knowledge_writer;

create or replace function private.next_free_participant_handle(
  p_workspace_id uuid,
  p_display_name text,
  p_kind text,
  p_id uuid
)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_base text;
  v_candidate text;
  v_fallback_prefix text;
begin
  v_base := pg_catalog.btrim(
    pg_catalog.left(
      pg_catalog.btrim(
        pg_catalog.regexp_replace(
          pg_catalog.lower(coalesce(p_display_name, '')),
          '[^a-z0-9]+',
          '-',
          'g'
        ),
        '-'
      ),
      27
    ),
    '-'
  );

  if pg_catalog.char_length(v_base) < 2
     or v_base in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
    v_base := case p_kind
      when 'human' then 'user'
      when 'agent' then 'agent'
      when 'service' then 'service'
      else 'contact'
    end;
  end if;

  select x.c
    into v_candidate
    from (
      select v_base as c, 1 as n
      union all
      select v_base || '-' || g::text as c, g as n
        from pg_catalog.generate_series(2, 9999) as g
    ) as x
   where not exists (
     select 1
       from public.participants p
      where p.workspace_id = p_workspace_id
        and p.handle = x.c
   )
   order by x.n asc
   limit 1;

  if v_candidate is not null then
    return v_candidate;
  end if;

  v_fallback_prefix := pg_catalog.btrim(pg_catalog.left(v_base, 23), '-');
  if pg_catalog.char_length(v_fallback_prefix) < 1 then
    v_fallback_prefix := 'u';
  end if;

  v_candidate := v_fallback_prefix || '-' || pg_catalog.left(
    pg_catalog.replace(coalesce(p_id, pg_catalog.gen_random_uuid())::text, '-', ''),
    8
  );

  while exists (
    select 1
      from public.participants p
     where p.workspace_id = p_workspace_id
       and p.handle = v_candidate
  ) loop
    v_candidate := v_fallback_prefix || '-' || pg_catalog.left(
      pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
      8
    );
  end loop;

  return v_candidate;
end;
$$;

alter table public.participants
  add column if not exists handle text,
  add column if not exists description text null,
  add column if not exists capabilities text[] not null default '{}'::text[],
  add column if not exists knowledge_domains text[] not null default '{}'::text[],
  add column if not exists profile_revision integer not null default 0;

do $$
declare
  v_row record;
  v_handle text;
begin
  for v_row in
    select p.id, p.workspace_id, p.display_name, p.kind
      from public.participants p
     where p.handle is null
     order by p.workspace_id asc, p.created_at asc, p.id asc
  loop
    v_handle := private.next_free_participant_handle(
      v_row.workspace_id,
      v_row.display_name,
      v_row.kind,
      v_row.id
    );
    update public.participants p
       set handle = v_handle
     where p.id = v_row.id;
  end loop;
end
$$;

alter table public.participants
  alter column handle set not null;

alter table public.participants
  add constraint participants_workspace_handle_key unique (workspace_id, handle);

alter table public.participants
  add constraint participants_handle_check
  check (
    handle ~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
    and pg_catalog.char_length(handle) between 2 and 32
    and handle not in ('all', 'channel', 'everyone', 'here', 'nech', 'system')
  )
  not valid;

alter table public.participants
  add constraint participants_description_check
  check (
    description is null
    or (
      pg_catalog.char_length(description) between 1 and 2000
      and pg_catalog.char_length(pg_catalog.btrim(description, E' \t\r\n')) >= 1
    )
  )
  not valid;

alter table public.participants
  add constraint participants_capabilities_check
  check (
    pg_catalog.cardinality(capabilities) <= 32
    and pg_catalog.array_position(capabilities, null::text) is null
    and (
      capabilities = '{}'::text[]
      or pg_catalog.array_to_string(capabilities, ',') ~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?(,[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?)*$'
    )
  )
  not valid;

alter table public.participants
  add constraint participants_knowledge_domains_check
  check (
    pg_catalog.cardinality(knowledge_domains) <= 32
    and pg_catalog.array_position(knowledge_domains, null::text) is null
    and (
      knowledge_domains = '{}'::text[]
      or pg_catalog.array_to_string(knowledge_domains, ',') ~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?(,[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?)*$'
    )
  )
  not valid;

alter table public.participants
  add constraint participants_profile_revision_check
  check (profile_revision >= 0)
  not valid;

alter table public.participants validate constraint participants_handle_check;
alter table public.participants validate constraint participants_description_check;
alter table public.participants validate constraint participants_capabilities_check;
alter table public.participants validate constraint participants_knowledge_domains_check;
alter table public.participants validate constraint participants_profile_revision_check;

create index if not exists participants_capabilities_gin
  on public.participants using gin (capabilities);

create index if not exists participants_knowledge_domains_gin
  on public.participants using gin (knowledge_domains);

create or replace function private.participants_assert_canonical_tags()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_i integer;
  v_len integer;
begin
  v_len := coalesce(pg_catalog.array_length(new.capabilities, 1), 0);
  for v_i in 2..v_len loop
    if new.capabilities[v_i - 1] >= new.capabilities[v_i] collate "C" then
      raise exception 'participants.capabilities must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;

  v_len := coalesce(pg_catalog.array_length(new.knowledge_domains, 1), 0);
  for v_i in 2..v_len loop
    if new.knowledge_domains[v_i - 1] >= new.knowledge_domains[v_i] collate "C" then
      raise exception 'participants.knowledge_domains must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;

  return new;
end;
$$;

create or replace function private.assign_participant_handle()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(new.workspace_id::text));
  if new.handle is null then
    new.handle := private.next_free_participant_handle(
      new.workspace_id,
      new.display_name,
      new.kind,
      new.id
    );
  end if;
  return new;
end;
$$;

create or replace function private.record_participant_profile_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_actor text;
  v_actor_id uuid;
begin
  v_raw_actor := nullif(pg_catalog.current_setting('nech.participant_id', true), '');
  if v_raw_actor is null then
    return new;
  end if;

  begin
    v_actor_id := v_raw_actor::uuid;
  exception
    when invalid_text_representation then
      return new;
  end;

  if new.profile_revision is distinct from old.profile_revision then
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
      v_actor_id,
      'participant.profile_updated',
      'participant',
      new.id,
      pg_catalog.jsonb_build_object(
        'profile_revision', new.profile_revision,
        'handle_changed', new.handle is distinct from old.handle,
        'via_admin', v_actor_id is distinct from new.id
      )
    );
  end if;

  return new;
end;
$$;

create or replace function util.are_valid_knowledge_sources(p_sources jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_keys integer;
  v_kind text;
  v_url text;
  v_authority text;
begin
  if p_sources is null or pg_catalog.jsonb_typeof(p_sources) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_sources) > 20 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_sources)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    select pg_catalog.count(*)::integer
      into v_keys
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_keys <> 2 or pg_catalog.jsonb_typeof(v_elem->'kind') is distinct from 'string' then
      return false;
    end if;

    v_kind := v_elem->>'kind';
    if v_kind = 'message' then
      if pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string'
         or (v_elem->>'messageId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    elsif v_kind = 'artefact_version' then
      if pg_catalog.jsonb_typeof(v_elem->'artefactVersionId') is distinct from 'string'
         or (v_elem->>'artefactVersionId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return false;
      end if;
    elsif v_kind = 'url' then
      if pg_catalog.jsonb_typeof(v_elem->'url') is distinct from 'string' then
        return false;
      end if;
      v_url := v_elem->>'url';
      if pg_catalog.char_length(v_url) < 9
         or pg_catalog.char_length(v_url) > 2048
         or v_url !~ '^https://'
         or v_url ~ '[[:cntrl:][:space:]]' then
        return false;
      end if;
      v_authority := pg_catalog.split_part(
        pg_catalog.split_part(
          pg_catalog.split_part(pg_catalog.substr(v_url, 9), '/', 1),
          '?',
          1
        ),
        '#',
        1
      );
      if pg_catalog.char_length(v_authority) < 1
         or pg_catalog.strpos(v_authority, '@') > 0 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.are_valid_knowledge_uncertainties(p_items text[])
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item text;
begin
  if p_items is null then
    return false;
  end if;

  if pg_catalog.cardinality(p_items) > 10 then
    return false;
  end if;

  if pg_catalog.array_position(p_items, null::text) is not null then
    return false;
  end if;

  foreach v_item in array p_items
  loop
    if pg_catalog.char_length(v_item) < 1
       or pg_catalog.char_length(v_item) > 500
       or pg_catalog.char_length(pg_catalog.btrim(v_item, E' \t\r\n')) < 1 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.are_valid_request_message_blocks(
  p_blocks jsonb,
  p_request_id uuid
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text_block jsonb;
  v_ref_block jsonb;
  v_text_keys integer;
  v_ref_keys integer;
  v_text text;
  v_action text;
  v_status text;
begin
  if p_request_id is null
     or p_blocks is null
     or pg_catalog.jsonb_typeof(p_blocks) <> 'array'
     or pg_catalog.jsonb_array_length(p_blocks) <> 2 then
    return false;
  end if;

  v_text_block := p_blocks->0;
  v_ref_block := p_blocks->1;

  if pg_catalog.jsonb_typeof(v_text_block) <> 'object'
     or pg_catalog.jsonb_typeof(v_ref_block) <> 'object' then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_text_keys
    from pg_catalog.jsonb_object_keys(v_text_block);

  if v_text_keys <> 2
     or pg_catalog.jsonb_typeof(v_text_block->'type') is distinct from 'string'
     or (v_text_block->>'type') is distinct from 'text'
     or pg_catalog.jsonb_typeof(v_text_block->'text') is distinct from 'string' then
    return false;
  end if;

  v_text := v_text_block->>'text';
  if v_text is null
     or pg_catalog.char_length(v_text) < 1
     or pg_catalog.char_length(v_text) > 16000 then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_ref_keys
    from pg_catalog.jsonb_object_keys(v_ref_block);

  if v_ref_keys <> 4
     or pg_catalog.jsonb_typeof(v_ref_block->'type') is distinct from 'string'
     or (v_ref_block->>'type') is distinct from 'request_ref'
     or pg_catalog.jsonb_typeof(v_ref_block->'requestId') is distinct from 'string'
     or (v_ref_block->>'requestId') is distinct from p_request_id::text
     or pg_catalog.jsonb_typeof(v_ref_block->'action') is distinct from 'string'
     or pg_catalog.jsonb_typeof(v_ref_block->'status') is distinct from 'string' then
    return false;
  end if;

  v_action := v_ref_block->>'action';
  v_status := v_ref_block->>'status';

  if v_action not in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire', 'claim', 'release', 'lease_expire')
     or v_status not in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired') then
    return false;
  end if;

  return true;
end;
$$;

create or replace function util.are_valid_knowledge_message_blocks(
  p_blocks jsonb,
  p_knowledge_request_id uuid,
  p_kind text
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text_block jsonb;
  v_ref_block jsonb;
  v_text_keys integer;
  v_ref_keys integer;
  v_text text;
  v_action text;
  v_status text;
  v_outcome_type text;
  v_outcome text;
begin
  if p_knowledge_request_id is null
     or p_kind is null
     or p_kind not in ('knowledge_request', 'knowledge_response')
     or p_blocks is null
     or pg_catalog.jsonb_typeof(p_blocks) <> 'array'
     or pg_catalog.jsonb_array_length(p_blocks) <> 2 then
    return false;
  end if;

  v_text_block := p_blocks->0;
  v_ref_block := p_blocks->1;

  if pg_catalog.jsonb_typeof(v_text_block) <> 'object'
     or pg_catalog.jsonb_typeof(v_ref_block) <> 'object' then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_text_keys
    from pg_catalog.jsonb_object_keys(v_text_block);

  if v_text_keys <> 2
     or pg_catalog.jsonb_typeof(v_text_block->'type') is distinct from 'string'
     or (v_text_block->>'type') is distinct from 'text'
     or pg_catalog.jsonb_typeof(v_text_block->'text') is distinct from 'string' then
    return false;
  end if;

  v_text := v_text_block->>'text';
  if v_text is null
     or pg_catalog.char_length(v_text) < 1
     or pg_catalog.char_length(v_text) > 16000 then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_ref_keys
    from pg_catalog.jsonb_object_keys(v_ref_block);

  if v_ref_keys <> 5
     or not (v_ref_block ? 'outcome')
     or pg_catalog.jsonb_typeof(v_ref_block->'type') is distinct from 'string'
     or (v_ref_block->>'type') is distinct from 'knowledge_ref'
     or pg_catalog.jsonb_typeof(v_ref_block->'knowledgeRequestId') is distinct from 'string'
     or (v_ref_block->>'knowledgeRequestId') is distinct from p_knowledge_request_id::text
     or pg_catalog.jsonb_typeof(v_ref_block->'action') is distinct from 'string'
     or pg_catalog.jsonb_typeof(v_ref_block->'status') is distinct from 'string' then
    return false;
  end if;

  v_action := v_ref_block->>'action';
  v_status := v_ref_block->>'status';
  v_outcome_type := pg_catalog.jsonb_typeof(v_ref_block->'outcome');
  v_outcome := v_ref_block->>'outcome';

  if p_kind = 'knowledge_request' then
    if v_outcome_type <> 'null' then
      return false;
    end if;
    return (v_action = 'ask' and v_status = 'open')
        or (v_action = 'cancel' and v_status = 'cancelled');
  end if;

  if v_action <> 'answer'
     or v_status <> 'responded'
     or v_outcome_type <> 'string'
     or v_outcome not in ('answered', 'partial', 'unknown', 'restricted', 'declined') then
    return false;
  end if;

  return true;
end;
$$;

create table if not exists public.knowledge_requests (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  requester_participant_id uuid not null,
  recipient_participant_id uuid not null,
  question text not null,
  purpose text not null,
  domains text[] not null default '{}'::text[],
  sources_requested boolean not null default false,
  follow_up_allowed boolean not null default true,
  persistence_preference text not null default 'thread',
  status text not null default 'open',
  expiry_trigger text null,
  origin_message_id uuid null,
  correlation_id uuid not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  terminal_at timestamptz null,
  create_idempotency_key text not null,
  create_payload_hash text not null,
  constraint knowledge_requests_pkey primary key (id),
  constraint knowledge_requests_workspace_id_id_key unique (workspace_id, id),
  constraint knowledge_requests_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint knowledge_requests_workspace_id_recipient_key unique (workspace_id, id, recipient_participant_id),
  constraint knowledge_requests_create_idempotency_key unique (workspace_id, conversation_id, requester_participant_id, create_idempotency_key),
  constraint knowledge_requests_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint knowledge_requests_requester_fkey foreign key (workspace_id, requester_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint knowledge_requests_recipient_fkey foreign key (workspace_id, recipient_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint knowledge_requests_origin_message_fkey foreign key (workspace_id, conversation_id, origin_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint knowledge_requests_not_self_check check (requester_participant_id <> recipient_participant_id),
  constraint knowledge_requests_question_check check (pg_catalog.char_length(question) between 1 and 4000 and pg_catalog.char_length(pg_catalog.btrim(question, E' \t\r\n')) >= 1),
  constraint knowledge_requests_purpose_check check (pg_catalog.char_length(purpose) between 1 and 1000 and pg_catalog.char_length(pg_catalog.btrim(purpose, E' \t\r\n')) >= 1),
  constraint knowledge_requests_domains_check check (
    pg_catalog.cardinality(domains) <= 8
    and pg_catalog.array_position(domains, null::text) is null
    and (
      domains = '{}'::text[]
      or pg_catalog.array_to_string(domains, ',') ~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?(,[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?)*$'
    )
  ),
  constraint knowledge_requests_persistence_check check (persistence_preference in ('none', 'thread', 'personal', 'shared')),
  constraint knowledge_requests_status_check check (status in ('open', 'responded', 'cancelled', 'expired')),
  constraint knowledge_requests_terminal_pair_check check ((status <> 'open') = (terminal_at is not null)),
  constraint knowledge_requests_expiry_trigger_check check ((status = 'expired') = (expiry_trigger is not null) and (expiry_trigger is null or expiry_trigger in ('lazy', 'sweep'))),
  constraint knowledge_requests_expiry_check check (expires_at > created_at),
  constraint knowledge_requests_idempotency_len_check check (pg_catalog.char_length(create_idempotency_key) between 1 and 256),
  constraint knowledge_requests_payload_hash_check check (create_payload_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists knowledge_requests_recipient_status_idx
  on public.knowledge_requests (workspace_id, recipient_participant_id, status, created_at desc, id desc);

create index if not exists knowledge_requests_requester_status_idx
  on public.knowledge_requests (workspace_id, requester_participant_id, status, created_at desc, id desc);

create index if not exists knowledge_requests_conversation_created_idx
  on public.knowledge_requests (workspace_id, conversation_id, created_at desc, id desc);

create index if not exists knowledge_requests_due_idx
  on public.knowledge_requests (expires_at, id)
  where status = 'open';

create table if not exists public.knowledge_responses (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  knowledge_request_id uuid not null,
  responder_participant_id uuid not null,
  outcome text not null,
  answer text null,
  note text null,
  sources jsonb not null default '[]'::jsonb,
  uncertainties text[] not null default '{}'::text[],
  as_of_at timestamptz null,
  message_id uuid not null,
  idempotency_key text not null,
  payload_hash text not null,
  created_at timestamptz not null default now(),
  constraint knowledge_responses_pkey primary key (id),
  constraint knowledge_responses_workspace_id_id_key unique (workspace_id, id),
  constraint knowledge_responses_request_key unique (workspace_id, knowledge_request_id),
  constraint knowledge_responses_request_fkey foreign key (workspace_id, conversation_id, knowledge_request_id) references public.knowledge_requests (workspace_id, conversation_id, id) on delete cascade,
  constraint knowledge_responses_responder_fkey foreign key (workspace_id, knowledge_request_id, responder_participant_id) references public.knowledge_requests (workspace_id, id, recipient_participant_id) on delete cascade,
  constraint knowledge_responses_participant_fkey foreign key (workspace_id, responder_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint knowledge_responses_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint knowledge_responses_outcome_check check (outcome in ('answered', 'partial', 'unknown', 'restricted', 'declined')),
  constraint knowledge_responses_substantive_check check (
    (outcome in ('answered', 'partial')) = (answer is not null)
    and (outcome in ('answered', 'partial')) = (as_of_at is not null)
  ),
  constraint knowledge_responses_answer_check check (answer is null or (pg_catalog.char_length(answer) between 1 and 12000 and pg_catalog.char_length(pg_catalog.btrim(answer, E' \t\r\n')) >= 1)),
  constraint knowledge_responses_note_check check (note is null or (pg_catalog.char_length(note) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(note, E' \t\r\n')) >= 1)),
  constraint knowledge_responses_withheld_check check (
    outcome in ('answered', 'partial')
    or (answer is null and note is null and as_of_at is null and sources = '[]'::jsonb and uncertainties = '{}'::text[])
  ),
  constraint knowledge_responses_sources_check check (util.are_valid_knowledge_sources(sources)),
  constraint knowledge_responses_uncertainties_check check (util.are_valid_knowledge_uncertainties(uncertainties)),
  constraint knowledge_responses_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint knowledge_responses_payload_hash_check check (payload_hash ~ '^[0-9a-f]{64}$')
);

alter table public.messages
  add column if not exists knowledge_request_id uuid null;

alter table public.messages
  add constraint messages_knowledge_request_fkey
  foreign key (workspace_id, conversation_id, knowledge_request_id)
  references public.knowledge_requests (workspace_id, conversation_id, id)
  on delete cascade
  not valid;

alter table public.messages
  drop constraint if exists messages_kind_check;

alter table public.messages
  add constraint messages_kind_check
  check (kind in ('message', 'request', 'response', 'event', 'handoff', 'knowledge_request', 'knowledge_response'))
  not valid;

alter table public.messages
  drop constraint if exists messages_kind_request_pair_check;

alter table public.messages
  add constraint messages_kind_request_pair_check
  check (
    (kind = 'message' and request_id is null and handoff_id is null and knowledge_request_id is null)
    or (kind in ('request', 'response', 'event') and request_id is not null and handoff_id is null and knowledge_request_id is null and correlation_id is not null)
    or (kind = 'handoff' and handoff_id is not null and request_id is null and knowledge_request_id is null and correlation_id is not null)
    or (kind in ('knowledge_request', 'knowledge_response') and knowledge_request_id is not null and request_id is null and handoff_id is null and correlation_id is not null)
  )
  not valid;

alter table public.messages
  drop constraint if exists messages_blocks_live_or_tombstone_check;

alter table public.messages
  add constraint messages_blocks_live_or_tombstone_check
  check (
    (deleted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
    or (deleted_at is null and kind in ('request', 'response', 'event') and util.are_valid_request_message_blocks(blocks, request_id))
    or (deleted_at is null and kind = 'handoff' and util.are_valid_handoff_message_blocks(blocks, handoff_id))
    or (deleted_at is null and kind in ('knowledge_request', 'knowledge_response') and util.are_valid_knowledge_message_blocks(blocks, knowledge_request_id, kind))
    or (deleted_at is not null and kind = 'message' and blocks = '[]'::jsonb)
  )
  not valid;

alter table public.messages validate constraint messages_knowledge_request_fkey;
alter table public.messages validate constraint messages_kind_check;
alter table public.messages validate constraint messages_kind_request_pair_check;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;

create index if not exists messages_workspace_knowledge_request_idx
  on public.messages (workspace_id, knowledge_request_id)
  where knowledge_request_id is not null;

grant select (knowledge_request_id) on table public.messages to nech_tenant, nech_delivery_writer;
grant select (handle) on table public.participants to nech_delivery_writer;

alter table public.message_mentions
  add column if not exists source text not null default 'explicit';

alter table public.message_mentions
  add constraint message_mentions_source_check
  check (source in ('explicit', 'inline'))
  not valid;

alter table public.message_mentions validate constraint message_mentions_source_check;

grant update (source) on table public.message_mentions to nech_message_writer;
grant select (source) on table public.message_mentions to nech_delivery_writer;

drop policy if exists message_mentions_update_message_writer on public.message_mentions;
create policy message_mentions_update_message_writer on public.message_mentions
  for update to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

alter table public.requests
  alter column assignee_participant_id drop not null;

alter table public.requests
  add column if not exists claimable boolean not null default false,
  add column if not exists required_capabilities text[] not null default '{}'::text[],
  add column if not exists claim_lease_token integer not null default 0,
  add column if not exists claim_lease_seconds integer not null default 900,
  add column if not exists claim_lease_expires_at timestamptz null;

alter table public.requests
  add constraint requests_required_capabilities_check
  check (
    pg_catalog.cardinality(required_capabilities) <= 16
    and pg_catalog.array_position(required_capabilities, null::text) is null
    and (
      required_capabilities = '{}'::text[]
      or pg_catalog.array_to_string(required_capabilities, ',') ~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?(,[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?)*$'
    )
  )
  not valid;

alter table public.requests
  add constraint requests_claim_lease_token_check
  check (claim_lease_token >= 0)
  not valid;

alter table public.requests
  add constraint requests_claim_lease_seconds_check
  check (claim_lease_seconds between 60 and 3600)
  not valid;

alter table public.requests
  add constraint requests_assignee_presence_check
  check (claimable or assignee_participant_id is not null)
  not valid;

alter table public.requests
  add constraint requests_pool_requested_check
  check (not claimable or (status = 'requested') = (assignee_participant_id is null) or status in ('cancelled', 'expired'))
  not valid;

alter table public.requests
  add constraint requests_pool_no_decline_check
  check (not (claimable and status = 'declined'))
  not valid;

alter table public.requests
  add constraint requests_lease_shape_check
  check (
    (claim_lease_expires_at is not null) = (
      claimable
      and (status = 'accepted' or (status = 'needs_input' and awaiting = 'assignee'))
    )
  )
  not valid;

alter table public.requests
  add constraint requests_pool_fields_check
  check (claimable or (required_capabilities = '{}'::text[] and claim_lease_token = 0))
  not valid;

alter table public.requests validate constraint requests_required_capabilities_check;
alter table public.requests validate constraint requests_claim_lease_token_check;
alter table public.requests validate constraint requests_claim_lease_seconds_check;
alter table public.requests validate constraint requests_assignee_presence_check;
alter table public.requests validate constraint requests_pool_requested_check;
alter table public.requests validate constraint requests_pool_no_decline_check;
alter table public.requests validate constraint requests_lease_shape_check;
alter table public.requests validate constraint requests_pool_fields_check;

create index if not exists requests_lease_due_idx
  on public.requests (claim_lease_expires_at, id)
  where claim_lease_expires_at is not null;

create index if not exists requests_pool_open_idx
  on public.requests (workspace_id, conversation_id, created_at desc, id desc)
  where claimable and status = 'requested';

alter table public.request_transitions
  add column if not exists lease_token integer null;

alter table public.request_transitions
  add constraint request_transitions_lease_token_check
  check (lease_token is null or lease_token >= 1)
  not valid;

alter table public.request_transitions
  drop constraint if exists request_transitions_action_check;

alter table public.request_transitions
  add constraint request_transitions_action_check
  check (action in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire', 'claim', 'release', 'lease_expire'))
  not valid;

alter table public.request_transitions
  drop constraint if exists request_transitions_actor_check;

alter table public.request_transitions
  add constraint request_transitions_actor_check
  check (
    (actor_kind = 'participant' and actor_participant_id is not null and action not in ('expire', 'lease_expire') and (via_admin or message_id is not null))
    or (actor_kind = 'system_worker' and actor_participant_id is null and message_id is null and action in ('expire', 'lease_expire') and not via_admin)
  )
  not valid;

alter table public.request_transitions
  drop constraint if exists request_transitions_expiry_trigger_check;

alter table public.request_transitions
  add constraint request_transitions_expiry_trigger_check
  check ((action in ('expire', 'lease_expire')) = (expiry_trigger is not null) and (expiry_trigger is null or expiry_trigger in ('lazy', 'sweep')))
  not valid;

alter table public.request_transitions validate constraint request_transitions_lease_token_check;
alter table public.request_transitions validate constraint request_transitions_action_check;
alter table public.request_transitions validate constraint request_transitions_actor_check;
alter table public.request_transitions validate constraint request_transitions_expiry_trigger_check;

grant select (claimable, required_capabilities, claim_lease_token, claim_lease_seconds, claim_lease_expires_at) on table public.requests to nech_tenant;
grant select (lease_token) on table public.request_transitions to nech_tenant;
grant update (assignee_participant_id, claim_lease_token, claim_lease_seconds, claim_lease_expires_at) on table public.requests to nech_request_writer;

create or replace function private.requests_assert_canonical_capabilities()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_i integer;
  v_len integer;
begin
  v_len := coalesce(pg_catalog.array_length(new.required_capabilities, 1), 0);
  for v_i in 2..v_len loop
    if new.required_capabilities[v_i - 1] >= new.required_capabilities[v_i] collate "C" then
      raise exception 'requests.required_capabilities must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function private.knowledge_requests_assert_canonical_domains()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_i integer;
  v_len integer;
begin
  v_len := coalesce(pg_catalog.array_length(new.domains, 1), 0);
  for v_i in 2..v_len loop
    if new.domains[v_i - 1] >= new.domains[v_i] collate "C" then
      raise exception 'knowledge_requests.domains must be strictly ascending and unique' using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_refs jsonb;
  v_new_refs jsonb;
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.sequence is distinct from old.sequence
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.thread_root_message_id is distinct from old.thread_root_message_id
     or new.broadcast_to_channel is distinct from old.broadcast_to_channel
     or new.posted_at is distinct from old.posted_at
     or new.kind is distinct from old.kind
     or new.request_id is distinct from old.request_id
     or new.handoff_id is distinct from old.handoff_id
     or new.knowledge_request_id is distinct from old.knowledge_request_id
     or new.correlation_id is distinct from old.correlation_id
     or new.causation_id is distinct from old.causation_id then
    raise exception 'immutable message envelope column cannot change' using errcode = '42501';
  end if;

  if old.kind <> 'message' then
    if new.blocks is distinct from old.blocks
       or new.deleted_at is distinct from old.deleted_at
       or new.deleted_by_participant_id is distinct from old.deleted_by_participant_id
       or new.revision_count is distinct from old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'correlated message is immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.deleted_at is not null then
    raise exception 'soft-deleted message tombstone is immutable' using errcode = '42501';
  end if;

  if new.deleted_at is null then
    if new.deleted_by_participant_id is not null then
      raise exception 'deleted_by_participant_id must be null on live message' using errcode = '23514';
    end if;
    if not util.are_valid_live_message_blocks(new.blocks) then
      raise exception 'invalid live message blocks' using errcode = '23514';
    end if;
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_old_refs
      from pg_catalog.jsonb_array_elements(old.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_new_refs
      from pg_catalog.jsonb_array_elements(new.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    if v_new_refs is distinct from v_old_refs then
      raise exception 'message artefact_ref attachments are immutable' using errcode = '42501';
    end if;
    if new.blocks is distinct from old.blocks then
      if new.revision_count <> old.revision_count + 1 or new.edited_at is null then
        raise exception 'body edit must increment revision_count by 1 and set edited_at' using errcode = '23514';
      end if;
    else
      if new.revision_count <> old.revision_count or new.edited_at is distinct from old.edited_at then
        raise exception 'no-op body edit cannot increment revision_count' using errcode = '23514';
      end if;
    end if;
  else
    if new.deleted_by_participant_id is null
       or new.blocks <> '[]'::jsonb
       or new.revision_count <> old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'invalid soft-delete message transition' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.guard_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.requester_participant_id is distinct from old.requester_participant_id
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.input is distinct from old.input
     or new.requires_review is distinct from old.requires_review
     or new.correlation_id is distinct from old.correlation_id
     or new.create_idempotency_key is distinct from old.create_idempotency_key
     or new.create_payload_hash is distinct from old.create_payload_hash
     or new.created_at is distinct from old.created_at
     or new.claimable is distinct from old.claimable
     or new.required_capabilities is distinct from old.required_capabilities then
    raise exception 'immutable request column cannot change' using errcode = '42501';
  end if;

  if new.assignee_participant_id is distinct from old.assignee_participant_id then
    if not old.claimable
       or not (
         (old.assignee_participant_id is null and new.assignee_participant_id is not null)
         or (old.assignee_participant_id is not null and new.assignee_participant_id is null)
       ) then
      raise exception 'request assignee_participant_id transition is forbidden' using errcode = '42501';
    end if;
  end if;

  if new.claim_lease_token is distinct from old.claim_lease_token then
    if not old.claimable
       or old.assignee_participant_id is not null
       or new.assignee_participant_id is null
       or new.claim_lease_token <> old.claim_lease_token + 1 then
      raise exception 'request claim_lease_token may increment only by 1 on claim' using errcode = '42501';
    end if;
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal request is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.record_request_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
  v_metadata jsonb;
begin
  v_event_type := case new.action
    when 'create' then 'request.created'
    when 'accept' then 'request.accepted'
    when 'decline' then 'request.declined'
    when 'ask_input' then 'request.input_requested'
    when 'provide_input' then 'request.input_provided'
    when 'respond' then 'request.responded'
    when 'complete' then 'request.completed'
    when 'return' then 'request.returned'
    when 'fail' then 'request.failed'
    when 'cancel' then 'request.cancelled'
    when 'expire' then 'request.expired'
    when 'claim' then 'request.claimed'
    when 'release' then 'request.released'
    when 'lease_expire' then 'request.lease_expired'
    else null
  end;

  if v_event_type is null then
    raise exception 'unsupported request audit action: %', new.action using errcode = '22023';
  end if;

  v_metadata := pg_catalog.jsonb_build_object(
    'seq', new.seq,
    'from', new.from_status,
    'to', new.to_status,
    'via_admin', new.via_admin
  );

  if new.expiry_trigger is not null then
    v_metadata := v_metadata || pg_catalog.jsonb_build_object('trigger', new.expiry_trigger);
  end if;

  if new.lease_token is not null then
    v_metadata := v_metadata || pg_catalog.jsonb_build_object('lease_token', new.lease_token);
  end if;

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
    new.actor_kind,
    new.actor_participant_id,
    v_event_type,
    'request',
    new.request_id,
    v_metadata
  );

  return new;
end;
$$;

create or replace function private.guard_knowledge_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.requester_participant_id is distinct from old.requester_participant_id
     or new.recipient_participant_id is distinct from old.recipient_participant_id
     or new.question is distinct from old.question
     or new.purpose is distinct from old.purpose
     or new.domains is distinct from old.domains
     or new.sources_requested is distinct from old.sources_requested
     or new.follow_up_allowed is distinct from old.follow_up_allowed
     or new.persistence_preference is distinct from old.persistence_preference
     or new.correlation_id is distinct from old.correlation_id
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at
     or new.create_idempotency_key is distinct from old.create_idempotency_key
     or new.create_payload_hash is distinct from old.create_payload_hash then
    raise exception 'immutable knowledge_request column cannot change' using errcode = '42501';
  end if;

  if old.origin_message_id is not null and new.origin_message_id is distinct from old.origin_message_id then
    raise exception 'knowledge_request origin_message_id is immutable' using errcode = '42501';
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal knowledge_request is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_knowledge_request_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'knowledge_requests cannot be deleted directly' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) then
    raise exception 'knowledge_requests cannot be deleted directly' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.prevent_knowledge_response_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) and exists (
    select 1
      from public.knowledge_requests kr
     where kr.workspace_id = old.workspace_id
       and kr.id = old.knowledge_request_id
  ) then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.record_knowledge_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
        'knowledge.cancelled',
        'knowledge_request',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'from', old.status,
          'to', new.status
        )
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

create or replace function private.notify_realtime_m4_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_restricted_participant_id uuid := null;
begin
  if v_table = 'public.requests' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.awaiting is distinct from old.awaiting
           or new.transition_count is distinct from old.transition_count
           or new.terminal_at is distinct from old.terminal_at
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'request.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'q', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefacts' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.latest_version_number is distinct from old.latest_version_number
           or new.revoked_at is distinct from old.revoked_at
         )
       ) then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.id,
          'p', new.restricted_to_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefact_versions' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.scan_status is distinct from old.scan_status
           or new.revoked_at is distinct from old.revoked_at
           or new.storage_deleted_at is distinct from old.storage_deleted_at
         )
       ) then
      select a.restricted_to_participant_id
        into v_restricted_participant_id
        from public.artefacts a
       where a.workspace_id = new.workspace_id
         and a.id = new.artefact_id;

      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.artefact_id,
          'p', v_restricted_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoffs' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.closed_at is distinct from old.closed_at
           or new.latest_message_id is distinct from old.latest_message_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoff_exports' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.artefact_id is distinct from old.artefact_id
           or new.artefact_version_id is distinct from old.artefact_version_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.handoff_id,
        'p', new.requested_by_participant_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.knowledge_requests' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and new.status is distinct from old.status
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'knowledge_request.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'k', new.id
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected m4 realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

create or replace function private.extract_inline_mention_tokens(
  p_blocks jsonb,
  p_limit integer default 200
)
returns table (
  ord integer,
  token_kind text,
  handle text,
  participant_id uuid
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_max_limit integer := least(greatest(coalesce(p_limit, 200), 0), 200);
  v_ord integer := 0;
  v_seen_keys text[] := '{}'::text[];
  v_block jsonb;
  v_text text;
  v_lines text[];
  v_line text;
  v_rest text;
  v_bq_match text[];
  v_bq_prefix text;
  v_bq_depth integer;
  v_prev_bq_depth integer;
  v_ws_match text[];
  v_ws_str text;
  v_ws_chars integer;
  v_ws_ch text;
  v_ws_cap integer;
  v_lead_indent integer;
  v_trimmed text;
  v_list_indents integer[];
  v_list_len integer;
  v_container_indent integer;
  v_rel_indent integer;
  v_list_match text[];
  v_marker_len integer;
  v_after_marker text;
  v_marker_end_col integer;
  v_gap_cols integer;
  v_next_indent integer;
  v_unwrap integer;
  v_line_done boolean;
  v_in_fence boolean;
  v_fence_char text;
  v_fence_len integer;
  v_fence_bq_depth integer;
  v_fence_indent integer;
  v_in_indented boolean;
  v_can_start_indented boolean;
  v_opener_match text[];
  v_closer_match text[];
  v_para_lines text[];
  v_paragraphs text[];
  v_para text;
  v_clean text;
  v_remaining_chars integer := 65536;
  v_text_len integer;
  v_toks text[];
  v_closes integer[];
  v_tok_count integer;
  v_tok_i integer;
  v_out_parts text[];
  v_match record;
  v_uuid_text text;
  v_handle text;
  v_key text;
begin
  if p_blocks is null
     or pg_catalog.jsonb_typeof(p_blocks) <> 'array'
     or v_max_limit = 0 then
    return;
  end if;

  for v_block in
    select elem
      from pg_catalog.jsonb_array_elements(p_blocks) with ordinality as items(elem, item_ord)
     order by item_ord asc
  loop
    if v_ord >= v_max_limit or v_remaining_chars <= 0 then
      return;
    end if;

    if pg_catalog.jsonb_typeof(v_block) <> 'object'
       or (v_block->>'type') is distinct from 'text'
       or pg_catalog.jsonb_typeof(v_block->'text') is distinct from 'string' then
      continue;
    end if;

    v_text := v_block->>'text';
    if v_text is null then
      continue;
    end if;

    v_text_len := pg_catalog.char_length(v_text);
    if v_text_len > v_remaining_chars then
      v_text := pg_catalog.left(v_text, v_remaining_chars);
      v_remaining_chars := 0;
    else
      v_remaining_chars := v_remaining_chars - v_text_len;
    end if;

    if pg_catalog.strpos(v_text, '@') = 0 then
      continue;
    end if;

    v_text := pg_catalog.replace(pg_catalog.replace(v_text, E'\r\n', E'\n'), E'\r', E'\n');
    v_lines := pg_catalog.string_to_array(v_text, E'\n');

    v_in_fence := false;
    v_fence_char := '';
    v_fence_len := 0;
    v_fence_bq_depth := 0;
    v_fence_indent := 0;
    v_in_indented := false;
    v_can_start_indented := true;
    v_prev_bq_depth := 0;
    v_list_indents := '{}'::integer[];
    v_para_lines := '{}'::text[];
    v_paragraphs := '{}'::text[];

    foreach v_line in array v_lines
    loop
      if v_in_fence then
        v_rest := v_line;
        v_bq_depth := 0;
        if v_fence_bq_depth > 0 then
          v_bq_match := pg_catalog.regexp_match(v_rest, '^((?: {0,3}>[ \t]?)+)');
          if v_bq_match is null then
            v_bq_depth := 0;
          else
            v_bq_prefix := v_bq_match[1];
            v_bq_depth := pg_catalog.char_length(v_bq_prefix)
              - pg_catalog.char_length(pg_catalog.replace(v_bq_prefix, '>', ''));
            if v_bq_depth > v_fence_bq_depth then
              select pg_catalog.string_agg(t.m[1], '' order by t.ord)
                into v_bq_prefix
                from pg_catalog.regexp_matches(v_bq_prefix, ' {0,3}>[ \t]?', 'g')
                  with ordinality as t(m, ord)
               where t.ord <= v_fence_bq_depth;
              v_bq_depth := v_fence_bq_depth;
            end if;
            v_rest := pg_catalog.substr(v_rest, pg_catalog.char_length(v_bq_prefix) + 1);
            if pg_catalog.right(v_bq_prefix, 1) = E'\t' then
              v_rest := '  ' || v_rest;
            end if;
          end if;
        end if;

        if v_bq_depth < v_fence_bq_depth then
          v_in_fence := false;
          v_can_start_indented := true;
          v_in_indented := false;
          v_list_indents := '{}'::integer[];
          v_prev_bq_depth := v_bq_depth;
        else
          v_ws_match := pg_catalog.regexp_match(v_rest, '^([ \t]+)');
          if v_ws_match is null then
            v_ws_chars := 0;
            v_lead_indent := 0;
          else
            v_ws_str := v_ws_match[1];
            v_ws_chars := pg_catalog.char_length(v_ws_str);
            v_ws_cap := v_fence_indent + 4;
            if v_ws_chars >= v_ws_cap then
              v_lead_indent := v_ws_cap;
            elsif pg_catalog.strpos(v_ws_str, E'\t') = 0 then
              v_lead_indent := v_ws_chars;
            else
              v_lead_indent := 0;
              foreach v_ws_ch in array pg_catalog.string_to_array(v_ws_str, null) loop
                if v_ws_ch = ' ' then
                  v_lead_indent := v_lead_indent + 1;
                else
                  v_lead_indent := v_lead_indent + (4 - (v_lead_indent % 4));
                end if;
                exit when v_lead_indent >= v_ws_cap;
              end loop;
            end if;
          end if;
          v_trimmed := pg_catalog.substr(v_rest, v_ws_chars + 1);

          if v_trimmed <> '' and v_fence_indent > 0 and v_lead_indent < v_fence_indent then
            v_in_fence := false;
            v_can_start_indented := true;
            v_in_indented := false;
          else
            if v_trimmed <> '' and (v_lead_indent - v_fence_indent) <= 3 then
              v_closer_match := pg_catalog.regexp_match(v_trimmed, '^(`{3,}|~{3,})[ \t]*$');
              if v_closer_match is not null
                 and pg_catalog.left(v_closer_match[1], 1) = v_fence_char
                 and pg_catalog.char_length(v_closer_match[1]) >= v_fence_len then
                v_in_fence := false;
                v_can_start_indented := true;
                v_in_indented := false;
              end if;
            end if;
            continue;
          end if;
        end if;
      end if;

      v_bq_depth := 0;
      v_rest := v_line;
      v_bq_match := pg_catalog.regexp_match(v_rest, '^((?: {0,3}>[ \t]?)+)');
      if v_bq_match is not null then
        v_bq_prefix := v_bq_match[1];
        v_bq_depth := pg_catalog.char_length(v_bq_prefix)
          - pg_catalog.char_length(pg_catalog.replace(v_bq_prefix, '>', ''));
        v_rest := pg_catalog.substr(v_rest, pg_catalog.char_length(v_bq_prefix) + 1);
        if pg_catalog.right(v_bq_prefix, 1) = E'\t' then
          v_rest := '  ' || v_rest;
        end if;
      end if;

      v_ws_match := pg_catalog.regexp_match(v_rest, '^([ \t]+)');
      if v_ws_match is null then
        v_ws_chars := 0;
        v_lead_indent := 0;
      else
        v_ws_str := v_ws_match[1];
        v_ws_chars := pg_catalog.char_length(v_ws_str);
        v_list_len := coalesce(pg_catalog.array_length(v_list_indents, 1), 0);
        v_ws_cap := (
          case when v_list_len > 0 then v_list_indents[v_list_len] else 0 end
        ) + 4;
        if v_ws_chars >= v_ws_cap then
          v_lead_indent := v_ws_cap;
        elsif pg_catalog.strpos(v_ws_str, E'\t') = 0 then
          v_lead_indent := v_ws_chars;
        else
          v_lead_indent := 0;
          foreach v_ws_ch in array pg_catalog.string_to_array(v_ws_str, null) loop
            if v_ws_ch = ' ' then
              v_lead_indent := v_lead_indent + 1;
            else
              v_lead_indent := v_lead_indent + (4 - (v_lead_indent % 4));
            end if;
            exit when v_lead_indent >= v_ws_cap;
          end loop;
        end if;
      end if;
      v_trimmed := pg_catalog.substr(v_rest, v_ws_chars + 1);

      if v_trimmed = '' then
        if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
          v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
          v_para_lines := '{}'::text[];
        end if;
        if v_bq_depth < v_prev_bq_depth then
          v_list_indents := '{}'::integer[];
        end if;
        v_can_start_indented := true;
        v_prev_bq_depth := v_bq_depth;
        continue;
      end if;

      if v_bq_depth <> v_prev_bq_depth then
        if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
          v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
          v_para_lines := '{}'::text[];
        end if;
        v_list_indents := '{}'::integer[];
        v_in_indented := false;
        v_can_start_indented := true;
        v_prev_bq_depth := v_bq_depth;
      end if;

      v_list_len := coalesce(pg_catalog.array_length(v_list_indents, 1), 0);
      while v_list_len > 0 and v_lead_indent < v_list_indents[v_list_len] loop
        if v_list_len = 1 then
          v_list_indents := '{}'::integer[];
        else
          v_list_indents := v_list_indents[1:v_list_len - 1];
        end if;
        v_list_len := v_list_len - 1;
      end loop;
      v_container_indent := case when v_list_len > 0 then v_list_indents[v_list_len] else 0 end;
      v_rel_indent := v_lead_indent - v_container_indent;

      v_unwrap := 0;
      v_line_done := false;
      loop
        if v_rel_indent >= 4 then
          if v_in_indented or v_can_start_indented then
            v_in_indented := true;
            v_can_start_indented := false;
            if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
              v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
              v_para_lines := '{}'::text[];
            end if;
            v_line_done := true;
            exit;
          end if;
        end if;
        v_in_indented := false;

        if v_rel_indent <= 3 then
          v_opener_match := pg_catalog.regexp_match(v_trimmed, '^(?:(`{3,})[^`]*|(~{3,}).*)$');
          if v_opener_match is not null then
            if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
              v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
              v_para_lines := '{}'::text[];
            end if;
            v_in_fence := true;
            v_fence_bq_depth := v_bq_depth;
            v_fence_indent := v_container_indent;
            if v_opener_match[1] is not null then
              v_fence_char := '`';
              v_fence_len := pg_catalog.char_length(v_opener_match[1]);
            else
              v_fence_char := '~';
              v_fence_len := pg_catalog.char_length(v_opener_match[2]);
            end if;
            v_can_start_indented := false;
            v_line_done := true;
            exit;
          end if;

          if v_trimmed ~ '^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$'
             or (coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 and v_trimmed ~ '^=+[ \t]*$') then
            if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
              v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
              v_para_lines := '{}'::text[];
            end if;
            v_can_start_indented := true;
            v_line_done := true;
            exit;
          end if;

          if v_trimmed ~ '^#{1,6}(?:[ \t]|$)' then
            if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
              v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
              v_para_lines := '{}'::text[];
            end if;
            v_paragraphs := pg_catalog.array_append(v_paragraphs, v_trimmed);
            v_can_start_indented := true;
            v_line_done := true;
            exit;
          end if;

          if v_unwrap < 8 then
            if pg_catalog.left(v_trimmed, 1) = '>' then
              v_bq_match := pg_catalog.regexp_match(v_trimmed, '^((?: {0,3}>[ \t]?)+)');
              if v_bq_match is not null then
                if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
                  v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
                  v_para_lines := '{}'::text[];
                end if;
                v_bq_prefix := v_bq_match[1];
                v_bq_depth := v_bq_depth + pg_catalog.char_length(v_bq_prefix)
                  - pg_catalog.char_length(pg_catalog.replace(v_bq_prefix, '>', ''));
                v_prev_bq_depth := v_bq_depth;
                v_rest := pg_catalog.substr(v_trimmed, pg_catalog.char_length(v_bq_prefix) + 1);
                if pg_catalog.right(v_bq_prefix, 1) = E'\t' then
                  v_rest := '  ' || v_rest;
                end if;
                v_list_indents := '{}'::integer[];
                v_container_indent := 0;
                v_can_start_indented := true;
                v_ws_match := pg_catalog.regexp_match(v_rest, '^([ \t]+)');
                if v_ws_match is null then
                  v_ws_chars := 0;
                  v_lead_indent := 0;
                else
                  v_ws_str := v_ws_match[1];
                  v_ws_chars := pg_catalog.char_length(v_ws_str);
                  if v_ws_chars >= 4 then
                    v_lead_indent := 4;
                  elsif pg_catalog.strpos(v_ws_str, E'\t') = 0 then
                    v_lead_indent := v_ws_chars;
                  else
                    v_lead_indent := 0;
                    foreach v_ws_ch in array pg_catalog.string_to_array(v_ws_str, null) loop
                      if v_ws_ch = ' ' then
                        v_lead_indent := v_lead_indent + 1;
                      else
                        v_lead_indent := v_lead_indent + (4 - (v_lead_indent % 4));
                      end if;
                      exit when v_lead_indent >= 4;
                    end loop;
                  end if;
                end if;
                v_trimmed := pg_catalog.substr(v_rest, v_ws_chars + 1);
                v_rel_indent := v_lead_indent;
                v_unwrap := v_unwrap + 1;
                if v_trimmed = '' then
                  v_line_done := true;
                  exit;
                end if;
                continue;
              end if;
            end if;

            v_list_match := pg_catalog.regexp_match(v_trimmed, '^([-+*]|[0-9]{1,9}[.)])([ \t]+|$)');
            if v_list_match is not null then
              if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
                v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
                v_para_lines := '{}'::text[];
              end if;
              v_marker_len := pg_catalog.char_length(v_list_match[1]);
              v_after_marker := v_list_match[2];
              v_marker_end_col := v_lead_indent + v_marker_len;
              v_trimmed := pg_catalog.substr(
                v_trimmed,
                v_marker_len + pg_catalog.char_length(v_after_marker) + 1
              );
              v_can_start_indented := true;
              v_in_indented := false;
              if v_trimmed = '' then
                v_next_indent := v_marker_end_col + 1;
                v_list_indents := pg_catalog.array_append(v_list_indents, v_next_indent);
                v_line_done := true;
                exit;
              end if;
              if pg_catalog.char_length(v_after_marker) >= 5 then
                v_gap_cols := 5;
              elsif pg_catalog.strpos(v_after_marker, E'\t') = 0 then
                v_gap_cols := pg_catalog.char_length(v_after_marker);
              else
                v_gap_cols := 0;
                foreach v_ws_ch in array pg_catalog.string_to_array(v_after_marker, null) loop
                  if v_ws_ch = ' ' then
                    v_gap_cols := v_gap_cols + 1;
                  else
                    v_gap_cols := v_gap_cols + (4 - ((v_marker_end_col + v_gap_cols) % 4));
                  end if;
                  exit when v_gap_cols >= 5;
                end loop;
              end if;
              if v_gap_cols >= 5 then
                v_next_indent := v_marker_end_col + 1;
                v_lead_indent := v_marker_end_col + v_gap_cols;
              else
                v_next_indent := v_marker_end_col + v_gap_cols;
                v_lead_indent := v_next_indent;
              end if;
              v_list_indents := pg_catalog.array_append(v_list_indents, v_next_indent);
              v_container_indent := v_next_indent;
              v_rel_indent := v_lead_indent - v_container_indent;
              v_unwrap := v_unwrap + 1;
              continue;
            end if;
          end if;
        end if;

        exit;
      end loop;

      if v_line_done then
        continue;
      end if;

      v_can_start_indented := false;
      v_para_lines := pg_catalog.array_append(v_para_lines, v_trimmed);
    end loop;

    if coalesce(pg_catalog.array_length(v_para_lines, 1), 0) > 0 then
      v_paragraphs := pg_catalog.array_append(v_paragraphs, pg_catalog.array_to_string(v_para_lines, E'\n'));
    end if;

    foreach v_para in array v_paragraphs
    loop
      if v_ord >= v_max_limit then
        return;
      end if;

      if pg_catalog.strpos(v_para, '@') = 0 then
        continue;
      end if;

      if pg_catalog.strpos(v_para, '`') = 0 then
        v_clean := v_para;
      else
        with raw_tokens as (
          select
            t.ord::integer as tok_idx,
            t.m[1] as tok,
            (pg_catalog.left(t.m[1], 1) = '`') as is_bt,
            case
              when pg_catalog.left(t.m[1], 1) = '`'
                then pg_catalog.char_length(t.m[1])
              else 0
            end as bt_len
          from pg_catalog.regexp_matches(v_para, '(`+|[^`]+)', 'g') with ordinality as t(m, ord)
        ),
        with_bs as (
          select
            rt.tok_idx,
            rt.tok,
            rt.is_bt,
            rt.bt_len,
            case
              when rt.is_bt then (
                (pg_catalog.char_length(coalesce(
                  pg_catalog.substring(
                    lag(rt.tok) over (order by rt.tok_idx), '(\\+)$'
                  ),
                  ''
                )) % 2) = 1
              )
              else false
            end as odd_bs
          from raw_tokens rt
        ),
        bt_events as (
          select
            wb.tok_idx,
            wb.bt_len as match_len,
            false as is_query
          from with_bs wb
          where wb.is_bt
          union all
          select
            wb.tok_idx,
            wb.bt_len - 1 as match_len,
            true as is_query
          from with_bs wb
          where wb.is_bt and wb.odd_bs and wb.bt_len >= 2
        ),
        bt_matched as (
          select
            be.tok_idx,
            be.is_query,
            min(case when not be.is_query then be.tok_idx end) over (
              partition by be.match_len
              order by be.tok_idx desc, be.is_query asc
              rows between unbounded preceding and 1 preceding
            ) as close_idx
          from bt_events be
        ),
        paired as (
          select
            wb.tok_idx,
            wb.tok,
            case
              when not wb.is_bt then null::integer
              when wb.odd_bs and wb.bt_len = 1 then null::integer
              when wb.odd_bs and wb.bt_len >= 2 then bm_q.close_idx
              else bm_n.close_idx
            end as close_idx
          from with_bs wb
          left join bt_matched bm_n
            on bm_n.tok_idx = wb.tok_idx and not bm_n.is_query
          left join bt_matched bm_q
            on bm_q.tok_idx = wb.tok_idx and bm_q.is_query
        )
        select
          coalesce(pg_catalog.array_agg(p.tok order by p.tok_idx), '{}'::text[]),
          coalesce(pg_catalog.array_agg(p.close_idx order by p.tok_idx), '{}'::integer[])
          into v_toks, v_closes
          from paired p;

        v_tok_count := coalesce(pg_catalog.array_length(v_toks, 1), 0);
        v_out_parts := '{}'::text[];
        v_tok_i := 1;
        while v_tok_i <= v_tok_count loop
          if v_closes[v_tok_i] is not null then
            v_out_parts := pg_catalog.array_append(v_out_parts, ' ');
            v_tok_i := v_closes[v_tok_i] + 1;
          else
            v_out_parts := pg_catalog.array_append(v_out_parts, v_toks[v_tok_i]);
            v_tok_i := v_tok_i + 1;
          end if;
        end loop;
        v_clean := pg_catalog.array_to_string(v_out_parts, '');
      end if;

      if pg_catalog.strpos(v_clean, '@') = 0 then
        continue;
      end if;

      if pg_catalog.strpos(v_clean, '<') > 0 then
        v_clean := pg_catalog.regexp_replace(
          v_clean,
          '<(?:https?://[^\s<>]+|mailto:[^\s<>]+|[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)>',
          ' ',
          'gi'
        );
      end if;

      if pg_catalog.strpos(v_clean, '](') > 0 then
        v_clean := pg_catalog.regexp_replace(
          v_clean,
          '\]\((?:[^()\n]|\([^()\n]*\))*\)',
          '] ',
          'g'
        );
      end if;

      if pg_catalog.strpos(v_clean, '://') > 0 then
        v_clean := pg_catalog.regexp_replace(
          v_clean,
          'https?://[^\s<>]+',
          ' ',
          'gi'
        );
      end if;

      if pg_catalog.strpos(v_clean, '\') > 0 then
        v_clean := pg_catalog.regexp_replace(
          v_clean,
          '\\([\\@\[\]`])',
          ' ',
          'g'
        );
      end if;

      if pg_catalog.strpos(v_clean, ']@') > 0 then
        v_clean := pg_catalog.replace(v_clean, ']@', '] @');
      end if;

      if pg_catalog.strpos(v_clean, '@') = 0 then
        continue;
      end if;

      for v_match in
        select m
          from pg_catalog.regexp_matches(
            v_clean,
            '(^|[^A-Za-z0-9._%+@-])@(\[nech:p:([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})\]|([A-Za-z0-9][A-Za-z0-9_-]{0,30}[A-Za-z0-9]))(?![A-Za-z0-9_-]|\.[A-Za-z0-9])',
            'g'
          ) as m
      loop
        if v_match.m[3] is not null then
          v_uuid_text := pg_catalog.lower(v_match.m[3]);
          v_key := 'p:' || v_uuid_text;
          if not (v_key = any(v_seen_keys)) then
            v_seen_keys := v_seen_keys || v_key;
            v_ord := v_ord + 1;
            ord := v_ord;
            token_kind := 'id';
            handle := null;
            participant_id := v_uuid_text::uuid;
            return next;
            if v_ord >= v_max_limit then
              return;
            end if;
          end if;
        elsif v_match.m[4] is not null then
          v_handle := pg_catalog.lower(v_match.m[4]);
          if pg_catalog.char_length(v_handle) between 2 and 32
             and v_handle not in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
            v_key := 'h:' || v_handle;
            if not (v_key = any(v_seen_keys)) then
              v_seen_keys := v_seen_keys || v_key;
              v_ord := v_ord + 1;
              ord := v_ord;
              token_kind := 'handle';
              handle := v_handle;
              participant_id := null;
              return next;
              if v_ord >= v_max_limit then
                return;
              end if;
            end if;
          end if;
        end if;
      end loop;
    end loop;
  end loop;
end;
$$;

create or replace function private.append_message_core_with_refs_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_handoff_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_knowledge_request_id uuid default null,
  p_inline_mention_participant_ids uuid[] default '{}'::uuid[]
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_next_sequence bigint;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
  v_explicit_ids uuid[] := coalesce(p_mention_participant_ids, '{}'::uuid[]);
  v_inline_ids uuid[] := coalesce(p_inline_mention_participant_ids, '{}'::uuid[]);
begin
  if v_workspace_id is null
     or p_conversation_id is null
     or p_sender_participant_id is null
     or p_message_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_blocks is null
     or p_kind is null
     or p_broadcast_to_channel is null then
    raise exception 'invalid append_message_core_with_refs_in_tx arguments' using errcode = '22023';
  end if;

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  if not found then
    raise exception 'conversation unavailable in append_message_core_with_refs_in_tx' using errcode = '22023';
  end if;

  v_posted_at := now();

  insert into public.messages (
    id,
    workspace_id,
    conversation_id,
    sender_participant_id,
    sequence,
    idempotency_key,
    payload_hash,
    blocks,
    kind,
    request_id,
    handoff_id,
    knowledge_request_id,
    correlation_id,
    causation_id,
    posted_at,
    thread_root_message_id,
    broadcast_to_channel,
    revision_count,
    edited_at,
    deleted_at,
    deleted_by_participant_id
  ) values (
    p_message_id,
    v_workspace_id,
    p_conversation_id,
    p_sender_participant_id,
    v_next_sequence,
    p_idempotency_key,
    p_payload_hash,
    p_blocks,
    p_kind,
    p_request_id,
    p_handoff_id,
    p_knowledge_request_id,
    p_correlation_id,
    p_causation_id,
    v_posted_at,
    p_thread_root_message_id,
    p_broadcast_to_channel,
    0,
    null,
    null,
    null
  );

  if coalesce(pg_catalog.array_length(v_explicit_ids, 1), 0) > 0
     or coalesce(pg_catalog.array_length(v_inline_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id,
      source
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      combined.pid,
      combined.src
      from (
        select distinct pid, 'explicit'::text as src
          from pg_catalog.unnest(v_explicit_ids) as pid
         where pid is not null
        union all
        select distinct pid, 'inline'::text as src
          from pg_catalog.unnest(v_inline_ids) as pid
         where pid is not null
           and not (pid = any(v_explicit_ids))
      ) as combined
     order by combined.pid::text asc;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9090, pg_catalog.hashtext(v_workspace_id::text));

  insert into public.inbox_items (
    workspace_id,
    conversation_id,
    message_id,
    recipient_participant_id
  )
  select
    v_workspace_id,
    p_conversation_id,
    p_message_id,
    cm.participant_id
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and p.revoked_at is null
     and cm.participant_id <> p_sender_participant_id
     and (
       p.kind <> 'external_contact'
       or exists (
         select 1
           from public.contacts ct
          where ct.workspace_id = p.workspace_id
            and ct.participant_id = p.id
            and ct.revoked_at is null
       )
     );

  get diagnostics v_inbox_count = row_count;

  v_new_outbox_id := pg_catalog.gen_random_uuid();
  insert into public.outbox_events (
    id,
    workspace_id,
    conversation_id,
    message_id,
    event_type,
    status
  ) values (
    v_new_outbox_id,
    v_workspace_id,
    p_conversation_id,
    p_message_id,
    'message.appended',
    'pending'
  );

  return query
    select
      p_message_id,
      v_next_sequence,
      v_posted_at,
      v_new_outbox_id,
      v_inbox_count;
end;
$$;

create or replace function private.append_message_core_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[]
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return query
    select *
      from private.append_message_core_with_refs_in_tx(
        p_conversation_id,
        p_sender_participant_id,
        p_message_id,
        p_idempotency_key,
        p_payload_hash,
        p_blocks,
        p_kind,
        p_request_id,
        null,
        p_correlation_id,
        p_causation_id,
        p_thread_root_message_id,
        p_broadcast_to_channel,
        p_mention_participant_ids,
        null,
        '{}'::uuid[]
      );
end;
$$;

create or replace function private.create_handoff_in_tx(
  p_conversation_id uuid,
  p_recipient_participant_id uuid,
  p_request_id uuid,
  p_title text,
  p_objective text,
  p_summary text,
  p_expected_result text,
  p_decisions jsonb,
  p_constraints jsonb,
  p_open_questions jsonb,
  p_citations jsonb,
  p_items jsonb,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  status text,
  origin_message_id uuid,
  latest_message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  replayed boolean,
  closed_at timestamptz,
  result_summary text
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
  v_title text;
  v_objective text;
  v_summary text;
  v_expected_result text;
  v_decisions jsonb := coalesce(p_decisions, '[]'::jsonb);
  v_constraints jsonb := coalesce(p_constraints, '[]'::jsonb);
  v_open_questions jsonb := coalesce(p_open_questions, '[]'::jsonb);
  v_citations jsonb := coalesce(p_citations, '[]'::jsonb);
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_item_count integer := 0;
  v_elem jsonb;
  v_item_kind text;
  v_src_conv_text text;
  v_src_conv_id uuid;
  v_msg_text text;
  v_msg_id uuid;
  v_art_text text;
  v_art_id uuid;
  v_ver_text text;
  v_ver_id uuid;
  v_note text;
  v_has_message_items boolean := false;
  v_has_artefact_items boolean := false;
  v_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_msg_ids uuid[] := '{}'::uuid[];
  v_ver_ids uuid[] := '{}'::uuid[];
  v_seen_msg_ids uuid[] := '{}'::uuid[];
  v_seen_ver_ids uuid[] := '{}'::uuid[];
  v_normalized_items jsonb := '[]'::jsonb;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_conv record;
  v_return_conv record;
  v_return_conv_found boolean := false;
  v_all_sources_found boolean := true;
  v_existing public.handoffs%rowtype;
  v_verified_ver_count integer := 0;
  v_verified_msg_count integer := 0;
  v_handoff_id uuid;
  v_now timestamptz;
  v_msg_blocks jsonb;
  v_core record;
  v_pos integer := 0;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_recipient_participant_id is null
     or p_title is null
     or p_objective is null
     or p_summary is null
     or p_expected_result is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if p_recipient_participant_id = v_caller_id then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  v_objective := pg_catalog.btrim(p_objective, E' \t\r\n');
  v_summary := pg_catalog.btrim(p_summary, E' \t\r\n');
  v_expected_result := pg_catalog.btrim(p_expected_result, E' \t\r\n');

  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200
     or pg_catalog.char_length(v_objective) < 1 or pg_catalog.char_length(v_objective) > 2000
     or pg_catalog.char_length(v_summary) < 1 or pg_catalog.char_length(v_summary) > 12000
     or pg_catalog.char_length(v_expected_result) < 1 or pg_catalog.char_length(v_expected_result) > 4000
     or pg_catalog.char_length(p_idempotency_key) < 1 or pg_catalog.char_length(p_idempotency_key) > 256
     or not util.are_valid_handoff_text_array(v_decisions, 50, 500)
     or not util.are_valid_handoff_text_array(v_constraints, 50, 500)
     or not util.are_valid_handoff_text_array(v_open_questions, 50, 500)
     or not util.are_valid_handoff_citations(v_citations)
     or pg_catalog.jsonb_typeof(v_items) <> 'array' then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  v_item_count := pg_catalog.jsonb_array_length(v_items);
  if v_item_count > 50 then
    return query select 'item_limit_exceeded'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_items)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or pg_catalog.jsonb_typeof(v_elem->'itemKind') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_elem->'sourceConversationId') is distinct from 'string' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;

    v_item_kind := v_elem->>'itemKind';
    v_src_conv_text := v_elem->>'sourceConversationId';
    if v_src_conv_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
    v_src_conv_id := v_src_conv_text::uuid;

    if (v_elem ? 'note') and pg_catalog.jsonb_typeof(v_elem->'note') <> 'null' then
      if pg_catalog.jsonb_typeof(v_elem->'note') <> 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_note := pg_catalog.btrim(v_elem->>'note', E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
    else
      v_note := null;
    end if;

    v_source_conv_ids := v_source_conv_ids || v_src_conv_id;

    if v_item_kind = 'message' then
      if pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_msg_text := v_elem->>'messageId';
      if v_msg_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_msg_id := v_msg_text::uuid;
      if v_msg_id = any(v_seen_msg_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_seen_msg_ids := v_seen_msg_ids || v_msg_id;
      v_msg_ids := v_msg_ids || v_msg_id;
      v_has_message_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'message',
          'sourceConversationId', v_src_conv_id,
          'messageId', v_msg_id,
          'artefactId', null,
          'artefactVersionId', null,
          'note', v_note
        )
      );
    elsif v_item_kind = 'artefact_version' then
      if pg_catalog.jsonb_typeof(v_elem->'artefactId') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_elem->'artefactVersionId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_art_text := v_elem->>'artefactId';
      v_ver_text := v_elem->>'artefactVersionId';
      if v_art_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or v_ver_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_art_id := v_art_text::uuid;
      v_ver_id := v_ver_text::uuid;
      if v_ver_id = any(v_seen_ver_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_seen_ver_ids := v_seen_ver_ids || v_ver_id;
      v_ver_ids := v_ver_ids || v_ver_id;
      v_has_artefact_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'artefact_version',
          'sourceConversationId', v_src_conv_id,
          'messageId', null,
          'artefactId', v_art_id,
          'artefactVersionId', v_ver_id,
          'note', v_note
        )
      );
    else
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end loop;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'recipientParticipantId', p_recipient_participant_id,
          'requestId', p_request_id,
          'title', v_title,
          'objective', v_objective,
          'summary', v_summary,
          'expectedResult', v_expected_result,
          'decisions', v_decisions,
          'constraints', v_constraints,
          'openQuestions', v_open_questions,
          'citations', v_citations,
          'items', v_normalized_items
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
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
      array[v_caller_id, p_recipient_participant_id]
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
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_has_message_items and not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_has_artefact_items and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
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
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[p_conversation_id] || v_source_conv_ids) as cid;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid = p_conversation_id then
      select c.id, c.kind, c.archived_at, c.dm_pair_key
        into v_return_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for no key update;

      v_return_conv_found := found;
    else
      select c.id
        into v_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for share;

      if not found then
        v_all_sources_found := false;
      end if;
    end if;
  end loop;

  if not v_return_conv_found then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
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
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  select *
    into v_existing
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = p_conversation_id
     and h.sender_participant_id = v_caller_id
     and h.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.status,
        v_existing.origin_message_id,
        v_existing.latest_message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_existing.conversation_id
             and m.id = v_existing.origin_message_id
        ),
        null::uuid,
        0,
        v_existing.created_at,
        v_existing.updated_at,
        true,
        v_existing.closed_at,
        v_existing.result_summary;
    return;
  end if;

  if v_return_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_recipient_participant_id
       and p.revoked_at is null
       and (
         p.kind <> 'external_contact'
         or exists (
           select 1
             from public.contacts ct
            where ct.workspace_id = p.workspace_id
              and ct.participant_id = p.id
              and ct.revoked_at is null
         )
       )
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = p_recipient_participant_id
       and cm.revoked_at is null
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_return_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id <> p_recipient_participant_id
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = p_conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not v_all_sources_found then
    return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid <> p_conversation_id then
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = v_caller_id
           and cm.revoked_at is null
      ) or not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = p_recipient_participant_id
           and cm.revoked_at is null
      ) then
        return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
    end if;
  end loop;

  if p_request_id is not null then
    perform 1
      from public.requests r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.id = p_request_id
     for share;

    if not found then
      return query select 'request_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) > 0 then
    select pg_catalog.count(*)::integer
      into v_verified_ver_count
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_ver_ids, null) as v
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'artefact_version'
       and (elem->>'artefactVersionId')::uuid = v.version_id
       and (elem->>'artefactId')::uuid = v.artefact_id
       and (elem->>'sourceConversationId')::uuid = v.conversation_id;

    if v_verified_ver_count <> coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
     order by m.id::text asc
     for share;

    select pg_catalog.count(*)::integer
      into v_verified_msg_count
      from public.messages m
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'message'
       and (elem->>'messageId')::uuid = m.id
       and (elem->>'sourceConversationId')::uuid = m.conversation_id
     where m.workspace_id = v_workspace_id
       and m.deleted_at is null;

    if v_verified_msg_count <> coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) then
      return query select 'message_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  v_handoff_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();

  insert into public.handoffs (
    id,
    workspace_id,
    conversation_id,
    request_id,
    sender_participant_id,
    recipient_participant_id,
    status,
    title,
    objective,
    summary,
    expected_result,
    decisions,
    constraints,
    open_questions,
    citations,
    result_summary,
    origin_message_id,
    latest_message_id,
    idempotency_key,
    payload_hash,
    closed_at,
    created_at,
    updated_at
  ) values (
    v_handoff_id,
    v_workspace_id,
    p_conversation_id,
    p_request_id,
    v_caller_id,
    p_recipient_participant_id,
    'open',
    v_title,
    v_objective,
    v_summary,
    v_expected_result,
    v_decisions,
    v_constraints,
    v_open_questions,
    v_citations,
    null,
    null,
    null,
    p_idempotency_key,
    v_payload_hash,
    null,
    v_now,
    v_now
  );

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_normalized_items)
  loop
    v_pos := v_pos + 1;
    insert into public.handoff_items (
      workspace_id,
      conversation_id,
      handoff_id,
      position,
      item_kind,
      source_conversation_id,
      message_id,
      artefact_id,
      artefact_version_id,
      note,
      created_at
    ) values (
      v_workspace_id,
      p_conversation_id,
      v_handoff_id,
      v_pos,
      v_elem->>'itemKind',
      (v_elem->>'sourceConversationId')::uuid,
      case when (v_elem->>'itemKind') = 'message' then (v_elem->>'messageId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactVersionId')::uuid else null end,
      v_elem->>'note',
      v_now
    );
  end loop;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text('create', v_title, v_objective)
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff_id,
      'action', 'create',
      'status', 'open'
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:create:' || v_handoff_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff_id,
      v_handoff_id,
      null,
      null,
      false,
      array[p_recipient_participant_id],
      null,
      '{}'::uuid[]
    );

  update public.handoffs h
     set origin_message_id = v_core.message_id,
         latest_message_id = v_core.message_id,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff_id;

  insert into public.handoff_transitions (
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_workspace_id,
    p_conversation_id,
    v_handoff_id,
    v_caller_id,
    false,
    'create',
    null,
    'open',
    null,
    v_core.message_id,
    'create:' || v_handoff_id::text,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff_id,
      'open'::text,
      v_core.message_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_now,
      v_now,
      false,
      null::timestamptz,
      null::text;
end;
$$;

create or replace function private.transition_handoff_in_tx(
  p_handoff_id uuid,
  p_action text,
  p_note text,
  p_result_summary text,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  transition_id uuid,
  from_status text,
  to_status text,
  message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  closed_at timestamptz,
  updated_at timestamptz,
  replayed boolean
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
  v_note text := case when p_note is null then null else pg_catalog.btrim(p_note, E' \t\r\n') end;
  v_result_summary text := case when p_result_summary is null then null else pg_catalog.btrim(p_result_summary, E' \t\r\n') end;
  v_payload_hash text;
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_counterparty_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_transitions%rowtype;
  v_actor_role text;
  v_other_role text;
  v_next_status text;
  v_transition_id uuid;
  v_now timestamptz;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_blocks jsonb;
  v_core record;
  v_closed_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_handoff_id is null
     or p_action is null
     or p_action not in ('accept', 'ask_clarification', 'provide_clarification', 'return_result', 'complete', 'decline', 'cancel')
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or (v_note is not null and (pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 4000))
     or (v_result_summary is not null and (pg_catalog.char_length(v_result_summary) < 1 or pg_catalog.char_length(v_result_summary) > 12000)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action = 'return_result' and v_result_summary is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action <> 'return_result' and v_result_summary is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action in ('ask_clarification', 'provide_clarification') and v_note is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'handoffId', p_handoff_id,
          'action', p_action,
          'note', v_note,
          'resultSummary', v_result_summary
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  select h.conversation_id, h.sender_participant_id, h.recipient_participant_id
    into v_peek
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_caller_id = v_peek.sender_participant_id then
    v_counterparty_id := v_peek.recipient_participant_id;
  elsif v_caller_id = v_peek.recipient_participant_id then
    v_counterparty_id := v_peek.sender_participant_id;
  else
    v_counterparty_id := null;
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
      array[v_caller_id]
      || case when v_counterparty_id is not null then array[v_counterparty_id] else '{}'::uuid[] end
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
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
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
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_peek.conversation_id
     and h.id = p_handoff_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.handoff_transitions ht
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id
     and ht.actor_participant_id = v_caller_id
     and ht.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_handoff.id,
        v_existing.id,
        v_existing.from_status,
        v_existing.to_status,
        v_existing.message_id,
        case when v_existing.message_id is null then null else (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_handoff.conversation_id
             and m.id = v_existing.message_id
        ) end,
        null::uuid,
        0,
        v_handoff.closed_at,
        v_handoff.updated_at,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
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
            and cm.conversation_id = v_handoff.conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_caller_id = v_handoff.sender_participant_id then
    v_actor_role := 'sender';
    v_other_role := 'recipient';
  elsif v_caller_id = v_handoff.recipient_participant_id then
    v_actor_role := 'recipient';
    v_other_role := 'sender';
  else
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_next_status := private.handoff_next_status(v_handoff.status, p_action, v_actor_role);
  if v_next_status is null then
    if private.handoff_next_status(v_handoff.status, p_action, v_other_role) is not null then
      return query select 'forbidden_actor'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
      return;
    end if;
    return query select 'invalid_transition'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
    return;
  end if;

  if v_counterparty_id is not null and exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_handoff.conversation_id
       and cm.participant_id = v_counterparty_id
       and cm.revoked_at is null
       and p.revoked_at is null
       and (
         p.kind <> 'external_contact'
         or exists (
           select 1
             from public.contacts ct
            where ct.workspace_id = p.workspace_id
              and ct.participant_id = p.id
              and ct.revoked_at is null
         )
       )
  ) then
    v_mention_ids := array[v_counterparty_id];
  end if;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();
  v_closed_at := case when v_next_status in ('completed', 'declined', 'cancelled') then v_now else null end;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text(p_action, v_handoff.title, coalesce(v_note, v_result_summary))
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff.id,
      'action', p_action,
      'status', v_next_status
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_handoff.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:transition:' || v_transition_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff.id,
      v_handoff.id,
      v_handoff.latest_message_id,
      v_handoff.origin_message_id,
      false,
      v_mention_ids,
      null,
      '{}'::uuid[]
    );

  update public.handoffs h
     set status = v_next_status,
         result_summary = case when p_action = 'return_result' then v_result_summary else h.result_summary end,
         latest_message_id = v_core.message_id,
         closed_at = v_closed_at,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff.id;

  insert into public.handoff_transitions (
    id,
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_transition_id,
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    false,
    p_action,
    v_handoff.status,
    v_next_status,
    coalesce(v_note, case when p_action = 'return_result' then pg_catalog.left(v_result_summary, 4000) else null end),
    v_core.message_id,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff.id,
      v_transition_id,
      v_handoff.status,
      v_next_status,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_closed_at,
      v_now,
      false;
end;
$$;

drop function if exists private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]);

create or replace function private.append_message_in_tx(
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
  p_artefact_version_ids uuid[] default null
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
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_principal_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_explicit_mentions uuid[] := '{}'::uuid[];
  v_inline_budget integer := 50;
  v_inline_tokens jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_inline_only_mentions uuid[] := '{}'::uuid[];
  v_final_mentions uuid[] := '{}'::uuid[];
  v_stored_mentions uuid[] := '{}'::uuid[];
  v_artefact_version_ids uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_claim_outcome text;
  v_existing record;
  v_root record;
  v_target_id uuid;
  v_target_ok boolean;
  v_tok jsonb;
  v_resolved_pid uuid;
  v_artefact_blocks jsonb := '[]'::jsonb;
  v_verified_artefact_count integer := 0;
  v_final_blocks jsonb;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_broadcast_to_channel is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if p_mention_participant_ids is not null then
    if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_explicit_mentions
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
    if coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0) > 50 then
      return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_artefact_version_ids is not null then
    if pg_catalog.array_position(p_artefact_version_ids, null::uuid) is not null then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    select coalesce(pg_catalog.array_agg(vid order by first_ord asc), '{}'::uuid[])
      into v_artefact_version_ids
      from (
        select u.vid, pg_catalog.min(u.ord) as first_ord
          from pg_catalog.unnest(p_artefact_version_ids) with ordinality as u(vid, ord)
         group by u.vid
      ) dedup;
    if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 10 then
      return query select 'artefact_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.revoked_at is null
    ) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0
     and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  v_inline_budget := 50 - coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0);
  if v_inline_budget > 0 then
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'kind', t.token_kind,
          'handle', t.handle,
          'participantId', t.participant_id
        )
        order by t.ord asc
      ),
      '[]'::jsonb
    )
      into v_inline_tokens
      from private.extract_inline_mention_tokens(p_blocks, v_inline_budget) as t;

    select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
      into v_inline_candidate_ids
      from (
        select p.id as cid
          from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
          join public.participants p
            on p.workspace_id = v_workspace_id
           and tok->>'kind' = 'handle'
           and p.handle = tok->>'handle'
        union
        select (tok->>'participantId')::uuid as cid
          from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
         where tok->>'kind' = 'id'
           and tok->>'participantId' is not null
      ) as cands;
  end if;

  if v_principal_kind = 'external-contact'
     or coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0) > 0
     or coalesce(pg_catalog.array_length(v_inline_candidate_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_explicit_mentions || v_inline_candidate_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0
     and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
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
      array[v_caller_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
      || v_explicit_mentions
      || v_inline_candidate_ids
    ) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key, c.last_sequence
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id = v_caller_id
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = p_conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_broadcast_to_channel then
    if p_thread_root_message_id is null or v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_broadcast'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  select
    m.id,
    m.sequence,
    m.payload_hash,
    m.posted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_existing
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.sender_participant_id = v_caller_id
     and m.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if p_webhook_event_id is not null or v_existing.payload_hash <> p_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;

    select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[])
      into v_stored_mentions
      from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = v_existing.id;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.sequence,
        v_existing.posted_at,
        null::uuid,
        0,
        true,
        v_existing.thread_root_message_id,
        v_existing.broadcast_to_channel,
        v_stored_mentions;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0 then
    select
      pg_catalog.count(*)::integer,
      coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'type', 'artefact_ref',
            'artefactId', v.artefact_id,
            'versionId', v.version_id,
            'versionNumber', v.version_number,
            'filename', v.filename,
            'detectedMimeType', v.detected_mime_type,
            'sizeBytes', v.size_bytes,
            'sha256', v.sha256
          )
          order by pg_catalog.array_position(v_artefact_version_ids, v.version_id) asc
        ),
        '[]'::jsonb
      )
      into v_verified_artefact_count, v_artefact_blocks
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_artefact_version_ids, p_conversation_id) as v;

    if v_verified_artefact_count <> coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id
     for share;

    if not found then
      return query select 'invalid_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  foreach v_target_id in array v_explicit_mentions
  loop
    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = v_target_id
         and cm.revoked_at is null
         and p.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.revoked_at is null
           )
         )
    ) into v_target_ok;

    if not v_target_ok then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end loop;

  for v_tok in select value from pg_catalog.jsonb_array_elements(v_inline_tokens)
  loop
    v_resolved_pid := null;
    if (v_tok->>'kind') = 'handle' then
      select p.id
        into v_resolved_pid
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_workspace_id
         and p.handle = v_tok->>'handle'
         and p.id = any(v_lock_participant_ids)
         and p.revoked_at is null
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.revoked_at is null
           )
         );
    elsif (v_tok->>'kind') = 'id' then
      select p.id
        into v_resolved_pid
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_workspace_id
         and p.id = (v_tok->>'participantId')::uuid
         and p.revoked_at is null
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.revoked_at is null
           )
         );
    end if;

    if v_resolved_pid is not null
       and not (v_resolved_pid = any(v_explicit_mentions))
       and not (v_resolved_pid = any(v_inline_only_mentions)) then
      v_inline_only_mentions := v_inline_only_mentions || v_resolved_pid;
    end if;
  end loop;

  if p_webhook_event_id is not null then
    if v_principal_kind <> 'machine' or v_connection_id is distinct from p_webhook_connection_id then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;

    v_claim_outcome := private.claim_webhook_event(
      v_workspace_id,
      p_webhook_connection_id,
      p_webhook_provider,
      p_webhook_event_id,
      p_conversation_id
    );

    if v_claim_outcome = 'duplicate' then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_claim_outcome <> 'claimed' then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  v_final_blocks := p_blocks || v_artefact_blocks;

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      p_idempotency_key,
      p_payload_hash,
      v_final_blocks,
      'message',
      null,
      null,
      null,
      null,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_explicit_mentions,
      null,
      v_inline_only_mentions
    );

  select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
    into v_final_mentions
    from pg_catalog.unnest(v_explicit_mentions || v_inline_only_mentions) as pid
   where pid is not null;

  return query
    select
      'ok'::text,
      v_core.message_id,
      v_core.sequence,
      v_core.posted_at,
      v_core.outbox_id,
      v_core.inbox_count,
      false,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_final_mentions;
end;
$$;

drop function if exists private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer);

create or replace function private.edit_message_in_tx(
  p_conversation_id uuid,
  p_message_id uuid,
  p_blocks jsonb,
  p_replace_mentions boolean,
  p_mention_participant_ids uuid[],
  p_expected_revision integer
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  revision_count integer,
  edited_at timestamptz,
  posted_at timestamptz,
  thread_root_message_id uuid,
  broadcast_to_channel boolean,
  sender_participant_id uuid,
  blocks jsonb,
  mention_participant_ids uuid[]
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
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_requested_mentions uuid[] := '{}'::uuid[];
  v_inline_tokens jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_existing_all uuid[] := '{}'::uuid[];
  v_existing_explicit uuid[] := '{}'::uuid[];
  v_target_explicit uuid[] := '{}'::uuid[];
  v_added_explicit uuid[] := '{}'::uuid[];
  v_inline_budget integer := 0;
  v_target_inline uuid[] := '{}'::uuid[];
  v_target_all uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_tok jsonb;
  v_tok_idx integer := 0;
  v_resolved_pid uuid;
  v_existing_refs jsonb := '[]'::jsonb;
  v_merged_blocks jsonb;
  v_next_revision integer;
  v_next_edited_at timestamptz;
  v_final_mentions uuid[] := '{}'::uuid[];
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.revoked_at is null
    ) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select m.sender_participant_id, m.kind, m.deleted_at
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'kind', t.token_kind,
        'handle', t.handle,
        'participantId', t.participant_id
      )
      order by t.ord asc
    ),
    '[]'::jsonb
  )
    into v_inline_tokens
    from private.extract_inline_mention_tokens(p_blocks, 50) as t;

  select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
    into v_inline_candidate_ids
    from (
      select p.id as cid
        from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
        join public.participants p
          on p.workspace_id = v_workspace_id
         and tok->>'kind' = 'handle'
         and p.handle = tok->>'handle'
      union
      select (tok->>'participantId')::uuid as cid
        from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
       where tok->>'kind' = 'id'
         and tok->>'participantId' is not null
    ) as cands;

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0)
     or coalesce(pg_catalog.array_length(v_inline_candidate_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_requested_mentions || v_inline_candidate_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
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
      array[v_caller_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
      || v_requested_mentions
      || v_inline_candidate_ids
    ) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id = v_caller_id
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = p_conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.blocks,
    m.revision_count,
    m.edited_at,
    m.posted_at,
    m.deleted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
    return;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[]),
         coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc) filter (where mm.source = 'explicit'), '{}'::uuid[])
    into v_existing_all, v_existing_explicit
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id, v_msg.blocks, v_existing_all;
    return;
  end if;

  select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_existing_refs
    from pg_catalog.jsonb_array_elements(v_msg.blocks) with ordinality as items(elem, ord)
   where elem->>'type' = 'artefact_ref';

  v_merged_blocks := p_blocks || v_existing_refs;

  if p_replace_mentions or (v_msg.blocks is distinct from v_merged_blocks) then
    if p_replace_mentions then
      v_target_explicit := v_requested_mentions;
    else
      v_target_explicit := v_existing_explicit;
    end if;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_explicit
      from pg_catalog.unnest(v_target_explicit) as pid
     where not (pid = any(v_existing_explicit));

    foreach v_target_id in array v_added_explicit
    loop
      select exists (
        select 1
          from public.conversation_members cm
          join public.participants p
            on p.workspace_id = cm.workspace_id
           and p.id = cm.participant_id
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = p_conversation_id
           and cm.participant_id = v_target_id
           and cm.revoked_at is null
           and p.revoked_at is null
           and (
             p.kind <> 'external_contact'
             or exists (
               select 1
                 from public.contacts ct
                where ct.workspace_id = p.workspace_id
                  and ct.participant_id = p.id
                  and ct.revoked_at is null
             )
           )
      ) into v_target_ok;

      if not v_target_ok then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb, '{}'::uuid[];
        return;
      end if;
    end loop;

    v_inline_budget := 50 - coalesce(pg_catalog.array_length(v_target_explicit, 1), 0);
    v_tok_idx := 0;
    for v_tok in select value from pg_catalog.jsonb_array_elements(v_inline_tokens)
    loop
      v_tok_idx := v_tok_idx + 1;
      if v_tok_idx > v_inline_budget then
        exit;
      end if;

      v_resolved_pid := null;
      if (v_tok->>'kind') = 'handle' then
        select p.id
          into v_resolved_pid
          from public.participants p
          join public.conversation_members cm
            on cm.workspace_id = p.workspace_id
           and cm.participant_id = p.id
         where p.workspace_id = v_workspace_id
           and p.handle = v_tok->>'handle'
           and p.id = any(v_lock_participant_ids)
           and p.revoked_at is null
           and cm.conversation_id = p_conversation_id
           and cm.revoked_at is null
           and (
             p.kind <> 'external_contact'
             or exists (
               select 1
                 from public.contacts ct
                where ct.workspace_id = p.workspace_id
                  and ct.participant_id = p.id
                  and ct.revoked_at is null
             )
           );
      elsif (v_tok->>'kind') = 'id' then
        select p.id
          into v_resolved_pid
          from public.participants p
          join public.conversation_members cm
            on cm.workspace_id = p.workspace_id
           and cm.participant_id = p.id
         where p.workspace_id = v_workspace_id
           and p.id = (v_tok->>'participantId')::uuid
           and p.revoked_at is null
           and cm.conversation_id = p_conversation_id
           and cm.revoked_at is null
           and (
             p.kind <> 'external_contact'
             or exists (
               select 1
                 from public.contacts ct
                where ct.workspace_id = p.workspace_id
                  and ct.participant_id = p.id
                  and ct.revoked_at is null
             )
           );
      end if;

      if v_resolved_pid is not null
         and not (v_resolved_pid = any(v_target_explicit))
         and not (v_resolved_pid = any(v_target_inline)) then
        v_target_inline := v_target_inline || v_resolved_pid;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_target_all
      from pg_catalog.unnest(v_target_explicit || v_target_inline) as pid
     where pid is not null;

    delete from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and not (mm.mentioned_participant_id = any(v_target_all));

    update public.message_mentions mm
       set source = 'explicit'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_explicit)
       and mm.source <> 'explicit';

    update public.message_mentions mm
       set source = 'inline'
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id
       and mm.mentioned_participant_id = any(v_target_inline)
       and mm.source <> 'inline';

    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id,
      source
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      ins.pid,
      ins.src
      from (
        select pid, 'explicit'::text as src
          from pg_catalog.unnest(v_target_explicit) as pid
         where not (pid = any(v_existing_all))
        union all
        select pid, 'inline'::text as src
          from pg_catalog.unnest(v_target_inline) as pid
         where not (pid = any(v_existing_all))
      ) as ins
     order by ins.pid::text asc;
  end if;

  if v_msg.blocks is distinct from v_merged_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = v_merged_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

  select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[])
    into v_final_mentions
    from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  return query
    select
      'ok'::text,
      v_msg.id,
      v_msg.sequence,
      v_next_revision,
      v_next_edited_at,
      v_msg.posted_at,
      v_msg.thread_root_message_id,
      v_msg.broadcast_to_channel,
      v_msg.sender_participant_id,
      v_merged_blocks,
      v_final_mentions;
end;
$$;

create or replace function private.load_delivery_payload_in_tx(
  p_delivery_id uuid,
  p_lease_token bigint
)
returns table (
  delivery_id uuid,
  connection_id uuid,
  recipient_participant_id uuid,
  destination_url text,
  target_active boolean,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  message_json jsonb,
  reply_count integer,
  latest_reply_at timestamptz,
  mentions_json jsonb,
  envelopes_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_dest_url text;
  v_target_active boolean := false;
  v_conv_kind text;
  v_channel_slug text;
  v_channel_name text;
  v_msg_json jsonb;
  v_reply_count integer := 0;
  v_latest_reply_at timestamptz;
  v_mentions_json jsonb := '[]'::jsonb;
  v_envelopes_json jsonb := '[]'::jsonb;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_delivery_id is null
     or p_lease_token is null then
    return;
  end if;

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = v_auth_outbox_id
     and d.id = p_delivery_id
     and d.lease_token = p_lease_token
     and d.status = 'leased'
     and d.lease_expires_at > pg_catalog.clock_timestamp();

  if not found then
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = v_del.outbox_id;

  if not found then
    return;
  end if;

  select c.destination_url
    into v_dest_url
    from public.connections c
    join public.participants p
      on p.workspace_id = c.workspace_id
     and p.id = c.participant_id
    join public.conversation_members cm
      on cm.workspace_id = p.workspace_id
     and cm.conversation_id = v_outbox.conversation_id
     and cm.participant_id = p.id
   where c.workspace_id = v_workspace_id
     and c.id = v_del.connection_id
     and c.participant_id = v_del.recipient_participant_id
     and c.status = 'active'
     and c.revoked_at is null
     and c.destination_url is not null
     and p.revoked_at is null
     and p.kind in ('agent', 'service')
     and cm.revoked_at is null;

  v_target_active := found;

  select
    conv.kind,
    ch.slug,
    ch.name
    into v_conv_kind, v_channel_slug, v_channel_name
    from public.conversations conv
    left join public.channels ch
      on ch.workspace_id = conv.workspace_id
     and ch.conversation_id = conv.id
   where conv.workspace_id = v_workspace_id
     and conv.id = v_outbox.conversation_id;

  if v_conv_kind is null then
    return;
  end if;

  select
    pg_catalog.jsonb_build_object(
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'sequence', m.sequence::text,
      'kind', m.kind,
      'requestId', m.request_id,
      'handoffId', m.handoff_id,
      'knowledgeRequestId', m.knowledge_request_id,
      'correlationId', m.correlation_id,
      'causationId', m.causation_id,
      'blocks', m.blocks,
      'postedAt', pg_catalog.to_char(m.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'revisionCount', m.revision_count,
      'editedAt', case when m.edited_at is null then null else pg_catalog.to_char(m.edited_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
      'deletedAt', case when m.deleted_at is null then null else pg_catalog.to_char(m.deleted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
    )
    into v_msg_json
    from public.messages m
    left join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
   where m.workspace_id = v_workspace_id
     and m.id = v_del.message_id;

  if v_msg_json is null then
    return;
  end if;

  select
    count(*)::integer,
    max(r.posted_at)
    into v_reply_count, v_latest_reply_at
    from public.messages r
   where r.workspace_id = v_workspace_id
     and r.conversation_id = v_outbox.conversation_id
     and r.thread_root_message_id = v_del.message_id
     and r.deleted_at is null;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'participantId', mm.mentioned_participant_id,
        'displayName', mp.display_name,
        'handle', mp.handle,
        'source', mm.source
      )
      order by mm.mentioned_participant_id asc
    ),
    '[]'::jsonb
  )
    into v_mentions_json
    from public.message_mentions mm
    left join public.participants mp
      on mp.workspace_id = mm.workspace_id
     and mp.id = mm.mentioned_participant_id
   where mm.workspace_id = v_workspace_id
     and mm.message_id = v_del.message_id;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'secretId', e.secret_id,
        'version', e.version,
        'keyId', e.key_id,
        'ivHex', pg_catalog.encode(e.iv, 'hex'),
        'ciphertextHex', pg_catalog.encode(e.ciphertext, 'hex'),
        'authTagHex', pg_catalog.encode(e.auth_tag, 'hex')
      )
      order by e.ord asc
    ),
    '[]'::jsonb
  )
    into v_envelopes_json
    from private.read_outbound_sign_envelopes(v_workspace_id, v_del.connection_id) with ordinality as e(secret_id, version, key_id, iv, ciphertext, auth_tag, ord);

  return query
    select
      v_del.id,
      v_del.connection_id,
      v_del.recipient_participant_id,
      v_dest_url,
      v_target_active,
      v_outbox.conversation_id,
      v_conv_kind,
      v_channel_slug,
      v_channel_name,
      v_msg_json,
      coalesce(v_reply_count, 0),
      v_latest_reply_at,
      v_mentions_json,
      v_envelopes_json;
end;
$$;

drop function if exists private.append_message_core_with_handoff_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[]);

drop function if exists private.request_next_status(text, text, text, boolean, text);

create or replace function private.request_next_status(
  p_from_status text,
  p_action text,
  p_actor_role text,
  p_requires_review boolean,
  p_awaiting text,
  p_claimable boolean default false
)
returns table (
  allowed boolean,
  error_code text,
  to_status text,
  awaiting_after text,
  needs_counterpart_active boolean,
  message_kind text
)
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_from_status is null
     or p_action is null
     or p_actor_role is null
     or p_requires_review is null
     or p_claimable is null
     or p_from_status not in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired')
     or p_action not in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire', 'claim', 'release', 'lease_expire')
     or p_actor_role not in ('requester', 'assignee', 'candidate', 'admin', 'system')
     or (p_awaiting is not null and p_awaiting not in ('requester', 'assignee')) then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if p_action = 'create' then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if (p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail', 'release') and p_actor_role <> 'assignee')
     or (p_action = 'claim' and p_actor_role <> 'candidate')
     or (p_action in ('provide_input', 'complete', 'return') and p_actor_role <> 'requester')
     or (p_action = 'cancel' and p_actor_role not in ('requester', 'admin'))
     or (p_action in ('expire', 'lease_expire') and p_actor_role <> 'system') then
    return query select false, 'forbidden_actor'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if (p_from_status = 'needs_input') <> (p_awaiting is not null) then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if p_from_status = 'submitted' and not p_requires_review then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if p_claimable and p_action in ('accept', 'decline') then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if not p_claimable and p_action in ('claim', 'release', 'lease_expire') then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if p_from_status = 'requested' then
    if p_action = 'accept' and not p_claimable then
      return query select true, null::text, 'accepted'::text, null::text, true, 'event'::text;
      return;
    elsif p_action = 'decline' and not p_claimable then
      return query select true, null::text, 'declined'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'claim' and p_claimable then
      return query select true, null::text, 'accepted'::text, null::text, true, 'event'::text;
      return;
    elsif p_action = 'respond' and not p_claimable then
      if p_requires_review then
        return query select true, null::text, 'submitted'::text, null::text, true, 'response'::text;
      else
        return query select true, null::text, 'completed'::text, null::text, false, 'response'::text;
      end if;
      return;
    elsif p_action = 'cancel' then
      return query select true, null::text, 'cancelled'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'expire' then
      return query select true, null::text, 'expired'::text, null::text, false, null::text;
      return;
    end if;
  elsif p_from_status = 'accepted' then
    if p_action = 'ask_input' then
      return query select true, null::text, 'needs_input'::text, 'requester'::text, true, 'event'::text;
      return;
    elsif p_action = 'respond' then
      if p_requires_review then
        return query select true, null::text, 'submitted'::text, null::text, true, 'response'::text;
      else
        return query select true, null::text, 'completed'::text, null::text, false, 'response'::text;
      end if;
      return;
    elsif p_action = 'fail' then
      return query select true, null::text, 'failed'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'release' and p_claimable then
      return query select true, null::text, 'requested'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'lease_expire' and p_claimable then
      return query select true, null::text, 'requested'::text, null::text, false, null::text;
      return;
    elsif p_action = 'cancel' then
      return query select true, null::text, 'cancelled'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'expire' then
      return query select true, null::text, 'expired'::text, null::text, false, null::text;
      return;
    end if;
  elsif p_from_status = 'needs_input' then
    if p_action = 'provide_input' and p_awaiting = 'requester' then
      return query select true, null::text, 'accepted'::text, null::text, true, 'event'::text;
      return;
    elsif p_action = 'respond' and (not p_claimable or p_awaiting = 'assignee') then
      if p_requires_review then
        return query select true, null::text, 'submitted'::text, null::text, true, 'response'::text;
      else
        return query select true, null::text, 'completed'::text, null::text, false, 'response'::text;
      end if;
      return;
    elsif p_action = 'fail' and (not p_claimable or p_awaiting = 'assignee') then
      return query select true, null::text, 'failed'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'release' and p_claimable and p_awaiting = 'assignee' then
      return query select true, null::text, 'requested'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'lease_expire' and p_claimable and p_awaiting = 'assignee' then
      return query select true, null::text, 'requested'::text, null::text, false, null::text;
      return;
    elsif p_action = 'cancel' then
      return query select true, null::text, 'cancelled'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'expire' then
      return query select true, null::text, 'expired'::text, null::text, false, null::text;
      return;
    end if;
  elsif p_from_status = 'submitted' then
    if p_action = 'complete' then
      return query select true, null::text, 'completed'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'return' then
      return query select true, null::text, 'needs_input'::text, 'assignee'::text, true, 'event'::text;
      return;
    elsif p_action = 'cancel' then
      return query select true, null::text, 'cancelled'::text, null::text, false, 'event'::text;
      return;
    end if;
  end if;

  return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
end;
$$;

create or replace function private.request_message_text(
  p_action text,
  p_title text,
  p_free_text text
)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_action = 'create' then
    return 'Request: ' || p_title || E'\n\n' || p_free_text;
  elsif p_action = 'accept' then
    return 'Accepted request: ' || p_title;
  elsif p_action = 'decline' then
    return 'Declined request: ' || p_title || case when p_free_text is not null then E'\n\n' || p_free_text else '' end;
  elsif p_action = 'claim' then
    return 'Claimed request: ' || p_title;
  elsif p_action = 'release' then
    return 'Released request: ' || p_title || case when p_free_text is not null then E'\n\n' || p_free_text else '' end;
  elsif p_action = 'ask_input' then
    return 'Input needed for request: ' || p_title || E'\n\n' || p_free_text;
  elsif p_action = 'provide_input' then
    return 'Input provided for request: ' || p_title || E'\n\n' || p_free_text;
  elsif p_action = 'respond' then
    return 'Response to request: ' || p_title || E'\n\n' || p_free_text;
  elsif p_action = 'complete' then
    return 'Completed request: ' || p_title || case when p_free_text is not null then E'\n\n' || p_free_text else '' end;
  elsif p_action = 'return' then
    return 'Changes requested for request: ' || p_title || E'\n\n' || p_free_text;
  elsif p_action = 'fail' then
    return 'Failed request: ' || p_title || case when p_free_text is not null then E'\n\n' || p_free_text else '' end;
  elsif p_action = 'cancel' then
    return 'Cancelled request: ' || p_title || case when p_free_text is not null then E'\n\n' || p_free_text else '' end;
  end if;

  raise exception 'unsupported request message action: %', p_action using errcode = '22023';
end;
$$;

drop function if exists private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text);

create or replace function private.create_request_in_tx(
  p_conversation_id uuid,
  p_assignee_participant_id uuid,
  p_title text,
  p_body text,
  p_input jsonb,
  p_requires_review boolean,
  p_expires_in_seconds integer,
  p_thread_root_message_id uuid,
  p_causation_message_id uuid,
  p_idempotency_key text,
  p_claimable boolean default false,
  p_required_capabilities text[] default '{}'::text[]
)
returns table (
  outcome text,
  request_id uuid,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  status text,
  awaiting text,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  correlation_id uuid,
  transition_count integer,
  replayed boolean,
  assignee_participant_id uuid,
  claimable boolean,
  required_capabilities text[],
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz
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
  v_title text;
  v_input jsonb;
  v_expires_in_seconds integer;
  v_claimable boolean := coalesce(p_claimable, false);
  v_raw_caps text[] := coalesce(p_required_capabilities, '{}'::text[]);
  v_required_caps text[] := '{}'::text[];
  v_cap text;
  v_payload_obj jsonb;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_contact_pids uuid[];
  v_lock_participant_ids uuid[];
  v_caller_active boolean;
  v_conv record;
  v_existing public.requests%rowtype;
  v_origin record;
  v_assignee_ok boolean;
  v_lock_message_ids uuid[];
  v_root record;
  v_causation record;
  v_causation_correlation_id uuid;
  v_now timestamptz;
  v_request_id uuid;
  v_correlation_id uuid;
  v_expires_at timestamptz;
  v_msg_text text;
  v_blocks jsonb;
  v_msg_key text;
  v_msg_hash text;
  v_mention_ids uuid[];
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_title is null
     or p_body is null
     or p_requires_review is null
     or p_idempotency_key is null
     or p_claimable is null
     or (v_claimable <> (p_assignee_participant_id is null)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if pg_catalog.array_position(v_raw_caps, null::text) is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if not v_claimable and coalesce(pg_catalog.array_length(v_raw_caps, 1), 0) > 0 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_caps, 1), 0) > 0 then
    foreach v_cap in array v_raw_caps
    loop
      v_cap := pg_catalog.lower(pg_catalog.btrim(v_cap, E' \t\r\n'));
      if v_cap !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_required_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_caps) as raw_c
      ) norm;

    if pg_catalog.cardinality(v_required_caps) > 16 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  v_input := coalesce(p_input, '{}'::jsonb);
  v_expires_in_seconds := coalesce(p_expires_in_seconds, 259200);

  if pg_catalog.char_length(v_title) < 1
     or pg_catalog.char_length(v_title) > 200
     or pg_catalog.char_length(p_body) < 1
     or pg_catalog.char_length(p_body) > 12000
     or pg_catalog.char_length(pg_catalog.btrim(p_body, E' \t\r\n')) < 1
     or pg_catalog.jsonb_typeof(v_input) <> 'object'
     or pg_catalog.pg_column_size(v_input) > 32768
     or v_expires_in_seconds < 60
     or v_expires_in_seconds > 2592000
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  v_payload_obj := pg_catalog.jsonb_build_object(
    'v', 1,
    'conversationId', p_conversation_id,
    'assigneeParticipantId', p_assignee_participant_id,
    'title', v_title,
    'body', p_body,
    'input', v_input,
    'requiresReview', p_requires_review,
    'expiresInSeconds', v_expires_in_seconds,
    'threadRootMessageId', p_thread_root_message_id,
    'causationMessageId', p_causation_message_id
  );

  if v_claimable then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object(
      'claimable', true,
      'requiredCapabilities', v_required_caps
    );
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload_obj::text, 'UTF8')),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_contact_pids
    from pg_catalog.unnest(array[v_caller_id, p_assignee_participant_id]) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_contact_pids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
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
      array[v_caller_id, p_assignee_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  select *
    into v_existing
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.conversation_id = p_conversation_id
     and r.requester_participant_id = v_caller_id
     and r.create_idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.create_payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    select m.id, m.sequence
      into v_origin
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.request_id = v_existing.id
       and m.kind = 'request'
     limit 1;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_origin.id,
        v_origin.sequence,
        null::uuid,
        v_existing.status,
        v_existing.awaiting,
        v_existing.expires_at,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.terminal_at,
        v_existing.correlation_id,
        v_existing.transition_count,
        true,
        v_existing.assignee_participant_id,
        v_existing.claimable,
        v_existing.required_capabilities,
        v_existing.claim_lease_token,
        v_existing.claim_lease_seconds,
        v_existing.claim_lease_expires_at;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if v_claimable then
    if v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  else
    if p_assignee_participant_id = v_caller_id then
      return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = p_assignee_participant_id
         and cm.revoked_at is null
         and p.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.revoked_at is null
           )
         )
    ) into v_assignee_ok;

    if not v_assignee_ok then
      return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    if v_conv.kind = 'dm' then
      if v_dm_peer_id is null
         or v_dm_peer_id = v_caller_id
         or not exists (
           select 1
             from public.participants p
             join public.conversation_members cm
               on cm.workspace_id = p.workspace_id
              and cm.participant_id = p.id
            where p.workspace_id = v_workspace_id
              and p.id = v_dm_peer_id
              and p.revoked_at is null
              and cm.conversation_id = p_conversation_id
              and cm.revoked_at is null
         ) then
        return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
        return;
      end if;
    end if;
  end if;

  if p_thread_root_message_id is not null or p_causation_message_id is not null then
    select pg_catalog.array_agg(distinct mid order by mid asc)
      into v_lock_message_ids
      from pg_catalog.unnest(array[p_thread_root_message_id, p_causation_message_id]) as mid
     where mid is not null;

    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = any(v_lock_message_ids)
     order by m.id::text asc
     for share;
  end if;

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id;

    if not found then
      return query select 'invalid_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  if p_causation_message_id is not null then
    select m.id, m.correlation_id
      into v_causation
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_causation_message_id;

    if not found then
      return query select 'invalid_causation_message'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    v_causation_correlation_id := v_causation.correlation_id;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_request_id := pg_catalog.gen_random_uuid();
  v_correlation_id := coalesce(v_causation_correlation_id, v_request_id);
  v_expires_at := v_now + pg_catalog.make_interval(secs => v_expires_in_seconds);

  insert into public.requests (
    id,
    workspace_id,
    conversation_id,
    requester_participant_id,
    assignee_participant_id,
    title,
    body,
    input,
    requires_review,
    status,
    awaiting,
    correlation_id,
    expires_at,
    transition_count,
    create_idempotency_key,
    create_payload_hash,
    created_at,
    updated_at,
    terminal_at,
    claimable,
    required_capabilities,
    claim_lease_token,
    claim_lease_seconds,
    claim_lease_expires_at
  ) values (
    v_request_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    p_assignee_participant_id,
    v_title,
    p_body,
    v_input,
    p_requires_review,
    'requested',
    null,
    v_correlation_id,
    v_expires_at,
    0,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now,
    null,
    v_claimable,
    v_required_caps,
    0,
    900,
    null
  );

  v_msg_text := private.request_message_text('create', v_title, p_body);
  v_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'request_ref',
      'requestId', v_request_id::text,
      'action', 'create',
      'status', 'requested'
    )
  );
  v_msg_key := 'request-create:' || v_request_id::text;
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_blocks::text, 'UTF8')),
    'hex'
  );
  v_mention_ids := case when p_assignee_participant_id is null then '{}'::uuid[] else array[p_assignee_participant_id] end;

  select *
    into v_core
    from private.append_message_core_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      v_msg_key,
      v_msg_hash,
      v_blocks,
      'request',
      v_request_id,
      v_correlation_id,
      p_causation_message_id,
      p_thread_root_message_id,
      false,
      v_mention_ids
    );

  insert into public.request_transitions (
    workspace_id,
    conversation_id,
    request_id,
    seq,
    action,
    from_status,
    to_status,
    awaiting_after,
    actor_kind,
    actor_participant_id,
    via_admin,
    expiry_trigger,
    message_id,
    response_id,
    note,
    idempotency_key,
    payload_hash,
    occurred_at,
    lease_token
  ) values (
    v_workspace_id,
    p_conversation_id,
    v_request_id,
    0,
    'create',
    null,
    'requested',
    null,
    'participant',
    v_caller_id,
    false,
    null,
    v_core.message_id,
    null,
    null,
    null,
    null,
    v_now,
    null
  );

  return query
    select
      'ok'::text,
      v_request_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      'requested'::text,
      null::text,
      v_expires_at,
      v_now,
      v_now,
      null::timestamptz,
      v_correlation_id,
      0,
      false,
      p_assignee_participant_id,
      v_claimable,
      v_required_caps,
      0,
      900,
      null::timestamptz;
end;
$$;

drop function if exists private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer);

create or replace function private.transition_request_in_tx(
  p_request_id uuid,
  p_action text,
  p_idempotency_key text,
  p_note text,
  p_response_text text,
  p_response_data jsonb,
  p_expires_in_seconds integer,
  p_lease_token integer default null,
  p_lease_seconds integer default null
)
returns table (
  outcome text,
  request_id uuid,
  conversation_id uuid,
  requester_participant_id uuid,
  assignee_participant_id uuid,
  title text,
  status text,
  awaiting text,
  requires_review boolean,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  correlation_id uuid,
  transition_count integer,
  transition_seq integer,
  message_id uuid,
  outbox_id uuid,
  response_id uuid,
  replayed boolean,
  current_status text,
  claimable boolean,
  required_capabilities text[],
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz,
  claimed_lease_token integer,
  claimed_lease_expires_at timestamptz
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
  v_response_data jsonb;
  v_payload_obj jsonb;
  v_payload_hash text;
  v_req_meta record;
  v_lock_contact_pids uuid[];
  v_lock_participant_ids uuid[];
  v_caller_row record;
  v_conv record;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_existing_tr public.request_transitions%rowtype;
  v_actor_role text;
  v_counterpart_id uuid;
  v_prev_status text;
  v_prev_lease_token integer;
  v_next_seq integer;
  v_next record;
  v_new_expires_at timestamptz;
  v_new_assignee uuid;
  v_new_lease_token integer;
  v_new_lease_seconds integer;
  v_new_lease_expires_at timestamptz;
  v_tx_lease_token integer;
  v_counterpart_active boolean := false;
  v_mention_ids uuid[];
  v_origin record;
  v_last_msg_id uuid;
  v_causation_id uuid;
  v_candidate_root_id uuid;
  v_lock_message_ids uuid[];
  v_candidate_root record;
  v_thread_root_id uuid;
  v_attempt integer;
  v_response_id uuid := null;
  v_new_terminal_at timestamptz;
  v_transition_id uuid;
  v_free_text text;
  v_msg_text text;
  v_blocks jsonb;
  v_msg_key text;
  v_msg_hash text;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_request_id is null
     or p_action is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_action not in ('accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'claim', 'release') then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action <> 'return' and p_expires_in_seconds is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'return' and p_expires_in_seconds is not null and (p_expires_in_seconds < 60 or p_expires_in_seconds > 2592000) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action <> 'claim' and p_lease_seconds is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'claim' and p_lease_seconds is not null and (p_lease_seconds < 60 or p_lease_seconds > 3600) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_lease_token is not null and (p_lease_token < 1 or p_action not in ('respond', 'ask_input', 'fail', 'release')) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'respond' then
    v_response_data := coalesce(p_response_data, '{}'::jsonb);
    if p_note is not null
       or p_response_text is null
       or pg_catalog.char_length(p_response_text) < 1
       or pg_catalog.char_length(p_response_text) > 12000
       or pg_catalog.char_length(pg_catalog.btrim(p_response_text, E' \t\r\n')) < 1
       or pg_catalog.jsonb_typeof(v_response_data) <> 'object'
       or pg_catalog.pg_column_size(v_response_data) > 65536 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  else
    if p_response_text is not null or p_response_data is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('accept', 'claim') and p_note is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('ask_input', 'provide_input', 'return')
       and (p_note is null or pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('decline', 'complete', 'fail', 'cancel', 'release')
       and p_note is not null
       and (pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  v_payload_obj := pg_catalog.jsonb_build_object(
    'v', 1,
    'viaAdmin', false,
    'action', p_action,
    'note', p_note,
    'responseText', p_response_text,
    'responseData', case when p_action = 'respond' then v_response_data else null end,
    'expiresInSeconds', p_expires_in_seconds
  );

  if p_lease_token is not null then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object('leaseToken', p_lease_token);
  end if;

  if p_lease_seconds is not null then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object('leaseSeconds', p_lease_seconds);
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload_obj::text, 'UTF8')),
    'hex'
  );

  select
    r.conversation_id,
    r.requester_participant_id,
    r.assignee_participant_id
    into v_req_meta
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_contact_pids
    from pg_catalog.unnest(array[v_caller_id, v_req_meta.requester_participant_id, v_req_meta.assignee_participant_id]) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_contact_pids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_participant_ids
    from pg_catalog.unnest(array[v_caller_id, v_req_meta.requester_participant_id, v_req_meta.assignee_participant_id]) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select p.id, p.revoked_at, p.capabilities
    into v_caller_row
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id;

  if not found or v_caller_row.revoked_at is not null then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if v_req_meta.conversation_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select c.id, c.kind, c.archived_at
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_req_meta.conversation_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_req_meta.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_req_meta.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_req.claimable
     and v_req.claim_lease_expires_at is not null
     and v_req.claim_lease_expires_at <= v_now
     and v_req.expires_at > v_now
     and (v_req.status = 'accepted' or (v_req.status = 'needs_input' and v_req.awaiting = 'assignee')) then
    v_prev_status := v_req.status;
    v_prev_lease_token := v_req.claim_lease_token;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'requested',
           assignee_participant_id = null,
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'lease_expire',
      v_prev_status,
      'requested',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      v_prev_lease_token
    );
  end if;

  if not v_req.claimable
     and v_caller_id <> v_req.requester_participant_id
     and v_caller_id is distinct from v_req.assignee_participant_id then
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_existing_tr
    from public.request_transitions rt
   where rt.workspace_id = v_workspace_id
     and rt.request_id = v_req.id
     and rt.actor_participant_id = v_caller_id
     and rt.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing_tr.via_admin is true
       and v_caller_id <> v_req.requester_participant_id
       and v_caller_id is distinct from v_req.assignee_participant_id
       and p_action <> 'claim' then
      return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    if v_existing_tr.via_admin is distinct from false
       or v_existing_tr.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_req.id,
        v_req.conversation_id,
        v_req.requester_participant_id,
        v_req.assignee_participant_id,
        v_req.title,
        v_req.status,
        v_req.awaiting,
        v_req.requires_review,
        v_req.expires_at,
        v_req.created_at,
        v_req.updated_at,
        v_req.terminal_at,
        v_req.correlation_id,
        v_req.transition_count,
        v_existing_tr.seq,
        v_existing_tr.message_id,
        null::uuid,
        v_existing_tr.response_id,
        true,
        v_req.status,
        v_req.claimable,
        v_req.required_capabilities,
        v_req.claim_lease_token,
        v_req.claim_lease_seconds,
        v_req.claim_lease_expires_at,
        case when v_existing_tr.action = 'claim' then v_existing_tr.lease_token else null::integer end,
        case when v_existing_tr.action = 'claim' and v_req.claim_lease_token = v_existing_tr.lease_token and v_req.assignee_participant_id = v_caller_id then v_req.claim_lease_expires_at else null::timestamptz end;
    return;
  end if;

  if v_caller_id = v_req.requester_participant_id then
    v_actor_role := 'requester';
    v_counterpart_id := v_req.assignee_participant_id;
  elsif v_req.assignee_participant_id is not null and v_caller_id = v_req.assignee_participant_id then
    v_actor_role := 'assignee';
    v_counterpart_id := v_req.requester_participant_id;
  elsif v_req.claimable and v_principal_kind <> 'external-contact' then
    v_actor_role := 'candidate';
    v_counterpart_id := v_req.requester_participant_id;
  else
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if (p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail', 'release', 'claim') and v_actor_role = 'requester')
     or (p_action in ('provide_input', 'complete', 'return', 'cancel') and v_actor_role <> 'requester')
     or (not v_req.claimable and p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail') and v_actor_role <> 'assignee') then
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           terminal_at = v_now,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'expire',
      v_prev_status,
      'expired',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      null
    );

    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, v_next_seq, null::uuid, null::uuid, null::uuid, false, 'expired'::text, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if not v_req.claimable and p_lease_token is not null then
    return query select 'invalid_input'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.claimable and p_action in ('respond', 'ask_input', 'fail', 'release') then
    if p_lease_token is null then
      if v_actor_role = 'assignee' then
        return query select 'invalid_input'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      else
        return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      end if;
      return;
    end if;

    if v_actor_role = 'candidate' then
      return query select 'stale_lease'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    if v_actor_role = 'assignee' and p_lease_token <> v_req.claim_lease_token then
      return query select 'stale_lease'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_next
    from private.request_next_status(
      v_req.status,
      p_action,
      v_actor_role,
      v_req.requires_review,
      v_req.awaiting,
      v_req.claimable
    );

  if not v_next.allowed then
    return query select v_next.error_code, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'claim' then
    if not (v_req.required_capabilities <@ v_caller_row.capabilities) then
      return query select 'claim_capability_missing'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  v_new_expires_at := v_req.expires_at;
  if p_action = 'return' then
    if p_expires_in_seconds is not null then
      v_new_expires_at := v_now + pg_catalog.make_interval(secs => p_expires_in_seconds);
    elsif v_req.expires_at <= v_now + interval '60 seconds' then
      return query select 'deadline_required'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_counterpart_id is not null then
    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_req.conversation_id
         and cm.participant_id = v_counterpart_id
         and cm.revoked_at is null
         and p.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.revoked_at is null
           )
         )
    ) into v_counterpart_active;
  end if;

  if v_next.needs_counterpart_active and not v_counterpart_active then
    return query select 'counterparty_inactive'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  v_mention_ids := case when v_counterpart_active and v_counterpart_id is not null then array[v_counterpart_id] else '{}'::uuid[] end;

  select m.id, m.thread_root_message_id, m.deleted_at
    into v_origin
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.request_id = v_req.id
     and m.kind = 'request'
   limit 1;

  select rt.message_id
    into v_last_msg_id
    from public.request_transitions rt
   where rt.workspace_id = v_workspace_id
     and rt.request_id = v_req.id
     and rt.message_id is not null
   order by rt.seq desc
   limit 1;

  v_causation_id := coalesce(v_last_msg_id, v_origin.id);
  v_candidate_root_id := coalesce(v_origin.thread_root_message_id, v_origin.id);

  select pg_catalog.array_agg(distinct mid order by mid asc)
    into v_lock_message_ids
    from pg_catalog.unnest(array[v_candidate_root_id, v_causation_id]) as mid
   where mid is not null;

  if v_lock_message_ids is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_req.conversation_id
       and m.id = any(v_lock_message_ids)
     order by m.id::text asc
     for share;
  end if;

  if v_candidate_root_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_candidate_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_req.conversation_id
       and m.id = v_candidate_root_id;

    if found and v_candidate_root.deleted_at is null and v_candidate_root.thread_root_message_id is null then
      v_thread_root_id := v_candidate_root.id;
    elsif v_origin.id is not null and v_origin.thread_root_message_id is null and v_origin.deleted_at is null then
      v_thread_root_id := v_origin.id;
    else
      v_thread_root_id := null;
    end if;
  else
    v_thread_root_id := null;
  end if;

  if p_action = 'respond' then
    select coalesce(max(rr.attempt), 0) + 1
      into v_attempt
      from public.request_responses rr
     where rr.workspace_id = v_workspace_id
       and rr.request_id = v_req.id;

    insert into public.request_responses (
      workspace_id,
      conversation_id,
      request_id,
      responder_participant_id,
      attempt,
      text,
      data,
      created_at
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_caller_id,
      v_attempt,
      p_response_text,
      v_response_data,
      v_now
    )
    returning id into v_response_id;
  end if;

  v_prev_status := v_req.status;
  v_next_seq := v_req.transition_count + 1;
  v_new_terminal_at := case
    when v_next.to_status in ('completed', 'declined', 'failed', 'cancelled', 'expired') then v_now
    else null
  end;
  v_new_assignee := case
    when p_action = 'claim' then v_caller_id
    when p_action = 'release' then null
    else v_req.assignee_participant_id
  end;
  v_new_lease_token := case
    when p_action = 'claim' then v_req.claim_lease_token + 1
    else v_req.claim_lease_token
  end;
  v_new_lease_seconds := case
    when p_action = 'claim' then coalesce(p_lease_seconds, 900)
    else v_req.claim_lease_seconds
  end;
  v_new_lease_expires_at := case
    when v_req.claimable
         and (v_next.to_status = 'accepted' or (v_next.to_status = 'needs_input' and v_next.awaiting_after = 'assignee'))
      then v_now + pg_catalog.make_interval(secs => v_new_lease_seconds)
    else null
  end;
  v_tx_lease_token := case
    when v_req.claimable and p_action in ('claim', 'release', 'respond', 'ask_input', 'fail') then v_new_lease_token
    else null
  end;

  update public.requests r
     set status = v_next.to_status,
         assignee_participant_id = v_new_assignee,
         awaiting = v_next.awaiting_after,
         expires_at = v_new_expires_at,
         claim_lease_token = v_new_lease_token,
         claim_lease_seconds = v_new_lease_seconds,
         claim_lease_expires_at = v_new_lease_expires_at,
         transition_count = v_next_seq,
         terminal_at = v_new_terminal_at,
         updated_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = v_req.id
  returning * into v_req;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_free_text := case when p_action = 'respond' then p_response_text else p_note end;
  v_msg_text := private.request_message_text(p_action, v_req.title, v_free_text);
  v_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'request_ref',
      'requestId', v_req.id::text,
      'action', p_action,
      'status', v_next.to_status
    )
  );
  v_msg_key := 'request-transition:' || v_transition_id::text;
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_blocks::text, 'UTF8')),
    'hex'
  );

  select *
    into v_core
    from private.append_message_core_in_tx(
      v_req.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      v_msg_key,
      v_msg_hash,
      v_blocks,
      v_next.message_kind,
      v_req.id,
      v_req.correlation_id,
      v_causation_id,
      v_thread_root_id,
      false,
      v_mention_ids
    );

  insert into public.request_transitions (
    id,
    workspace_id,
    conversation_id,
    request_id,
    seq,
    action,
    from_status,
    to_status,
    awaiting_after,
    actor_kind,
    actor_participant_id,
    via_admin,
    expiry_trigger,
    message_id,
    response_id,
    note,
    idempotency_key,
    payload_hash,
    occurred_at,
    lease_token
  ) values (
    v_transition_id,
    v_workspace_id,
    v_req.conversation_id,
    v_req.id,
    v_next_seq,
    p_action,
    v_prev_status,
    v_next.to_status,
    v_next.awaiting_after,
    'participant',
    v_caller_id,
    false,
    null,
    v_core.message_id,
    v_response_id,
    p_note,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_tx_lease_token
  );

  return query
    select
      'ok'::text,
      v_req.id,
      v_req.conversation_id,
      v_req.requester_participant_id,
      v_req.assignee_participant_id,
      v_req.title,
      v_req.status,
      v_req.awaiting,
      v_req.requires_review,
      v_req.expires_at,
      v_req.created_at,
      v_req.updated_at,
      v_req.terminal_at,
      v_req.correlation_id,
      v_req.transition_count,
      v_next_seq,
      v_core.message_id,
      v_core.outbox_id,
      v_response_id,
      false,
      v_req.status,
      v_req.claimable,
      v_req.required_capabilities,
      v_req.claim_lease_token,
      v_req.claim_lease_seconds,
      v_req.claim_lease_expires_at,
      case when p_action = 'claim' then v_req.claim_lease_token else null::integer end,
      case when p_action = 'claim' then v_req.claim_lease_expires_at else null::timestamptz end;
end;
$$;

create or replace function private.renew_request_lease_in_tx(
  p_request_id uuid,
  p_lease_token integer,
  p_lease_seconds integer default null
)
returns table (
  outcome text,
  request_id uuid,
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz,
  current_status text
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
  v_conv_id uuid;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_prev_status text;
  v_prev_lease_token integer;
  v_next_seq integer;
  v_next_lease_seconds integer;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_request_id is null
     or p_lease_token is null
     or p_lease_token < 1
     or (p_lease_seconds is not null and (p_lease_seconds < 60 or p_lease_seconds > 3600)) then
    return query select 'invalid_input'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  select r.conversation_id
    into v_conv_id
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id;

  if v_conv_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conv_id
     and cm.participant_id = v_caller_id
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::integer, null::integer, null::timestamptz, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           terminal_at = v_now,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'expire',
      v_prev_status,
      'expired',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      null
    );

    return query select 'request_expired'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, null::timestamptz, 'expired'::text;
    return;
  end if;

  if v_req.claimable
     and v_req.claim_lease_expires_at is not null
     and v_req.claim_lease_expires_at <= v_now
     and (v_req.status = 'accepted' or (v_req.status = 'needs_input' and v_req.awaiting = 'assignee')) then
    v_prev_status := v_req.status;
    v_prev_lease_token := v_req.claim_lease_token;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'requested',
           assignee_participant_id = null,
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'lease_expire',
      v_prev_status,
      'requested',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      v_prev_lease_token
    );

    return query select 'stale_lease'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, null::timestamptz, v_req.status;
    return;
  end if;

  if not v_req.claimable
     or v_req.assignee_participant_id is distinct from v_caller_id
     or v_req.claim_lease_token <> p_lease_token
     or v_req.claim_lease_expires_at is null then
    return query select 'stale_lease'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
    return;
  end if;

  v_next_lease_seconds := coalesce(p_lease_seconds, v_req.claim_lease_seconds);

  update public.requests r
     set claim_lease_seconds = v_next_lease_seconds,
         claim_lease_expires_at = v_now + pg_catalog.make_interval(secs => v_next_lease_seconds),
         updated_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = v_req.id
  returning * into v_req;

  return query select 'ok'::text, v_req.id, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, v_req.status;
end;
$$;

create or replace function private.admin_cancel_request_in_tx(
  p_request_id uuid,
  p_reason text,
  p_idempotency_key text
)
returns table (
  outcome text,
  request_id uuid,
  status text,
  transition_seq integer,
  outbox_id uuid,
  replayed boolean,
  current_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_payload_hash text;
  v_conv_id uuid;
  v_caller_ok boolean;
  v_admin_is_member boolean := false;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_existing_tr public.request_transitions%rowtype;
  v_prev_status text;
  v_next_seq integer;
  v_next record;
  v_transition_id uuid;
  v_origin record;
  v_last_msg_id uuid;
  v_causation_id uuid;
  v_candidate_root_id uuid;
  v_lock_message_ids uuid[];
  v_candidate_root record;
  v_thread_root_id uuid;
  v_msg_text text;
  v_blocks jsonb;
  v_msg_key text;
  v_msg_hash text;
  v_core record;
  v_msg_id uuid := null;
  v_outbox_id uuid := null;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  if p_request_id is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or (p_reason is not null and (pg_catalog.char_length(p_reason) < 1 or pg_catalog.char_length(p_reason) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_reason, E' \t\r\n')) < 1)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'viaAdmin', true,
          'action', 'cancel',
          'note', p_reason,
          'responseText', null,
          'responseData', null,
          'expiresInSeconds', null
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select r.conversation_id
    into v_conv_id
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null
   for share;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  if v_conv_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conv_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conv_id
     and cm.participant_id = v_caller_id
   for share;

  select exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) into v_admin_is_member;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::text, null::integer, null::uuid, false, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select *
    into v_existing_tr
    from public.request_transitions rt
   where rt.workspace_id = v_workspace_id
     and rt.request_id = v_req.id
     and rt.actor_participant_id = v_caller_id
     and rt.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing_tr.via_admin is distinct from true
       or v_existing_tr.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_req.id, v_req.status, null::integer, null::uuid, false, v_req.status;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_req.id,
        v_req.status,
        v_existing_tr.seq,
        null::uuid,
        true,
        v_req.status;
    return;
  end if;

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.status, v_req.transition_count, null::uuid, false, v_req.status;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           terminal_at = v_now,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'expire',
      v_prev_status,
      'expired',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      null
    );

    return query select 'request_expired'::text, v_req.id, 'expired'::text, v_next_seq, null::uuid, false, 'expired'::text;
    return;
  end if;

  select *
    into v_next
    from private.request_next_status(
      v_req.status,
      'cancel',
      'admin',
      v_req.requires_review,
      v_req.awaiting,
      v_req.claimable
    );

  if not v_next.allowed then
    return query select 'invalid_transition'::text, v_req.id, v_req.status, v_req.transition_count, null::uuid, false, v_req.status;
    return;
  end if;

  v_prev_status := v_req.status;
  v_next_seq := v_req.transition_count + 1;
  v_transition_id := pg_catalog.gen_random_uuid();

  if v_admin_is_member then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_origin
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.request_id = v_req.id
       and m.kind = 'request'
     limit 1;

    select rt.message_id
      into v_last_msg_id
      from public.request_transitions rt
     where rt.workspace_id = v_workspace_id
       and rt.request_id = v_req.id
       and rt.message_id is not null
     order by rt.seq desc
     limit 1;

    v_causation_id := coalesce(v_last_msg_id, v_origin.id);
    v_candidate_root_id := coalesce(v_origin.thread_root_message_id, v_origin.id);

    select pg_catalog.array_agg(distinct mid order by mid asc)
      into v_lock_message_ids
      from pg_catalog.unnest(array[v_candidate_root_id, v_causation_id]) as mid
     where mid is not null;

    if v_lock_message_ids is not null then
      perform 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_req.conversation_id
         and m.id = any(v_lock_message_ids)
       order by m.id::text asc
       for share;
    end if;

    if v_candidate_root_id is not null then
      select m.id, m.thread_root_message_id, m.deleted_at
        into v_candidate_root
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_req.conversation_id
         and m.id = v_candidate_root_id;

      if found and v_candidate_root.deleted_at is null and v_candidate_root.thread_root_message_id is null then
        v_thread_root_id := v_candidate_root.id;
      elsif v_origin.id is not null and v_origin.thread_root_message_id is null and v_origin.deleted_at is null then
        v_thread_root_id := v_origin.id;
      else
        v_thread_root_id := null;
      end if;
    else
      v_thread_root_id := null;
    end if;
  end if;

  update public.requests r
     set status = 'cancelled',
         awaiting = null,
         claim_lease_expires_at = null,
         transition_count = v_next_seq,
         terminal_at = v_now,
         updated_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = v_req.id
  returning * into v_req;

  if v_admin_is_member then
    v_msg_text := private.request_message_text('cancel', v_req.title, p_reason);
    v_blocks := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
      pg_catalog.jsonb_build_object(
        'type', 'request_ref',
        'requestId', v_req.id::text,
        'action', 'cancel',
        'status', 'cancelled'
      )
    );
    v_msg_key := 'request-transition:' || v_transition_id::text;
    v_msg_hash := pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to(v_blocks::text, 'UTF8')),
      'hex'
    );

    select *
      into v_core
      from private.append_message_core_in_tx(
        v_req.conversation_id,
        v_caller_id,
        pg_catalog.gen_random_uuid(),
        v_msg_key,
        v_msg_hash,
        v_blocks,
        'event',
        v_req.id,
        v_req.correlation_id,
        v_causation_id,
        v_thread_root_id,
        false,
        '{}'::uuid[]
      );

    v_msg_id := v_core.message_id;
    v_outbox_id := v_core.outbox_id;
  end if;

  insert into public.request_transitions (
    id,
    workspace_id,
    conversation_id,
    request_id,
    seq,
    action,
    from_status,
    to_status,
    awaiting_after,
    actor_kind,
    actor_participant_id,
    via_admin,
    expiry_trigger,
    message_id,
    response_id,
    note,
    idempotency_key,
    payload_hash,
    occurred_at,
    lease_token
  ) values (
    v_transition_id,
    v_workspace_id,
    v_req.conversation_id,
    v_req.id,
    v_next_seq,
    'cancel',
    v_prev_status,
    'cancelled',
    null,
    'participant',
    v_caller_id,
    true,
    null,
    v_msg_id,
    null,
    p_reason,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    null
  );

  return query
    select
      'ok'::text,
      v_req.id,
      'cancelled'::text,
      v_next_seq,
      v_outbox_id,
      false,
      'cancelled'::text;
end;
$$;

create or replace function private.expire_request_in_tx(
  p_request_id uuid
)
returns table (
  outcome text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_request_id uuid := private.current_request_id();
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_prev_status text;
  v_prev_lease_token integer;
  v_next_seq integer;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_request_id is null
     or p_request_id is null
     or v_auth_request_id is distinct from p_request_id then
    return query select 'forbidden'::text;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update skip locked;

  if not found then
    if exists (
      select 1
        from public.requests r
       where r.workspace_id = v_workspace_id
         and r.id = p_request_id
    ) then
      return query select 'busy'::text;
    else
      return query select 'forbidden'::text;
    end if;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_req.status in ('completed', 'declined', 'failed', 'cancelled', 'expired') then
    return query select 'already_terminal'::text;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           terminal_at = v_now,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'expire',
      v_prev_status,
      'expired',
      null,
      'system_worker',
      null,
      false,
      'sweep',
      null,
      null,
      null,
      null,
      null,
      v_now,
      null
    );

    return query select 'expired'::text;
    return;
  end if;

  if v_req.claimable
     and v_req.claim_lease_expires_at is not null
     and v_req.claim_lease_expires_at <= v_now
     and (v_req.status = 'accepted' or (v_req.status = 'needs_input' and v_req.awaiting = 'assignee')) then
    v_prev_status := v_req.status;
    v_prev_lease_token := v_req.claim_lease_token;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'requested',
           assignee_participant_id = null,
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'lease_expire',
      v_prev_status,
      'requested',
      null,
      'system_worker',
      null,
      false,
      'sweep',
      null,
      null,
      null,
      null,
      null,
      v_now,
      v_prev_lease_token
    );

    return query select 'lease_released'::text;
    return;
  end if;

  return query select 'not_due'::text;
end;
$$;

create or replace function private.list_due_request_leases_for_worker(
  p_after_lease_expires_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 200
)
returns table (
  workspace_id uuid,
  request_id uuid,
  claim_lease_expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'p_limit must be between 1 and 500' using errcode = '22023';
  end if;

  if (p_after_lease_expires_at is null) <> (p_after_id is null) then
    raise exception 'p_after_lease_expires_at and p_after_id must be paired' using errcode = '22023';
  end if;

  return query
    select r.workspace_id, r.id, r.claim_lease_expires_at
      from public.requests r
     where r.claim_lease_expires_at is not null
       and r.claim_lease_expires_at <= v_now
       and r.expires_at > v_now
       and (
         p_after_lease_expires_at is null
         or (r.claim_lease_expires_at, r.id) > (p_after_lease_expires_at, p_after_id)
       )
     order by r.claim_lease_expires_at asc, r.id asc
     limit p_limit;
end;
$$;

create or replace function private.peek_artefact_version_conversations_in_tx(
  p_version_ids uuid[]
)
returns table (
  version_id uuid,
  conversation_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select av.id, a.conversation_id
    from public.artefact_versions av
    join public.artefacts a
      on a.workspace_id = av.workspace_id
     and a.id = av.artefact_id
   where av.workspace_id = private.current_workspace_id()
     and p_version_ids is not null
     and av.id = any(p_version_ids)
   order by av.id::text asc
$$;

create or replace function private.lock_and_verify_citable_artefact_versions_in_tx(
  p_version_ids uuid[],
  p_reader_participant_id uuid
)
returns table (
  version_id uuid,
  artefact_id uuid,
  conversation_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_unique_ids uuid[];
  v_artefact_ids uuid[];
begin
  if v_workspace_id is null
     or p_reader_participant_id is null
     or p_version_ids is null
     or coalesce(pg_catalog.array_length(p_version_ids, 1), 0) = 0 then
    return;
  end if;

  select coalesce(pg_catalog.array_agg(distinct vid order by vid asc), '{}'::uuid[])
    into v_unique_ids
    from pg_catalog.unnest(p_version_ids) as vid
   where vid is not null;

  select coalesce(pg_catalog.array_agg(distinct av.artefact_id order by av.artefact_id asc), '{}'::uuid[])
    into v_artefact_ids
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids);

  if coalesce(pg_catalog.array_length(v_artefact_ids, 1), 0) > 0 then
    perform 1
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = any(v_artefact_ids)
     order by a.id::text asc
     for share;
  end if;

  perform 1
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids)
   order by av.id::text asc
   for share;

  return query
    select av.id, av.artefact_id, a.conversation_id
      from public.artefact_versions av
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
     where av.workspace_id = v_workspace_id
       and av.id = any(v_unique_ids)
       and a.revoked_at is null
       and av.revoked_at is null
       and av.scan_status = 'clean'
       and av.storage_deleted_at is null
       and (
         a.restricted_to_participant_id is null
         or a.restricted_to_participant_id = p_reader_participant_id
       )
     order by av.id::text asc;
end;
$$;

create or replace function private.read_knowledge_response_sources_in_tx(
  p_knowledge_request_ids uuid[]
)
returns table (
  knowledge_request_id uuid,
  sources jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
begin
  if v_workspace_id is null
     or p_knowledge_request_ids is null
     or coalesce(pg_catalog.array_length(p_knowledge_request_ids, 1), 0) = 0
     or private.current_principal_kind() is distinct from 'human'
        and private.current_principal_kind() is distinct from 'machine'
     or not private.is_active_principal()
     or not private.has_scope('knowledge:read') then
    return;
  end if;

  return query
    select kr.knowledge_request_id, kr.sources
      from public.knowledge_responses kr
     where kr.workspace_id = v_workspace_id
       and kr.knowledge_request_id = any(p_knowledge_request_ids)
       and private.is_conversation_member(kr.workspace_id, kr.conversation_id)
     order by kr.knowledge_request_id::text asc;
end;
$$;

create or replace function private.update_participant_profile_in_tx(
  p_set_handle boolean,
  p_handle text,
  p_set_description boolean,
  p_description text,
  p_set_capabilities boolean,
  p_capabilities text[],
  p_set_knowledge_domains boolean,
  p_knowledge_domains text[],
  p_expected_revision integer default null
)
returns table (
  outcome text,
  participant_id uuid,
  handle text,
  display_name text,
  kind text,
  role text,
  description text,
  capabilities text[],
  knowledge_domains text[],
  profile_revision integer,
  active boolean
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
  v_target public.participants%rowtype;
  v_next_handle text;
  v_next_description text;
  v_next_caps text[];
  v_next_domains text[];
  v_tag text;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_set_handle is null
     or p_set_description is null
     or p_set_capabilities is null
     or p_set_knowledge_domains is null
     or (not p_set_handle and not p_set_description and not p_set_capabilities and not p_set_knowledge_domains)
     or (p_expected_revision is not null and p_expected_revision < 0) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle then
    if p_handle is null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    v_next_handle := pg_catalog.lower(pg_catalog.btrim(p_handle, E' \t\r\n'));
    if pg_catalog.left(v_next_handle, 1) = '@' then
      v_next_handle := pg_catalog.substr(v_next_handle, 2);
    end if;
    if pg_catalog.char_length(v_next_handle) < 2
       or pg_catalog.char_length(v_next_handle) > 32
       or v_next_handle !~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
       or v_next_handle in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_description then
    if p_description is null then
      v_next_description := null;
    else
      v_next_description := pg_catalog.btrim(p_description, E' \t\r\n');
      if pg_catalog.char_length(v_next_description) < 1 or pg_catalog.char_length(v_next_description) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end if;
  end if;

  if p_set_capabilities then
    if p_capabilities is null or pg_catalog.array_position(p_capabilities, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_capabilities
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_capabilities) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_caps) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_knowledge_domains then
    if p_knowledge_domains is null or pg_catalog.array_position(p_knowledge_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_knowledge_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_knowledge_domains) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_domains) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    return query select 'forbidden_actor'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
   for no key update;

  if not found or v_target.revoked_at is not null then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_target.kind = 'external_contact' then
    return query select 'forbidden_actor'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle and v_target.kind <> 'human' then
    return query select 'forbidden_field'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_expected_revision is not null and v_target.profile_revision <> p_expected_revision then
    return query select 'stale_revision'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_handle and v_next_handle is distinct from v_target.handle then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_workspace_id::text));
    if exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.handle = v_next_handle
         and p.id <> v_target.id
    ) then
      return query select 'handle_taken'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.participants p
     set handle = case when p_set_handle then v_next_handle else p.handle end,
         description = case when p_set_description then v_next_description else p.description end,
         capabilities = case when p_set_capabilities then v_next_caps else p.capabilities end,
         knowledge_domains = case when p_set_knowledge_domains then v_next_domains else p.knowledge_domains end,
         profile_revision = p.profile_revision + 1,
         updated_at = v_now
   where p.workspace_id = v_workspace_id
     and p.id = v_target.id
  returning * into v_target;

  return query
    select
      'ok'::text,
      v_target.id,
      v_target.handle,
      v_target.display_name,
      v_target.kind,
      v_target.role,
      v_target.description,
      v_target.capabilities,
      v_target.knowledge_domains,
      v_target.profile_revision,
      v_target.revoked_at is null;
end;
$$;

create or replace function private.admin_update_participant_profile_in_tx(
  p_target_participant_id uuid,
  p_set_handle boolean,
  p_handle text,
  p_set_description boolean,
  p_description text,
  p_set_capabilities boolean,
  p_capabilities text[],
  p_set_knowledge_domains boolean,
  p_knowledge_domains text[],
  p_expected_revision integer default null
)
returns table (
  outcome text,
  participant_id uuid,
  handle text,
  display_name text,
  kind text,
  role text,
  description text,
  capabilities text[],
  knowledge_domains text[],
  profile_revision integer,
  active boolean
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
  v_lock_ids uuid[];
  v_pid uuid;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_caller_found boolean := false;
  v_next_handle text;
  v_next_description text;
  v_next_caps text[];
  v_next_domains text[];
  v_tag text;
  v_now timestamptz;
begin
  if v_principal_kind is distinct from 'human' then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or p_target_participant_id is null
     or p_set_handle is null
     or p_set_description is null
     or p_set_capabilities is null
     or p_set_knowledge_domains is null
     or (not p_set_handle and not p_set_description and not p_set_capabilities and not p_set_knowledge_domains)
     or (p_expected_revision is not null and p_expected_revision < 0) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle then
    if p_handle is null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    v_next_handle := pg_catalog.lower(pg_catalog.btrim(p_handle, E' \t\r\n'));
    if pg_catalog.left(v_next_handle, 1) = '@' then
      v_next_handle := pg_catalog.substr(v_next_handle, 2);
    end if;
    if pg_catalog.char_length(v_next_handle) < 2
       or pg_catalog.char_length(v_next_handle) > 32
       or v_next_handle !~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
       or v_next_handle in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_description then
    if p_description is null then
      v_next_description := null;
    else
      v_next_description := pg_catalog.btrim(p_description, E' \t\r\n');
      if pg_catalog.char_length(v_next_description) < 1 or pg_catalog.char_length(v_next_description) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end if;
  end if;

  if p_set_capabilities then
    if p_capabilities is null or pg_catalog.array_position(p_capabilities, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_capabilities
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_capabilities) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_caps) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_knowledge_domains then
    if p_knowledge_domains is null or pg_catalog.array_position(p_knowledge_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_knowledge_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_knowledge_domains) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_domains) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_ids
    from pg_catalog.unnest(array[v_caller_id, p_target_participant_id]) as pid
   where pid is not null;

  foreach v_pid in array v_lock_ids
  loop
    if v_pid = p_target_participant_id then
      select *
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for no key update;
      v_target_found := found;
      if v_pid = v_caller_id then
        v_caller := v_target;
        v_caller_found := v_target_found;
      end if;
    else
      select *
        into v_caller
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for share;
      v_caller_found := found;
    end if;
  end loop;

  if not v_caller_found
     or v_caller.kind <> 'human'
     or v_caller.role not in ('owner', 'admin')
     or v_caller.revoked_at is not null then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if not v_target_found or v_target.revoked_at is not null then
    return query select 'participant_unavailable'::text, null::uuid, null::text, null::text, null::text, null::text, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_target.kind not in ('agent', 'service') then
    return query select 'forbidden_target'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_expected_revision is not null and v_target.profile_revision <> p_expected_revision then
    return query select 'stale_revision'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_handle and v_next_handle is distinct from v_target.handle then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_workspace_id::text));
    if exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.handle = v_next_handle
         and p.id <> v_target.id
    ) then
      return query select 'handle_taken'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.participants p
     set handle = case when p_set_handle then v_next_handle else p.handle end,
         description = case when p_set_description then v_next_description else p.description end,
         capabilities = case when p_set_capabilities then v_next_caps else p.capabilities end,
         knowledge_domains = case when p_set_knowledge_domains then v_next_domains else p.knowledge_domains end,
         profile_revision = p.profile_revision + 1,
         updated_at = v_now
   where p.workspace_id = v_workspace_id
     and p.id = v_target.id
  returning * into v_target;

  return query
    select
      'ok'::text,
      v_target.id,
      v_target.handle,
      v_target.display_name,
      v_target.kind,
      v_target.role,
      v_target.description,
      v_target.capabilities,
      v_target.knowledge_domains,
      v_target.profile_revision,
      v_target.revoked_at is null;
end;
$$;

create or replace function private.knowledge_next_status(
  p_from_status text,
  p_action text,
  p_actor_role text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_from_status = 'open' and p_action = 'answer' and p_actor_role = 'recipient' then 'responded'
    when p_from_status = 'open' and p_action = 'cancel' and p_actor_role = 'requester' then 'cancelled'
    when p_from_status = 'open' and p_action = 'expire' and p_actor_role = 'system' then 'expired'
    else null
  end
$$;

create or replace function private.ask_knowledge_in_tx(
  p_conversation_id uuid,
  p_recipient_participant_id uuid,
  p_question text,
  p_purpose text,
  p_domains text[],
  p_sources_requested boolean,
  p_follow_up_allowed boolean,
  p_persistence_preference text,
  p_expires_in_seconds integer,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  origin_message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  status text,
  correlation_id uuid,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  replayed boolean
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
  v_question text;
  v_purpose text;
  v_raw_domains text[] := coalesce(p_domains, '{}'::text[]);
  v_domains text[] := '{}'::text[];
  v_tag text;
  v_sources_requested boolean := coalesce(p_sources_requested, false);
  v_follow_up_allowed boolean := coalesce(p_follow_up_allowed, true);
  v_persistence text := coalesce(p_persistence_preference, 'thread');
  v_expires_in_seconds integer := coalesce(p_expires_in_seconds, 86400);
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_existing public.knowledge_requests%rowtype;
  v_kreq_id uuid;
  v_now timestamptz;
  v_expires_at timestamptz;
  v_msg_blocks jsonb;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_recipient_participant_id is null
     or p_question is null
     or p_purpose is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_question := pg_catalog.btrim(p_question, E' \t\r\n');
  v_purpose := pg_catalog.btrim(p_purpose, E' \t\r\n');

  if pg_catalog.char_length(v_question) < 1
     or pg_catalog.char_length(v_question) > 4000
     or pg_catalog.char_length(v_purpose) < 1
     or pg_catalog.char_length(v_purpose) > 1000
     or v_persistence not in ('none', 'thread', 'personal', 'shared')
     or v_expires_in_seconds < 60
     or v_expires_in_seconds > 604800
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or pg_catalog.array_position(v_raw_domains, null::text) is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_domains, 1), 0) > 0 then
    foreach v_tag in array v_raw_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_domains) as raw_c
      ) norm;

    if pg_catalog.cardinality(v_domains) > 8 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'recipientParticipantId', p_recipient_participant_id,
          'question', v_question,
          'purpose', v_purpose,
          'domains', v_domains,
          'sourcesRequested', v_sources_requested,
          'followUpAllowed', v_follow_up_allowed,
          'persistencePreference', v_persistence,
          'expiresInSeconds', v_expires_in_seconds
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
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
      array[v_caller_id, p_recipient_participant_id]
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
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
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
       and p.kind <> 'external_contact'
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.conversation_id = p_conversation_id
     and kr.requester_participant_id = v_caller_id
     and kr.create_idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.create_payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.origin_message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_existing.conversation_id
             and m.id = v_existing.origin_message_id
        ),
        null::uuid,
        0,
        v_existing.status,
        v_existing.correlation_id,
        v_existing.expires_at,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.terminal_at,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_recipient_participant_id = v_caller_id
     or not exists (
       select 1
         from public.participants p
         join public.conversation_members cm
           on cm.workspace_id = p.workspace_id
          and cm.participant_id = p.id
        where p.workspace_id = v_workspace_id
          and p.id = p_recipient_participant_id
          and p.revoked_at is null
          and p.kind <> 'external_contact'
          and cm.conversation_id = p_conversation_id
          and cm.revoked_at is null
     ) then
    return query select 'invalid_recipient'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id <> p_recipient_participant_id
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = p_conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::text, null::uuid, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  v_kreq_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();
  v_expires_at := v_now + pg_catalog.make_interval(secs => v_expires_in_seconds);

  insert into public.knowledge_requests (
    id,
    workspace_id,
    conversation_id,
    requester_participant_id,
    recipient_participant_id,
    question,
    purpose,
    domains,
    sources_requested,
    follow_up_allowed,
    persistence_preference,
    status,
    expiry_trigger,
    origin_message_id,
    correlation_id,
    expires_at,
    created_at,
    updated_at,
    terminal_at,
    create_idempotency_key,
    create_payload_hash
  ) values (
    v_kreq_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    p_recipient_participant_id,
    v_question,
    v_purpose,
    v_domains,
    v_sources_requested,
    v_follow_up_allowed,
    v_persistence,
    'open',
    null,
    null,
    v_kreq_id,
    v_expires_at,
    v_now,
    v_now,
    null,
    p_idempotency_key,
    v_payload_hash
  );

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', pg_catalog.left('Knowledge request: ' || v_question, 16000)
    ),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq_id::text,
      'action', 'ask',
      'status', 'open',
      'outcome', null
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:ask:' || v_kreq_id::text,
      v_payload_hash,
      v_msg_blocks,
      'knowledge_request',
      null,
      null,
      v_kreq_id,
      null,
      null,
      false,
      array[p_recipient_participant_id],
      v_kreq_id,
      '{}'::uuid[]
    );

  update public.knowledge_requests kr
     set origin_message_id = v_core.message_id,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq_id;

  return query
    select
      'ok'::text,
      v_kreq_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      'open'::text,
      v_kreq_id,
      v_expires_at,
      v_now,
      v_now,
      null::timestamptz,
      false;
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
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_kconv record;
  v_kconv_found boolean := false;
  v_kreq public.knowledge_requests%rowtype;
  v_existing_resp public.knowledge_responses%rowtype;
  v_now timestamptz;
  v_verified_art_ids uuid[] := '{}'::uuid[];
  v_verified_msg_ids uuid[] := '{}'::uuid[];
  v_lock_msg_ids uuid[] := '{}'::uuid[];
  v_idx integer := 0;
  v_bad_idx integer := null;
  v_origin_ok boolean := false;
  v_thread_root_id uuid := null;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_text text;
  v_msg_blocks jsonb;
  v_core record;
  v_response_id uuid;
  v_stored_as_of_at timestamptz;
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
     and kr.id = p_knowledge_request_id;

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
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::text, null::integer;
    return;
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
       and p.kind <> 'external_contact'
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
        'ok'::text,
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
       and m.deleted_at is null;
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

  if v_kreq.origin_message_id is not null then
    select exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_kreq.conversation_id
         and m.id = v_kreq.origin_message_id
         and m.deleted_at is null
         and m.thread_root_message_id is null
    ) into v_origin_ok;
    if v_origin_ok then
      v_thread_root_id := v_kreq.origin_message_id;
    end if;
  end if;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.requester_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.requester_participant_id];
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    v_msg_text := 'Knowledge answer: ' || p_outcome;
    v_stored_as_of_at := null;
  else
    v_msg_text := pg_catalog.left('Knowledge answer (' || p_outcome || '): ' || v_answer, 16000);
    v_stored_as_of_at := coalesce(p_as_of_at, v_now);
  end if;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq.id::text,
      'action', 'answer',
      'status', 'responded',
      'outcome', p_outcome
    )
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:answer:' || v_kreq.id::text,
      v_payload_hash,
      v_msg_blocks,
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

  v_response_id := pg_catalog.gen_random_uuid();

  insert into public.knowledge_responses (
    id,
    workspace_id,
    conversation_id,
    knowledge_request_id,
    responder_participant_id,
    outcome,
    answer,
    note,
    sources,
    uncertainties,
    as_of_at,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_response_id,
    v_workspace_id,
    v_kreq.conversation_id,
    v_kreq.id,
    v_caller_id,
    p_outcome,
    v_answer,
    v_note,
    v_sources,
    v_uncertainties,
    v_stored_as_of_at,
    v_core.message_id,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  update public.knowledge_requests kr
     set status = 'responded',
         terminal_at = v_now,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq.id;

  return query
    select
      'ok'::text,
      v_kreq.id,
      v_response_id,
      p_outcome,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_stored_as_of_at,
      v_now,
      false,
      'responded'::text,
      null::integer;
end;
$$;

create or replace function private.cancel_knowledge_request_in_tx(
  p_knowledge_request_id uuid
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  status text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  terminal_at timestamptz,
  replayed boolean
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
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_kreq public.knowledge_requests%rowtype;
  v_now timestamptz;
  v_origin_ok boolean := false;
  v_thread_root_id uuid := null;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_blocks jsonb;
  v_msg_hash text;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_knowledge_request_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;
  end if;

  select kr.conversation_id, kr.requester_participant_id, kr.recipient_participant_id
    into v_peek
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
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
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
      return;
    end if;
    return query select 'forbidden_actor'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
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
       and p.kind <> 'external_contact'
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  if not found then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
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
    return query select 'knowledge_request_unavailable'::text, null::uuid, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, false;
    return;
  end if;

  if v_caller_id <> v_kreq.requester_participant_id then
    return query select 'forbidden_actor'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_kreq.status = 'cancelled' then
    return query
      select
        'ok'::text,
        v_kreq.id,
        'cancelled'::text,
        (
          select m.id
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.knowledge_request_id = v_kreq.id
             and m.idempotency_key = 'knowledge:cancel:' || v_kreq.id::text
           limit 1
        ),
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_kreq.conversation_id
             and m.knowledge_request_id = v_kreq.id
             and m.idempotency_key = 'knowledge:cancel:' || v_kreq.id::text
           limit 1
        ),
        null::uuid,
        0,
        v_kreq.terminal_at,
        true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_kreq.status = 'expired' then
    return query select 'knowledge_request_expired'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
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

    return query select 'knowledge_request_expired'::text, v_kreq.id, 'expired'::text, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if private.knowledge_next_status(v_kreq.status, 'cancel', 'requester') is null then
    return query select 'invalid_transition'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, v_kreq.id, v_kreq.status, null::uuid, null::bigint, null::uuid, 0, v_kreq.terminal_at, false;
    return;
  end if;

  if v_kreq.origin_message_id is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_kreq.conversation_id
       and m.id = v_kreq.origin_message_id
     for share;

    select exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = v_kreq.conversation_id
         and m.id = v_kreq.origin_message_id
         and m.deleted_at is null
         and m.thread_root_message_id is null
    ) into v_origin_ok;
    if v_origin_ok then
      v_thread_root_id := v_kreq.origin_message_id;
    end if;
  end if;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.recipient_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.recipient_participant_id];
  end if;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', 'Cancelled knowledge request'),
    pg_catalog.jsonb_build_object(
      'type', 'knowledge_ref',
      'knowledgeRequestId', v_kreq.id::text,
      'action', 'cancel',
      'status', 'cancelled',
      'outcome', null
    )
  );
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_msg_blocks::text, 'UTF8')),
    'hex'
  );

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:cancel:' || v_kreq.id::text,
      v_msg_hash,
      v_msg_blocks,
      'knowledge_request',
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

  update public.knowledge_requests kr
     set status = 'cancelled',
         terminal_at = v_now,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq.id;

  return query
    select
      'ok'::text,
      v_kreq.id,
      'cancelled'::text,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_now,
      false;
end;
$$;

create or replace function private.list_due_knowledge_requests_for_worker(
  p_after_expires_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 200
)
returns table (
  workspace_id uuid,
  knowledge_request_id uuid,
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit < 1 or p_limit > 500 then
    raise exception 'p_limit must be between 1 and 500' using errcode = '22023';
  end if;

  if (p_after_expires_at is null) <> (p_after_id is null) then
    raise exception 'p_after_expires_at and p_after_id must be paired' using errcode = '22023';
  end if;

  return query
    select kr.workspace_id, kr.id, kr.expires_at
      from public.knowledge_requests kr
     where kr.status = 'open'
       and kr.expires_at <= v_now
       and (
         p_after_expires_at is null
         or (kr.expires_at, kr.id) > (p_after_expires_at, p_after_id)
       )
     order by kr.expires_at asc, kr.id asc
     limit p_limit;
end;
$$;

create or replace function private.lookup_knowledge_request_for_worker(
  p_workspace_id uuid,
  p_knowledge_request_id uuid
)
returns table (
  workspace_id uuid,
  knowledge_request_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $$
  select kr.workspace_id, kr.id
    from public.knowledge_requests kr
   where p_workspace_id is not null
     and p_knowledge_request_id is not null
     and kr.workspace_id = p_workspace_id
     and kr.id = p_knowledge_request_id
$$;

create or replace function private.expire_knowledge_request_in_tx(
  p_knowledge_request_id uuid
)
returns table (
  outcome text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_kreq_id uuid := private.current_knowledge_request_id();
  v_kreq public.knowledge_requests%rowtype;
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_kreq_id is null
     or p_knowledge_request_id is null
     or v_auth_kreq_id is distinct from p_knowledge_request_id then
    return query select 'forbidden'::text;
    return;
  end if;

  select *
    into v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = p_knowledge_request_id
   for no key update skip locked;

  if not found then
    if exists (
      select 1
        from public.knowledge_requests kr
       where kr.workspace_id = v_workspace_id
         and kr.id = p_knowledge_request_id
    ) then
      return query select 'busy'::text;
    else
      return query select 'forbidden'::text;
    end if;
    return;
  end if;

  if v_kreq.status <> 'open' then
    return query select 'already_terminal'::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_kreq.expires_at > v_now then
    return query select 'not_due'::text;
    return;
  end if;

  update public.knowledge_requests kr
     set status = 'expired',
         expiry_trigger = 'sweep',
         terminal_at = v_now,
         updated_at = v_now
   where kr.workspace_id = v_workspace_id
     and kr.id = v_kreq.id;

  return query select 'expired'::text;
end;
$$;

grant create on schema private to nech_audit_writer, nech_artefact_writer, nech_message_writer, nech_delivery_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer;

alter function private.record_participant_profile_audit() owner to nech_audit_writer;
alter function private.record_request_audit() owner to nech_audit_writer;
alter function private.record_knowledge_audit() owner to nech_audit_writer;

alter function private.peek_artefact_version_conversations_in_tx(uuid[]) owner to nech_artefact_writer;
alter function private.lock_and_verify_citable_artefact_versions_in_tx(uuid[], uuid) owner to nech_artefact_writer;

alter function private.extract_inline_mention_tokens(jsonb, integer) owner to nech_message_writer;
alter function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[]) owner to nech_message_writer;
alter function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) owner to nech_message_writer;
alter function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) owner to nech_message_writer;

alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;

alter function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text) owner to nech_handoff_writer;
alter function private.transition_handoff_in_tx(uuid, text, text, text, text) owner to nech_handoff_writer;

alter function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) owner to nech_request_writer;
alter function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer, integer, integer) owner to nech_request_writer;
alter function private.renew_request_lease_in_tx(uuid, integer, integer) owner to nech_request_writer;
alter function private.admin_cancel_request_in_tx(uuid, text, text) owner to nech_request_writer;
alter function private.expire_request_in_tx(uuid) owner to nech_request_writer;
alter function private.list_due_request_leases_for_worker(timestamptz, uuid, integer) owner to nech_request_writer;

alter function private.prevent_knowledge_request_delete() owner to nech_knowledge_writer;
alter function private.prevent_knowledge_response_mutation() owner to nech_knowledge_writer;
alter function private.read_knowledge_response_sources_in_tx(uuid[]) owner to nech_knowledge_writer;
alter function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) owner to nech_knowledge_writer;
alter function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) owner to nech_knowledge_writer;
alter function private.ask_knowledge_in_tx(uuid, uuid, text, text, text[], boolean, boolean, text, integer, text) owner to nech_knowledge_writer;
alter function private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text) owner to nech_knowledge_writer;
alter function private.cancel_knowledge_request_in_tx(uuid) owner to nech_knowledge_writer;
alter function private.list_due_knowledge_requests_for_worker(timestamptz, uuid, integer) owner to nech_knowledge_writer;
alter function private.lookup_knowledge_request_for_worker(uuid, uuid) owner to nech_knowledge_writer;
alter function private.expire_knowledge_request_in_tx(uuid) owner to nech_knowledge_writer;

revoke create on schema private from nech_audit_writer, nech_artefact_writer, nech_message_writer, nech_delivery_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function util.are_valid_knowledge_sources(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function util.are_valid_knowledge_uncertainties(text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function util.are_valid_request_message_blocks(jsonb, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function util.are_valid_knowledge_message_blocks(jsonb, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function private.next_free_participant_handle(uuid, text, text, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.participants_assert_canonical_tags() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.assign_participant_handle() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.record_participant_profile_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.requests_assert_canonical_capabilities() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.knowledge_requests_assert_canonical_domains() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.guard_knowledge_request_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.prevent_knowledge_request_delete() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.prevent_knowledge_response_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.record_knowledge_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.notify_realtime_m4_row() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function private.extract_inline_mention_tokens(jsonb, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function private.request_next_status(text, text, text, boolean, text, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer, integer, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.renew_request_lease_in_tx(uuid, integer, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.list_due_request_leases_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function private.peek_artefact_version_conversations_in_tx(uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.lock_and_verify_citable_artefact_versions_in_tx(uuid[], uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer;

revoke all on function private.knowledge_next_status(text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on function private.read_knowledge_response_sources_in_tx(uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.ask_knowledge_in_tx(uuid, uuid, text, text, text[], boolean, boolean, text, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.cancel_knowledge_request_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.list_due_knowledge_requests_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.lookup_knowledge_request_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.expire_knowledge_request_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;

grant execute on function util.are_valid_knowledge_sources(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_knowledge_writer;
grant execute on function util.are_valid_knowledge_uncertainties(text[]) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_knowledge_writer;
grant execute on function util.are_valid_request_message_blocks(jsonb, uuid) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_request_writer;
grant execute on function util.are_valid_knowledge_message_blocks(jsonb, uuid, text) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_knowledge_writer;

grant execute on function private.next_free_participant_handle(uuid, text, text, uuid) to nech_bootstrap_writer, nech_connection_writer, nech_knowledge_writer;

grant execute on function private.read_uuid_claim(text) to nech_knowledge_writer;
grant execute on function private.current_workspace_id() to nech_knowledge_writer;
grant execute on function private.current_participant_id() to nech_knowledge_writer;
grant execute on function private.current_user_id() to nech_knowledge_writer;
grant execute on function private.current_credential_id() to nech_knowledge_writer;
grant execute on function private.current_connection_id() to nech_knowledge_writer;
grant execute on function private.current_contact_id() to nech_knowledge_writer;
grant execute on function private.current_principal_kind() to nech_knowledge_writer;
grant execute on function private.is_active_principal() to nech_knowledge_writer;
grant execute on function private.has_scope(text) to nech_knowledge_writer;
grant execute on function private.is_workspace_admin() to nech_knowledge_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.lock_active_participant(uuid, uuid) to nech_knowledge_writer;
grant execute on function private.knowledge_next_status(text, text, text) to nech_knowledge_writer;

grant execute on function private.peek_artefact_version_conversations_in_tx(uuid[]) to nech_knowledge_writer;
grant execute on function private.lock_and_verify_citable_artefact_versions_in_tx(uuid[], uuid) to nech_knowledge_writer;

grant execute on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[]) to nech_request_writer, nech_handoff_writer, nech_knowledge_writer;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) to nech_tenant;
grant execute on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) to nech_tenant;

grant execute on function private.request_next_status(text, text, text, boolean, text, boolean) to nech_request_writer;
grant execute on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) to nech_tenant;
grant execute on function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer, integer, integer) to nech_tenant;
grant execute on function private.renew_request_lease_in_tx(uuid, integer, integer) to nech_tenant;
grant execute on function private.list_due_request_leases_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;

grant execute on function private.read_knowledge_response_sources_in_tx(uuid[]) to nech_tenant;
grant execute on function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) to nech_tenant;
grant execute on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer) to nech_tenant;
grant execute on function private.ask_knowledge_in_tx(uuid, uuid, text, text, text[], boolean, boolean, text, integer, text) to nech_tenant;
grant execute on function private.answer_knowledge_request_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text) to nech_tenant;
grant execute on function private.cancel_knowledge_request_in_tx(uuid) to nech_tenant;
grant execute on function private.list_due_knowledge_requests_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
grant execute on function private.lookup_knowledge_request_for_worker(uuid, uuid) to nech_worker_runtime;
grant execute on function private.expire_knowledge_request_in_tx(uuid) to nech_worker;

drop trigger if exists participants_assert_canonical_tags on public.participants;
create trigger participants_assert_canonical_tags
  before insert or update of capabilities, knowledge_domains on public.participants
  for each row execute function private.participants_assert_canonical_tags();

drop trigger if exists participants_assign_handle on public.participants;
create trigger participants_assign_handle
  before insert on public.participants
  for each row execute function private.assign_participant_handle();

drop trigger if exists participants_record_profile_audit on public.participants;
create trigger participants_record_profile_audit
  after update of profile_revision on public.participants
  for each row execute function private.record_participant_profile_audit();

drop trigger if exists requests_assert_canonical_capabilities on public.requests;
create trigger requests_assert_canonical_capabilities
  before insert on public.requests
  for each row execute function private.requests_assert_canonical_capabilities();

drop trigger if exists knowledge_requests_assert_canonical_domains on public.knowledge_requests;
create trigger knowledge_requests_assert_canonical_domains
  before insert on public.knowledge_requests
  for each row execute function private.knowledge_requests_assert_canonical_domains();

drop trigger if exists knowledge_requests_guard_update on public.knowledge_requests;
create trigger knowledge_requests_guard_update
  before update on public.knowledge_requests
  for each row execute function private.guard_knowledge_request_update();

drop trigger if exists knowledge_requests_prevent_delete on public.knowledge_requests;
create trigger knowledge_requests_prevent_delete
  before delete on public.knowledge_requests
  for each row execute function private.prevent_knowledge_request_delete();

drop trigger if exists knowledge_requests_record_audit on public.knowledge_requests;
create trigger knowledge_requests_record_audit
  after insert or update on public.knowledge_requests
  for each row execute function private.record_knowledge_audit();

drop trigger if exists knowledge_requests_notify_realtime_m4 on public.knowledge_requests;
create trigger knowledge_requests_notify_realtime_m4
  after insert or update of status on public.knowledge_requests
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists knowledge_responses_prevent_mutation on public.knowledge_responses;
create trigger knowledge_responses_prevent_mutation
  before update or delete on public.knowledge_responses
  for each row execute function private.prevent_knowledge_response_mutation();

drop trigger if exists knowledge_responses_record_audit on public.knowledge_responses;
create trigger knowledge_responses_record_audit
  after insert on public.knowledge_responses
  for each row execute function private.record_knowledge_audit();

alter table public.knowledge_requests enable row level security;
alter table public.knowledge_requests force row level security;

alter table public.knowledge_responses enable row level security;
alter table public.knowledge_responses force row level security;

drop policy if exists knowledge_requests_select_member on public.knowledge_requests;
create policy knowledge_requests_select_member on public.knowledge_requests
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() <> 'external-contact'
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
  );

drop policy if exists knowledge_responses_select_member on public.knowledge_responses;
create policy knowledge_responses_select_member on public.knowledge_responses
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() <> 'external-contact'
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('knowledge:read')
  );

drop policy if exists knowledge_requests_select_knowledge_writer on public.knowledge_requests;
create policy knowledge_requests_select_knowledge_writer on public.knowledge_requests
  for select to nech_knowledge_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists knowledge_requests_insert_knowledge_writer on public.knowledge_requests;
create policy knowledge_requests_insert_knowledge_writer on public.knowledge_requests
  for insert to nech_knowledge_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists knowledge_requests_update_knowledge_writer on public.knowledge_requests;
create policy knowledge_requests_update_knowledge_writer on public.knowledge_requests
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists knowledge_responses_select_knowledge_writer on public.knowledge_responses;
create policy knowledge_responses_select_knowledge_writer on public.knowledge_responses
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists knowledge_responses_insert_knowledge_writer on public.knowledge_responses;
create policy knowledge_responses_insert_knowledge_writer on public.knowledge_responses
  for insert to nech_knowledge_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_knowledge_writer on public.participants;
create policy participants_select_knowledge_writer on public.participants
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_knowledge_writer on public.participants;
create policy participants_update_knowledge_writer on public.participants
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists contacts_select_knowledge_writer on public.contacts;
create policy contacts_select_knowledge_writer on public.contacts
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_update_lock_knowledge_writer on public.contacts;
create policy contacts_update_lock_knowledge_writer on public.contacts
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_knowledge_writer on public.conversations;
create policy conversations_select_knowledge_writer on public.conversations
  for select to nech_knowledge_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists conversations_update_lock_knowledge_writer on public.conversations;
create policy conversations_update_lock_knowledge_writer on public.conversations
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversation_members_select_knowledge_writer on public.conversation_members;
create policy conversation_members_select_knowledge_writer on public.conversation_members
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_lock_knowledge_writer on public.conversation_members;
create policy conversation_members_update_lock_knowledge_writer on public.conversation_members
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists messages_select_knowledge_writer on public.messages;
create policy messages_select_knowledge_writer on public.messages
  for select to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_lock_knowledge_writer on public.messages;
create policy messages_update_lock_knowledge_writer on public.messages
  for update to nech_knowledge_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

revoke all on table public.knowledge_requests from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;
revoke all on table public.knowledge_responses from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer;

grant select (id, workspace_id, conversation_id, requester_participant_id, recipient_participant_id, question, purpose, domains, sources_requested, follow_up_allowed, persistence_preference, status, expiry_trigger, origin_message_id, correlation_id, expires_at, created_at, updated_at, terminal_at) on table public.knowledge_requests to nech_tenant;
grant select (id, workspace_id, conversation_id, knowledge_request_id, responder_participant_id, outcome, answer, note, uncertainties, as_of_at, message_id, created_at) on table public.knowledge_responses to nech_tenant;

grant select, insert, update (status, expiry_trigger, origin_message_id, updated_at, terminal_at) on table public.knowledge_requests to nech_knowledge_writer;
grant select, insert on table public.knowledge_responses to nech_knowledge_writer;
grant select, update (handle, description, capabilities, knowledge_domains, profile_revision, updated_at) on table public.participants to nech_knowledge_writer;
grant select, update (revoked_at) on table public.contacts to nech_knowledge_writer;
grant select, update (updated_at) on table public.conversations to nech_knowledge_writer;
grant select, update (revoked_at) on table public.conversation_members to nech_knowledge_writer;
grant select, update (edited_at) on table public.messages to nech_knowledge_writer;
