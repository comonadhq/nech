do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_request_writer') then
    create role nech_request_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_request_writer from nech_runtime;
revoke nech_request_writer from nech_worker_runtime;
grant nech_request_writer to postgres with inherit true, set true;

grant usage on schema public to nech_request_writer;
grant usage on schema private to nech_request_writer;
grant usage on schema util to nech_request_writer;

create or replace function private.current_request_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.request_id')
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
    'handoffs:write'
  ]::text[]
$$;

revoke all on function private.current_request_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.participant_scopes() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;

grant execute on function private.current_request_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_request_writer;
grant execute on function private.participant_scopes() to nech_oauth_writer, nech_connection_writer, nech_request_writer;

create table if not exists public.requests (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  requester_participant_id uuid not null,
  assignee_participant_id uuid not null,
  title text not null,
  body text not null,
  input jsonb not null default '{}'::jsonb,
  requires_review boolean not null default false,
  status text not null default 'requested',
  awaiting text,
  correlation_id uuid not null,
  expires_at timestamptz not null,
  transition_count integer not null default 0,
  create_idempotency_key text not null,
  create_payload_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  terminal_at timestamptz,
  constraint requests_pkey primary key (id),
  constraint requests_workspace_id_id_key unique (workspace_id, id),
  constraint requests_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint requests_create_idempotency_key unique (workspace_id, conversation_id, requester_participant_id, create_idempotency_key),
  constraint requests_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint requests_workspace_requester_fkey foreign key (workspace_id, requester_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint requests_workspace_assignee_fkey foreign key (workspace_id, assignee_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint requests_status_check check (status in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired')),
  constraint requests_awaiting_check check ((status = 'needs_input') = (awaiting is not null) and (awaiting is null or awaiting in ('requester', 'assignee'))),
  constraint requests_submitted_review_check check (status <> 'submitted' or requires_review),
  constraint requests_terminal_pair_check check ((status in ('completed', 'declined', 'failed', 'cancelled', 'expired')) = (terminal_at is not null)),
  constraint requests_not_self_check check (requester_participant_id <> assignee_participant_id),
  constraint requests_title_check check (pg_catalog.char_length(title) between 1 and 200),
  constraint requests_body_check check (pg_catalog.char_length(body) between 1 and 12000),
  constraint requests_input_check check (pg_catalog.jsonb_typeof(input) = 'object' and pg_catalog.pg_column_size(input) <= 32768),
  constraint requests_expiry_check check (expires_at > created_at),
  constraint requests_transition_count_check check (transition_count >= 0),
  constraint requests_create_key_check check (pg_catalog.char_length(create_idempotency_key) between 1 and 256)
);

create index if not exists requests_assignee_status_idx
  on public.requests (workspace_id, assignee_participant_id, status, created_at desc, id desc);

create index if not exists requests_requester_status_idx
  on public.requests (workspace_id, requester_participant_id, status, created_at desc, id desc);

create index if not exists requests_conversation_idx
  on public.requests (workspace_id, conversation_id, created_at desc, id desc);

create index if not exists requests_correlation_idx
  on public.requests (workspace_id, correlation_id);

create index if not exists requests_due_idx
  on public.requests (expires_at, id)
  where status in ('requested', 'accepted', 'needs_input');

create table if not exists public.request_responses (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  request_id uuid not null,
  responder_participant_id uuid not null,
  attempt integer not null,
  text text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint request_responses_pkey primary key (id),
  constraint request_responses_workspace_id_id_key unique (workspace_id, id),
  constraint request_responses_attempt_key unique (workspace_id, request_id, attempt),
  constraint request_responses_request_fkey foreign key (workspace_id, conversation_id, request_id) references public.requests (workspace_id, conversation_id, id) on delete cascade,
  constraint request_responses_responder_fkey foreign key (workspace_id, responder_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint request_responses_attempt_check check (attempt >= 1),
  constraint request_responses_text_check check (pg_catalog.char_length(text) between 1 and 12000),
  constraint request_responses_data_check check (pg_catalog.jsonb_typeof(data) = 'object' and pg_catalog.pg_column_size(data) <= 65536)
);

create table if not exists public.request_transitions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  request_id uuid not null,
  seq integer not null,
  action text not null,
  from_status text,
  to_status text not null,
  awaiting_after text,
  actor_kind text not null,
  actor_participant_id uuid,
  via_admin boolean not null default false,
  expiry_trigger text,
  message_id uuid,
  response_id uuid,
  note text,
  idempotency_key text,
  payload_hash text,
  occurred_at timestamptz not null,
  constraint request_transitions_pkey primary key (id),
  constraint request_transitions_seq_key unique (workspace_id, request_id, seq),
  constraint request_transitions_request_fkey foreign key (workspace_id, conversation_id, request_id) references public.requests (workspace_id, conversation_id, id) on delete cascade,
  constraint request_transitions_actor_fkey foreign key (workspace_id, actor_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint request_transitions_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint request_transitions_response_fkey foreign key (workspace_id, response_id) references public.request_responses (workspace_id, id) on delete cascade,
  constraint request_transitions_action_check check (action in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire')),
  constraint request_transitions_status_check check ((from_status is null or from_status in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired')) and to_status in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired')),
  constraint request_transitions_awaiting_check check ((to_status = 'needs_input') = (awaiting_after is not null) and (awaiting_after is null or awaiting_after in ('requester', 'assignee'))),
  constraint request_transitions_actor_check check ((actor_kind = 'participant' and actor_participant_id is not null and action <> 'expire' and (via_admin or message_id is not null)) or (actor_kind = 'system_worker' and actor_participant_id is null and message_id is null and action = 'expire' and not via_admin)),
  constraint request_transitions_expiry_trigger_check check ((action = 'expire') = (expiry_trigger is not null) and (expiry_trigger is null or expiry_trigger in ('lazy', 'sweep'))),
  constraint request_transitions_create_check check (((seq = 0) = (action = 'create')) and ((action = 'create') = (from_status is null)) and seq >= 0),
  constraint request_transitions_response_check check ((action = 'respond') = (response_id is not null)),
  constraint request_transitions_admin_check check (not via_admin or action = 'cancel'),
  constraint request_transitions_key_pair_check check ((idempotency_key is null) = (payload_hash is null)),
  constraint request_transitions_key_actor_check check (idempotency_key is null or (actor_kind = 'participant' and action <> 'create')),
  constraint request_transitions_note_check check (note is null or pg_catalog.char_length(note) between 1 and 2000)
);

create unique index if not exists request_transitions_actor_idempotency_key
  on public.request_transitions (workspace_id, request_id, actor_participant_id, idempotency_key)
  where idempotency_key is not null;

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

  if v_action not in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire')
     or v_status not in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired') then
    return false;
  end if;

  return true;
end;
$$;

revoke all on function util.are_valid_request_message_blocks(jsonb, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
grant execute on function util.are_valid_request_message_blocks(jsonb, uuid) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_request_writer;

alter table public.messages
  add column if not exists kind text not null default 'message',
  add column if not exists request_id uuid,
  add column if not exists correlation_id uuid,
  add column if not exists causation_id uuid;

alter table public.messages
  drop constraint if exists messages_thread_root_fkey;

alter table public.messages
  add constraint messages_thread_root_fkey
  foreign key (workspace_id, conversation_id, thread_root_message_id)
  references public.messages (workspace_id, conversation_id, id)
  on delete cascade
  not valid;

alter table public.messages
  add constraint messages_request_fkey
  foreign key (workspace_id, conversation_id, request_id)
  references public.requests (workspace_id, conversation_id, id)
  on delete cascade
  not valid;

alter table public.messages
  add constraint messages_causation_fkey
  foreign key (workspace_id, conversation_id, causation_id)
  references public.messages (workspace_id, conversation_id, id)
  on delete cascade
  not valid;

alter table public.messages
  add constraint messages_kind_check
  check (kind in ('message', 'request', 'response', 'event'))
  not valid;

alter table public.messages
  add constraint messages_kind_request_pair_check
  check (((kind = 'message') = (request_id is null)) and (request_id is null or correlation_id is not null))
  not valid;

alter table public.messages
  drop constraint if exists messages_blocks_live_or_tombstone_check;

alter table public.messages
  add constraint messages_blocks_live_or_tombstone_check
  check (
    (deleted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
    or (deleted_at is null and kind <> 'message' and util.are_valid_request_message_blocks(blocks, request_id))
    or (deleted_at is not null and kind = 'message' and blocks = '[]'::jsonb)
  )
  not valid;

alter table public.messages validate constraint messages_thread_root_fkey;
alter table public.messages validate constraint messages_request_fkey;
alter table public.messages validate constraint messages_causation_fkey;
alter table public.messages validate constraint messages_kind_check;
alter table public.messages validate constraint messages_kind_request_pair_check;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;

alter table public.message_mentions
  drop constraint if exists message_mentions_member_fkey;

alter table public.message_mentions
  add constraint message_mentions_member_fkey
  foreign key (workspace_id, conversation_id, mentioned_participant_id)
  references public.conversation_members (workspace_id, conversation_id, participant_id)
  on delete cascade
  not valid;

alter table public.message_mentions validate constraint message_mentions_member_fkey;

create unique index if not exists messages_request_origin_key
  on public.messages (workspace_id, request_id)
  where kind = 'request';

create index if not exists messages_workspace_correlation_idx
  on public.messages (workspace_id, correlation_id)
  where correlation_id is not null;

grant select (kind, request_id, correlation_id, causation_id) on table public.messages to nech_tenant, nech_delivery_writer;

alter table public.audit_events
  alter column actor_participant_id drop not null,
  add column if not exists actor_kind text not null default 'participant';

alter table public.audit_events
  add constraint audit_events_actor_kind_check
  check (actor_kind in ('participant', 'system_worker'))
  not valid;

alter table public.audit_events
  add constraint audit_events_actor_pair_check
  check ((actor_kind = 'participant') = (actor_participant_id is not null))
  not valid;

alter table public.audit_events validate constraint audit_events_actor_kind_check;
alter table public.audit_events validate constraint audit_events_actor_pair_check;

alter table private.oauth_clients
  drop constraint if exists oauth_clients_scopes_check;

alter table private.oauth_clients
  add constraint oauth_clients_scopes_check
  check (
    pg_catalog.cardinality(scopes) between 1 and pg_catalog.cardinality(private.participant_scopes())
    and scopes <@ private.participant_scopes()
  )
  not valid;

alter table private.oauth_clients validate constraint oauth_clients_scopes_check;

alter table private.oauth_authorization_codes
  drop constraint if exists oauth_authorization_codes_scopes_check;

alter table private.oauth_authorization_codes
  add constraint oauth_authorization_codes_scopes_check
  check (
    pg_catalog.cardinality(scopes) between 1 and pg_catalog.cardinality(private.participant_scopes())
    and scopes <@ private.participant_scopes()
  )
  not valid;

alter table private.oauth_authorization_codes validate constraint oauth_authorization_codes_scopes_check;

alter table private.oauth_refresh_tokens
  drop constraint if exists oauth_refresh_tokens_scopes_check;

alter table private.oauth_refresh_tokens
  add constraint oauth_refresh_tokens_scopes_check
  check (
    pg_catalog.cardinality(scopes) between 1 and pg_catalog.cardinality(private.participant_scopes())
    and scopes <@ private.participant_scopes()
  )
  not valid;

alter table private.oauth_refresh_tokens validate constraint oauth_refresh_tokens_scopes_check;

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
     or new.assignee_participant_id is distinct from old.assignee_participant_id
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.input is distinct from old.input
     or new.requires_review is distinct from old.requires_review
     or new.correlation_id is distinct from old.correlation_id
     or new.create_idempotency_key is distinct from old.create_idempotency_key
     or new.create_payload_hash is distinct from old.create_payload_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable request column cannot change' using errcode = '42501';
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal request is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_request_child_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) and exists (
    select 1
      from public.requests r
     where r.workspace_id = old.workspace_id
       and r.id = old.request_id
  ) then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  return old;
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

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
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
      raise exception 'request message is immutable' using errcode = '42501';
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
  sender_participant_id uuid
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
  v_existing_mentions uuid[] := '{}'::uuid[];
  v_added_mentions uuid[] := '{}'::uuid[];
  v_removed_mentions uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_next_revision integer;
  v_next_edited_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if not util.are_valid_live_message_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0) then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or (p_replace_mentions and ct.participant_id = any(v_requested_mentions))
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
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
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
    return;
  end if;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id;
    return;
  end if;

  if p_replace_mentions then
    select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id::text asc), '{}'::uuid[])
      into v_existing_mentions
      from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_mentions
      from pg_catalog.unnest(v_requested_mentions) as pid
     where not (pid = any(v_existing_mentions));

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_removed_mentions
      from pg_catalog.unnest(v_existing_mentions) as pid
     where not (pid = any(v_requested_mentions));

    foreach v_target_id in array v_added_mentions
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
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid;
        return;
      end if;
    end loop;

    if coalesce(pg_catalog.array_length(v_removed_mentions, 1), 0) > 0 then
      delete from public.message_mentions mm
       where mm.workspace_id = v_workspace_id
         and mm.conversation_id = p_conversation_id
         and mm.message_id = p_message_id
         and mm.mentioned_participant_id = any(v_removed_mentions);
    end if;

    if coalesce(pg_catalog.array_length(v_added_mentions, 1), 0) > 0 then
      insert into public.message_mentions (
        workspace_id,
        conversation_id,
        message_id,
        mentioned_participant_id
      )
      select
        v_workspace_id,
        p_conversation_id,
        p_message_id,
        pid
        from pg_catalog.unnest(v_added_mentions) as pid;
    end if;
  end if;

  if v_msg.blocks is distinct from p_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = p_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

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
      v_msg.sender_participant_id;
end;
$$;

create or replace function private.delete_message_in_tx(
  p_conversation_id uuid,
  p_message_id uuid
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  deleted_at timestamptz,
  deleted_by_participant_id uuid,
  already_deleted boolean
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
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_caller_cm_role text;
  v_msg record;
  v_can_delete boolean;
  v_deleted_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  elsif v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  select cm.role
    into v_caller_cm_role
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.deleted_at,
    m.deleted_by_participant_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  v_can_delete :=
    v_msg.sender_participant_id = v_caller_id
    or private.is_workspace_admin()
    or (v_conv.kind in ('public_channel', 'private_channel') and v_caller_cm_role = 'owner');

  if not v_can_delete then
    return query select 'forbidden_moderator'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query
      select
        'ok'::text,
        v_msg.id,
        v_msg.sequence,
        v_msg.deleted_at,
        v_msg.deleted_by_participant_id,
        true;
    return;
  end if;

  delete from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  v_deleted_at := now();
  update public.messages m
     set blocks = '[]'::jsonb,
         deleted_at = v_deleted_at,
         deleted_by_participant_id = v_caller_id
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id;

  return query
    select
      'ok'::text,
      v_msg.id,
      v_msg.sequence,
      v_deleted_at,
      v_caller_id,
      false;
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
        'displayName', mp.display_name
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
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_next_sequence bigint;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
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
    raise exception 'invalid append_message_core_in_tx arguments' using errcode = '22023';
  end if;

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  if not found then
    raise exception 'conversation unavailable in append_message_core_in_tx' using errcode = '22023';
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

  if p_mention_participant_ids is not null
     and coalesce(pg_catalog.array_length(p_mention_participant_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      pid
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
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
  p_webhook_event_id text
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
  broadcast_to_channel boolean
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
  v_mention_ids uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_claim_outcome text;
  v_existing record;
  v_root record;
  v_target_id uuid;
  v_target_ok boolean;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_broadcast_to_channel is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if not util.are_valid_live_message_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if p_mention_participant_ids is not null then
    if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_mention_ids
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
    if coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 50 then
      return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' or coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_mention_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      || v_mention_ids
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key, c.last_sequence
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  if p_broadcast_to_channel then
    if p_thread_root_message_id is null or v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_broadcast'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;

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
        v_existing.broadcast_to_channel;
    return;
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
      return query select 'invalid_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  foreach v_target_id in array v_mention_ids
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
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end loop;

  if p_webhook_event_id is not null then
    if v_principal_kind <> 'machine' or v_connection_id is distinct from p_webhook_connection_id then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    if v_claim_outcome <> 'claimed' then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
  end if;

  select *
    into v_core
    from private.append_message_core_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      p_idempotency_key,
      p_payload_hash,
      p_blocks,
      'message',
      null,
      null,
      null,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_mention_ids
    );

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
      p_broadcast_to_channel;
end;
$$;

create or replace function private.issue_credential_in_tx(
  p_connection_id uuid,
  p_token_hash text,
  p_token_hint text,
  p_scopes text[],
  p_expires_at timestamptz
)
returns table (
  outcome text,
  credential_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_conn public.connections%rowtype;
  v_caller_ok boolean;
  v_agent_ok boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_inserted private.credentials%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_hint is null
     or p_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes)
     or (p_expires_at is not null and p_expires_at <= pg_catalog.clock_timestamp()) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for share;

  if v_conn.id is null then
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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
      return;
    end if;
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(array[v_caller_id, v_conn.participant_id])
   order by p.id asc
     for share;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  select true
    into v_agent_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.revoked_at is null;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_agent_ok, false) is false then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  if p_expires_at is not null and p_expires_at <= v_now then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_conn.participant_id,
    v_conn.id,
    null,
    'machine',
    'bearer',
    'nech_pat_',
    p_token_hash,
    p_token_hint,
    v_clean_scopes,
    p_expires_at,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_inserted;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.issued',
    'credential',
    v_inserted.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_conn.id,
      'scopes', v_clean_scopes,
      'tokenHint', p_token_hint
    )
  );

  return query
    select
      'ok'::text,
      v_inserted.id,
      v_inserted.connection_id,
      v_inserted.participant_id,
      v_inserted.token_prefix,
      v_inserted.token_hint,
      v_inserted.scopes,
      v_inserted.expires_at,
      v_inserted.created_at;
end;
$$;

create or replace function private.rotate_credential_in_tx(
  p_credential_id uuid,
  p_token_hash text,
  p_token_hint text,
  p_overlap_seconds integer
)
returns table (
  outcome text,
  new_credential_id uuid,
  old_credential_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  old_expires_at timestamptz,
  old_revoked_at timestamptz,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_old private.credentials%rowtype;
  v_pred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_new private.credentials%rowtype;
  v_caller_ok boolean;
  v_agent_ok boolean;
  v_has_successor boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_pred_id uuid;
  v_pred_revoked boolean := false;
  v_new_expires_at timestamptz;
  v_old_expires_at timestamptz;
  v_old_revoked_at timestamptz;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_hint is null
     or p_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_overlap_seconds is null
     or p_overlap_seconds < 0
     or p_overlap_seconds > 604800 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select c.rotated_from_credential_id
    into v_pred_id
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_pred_id is not null then
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = any(array[p_credential_id, v_pred_id])
     order by c.id asc
       for no key update;
  else
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = p_credential_id
       for no key update;
  end if;

  select *
    into v_old
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_old.id is null then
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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.connection_id is not null then
    select *
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.connection_id
       for share;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(array[v_caller_id, v_old.participant_id])
   order by p.id asc
     for share;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.principal_kind <> 'machine'
     or v_old.usage <> 'bearer'
     or v_old.token_prefix = 'nech_mcp_'
     or v_old.connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select true
    into v_agent_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_old.participant_id
     and p.revoked_at is null;

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_agent_ok, false) is false then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select exists (
    select 1
      from private.credentials s
     where s.workspace_id = v_workspace_id
       and s.rotated_from_credential_id = v_old.id
  )
    into v_has_successor;

  if v_has_successor then
    return query select 'already_rotated'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.revoked_at is not null
     or (v_old.expires_at is not null and v_old.expires_at <= v_now) then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.scopes is null
     or pg_catalog.cardinality(v_old.scopes) < 1
     or pg_catalog.cardinality(v_old.scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array v_old.scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  if v_old.rotated_from_credential_id is not null then
    select *
      into v_pred
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.rotated_from_credential_id;

    if v_pred.id is not null and v_pred.revoked_at is null then
      update private.credentials c
         set revoked_at = v_now,
             revoked_by_participant_id = v_caller_id,
             revoke_reason = 'superseded_by_rotation'
       where c.workspace_id = v_workspace_id
         and c.id = v_pred.id;
      v_pred_revoked := true;
    end if;
  end if;

  v_new_expires_at := case
    when v_old.expires_at is null then null
    when v_old.expires_at > v_old.created_at then
      greatest(v_old.expires_at, v_now + (v_old.expires_at - v_old.created_at))
    else v_old.expires_at
  end;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_by_participant_id,
    rotated_from_credential_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_old.participant_id,
    v_old.connection_id,
    null,
    'machine',
    'bearer',
    'nech_pat_',
    p_token_hash,
    p_token_hint,
    v_clean_scopes,
    v_new_expires_at,
    v_caller_id,
    v_old.id,
    v_now,
    v_now
  )
  returning * into v_new;

  if p_overlap_seconds = 0 then
    v_old_expires_at := v_old.expires_at;
    v_old_revoked_at := v_now;
    update private.credentials c
       set revoked_at = v_now,
           rotated_at = v_now,
           revoked_by_participant_id = v_caller_id,
           revoke_reason = 'rotated_immediate'
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  else
    v_old_expires_at := least(
      coalesce(v_old.expires_at, 'infinity'::timestamptz),
      v_now + pg_catalog.make_interval(secs => p_overlap_seconds)
    );
    v_old_revoked_at := null;
    update private.credentials c
       set expires_at = v_old_expires_at,
           rotated_at = v_now
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  end if;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.rotated',
    'credential',
    v_new.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_old.connection_id,
      'rotatedFromCredentialId', v_old.id,
      'overlapSeconds', p_overlap_seconds,
      'predecessorRevoked', v_pred_revoked
    )
  );

  return query
    select
      'ok'::text,
      v_new.id,
      v_old.id,
      v_new.connection_id,
      v_new.participant_id,
      v_new.token_prefix,
      v_new.token_hint,
      v_new.scopes,
      v_old_expires_at,
      v_old_revoked_at,
      v_new.created_at;
