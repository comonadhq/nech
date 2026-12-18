do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_mcp_events_writer') then
    create role nech_mcp_events_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_mcp_events_writer from nech_runtime;
revoke nech_mcp_events_writer from nech_worker_runtime;
grant nech_mcp_events_writer to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_mcp_events_writer;

alter table public.outbox_events
  add column if not exists mcp_events_expanded_at timestamptz null;

create index if not exists outbox_events_mcp_unexpanded_idx
  on public.outbox_events (workspace_id, created_at, id)
  where mcp_events_expanded_at is null and payload_mode_override is null;

create table if not exists private.mcp_event_subscriptions (
  id text not null,
  workspace_id uuid not null,
  owner_key text not null,
  owner_participant_id uuid not null,
  principal_kind text not null,
  connection_id uuid null,
  contact_id uuid null,
  bound_scopes text[] not null,
  payload_mode text not null,
  event_name text not null,
  conversation_id uuid null,
  canonical_arguments_json text not null,
  callback_url text not null,
  callback_host text not null,
  generation integer not null default 1,
  secret_sha256 text not null,
  secret_key_id text not null,
  secret_iv bytea not null,
  secret_ciphertext bytea not null,
  secret_auth_tag bytea not null,
  prev_secret_sha256 text null,
  prev_secret_key_id text null,
  prev_secret_iv bytea null,
  prev_secret_ciphertext bytea null,
  prev_secret_auth_tag bytea null,
  prev_overlap_until timestamptz null,
  expires_at timestamptz not null,
  refresh_before timestamptz not null,
  revoked_at timestamptz null,
  revoke_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mcp_event_subscriptions_pkey primary key (workspace_id, id),
  constraint mcp_event_subscriptions_id_format_check check (id ~ '^sub_[a-f0-9]{32}$'),
  constraint mcp_event_subscriptions_owner_key_check check (pg_catalog.char_length(owner_key) between 1 and 128),
  constraint mcp_event_subscriptions_principal_kind_check check (principal_kind in ('human', 'machine', 'external-contact')),
  constraint mcp_event_subscriptions_principal_binding_check check (
    (principal_kind = 'human' and connection_id is null and contact_id is null)
    or (principal_kind = 'machine' and connection_id is not null and contact_id is null)
    or (principal_kind = 'external-contact' and contact_id is not null)
  ),
  constraint mcp_event_subscriptions_payload_mode_check check (
    payload_mode in ('full', 'pointer')
    and (principal_kind <> 'external-contact' or payload_mode = 'pointer')
  ),
  constraint mcp_event_subscriptions_event_name_check check (
    event_name in ('message.mentioned', 'message.created', 'request.assigned', 'handoff.assigned')
  ),
  constraint mcp_event_subscriptions_generation_check check (generation >= 1),
  constraint mcp_event_subscriptions_secret_sha256_check check (secret_sha256 ~ '^[a-f0-9]{64}$'),
  constraint mcp_event_subscriptions_secret_iv_check check (pg_catalog.octet_length(secret_iv) = 12),
  constraint mcp_event_subscriptions_secret_tag_check check (pg_catalog.octet_length(secret_auth_tag) = 16),
  constraint mcp_event_subscriptions_prev_pair_check check (
    (prev_secret_sha256 is null) = (prev_secret_key_id is null)
    and (prev_secret_sha256 is null) = (prev_secret_iv is null)
    and (prev_secret_sha256 is null) = (prev_secret_ciphertext is null)
    and (prev_secret_sha256 is null) = (prev_secret_auth_tag is null)
    and (prev_secret_sha256 is null) = (prev_overlap_until is null)
    and (prev_secret_sha256 is null or prev_secret_sha256 ~ '^[a-f0-9]{64}$')
    and (prev_secret_iv is null or pg_catalog.octet_length(prev_secret_iv) = 12)
    and (prev_secret_auth_tag is null or pg_catalog.octet_length(prev_secret_auth_tag) = 16)
  ),
  constraint mcp_event_subscriptions_ttl_check check (refresh_before < expires_at),
  constraint mcp_event_subscriptions_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint mcp_event_subscriptions_participant_fkey foreign key (workspace_id, owner_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint mcp_event_subscriptions_connection_fkey foreign key (workspace_id, connection_id)
    references public.connections (workspace_id, id) on delete cascade,
  constraint mcp_event_subscriptions_contact_fkey foreign key (workspace_id, contact_id)
    references public.contacts (workspace_id, id) on delete cascade,
  constraint mcp_event_subscriptions_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade
);

create index if not exists mcp_event_subscriptions_owner_active_idx
  on private.mcp_event_subscriptions (workspace_id, owner_key)
  where revoked_at is null;

create index if not exists mcp_event_subscriptions_match_idx
  on private.mcp_event_subscriptions (workspace_id, event_name, conversation_id)
  where revoked_at is null;

create table if not exists private.mcp_event_deliveries (
  id uuid not null default gen_random_uuid(),
  event_id text not null,
  workspace_id uuid not null,
  outbox_event_id uuid not null,
  subscription_id text not null,
  subscription_generation integer not null,
  conversation_id uuid not null,
  message_id uuid not null,
  event_name text not null,
  request_id uuid null,
  handoff_id uuid null,
  status text not null default 'pending',
  attempt_count integer not null default 0,
  claim_epoch bigint not null default 0,
  lease_token bigint null,
  lease_expires_at timestamptz null,
  next_attempt_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_error text null,
  delivered_at timestamptz null,
  dead_lettered_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mcp_event_deliveries_pkey primary key (id),
  constraint mcp_event_deliveries_workspace_id_key unique (workspace_id, id),
  constraint mcp_event_deliveries_dedup_key unique (workspace_id, outbox_event_id, subscription_id),
  constraint mcp_event_deliveries_event_id_check check (event_id ~ '^evt_[a-f0-9-]{36}$'),
  constraint mcp_event_deliveries_generation_check check (subscription_generation >= 1),
  constraint mcp_event_deliveries_event_name_check check (
    event_name in ('message.mentioned', 'message.created', 'request.assigned', 'handoff.assigned')
  ),
  constraint mcp_event_deliveries_status_check check (status in ('pending', 'leased', 'sent', 'dead_letter')),
  constraint mcp_event_deliveries_attempts_check check (attempt_count >= 0 and claim_epoch >= 0),
  constraint mcp_event_deliveries_lease_pair_check check (
    (status = 'leased') = (lease_token is not null and lease_expires_at is not null)
  ),
  constraint mcp_event_deliveries_sent_pair_check check ((status = 'sent') = (delivered_at is not null)),
  constraint mcp_event_deliveries_dlq_pair_check check ((status = 'dead_letter') = (dead_lettered_at is not null)),
  constraint mcp_event_deliveries_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint mcp_event_deliveries_outbox_fkey foreign key (workspace_id, outbox_event_id)
    references public.outbox_events (workspace_id, id) on delete cascade,
  constraint mcp_event_deliveries_subscription_fkey foreign key (workspace_id, subscription_id)
    references private.mcp_event_subscriptions (workspace_id, id) on delete cascade,
  constraint mcp_event_deliveries_message_fkey foreign key (workspace_id, conversation_id, message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade
);

create index if not exists mcp_event_deliveries_due_idx
  on private.mcp_event_deliveries (status, next_attempt_at, id);

create index if not exists mcp_event_deliveries_lease_idx
  on private.mcp_event_deliveries (workspace_id, status, lease_expires_at);

alter table private.mcp_event_subscriptions enable row level security;
alter table private.mcp_event_subscriptions force row level security;
alter table private.mcp_event_deliveries enable row level security;
alter table private.mcp_event_deliveries force row level security;

revoke all on table private.mcp_event_subscriptions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
revoke all on table private.mcp_event_deliveries from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;

grant select, insert, update, delete on table private.mcp_event_subscriptions to nech_mcp_events_writer, nech_compliance_writer;
grant select, insert, update, delete on table private.mcp_event_deliveries to nech_mcp_events_writer, nech_compliance_writer;

drop policy if exists mcp_event_subscriptions_mcp_events_writer on private.mcp_event_subscriptions;
create policy mcp_event_subscriptions_mcp_events_writer on private.mcp_event_subscriptions
  for all to nech_mcp_events_writer using (true) with check (true);
drop policy if exists mcp_event_subscriptions_compliance_writer on private.mcp_event_subscriptions;
create policy mcp_event_subscriptions_compliance_writer on private.mcp_event_subscriptions
  for all to nech_compliance_writer using (true) with check (true);

drop policy if exists mcp_event_deliveries_mcp_events_writer on private.mcp_event_deliveries;
create policy mcp_event_deliveries_mcp_events_writer on private.mcp_event_deliveries
  for all to nech_mcp_events_writer using (true) with check (true);
drop policy if exists mcp_event_deliveries_compliance_writer on private.mcp_event_deliveries;
create policy mcp_event_deliveries_compliance_writer on private.mcp_event_deliveries
  for all to nech_compliance_writer using (true) with check (true);

grant select on table public.workspaces to nech_mcp_events_writer;
drop policy if exists workspaces_select_mcp_events_writer on public.workspaces;
create policy workspaces_select_mcp_events_writer on public.workspaces
  for select to nech_mcp_events_writer using (true);

grant select on table public.participants to nech_mcp_events_writer;
drop policy if exists participants_select_mcp_events_writer on public.participants;
create policy participants_select_mcp_events_writer on public.participants
  for select to nech_mcp_events_writer using (true);

grant select on table public.connections to nech_mcp_events_writer;
drop policy if exists connections_select_mcp_events_writer on public.connections;
create policy connections_select_mcp_events_writer on public.connections
  for select to nech_mcp_events_writer using (true);

grant select on table public.contacts to nech_mcp_events_writer;
drop policy if exists contacts_select_mcp_events_writer on public.contacts;
create policy contacts_select_mcp_events_writer on public.contacts
  for select to nech_mcp_events_writer using (true);

grant select on table public.conversations to nech_mcp_events_writer;
drop policy if exists conversations_select_mcp_events_writer on public.conversations;
create policy conversations_select_mcp_events_writer on public.conversations
  for select to nech_mcp_events_writer using (true);

grant select on table public.conversation_members to nech_mcp_events_writer;
drop policy if exists conversation_members_select_mcp_events_writer on public.conversation_members;
create policy conversation_members_select_mcp_events_writer on public.conversation_members
  for select to nech_mcp_events_writer using (true);

grant select on table public.messages to nech_mcp_events_writer;
drop policy if exists messages_select_mcp_events_writer on public.messages;
create policy messages_select_mcp_events_writer on public.messages
  for select to nech_mcp_events_writer using (true);

grant select on table public.message_mentions to nech_mcp_events_writer;
drop policy if exists message_mentions_select_mcp_events_writer on public.message_mentions;
create policy message_mentions_select_mcp_events_writer on public.message_mentions
  for select to nech_mcp_events_writer using (true);

grant select on table public.requests to nech_mcp_events_writer;
drop policy if exists requests_select_mcp_events_writer on public.requests;
create policy requests_select_mcp_events_writer on public.requests
  for select to nech_mcp_events_writer using (true);

grant select on table public.request_transitions to nech_mcp_events_writer;
drop policy if exists request_transitions_select_mcp_events_writer on public.request_transitions;
create policy request_transitions_select_mcp_events_writer on public.request_transitions
  for select to nech_mcp_events_writer using (true);

grant select on table public.handoffs to nech_mcp_events_writer;
drop policy if exists handoffs_select_mcp_events_writer on public.handoffs;
create policy handoffs_select_mcp_events_writer on public.handoffs
  for select to nech_mcp_events_writer using (true);

grant select on table public.artefacts to nech_mcp_events_writer;
drop policy if exists artefacts_select_mcp_events_writer on public.artefacts;
create policy artefacts_select_mcp_events_writer on public.artefacts
  for select to nech_mcp_events_writer using (true);

grant select on table private.message_artefact_refs to nech_mcp_events_writer;
drop policy if exists message_artefact_refs_select_mcp_events_writer on private.message_artefact_refs;
create policy message_artefact_refs_select_mcp_events_writer on private.message_artefact_refs
  for select to nech_mcp_events_writer using (true);

grant select on table private.workflow_budgets to nech_mcp_events_writer;
drop policy if exists workflow_budgets_select_mcp_events_writer on private.workflow_budgets;
create policy workflow_budgets_select_mcp_events_writer on private.workflow_budgets
  for select to nech_mcp_events_writer using (true);

grant select on table public.outbox_events to nech_mcp_events_writer;
grant update (mcp_events_expanded_at) on table public.outbox_events to nech_mcp_events_writer;
drop policy if exists outbox_events_select_mcp_events_writer on public.outbox_events;
create policy outbox_events_select_mcp_events_writer on public.outbox_events
  for select to nech_mcp_events_writer using (true);
drop policy if exists outbox_events_update_mcp_events_writer on public.outbox_events;
create policy outbox_events_update_mcp_events_writer on public.outbox_events
  for update to nech_mcp_events_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

create or replace function private.mcp_event_message_accessible(
  p_ws uuid,
  p_conv uuid,
  p_member uuid,
  p_msg uuid,
  p_principal_kind text,
  p_contact_id uuid,
  p_bound_scopes text[],
  p_event_name text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_req_scope text;
  v_contact_scopes text[];
begin
  v_req_scope := case p_event_name
    when 'message.mentioned' then 'messages:read'
    when 'message.created' then 'messages:read'
    when 'request.assigned' then 'requests:read'
    when 'handoff.assigned' then 'handoffs:read'
    else null
  end;
  if v_req_scope is null or not (v_req_scope = any(p_bound_scopes)) then
    return false;
  end if;

  if exists (
    select 1
      from private.message_artefact_refs mar
      join public.artefacts ar
        on ar.workspace_id = mar.workspace_id
       and ar.id = mar.artefact_id
     where mar.workspace_id = p_ws
       and mar.message_id = p_msg
       and ar.restricted_to_participant_id is not null
       and ar.restricted_to_participant_id <> p_member
  ) then
    return false;
  end if;

  if p_principal_kind = 'external-contact' then
    select ct.scopes
      into v_contact_scopes
      from public.contacts ct
     where ct.workspace_id = p_ws
       and ct.id = p_contact_id
       and ct.participant_id = p_member
       and ct.status = 'active'
       and ct.revoked_at is null;
    if not found then
      return false;
    end if;
    if not (v_req_scope = any(v_contact_scopes)) then
      return false;
    end if;
    if not private.is_message_in_member_window(p_ws, p_conv, p_member, p_msg) then
      return false;
    end if;
    return private.contact_scopes_allow_message(p_ws, p_conv, p_member, p_msg, v_contact_scopes, p_bound_scopes);
  end if;

  return private.contact_scopes_allow_message(p_ws, p_conv, p_member, p_msg, p_bound_scopes, p_bound_scopes);
end;
$$;

create or replace function private.prepare_mcp_event_subscription_in_tx(
  p_id text,
  p_owner_key text,
  p_event_name text,
  p_conversation_id uuid,
  p_bound_scopes text[]
)
returns table (
  outcome text,
  resolved_payload_mode text,
  existing_secret_sha256 text,
  existing_secret_key_id text,
  existing_secret_iv bytea,
  existing_secret_ciphertext bytea,
  existing_secret_auth_tag bytea
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_conn uuid := private.current_connection_id();
  v_contact uuid := private.current_contact_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_req_scope text;
  v_payload_mode text := 'full';
  v_conn_mode text;
  v_active_count integer := 0;
  v_existing private.mcp_event_subscriptions%rowtype;
begin
  if v_ws is null
     or v_actor is null
     or v_kind not in ('human', 'machine', 'external-contact')
     or private.current_auth_mode() = 'adapter' then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if not private.is_workspace_writable(v_ws) then
    return query select 'workspace_read_only'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  v_req_scope := case p_event_name
    when 'message.mentioned' then 'messages:read'
    when 'message.created' then 'messages:read'
    when 'request.assigned' then 'requests:read'
    when 'handoff.assigned' then 'handoffs:read'
    else null
  end;
  if v_req_scope is null or p_bound_scopes is null or not (v_req_scope = any(p_bound_scopes)) then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_ws
       and p.id = v_actor
       and p.revoked_at is null
  ) then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if v_kind = 'machine' then
    select c.delivery_payload_mode
      into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws
       and c.id = v_conn
       and c.participant_id = v_actor
       and c.status = 'active'
       and c.revoked_at is null;
    if not found then
      return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
    if v_conn_mode = 'pointer' then
      v_payload_mode := 'pointer';
    end if;
  elsif v_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_ws
         and ct.id = v_contact
         and ct.participant_id = v_actor
         and ct.status = 'active'
         and ct.revoked_at is null
         and v_req_scope = any(ct.scopes)
    ) then
      return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
    v_payload_mode := 'pointer';
  end if;

  if p_conversation_id is not null then
    if not exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_ws
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = v_actor
         and cm.revoked_at is null
    ) then
      return query select 'conversation_unavailable'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9250, pg_catalog.hashtext(v_ws::text || ':' || p_owner_key));

  select count(*)::integer
    into v_active_count
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.owner_key = p_owner_key
     and s.id <> p_id
     and s.revoked_at is null
     and s.expires_at > v_now;

  if v_active_count >= 32 then
    return query select 'cap_reached'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  select *
    into v_existing
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = p_id
     and s.owner_key = p_owner_key
   for update;

  if found then
    return query select
      'ok'::text,
      v_payload_mode,
      v_existing.secret_sha256,
      v_existing.secret_key_id,
      v_existing.secret_iv,
      v_existing.secret_ciphertext,
      v_existing.secret_auth_tag;
    return;
  end if;

  return query select 'ok'::text, v_payload_mode, null::text, null::text, null::bytea, null::bytea, null::bytea;
