create extension if not exists pgcrypto with schema extensions;
create extension if not exists pgtap with schema extensions;

create schema if not exists private;
create schema if not exists util;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_runtime') then
    create role nech_runtime login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_worker_runtime') then
    create role nech_worker_runtime login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_tenant') then
    create role nech_tenant nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_worker') then
    create role nech_worker nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_audit_reader') then
    create role nech_audit_reader nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_auth_helper') then
    create role nech_auth_helper nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_audit_writer') then
    create role nech_audit_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

grant nech_tenant to nech_runtime with inherit false, set true;
revoke nech_worker from nech_runtime;
revoke nech_audit_reader from nech_runtime;
revoke nech_auth_helper from nech_runtime;
revoke nech_audit_writer from nech_runtime;
grant nech_worker to nech_worker_runtime with inherit false, set true;
revoke nech_tenant from nech_worker_runtime;
revoke nech_audit_reader from nech_worker_runtime;
revoke nech_auth_helper from nech_worker_runtime;
revoke nech_audit_writer from nech_worker_runtime;
grant nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader to postgres with inherit false, set true;
grant nech_auth_helper, nech_audit_writer to postgres with inherit true, set true;

revoke all on schema private from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
revoke all on schema util from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

grant usage on schema public to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
grant usage on schema private to nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
grant usage on schema util to nech_tenant, nech_worker;

create or replace function util.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function util.set_updated_at() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

create or replace function private.read_uuid_claim(claim_name text)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  raw_value text;
begin
  raw_value := nullif(pg_catalog.current_setting(claim_name, true), '');
  if raw_value is null then
    return null;
  end if;
  return raw_value::uuid;
exception
  when invalid_text_representation then
    return null;
end;
$$;

create or replace function private.current_workspace_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.workspace_id')
$$;

create or replace function private.current_participant_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.participant_id')
$$;

create or replace function private.current_user_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.user_id')
$$;

create or replace function private.current_credential_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.credential_id')
$$;

create or replace function private.current_connection_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.connection_id')
$$;

create or replace function private.current_contact_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.contact_id')
$$;

create or replace function private.current_outbox_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.outbox_id')
$$;

create or replace function private.current_principal_kind()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(pg_catalog.current_setting('nech.principal_kind', true), '')
$$;