end;
$$;

create or replace function private.register_oauth_client(
  p_client_name text,
  p_redirect_uris text[],
  p_grant_types text[],
  p_response_types text[],
  p_scopes text[]
)
returns table (
  outcome text,
  client_id uuid,
  client_name text,
  redirect_uris text[],
  grant_types text[],
  response_types text[],
  token_endpoint_auth_method text,
  scopes text[],
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_trimmed_name text := case when p_client_name is null then null else pg_catalog.btrim(p_client_name) end;
  v_uri text;
  v_clean_uris text[] := '{}'::text[];
  v_grant text;
  v_clean_grants text[] := '{}'::text[];
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_client private.oauth_clients%rowtype;
begin
  if v_trimmed_name is null
     or pg_catalog.char_length(v_trimmed_name) < 1
     or pg_catalog.char_length(v_trimmed_name) > 120
     or p_redirect_uris is null
     or pg_catalog.cardinality(p_redirect_uris) < 1
     or pg_catalog.cardinality(p_redirect_uris) > 10
     or p_grant_types is null
     or pg_catalog.cardinality(p_grant_types) < 1
     or p_response_types is distinct from array['code']::text[]
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_uri in array p_redirect_uris loop
    if v_uri is null
       or pg_catalog.char_length(v_uri) < 1
       or pg_catalog.char_length(v_uri) > 2048
       or v_uri !~ '^https?://'
       or v_uri = any(v_clean_uris) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_uris := pg_catalog.array_append(v_clean_uris, v_uri);
  end loop;

  foreach v_grant in array p_grant_types loop
    if v_grant is null
       or v_grant not in ('authorization_code', 'refresh_token')
       or v_grant = any(v_clean_grants) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_grants := pg_catalog.array_append(v_clean_grants, v_grant);
  end loop;

  if not ('authorization_code' = any(v_clean_grants)) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text[], null::text[], null::text[], null::text, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  insert into private.oauth_clients (
    client_name,
    redirect_uris,
    grant_types,
    response_types,
    token_endpoint_auth_method,
    scopes
  ) values (
    v_trimmed_name,
    v_clean_uris,
    v_clean_grants,
    array['code']::text[],
    'none',
    v_clean_scopes
  )
  returning * into v_client;

  return query
    select
      'ok'::text,
      v_client.id,
      v_client.client_name,
      v_client.redirect_uris,
      v_client.grant_types,
      v_client.response_types,
      v_client.token_endpoint_auth_method,
      v_client.scopes,
      v_client.created_at;
end;
$$;

create or replace function private.issue_oauth_authorization_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_connection_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_code_challenge text,
  p_scopes text[]
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  scopes text[],
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_expires_at timestamptz;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_caller_ok boolean;
  v_target_ok boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_connection_id is null
     or p_redirect_uri is null
     or pg_catalog.char_length(p_redirect_uri) < 1
     or pg_catalog.char_length(p_redirect_uri) > 2048
     or p_redirect_uri !~ '^https?://'
     or p_resource is null
     or pg_catalog.char_length(p_resource) < 1
     or pg_catalog.char_length(p_resource) > 2048
     or p_resource !~ '^https?://'
     or p_code_challenge is null
     or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = p_client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = p_connection_id
     for share;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null;

  if coalesce(v_caller_ok, false) is false then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_client.id is null or v_client.revoked_at is not null then
    return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if not (v_clean_scopes <@ v_client.scopes) then
    return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_conn.id is null
     or v_conn.transport <> 'mcp'
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  select true
    into v_target_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.kind in ('agent', 'service')
     and p.revoked_at is null;

  if coalesce(v_target_ok, false) is false then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_expires_at := v_now + interval '60 seconds';

  insert into private.oauth_authorization_codes (
    code_hash,
    client_id,
    workspace_id,
    connection_id,
    approved_by_participant_id,
    redirect_uri,
    resource,
    code_challenge,
    code_challenge_method,
    scopes,
    created_at,
    expires_at
  ) values (
    p_code_hash,
    v_client.id,
    v_workspace_id,
    v_conn.id,
    v_caller_id,
    p_redirect_uri,
    p_resource,
    p_code_challenge,
    'S256',
    v_clean_scopes,
    v_now,
    v_expires_at
  );

  perform private.record_oauth_audit(
    v_workspace_id,
    v_caller_id,
    'oauth.authorization_granted',
    'connection',
    v_conn.id,
    pg_catalog.jsonb_build_object(
      'clientId', v_client.id,
      'scopes', v_clean_scopes
    )
  );

  return query select 'ok'::text, v_workspace_id, v_conn.id, v_clean_scopes, v_expires_at;
end;
$$;

create or replace function private.refresh_oauth_token_in_tx(
  p_refresh_token_hash text,
  p_client_id uuid,
  p_resource text,
  p_requested_scopes text[],
  p_new_access_token_hash text,
  p_new_access_token_hint text,
  p_new_refresh_token_hash text
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  participant_id uuid,
  credential_id uuid,
  family_id uuid,
  scopes text[],
  expires_in integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_family_id uuid;
  v_rt private.oauth_refresh_tokens%rowtype;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_target_ok boolean;
  v_paired_revoked boolean;
  v_scope text;
  v_granted_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_new_cred_id uuid;
  v_new_rt_id uuid;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if p_refresh_token_hash is null
     or p_refresh_token_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_resource is null
     or p_new_access_token_hash is null
     or p_new_access_token_hash !~ '^[0-9a-f]{64}$'
     or p_new_access_token_hint is null
     or p_new_access_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_new_refresh_token_hash is null
     or p_new_refresh_token_hash !~ '^[0-9a-f]{64}$' then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  select r.family_id
    into v_family_id
    from private.oauth_refresh_tokens r
   where r.token_hash = p_refresh_token_hash;

  if v_family_id is null then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  select *
    into v_rt
    from private.oauth_refresh_tokens r
   where r.token_hash = p_refresh_token_hash;

  perform 1
    from private.credentials c
   where c.workspace_id = v_rt.workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = v_rt.client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_rt.workspace_id
     and conn.id = v_rt.connection_id
     for share;

  if v_conn.id is not null then
    select true
      into v_target_ok
      from public.participants p
     where p.workspace_id = v_rt.workspace_id
       and p.id = v_conn.participant_id
       and p.kind in ('agent', 'service')
       and p.revoked_at is null
       for share;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_rt.client_id <> p_client_id then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  if v_rt.consumed_at is not null then
    update private.oauth_refresh_tokens r
       set revoked_at = v_now,
           revocation_reason = coalesce(r.revocation_reason, 'refresh_reuse_detected')
     where r.family_id = v_family_id
       and r.revoked_at is null;
    get diagnostics v_revoked_rt_count = row_count;

    update private.credentials c
       set revoked_at = v_now,
           revoke_reason = coalesce(c.revoke_reason, 'oauth_refresh_reuse_detected')
     where c.workspace_id = v_rt.workspace_id
       and c.id in (
         select r.access_credential_id
           from private.oauth_refresh_tokens r
          where r.family_id = v_family_id
       )
       and c.revoked_at is null;
    get diagnostics v_revoked_cred_count = row_count;

    if (v_revoked_rt_count > 0 or v_revoked_cred_count > 0) and v_conn.id is not null then
      perform private.record_oauth_audit(
        v_rt.workspace_id,
        v_conn.participant_id,
        'oauth.refresh_reuse_detected',
        'oauth_session',
        v_family_id,
        pg_catalog.jsonb_build_object(
          'clientId', v_rt.client_id,
          'connectionId', v_rt.connection_id
        )
      );
    end if;

    return query select 'refresh_replayed'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if v_rt.revoked_at is not null then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if v_rt.resource <> p_resource then
    return query select 'invalid_target'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text[], null::integer;
    return;
  end if;

  if v_rt.expires_at <= v_now then
    update private.oauth_refresh_tokens r
       set revoked_at = v_now,
           revocation_reason = 'expired'
     where r.id = v_rt.id;
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  select (c.revoked_at is not null)
    into v_paired_revoked
    from private.credentials c
   where c.workspace_id = v_rt.workspace_id
     and c.id = v_rt.access_credential_id;

  if v_client.id is not null
     and v_client.revoked_at is null
     and not ('refresh_token' = any(v_client.grant_types)) then
    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if coalesce(v_paired_revoked, true)
     or v_client.id is null
     or v_client.revoked_at is not null
     or v_conn.id is null
     or v_conn.transport <> 'mcp'
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or coalesce(v_target_ok, false) is false then
    update private.oauth_refresh_tokens r
       set revoked_at = coalesce(r.revoked_at, v_now),
           revocation_reason = coalesce(
             r.revocation_reason,
             case
               when coalesce(v_paired_revoked, true) then 'credential_revoked'
               when v_client.id is null or v_client.revoked_at is not null then 'client_inactive'
               else 'connection_revoked'
             end
           )
     where r.family_id = v_family_id;

    update private.credentials c
       set revoked_at = coalesce(c.revoked_at, v_now),
           revoke_reason = coalesce(c.revoke_reason, 'oauth_session_revoked')
     where c.workspace_id = v_rt.workspace_id
       and c.id in (
         select r.access_credential_id
           from private.oauth_refresh_tokens r
          where r.family_id = v_family_id
       );

    if v_conn.id is not null then
      perform private.record_oauth_audit(
        v_rt.workspace_id,
        v_conn.participant_id,
        'oauth.token_revoked',
        'oauth_session',
        v_family_id,
        pg_catalog.jsonb_build_object(
          'clientId', v_rt.client_id,
          'connectionId', v_rt.connection_id,
          'reason', case
            when coalesce(v_paired_revoked, true) then 'credential_revoked'
            when v_client.id is null or v_client.revoked_at is not null then 'client_inactive'
            else 'connection_revoked'
          end
        )
      );
    end if;

    return query select 'invalid_grant'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
    return;
  end if;

  if p_requested_scopes is null then
    v_granted_scopes := v_rt.scopes;
  else
    if pg_catalog.cardinality(p_requested_scopes) < 1
       or pg_catalog.cardinality(p_requested_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
      return;
    end if;

    foreach v_scope in array p_requested_scopes loop
      if v_scope is null
         or not (v_scope = any(v_rt.scopes))
         or v_scope = any(v_granted_scopes) then
        return query select 'invalid_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, v_family_id, null::text[], null::integer;
        return;
      end if;
      v_granted_scopes := pg_catalog.array_append(v_granted_scopes, v_scope);
    end loop;
  end if;

  update private.credentials c
     set expires_at = least(c.expires_at, v_now + interval '60 seconds')
   where c.workspace_id = v_rt.workspace_id
     and c.id = v_rt.access_credential_id
     and c.revoked_at is null;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    oauth_resource,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_at,
    updated_at
  ) values (
    v_rt.workspace_id,
    v_conn.participant_id,
    v_conn.id,
    null,
    'machine',
    'bearer',
    'nech_mcp_',
    v_rt.resource,
    p_new_access_token_hash,
    p_new_access_token_hint,
    v_granted_scopes,
    v_now + interval '1 hour',
    v_now,
    v_now
  )
  returning id into v_new_cred_id;

  insert into private.oauth_refresh_tokens (
    token_hash,
    family_id,
    client_id,
    workspace_id,
    connection_id,
    access_credential_id,
    resource,
    scopes,
    created_at,
    expires_at
  ) values (
    p_new_refresh_token_hash,
    v_family_id,
    v_rt.client_id,
    v_rt.workspace_id,
    v_conn.id,
    v_new_cred_id,
    v_rt.resource,
    v_granted_scopes,
    v_now,
    v_now + interval '30 days'
  )
  returning id into v_new_rt_id;

  update private.oauth_refresh_tokens r
     set consumed_at = v_now,
         replaced_by_id = v_new_rt_id
   where r.id = v_rt.id;

  perform private.record_oauth_audit(
    v_rt.workspace_id,
    v_conn.participant_id,
    'oauth.token_refreshed',
    'oauth_session',
    v_family_id,
    pg_catalog.jsonb_build_object(
      'clientId', v_rt.client_id,
      'connectionId', v_conn.id,
      'credentialId', v_new_cred_id,
      'scopes', v_granted_scopes
    )
  );

  return query
    select
      'ok'::text,
      v_rt.workspace_id,
      v_conn.id,
      v_conn.participant_id,
      v_new_cred_id,
      v_family_id,
      v_granted_scopes,
      3600::integer;
end;
$$;

create or replace function private.request_next_status(
  p_from_status text,
  p_action text,
  p_actor_role text,
  p_requires_review boolean,
  p_awaiting text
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
     or p_from_status not in ('requested', 'accepted', 'needs_input', 'submitted', 'completed', 'declined', 'failed', 'cancelled', 'expired')
     or p_action not in ('create', 'accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'expire')
     or p_actor_role not in ('requester', 'assignee', 'admin', 'system')
     or (p_awaiting is not null and p_awaiting not in ('requester', 'assignee')) then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if p_action = 'create' then
    return query select false, 'invalid_transition'::text, null::text, null::text, false, null::text;
    return;
  end if;

  if (p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail') and p_actor_role <> 'assignee')
     or (p_action in ('provide_input', 'complete', 'return') and p_actor_role <> 'requester')
     or (p_action = 'cancel' and p_actor_role not in ('requester', 'admin'))
     or (p_action = 'expire' and p_actor_role <> 'system') then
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

  if p_from_status = 'requested' then
    if p_action = 'accept' then
      return query select true, null::text, 'accepted'::text, null::text, true, 'event'::text;
      return;
    elsif p_action = 'decline' then
      return query select true, null::text, 'declined'::text, null::text, false, 'event'::text;
      return;
    elsif p_action = 'respond' then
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
  p_idempotency_key text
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
  v_title text;
  v_input jsonb;
  v_expires_in_seconds integer;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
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
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_assignee_participant_id is null
     or p_title is null
     or p_body is null
     or p_requires_review is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
    return;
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
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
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
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
    end if;
  end if;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id in (v_caller_id, p_assignee_participant_id)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
    return;
  end if;

  if p_assignee_participant_id = v_caller_id then
    return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
    return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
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
      return query select 'invalid_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
      return query select 'invalid_causation_message'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false;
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
    terminal_at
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
      array[p_assignee_participant_id]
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
    occurred_at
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
    v_now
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
      false;
end;
$$;

create or replace function private.transition_request_in_tx(
  p_request_id uuid,
  p_action text,
  p_idempotency_key text,
  p_note text,
  p_response_text text,
  p_response_data jsonb,
  p_expires_in_seconds integer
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
  v_response_data jsonb;
  v_payload_hash text;
  v_req_meta record;
  v_lock_contact_pids uuid[];
  v_lock_participant_ids uuid[];
  v_caller_active boolean;
  v_conv record;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_existing_tr public.request_transitions%rowtype;
  v_actor_role text;
  v_counterpart_id uuid;
  v_prev_status text;
  v_next_seq integer;
  v_next record;
  v_new_expires_at timestamptz;
  v_counterpart_active boolean;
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
     or p_action not in ('accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel') then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  if p_action <> 'return' and p_expires_in_seconds is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  if p_action = 'return' and p_expires_in_seconds is not null and (p_expires_in_seconds < 60 or p_expires_in_seconds > 2592000) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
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
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
  else
    if p_response_text is not null or p_response_data is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
    if p_action = 'accept' and p_note is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
    if p_action in ('ask_input', 'provide_input', 'return')
       and (p_note is null or pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
    if p_action in ('decline', 'complete', 'fail', 'cancel')
       and p_note is not null
       and (pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'viaAdmin', false,
          'action', p_action,
          'note', p_note,
          'responseText', p_response_text,
          'responseData', case when p_action = 'respond' then v_response_data else null end,
          'expiresInSeconds', p_expires_in_seconds
        )::text,
        'UTF8'
      )
    ),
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
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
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
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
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

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  if v_req_meta.conversation_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  select c.id, c.kind, c.archived_at
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_req_meta.conversation_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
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
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_caller_id = v_req.requester_participant_id then
    v_actor_role := 'requester';
    v_counterpart_id := v_req.assignee_participant_id;
  elsif v_caller_id = v_req.assignee_participant_id then
    v_actor_role := 'assignee';
    v_counterpart_id := v_req.requester_participant_id;
  else
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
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
    if v_existing_tr.via_admin is distinct from false
       or v_existing_tr.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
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
        v_req.status;
    return;
  end if;

  if (p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail') and v_actor_role <> 'assignee')
     or (p_action in ('provide_input', 'complete', 'return', 'cancel') and v_actor_role <> 'requester') then
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
    return;
  end if;

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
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
      occurred_at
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
      v_now
    );

    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, v_next_seq, null::uuid, null::uuid, null::uuid, false, 'expired'::text;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
    return;
  end if;

  select *
    into v_next
    from private.request_next_status(
      v_req.status,
      p_action,
      v_actor_role,
      v_req.requires_review,
      v_req.awaiting
    );

  if not v_next.allowed then
    return query select v_next.error_code, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
    return;
  end if;

  v_new_expires_at := v_req.expires_at;
  if p_action = 'return' then
    if p_expires_in_seconds is not null then
      v_new_expires_at := v_now + pg_catalog.make_interval(secs => p_expires_in_seconds);
    elsif v_req.expires_at <= v_now + interval '60 seconds' then
      return query select 'deadline_required'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
      return;
    end if;
  end if;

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

  if v_next.needs_counterpart_active and not v_counterpart_active then
    return query select 'counterparty_inactive'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status;
    return;
  end if;

  v_mention_ids := case when v_counterpart_active then array[v_counterpart_id] else '{}'::uuid[] end;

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

  update public.requests r
     set status = v_next.to_status,
         awaiting = v_next.awaiting_after,
         expires_at = v_new_expires_at,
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
    occurred_at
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
    v_now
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
      v_req.status;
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
      occurred_at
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
      v_now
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
      v_req.awaiting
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
    occurred_at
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
    v_now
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

  if v_req.status not in ('requested', 'accepted', 'needs_input')
     or v_req.expires_at > v_now then
    return query select 'not_due'::text;
    return;
  end if;

  v_prev_status := v_req.status;
  v_next_seq := v_req.transition_count + 1;

  update public.requests r
     set status = 'expired',
         awaiting = null,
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
    occurred_at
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
    v_now
  );

  return query select 'expired'::text;
end;
$$;

create or replace function private.list_due_requests_for_worker(
  p_after_expires_at timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 200
)
returns table (
  workspace_id uuid,
  request_id uuid,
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
    select r.workspace_id, r.id, r.expires_at
      from public.requests r
     where r.status in ('requested', 'accepted', 'needs_input')
       and r.expires_at <= v_now
       and (
         p_after_expires_at is null
         or (r.expires_at, r.id) > (p_after_expires_at, p_after_id)
       )
     order by r.expires_at asc, r.id asc
     limit p_limit;
end;
$$;

create or replace function private.lookup_request_for_worker(
  p_workspace_id uuid,
  p_request_id uuid
)
returns table (
  workspace_id uuid,
  request_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $$
  select r.workspace_id, r.id
    from public.requests r
   where p_workspace_id is not null
     and p_request_id is not null
     and r.workspace_id = p_workspace_id
     and r.id = p_request_id
$$;

grant create on schema private to nech_audit_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer, nech_oauth_writer, nech_request_writer;

alter function private.prevent_request_child_mutation() owner to nech_request_writer;
alter function private.record_request_audit() owner to nech_audit_writer;
alter function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) owner to nech_message_writer;
alter function private.delete_message_in_tx(uuid, uuid) owner to nech_message_writer;
alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;
alter function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text) owner to nech_message_writer;
alter function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) owner to nech_connection_writer;
alter function private.rotate_credential_in_tx(uuid, text, text, integer) owner to nech_connection_writer;
alter function private.register_oauth_client(text, text[], text[], text[], text[]) owner to nech_oauth_writer;
alter function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) owner to nech_oauth_writer;
alter function private.refresh_oauth_token_in_tx(text, uuid, text, text[], text, text, text) owner to nech_oauth_writer;
alter function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text) owner to nech_request_writer;
alter function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer) owner to nech_request_writer;
alter function private.admin_cancel_request_in_tx(uuid, text, text) owner to nech_request_writer;
alter function private.expire_request_in_tx(uuid) owner to nech_request_writer;
alter function private.list_due_requests_for_worker(timestamptz, uuid, integer) owner to nech_request_writer;
alter function private.lookup_request_for_worker(uuid, uuid) owner to nech_request_writer;