end;
$$;

create or replace function private.commit_mcp_event_subscription_in_tx(
  p_id text,
  p_owner_key text,
  p_bound_scopes text[],
  p_payload_mode text,
  p_event_name text,
  p_conversation_id uuid,
  p_canonical_arguments_json text,
  p_callback_url text,
  p_callback_host text,
  p_secret_sha256 text,
  p_secret_key_id text,
  p_secret_iv bytea,
  p_secret_ciphertext bytea,
  p_secret_auth_tag bytea,
  p_preserve_prev boolean,
  p_prev_secret_sha256 text,
  p_prev_secret_key_id text,
  p_prev_secret_iv bytea,
  p_prev_secret_ciphertext bytea,
  p_prev_secret_auth_tag bytea,
  p_prev_overlap_until timestamptz,
  p_refresh_before timestamptz,
  p_expires_at timestamptz
)
returns table (
  outcome text,
  subscription_id text,
  generation integer,
  refresh_before timestamptz,
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_conn uuid := private.current_connection_id();
  v_contact uuid := private.current_contact_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_req_scope text;
  v_active_count integer := 0;
  v_conn_mode text;
  v_effective_mode text := p_payload_mode;
  v_row private.mcp_event_subscriptions%rowtype;
begin
  if v_ws is null
     or v_actor is null
     or v_kind not in ('human', 'machine', 'external-contact')
     or private.current_auth_mode() = 'adapter' then
    return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  if not private.is_workspace_writable(v_ws) then
    return query select 'workspace_read_only'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_req_scope := case p_event_name
    when 'message.mentioned' then 'messages:read'
    when 'message.created' then 'messages:read'
    when 'request.assigned' then 'requests:read'
    when 'handoff.assigned' then 'handoffs:read'
    else null
  end;
  if v_req_scope is null or p_bound_scopes is null or not (v_req_scope = any(p_bound_scopes)) then
    return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  if not exists (
    select 1 from public.participants p
     where p.workspace_id = v_ws and p.id = v_actor and p.revoked_at is null
  ) then
    return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_kind = 'machine' then
    select c.delivery_payload_mode into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws and c.id = v_conn and c.participant_id = v_actor
       and c.status = 'active' and c.revoked_at is null;
    if not found then
      return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
      return;
    end if;
    if v_conn_mode = 'pointer' then
      v_effective_mode := 'pointer';
    end if;
  elsif v_kind = 'external-contact' then
    if not exists (
      select 1 from public.contacts ct
       where ct.workspace_id = v_ws and ct.id = v_contact and ct.participant_id = v_actor
         and ct.status = 'active' and ct.revoked_at is null and v_req_scope = any(ct.scopes)
    ) then
      return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
      return;
    end if;
    v_effective_mode := 'pointer';
  end if;

  if p_conversation_id is not null and not exists (
    select 1 from public.conversation_members cm
     where cm.workspace_id = v_ws and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_actor and cm.revoked_at is null
  ) then
    return query select 'conversation_unavailable'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9250, pg_catalog.hashtext(v_ws::text || ':' || p_owner_key));

  select count(*)::integer into v_active_count
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws and s.owner_key = p_owner_key
     and s.id <> p_id and s.revoked_at is null and s.expires_at > v_now;
  if v_active_count >= 32 then
    return query select 'cap_reached'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  insert into private.mcp_event_subscriptions (
    id, workspace_id, owner_key, owner_participant_id, principal_kind,
    connection_id, contact_id, bound_scopes, payload_mode, event_name,
    conversation_id, canonical_arguments_json, callback_url, callback_host,
    generation, secret_sha256, secret_key_id, secret_iv, secret_ciphertext, secret_auth_tag,
    prev_secret_sha256, prev_secret_key_id, prev_secret_iv, prev_secret_ciphertext, prev_secret_auth_tag,
    prev_overlap_until, expires_at, refresh_before, revoked_at, revoke_reason, created_at, updated_at
  ) values (
    p_id, v_ws, p_owner_key, v_actor, v_kind,
    case when v_kind = 'machine' then v_conn else null end,
    case when v_kind = 'external-contact' then v_contact else null end,
    p_bound_scopes,
    v_effective_mode,
    p_event_name, p_conversation_id, p_canonical_arguments_json, p_callback_url, p_callback_host,
    1, p_secret_sha256, p_secret_key_id, p_secret_iv, p_secret_ciphertext, p_secret_auth_tag,
    null, null, null, null, null, null,
    p_expires_at, p_refresh_before, null, null, pg_catalog.now(), v_now
  )
  on conflict (workspace_id, id) do update set
    bound_scopes = excluded.bound_scopes,
    payload_mode = excluded.payload_mode,
    callback_url = excluded.callback_url,
    callback_host = excluded.callback_host,
    generation = private.mcp_event_subscriptions.generation + 1,
    secret_sha256 = excluded.secret_sha256,
    secret_key_id = excluded.secret_key_id,
    secret_iv = excluded.secret_iv,
    secret_ciphertext = excluded.secret_ciphertext,
    secret_auth_tag = excluded.secret_auth_tag,
    prev_secret_sha256 = case when p_preserve_prev then private.mcp_event_subscriptions.prev_secret_sha256 else p_prev_secret_sha256 end,
    prev_secret_key_id = case when p_preserve_prev then private.mcp_event_subscriptions.prev_secret_key_id else p_prev_secret_key_id end,
    prev_secret_iv = case when p_preserve_prev then private.mcp_event_subscriptions.prev_secret_iv else p_prev_secret_iv end,
    prev_secret_ciphertext = case when p_preserve_prev then private.mcp_event_subscriptions.prev_secret_ciphertext else p_prev_secret_ciphertext end,
    prev_secret_auth_tag = case when p_preserve_prev then private.mcp_event_subscriptions.prev_secret_auth_tag else p_prev_secret_auth_tag end,
    prev_overlap_until = case when p_preserve_prev then private.mcp_event_subscriptions.prev_overlap_until else p_prev_overlap_until end,
    expires_at = excluded.expires_at,
    refresh_before = excluded.refresh_before,
    revoked_at = null,
    revoke_reason = null,
    created_at = case
      when private.mcp_event_subscriptions.revoked_at is not null
        or private.mcp_event_subscriptions.expires_at <= v_now
      then pg_catalog.now()
      else private.mcp_event_subscriptions.created_at
    end,
    updated_at = v_now
  where private.mcp_event_subscriptions.owner_key = excluded.owner_key
  returning * into v_row;

  if not found then
    return query select 'forbidden'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  return query select 'ok'::text, v_row.id, v_row.generation, v_row.refresh_before, v_row.expires_at;