revoke all on function private.read_uuid_claim(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_workspace_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_participant_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_user_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_credential_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_connection_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_contact_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_outbox_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_principal_kind() from public, anon, authenticated, nech_runtime, nech_worker_runtime;

grant execute on function private.read_uuid_claim(text) to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_workspace_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_participant_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_user_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_credential_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_connection_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_contact_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_outbox_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_principal_kind() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;

create table if not exists public.workspaces (
  id uuid not null default gen_random_uuid(),
  slug text not null,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspaces_pkey primary key (id),
  constraint workspaces_slug_key unique (slug),
  constraint workspaces_slug_check check (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$')
);

create table if not exists public.participants (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  kind text not null,
  role text not null,
  user_id uuid,
  display_name text not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint participants_pkey primary key (id),
  constraint participants_workspace_id_id_key unique (workspace_id, id),
  constraint participants_workspace_id_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint participants_kind_check check (kind in ('human', 'agent', 'service', 'external_contact')),
  constraint participants_role_check check (role in ('owner', 'admin', 'member', 'contact')),
  constraint participants_human_user_check check ((kind = 'human' and user_id is not null) or (kind <> 'human' and user_id is null))
);

create unique index if not exists participants_workspace_human_user_key
  on public.participants (workspace_id, user_id)
  where kind = 'human';

create table if not exists public.connections (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  participant_id uuid not null,
  transport text not null,
  provider text not null,
  status text not null default 'active',
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint connections_pkey primary key (id),
  constraint connections_workspace_id_id_key unique (workspace_id, id),
  constraint connections_workspace_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint connections_transport_check check (transport in ('mcp', 'webhook', 'rest', 'a2a')),
  constraint connections_status_check check (status in ('active', 'revoked'))
);

create table if not exists public.contacts (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  participant_id uuid not null,
  external_identifier text not null,
  scopes text[] not null default '{}',
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contacts_pkey primary key (id),
  constraint contacts_workspace_id_id_key unique (workspace_id, id),
  constraint contacts_workspace_participant_key unique (workspace_id, participant_id),
  constraint contacts_workspace_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade
);

create table if not exists private.credentials (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  participant_id uuid not null,
  connection_id uuid,
  contact_id uuid,
  principal_kind text not null,
  token_hash text not null,
  scopes text[] not null default '{}',
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint credentials_pkey primary key (id),
  constraint credentials_workspace_id_id_key unique (workspace_id, id),
  constraint credentials_token_hash_key unique (token_hash),
  constraint credentials_workspace_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint credentials_workspace_connection_fkey foreign key (workspace_id, connection_id) references public.connections (workspace_id, id) on delete cascade,
  constraint credentials_workspace_contact_fkey foreign key (workspace_id, contact_id) references public.contacts (workspace_id, id) on delete cascade,
  constraint credentials_principal_kind_check check (
    (principal_kind = 'machine' and connection_id is not null and contact_id is null)
    or (principal_kind = 'external-contact' and contact_id is not null and connection_id is null)
  )
);

create table if not exists public.conversations (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  kind text not null,
  last_sequence bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_pkey primary key (id),
  constraint conversations_workspace_id_id_key unique (workspace_id, id),
  constraint conversations_workspace_id_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint conversations_kind_check check (kind in ('public_channel', 'private_channel', 'dm', 'group_dm')),
  constraint conversations_last_sequence_check check (last_sequence >= 0)
);

create table if not exists public.channels (
  conversation_id uuid not null,
  workspace_id uuid not null,
  slug text not null,
  name text not null,
  purpose text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint channels_pkey primary key (conversation_id),
  constraint channels_workspace_slug_key unique (workspace_id, slug),
  constraint channels_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint channels_slug_check check (slug ~ '^[a-z0-9][a-z0-9-]{0,62}$')
);

create table if not exists public.conversation_members (
  workspace_id uuid not null,
  conversation_id uuid not null,
  participant_id uuid not null,
  role text not null default 'member',
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversation_members_pkey primary key (workspace_id, conversation_id, participant_id),
  constraint conversation_members_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint conversation_members_workspace_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint conversation_members_role_check check (role in ('owner', 'member', 'guest'))
);

create table if not exists public.messages (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  sender_participant_id uuid not null,
  sequence bigint not null,
  idempotency_key text not null,
  payload_hash text not null,
  blocks jsonb not null,
  posted_at timestamptz not null default now(),
  constraint messages_pkey primary key (id),
  constraint messages_workspace_id_id_key unique (workspace_id, id),
  constraint messages_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint messages_workspace_conversation_sequence_key unique (workspace_id, conversation_id, sequence),
  constraint messages_workspace_sender_idempotency_key unique (workspace_id, conversation_id, sender_participant_id, idempotency_key),
  constraint messages_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint messages_workspace_sender_fkey foreign key (workspace_id, sender_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint messages_sequence_check check (sequence >= 1)
);

create table if not exists public.inbox_items (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  recipient_participant_id uuid not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  constraint inbox_items_pkey primary key (id),
  constraint inbox_items_workspace_message_recipient_key unique (workspace_id, message_id, recipient_participant_id),
  constraint inbox_items_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint inbox_items_workspace_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint inbox_items_workspace_recipient_fkey foreign key (workspace_id, recipient_participant_id) references public.participants (workspace_id, id) on delete cascade
);

create table if not exists public.outbox_events (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  event_type text not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint outbox_events_pkey primary key (id),
  constraint outbox_events_workspace_id_id_key unique (workspace_id, id),
  constraint outbox_events_workspace_id_message_id_key unique (workspace_id, id, message_id),
  constraint outbox_events_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint outbox_events_workspace_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint outbox_events_status_check check (status in ('pending', 'processing', 'delivered', 'dead_letter')),
  constraint outbox_events_attempts_check check (attempts >= 0)
);

create table if not exists public.deliveries (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  outbox_id uuid not null,
  message_id uuid not null,
  recipient_participant_id uuid not null,
  status text not null default 'queued',
  attempt integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint deliveries_pkey primary key (id),
  constraint deliveries_workspace_outbox_fkey foreign key (workspace_id, outbox_id, message_id) references public.outbox_events (workspace_id, id, message_id) on delete cascade,
  constraint deliveries_workspace_message_fkey foreign key (workspace_id, message_id) references public.messages (workspace_id, id) on delete cascade,
  constraint deliveries_workspace_recipient_fkey foreign key (workspace_id, recipient_participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint deliveries_status_check check (status in ('queued', 'sent', 'failed')),
  constraint deliveries_attempt_check check (attempt >= 1)
);

create table if not exists public.audit_events (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  actor_participant_id uuid not null,
  event_type text not null,
  entity_type text not null,
  entity_id uuid not null,
  metadata jsonb not null default '{}',
  occurred_at timestamptz not null default now(),
  constraint audit_events_pkey primary key (id),
  constraint audit_events_workspace_id_fkey foreign key (workspace_id) references public.workspaces (id) on delete restrict,
  constraint audit_events_workspace_actor_fkey foreign key (workspace_id, actor_participant_id) references public.participants (workspace_id, id) on delete restrict
);

create or replace function private.is_active_principal()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_user_id uuid := private.current_user_id();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
  v_participant_kind text;
  v_participant_user_id uuid;
begin
  if v_workspace_id is null or v_participant_id is null or v_kind is null then
    return false;
  end if;

  select p.kind, p.user_id
    into v_participant_kind, v_participant_user_id
    from public.participants p
    where p.workspace_id = v_workspace_id
      and p.id = v_participant_id
      and p.revoked_at is null;

  if not found then
    return false;
  end if;

  if v_kind = 'human' then
    return v_participant_kind = 'human'
      and v_user_id is not null
      and v_participant_user_id = v_user_id;
  end if;

  if v_kind = 'machine' then
    if v_participant_kind not in ('agent', 'service')
       or v_credential_id is null
       or v_connection_id is null then
      return false;
    end if;
    return exists (
      select 1
        from private.credentials c
        join public.connections conn
          on conn.workspace_id = c.workspace_id
         and conn.id = c.connection_id
         and conn.participant_id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = v_credential_id
         and c.participant_id = v_participant_id
         and c.connection_id = v_connection_id
         and c.principal_kind = 'machine'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and conn.status = 'active'
         and conn.revoked_at is null
    );
  end if;

  if v_kind = 'external-contact' then
    if v_participant_kind <> 'external_contact' or v_contact_id is null or v_credential_id is null then
      return false;
    end if;
    return exists (
      select 1
        from public.contacts ct
        join private.credentials c
          on c.workspace_id = ct.workspace_id
         and c.contact_id = ct.id
         and c.participant_id = ct.participant_id
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.participant_id = v_participant_id
         and ct.revoked_at is null
         and c.id = v_credential_id
         and c.principal_kind = 'external-contact'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    );
  end if;

  return false;
end;
$$;

create or replace function private.has_scope(p_required_scope text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_contact_id uuid := private.current_contact_id();
begin
  if p_required_scope is null or not private.is_active_principal() then
    return false;
  end if;

  if v_kind = 'human' then
    return true;
  end if;

  if v_kind = 'machine' then
    return exists (
      select 1
        from private.credentials c
        join public.connections conn
          on conn.workspace_id = c.workspace_id
         and conn.id = c.connection_id
         and conn.participant_id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = v_credential_id
         and c.participant_id = v_participant_id
         and c.connection_id = v_connection_id
         and c.principal_kind = 'machine'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and conn.status = 'active'
         and conn.revoked_at is null
         and p_required_scope = any(c.scopes)
    );
  end if;

  if v_kind = 'external-contact' then
    return exists (
      select 1
        from public.contacts ct
        join private.credentials c
          on c.workspace_id = ct.workspace_id
         and c.contact_id = ct.id
         and c.participant_id = ct.participant_id
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.participant_id = v_participant_id
         and ct.revoked_at is null
         and c.id = v_credential_id
         and c.principal_kind = 'external-contact'
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
         and p_required_scope = any(ct.scopes)
         and p_required_scope = any(c.scopes)
    );
  end if;

  return false;
end;
$$;

create or replace function private.is_active_member_of(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_participant_id is not null
    and private.current_workspace_id() is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_active_principal()
    and (
      p_participant_id is not distinct from private.current_participant_id()
      or exists (
        select 1
          from public.conversation_members self_cm
         where self_cm.workspace_id = p_workspace_id
           and self_cm.conversation_id = p_conversation_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
      )
    )
    and exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = p_participant_id
         and cm.revoked_at is null
         and p.revoked_at is null
    )
$$;

create or replace function private.is_conversation_member(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.is_active_member_of(p_workspace_id, p_conversation_id, private.current_participant_id())
$$;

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
    c.scopes,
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
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    and p.revoked_at is null
    and (c.connection_id is null or (conn.status = 'active' and conn.revoked_at is null))
    and (c.contact_id is null or ct.revoked_at is null)
$$;

create or replace function private.lookup_human_participant(
  p_user_id uuid,
  p_workspace_id uuid
)
returns table (
  workspace_id uuid,
  participant_id uuid,
  user_id uuid,
  role text,
  revoked_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.workspace_id,
    p.id,
    p.user_id,
    p.role,
    p.revoked_at
  from public.participants p
  where p.workspace_id = p_workspace_id
    and p.user_id = p_user_id
    and p.kind = 'human'
    and p.revoked_at is null
$$;

drop function if exists private.lookup_outbox_for_worker(uuid, uuid);
create or replace function private.lookup_outbox_for_worker(
  p_workspace_id uuid,
  p_outbox_id uuid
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
  select
    oe.workspace_id,
    oe.id
  from public.outbox_events oe
  where oe.workspace_id = p_workspace_id
    and oe.id = p_outbox_id
$$;

create or replace function private.lookup_idempotent_message(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_idempotency_key text
)
returns table (
  id uuid,
  conversation_id uuid,
  sequence bigint,
  payload_hash text,
  posted_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    m.id,
    m.conversation_id,
    m.sequence,
    m.payload_hash,
    m.posted_at
  from public.messages m
  where p_workspace_id is not null
    and p_conversation_id is not null
    and p_idempotency_key is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_conversation_member(p_workspace_id, p_conversation_id)
    and private.has_scope('messages:send')
    and m.workspace_id = p_workspace_id
    and m.conversation_id = p_conversation_id
    and m.sender_participant_id = private.current_participant_id()
    and m.idempotency_key = p_idempotency_key
  limit 1
$$;

create or replace function private.lock_active_credential(
  p_workspace_id uuid,
  p_credential_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_credential_id is null
     or private.current_workspace_id() is null
     or private.current_credential_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_credential_id is distinct from private.current_credential_id() then
    return false;
  end if;

  perform 1
    from private.credentials c
    where c.workspace_id = p_workspace_id
      and c.id = p_credential_id
      and c.participant_id = private.current_participant_id()
      and c.revoked_at is null
      and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    for share;

  return found;
end;
$$;

create or replace function private.lock_active_connection(
  p_workspace_id uuid,
  p_connection_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_connection_id is null
     or private.current_workspace_id() is null
     or private.current_connection_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_connection_id is distinct from private.current_connection_id() then
    return false;
  end if;

  perform 1
    from public.connections conn
    where conn.workspace_id = p_workspace_id
      and conn.id = p_connection_id
      and conn.participant_id = private.current_participant_id()
      and conn.status = 'active'
      and conn.revoked_at is null
    for share;

  return found;
end;
$$;

create or replace function private.lock_active_contact(
  p_workspace_id uuid,
  p_contact_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_contact_id is null
     or private.current_workspace_id() is null
     or private.current_contact_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_contact_id is distinct from private.current_contact_id() then
    return false;
  end if;

  perform 1
    from public.contacts ct
    where ct.workspace_id = p_workspace_id
      and ct.id = p_contact_id
      and ct.participant_id = private.current_participant_id()
      and ct.revoked_at is null
    for share;

  return found;
end;
$$;

create or replace function private.lock_active_participant(
  p_workspace_id uuid,
  p_participant_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_participant_id is null
     or private.current_workspace_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_participant_id is distinct from private.current_participant_id() then
    return false;
  end if;

  perform 1
    from public.participants p
    where p.workspace_id = p_workspace_id
      and p.id = p_participant_id
      and p.revoked_at is null
    for share;

  return found;
end;
$$;

create or replace function private.lock_active_membership(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_participant_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_participant_id is null
     or private.current_workspace_id() is null
     or private.current_participant_id() is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or p_participant_id is distinct from private.current_participant_id() then
    return false;
  end if;

  perform 1
    from public.conversation_members cm
    where cm.workspace_id = p_workspace_id
      and cm.conversation_id = p_conversation_id
      and cm.participant_id = p_participant_id
      and cm.revoked_at is null
    for share;

  return found;
end;
$$;

create or replace function private.worker_owns_outbox(
  p_workspace_id uuid,
  p_outbox_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'worker'
    and p_workspace_id = private.current_workspace_id()
    and p_outbox_id = private.current_outbox_id()
    and exists (
      select 1
        from public.outbox_events oe
       where oe.workspace_id = p_workspace_id
         and oe.id = p_outbox_id
    )
$$;

create or replace function private.worker_can_read_message(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_message_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_message_id is not null
    and private.current_principal_kind() = 'worker'
    and private.current_workspace_id() is not null
    and private.current_outbox_id() is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and exists (
      select 1
        from public.outbox_events oe
       where oe.workspace_id = p_workspace_id
         and oe.id = private.current_outbox_id()
         and oe.conversation_id = p_conversation_id
         and oe.message_id = p_message_id
    )
$$;

create or replace function private.prevent_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'audit_events is append-only' using errcode = '42501';
end;
$$;

create or replace function private.record_message_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_events (
    workspace_id,
    actor_participant_id,
    event_type,
    entity_type,
    entity_id,
    metadata
  ) values (
    new.workspace_id,
    new.sender_participant_id,
    'message.appended',
    'message',
    new.id,
    pg_catalog.jsonb_build_object(
      'conversation_id', new.conversation_id,
      'sequence', new.sequence,
      'idempotency_key', new.idempotency_key
    )
  );
  return new;
end;
$$;

grant create on schema private to nech_auth_helper, nech_audit_writer;

alter function private.is_active_principal() owner to nech_auth_helper;
alter function private.has_scope(text) owner to nech_auth_helper;
alter function private.is_active_member_of(uuid, uuid, uuid) owner to nech_auth_helper;
alter function private.is_conversation_member(uuid, uuid) owner to nech_auth_helper;
alter function private.lookup_credential(text) owner to nech_auth_helper;
alter function private.lookup_human_participant(uuid, uuid) owner to nech_auth_helper;
alter function private.lookup_outbox_for_worker(uuid, uuid) owner to nech_auth_helper;
alter function private.lookup_idempotent_message(uuid, uuid, text) owner to nech_auth_helper;
alter function private.lock_active_credential(uuid, uuid) owner to nech_auth_helper;
alter function private.lock_active_connection(uuid, uuid) owner to nech_auth_helper;
alter function private.lock_active_contact(uuid, uuid) owner to nech_auth_helper;
alter function private.lock_active_participant(uuid, uuid) owner to nech_auth_helper;
alter function private.lock_active_membership(uuid, uuid, uuid) owner to nech_auth_helper;
alter function private.worker_owns_outbox(uuid, uuid) owner to nech_auth_helper;
alter function private.worker_can_read_message(uuid, uuid, uuid) owner to nech_auth_helper;
alter function private.prevent_audit_mutation() owner to nech_audit_writer;
alter function private.record_message_audit() owner to nech_audit_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer;

revoke all on function private.is_active_principal() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.has_scope(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.is_active_member_of(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.is_conversation_member(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lookup_credential(text) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lookup_human_participant(uuid, uuid) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lookup_outbox_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lookup_idempotent_message(uuid, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lock_active_credential(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lock_active_connection(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lock_active_contact(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lock_active_participant(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.lock_active_membership(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer;
revoke all on function private.worker_owns_outbox(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_audit_reader, nech_audit_writer;
revoke all on function private.worker_can_read_message(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_audit_reader, nech_audit_writer;
revoke all on function private.prevent_audit_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
revoke all on function private.record_message_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;

grant execute on function private.is_active_principal() to nech_tenant, nech_auth_helper;
grant execute on function private.has_scope(text) to nech_tenant, nech_auth_helper;
grant execute on function private.is_active_member_of(uuid, uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.lookup_credential(text) to nech_runtime;
grant execute on function private.lookup_human_participant(uuid, uuid) to nech_runtime;
grant execute on function private.lookup_outbox_for_worker(uuid, uuid) to nech_worker_runtime;
grant execute on function private.lookup_idempotent_message(uuid, uuid, text) to nech_tenant;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_tenant;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_tenant;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_tenant;
grant execute on function private.lock_active_participant(uuid, uuid) to nech_tenant;
grant execute on function private.lock_active_membership(uuid, uuid, uuid) to nech_tenant;
grant execute on function private.worker_owns_outbox(uuid, uuid) to nech_worker;
grant execute on function private.worker_can_read_message(uuid, uuid, uuid) to nech_worker;

drop trigger if exists workspaces_set_updated_at on public.workspaces;
create trigger workspaces_set_updated_at before update on public.workspaces for each row execute function util.set_updated_at();

drop trigger if exists participants_set_updated_at on public.participants;
create trigger participants_set_updated_at before update on public.participants for each row execute function util.set_updated_at();

drop trigger if exists connections_set_updated_at on public.connections;
create trigger connections_set_updated_at before update on public.connections for each row execute function util.set_updated_at();

drop trigger if exists contacts_set_updated_at on public.contacts;
create trigger contacts_set_updated_at before update on public.contacts for each row execute function util.set_updated_at();

drop trigger if exists credentials_set_updated_at on private.credentials;
create trigger credentials_set_updated_at before update on private.credentials for each row execute function util.set_updated_at();

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at before update on public.conversations for each row execute function util.set_updated_at();

drop trigger if exists channels_set_updated_at on public.channels;
create trigger channels_set_updated_at before update on public.channels for each row execute function util.set_updated_at();

drop trigger if exists conversation_members_set_updated_at on public.conversation_members;
create trigger conversation_members_set_updated_at before update on public.conversation_members for each row execute function util.set_updated_at();

drop trigger if exists outbox_events_set_updated_at on public.outbox_events;
create trigger outbox_events_set_updated_at before update on public.outbox_events for each row execute function util.set_updated_at();

drop trigger if exists deliveries_set_updated_at on public.deliveries;
create trigger deliveries_set_updated_at before update on public.deliveries for each row execute function util.set_updated_at();

drop trigger if exists audit_events_prevent_mutation on public.audit_events;
create trigger audit_events_prevent_mutation before update or delete on public.audit_events for each row execute function private.prevent_audit_mutation();

drop trigger if exists messages_record_audit on public.messages;
create trigger messages_record_audit after insert on public.messages for each row execute function private.record_message_audit();

alter table public.workspaces enable row level security;
alter table public.workspaces force row level security;
alter table public.participants enable row level security;
alter table public.participants force row level security;
alter table public.connections enable row level security;
alter table public.connections force row level security;
alter table public.contacts enable row level security;
alter table public.contacts force row level security;
alter table private.credentials enable row level security;
alter table private.credentials force row level security;
alter table public.conversations enable row level security;
alter table public.conversations force row level security;
alter table public.channels enable row level security;
alter table public.channels force row level security;
alter table public.conversation_members enable row level security;
alter table public.conversation_members force row level security;
alter table public.messages enable row level security;
alter table public.messages force row level security;
alter table public.inbox_items enable row level security;
alter table public.inbox_items force row level security;
alter table public.outbox_events enable row level security;
alter table public.outbox_events force row level security;
alter table public.deliveries enable row level security;
alter table public.deliveries force row level security;
alter table public.audit_events enable row level security;
alter table public.audit_events force row level security;

drop policy if exists workspaces_select_tenant on public.workspaces;
create policy workspaces_select_tenant on public.workspaces
  for select to nech_tenant
  using (id = private.current_workspace_id() and private.is_active_principal());

drop policy if exists participants_select_tenant on public.participants;
create policy participants_select_tenant on public.participants
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal());

drop policy if exists connections_select_tenant on public.connections;
create policy connections_select_tenant on public.connections
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal());

drop policy if exists contacts_select_tenant on public.contacts;
create policy contacts_select_tenant on public.contacts
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal());

drop policy if exists conversations_select_member on public.conversations;
create policy conversations_select_member on public.conversations
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, id));

drop policy if exists conversations_update_sequence_member on public.conversations;
create policy conversations_update_sequence_member on public.conversations
  for update to nech_tenant
  using (private.is_conversation_member(workspace_id, id) and private.has_scope('messages:send'))
  with check (private.is_conversation_member(workspace_id, id) and private.has_scope('messages:send'));

drop policy if exists channels_select_member on public.channels;
create policy channels_select_member on public.channels
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, conversation_id));

drop policy if exists conversation_members_select_member on public.conversation_members;
create policy conversation_members_select_member on public.conversation_members
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, conversation_id));

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, conversation_id) and private.has_scope('messages:read'));

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages
  for insert to nech_tenant
  with check (
    private.is_conversation_member(workspace_id, conversation_id)
    and sender_participant_id = private.current_participant_id()
    and private.has_scope('messages:send')
  );

drop policy if exists messages_select_worker on public.messages;
create policy messages_select_worker on public.messages
  for select to nech_worker
  using (private.worker_can_read_message(workspace_id, conversation_id, id));

drop policy if exists inbox_items_select_recipient on public.inbox_items;
create policy inbox_items_select_recipient on public.inbox_items
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.has_scope('messages:read')
    and recipient_participant_id = private.current_participant_id()
  );

drop policy if exists inbox_items_insert_member on public.inbox_items;
create policy inbox_items_insert_member on public.inbox_items
  for insert to nech_tenant
  with check (
    private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('messages:send')
    and private.is_active_member_of(workspace_id, conversation_id, recipient_participant_id)
  );

drop policy if exists outbox_events_insert_member on public.outbox_events;
create policy outbox_events_insert_member on public.outbox_events
  for insert to nech_tenant
  with check (private.is_conversation_member(workspace_id, conversation_id) and private.has_scope('messages:send'));

drop policy if exists outbox_events_select_worker on public.outbox_events;
create policy outbox_events_select_worker on public.outbox_events
  for select to nech_worker
  using (private.worker_owns_outbox(workspace_id, id));

drop policy if exists outbox_events_update_worker on public.outbox_events;
create policy outbox_events_update_worker on public.outbox_events
  for update to nech_worker
  using (private.worker_owns_outbox(workspace_id, id))
  with check (private.worker_owns_outbox(workspace_id, id));

drop policy if exists deliveries_select_worker on public.deliveries;
create policy deliveries_select_worker on public.deliveries
  for select to nech_worker
  using (private.worker_owns_outbox(workspace_id, outbox_id));

drop policy if exists deliveries_insert_worker on public.deliveries;
create policy deliveries_insert_worker on public.deliveries
  for insert to nech_worker
  with check (private.worker_owns_outbox(workspace_id, outbox_id));

drop policy if exists deliveries_update_worker on public.deliveries;
create policy deliveries_update_worker on public.deliveries
  for update to nech_worker
  using (private.worker_owns_outbox(workspace_id, outbox_id))
  with check (private.worker_owns_outbox(workspace_id, outbox_id));

drop policy if exists audit_events_select_reader on public.audit_events;
create policy audit_events_select_reader on public.audit_events
  for select to nech_audit_reader
  using (
    private.current_principal_kind() = 'audit-reader'
    and workspace_id = private.current_workspace_id()
    and private.current_workspace_id() is not null
  );

drop policy if exists audit_events_insert_writer on public.audit_events;
create policy audit_events_insert_writer on public.audit_events
  for insert to nech_audit_writer
  with check (true);

drop policy if exists credentials_select_auth_helper on private.credentials;
create policy credentials_select_auth_helper on private.credentials
  for select to nech_auth_helper
  using (true);

drop policy if exists credentials_lock_auth_helper on private.credentials;
create policy credentials_lock_auth_helper on private.credentials
  for update to nech_auth_helper
  using (true)
  with check (false);

drop policy if exists participants_select_auth_helper on public.participants;
create policy participants_select_auth_helper on public.participants
  for select to nech_auth_helper
  using (true);

drop policy if exists participants_lock_auth_helper on public.participants;
create policy participants_lock_auth_helper on public.participants
  for update to nech_auth_helper
  using (true)
  with check (false);

drop policy if exists connections_select_auth_helper on public.connections;
create policy connections_select_auth_helper on public.connections
  for select to nech_auth_helper
  using (true);

drop policy if exists connections_lock_auth_helper on public.connections;
create policy connections_lock_auth_helper on public.connections
  for update to nech_auth_helper
  using (true)
  with check (false);

drop policy if exists contacts_select_auth_helper on public.contacts;
create policy contacts_select_auth_helper on public.contacts
  for select to nech_auth_helper
  using (true);

drop policy if exists contacts_lock_auth_helper on public.contacts;
create policy contacts_lock_auth_helper on public.contacts
  for update to nech_auth_helper
  using (true)
  with check (false);

drop policy if exists conversation_members_select_auth_helper on public.conversation_members;
create policy conversation_members_select_auth_helper on public.conversation_members
  for select to nech_auth_helper
  using (true);

drop policy if exists conversation_members_lock_auth_helper on public.conversation_members;
create policy conversation_members_lock_auth_helper on public.conversation_members
  for update to nech_auth_helper
  using (true)
  with check (false);

drop policy if exists outbox_events_select_auth_helper on public.outbox_events;
create policy outbox_events_select_auth_helper on public.outbox_events
  for select to nech_auth_helper
  using (true);

drop policy if exists messages_select_auth_helper on public.messages;
create policy messages_select_auth_helper on public.messages
  for select to nech_auth_helper
  using (true);

revoke all on all tables in schema public from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
revoke all on all tables in schema private from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

grant select on table public.workspaces to nech_tenant;
grant select on table public.participants to nech_tenant;
grant select on table public.connections to nech_tenant;
grant select on table public.contacts to nech_tenant;
grant select on table public.conversations to nech_tenant;
grant update (last_sequence, updated_at) on table public.conversations to nech_tenant;
grant select on table public.channels to nech_tenant;
grant select on table public.conversation_members to nech_tenant;
grant select, insert on table public.messages to nech_tenant;
grant select, insert on table public.inbox_items to nech_tenant;
grant insert on table public.outbox_events to nech_tenant;

grant select on table public.messages to nech_worker;
grant select, update (status, attempts, updated_at) on table public.outbox_events to nech_worker;
grant select, insert, update (status, attempt, updated_at) on table public.deliveries to nech_worker;

grant select on table public.audit_events to nech_audit_reader;
grant insert on table public.audit_events to nech_audit_writer;

grant select, update (revoked_at) on table private.credentials to nech_auth_helper;
grant select, update (revoked_at) on table public.participants to nech_auth_helper;
grant select, update (revoked_at) on table public.connections to nech_auth_helper;
grant select, update (revoked_at) on table public.contacts to nech_auth_helper;
grant select, update (revoked_at) on table public.conversation_members to nech_auth_helper;
grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, posted_at) on table public.messages to nech_auth_helper;
grant select on table public.outbox_events to nech_auth_helper;