revoke create on schema private from nech_audit_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer, nech_oauth_writer, nech_request_writer;

revoke all on function private.guard_request_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.prevent_request_child_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.record_request_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.request_next_status(text, text, text, boolean, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.request_message_text(text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.admin_cancel_request_in_tx(uuid, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.expire_request_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.list_due_requests_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;
revoke all on function private.lookup_request_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer;

grant execute on function private.read_uuid_claim(text) to nech_request_writer;
grant execute on function private.current_workspace_id() to nech_request_writer;
grant execute on function private.current_participant_id() to nech_request_writer;
grant execute on function private.current_user_id() to nech_request_writer;
grant execute on function private.current_credential_id() to nech_request_writer;
grant execute on function private.current_connection_id() to nech_request_writer;
grant execute on function private.current_contact_id() to nech_request_writer;
grant execute on function private.current_principal_kind() to nech_request_writer;
grant execute on function private.is_active_principal() to nech_request_writer;
grant execute on function private.has_scope(text) to nech_request_writer;
grant execute on function private.is_workspace_admin() to nech_request_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_request_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_request_writer;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_request_writer;
grant execute on function private.lock_active_participant(uuid, uuid) to nech_request_writer;
grant execute on function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) to nech_request_writer;
grant execute on function private.request_next_status(text, text, text, boolean, text) to nech_request_writer;
grant execute on function private.request_message_text(text, text, text) to nech_request_writer;

grant execute on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text) to nech_tenant;
grant execute on function private.transition_request_in_tx(uuid, text, text, text, text, jsonb, integer) to nech_tenant;
grant execute on function private.admin_cancel_request_in_tx(uuid, text, text) to nech_tenant;
grant execute on function private.expire_request_in_tx(uuid) to nech_worker;
grant execute on function private.list_due_requests_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
grant execute on function private.lookup_request_for_worker(uuid, uuid) to nech_worker_runtime;

drop trigger if exists requests_guard_update on public.requests;
create trigger requests_guard_update
  before update on public.requests
  for each row execute function private.guard_request_update();

drop trigger if exists request_responses_prevent_mutation on public.request_responses;
create trigger request_responses_prevent_mutation
  before update or delete on public.request_responses
  for each row execute function private.prevent_request_child_mutation();

drop trigger if exists request_transitions_prevent_mutation on public.request_transitions;
create trigger request_transitions_prevent_mutation
  before update or delete on public.request_transitions
  for each row execute function private.prevent_request_child_mutation();

drop trigger if exists request_transitions_record_audit on public.request_transitions;
create trigger request_transitions_record_audit
  after insert on public.request_transitions
  for each row execute function private.record_request_audit();

alter table public.requests enable row level security;
alter table public.requests force row level security;

alter table public.request_responses enable row level security;
alter table public.request_responses force row level security;

alter table public.request_transitions enable row level security;
alter table public.request_transitions force row level security;

drop policy if exists requests_select_member on public.requests;
create policy requests_select_member on public.requests
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
  );

