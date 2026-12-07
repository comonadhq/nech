do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_connection_writer') then
    create role nech_connection_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_connection_writer from nech_runtime;
revoke nech_connection_writer from nech_worker_runtime;
grant nech_connection_writer to postgres with inherit true, set true;

grant usage on schema public to nech_connection_writer;
grant usage on schema private to nech_connection_writer;

alter table public.connections
  add column if not exists destination_url text null;

alter table public.connections
  add column if not exists created_by_participant_id uuid null;

alter table public.connections
  add column if not exists revoked_by_participant_id uuid null;

alter table public.connections
  add column if not exists revoke_reason text null;

alter table public.connections
  add constraint connections_destination_url_check
  check (
    destination_url is null
    or (
      pg_catalog.char_length(destination_url) <= 2048
      and destination_url ~ '^https://'
    )
  );

alter table public.connections
  add constraint connections_revoke_reason_check
  check (
    revoke_reason is null
    or (
      pg_catalog.char_length(pg_catalog.btrim(revoke_reason)) >= 1
      and pg_catalog.char_length(revoke_reason) <= 240
    )
  );

alter table public.connections
  add constraint connections_status_revoked_at_check
  check ((status = 'revoked') = (revoked_at is not null));

alter table public.connections
  add constraint connections_created_by_fkey
  foreign key (workspace_id, created_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

alter table public.connections
  add constraint connections_revoked_by_fkey
  foreign key (workspace_id, revoked_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

alter table private.credentials
  add column if not exists token_prefix text null;

alter table private.credentials
  add column if not exists token_hint text null;

alter table private.credentials
  add column if not exists usage text not null default 'bearer';

alter table private.credentials
  add column if not exists created_by_participant_id uuid null;

alter table private.credentials
  add column if not exists rotated_from_credential_id uuid null;

alter table private.credentials
  add column if not exists rotated_at timestamptz null;

alter table private.credentials
  add column if not exists revoked_by_participant_id uuid null;

alter table private.credentials
  add column if not exists revoke_reason text null;

alter table private.credentials
  add constraint credentials_token_prefix_check
  check (token_prefix is null or token_prefix = 'nech_pat_');

alter table private.credentials
  add constraint credentials_token_hint_check
  check (token_hint is null or token_hint ~ '^[A-Za-z0-9_-]{4}$');

alter table private.credentials
  add constraint credentials_usage_check
  check (usage in ('bearer', 'webhook_binding'));

alter table private.credentials
  add constraint credentials_usage_principal_check
  check (
    usage <> 'webhook_binding'
    or (
      principal_kind = 'machine'
      and scopes = array['messages:send']::text[]
    )
  );

alter table private.credentials
  add constraint credentials_token_hash_format_check
  check (token_hash ~ '^[0-9a-f]{64}$');

alter table private.credentials
  add constraint credentials_revoke_reason_check
  check (
    revoke_reason is null
    or (
      pg_catalog.char_length(pg_catalog.btrim(revoke_reason)) >= 1
      and pg_catalog.char_length(revoke_reason) <= 240
    )
  );

alter table private.credentials
  add constraint credentials_rotated_self_check
  check (rotated_from_credential_id is null or rotated_from_credential_id <> id);

alter table private.credentials
  add constraint credentials_created_by_fkey
  foreign key (workspace_id, created_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

alter table private.credentials
  add constraint credentials_revoked_by_fkey
  foreign key (workspace_id, revoked_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

alter table private.credentials
  add constraint credentials_rotated_from_fkey
  foreign key (workspace_id, rotated_from_credential_id)
  references private.credentials (workspace_id, id)
  on delete no action;

create unique index if not exists credentials_rotated_from_key
  on private.credentials (rotated_from_credential_id)
  where rotated_from_credential_id is not null;

create unique index if not exists credentials_active_webhook_binding_key
  on private.credentials (workspace_id, connection_id)
  where usage = 'webhook_binding' and revoked_at is null;

create index if not exists credentials_workspace_connection_idx
  on private.credentials (workspace_id, connection_id)
  where connection_id is not null;

create table if not exists private.connection_secrets (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  connection_id uuid not null,
  credential_id uuid null,
  purpose text not null,
  version integer not null,
  key_id text not null,
  iv bytea not null,
  ciphertext bytea not null,
  auth_tag bytea not null,
  not_after timestamptz null,
  revoked_at timestamptz null,
  created_by_participant_id uuid null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint connection_secrets_pkey primary key (id),
  constraint connection_secrets_workspace_id_id_key unique (workspace_id, id),
  constraint connection_secrets_version_key unique (workspace_id, connection_id, purpose, version),
  constraint connection_secrets_connection_fkey foreign key (workspace_id, connection_id) references public.connections (workspace_id, id) on delete cascade,
  constraint connection_secrets_credential_fkey foreign key (workspace_id, credential_id) references private.credentials (workspace_id, id) on delete cascade,
  constraint connection_secrets_created_by_fkey foreign key (workspace_id, created_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint connection_secrets_purpose_check check (purpose in ('inbound_verify', 'outbound_sign')),
  constraint connection_secrets_version_check check (version >= 1),
  constraint connection_secrets_key_id_check check (key_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  constraint connection_secrets_iv_check check (pg_catalog.octet_length(iv) = 12),
  constraint connection_secrets_ciphertext_check check (pg_catalog.octet_length(ciphertext) between 16 and 512),
  constraint connection_secrets_auth_tag_check check (pg_catalog.octet_length(auth_tag) = 16),
  constraint connection_secrets_purpose_credential_check check ((purpose = 'inbound_verify') = (credential_id is not null))
);

create unique index if not exists connection_secrets_current_key
  on private.connection_secrets (workspace_id, connection_id, purpose)
  where not_after is null and revoked_at is null;

create unique index if not exists connection_secrets_overlap_key
  on private.connection_secrets (workspace_id, connection_id, purpose)
  where not_after is not null and revoked_at is null;

create or replace function private.lookup_credential(p_token_hash text)
returns table (
  credential_id uuid,
  workspace_id uuid,
  participant_id uuid,
  connection_id uuid,
  contact_id uuid,
  principal_kind text,
  scopes text[],
  revoked_at timestamptz,
  expires_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    c.connection_id,
    c.contact_id,
    c.principal_kind,
    case
      when c.principal_kind = 'external-contact' then
        coalesce(
          array(
            select s
              from pg_catalog.unnest(c.scopes) as s
             where s = any(ct.scopes)
          ),
          '{}'::text[]
        )
      else c.scopes
    end as scopes,
    c.revoked_at,
    c.expires_at
  from private.credentials c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  left join public.connections conn
    on conn.workspace_id = c.workspace_id
   and conn.id = c.connection_id
   and conn.participant_id = c.participant_id
  left join public.contacts ct
    on ct.workspace_id = c.workspace_id
   and ct.id = c.contact_id
   and ct.participant_id = c.participant_id
  where c.token_hash = p_token_hash
    and c.usage = 'bearer'
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    and p.revoked_at is null
    and (c.connection_id is null or (conn.status = 'active' and conn.revoked_at is null))
    and (c.contact_id is null or ct.revoked_at is null)
$$;

create or replace function private.current_credential_expires_at()
returns timestamptz
language sql
volatile
security definer
set search_path = ''
as $$
  select c.expires_at
    from private.credentials c
   where private.current_principal_kind() in ('machine', 'external-contact')
     and c.workspace_id = private.current_workspace_id()
     and c.id = private.current_credential_id()
     and c.usage = 'bearer'
     and c.revoked_at is null
$$;

create or replace function private.list_own_read_cursors()
returns table (
  conversation_id uuid,
  last_read_sequence bigint
)
language sql
volatile
security definer
set search_path = ''
as $$
  select cm.conversation_id, cm.last_read_sequence
    from public.conversation_members cm
   where private.current_workspace_id() is not null
     and private.current_participant_id() is not null
     and private.is_active_principal()
     and private.has_scope('messages:read')
     and cm.workspace_id = private.current_workspace_id()
     and cm.participant_id = private.current_participant_id()
     and cm.revoked_at is null
$$;

create or replace function private.record_connection_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event_type not in (
    'connection.created',
    'connection.destination_updated',
    'connection.revoked',
    'credential.issued',
    'credential.rotated',
    'credential.revoked',
    'connection_secret.set',
    'connection_secret.resealed',
    'connection_secret.revoked'
  ) then
    raise exception 'unsupported connection audit event type %', p_event_type;
  end if;

  insert into public.audit_events (
    workspace_id,
    actor_participant_id,
    event_type,
    entity_type,
    entity_id,
    metadata
  ) values (
    p_workspace_id,
    p_actor_participant_id,
    p_event_type,
    p_entity_type,
    p_entity_id,
    coalesce(p_metadata, '{}'::jsonb)
  );
end;
$$;

create or replace function private.create_connection_in_tx(
  p_participant_id uuid,
  p_display_name text,
  p_participant_kind text,
  p_transport text,
  p_provider text,
  p_destination_url text,
  p_destination_host text
)
returns table (
  outcome text,
  connection_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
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
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_caller_ok boolean;
  v_target_participant public.participants%rowtype;
  v_created_conn public.connections%rowtype;
  v_trimmed_name text := case when p_display_name is null then null else pg_catalog.btrim(p_display_name) end;
  v_trimmed_provider text := case when p_provider is null then null else pg_catalog.lower(pg_catalog.btrim(p_provider)) end;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_transport is null
     or p_transport not in ('mcp', 'webhook', 'rest', 'a2a')
     or v_trimmed_provider is null
     or v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if (p_destination_url is null) <> (p_destination_host is null)
     or (
       p_destination_url is not null
       and (
         pg_catalog.char_length(p_destination_url) > 2048
         or p_destination_url !~ '^https://'
         or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
       )
     ) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is not null
     and (p_display_name is not null or p_participant_kind is not null) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is null then
    if v_trimmed_name is null
       or pg_catalog.char_length(v_trimmed_name) < 1
       or pg_catalog.char_length(v_trimmed_name) > 120
       or p_participant_kind is null
       or p_participant_kind not in ('agent', 'service') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    insert into public.participants (
      workspace_id,
      kind,
      role,
      user_id,
      display_name
    ) values (
      v_workspace_id,
      p_participant_kind,
      'member',
      null,
      v_trimmed_name
    )
    returning * into v_target_participant;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, p_participant_id])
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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_target_participant
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_participant_id
       and p.kind in ('agent', 'service')
       and p.revoked_at is null;

    if v_target_participant.id is null then
      return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;
  end if;

  insert into public.connections (
    workspace_id,
    participant_id,
    transport,
    provider,
    status,
    destination_url,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_target_participant.id,
    p_transport,
    v_trimmed_provider,
    'active',
    p_destination_url,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_created_conn;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.created',
    'connection',
    v_created_conn.id,
    pg_catalog.jsonb_build_object(
      'participantId', v_target_participant.id,
      'participantKind', v_target_participant.kind,
      'transport', v_created_conn.transport,
      'provider', v_created_conn.provider,
      'destinationHost', p_destination_host
    )
  );

  return query
    select
      'ok'::text,
      v_created_conn.id,
      v_target_participant.id,
      v_target_participant.display_name,
      v_target_participant.kind,
      v_created_conn.transport,
      v_created_conn.provider,
      v_created_conn.status,
      v_created_conn.destination_url,
      v_created_conn.created_at;
end;
$$;

create or replace function private.update_connection_destination_in_tx(
  p_connection_id uuid,
  p_destination_url text,
  p_destination_host text
)
returns table (
  outcome text,
  connection_id uuid,
  destination_url text,
  updated_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_ok boolean;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if p_connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if (p_destination_url is null) <> (p_destination_host is null)
     or (
       p_destination_url is not null
       and (
         pg_catalog.char_length(p_destination_url) > 2048
         or p_destination_url !~ '^https://'
         or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
       )
     ) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null or v_conn.status <> 'active' or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  update public.connections c
     set destination_url = p_destination_url
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
  returning * into v_updated;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.destination_updated',
    'connection',
    v_updated.id,
    pg_catalog.jsonb_build_object(
      'destinationHost', p_destination_host,
      'cleared', p_destination_url is null
    )
  );

  return query select 'ok'::text, v_updated.id, v_updated.destination_url, v_updated.updated_at;
end;
$$;

create or replace function private.revoke_connection_in_tx(
  p_connection_id uuid,
  p_reason text
)
returns table (
  outcome text,
  connection_id uuid,
  revoked_at timestamptz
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
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_caller_ok boolean;
  v_conn public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or (v_trimmed_reason is not null and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_conn.status = 'revoked' and v_conn.revoked_at is not null then
    return query select 'ok'::text, v_conn.id, v_conn.revoked_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.connections c
     set status = 'revoked',
         revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_trimmed_reason
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  perform 1
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = p_connection_id
     and s.revoked_at is null
   order by s.id asc
     for no key update;

  update private.connection_secrets s
     set revoked_at = v_now
   where s.workspace_id = v_workspace_id
     and s.connection_id = p_connection_id
     and s.revoked_at is null;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.revoked',
    'connection',
    v_conn.id,
    pg_catalog.jsonb_build_object('reason', v_trimmed_reason)
  );

  return query select 'ok'::text, v_conn.id, v_now;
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
     or pg_catalog.cardinality(p_scopes) > 4
     or (p_expires_at is not null and p_expires_at <= pg_catalog.clock_timestamp()) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or v_scope not in ('messages:send', 'messages:read', 'channels:write', 'conversations:write')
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
  v_predecessor_id uuid;
  v_old private.credentials%rowtype;
  v_pred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_caller_ok boolean;
  v_agent_ok boolean;
  v_has_successor boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_old_expires_at timestamptz;
  v_old_revoked_at timestamptz;
  v_new_expires_at timestamptz;
  v_pred_revoked boolean := false;
  v_new private.credentials%rowtype;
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
    into v_predecessor_id
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_predecessor_id is not null then
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = any(array[p_credential_id, v_predecessor_id])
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

  if v_old.scopes is null or pg_catalog.cardinality(v_old.scopes) < 1 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array v_old.scopes loop
    if v_scope is null
       or v_scope not in ('messages:send', 'messages:read', 'channels:write', 'conversations:write')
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
      'oldCredentialId', v_old.id,
      'newCredentialId', v_new.id,
      'overlapSeconds', p_overlap_seconds,
      'predecessorRevoked', v_pred_revoked,
      'tokenHint', p_token_hint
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

create or replace function private.revoke_credential_in_tx(
  p_credential_id uuid,
  p_reason text
)
returns table (
  outcome text,
  credential_id uuid,
  revoked_at timestamptz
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
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_cred private.credentials%rowtype;
  v_caller_ok boolean;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or (v_trimmed_reason is not null and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_cred
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id
     for no key update;

  if v_cred.id is not null and v_cred.connection_id is not null then
    perform 1
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_cred.connection_id
       for share;
  end if;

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
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_cred.id is null
     or v_cred.principal_kind <> 'machine'
     or v_cred.connection_id is null
     or v_cred.usage <> 'bearer' then
    return query select 'credential_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_cred.revoked_at is not null then
    return query select 'ok'::text, v_cred.id, v_cred.revoked_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.credentials c
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_trimmed_reason
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.revoked',
    'credential',
    v_cred.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_cred.connection_id,
      'reason', v_trimmed_reason
    )
  );

  return query select 'ok'::text, v_cred.id, v_now;
end;
$$;

create or replace function private.set_connection_secret_in_tx(
  p_connection_id uuid,
  p_purpose text,
  p_secret_id uuid,
  p_key_id text,
  p_iv bytea,
  p_ciphertext bytea,
  p_auth_tag bytea,
  p_overlap_seconds integer,
  p_binding_token_hash text
)
returns table (
  outcome text,
  secret_id uuid,
  connection_id uuid,
  purpose text,
  version integer,
  key_id text,
  previous_secret_id uuid,
  previous_not_after timestamptz,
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
  v_binding_cred_id uuid := null;
  v_next_version integer;
  v_current_secret private.connection_secrets%rowtype;
  v_prev_not_after timestamptz := null;
  v_prev_id uuid := null;
  v_inserted private.connection_secrets%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or p_purpose is null
     or p_purpose not in ('inbound_verify', 'outbound_sign')
     or p_secret_id is null
     or p_key_id is null
     or p_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_iv is null
     or pg_catalog.octet_length(p_iv) <> 12
     or p_ciphertext is null
     or pg_catalog.octet_length(p_ciphertext) < 16
     or pg_catalog.octet_length(p_ciphertext) > 512
     or p_auth_tag is null
     or pg_catalog.octet_length(p_auth_tag) <> 16
     or p_overlap_seconds is null
     or p_overlap_seconds < 0
     or p_overlap_seconds > 604800 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_purpose = 'inbound_verify'
     and (p_binding_token_hash is null or p_binding_token_hash !~ '^[0-9a-f]{64}$') then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_purpose = 'outbound_sign' and p_binding_token_hash is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
      return;
    end if;
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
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
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_purpose = 'inbound_verify' then
    select c.id
      into v_binding_cred_id
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.connection_id = v_conn.id
       and c.usage = 'webhook_binding'
       and c.revoked_at is null
       and (c.expires_at is null or c.expires_at > v_now)
     order by c.created_at desc, c.id asc
     limit 1;

    if v_binding_cred_id is null then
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
        'webhook_binding',
        null,
        p_binding_token_hash,
        null,
        array['messages:send']::text[],
        null,
        v_caller_id,
        v_now,
        v_now
      )
      returning id into v_binding_cred_id;
    end if;
  end if;

  perform 1
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
   order by s.id asc
     for no key update;

  select coalesce(max(s.version), 0) + 1
    into v_next_version
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose;

  update private.connection_secrets s
     set revoked_at = v_now
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
     and s.not_after is not null
     and s.revoked_at is null;

  select *
    into v_current_secret
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = p_purpose
     and s.not_after is null
     and s.revoked_at is null;

  if v_current_secret.id is not null then
    v_prev_id := v_current_secret.id;
    if p_overlap_seconds = 0 then
      update private.connection_secrets s
         set revoked_at = v_now
       where s.workspace_id = v_workspace_id
         and s.id = v_current_secret.id;
    else
      v_prev_not_after := v_now + pg_catalog.make_interval(secs => p_overlap_seconds);
      update private.connection_secrets s
         set not_after = v_prev_not_after
       where s.workspace_id = v_workspace_id
         and s.id = v_current_secret.id;
    end if;
  end if;

  insert into private.connection_secrets (
    id,
    workspace_id,
    connection_id,
    credential_id,
    purpose,
    version,
    key_id,
    iv,
    ciphertext,
    auth_tag,
    not_after,
    revoked_at,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    p_secret_id,
    v_workspace_id,
    v_conn.id,
    case when p_purpose = 'inbound_verify' then v_binding_cred_id else null end,
    p_purpose,
    v_next_version,
    p_key_id,
    p_iv,
    p_ciphertext,
    p_auth_tag,
    null,
    null,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_inserted;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection_secret.set',
    'connection_secret',
    v_inserted.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_conn.id,
      'purpose', p_purpose,
      'version', v_inserted.version,
      'keyId', p_key_id,
      'overlapSeconds', p_overlap_seconds
    )
  );

  return query
    select
      'ok'::text,
      v_inserted.id,
      v_inserted.connection_id,
      v_inserted.purpose,
      v_inserted.version,
      v_inserted.key_id,
      v_prev_id,
      v_prev_not_after,
      v_inserted.created_at;
end;
$$;

create or replace function private.revoke_connection_secret_in_tx(
  p_secret_id uuid
)
returns table (
  outcome text,
  secret_id uuid,
  revoked_at timestamptz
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
  v_lookup_conn_id uuid;
  v_lookup_cred_id uuid;
  v_caller_ok boolean;
  v_secret private.connection_secrets%rowtype;
  v_remaining_inbound integer;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_secret_id is null then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select s.connection_id, s.credential_id
    into v_lookup_conn_id, v_lookup_cred_id
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id;

  if v_lookup_cred_id is not null then
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = v_lookup_cred_id
       for no key update;
  end if;

  if v_lookup_conn_id is not null then
    perform 1
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_lookup_conn_id
       for share;
  end if;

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
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_lookup_conn_id is null then
    return query select 'secret_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform 1
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = v_lookup_conn_id
   order by s.id asc
     for no key update;

  select *
    into v_secret
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id;

  if v_secret.id is null then
    return query select 'secret_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_secret.revoked_at is not null then
    return query select 'ok'::text, v_secret.id, v_secret.revoked_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.connection_secrets s
     set revoked_at = v_now
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id;

  if v_secret.purpose = 'inbound_verify' and v_secret.credential_id is not null then
    select count(*)::integer
      into v_remaining_inbound
      from private.connection_secrets s
     where s.workspace_id = v_workspace_id
       and s.connection_id = v_secret.connection_id
       and s.purpose = 'inbound_verify'
       and s.credential_id = v_secret.credential_id
       and s.revoked_at is null
       and (s.not_after is null or s.not_after > v_now);

    if v_remaining_inbound = 0 then
      update private.credentials c
         set revoked_at = v_now,
             revoked_by_participant_id = v_caller_id,
             revoke_reason = 'last_inbound_secret_revoked'
       where c.workspace_id = v_workspace_id
         and c.id = v_secret.credential_id
         and c.revoked_at is null;
    end if;
  end if;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection_secret.revoked',
    'connection_secret',
    v_secret.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_secret.connection_id,
      'purpose', v_secret.purpose,
      'version', v_secret.version
    )
  );

  return query select 'ok'::text, v_secret.id, v_now;
end;
$$;

create or replace function private.read_connection_secret_for_reseal(
  p_secret_id uuid
)
returns table (
  outcome text,
  secret_id uuid,
  workspace_id uuid,
  connection_id uuid,
  purpose text,
  version integer,
  key_id text,
  iv bytea,
  ciphertext bytea,
  auth_tag bytea
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_caller_ok boolean;
  v_secret private.connection_secrets%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if p_secret_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::text, null::bytea, null::bytea, null::bytea;
    return;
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  select *
    into v_secret
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id
     and s.revoked_at is null
     and (s.not_after is null or s.not_after > v_now);

  if v_secret.id is null then
    return query select 'secret_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  return query
    select
      'ok'::text,
      v_secret.id,
      v_secret.workspace_id,
      v_secret.connection_id,
      v_secret.purpose,
      v_secret.version,
      v_secret.key_id,
      v_secret.iv,
      v_secret.ciphertext,
      v_secret.auth_tag;
end;
$$;

create or replace function private.reseal_connection_secret_in_tx(
  p_secret_id uuid,
  p_expected_key_id text,
  p_new_key_id text,
  p_new_iv bytea,
  p_new_ciphertext bytea,
  p_new_auth_tag bytea
)
returns table (
  outcome text,
  secret_id uuid,
  key_id text,
  updated_at timestamptz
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
  v_lookup_conn_id uuid;
  v_caller_ok boolean;
  v_secret private.connection_secrets%rowtype;
  v_updated private.connection_secrets%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if p_secret_id is null
     or p_expected_key_id is null
     or p_expected_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_new_key_id is null
     or p_new_key_id !~ '^[a-z0-9][a-z0-9_-]{0,31}$'
     or p_new_key_id = p_expected_key_id
     or p_new_iv is null
     or pg_catalog.octet_length(p_new_iv) <> 12
     or p_new_ciphertext is null
     or pg_catalog.octet_length(p_new_ciphertext) < 16
     or pg_catalog.octet_length(p_new_ciphertext) > 512
     or p_new_auth_tag is null
     or pg_catalog.octet_length(p_new_auth_tag) <> 16 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select s.connection_id
    into v_lookup_conn_id
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id;

  if v_lookup_conn_id is not null then
    perform 1
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_lookup_conn_id
       for share;
  end if;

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
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  select *
    into v_secret
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id
     for no key update;

  v_now := pg_catalog.clock_timestamp();

  if v_secret.id is null
     or v_secret.revoked_at is not null
     or (v_secret.not_after is not null and v_secret.not_after <= v_now) then
    return query select 'secret_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_secret.key_id <> p_expected_key_id then
    return query select 'conflict'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  update private.connection_secrets s
     set key_id = p_new_key_id,
         iv = p_new_iv,
         ciphertext = p_new_ciphertext,
         auth_tag = p_new_auth_tag
   where s.workspace_id = v_workspace_id
     and s.id = p_secret_id
  returning * into v_updated;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection_secret.resealed',
    'connection_secret',
    v_updated.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_updated.connection_id,
      'fromKeyId', p_expected_key_id,
      'toKeyId', p_new_key_id
    )
  );

  return query select 'ok'::text, v_updated.id, v_updated.key_id, v_updated.updated_at;
end;
$$;

create or replace function private.list_workspace_connections()
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    p.display_name,
    p.kind,
    c.transport,
    c.provider,
    c.status,
    c.destination_url,
    c.revoked_at,
    c.revoke_reason,
    c.created_at,
    c.updated_at,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'inbound_verify'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_inbound_secret_count,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'outbound_sign'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_outbound_secret_count
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and c.workspace_id = private.current_workspace_id()
  order by c.created_at desc, c.id asc
$$;

create or replace function private.get_workspace_connection(
  p_connection_id uuid
)
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    p.display_name,
    p.kind,
    c.transport,
    c.provider,
    c.status,
    c.destination_url,
    c.revoked_at,
    c.revoke_reason,
    c.created_at,
    c.updated_at,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'inbound_verify'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_inbound_secret_count,
    (
      select count(*)::integer
        from private.connection_secrets s
       where s.workspace_id = c.workspace_id
         and s.connection_id = c.id
         and s.purpose = 'outbound_sign'
         and s.revoked_at is null
         and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    ) as active_outbound_secret_count
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and c.workspace_id = private.current_workspace_id()
    and c.id = p_connection_id
$$;

create or replace function private.list_connection_credentials(
  p_connection_id uuid
)
returns table (
  credential_id uuid,
  workspace_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  rotated_from_credential_id uuid,
  rotated_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.connection_id,
    c.participant_id,
    c.token_prefix,
    c.token_hint,
    c.scopes,
    c.rotated_from_credential_id,
    c.rotated_at,
    c.expires_at,
    c.revoked_at,
    c.revoke_reason,
    c.created_at
  from private.credentials c
  where private.current_principal_kind() = 'human'
    and private.is_workspace_admin()
    and c.workspace_id = private.current_workspace_id()
    and c.connection_id = p_connection_id
    and c.usage = 'bearer'
  order by c.created_at desc, c.id asc
$$;

create or replace function private.lookup_webhook_binding(
  p_connection_id uuid,
  p_provider text
)
returns table (
  workspace_id uuid,
  participant_id uuid,
  connection_id uuid,
  provider text,
  credential_id uuid,
  secret_id uuid,
  key_id text,
  iv bytea,
  ciphertext bytea,
  auth_tag bytea
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    conn.workspace_id,
    conn.participant_id,
    conn.id as connection_id,
    conn.provider,
    s.credential_id,
    s.id as secret_id,
    s.key_id,
    s.iv,
    s.ciphertext,
    s.auth_tag
  from public.connections conn
  join public.participants p
    on p.workspace_id = conn.workspace_id
   and p.id = conn.participant_id
  join private.connection_secrets s
    on s.workspace_id = conn.workspace_id
   and s.connection_id = conn.id
   and s.purpose = 'inbound_verify'
  join private.credentials c
    on c.workspace_id = s.workspace_id
   and c.id = s.credential_id
   and c.connection_id = conn.id
   and c.participant_id = conn.participant_id
   and c.usage = 'webhook_binding'
  where conn.id = p_connection_id
    and conn.status = 'active'
    and conn.revoked_at is null
    and p.revoked_at is null
    and (p_provider is null or conn.provider = p_provider)
    and conn.provider in ('chatgpt', 'grok')
    and s.revoked_at is null
    and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
  order by (s.not_after is null) desc, s.version desc, s.id asc
$$;

grant create on schema private to nech_auth_helper, nech_message_writer, nech_audit_writer, nech_connection_writer;

alter function private.lookup_credential(text) owner to nech_auth_helper;
alter function private.current_credential_expires_at() owner to nech_auth_helper;
alter function private.list_own_read_cursors() owner to nech_message_writer;
alter function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.create_connection_in_tx(uuid, text, text, text, text, text, text) owner to nech_connection_writer;
alter function private.update_connection_destination_in_tx(uuid, text, text) owner to nech_connection_writer;
alter function private.revoke_connection_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) owner to nech_connection_writer;
alter function private.rotate_credential_in_tx(uuid, text, text, integer) owner to nech_connection_writer;
alter function private.revoke_credential_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) owner to nech_connection_writer;
alter function private.revoke_connection_secret_in_tx(uuid) owner to nech_connection_writer;
alter function private.read_connection_secret_for_reseal(uuid) owner to nech_connection_writer;
alter function private.reseal_connection_secret_in_tx(uuid, text, text, bytea, bytea, bytea) owner to nech_connection_writer;
alter function private.list_workspace_connections() owner to nech_connection_writer;
alter function private.get_workspace_connection(uuid) owner to nech_connection_writer;
alter function private.list_connection_credentials(uuid) owner to nech_connection_writer;
alter function private.lookup_webhook_binding(uuid, text) owner to nech_connection_writer;

revoke create on schema private from nech_auth_helper, nech_message_writer, nech_audit_writer, nech_connection_writer;

revoke all on function private.current_credential_expires_at() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.list_own_read_cursors() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.create_connection_in_tx(uuid, text, text, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.update_connection_destination_in_tx(uuid, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.revoke_connection_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.rotate_credential_in_tx(uuid, text, text, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.revoke_credential_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.revoke_connection_secret_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.read_connection_secret_for_reseal(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.reseal_connection_secret_in_tx(uuid, text, text, bytea, bytea, bytea) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.list_workspace_connections() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.get_workspace_connection(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.list_connection_credentials(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;
revoke all on function private.lookup_webhook_binding(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer;

grant execute on function private.read_uuid_claim(text) to nech_connection_writer;
grant execute on function private.current_workspace_id() to nech_connection_writer;
grant execute on function private.current_participant_id() to nech_connection_writer;
grant execute on function private.current_user_id() to nech_connection_writer;
grant execute on function private.current_principal_kind() to nech_connection_writer;
grant execute on function private.current_credential_id() to nech_connection_writer;
grant execute on function private.is_active_principal() to nech_connection_writer;
grant execute on function private.has_scope(text) to nech_connection_writer;
grant execute on function private.is_workspace_admin() to nech_connection_writer;
grant execute on function private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb) to nech_connection_writer;

grant execute on function private.current_credential_expires_at() to nech_tenant;
grant execute on function private.list_own_read_cursors() to nech_tenant;
grant execute on function private.create_connection_in_tx(uuid, text, text, text, text, text, text) to nech_tenant;
grant execute on function private.update_connection_destination_in_tx(uuid, text, text) to nech_tenant;
grant execute on function private.revoke_connection_in_tx(uuid, text) to nech_tenant;
grant execute on function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) to nech_tenant;
grant execute on function private.rotate_credential_in_tx(uuid, text, text, integer) to nech_tenant;
grant execute on function private.revoke_credential_in_tx(uuid, text) to nech_tenant;
grant execute on function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) to nech_tenant;
grant execute on function private.revoke_connection_secret_in_tx(uuid) to nech_tenant;
grant execute on function private.read_connection_secret_for_reseal(uuid) to nech_tenant;
grant execute on function private.reseal_connection_secret_in_tx(uuid, text, text, bytea, bytea, bytea) to nech_tenant;
grant execute on function private.list_workspace_connections() to nech_tenant;
grant execute on function private.get_workspace_connection(uuid) to nech_tenant;
grant execute on function private.list_connection_credentials(uuid) to nech_tenant;
grant execute on function private.lookup_webhook_binding(uuid, text) to nech_runtime;

alter table private.connection_secrets enable row level security;
alter table private.connection_secrets force row level security;

drop policy if exists participants_select_connection_writer on public.participants;
create policy participants_select_connection_writer on public.participants
  for select to nech_connection_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists participants_insert_connection_writer on public.participants;
create policy participants_insert_connection_writer on public.participants
  for insert to nech_connection_writer
  with check (
    workspace_id = private.current_workspace_id()
    and (kind = 'agent' or kind = 'service')
    and role = 'member'
    and user_id is null
  );

drop policy if exists participants_update_lock_connection_writer on public.participants;
create policy participants_update_lock_connection_writer on public.participants
  for update to nech_connection_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists connections_select_connection_writer on public.connections;
create policy connections_select_connection_writer on public.connections
  for select to nech_connection_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists connections_insert_connection_writer on public.connections;
create policy connections_insert_connection_writer on public.connections
  for insert to nech_connection_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists connections_update_connection_writer on public.connections;
create policy connections_update_connection_writer on public.connections
  for update to nech_connection_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists credentials_select_connection_writer on private.credentials;
create policy credentials_select_connection_writer on private.credentials
  for select to nech_connection_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists credentials_insert_connection_writer on private.credentials;
create policy credentials_insert_connection_writer on private.credentials
  for insert to nech_connection_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists credentials_update_connection_writer on private.credentials;
create policy credentials_update_connection_writer on private.credentials
  for update to nech_connection_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists connection_secrets_select_connection_writer on private.connection_secrets;
create policy connection_secrets_select_connection_writer on private.connection_secrets
  for select to nech_connection_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists connection_secrets_insert_connection_writer on private.connection_secrets;
create policy connection_secrets_insert_connection_writer on private.connection_secrets
  for insert to nech_connection_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists connection_secrets_update_connection_writer on private.connection_secrets;
create policy connection_secrets_update_connection_writer on private.connection_secrets
  for update to nech_connection_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

revoke all on table private.connection_secrets from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;

grant select, insert, update (revoked_at) on table public.participants to nech_connection_writer;
grant select, insert, update (status, revoked_at, destination_url, revoked_by_participant_id, revoke_reason) on table public.connections to nech_connection_writer;
grant select, insert, update (revoked_at, expires_at, rotated_at, revoked_by_participant_id, revoke_reason) on table private.credentials to nech_connection_writer;
grant select, insert, update (key_id, iv, ciphertext, auth_tag, not_after, revoked_at) on table private.connection_secrets to nech_connection_writer;

revoke select on table public.connections from nech_tenant;
grant select (id, workspace_id, participant_id, transport, provider, status, revoked_at, created_at) on table public.connections to nech_tenant;

revoke select on table public.conversation_members from nech_tenant;
grant select (workspace_id, conversation_id, participant_id, role, revoked_at, removal_reason, created_at) on table public.conversation_members to nech_tenant;

drop trigger if exists connection_secrets_set_updated_at on private.connection_secrets;
create trigger connection_secrets_set_updated_at before update on private.connection_secrets for each row execute function util.set_updated_at();