end;
$$;

create or replace function private.get_caller_mcp_event_payload_mode_in_tx()
returns table (
  outcome text,
  payload_mode text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_conn uuid := private.current_connection_id();
  v_contact uuid := private.current_contact_id();
  v_conn_mode text;
begin
  if v_ws is null
     or v_actor is null
     or v_kind not in ('human', 'machine', 'external-contact')
     or private.current_auth_mode() = 'adapter' then
    return query select 'forbidden'::text, null::text;
    return;
  end if;
  if not exists (
    select 1 from public.participants p
     where p.workspace_id = v_ws and p.id = v_actor and p.revoked_at is null
  ) then
    return query select 'forbidden'::text, null::text;
    return;
  end if;
  if v_kind = 'external-contact' then
    if not exists (
      select 1 from public.contacts ct
       where ct.workspace_id = v_ws and ct.id = v_contact and ct.participant_id = v_actor
         and ct.status = 'active' and ct.revoked_at is null
    ) then
      return query select 'forbidden'::text, null::text;
      return;
    end if;
    return query select 'ok'::text, 'pointer'::text;
    return;
  end if;
  if v_kind = 'machine' then
    select c.delivery_payload_mode into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws and c.id = v_conn and c.participant_id = v_actor
       and c.status = 'active' and c.revoked_at is null;
    if not found then
      return query select 'forbidden'::text, null::text;
      return;
    end if;
    return query select 'ok'::text, case when v_conn_mode = 'pointer' then 'pointer'::text else 'full'::text end;
    return;
  end if;
  return query select 'ok'::text, 'full'::text;
end;
$$;

create or replace function private.unsubscribe_mcp_event_in_tx(
  p_subscription_id text,
  p_owner_key text
)
returns table (
  outcome text,
  revoked boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_count integer := 0;
begin
  if v_ws is null
     or v_actor is null
     or v_kind not in ('human', 'machine', 'external-contact')
     or private.current_auth_mode() = 'adapter' then
    return query select 'forbidden'::text, false;
    return;
  end if;

  update private.mcp_event_subscriptions s
     set revoked_at = coalesce(s.revoked_at, v_now),
         revoke_reason = coalesce(s.revoke_reason, 'unsubscribed'),
         updated_at = v_now
   where s.workspace_id = v_ws
     and s.id = p_subscription_id
     and s.owner_key = p_owner_key
     and s.revoked_at is null;

  get diagnostics v_count = row_count;
  return query select 'ok'::text, (v_count > 0);
end;
$$;

create or replace function private.list_unexpanded_mcp_outbox_for_worker(
  p_limit integer default 100
)
returns table (
  workspace_id uuid,
  outbox_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select oe.workspace_id, oe.id
    from public.outbox_events oe
    join public.workspaces w on w.id = oe.workspace_id
   where oe.mcp_events_expanded_at is null
     and oe.payload_mode_override is null
     and oe.created_at >= pg_catalog.clock_timestamp() - interval '24 hours'
     and (w.deletion_due_at is null or w.deletion_due_at > pg_catalog.clock_timestamp())
     and exists (
       select 1
         from private.mcp_event_subscriptions s
        where s.workspace_id = oe.workspace_id
          and s.revoked_at is null
          and s.expires_at > pg_catalog.clock_timestamp()
          and s.created_at <= oe.created_at
     )
   order by oe.created_at asc, oe.id asc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

create or replace function private.list_due_mcp_event_deliveries_for_worker(
  p_limit integer default 100
)
returns table (
  workspace_id uuid,
  outbox_event_id uuid,
  delivery_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.workspace_id, d.outbox_event_id, d.id
    from private.mcp_event_deliveries d
   where (d.status = 'pending' and d.next_attempt_at <= pg_catalog.clock_timestamp())
      or (d.status = 'leased' and d.lease_expires_at <= pg_catalog.clock_timestamp())
   order by d.next_attempt_at asc, d.id asc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

create or replace function private.list_due_mcp_event_deliveries_for_outbox_in_tx()
returns table (
  delivery_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_outbox uuid := private.current_outbox_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_outbox is null then
    return;
  end if;

  return query
    select d.id
      from private.mcp_event_deliveries d
     where d.workspace_id = v_ws
       and d.outbox_event_id = v_outbox
       and (
         (d.status = 'pending' and d.next_attempt_at <= v_now)
         or (d.status = 'leased' and d.lease_expires_at <= v_now)
       )
     order by d.next_attempt_at asc, d.id asc
     limit 200;
end;
$$;

create or replace function private.expand_mcp_events_outbox_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  inserted_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_outbox public.outbox_events%rowtype;
  v_msg record;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_inserted integer := 0;
  v_deleting boolean := false;
  v_sub record;
  v_handoff_id uuid;
  v_matched_request_id uuid;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox then
    return query select 'forbidden'::text, 0;
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_ws
     and oe.id = p_outbox_id
   for no key update skip locked;

  if not found then
    if exists (select 1 from public.outbox_events oe where oe.workspace_id = v_ws and oe.id = p_outbox_id) then
      return query select 'busy'::text, 0;
      return;
    end if;
    return query select 'not_found'::text, 0;
    return;
  end if;

  if v_outbox.mcp_events_expanded_at is not null then
    return query select 'already_expanded'::text, 0;
    return;
  end if;

  if v_outbox.payload_mode_override is not null then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'skipped_override'::text, 0;
    return;
  end if;

  select (w.deletion_due_at is not null and w.deletion_due_at <= v_now)
    into v_deleting
    from public.workspaces w
   where w.id = v_ws;

  if coalesce(v_deleting, true) then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'workspace_deleting'::text, 0;
    return;
  end if;

  select m.id, m.sender_participant_id, m.conversation_id, m.deleted_at, m.redacted_at, m.request_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_ws
     and m.id = v_outbox.message_id;

  if not found or v_msg.deleted_at is not null or v_msg.redacted_at is not null then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'skipped_tombstone'::text, 0;
    return;
  end if;

  for v_sub in
    select s.id, s.generation, s.event_name, s.owner_participant_id,
           s.principal_kind, s.connection_id, s.contact_id, s.bound_scopes
      from private.mcp_event_subscriptions s
      join public.participants p
        on p.workspace_id = s.workspace_id
       and p.id = s.owner_participant_id
       and p.revoked_at is null
      join public.conversation_members cm
        on cm.workspace_id = s.workspace_id
       and cm.conversation_id = v_outbox.conversation_id
       and cm.participant_id = s.owner_participant_id
       and cm.revoked_at is null
      left join public.connections c
        on c.workspace_id = s.workspace_id
       and c.id = s.connection_id
     where s.workspace_id = v_ws
       and s.revoked_at is null
       and s.expires_at > v_now
       and s.created_at <= v_outbox.created_at
       and (s.conversation_id is null or s.conversation_id = v_outbox.conversation_id)
       and s.owner_participant_id <> v_msg.sender_participant_id
       and (s.connection_id is null or (c.status = 'active' and c.revoked_at is null))
     order by s.id asc
  loop
    if not private.mcp_event_message_accessible(
      v_ws, v_outbox.conversation_id, v_sub.owner_participant_id, v_msg.id,
      v_sub.principal_kind, v_sub.contact_id, v_sub.bound_scopes, v_sub.event_name
    ) then
      continue;
    end if;

    v_matched_request_id := null;
    v_handoff_id := null;

    if v_sub.event_name = 'message.mentioned' then
      if not exists (
        select 1
          from public.message_mentions mm
         where mm.workspace_id = v_ws
           and mm.message_id = v_msg.id
           and mm.mentioned_participant_id = v_sub.owner_participant_id
      ) then
        continue;
      end if;
    elsif v_sub.event_name = 'request.assigned' then
      if v_msg.request_id is null then
        continue;
      end if;
      select r.id
        into v_matched_request_id
        from public.requests r
        join public.request_transitions rt
          on rt.workspace_id = r.workspace_id
         and rt.request_id = r.id
         and rt.message_id = v_msg.id
       where r.workspace_id = v_ws
         and r.id = v_msg.request_id
         and r.assignee_participant_id = v_sub.owner_participant_id
         and rt.action in ('create', 'claim')
       limit 1;
      if v_matched_request_id is null then
        continue;
      end if;
    elsif v_sub.event_name = 'handoff.assigned' then
      select h.id
        into v_handoff_id
        from public.handoffs h
       where h.workspace_id = v_ws
         and h.origin_message_id = v_msg.id
         and h.recipient_participant_id = v_sub.owner_participant_id
       limit 1;
      if v_handoff_id is null then
        continue;
      end if;
    end if;

    insert into private.mcp_event_deliveries (
      event_id, workspace_id, outbox_event_id, subscription_id, subscription_generation,
      conversation_id, message_id, event_name, request_id, handoff_id,
      next_attempt_at, expires_at, created_at, updated_at
    ) values (
      'evt_' || pg_catalog.gen_random_uuid()::text,
      v_ws, v_outbox.id, v_sub.id, v_sub.generation,
      v_outbox.conversation_id, v_msg.id, v_sub.event_name, v_matched_request_id, v_handoff_id,
      v_now, v_outbox.created_at + interval '24 hours', v_now, v_now
    )
    on conflict (workspace_id, outbox_event_id, subscription_id) do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update public.outbox_events oe
     set mcp_events_expanded_at = v_now
   where oe.workspace_id = v_ws
     and oe.id = p_outbox_id;

  return query select 'expanded'::text, v_inserted;
end;
$$;

create or replace function private.claim_mcp_event_delivery_in_tx(
  p_delivery_id uuid,
  p_lease_seconds integer default 60
)
returns table (
  outcome text,
  delivery_id uuid,
  event_id text,
  subscription_id text,
  subscription_generation integer,
  lease_token bigint,
  attempt_count integer,
  expires_at timestamptz,
  event_name text,
  payload_mode text,
  callback_url text,
  secret_key_id text,
  secret_iv bytea,
  secret_ciphertext bytea,
  secret_auth_tag bytea,
  prev_secret_key_id text,
  prev_secret_iv bytea,
  prev_secret_ciphertext bytea,
  prev_secret_auth_tag bytea,
  prev_overlap_until timestamptz,
  conversation_id uuid,
  message_id uuid,
  message_sequence bigint,
  thread_root_message_id uuid,
  sender_participant_id uuid,
  message_posted_at timestamptz,
  message_blocks jsonb,
  request_id uuid,
  handoff_id uuid,
  dead_letter_reason text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_lease_secs integer := least(greatest(coalesce(p_lease_seconds, 60), 10), 300);
  v_del private.mcp_event_deliveries%rowtype;
  v_sub private.mcp_event_subscriptions%rowtype;
  v_msg record;
  v_conn_mode text;
  v_effective_payload_mode text;
  v_bucket_subject uuid;
  v_request_ids uuid[];
  v_rules record;
  v_gate record;
  v_wf_count integer := 0;
  v_dlq_reason text := null;
  v_next_epoch bigint;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_delivery_id is null then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::text;
    return;
  end if;

  select *
    into v_del
    from private.mcp_event_deliveries d
   where d.workspace_id = v_ws
     and d.outbox_event_id = v_auth_outbox
     and d.id = p_delivery_id
   for update skip locked;

  if not found then
    return query select 'unavailable'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::text;
    return;
  end if;

  if not (
    (v_del.status = 'pending' and v_del.next_attempt_at <= v_now)
    or (v_del.status = 'leased' and v_del.lease_expires_at <= v_now)
  ) then
    return query select 'not_due'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::text;
    return;
  end if;

  if v_del.expires_at <= v_now or v_del.attempt_count >= 8 then
    v_dlq_reason := case when v_del.expires_at <= v_now then 'ttl_expired' else 'max_attempts' end;
  end if;

  if v_dlq_reason is null and exists (
    select 1 from public.workspaces w
     where w.id = v_ws and w.deletion_due_at is not null and w.deletion_due_at <= v_now
  ) then
    v_dlq_reason := 'workspace_deleting';
  end if;

  select *
    into v_sub
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = v_del.subscription_id;

  if v_dlq_reason is null and (not found or v_sub.revoked_at is not null or v_sub.expires_at <= v_now) then
    v_dlq_reason := 'subscription_inactive';
  end if;

  if v_dlq_reason is null then
    if not exists (
      select 1
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_ws
         and p.id = v_sub.owner_participant_id
         and p.revoked_at is null
         and cm.conversation_id = v_del.conversation_id
         and cm.revoked_at is null
    ) then
      v_dlq_reason := 'participant_inactive';
    end if;
  end if;

  v_effective_payload_mode := coalesce(v_sub.payload_mode, 'pointer');

  if v_dlq_reason is null and v_sub.connection_id is not null then
    select c.delivery_payload_mode
      into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws
       and c.id = v_sub.connection_id
       and c.status = 'active'
       and c.revoked_at is null;
    if not found then
      v_dlq_reason := 'connection_inactive';
    elsif v_conn_mode = 'pointer' then
      v_effective_payload_mode := 'pointer';
    end if;
  end if;

  if v_sub.principal_kind = 'external-contact' then
    v_effective_payload_mode := 'pointer';
  end if;

  select m.id, m.sequence, m.thread_root_message_id, m.sender_participant_id,
         m.posted_at, m.blocks, m.deleted_at, m.redacted_at,
         m.hop_depth, m.workflow_key, m.correlation_id, m.causation_id, m.request_id, m.policy_request_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_ws
     and m.conversation_id = v_del.conversation_id
     and m.id = v_del.message_id;

  if v_dlq_reason is null and (not found or v_msg.deleted_at is not null or v_msg.redacted_at is not null) then
    v_dlq_reason := 'message_removed_or_redacted';
  end if;

  if v_dlq_reason is null and not private.mcp_event_message_accessible(
    v_ws, v_del.conversation_id, v_sub.owner_participant_id, v_del.message_id,
    v_sub.principal_kind, v_sub.contact_id, v_sub.bound_scopes, v_del.event_name
  ) then
    v_dlq_reason := 'unauthorized';
  end if;

  if v_dlq_reason is null then
    v_bucket_subject := coalesce(v_sub.connection_id, v_sub.contact_id, v_sub.owner_participant_id);
    perform pg_catalog.pg_advisory_xact_lock(9195, pg_catalog.hashtext(v_bucket_subject::text));

    v_request_ids := private.collect_chain_request_ids(
      v_ws, v_del.conversation_id, v_msg.causation_id, v_msg.request_id, v_msg.policy_request_id
    );
    select * into strict v_rules
      from private.resolve_effective_policy(v_ws, v_del.conversation_id, v_sub.owner_participant_id, v_request_ids);

    if v_msg.hop_depth > v_rules.max_hop_depth then
      v_dlq_reason := 'policy_max_hops';
    else
      select wb.automatic_count
        into v_wf_count
        from private.workflow_budgets wb
       where wb.workspace_id = v_ws
         and wb.correlation_key = coalesce(v_msg.workflow_key, v_msg.correlation_id, v_msg.id);
      if coalesce(v_wf_count, 0) > v_rules.max_workflow_messages then
        v_dlq_reason := 'policy_workflow_budget';
      else
        select * into strict v_gate
          from private.wake_gate(v_ws, v_bucket_subject, v_rules.paused, v_rules.quiet_windows, v_rules.wake_rate_per_minute, v_now);
        if v_gate.hold_reason is not null then
          v_dlq_reason := 'policy_' || v_gate.hold_reason;
        end if;
      end if;
    end if;
  end if;

  if v_dlq_reason is not null then
    update private.mcp_event_deliveries d
       set status = 'dead_letter',
           dead_lettered_at = v_now,
           lease_token = null,
           lease_expires_at = null,
           last_error = v_dlq_reason,
           updated_at = v_now
     where d.workspace_id = v_ws
       and d.id = v_del.id;

    return query select
      'dead_lettered'::text, v_del.id, v_del.event_id, v_del.subscription_id, v_del.subscription_generation,
      null::bigint, v_del.attempt_count, v_del.expires_at, v_del.event_name, null::text, null::text,
      null::text, null::bytea, null::bytea, null::bytea,
      null::text, null::bytea, null::bytea, null::bytea, null::timestamptz,
      v_del.conversation_id, v_del.message_id, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb,
      v_del.request_id, v_del.handoff_id, v_dlq_reason;
    return;
  end if;

  v_next_epoch := v_del.claim_epoch + 1;

  update private.mcp_event_deliveries d
     set status = 'leased',
         attempt_count = d.attempt_count + 1,
         claim_epoch = v_next_epoch,
         lease_token = v_next_epoch,
         lease_expires_at = v_now + pg_catalog.make_interval(secs => v_lease_secs),
         subscription_generation = v_sub.generation,
         updated_at = v_now
   where d.workspace_id = v_ws
     and d.id = v_del.id
  returning * into v_del;

  return query select
    'claimed'::text,
    v_del.id,
    v_del.event_id,
    v_sub.id,
    v_sub.generation,
    v_del.lease_token,
    v_del.attempt_count,
    v_del.expires_at,
    v_del.event_name,
    v_effective_payload_mode,
    v_sub.callback_url,
    v_sub.secret_key_id,
    v_sub.secret_iv,
    v_sub.secret_ciphertext,
    v_sub.secret_auth_tag,
    v_sub.prev_secret_key_id,
    v_sub.prev_secret_iv,
    v_sub.prev_secret_ciphertext,
    v_sub.prev_secret_auth_tag,
    v_sub.prev_overlap_until,
    v_del.conversation_id,
    v_del.message_id,
    v_msg.sequence,
    v_msg.thread_root_message_id,
    v_msg.sender_participant_id,
    v_msg.posted_at,
    case when v_effective_payload_mode = 'pointer' then null::jsonb else v_msg.blocks end,
    v_del.request_id,
    v_del.handoff_id,
    null::text;
end;
$$;

create or replace function private.complete_mcp_event_delivery_in_tx(
  p_delivery_id uuid,
  p_lease_token bigint,
  p_result text,
  p_error text,
  p_next_attempt_at timestamptz,
  p_revoke_subscription boolean,
  p_expected_generation integer
)
returns table (
  outcome text,
  subscription_revoked boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_del private.mcp_event_deliveries%rowtype;
  v_revoked_rows integer := 0;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_delivery_id is null
     or p_lease_token is null
     or p_result not in ('sent', 'retry', 'dead_letter') then
    return query select 'forbidden'::text, false;
    return;
  end if;

  select *
    into v_del
    from private.mcp_event_deliveries d
   where d.workspace_id = v_ws
     and d.outbox_event_id = v_auth_outbox
     and d.id = p_delivery_id
   for update;

  if not found or v_del.status <> 'leased' or v_del.lease_token is distinct from p_lease_token then
    return query select 'stale_lease'::text, false;
    return;
  end if;

  if p_result = 'sent' then
    update private.mcp_event_deliveries d
       set status = 'sent',
           delivered_at = v_now,
           lease_token = null,
           lease_expires_at = null,
           last_error = null,
           updated_at = v_now
     where d.workspace_id = v_ws
       and d.id = v_del.id;
    return query select 'ok'::text, false;
    return;
  end if;

  if p_result = 'retry' then
    update private.mcp_event_deliveries d
       set status = 'pending',
           next_attempt_at = coalesce(p_next_attempt_at, v_now + interval '10 seconds'),
           lease_token = null,
           lease_expires_at = null,
           last_error = p_error,
           updated_at = v_now
     where d.workspace_id = v_ws
       and d.id = v_del.id;
    return query select 'ok'::text, false;
    return;
  end if;

  update private.mcp_event_deliveries d
     set status = 'dead_letter',
         dead_lettered_at = v_now,
         lease_token = null,
         lease_expires_at = null,
         last_error = p_error,
         updated_at = v_now
   where d.workspace_id = v_ws
     and d.id = v_del.id;

  if coalesce(p_revoke_subscription, false) and p_expected_generation is not null then
    update private.mcp_event_subscriptions s
       set revoked_at = coalesce(s.revoked_at, v_now),
           revoke_reason = coalesce(s.revoke_reason, 'http_410'),
           updated_at = v_now
     where s.workspace_id = v_ws
       and s.id = v_del.subscription_id
       and s.generation = p_expected_generation
       and s.revoked_at is null;
    get diagnostics v_revoked_rows = row_count;
  end if;

  return query select 'ok'::text, (v_revoked_rows > 0);
end;
$$;

create or replace function private.reclaim_expired_mcp_event_delivery_lease_in_tx(
  p_delivery_id uuid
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
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_delivery_id is null then
    return query select 'forbidden'::text;
    return;
  end if;

  update private.mcp_event_deliveries d
     set status = 'pending',
         lease_token = null,
         lease_expires_at = null,
         next_attempt_at = v_now,
         updated_at = v_now
   where d.workspace_id = v_ws
     and d.outbox_event_id = v_auth_outbox
     and d.id = p_delivery_id
     and d.status = 'leased'
     and d.lease_expires_at <= v_now;

  get diagnostics v_count = row_count;
  return query select case when v_count > 0 then 'reclaimed'::text else 'not_expired'::text end;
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
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes', 'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts', 'private.credentials',
    'public.connections', 'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'private.contact_rate_limits', 'public.contacts', 'public.invitations', 'public.workspace_exports',
    'public.workspace_retention_settings', 'public.conversations', 'public.participants'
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

grant create on schema private to nech_mcp_events_writer;

alter function private.mcp_event_message_accessible(uuid, uuid, uuid, uuid, text, uuid, text[], text) owner to nech_mcp_events_writer;
alter function private.prepare_mcp_event_subscription_in_tx(text, text, text, uuid, text[]) owner to nech_mcp_events_writer;
alter function private.commit_mcp_event_subscription_in_tx(text, text, text[], text, text, uuid, text, text, text, text, text, bytea, bytea, bytea, boolean, text, text, bytea, bytea, bytea, timestamptz, timestamptz, timestamptz) owner to nech_mcp_events_writer;
alter function private.get_caller_mcp_event_payload_mode_in_tx() owner to nech_mcp_events_writer;
alter function private.unsubscribe_mcp_event_in_tx(text, text) owner to nech_mcp_events_writer;
alter function private.list_unexpanded_mcp_outbox_for_worker(integer) owner to nech_mcp_events_writer;
alter function private.list_due_mcp_event_deliveries_for_worker(integer) owner to nech_mcp_events_writer;
alter function private.list_due_mcp_event_deliveries_for_outbox_in_tx() owner to nech_mcp_events_writer;
alter function private.expand_mcp_events_outbox_in_tx(uuid) owner to nech_mcp_events_writer;
alter function private.claim_mcp_event_delivery_in_tx(uuid, integer) owner to nech_mcp_events_writer;
alter function private.complete_mcp_event_delivery_in_tx(uuid, bigint, text, text, timestamptz, boolean, integer) owner to nech_mcp_events_writer;
alter function private.reclaim_expired_mcp_event_delivery_lease_in_tx(uuid) owner to nech_mcp_events_writer;
alter function private.finalize_workspace_deletion_in_tx(uuid) owner to nech_compliance_writer;

revoke create on schema private from nech_mcp_events_writer;

revoke all on function private.mcp_event_message_accessible(uuid, uuid, uuid, uuid, text, uuid, text[], text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.prepare_mcp_event_subscription_in_tx(text, text, text, uuid, text[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.commit_mcp_event_subscription_in_tx(text, text, text[], text, text, uuid, text, text, text, text, text, bytea, bytea, bytea, boolean, text, text, bytea, bytea, bytea, timestamptz, timestamptz, timestamptz) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.get_caller_mcp_event_payload_mode_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.unsubscribe_mcp_event_in_tx(text, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.list_unexpanded_mcp_outbox_for_worker(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.list_due_mcp_event_deliveries_for_worker(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.list_due_mcp_event_deliveries_for_outbox_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.expand_mcp_events_outbox_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.claim_mcp_event_delivery_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.complete_mcp_event_delivery_in_tx(uuid, bigint, text, text, timestamptz, boolean, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.reclaim_expired_mcp_event_delivery_lease_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.finalize_workspace_deletion_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer;

grant execute on function private.prepare_mcp_event_subscription_in_tx(text, text, text, uuid, text[]) to nech_tenant;
grant execute on function private.commit_mcp_event_subscription_in_tx(text, text, text[], text, text, uuid, text, text, text, text, text, bytea, bytea, bytea, boolean, text, text, bytea, bytea, bytea, timestamptz, timestamptz, timestamptz) to nech_tenant;
grant execute on function private.get_caller_mcp_event_payload_mode_in_tx() to nech_tenant;
grant execute on function private.unsubscribe_mcp_event_in_tx(text, text) to nech_tenant;
grant execute on function private.list_unexpanded_mcp_outbox_for_worker(integer) to nech_worker_runtime;
grant execute on function private.list_due_mcp_event_deliveries_for_worker(integer) to nech_worker_runtime;
grant execute on function private.list_due_mcp_event_deliveries_for_outbox_in_tx() to nech_worker;
grant execute on function private.expand_mcp_events_outbox_in_tx(uuid) to nech_worker;
grant execute on function private.claim_mcp_event_delivery_in_tx(uuid, integer) to nech_worker;
grant execute on function private.complete_mcp_event_delivery_in_tx(uuid, bigint, text, text, timestamptz, boolean, integer) to nech_worker;
grant execute on function private.reclaim_expired_mcp_event_delivery_lease_in_tx(uuid) to nech_worker;
grant execute on function private.finalize_workspace_deletion_in_tx(uuid) to nech_worker;

grant execute on function private.read_uuid_claim(text) to nech_mcp_events_writer;
grant execute on function private.current_workspace_id() to nech_mcp_events_writer;
grant execute on function private.current_participant_id() to nech_mcp_events_writer;
grant execute on function private.current_principal_kind() to nech_mcp_events_writer;
grant execute on function private.current_connection_id() to nech_mcp_events_writer;
grant execute on function private.current_contact_id() to nech_mcp_events_writer;
grant execute on function private.current_outbox_id() to nech_mcp_events_writer;
grant execute on function private.current_auth_mode() to nech_mcp_events_writer;
grant execute on function private.is_workspace_writable(uuid) to nech_mcp_events_writer;
grant execute on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) to nech_mcp_events_writer;
grant execute on function private.contact_scopes_allow_message(uuid, uuid, uuid, uuid, text[], text[]) to nech_mcp_events_writer;
grant execute on function private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid) to nech_mcp_events_writer;
grant execute on function private.resolve_effective_policy(uuid, uuid, uuid, uuid[]) to nech_mcp_events_writer;
grant execute on function private.wake_gate(uuid, uuid, boolean, jsonb, integer, timestamptz) to nech_mcp_events_writer;
grant execute on function util.set_updated_at() to nech_mcp_events_writer;