drop policy if exists request_responses_select_member on public.request_responses;
create policy request_responses_select_member on public.request_responses
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
  );

drop policy if exists request_transitions_select_member on public.request_transitions;
create policy request_transitions_select_member on public.request_transitions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('requests:read')
  );

drop policy if exists requests_select_request_writer on public.requests;
create policy requests_select_request_writer on public.requests
  for select to nech_request_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists requests_insert_request_writer on public.requests;
create policy requests_insert_request_writer on public.requests
  for insert to nech_request_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists requests_update_request_writer on public.requests;
create policy requests_update_request_writer on public.requests
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists request_responses_select_request_writer on public.request_responses;
create policy request_responses_select_request_writer on public.request_responses
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists request_responses_insert_request_writer on public.request_responses;
create policy request_responses_insert_request_writer on public.request_responses
  for insert to nech_request_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists request_transitions_select_request_writer on public.request_transitions;
create policy request_transitions_select_request_writer on public.request_transitions
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists request_transitions_insert_request_writer on public.request_transitions;
create policy request_transitions_insert_request_writer on public.request_transitions
  for insert to nech_request_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_request_writer on public.participants;
create policy participants_select_request_writer on public.participants
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_lock_request_writer on public.participants;
create policy participants_update_lock_request_writer on public.participants
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists contacts_select_request_writer on public.contacts;
create policy contacts_select_request_writer on public.contacts
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_update_lock_request_writer on public.contacts;
create policy contacts_update_lock_request_writer on public.contacts
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_request_writer on public.conversations;
create policy conversations_select_request_writer on public.conversations
  for select to nech_request_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists conversations_update_lock_request_writer on public.conversations;
