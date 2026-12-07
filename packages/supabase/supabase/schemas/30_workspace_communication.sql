do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_bootstrap_writer') then
    create role nech_bootstrap_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_bootstrap_writer from nech_runtime;
revoke nech_bootstrap_writer from nech_worker_runtime;
grant nech_bootstrap_writer to postgres with inherit true, set true;

grant usage on schema public to nech_bootstrap_writer;
grant usage on schema private to nech_bootstrap_writer;
grant usage on schema util to nech_bootstrap_writer;

alter table public.workspaces
  add column if not exists created_by_user_id uuid,
  add column if not exists creation_idempotency_key text;

create unique index if not exists workspaces_creator_idempotency_key
  on public.workspaces (created_by_user_id, creation_idempotency_key)
  where creation_idempotency_key is not null;

alter table public.conversations
  add column if not exists dm_pair_key text,
  add column if not exists archived_at timestamptz,
  add column if not exists created_by_participant_id uuid;

alter table public.conversations
  add constraint conversations_workspace_creator_fkey
  foreign key (workspace_id, created_by_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict;

do $$
declare
  v_conv record;
  v_members uuid[];
  v_pair_key text;
begin
  for v_conv in
    select id, workspace_id
    from public.conversations
    where kind = 'dm' and dm_pair_key is null
  loop
    select array_agg(cm.participant_id order by cm.participant_id::text asc)
      into v_members
      from public.conversation_members cm
     where cm.workspace_id = v_conv.workspace_id
       and cm.conversation_id = v_conv.id;

    if v_members is null or array_length(v_members, 1) <> 2 then
      raise exception 'legacy dm conversation % has invalid member count for dm_pair_key backfill', v_conv.id
        using errcode = '23514';
    end if;

    v_pair_key := v_members[1]::text || ':' || v_members[2]::text;
    update public.conversations
       set dm_pair_key = v_pair_key
     where id = v_conv.id;
  end loop;
end
$$;

alter table public.conversations
  add constraint conversations_dm_pair_key_check
  check (
    (
      kind = 'dm'
      and dm_pair_key is not null
      and dm_pair_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and split_part(dm_pair_key, ':', 1) < split_part(dm_pair_key, ':', 2)
    )
    or (kind <> 'dm' and dm_pair_key is null)
  );

create unique index if not exists conversations_workspace_dm_pair_key
  on public.conversations (workspace_id, dm_pair_key)
  where kind = 'dm';

alter table public.channels
  add column if not exists instruction_version integer not null default 0;

alter table public.channels
  add constraint channels_instruction_version_check
  check (instruction_version >= 0);

alter table public.channels
  add constraint channels_workspace_conversation_key
  unique (workspace_id, conversation_id);

alter table public.conversation_members
  add column if not exists removal_reason text;

alter table public.conversation_members
  add constraint conversation_members_removal_reason_check
  check (
    (revoked_at is null and removal_reason is null)
    or (
      revoked_at is not null
      and (removal_reason is null or removal_reason in ('voluntary_leave', 'admin_removed'))
    )
  );

create table if not exists public.workspace_invites (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  token_hash text not null,
  role text not null default 'member',
  created_by_participant_id uuid not null,
  redeemed_by_participant_id uuid,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_invites_pkey primary key (id),
  constraint workspace_invites_workspace_id_id_key unique (workspace_id, id),
  constraint workspace_invites_token_hash_key unique (token_hash),
  constraint workspace_invites_workspace_id_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint workspace_invites_creator_fkey foreign key (workspace_id, created_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint workspace_invites_redeemer_fkey foreign key (workspace_id, redeemed_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint workspace_invites_role_check check (role in ('admin', 'member')),
  constraint workspace_invites_redeem_pair_check check (
    (redeemed_at is null and redeemed_by_participant_id is null)
    or (redeemed_at is not null and redeemed_by_participant_id is not null)
  ),
  constraint workspace_invites_expiry_check check (expires_at > created_at)
);

create table if not exists public.channel_instruction_versions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  version integer not null,
  body text not null,
  author_participant_id uuid not null,
  created_at timestamptz not null default now(),
  constraint channel_instruction_versions_pkey primary key (id),
  constraint channel_instruction_versions_workspace_conv_version_key unique (workspace_id, conversation_id, version),
  constraint channel_instruction_versions_channel_fkey foreign key (workspace_id, conversation_id) references public.channels (workspace_id, conversation_id) on delete cascade,
  constraint channel_instruction_versions_author_fkey foreign key (workspace_id, author_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint channel_instruction_versions_version_check check (version >= 1),
  constraint channel_instruction_versions_body_check check (pg_catalog.char_length(pg_catalog.btrim(body)) >= 1 and pg_catalog.char_length(body) <= 16000)
);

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
    and c.revoked_at is null
    and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
    and p.revoked_at is null
    and (c.connection_id is null or (conn.status = 'active' and conn.revoked_at is null))
    and (c.contact_id is null or ct.revoked_at is null)
$$;

create or replace function private.is_workspace_admin()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'human'
    and private.is_active_principal()
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id = private.current_participant_id()
         and p.kind = 'human'
         and p.role in ('owner', 'admin')
         and p.revoked_at is null
    )
$$;

create or replace function private.is_workspace_owner()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() = 'human'
    and private.is_active_principal()
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id = private.current_participant_id()
         and p.kind = 'human'
         and p.role = 'owner'
         and p.revoked_at is null
    )
$$;

create or replace function private.can_issue_workspace_invite_role(p_role text)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select (p_role = 'member' and private.is_workspace_admin())
    or (p_role = 'admin' and private.is_workspace_owner())
$$;

create or replace function private.is_internal_workspace_principal()
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.current_principal_kind() in ('human', 'machine')
    and private.is_active_principal()
    and exists (
      select 1
        from public.participants p
       where p.workspace_id = private.current_workspace_id()
         and p.id = private.current_participant_id()
         and p.kind in ('human', 'agent', 'service')
         and p.revoked_at is null
    )
$$;

create or replace function private.shares_conversation_with(
  p_workspace_id uuid,
  p_target_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_target_participant_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_active_principal()
    and (
      exists (
        select 1
          from public.conversation_members self_cm
          join public.conversation_members other_cm
            on other_cm.workspace_id = self_cm.workspace_id
           and other_cm.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and other_cm.participant_id = p_target_participant_id
           and other_cm.revoked_at is null
      )
      or exists (
        select 1
          from public.conversation_members self_cm
          join public.messages m
            on m.workspace_id = self_cm.workspace_id
           and m.conversation_id = self_cm.conversation_id
         where self_cm.workspace_id = p_workspace_id
           and self_cm.participant_id = private.current_participant_id()
           and self_cm.revoked_at is null
           and m.sender_participant_id = p_target_participant_id
      )
    )
$$;

create or replace function private.can_manage_channel(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_is_channel_owner boolean;
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal()
     or not private.has_scope('channels:write') then
    return false;
  end if;

  select c.kind
    into v_kind
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and c.id = p_conversation_id;

  if not found or v_kind not in ('public_channel', 'private_channel') then
    return false;
  end if;

  select exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = p_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = private.current_participant_id()
       and cm.role = 'owner'
       and cm.revoked_at is null
  ) into v_is_channel_owner;

  if v_is_channel_owner then
    return true;
  end if;

  if v_kind = 'public_channel' and private.is_workspace_admin() then
    return true;
  end if;

  return false;
end;
$$;

create or replace function private.can_join_public_channel(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_revoked_at timestamptz;
  v_removal_reason text;
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal()
     or not private.has_scope('channels:write') then
    return false;
  end if;

  if not exists (
    select 1
      from public.conversations c
     where c.workspace_id = p_workspace_id
       and c.id = p_conversation_id
       and c.kind = 'public_channel'
       and c.archived_at is null
  ) then
    return false;
  end if;

  select cm.revoked_at, cm.removal_reason
    into v_revoked_at, v_removal_reason
    from public.conversation_members cm
   where cm.workspace_id = p_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = private.current_participant_id();

  if found and v_revoked_at is not null and coalesce(v_removal_reason, 'admin_removed') <> 'voluntary_leave' then
    return false;
  end if;

  return true;
end;
$$;

create or replace function private.can_create_conversation(
  p_workspace_id uuid,
  p_kind text,
  p_creator_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and p_creator_participant_id is not distinct from private.current_participant_id()
    and private.is_internal_workspace_principal()
    and (
      (p_kind in ('public_channel', 'private_channel') and private.has_scope('channels:write'))
      or (p_kind in ('dm', 'group_dm') and private.has_scope('conversations:write'))
    )
$$;

create or replace function private.can_create_channel_row(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_internal_workspace_principal()
    and private.has_scope('channels:write')
    and exists (
      select 1
        from public.conversations c
       where c.workspace_id = p_workspace_id
         and c.id = p_conversation_id
         and c.kind in ('public_channel', 'private_channel')
         and c.archived_at is null
         and c.created_by_participant_id = private.current_participant_id()
    )
$$;

create or replace function private.can_insert_conversation_member(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_target_participant_id uuid,
  p_target_role text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_creator uuid;
  v_archived_at timestamptz;
  v_dm_pair_key text;
  v_target_kind text;
  v_caller_id uuid := private.current_participant_id();
  v_member_count integer;
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_target_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal() then
    return false;
  end if;

  select c.kind, c.created_by_participant_id, c.archived_at, c.dm_pair_key
    into v_kind, v_creator, v_archived_at, v_dm_pair_key
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and c.id = p_conversation_id;

  if not found or v_archived_at is not null then
    return false;
  end if;

  select p.kind
    into v_target_kind
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = p_target_participant_id
     and p.revoked_at is null;

  if not found then
    return false;
  end if;

  if v_kind in ('public_channel', 'private_channel') then
    if p_target_participant_id = v_caller_id
       and p_target_role = 'member'
       and private.can_join_public_channel(p_workspace_id, p_conversation_id) then
      return true;
    end if;

    if v_creator = v_caller_id and private.has_scope('channels:write') then
      select count(*)::integer
        into v_member_count
        from public.conversation_members cm
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id;

      if v_member_count = 0 and p_target_participant_id = v_caller_id and p_target_role = 'owner' then
        return true;
      end if;
    end if;

    if private.can_manage_channel(p_workspace_id, p_conversation_id) then
      if v_target_kind = 'external_contact' then
        return p_target_role = 'guest';
      end if;
      return p_target_role in ('owner', 'member');
    end if;

    return false;
  end if;

  if v_kind = 'dm' then
    if not private.has_scope('conversations:write')
       or v_creator is distinct from v_caller_id
       or v_target_kind not in ('human', 'agent', 'service')
       or p_target_role <> 'member' then
      return false;
    end if;

    return v_dm_pair_key is not null
      and (
        p_target_participant_id::text = pg_catalog.split_part(v_dm_pair_key, ':', 1)
        or p_target_participant_id::text = pg_catalog.split_part(v_dm_pair_key, ':', 2)
      );
  end if;

  if v_kind = 'group_dm' then
    if not private.has_scope('conversations:write')
       or v_target_kind not in ('human', 'agent', 'service')
       or p_target_role not in ('owner', 'member') then
      return false;
    end if;

    if private.is_conversation_member(p_workspace_id, p_conversation_id) then
      return p_target_role = 'member';
    end if;

    if v_creator = v_caller_id then
      select count(*)::integer
        into v_member_count
        from public.conversation_members cm
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id;

      if v_member_count = 0 and p_target_participant_id = v_caller_id and p_target_role = 'owner' then
        return true;
      end if;
    end if;

    return false;
  end if;

  return false;
end;
$$;

create or replace function private.can_update_conversation_member(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_target_participant_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_caller_id uuid := private.current_participant_id();
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_target_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal() then
    return false;
  end if;

  select c.kind
    into v_kind
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and c.id = p_conversation_id;

  if not found or v_kind = 'dm' then
    return false;
  end if;

  if v_kind in ('public_channel', 'private_channel') then
    if private.can_manage_channel(p_workspace_id, p_conversation_id) then
      return true;
    end if;
    return p_target_participant_id = v_caller_id and private.has_scope('channels:write');
  end if;

  if v_kind = 'group_dm' then
    if not private.has_scope('conversations:write') then
      return false;
    end if;
    if p_target_participant_id = v_caller_id then
      return private.is_conversation_member(p_workspace_id, p_conversation_id);
    end if;
    return private.is_conversation_member(p_workspace_id, p_conversation_id);
  end if;

  return false;
end;
$$;

create or replace function private.list_discoverable_public_channels()
returns table (
  conversation_id uuid,
  slug text,
  name text,
  purpose text,
  is_member boolean,
  can_join boolean
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    ch.conversation_id,
    ch.slug,
    ch.name,
    ch.purpose,
    (cm.participant_id is not null and cm.revoked_at is null) as is_member,
    (
      cm.participant_id is null
      or (cm.revoked_at is not null and cm.removal_reason = 'voluntary_leave')
    ) as can_join
  from public.channels ch
  join public.conversations c
    on c.workspace_id = ch.workspace_id
   and c.id = ch.conversation_id
  left join public.conversation_members cm
    on cm.workspace_id = ch.workspace_id
   and cm.conversation_id = ch.conversation_id
   and cm.participant_id = private.current_participant_id()
  where private.is_internal_workspace_principal()
    and private.has_scope('messages:read')
    and ch.workspace_id = private.current_workspace_id()
    and c.kind = 'public_channel'
    and c.archived_at is null
  order by ch.slug asc, ch.conversation_id asc
$$;

create or replace function private.preview_workspace_invite(p_token_hash text)
returns table (
  workspace_slug text,
  workspace_name text,
  role text,
  expires_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    w.slug as workspace_slug,
    w.name as workspace_name,
    wi.role as role,
    wi.expires_at as expires_at
  from public.workspace_invites wi
  join public.workspaces w
    on w.id = wi.workspace_id
  join public.participants issuer
    on issuer.workspace_id = wi.workspace_id
   and issuer.id = wi.created_by_participant_id
  where p_token_hash is not null
    and wi.token_hash = p_token_hash
    and wi.redeemed_at is null
    and wi.revoked_at is null
    and wi.expires_at > pg_catalog.clock_timestamp()
    and issuer.kind = 'human'
    and issuer.revoked_at is null
    and (
      (wi.role = 'member' and issuer.role in ('owner', 'admin'))
      or (wi.role = 'admin' and issuer.role = 'owner')
    )
  limit 1
$$;

create or replace function private.prevent_channel_instruction_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'channel_instruction_versions is append-only' using errcode = '42501';
end;
$$;

create or replace function private.record_channel_instruction_audit()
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
    new.author_participant_id,
    'channel_instructions.published',
    'channel_instruction_version',
    new.id,
    pg_catalog.jsonb_build_object(
      'conversation_id', new.conversation_id,
      'version', new.version
    )
  );
  return new;
end;
$$;

create or replace function private.record_workspace_invite_audit()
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
    new.created_by_participant_id,
    'workspace_invite.created',
    'workspace_invite',
    new.id,
    pg_catalog.jsonb_build_object(
      'role', new.role,
      'expires_at', new.expires_at
    )
  );
  return new;
end;
$$;

create or replace function private.record_bootstrap_audit(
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

create or replace function private.is_conversation_open(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
    and p_conversation_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_active_principal()
    and private.is_conversation_member(p_workspace_id, p_conversation_id)
    and exists (
      select 1
        from public.conversations c
       where c.workspace_id = p_workspace_id
         and c.id = p_conversation_id
         and c.archived_at is null
         and (
           c.kind <> 'dm'
           or (
             select count(*)
               from public.conversation_members cm
               join public.participants p
                 on p.workspace_id = cm.workspace_id
                and p.id = cm.participant_id
              where cm.workspace_id = c.workspace_id
                and cm.conversation_id = c.id
                and cm.revoked_at is null
                and p.revoked_at is null
           ) = 2
         )
    )
$$;

create or replace function private.read_conversation_guard_info(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns table (
  kind text,
  archived_at timestamptz,
  channel_slug text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.kind,
    c.archived_at,
    ch.slug as channel_slug
  from public.conversations c
  left join public.channels ch
    on ch.workspace_id = c.workspace_id
   and ch.conversation_id = c.id
  where p_workspace_id is not null
    and p_conversation_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and c.workspace_id = p_workspace_id
    and c.id = p_conversation_id
    and (
      private.is_conversation_member(p_workspace_id, p_conversation_id)
      or (c.kind = 'public_channel' and private.is_internal_workspace_principal())
    )
  limit 1
$$;

create or replace function private.verify_channel_instruction_version_written()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.instruction_version is not distinct from old.instruction_version then
    return null;
  end if;

  if not exists (
    select 1
      from public.channel_instruction_versions civ
     where civ.workspace_id = new.workspace_id
       and civ.conversation_id = new.conversation_id
       and civ.version = new.instruction_version
  ) then
    raise exception 'channels.instruction_version increment requires matching channel_instruction_versions row' using errcode = '23514';
  end if;

  return null;
end;
$$;

create or replace function private.guard_channel_instruction_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_allocated_version integer;
begin
  if current_user <> 'nech_tenant' then
    return new;
  end if;

  select ch.instruction_version
    into v_allocated_version
    from public.conversations c
    join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
   where c.workspace_id = new.workspace_id
     and c.id = new.conversation_id
     and c.kind in ('public_channel', 'private_channel')
     and c.archived_at is null
   for share of c, ch;

  if not found then
    raise exception 'cannot publish instructions to archived or non-channel conversation' using errcode = '42501';
  end if;

  if v_allocated_version < 1 or new.version <> v_allocated_version then
    raise exception 'channel instruction version must match allocated channels.instruction_version' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_conversation_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
begin
  if current_user <> 'nech_tenant' then
    return new;
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.id) info;

  if new.archived_at is distinct from old.archived_at then
    if old.kind not in ('public_channel', 'private_channel')
       or not private.can_manage_channel(old.workspace_id, old.id) then
      raise exception 'unauthorized channel archive mutation' using errcode = '42501';
    end if;

    if v_info.channel_slug = 'general' then
      raise exception 'cannot archive default general channel' using errcode = '42501';
    end if;

    if old.archived_at is not null and new.archived_at is distinct from old.archived_at then
      raise exception 'archived_at cannot be modified after archive' using errcode = '42501';
    end if;
  end if;

  if new.last_sequence is distinct from old.last_sequence then
    if old.archived_at is not null
       or not private.is_conversation_member(old.workspace_id, old.id)
       or not private.has_scope('messages:send') then
      raise exception 'unauthorized conversation sequence mutation' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.guard_channel_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
begin
  if current_user <> 'nech_tenant' then
    return new;
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.conversation_id) info;

  if v_info.archived_at is not null then
    raise exception 'cannot mutate archived channel' using errcode = '42501';
  end if;

  if new.instruction_version is distinct from old.instruction_version then
    if not private.is_workspace_admin()
       or not private.is_conversation_member(old.workspace_id, old.conversation_id)
       or new.instruction_version <> old.instruction_version + 1 then
      raise exception 'unauthorized channel instruction version increment' using errcode = '42501';
    end if;
  end if;

  if new.slug is distinct from old.slug
     or new.name is distinct from old.name
     or new.purpose is distinct from old.purpose then
    if not private.can_manage_channel(old.workspace_id, old.conversation_id) then
      raise exception 'unauthorized channel metadata update' using errcode = '42501';
    end if;
    if old.slug = 'general' and new.slug is distinct from old.slug then
      raise exception 'cannot rename default general channel slug' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.lock_target_participant(
  p_workspace_id uuid,
  p_target_participant_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null
     or p_target_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id()
     or not private.is_internal_workspace_principal() then
    return false;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = p_target_participant_id
     and p.revoked_at is null
   for share;

  return found;
end;
$$;

create or replace function private.read_participant_guard_info(
  p_workspace_id uuid,
  p_participant_id uuid
)
returns table (
  kind text,
  revoked_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    p.kind,
    p.revoked_at
  from public.participants p
  where p_workspace_id is not null
    and p_participant_id is not null
    and p_workspace_id is not distinct from private.current_workspace_id()
    and private.is_internal_workspace_principal()
    and p.workspace_id = p_workspace_id
    and p.id = p_participant_id
  limit 1
$$;

create or replace function private.count_active_channel_owners(
  p_workspace_id uuid,
  p_conversation_id uuid
)
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  select case
    when p_workspace_id is null
      or p_conversation_id is null
      or p_workspace_id is distinct from private.current_workspace_id()
      or not private.is_internal_workspace_principal()
    then 0
    else (
      select count(*)::integer
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = p_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.role = 'owner'
         and cm.revoked_at is null
         and p.revoked_at is null
    )
  end
$$;

create or replace function private.guard_conversation_member_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_info record;
  v_target record;
  v_caller_id uuid := private.current_participant_id();
  v_is_manager boolean;
begin
  if current_user <> 'nech_tenant' then
    return new;
  end if;

  select info.kind, info.archived_at, info.channel_slug
    into v_info
    from private.read_conversation_guard_info(old.workspace_id, old.conversation_id) info;

  if not found or v_info.archived_at is not null or v_info.kind = 'dm' then
    raise exception 'unauthorized conversation member update' using errcode = '42501';
  end if;

  select target.kind, target.revoked_at
    into v_target
    from private.read_participant_guard_info(old.workspace_id, old.participant_id) target;

  if not found then
    raise exception 'target workspace participant not found' using errcode = '42501';
  end if;

  if v_target.kind = 'external_contact' and new.role <> 'guest' then
    raise exception 'external contact role must remain guest' using errcode = '42501';
  end if;

  if old.revoked_at is not null and new.revoked_at is null then
    if v_target.revoked_at is not null then
      raise exception 'cannot reinstate revoked workspace participant' using errcode = '42501';
    end if;
    if v_info.kind = 'group_dm' and v_target.kind not in ('human', 'agent', 'service') then
      raise exception 'external contact cannot join group_dm' using errcode = '42501';
    end if;
  end if;

  if v_info.kind in ('public_channel', 'private_channel') then
    v_is_manager := private.can_manage_channel(old.workspace_id, old.conversation_id);

    if new.role is distinct from old.role and not v_is_manager then
      raise exception 'unauthorized member role update' using errcode = '42501';
    end if;

    if old.role = 'owner'
       and old.revoked_at is null
       and v_target.revoked_at is null
       and (new.revoked_at is not null or new.role <> 'owner')
       and private.count_active_channel_owners(old.workspace_id, old.conversation_id) <= 1 then
      raise exception 'cannot leave or demote sole active channel owner' using errcode = '42501';
    end if;

    if old.revoked_at is not null and new.revoked_at is null then
      if not v_is_manager then
        if old.participant_id is distinct from v_caller_id
           or old.removal_reason is distinct from 'voluntary_leave'
           or not private.can_join_public_channel(old.workspace_id, old.conversation_id) then
          raise exception 'admin-removed member cannot self-rejoin' using errcode = '42501';
        end if;
      end if;
    end if;

    if old.revoked_at is not null and new.revoked_at is not null then
      if not v_is_manager or new.removal_reason is distinct from old.removal_reason then
        raise exception 'cannot mutate revoked conversation membership' using errcode = '42501';
      end if;
    end if;

    if old.revoked_at is null and new.revoked_at is not null then
      if not v_is_manager and (old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave') then
        raise exception 'member can only voluntarily leave self' using errcode = '42501';
      end if;
    end if;

    return new;
  end if;

  if v_info.kind = 'group_dm' then
    if new.role is distinct from old.role then
      raise exception 'group_dm role cannot change' using errcode = '42501';
    end if;
    if old.revoked_at is not null and new.revoked_at is not null then
      raise exception 'cannot mutate revoked group_dm membership' using errcode = '42501';
    end if;
    if old.revoked_at is null and new.revoked_at is not null then
      if old.participant_id is distinct from v_caller_id or new.removal_reason is distinct from 'voluntary_leave' then
        raise exception 'group_dm supports voluntary self-leave only' using errcode = '42501';
      end if;
    end if;
    if old.revoked_at is not null and new.revoked_at is null then
      if old.participant_id = v_caller_id or not private.is_conversation_member(old.workspace_id, old.conversation_id) then
        raise exception 'only active group_dm members can re-add a departed member' using errcode = '42501';
      end if;
    end if;
    return new;
  end if;

  raise exception 'unauthorized conversation member update' using errcode = '42501';
end;
$$;

create or replace function private.create_workspace_for_human(
  p_user_id uuid,
  p_slug text,
  p_name text,
  p_display_name text,
  p_idempotency_key text,
  p_max_owned integer
)
returns table (
  outcome text,
  workspace_id uuid,
  workspace_slug text,
  workspace_name text,
  participant_id uuid,
  default_conversation_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_slug text;
  v_name text;
  v_display_name text;
  v_key text;
  v_max integer := greatest(1, least(coalesce(p_max_owned, 10), 100));
  v_owned_count integer;
  v_ws_id uuid;
  v_existing_ws record;
  v_part_id uuid;
  v_conv_id uuid;
begin
  if p_user_id is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  v_slug := pg_catalog.lower(pg_catalog.btrim(coalesce(p_slug, '')));
  v_name := pg_catalog.btrim(coalesce(p_name, ''));
  v_display_name := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_key := nullif(pg_catalog.btrim(coalesce(p_idempotency_key, '')), '');

  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,62}$'
     or v_slug in ('new', 'onboarding', 'login', 'logout', 'signup', 'invite', 'invites', 'api', 'admin', 'auth', 'settings', 'health', 'mcp', 'openapi', 'trpc', 'v1', 'w', 'webhooks')
     or pg_catalog.char_length(v_name) < 1
     or pg_catalog.char_length(v_name) > 120
     or pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 120 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('create_ws:' || p_user_id::text));

  if v_key is not null then
    select w.id, w.slug, w.name
      into v_existing_ws
      from public.workspaces w
     where w.created_by_user_id = p_user_id
       and w.creation_idempotency_key = v_key
     limit 1;

    if found then
      if v_existing_ws.slug <> v_slug or v_existing_ws.name <> v_name then
        return query select 'idempotency_conflict'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
        return;
      end if;

      select p.id
        into v_part_id
        from public.participants p
       where p.workspace_id = v_existing_ws.id
         and p.user_id = p_user_id
         and p.kind = 'human'
         and p.revoked_at is null
       limit 1;

      select ch.conversation_id
        into v_conv_id
        from public.channels ch
       where ch.workspace_id = v_existing_ws.id
         and ch.slug = 'general'
       limit 1;

      return query select 'replayed'::text, v_existing_ws.id, v_existing_ws.slug, v_existing_ws.name, v_part_id, v_conv_id;
      return;
    end if;
  end if;

  select count(*)::integer
    into v_owned_count
    from public.participants p
   where p.user_id = p_user_id
     and p.kind = 'human'
     and p.role = 'owner'
     and p.revoked_at is null;

  if v_owned_count >= v_max then
    return query select 'limit_reached'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
    return;
  end if;

  begin
    insert into public.workspaces (slug, name, created_by_user_id, creation_idempotency_key)
    values (v_slug, v_name, p_user_id, v_key)
    returning id into v_ws_id;
  exception
    when unique_violation then
      return query select 'slug_taken'::text, null::uuid, null::text, null::text, null::uuid, null::uuid;
      return;
  end;

  insert into public.participants (workspace_id, kind, role, user_id, display_name)
  values (v_ws_id, 'human', 'owner', p_user_id, v_display_name)
  returning id into v_part_id;

  insert into public.conversations (workspace_id, kind, last_sequence, created_by_participant_id)
  values (v_ws_id, 'public_channel', 0, v_part_id)
  returning id into v_conv_id;

  insert into public.channels (conversation_id, workspace_id, slug, name, purpose)
  values (v_conv_id, v_ws_id, 'general', 'General', 'Workspace-wide announcements and collaboration.');

  insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
  values (v_ws_id, v_conv_id, v_part_id, 'owner');

  perform private.record_bootstrap_audit(
    v_ws_id,
    v_part_id,
    'workspace.created',
    'workspace',
    v_ws_id,
    pg_catalog.jsonb_build_object('slug', v_slug, 'default_conversation_id', v_conv_id)
  );

  return query select 'created'::text, v_ws_id, v_slug, v_name, v_part_id, v_conv_id;
end;
$$;

create or replace function private.redeem_workspace_invite(
  p_user_id uuid,
  p_token_hash text,
  p_display_name text
)
returns table (
  outcome text,
  workspace_id uuid,
  workspace_slug text,
  workspace_name text,
  participant_id uuid,
  role text,
  default_conversation_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_display_name text := pg_catalog.btrim(coalesce(p_display_name, ''));
  v_invite record;
  v_issuer record;
  v_workspace record;
  v_existing record;
  v_part_id uuid;
  v_general_conv_id uuid;
begin
  if p_user_id is null
     or p_token_hash is null
     or pg_catalog.char_length(v_display_name) < 1
     or pg_catalog.char_length(v_display_name) > 120 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select wi.id, wi.workspace_id, wi.role, wi.created_by_participant_id, wi.redeemed_at, wi.revoked_at, wi.expires_at
    into v_invite
    from public.workspace_invites wi
   where wi.token_hash = p_token_hash
   for update;

  if not found
     or v_invite.redeemed_at is not null
     or v_invite.revoked_at is not null
     or v_invite.expires_at <= pg_catalog.clock_timestamp() then
    return query select 'unavailable'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select p.id, p.kind, p.role, p.revoked_at
    into v_issuer
    from public.participants p
   where p.workspace_id = v_invite.workspace_id
     and p.id = v_invite.created_by_participant_id
   for share;

  if not found
     or v_issuer.kind <> 'human'
     or v_issuer.revoked_at is not null
     or not (
       (v_invite.role = 'member' and v_issuer.role in ('owner', 'admin'))
       or (v_invite.role = 'admin' and v_issuer.role = 'owner')
     ) then
    return query select 'unavailable'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('redeem_ws:' || v_invite.workspace_id::text || ':' || p_user_id::text)
  );

  select p.id, p.revoked_at
    into v_existing
    from public.participants p
   where p.workspace_id = v_invite.workspace_id
     and p.user_id = p_user_id
     and p.kind = 'human'
   for share;

  if found then
    if v_existing.revoked_at is null then
      return query select 'already_member'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
      return;
    end if;
    return query select 'revoked_member'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  select w.id, w.slug, w.name
    into v_workspace
    from public.workspaces w
   where w.id = v_invite.workspace_id;

  if not found then
    return query select 'unavailable'::text, null::uuid, null::text, null::text, null::uuid, null::text, null::uuid;
    return;
  end if;

  insert into public.participants (workspace_id, kind, role, user_id, display_name)
  values (v_invite.workspace_id, 'human', v_invite.role, p_user_id, v_display_name)
  returning id into v_part_id;

  select ch.conversation_id
    into v_general_conv_id
    from public.channels ch
    join public.conversations c
      on c.workspace_id = ch.workspace_id
     and c.id = ch.conversation_id
   where ch.workspace_id = v_invite.workspace_id
     and ch.slug = 'general'
     and c.kind = 'public_channel'
     and c.archived_at is null
   limit 1;

  if v_general_conv_id is not null then
    insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (v_invite.workspace_id, v_general_conv_id, v_part_id, 'member')
    on conflict on constraint conversation_members_pkey do nothing;
  end if;

  update public.workspace_invites
     set redeemed_at = now(),
         redeemed_by_participant_id = v_part_id
   where id = v_invite.id;

  perform private.record_bootstrap_audit(
    v_invite.workspace_id,
    v_part_id,
    'workspace_invite.redeemed',
    'workspace_invite',
    v_invite.id,
    pg_catalog.jsonb_build_object('role', v_invite.role, 'issuer_participant_id', v_invite.created_by_participant_id)
  );

  return query select 'redeemed'::text, v_workspace.id, v_workspace.slug, v_workspace.name, v_part_id, v_invite.role, v_general_conv_id;
end;
$$;

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;

alter function private.lookup_credential(text) owner to nech_auth_helper;
alter function private.is_workspace_admin() owner to nech_auth_helper;
alter function private.is_workspace_owner() owner to nech_auth_helper;
alter function private.can_issue_workspace_invite_role(text) owner to nech_auth_helper;
alter function private.is_internal_workspace_principal() owner to nech_auth_helper;
alter function private.shares_conversation_with(uuid, uuid) owner to nech_auth_helper;
alter function private.can_manage_channel(uuid, uuid) owner to nech_auth_helper;
alter function private.can_join_public_channel(uuid, uuid) owner to nech_auth_helper;
alter function private.can_create_conversation(uuid, text, uuid) owner to nech_auth_helper;
alter function private.can_create_channel_row(uuid, uuid) owner to nech_auth_helper;
alter function private.can_insert_conversation_member(uuid, uuid, uuid, text) owner to nech_auth_helper;
alter function private.can_update_conversation_member(uuid, uuid, uuid) owner to nech_auth_helper;
alter function private.list_discoverable_public_channels() owner to nech_auth_helper;
alter function private.preview_workspace_invite(text) owner to nech_auth_helper;
alter function private.is_conversation_open(uuid, uuid) owner to nech_auth_helper;
alter function private.read_conversation_guard_info(uuid, uuid) owner to nech_auth_helper;
alter function private.lock_target_participant(uuid, uuid) owner to nech_auth_helper;
alter function private.read_participant_guard_info(uuid, uuid) owner to nech_auth_helper;
alter function private.count_active_channel_owners(uuid, uuid) owner to nech_auth_helper;

alter function private.prevent_channel_instruction_mutation() owner to nech_audit_writer;
alter function private.record_channel_instruction_audit() owner to nech_audit_writer;
alter function private.record_workspace_invite_audit() owner to nech_audit_writer;
alter function private.record_bootstrap_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;

alter function private.create_workspace_for_human(uuid, text, text, text, text, integer) owner to nech_bootstrap_writer;
alter function private.redeem_workspace_invite(uuid, text, text) owner to nech_bootstrap_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;

revoke all on function private.lookup_credential(text) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.is_workspace_admin() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.is_workspace_owner() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_issue_workspace_invite_role(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.is_internal_workspace_principal() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.shares_conversation_with(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_manage_channel(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_join_public_channel(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_create_conversation(uuid, text, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_create_channel_row(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_insert_conversation_member(uuid, uuid, uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.can_update_conversation_member(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.list_discoverable_public_channels() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.preview_workspace_invite(text) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.is_conversation_open(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.read_conversation_guard_info(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.lock_target_participant(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.read_participant_guard_info(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.count_active_channel_owners(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.verify_channel_instruction_version_written() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.guard_channel_instruction_insert() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.guard_conversation_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.guard_channel_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.guard_conversation_member_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on function private.prevent_channel_instruction_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer;
revoke all on function private.record_channel_instruction_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer;
revoke all on function private.record_workspace_invite_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer;
revoke all on function private.record_bootstrap_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
revoke all on function private.create_workspace_for_human(uuid, text, text, text, text, integer) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
revoke all on function private.redeem_workspace_invite(uuid, text, text) from public, anon, authenticated, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

grant execute on function private.lookup_credential(text) to nech_runtime;
grant execute on function private.is_workspace_admin() to nech_tenant, nech_auth_helper;
grant execute on function private.is_workspace_owner() to nech_tenant, nech_auth_helper;
grant execute on function private.can_issue_workspace_invite_role(text) to nech_tenant, nech_auth_helper;
grant execute on function private.is_internal_workspace_principal() to nech_tenant, nech_auth_helper;
grant execute on function private.shares_conversation_with(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.can_manage_channel(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.can_join_public_channel(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.can_create_conversation(uuid, text, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.can_create_channel_row(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.can_insert_conversation_member(uuid, uuid, uuid, text) to nech_tenant, nech_auth_helper;
grant execute on function private.can_update_conversation_member(uuid, uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.list_discoverable_public_channels() to nech_tenant;
grant execute on function private.is_conversation_open(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.read_conversation_guard_info(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.lock_target_participant(uuid, uuid) to nech_tenant;
grant execute on function private.read_participant_guard_info(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.count_active_channel_owners(uuid, uuid) to nech_tenant, nech_auth_helper;
grant execute on function private.preview_workspace_invite(text) to nech_runtime;
grant execute on function private.record_bootstrap_audit(uuid, uuid, text, text, uuid, jsonb) to nech_bootstrap_writer;
grant execute on function private.create_workspace_for_human(uuid, text, text, text, text, integer) to nech_runtime;
grant execute on function private.redeem_workspace_invite(uuid, text, text) to nech_runtime;

drop trigger if exists workspace_invites_set_updated_at on public.workspace_invites;
create trigger workspace_invites_set_updated_at before update on public.workspace_invites for each row execute function util.set_updated_at();

drop trigger if exists workspace_invites_record_audit on public.workspace_invites;
create trigger workspace_invites_record_audit after insert on public.workspace_invites for each row execute function private.record_workspace_invite_audit();

drop trigger if exists channel_instruction_versions_guard_insert on public.channel_instruction_versions;
create trigger channel_instruction_versions_guard_insert before insert on public.channel_instruction_versions for each row execute function private.guard_channel_instruction_insert();

drop trigger if exists channel_instruction_versions_prevent_mutation on public.channel_instruction_versions;
create trigger channel_instruction_versions_prevent_mutation before update or delete on public.channel_instruction_versions for each row execute function private.prevent_channel_instruction_mutation();

drop trigger if exists channel_instruction_versions_record_audit on public.channel_instruction_versions;
create trigger channel_instruction_versions_record_audit after insert on public.channel_instruction_versions for each row execute function private.record_channel_instruction_audit();

drop trigger if exists conversations_guard_update on public.conversations;
create trigger conversations_guard_update before update on public.conversations for each row execute function private.guard_conversation_update();

drop trigger if exists channels_guard_update on public.channels;
create trigger channels_guard_update before update on public.channels for each row execute function private.guard_channel_update();

drop trigger if exists channels_require_instruction_version_row on public.channels;
create constraint trigger channels_require_instruction_version_row after update of instruction_version on public.channels deferrable initially deferred for each row execute function private.verify_channel_instruction_version_written();

drop trigger if exists conversation_members_guard_update on public.conversation_members;
create trigger conversation_members_guard_update before update on public.conversation_members for each row execute function private.guard_conversation_member_update();

alter table public.workspace_invites enable row level security;
alter table public.workspace_invites force row level security;
alter table public.channel_instruction_versions enable row level security;
alter table public.channel_instruction_versions force row level security;

drop policy if exists messages_insert_member on public.messages;
create policy messages_insert_member on public.messages
  for insert to nech_tenant
  with check (
    private.is_conversation_member(workspace_id, conversation_id)
    and private.is_conversation_open(workspace_id, conversation_id)
    and sender_participant_id = private.current_participant_id()
    and private.has_scope('messages:send')
  );

drop policy if exists participants_select_tenant on public.participants;
create policy participants_select_tenant on public.participants
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and (
      private.current_principal_kind() <> 'external-contact'
      or id = private.current_participant_id()
      or private.shares_conversation_with(workspace_id, id)
    )
  );

drop policy if exists conversations_insert_internal on public.conversations;
create policy conversations_insert_internal on public.conversations
  for insert to nech_tenant
  with check (
    private.can_create_conversation(workspace_id, kind, created_by_participant_id)
    and last_sequence = 0
    and archived_at is null
  );

drop policy if exists conversations_update_archive_manager on public.conversations;
create policy conversations_update_archive_manager on public.conversations
  for update to nech_tenant
  using (
    private.can_manage_channel(workspace_id, id)
    or (
      private.is_conversation_member(workspace_id, id)
      and (private.has_scope('channels:write') or private.has_scope('conversations:write'))
    )
  )
  with check (
    private.can_manage_channel(workspace_id, id)
    or (
      private.is_conversation_member(workspace_id, id)
      and (private.has_scope('channels:write') or private.has_scope('conversations:write'))
    )
  );

drop policy if exists channels_insert_creator on public.channels;
create policy channels_insert_creator on public.channels
  for insert to nech_tenant
  with check (
    private.can_create_channel_row(workspace_id, conversation_id)
    and instruction_version = 0
  );

drop policy if exists channels_update_manager on public.channels;
create policy channels_update_manager on public.channels
  for update to nech_tenant
  using (
    private.can_manage_channel(workspace_id, conversation_id)
    or (private.is_workspace_admin() and private.is_conversation_member(workspace_id, conversation_id))
  )
  with check (
    private.can_manage_channel(workspace_id, conversation_id)
    or (private.is_workspace_admin() and private.is_conversation_member(workspace_id, conversation_id))
  );

drop policy if exists conversation_members_select_self_or_manager on public.conversation_members;
create policy conversation_members_select_self_or_manager on public.conversation_members
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and (
      participant_id = private.current_participant_id()
      or private.can_manage_channel(workspace_id, conversation_id)
    )
  );

drop policy if exists conversation_members_insert_authorized on public.conversation_members;
create policy conversation_members_insert_authorized on public.conversation_members
  for insert to nech_tenant
  with check (
    private.can_insert_conversation_member(workspace_id, conversation_id, participant_id, role)
    and revoked_at is null
    and removal_reason is null
  );

drop policy if exists conversation_members_update_authorized on public.conversation_members;
create policy conversation_members_update_authorized on public.conversation_members
  for update to nech_tenant
  using (private.can_update_conversation_member(workspace_id, conversation_id, participant_id))
  with check (private.can_update_conversation_member(workspace_id, conversation_id, participant_id));

drop policy if exists workspace_invites_select_admin on public.workspace_invites;
create policy workspace_invites_select_admin on public.workspace_invites
  for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_workspace_admin());

drop policy if exists workspace_invites_insert_admin on public.workspace_invites;
create policy workspace_invites_insert_admin on public.workspace_invites
  for insert to nech_tenant
  with check (
    workspace_id = private.current_workspace_id()
    and created_by_participant_id = private.current_participant_id()
    and private.can_issue_workspace_invite_role(role)
    and redeemed_at is null
    and redeemed_by_participant_id is null
    and revoked_at is null
  );

drop policy if exists workspace_invites_update_revoke_admin on public.workspace_invites;
create policy workspace_invites_update_revoke_admin on public.workspace_invites
  for update to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_workspace_admin() and redeemed_at is null and revoked_at is null)
  with check (workspace_id = private.current_workspace_id() and private.is_workspace_admin() and redeemed_at is null and revoked_at is not null);

drop policy if exists channel_instruction_versions_select_member on public.channel_instruction_versions;
create policy channel_instruction_versions_select_member on public.channel_instruction_versions
  for select to nech_tenant
  using (private.is_conversation_member(workspace_id, conversation_id) and private.has_scope('messages:read'));

drop policy if exists channel_instruction_versions_insert_admin on public.channel_instruction_versions;
create policy channel_instruction_versions_insert_admin on public.channel_instruction_versions
  for insert to nech_tenant
  with check (
    private.is_conversation_member(workspace_id, conversation_id)
    and private.is_conversation_open(workspace_id, conversation_id)
    and author_participant_id = private.current_participant_id()
    and private.is_workspace_admin()
  );

drop policy if exists conversations_select_auth_helper on public.conversations;
create policy conversations_select_auth_helper on public.conversations
  for select to nech_auth_helper
  using (true);

drop policy if exists channels_select_auth_helper on public.channels;
create policy channels_select_auth_helper on public.channels
  for select to nech_auth_helper
  using (true);

drop policy if exists workspace_invites_select_auth_helper on public.workspace_invites;
create policy workspace_invites_select_auth_helper on public.workspace_invites
  for select to nech_auth_helper
  using (true);

drop policy if exists workspaces_select_bootstrap_writer on public.workspaces;
create policy workspaces_select_bootstrap_writer on public.workspaces
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists workspaces_insert_bootstrap_writer on public.workspaces;
create policy workspaces_insert_bootstrap_writer on public.workspaces
  for insert to nech_bootstrap_writer
  with check (true);

drop policy if exists participants_select_bootstrap_writer on public.participants;
create policy participants_select_bootstrap_writer on public.participants
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists participants_insert_bootstrap_writer on public.participants;
create policy participants_insert_bootstrap_writer on public.participants
  for insert to nech_bootstrap_writer
  with check (true);

drop policy if exists participants_lock_bootstrap_writer on public.participants;
create policy participants_lock_bootstrap_writer on public.participants
  for update to nech_bootstrap_writer
  using (true)
  with check (false);

drop policy if exists conversations_select_bootstrap_writer on public.conversations;
create policy conversations_select_bootstrap_writer on public.conversations
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists conversations_insert_bootstrap_writer on public.conversations;
create policy conversations_insert_bootstrap_writer on public.conversations
  for insert to nech_bootstrap_writer
  with check (true);

drop policy if exists channels_select_bootstrap_writer on public.channels;
create policy channels_select_bootstrap_writer on public.channels
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists channels_insert_bootstrap_writer on public.channels;
create policy channels_insert_bootstrap_writer on public.channels
  for insert to nech_bootstrap_writer
  with check (true);

drop policy if exists conversation_members_select_bootstrap_writer on public.conversation_members;
create policy conversation_members_select_bootstrap_writer on public.conversation_members
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists conversation_members_insert_bootstrap_writer on public.conversation_members;
create policy conversation_members_insert_bootstrap_writer on public.conversation_members
  for insert to nech_bootstrap_writer
  with check (true);

drop policy if exists workspace_invites_select_bootstrap_writer on public.workspace_invites;
create policy workspace_invites_select_bootstrap_writer on public.workspace_invites
  for select to nech_bootstrap_writer
  using (true);

drop policy if exists workspace_invites_update_bootstrap_writer on public.workspace_invites;
create policy workspace_invites_update_bootstrap_writer on public.workspace_invites
  for update to nech_bootstrap_writer
  using (true)
  with check (true);

revoke all on table public.workspace_invites from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;
revoke all on table public.channel_instruction_versions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer;

grant insert on table public.conversations to nech_tenant;
grant update (archived_at) on table public.conversations to nech_tenant;
grant insert on table public.channels to nech_tenant;
grant update (slug, name, purpose, instruction_version, updated_at) on table public.channels to nech_tenant;
grant insert on table public.conversation_members to nech_tenant;
grant update (role, revoked_at, removal_reason, updated_at) on table public.conversation_members to nech_tenant;

grant select, insert on table public.workspace_invites to nech_tenant;
grant update (revoked_at, updated_at) on table public.workspace_invites to nech_tenant;
grant select, insert on table public.channel_instruction_versions to nech_tenant;

grant select on table public.conversations to nech_auth_helper;
grant select on table public.channels to nech_auth_helper;
grant select on table public.workspace_invites to nech_auth_helper;

grant select, insert on table public.workspaces to nech_bootstrap_writer;
grant select, insert, update (revoked_at) on table public.participants to nech_bootstrap_writer;
grant select, insert on table public.conversations to nech_bootstrap_writer;
grant select, insert on table public.channels to nech_bootstrap_writer;
grant select, insert on table public.conversation_members to nech_bootstrap_writer;
grant select, update (redeemed_at, redeemed_by_participant_id, updated_at) on table public.workspace_invites to nech_bootstrap_writer;