create policy conversations_update_lock_request_writer on public.conversations
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversation_members_select_request_writer on public.conversation_members;
create policy conversation_members_select_request_writer on public.conversation_members
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_lock_request_writer on public.conversation_members;
create policy conversation_members_update_lock_request_writer on public.conversation_members
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists messages_select_request_writer on public.messages;
create policy messages_select_request_writer on public.messages
  for select to nech_request_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_lock_request_writer on public.messages;
create policy messages_update_lock_request_writer on public.messages
  for update to nech_request_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

revoke all on table public.requests from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on table public.request_responses from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on table public.request_transitions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;

grant select (id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, input, requires_review, status, awaiting, correlation_id, expires_at, transition_count, created_at, updated_at, terminal_at) on table public.requests to nech_tenant;
grant select (id, workspace_id, conversation_id, request_id, seq, action, from_status, to_status, awaiting_after, actor_kind, actor_participant_id, via_admin, expiry_trigger, message_id, response_id, note, occurred_at) on table public.request_transitions to nech_tenant;
grant select on table public.request_responses to nech_tenant;

grant select, insert, update (status, awaiting, expires_at, transition_count, terminal_at, updated_at) on table public.requests to nech_request_writer;
grant select, insert on table public.request_responses to nech_request_writer;
grant select, insert on table public.request_transitions to nech_request_writer;
grant select, update (revoked_at) on table public.participants to nech_request_writer;
grant select, update (revoked_at) on table public.contacts to nech_request_writer;
grant select, update (updated_at) on table public.conversations to nech_request_writer;
grant select, update (revoked_at) on table public.conversation_members to nech_request_writer;
grant select, update (edited_at) on table public.messages to nech_request_writer;
