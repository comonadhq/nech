grant execute on function private.current_auth_mode() to nech_connect_writer;
grant execute on function private.current_auth_mode() to nech_delivery_writer;
grant select (owner_participant_id) on table public.participants to nech_delivery_writer;
grant select (id, workspace_id, participant_id, transport, provider, status, revoked_at, created_at)
  on table public.connections to nech_oversight_reader;

drop policy if exists connections_oversight_reader_select on public.connections;
create policy connections_oversight_reader_select on public.connections
  for select to nech_oversight_reader
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
  );

alter table private.oauth_authorization_codes
  drop constraint if exists oauth_authorization_codes_redirect_uri_check;
alter table private.oauth_authorization_codes
  add constraint oauth_authorization_codes_redirect_uri_check check (
    pg_catalog.char_length(redirect_uri) between 1 and 2048
    and (
      redirect_uri ~ '^https?://'
      or redirect_uri = 'cursor://anysphere.cursor-mcp/oauth/callback'
    )
  );

create or replace function private.can_member_access_credential_target(
  p_workspace_id uuid,
  p_caller_id uuid,
  p_credential_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_target public.participants%rowtype;
begin
  if p_workspace_id is null
     or p_caller_id is null
     or p_credential_id is null
     or p_workspace_id is distinct from private.current_workspace_id() then
    return 'forbidden';
  end if;

  select *
    into v_cred
    from private.credentials c
   where c.workspace_id = p_workspace_id
     and c.id = p_credential_id;

  if not found then
    return 'not_found';
  end if;

  if v_cred.principal_kind <> 'machine'
     or v_cred.usage <> 'bearer'
     or v_cred.contact_id is not null
     or v_cred.connection_id is null then
    return 'forbidden';
  end if;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = p_workspace_id
     and conn.id = v_cred.connection_id;

  if not found or v_conn.contact_id is not null then
    return 'forbidden';
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = v_conn.participant_id;

  if not found
     or v_target.kind <> 'agent'
     or v_target.owner_participant_id is distinct from p_caller_id
     or v_target.revoked_at is not null then
    return 'forbidden';
  end if;

  if v_cred.token_prefix = 'nech_mcp_' then
    return 'owned_oauth';
  end if;

  return 'owned_non_oauth';
end;
$$;

create or replace function private.enroll_owned_agent_channels_in_tx(
  p_participant_id uuid,
  p_join_general boolean default true,
  p_channel_ids uuid[] default '{}'::uuid[]
)
returns table (
  outcome text,
  enrolled_channel_ids uuid[]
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_is_admin boolean := false;
  v_raw_ids uuid[] := coalesce(p_channel_ids, '{}'::uuid[]);
  v_clean_ids uuid[] := '{}'::uuid[];
  v_conv_id uuid;
  v_general_conv_id uuid := null;
  v_target_conv_ids uuid[] := '{}'::uuid[];
  v_conv record;
  v_channel_slug text;
  v_caller_cm_role text;
  v_caller_cm_found boolean;
  v_is_channel_manager boolean;
  v_target_cm_revoked_at timestamptz;
  v_target_cm_removal_reason text;
  v_target_cm_found boolean;
  v_to_insert uuid[] := '{}'::uuid[];
  v_to_reinstate uuid[] := '{}'::uuid[];
  v_manager_conv_ids uuid[] := '{}'::uuid[];
  v_inserted_conv_id uuid;
  v_enrolled_ids uuid[] := '{}'::uuid[];
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, '{}'::uuid[];
    return;
  end if;

  if p_participant_id is null
     or p_join_general is null
     or pg_catalog.cardinality(v_raw_ids) > 25 then
    return query select 'invalid_input'::text, '{}'::uuid[];
    return;
  end if;

  foreach v_conv_id in array v_raw_ids loop
    if v_conv_id is null then
      return query select 'invalid_input'::text, '{}'::uuid[];
      return;
    end if;
    if not (v_conv_id = any(v_clean_ids)) then
      v_clean_ids := pg_catalog.array_append(v_clean_ids, v_conv_id);
    end if;
  end loop;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(array[v_caller_id, p_participant_id])
   order by p.id asc
     for share;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, '{}'::uuid[];
    return;
  end if;

  v_is_admin := v_caller.role in ('owner', 'admin');

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = p_participant_id;
  v_target_found := found;

  if not v_target_found then
    return query select 'participant_unavailable'::text, '{}'::uuid[];
    return;
  end if;

  if not v_is_admin then
    if v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, '{}'::uuid[];
      return;
    end if;
  else
    if v_target.revoked_at is not null
       or v_target.kind not in ('agent', 'service') then
      return query select 'participant_unavailable'::text, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_join_general then
    select ch.conversation_id
      into v_general_conv_id
      from public.channels ch
      join public.conversations c
        on c.workspace_id = ch.workspace_id
       and c.id = ch.conversation_id
     where ch.workspace_id = v_workspace_id
       and ch.slug = 'general'
       and c.kind = 'public_channel'
     order by ch.conversation_id asc
     limit 1;

    if v_general_conv_id is not null and not (v_general_conv_id = any(v_clean_ids)) then
      v_clean_ids := pg_catalog.array_append(v_clean_ids, v_general_conv_id);
    end if;
  end if;

  if pg_catalog.cardinality(v_clean_ids) = 0 then
    return query select 'ok'::text, '{}'::uuid[];
    return;
  end if;

  select coalesce(pg_catalog.array_agg(u.conv_id order by u.conv_id asc), '{}'::uuid[])
    into v_target_conv_ids
    from pg_catalog.unnest(v_clean_ids) as u(conv_id);

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = any(v_target_conv_ids)
   order by c.id asc
     for share;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_target_conv_ids)
     and cm.participant_id = v_caller_id
   order by cm.conversation_id asc
     for share;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_target_conv_ids)
     and cm.participant_id = p_participant_id
   order by cm.conversation_id asc
     for no key update;

  foreach v_conv_id in array v_target_conv_ids loop
    select c.id, c.kind, c.archived_at
      into v_conv
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_conv_id;

    if not found then
      return query select 'channel_not_found'::text, '{}'::uuid[];
      return;
    end if;

    select cm.role
      into v_caller_cm_role
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null;
    v_caller_cm_found := found;

    if v_conv.kind not in ('public_channel', 'private_channel') then
      if not v_caller_cm_found then
        return query select 'channel_not_found'::text, '{}'::uuid[];
        return;
      end if;
      return query select 'not_a_channel'::text, '{}'::uuid[];
      return;
    end if;

    select ch.slug
      into v_channel_slug
      from public.channels ch
     where ch.workspace_id = v_workspace_id
       and ch.conversation_id = v_conv_id;

    if not found then
      return query select 'channel_not_found'::text, '{}'::uuid[];
      return;
    end if;

    v_is_channel_manager := (v_caller_cm_found and v_caller_cm_role = 'owner')
      or (v_conv.kind = 'public_channel' and v_is_admin);
    if v_is_channel_manager then
      v_manager_conv_ids := pg_catalog.array_append(v_manager_conv_ids, v_conv_id);
    end if;

    if v_conv.kind = 'private_channel' then
      if not v_caller_cm_found then
        return query select 'channel_not_found'::text, '{}'::uuid[];
        return;
      end if;
      if v_caller_cm_role <> 'owner' then
        return query select 'forbidden'::text, '{}'::uuid[];
        return;
      end if;
    end if;

    if not v_is_admin and v_conv.kind = 'public_channel' and v_channel_slug <> 'general' and not v_caller_cm_found then
      return query select 'forbidden'::text, '{}'::uuid[];
      return;
    end if;

    if v_conv.archived_at is not null then
      return query select 'channel_archived'::text, '{}'::uuid[];
      return;
    end if;

    select cm.revoked_at, cm.removal_reason
      into v_target_cm_revoked_at, v_target_cm_removal_reason
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = p_participant_id;
    v_target_cm_found := found;

    if v_target_cm_found and v_target_cm_revoked_at is null then
      continue;
    end if;

    if v_target_cm_found and v_target_cm_revoked_at is not null then
      if coalesce(v_target_cm_removal_reason, 'admin_removed') <> 'voluntary_leave'
         and not v_is_channel_manager then
        return query select 'admin_removed'::text, '{}'::uuid[];
        return;
      end if;
      v_to_reinstate := pg_catalog.array_append(v_to_reinstate, v_conv_id);
    else
      v_to_insert := pg_catalog.array_append(v_to_insert, v_conv_id);
    end if;
  end loop;

  foreach v_conv_id in array v_to_reinstate loop
    update public.conversation_members cm
       set revoked_at = null,
           removal_reason = null,
           updated_at = v_now
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_conv_id
       and cm.participant_id = p_participant_id;
    v_enrolled_ids := pg_catalog.array_append(v_enrolled_ids, v_conv_id);
  end loop;

  foreach v_conv_id in array v_to_insert loop
    v_inserted_conv_id := null;
    insert into public.conversation_members (
      workspace_id,
      conversation_id,
      participant_id,
      role,
      history_mode,
      history_floor_sequence
    ) values (
      v_workspace_id,
      v_conv_id,
      p_participant_id,
      'member',
      'authorised',
      0
    )
    on conflict (workspace_id, conversation_id, participant_id) do nothing
    returning conversation_id into v_inserted_conv_id;

    if v_inserted_conv_id is not null then
      v_enrolled_ids := pg_catalog.array_append(v_enrolled_ids, v_conv_id);
    else
      select cm.revoked_at, cm.removal_reason
        into v_target_cm_revoked_at, v_target_cm_removal_reason
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_conv_id
         and cm.participant_id = p_participant_id
         for no key update;

      if found and v_target_cm_revoked_at is not null then
        if coalesce(v_target_cm_removal_reason, 'admin_removed') <> 'voluntary_leave'
           and not (v_conv_id = any(v_manager_conv_ids)) then
          return query select 'admin_removed'::text, '{}'::uuid[];
          return;
        end if;
        update public.conversation_members cm
           set revoked_at = null,
               removal_reason = null,
               updated_at = v_now
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_conv_id
           and cm.participant_id = p_participant_id;
        v_enrolled_ids := pg_catalog.array_append(v_enrolled_ids, v_conv_id);
      end if;
    end if;
  end loop;

  if pg_catalog.cardinality(v_enrolled_ids) > 0 then
    perform private.record_connect_audit(
      v_workspace_id,
      v_caller_id,
      'participant.channels_enrolled',
      'participant',
      p_participant_id,
      pg_catalog.jsonb_build_object('channelIds', pg_catalog.to_jsonb(v_enrolled_ids))
    );
  end if;

  return query select 'ok'::text, v_enrolled_ids;
end;
$$;

create or replace function private.create_connection_in_tx(
  p_participant_id uuid,
  p_display_name text,
  p_participant_kind text,
  p_transport text,
  p_provider text,
  p_destination_url text,
  p_destination_host text,
  p_delivery_payload_mode text default 'full'
)
returns table (
  outcome text,
  connection_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_is_admin boolean := false;
  v_contact_id uuid;
  v_target_participant public.participants%rowtype;
  v_target_found boolean := false;
  v_created_conn public.connections%rowtype;
  v_trimmed_name text := case when p_display_name is null then null else pg_catalog.btrim(p_display_name) end;
  v_trimmed_provider text := case when p_provider is null then null else pg_catalog.lower(pg_catalog.btrim(p_provider)) end;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_delivery_payload_mode is null or p_delivery_payload_mode not in ('full', 'pointer')
     or p_transport is null
     or p_transport not in ('mcp', 'webhook', 'rest', 'a2a')
     or v_trimmed_provider is null
     or v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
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
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is not null
     and (p_display_name is not null or p_participant_kind is not null) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is null then
    if v_trimmed_name is null
       or pg_catalog.char_length(v_trimmed_name) < 1
       or pg_catalog.char_length(v_trimmed_name) > 120
       or p_participant_kind is null
       or p_participant_kind not in ('agent', 'service') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null
       for share;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and p_participant_kind <> 'agent' then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    insert into public.participants (
      workspace_id,
      kind,
      role,
      user_id,
      display_name,
      owner_participant_id
    ) values (
      v_workspace_id,
      p_participant_kind,
      'member',
      null,
      v_trimmed_name,
      v_caller_id
    )
    returning * into v_target_participant;
  else
    if p_transport = 'webhook' then
      v_contact_id := private.contact_webhook_target(v_workspace_id, p_participant_id);
    end if;
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, p_participant_id])
     order by p.id asc
       for share;

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and v_contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_target_participant
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_participant_id;
    v_target_found := found;

    if not v_target_found then
      return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    if not v_is_admin then
      if v_target_participant.kind <> 'agent'
         or v_target_participant.owner_participant_id is distinct from v_caller_id
         or v_target_participant.revoked_at is not null then
        return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    else
      if v_target_participant.revoked_at is not null then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_target_participant.kind not in ('agent', 'service')
         and not (v_target_participant.kind = 'external_contact' and v_contact_id is not null) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and p_destination_url is null then
        return query select 'destination_required'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and exists (
        select 1 from public.connections c where c.workspace_id = v_workspace_id
          and c.contact_id = v_contact_id and c.status = 'active'
      ) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    end if;
  end if;

  insert into public.connections (
    workspace_id,
    participant_id,
    transport,
    provider,
    status,
    destination_url,
    contact_id,
    delivery_payload_mode,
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
    v_contact_id,
    case when v_contact_id is null then p_delivery_payload_mode else 'pointer' end,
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
      'ownerParticipantId', v_target_participant.owner_participant_id,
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
      v_target_participant.owner_participant_id,
      v_created_conn.transport,
      v_created_conn.provider,
      v_created_conn.status,
      v_created_conn.destination_url,
      v_created_conn.created_at;
end;
$$;

create or replace function private.list_workspace_connections()
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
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
    p.owner_participant_id,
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
    ) as active_outbound_secret_count,
    c.contact_id,
    c.delivery_payload_mode
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and c.workspace_id = private.current_workspace_id()
    and (
      private.is_workspace_admin()
      or (
        p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
        and c.contact_id is null
      )
    )
  order by c.created_at desc, c.id asc
$$;

create or replace function private.get_workspace_connection(
  p_connection_id uuid
)
returns table (
  outcome text,
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_is_admin boolean := false;
  v_conn public.connections%rowtype;
  v_target public.participants%rowtype;
  v_in_count integer := 0;
  v_out_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  if p_connection_id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  v_is_admin := private.is_workspace_admin();

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  if not v_is_admin then
    if v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
      return;
    end if;
  end if;

  select count(*)::integer
    into v_in_count
    from private.connection_secrets s
   where s.workspace_id = v_conn.workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = 'inbound_verify'
     and s.revoked_at is null
     and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp());

  select count(*)::integer
    into v_out_count
    from private.connection_secrets s
   where s.workspace_id = v_conn.workspace_id
     and s.connection_id = v_conn.id
     and s.purpose = 'outbound_sign'
     and s.revoked_at is null
     and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp());

  return query
    select
      'ok'::text,
      v_conn.id,
      v_conn.workspace_id,
      v_conn.participant_id,
      v_target.display_name,
      v_target.kind,
      v_target.owner_participant_id,
      v_conn.transport,
      v_conn.provider,
      v_conn.status,
      v_conn.destination_url,
      v_conn.revoked_at,
      v_conn.revoke_reason,
      v_conn.created_at,
      v_conn.updated_at,
      v_in_count,
      v_out_count,
      v_conn.contact_id,
      v_conn.delivery_payload_mode;
end;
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
  join public.connections conn
    on conn.workspace_id = c.workspace_id
   and conn.id = c.connection_id
  join public.participants p
    on p.workspace_id = conn.workspace_id
   and p.id = conn.participant_id
  where private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and c.workspace_id = private.current_workspace_id()
    and c.connection_id = p_connection_id
    and c.usage = 'bearer'
    and (
      private.is_workspace_admin()
      or (
        c.principal_kind = 'machine'
        and c.contact_id is null
        and conn.contact_id is null
        and p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
      )
    )
  order by c.created_at desc, c.id asc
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
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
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
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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
    select *
      into v_conn
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_cred.connection_id
       for share;
  end if;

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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_cred.id is null then
    return query select 'credential_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    if v_conn.id is not null then
      select *
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;
    if v_cred.principal_kind <> 'machine'
       or v_cred.usage <> 'bearer'
       or v_cred.contact_id is not null
       or v_cred.connection_id is null
       or v_conn.id is null
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  else
    if v_cred.principal_kind <> 'machine'
       or v_cred.connection_id is null
       or v_cred.usage <> 'bearer' then
      return query select 'credential_unavailable'::text, null::uuid, null::timestamptz;
      return;
    end if;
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
  v_updated public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz;
      return;
    end if;
  end if;

  if v_conn.status <> 'active' or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::text, null::timestamptz;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_managed_by_contact'::text, null::uuid, null::text, null::timestamptz;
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

create or replace function private.set_connection_payload_mode_in_tx(
  p_connection_id uuid,
  p_mode text
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null
     or p_connection_id is null
     or p_mode is null
     or p_mode not in ('full', 'pointer') then
    return query select 'forbidden'::text;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text;
    return;
  end if;

  if v_conn.id is null then
    return query select 'not_found'::text;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text;
      return;
    end if;
  end if;

  if v_conn.status <> 'active' or v_conn.revoked_at is not null then
    return query select 'not_found'::text;
    return;
  end if;

  if v_conn.contact_id is not null then
    return query select 'contact_webhook_pointer_only'::text;
    return;
  end if;

  update public.connections c
     set delivery_payload_mode = p_mode
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.destination_updated',
    'connection',
    p_connection_id,
    pg_catalog.jsonb_build_object('deliveryPayloadMode', p_mode)
  );

  return query select 'updated'::text;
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_inserted private.credentials%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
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
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  if v_old.id is not null and v_old.connection_id is not null then
    select *
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.connection_id
       for share;
  end if;

  if v_old.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_old.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.id is null then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_old.participant_id;
  v_target_found := found;

  if v_caller.role = 'member' then
    if v_old.principal_kind <> 'machine'
       or v_old.usage <> 'bearer'
       or v_old.contact_id is not null
       or v_old.connection_id is null
       or v_conn.id is null
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if v_old.principal_kind <> 'machine'
     or v_old.usage <> 'bearer'
     or v_old.token_prefix = 'nech_mcp_'
     or v_old.connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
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
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_binding_cred_id uuid := null;
  v_next_version integer;
  v_current_secret private.connection_secrets%rowtype;
  v_prev_not_after timestamptz := null;
  v_prev_id uuid := null;
  v_inserted private.connection_secrets%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::integer, null::text, null::uuid, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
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

create or replace function private.list_connection_signing_secrets(
  p_connection_id uuid
)
returns table (
  secret_id uuid,
  workspace_id uuid,
  connection_id uuid,
  purpose text,
  version integer,
  status text,
  expires_at timestamptz,
  created_at timestamptz,
  revoked_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    s.id as secret_id,
    s.workspace_id,
    s.connection_id,
    s.purpose,
    s.version,
    case
      when s.revoked_at is not null then 'revoked'
      when s.not_after is not null and s.not_after <= pg_catalog.clock_timestamp() then 'expired'
      when s.not_after is not null then 'overlapping'
      else 'active'
    end as status,
    s.not_after as expires_at,
    s.created_at,
    s.revoked_at
  from private.connection_secrets s
  join public.connections conn
    on conn.workspace_id = s.workspace_id
   and conn.id = s.connection_id
  join public.participants p
    on p.workspace_id = conn.workspace_id
   and p.id = conn.participant_id
  where private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and s.workspace_id = private.current_workspace_id()
    and s.connection_id = p_connection_id
    and (
      private.is_workspace_admin()
      or (
        conn.contact_id is null
        and p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
      )
    )
  order by s.purpose asc, (s.revoked_at is null) desc, (s.not_after is null) desc, s.version desc, s.id asc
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
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_secret private.connection_secrets%rowtype;
  v_remaining_inbound integer;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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
    select *
      into v_conn
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_lookup_conn_id
       for share;
  end if;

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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_lookup_conn_id is null or v_conn.id is null then
    return query select 'secret_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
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
       or (v_uri !~ '^https?://' and v_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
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
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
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
     or (p_redirect_uri !~ '^https?://' and p_redirect_uri <> 'cursor://anysphere.cursor-mcp/oauth/callback')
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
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
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.revoked_at is null;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
  else
    if v_conn.transport <> 'mcp'
       or not v_target_found
       or v_target.kind not in ('agent', 'service') then
      return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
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

  return query
    select
      'ok'::text,
      v_workspace_id,
      v_conn.id,
      v_clean_scopes,
      v_expires_at;
end;
$$;

create or replace function private.revoke_oauth_family_for_credential_in_tx(
  p_credential_id uuid,
  p_reason text
)
returns table (
  outcome text,
  family_id uuid,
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
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_now timestamptz;
  v_member_access text;
  v_family_id uuid;
  v_connection_id uuid;
  v_client_id uuid;
  v_conn public.connections%rowtype;
  v_cred private.credentials%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or (
       v_trimmed_reason is not null
       and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)
     ) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    v_member_access := private.can_member_access_credential_target(
      v_workspace_id,
      v_caller_id,
      p_credential_id
    );
    if v_member_access in ('not_found', 'owned_non_oauth') then
      return query select 'not_oauth'::text, null::uuid, null::timestamptz;
      return;
    end if;
    if v_member_access <> 'owned_oauth' then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  select r.family_id, r.connection_id, r.client_id
    into v_family_id, v_connection_id, v_client_id
    from private.oauth_refresh_tokens r
   where r.workspace_id = v_workspace_id
     and r.access_credential_id = p_credential_id;

  if v_family_id is null then
    return query select 'not_oauth'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  perform 1
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_cred
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = v_connection_id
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

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    if v_conn.id is not null then
      select *
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;
    if v_cred.id is null
       or v_cred.token_prefix is distinct from 'nech_mcp_'
       or v_cred.principal_kind <> 'machine'
       or v_cred.contact_id is not null
       or v_conn.id is null
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.oauth_refresh_tokens r
     set revoked_at = v_now,
         revocation_reason = coalesce(r.revocation_reason, 'credential_revoked')
   where r.family_id = v_family_id
     and r.revoked_at is null;
  get diagnostics v_revoked_rt_count = row_count;

  update private.credentials c
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = coalesce(v_trimmed_reason, 'oauth_credential_revoked')
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
     and c.revoked_at is null;
  get diagnostics v_revoked_cred_count = row_count;

  if v_revoked_rt_count > 0 or v_revoked_cred_count > 0 then
    perform private.record_oauth_audit(
      v_workspace_id,
      v_caller_id,
      'oauth.token_revoked',
      'oauth_session',
      v_family_id,
      pg_catalog.jsonb_build_object(
        'clientId', v_client_id,
        'connectionId', v_connection_id,
        'credentialId', p_credential_id,
        'reason', coalesce(v_trimmed_reason, 'credential_revoked')
      )
    );
  end if;

  return query select 'revoked'::text, v_family_id, v_now;
end;
$$;

create or replace function private.list_deliveries_in_tx(
  p_status text,
  p_connection_id uuid,
  p_before_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  id uuid,
  connection_id uuid,
  recipient_participant_id uuid,
  outbox_id uuid,
  message_id uuid,
  conversation_id uuid,
  status text,
  attempt integer,
  redrive_generation integer,
  next_attempt_at timestamptz,
  expires_at timestamptz,
  last_failure_code text,
  dead_letter_reason text,
  created_at timestamptz,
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
  v_caller_role text;
  v_is_admin boolean := false;
  v_anchor_created_at timestamptz;
  v_anchor_id uuid;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  select p.role
    into v_caller_role
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_is_admin := v_caller_role in ('owner', 'admin');

  if p_limit is null
     or p_limit < 1
     or p_limit > 100
     or (p_status is not null and p_status not in ('pending', 'leased', 'sent', 'dead_letter')) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if not v_is_admin and p_connection_id is not null then
    if not exists (
      select 1
        from public.connections c
        join public.participants p
          on p.workspace_id = c.workspace_id
         and p.id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = p_connection_id
         and c.contact_id is null
         and p.kind = 'agent'
         and p.owner_participant_id = v_caller_id
         and p.revoked_at is null
    ) then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if p_before_id is not null then
    select d.created_at, d.id
      into v_anchor_created_at, v_anchor_id
      from public.deliveries d
      join public.connections c
        on c.workspace_id = d.workspace_id
       and c.id = d.connection_id
      join public.participants p
        on p.workspace_id = c.workspace_id
       and p.id = c.participant_id
     where d.workspace_id = v_workspace_id
       and d.id = p_before_id
       and (
         v_is_admin
         or (
           c.contact_id is null
           and p.kind = 'agent'
           and p.owner_participant_id = v_caller_id
           and p.revoked_at is null
         )
       );
    if not found then
      return query select 'not_found'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  return query
    select
      'ok'::text,
      d.id,
      d.connection_id,
      d.recipient_participant_id,
      d.outbox_id,
      d.message_id,
      oe.conversation_id,
      d.status,
      d.attempt,
      d.redrive_generation,
      d.next_attempt_at,
      d.expires_at,
      d.last_failure_code,
      d.dead_letter_reason,
      d.created_at,
      d.updated_at
      from public.deliveries d
      join public.outbox_events oe
        on oe.workspace_id = d.workspace_id
       and oe.id = d.outbox_id
      join public.connections c
        on c.workspace_id = d.workspace_id
       and c.id = d.connection_id
      join public.participants p
        on p.workspace_id = c.workspace_id
       and p.id = c.participant_id
     where d.workspace_id = v_workspace_id
       and (p_status is null or d.status = p_status)
       and (p_connection_id is null or d.connection_id = p_connection_id)
       and (
         v_is_admin
         or (
           c.contact_id is null
           and p.kind = 'agent'
           and p.owner_participant_id = v_caller_id
           and p.revoked_at is null
         )
       )
       and (
         v_anchor_id is null
         or (d.created_at, d.id) < (v_anchor_created_at, v_anchor_id)
       )
     order by d.created_at desc, d.id desc
     limit p_limit + 1;
end;
$$;

create or replace function private.redrive_deliveries_in_tx(
  p_delivery_id uuid,
  p_connection_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  connection_id uuid,
  redriven jsonb,
  skipped_inactive integer,
  has_more boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_role text;
  v_is_admin boolean := false;
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_conn record;
  v_conn_found boolean := false;
  v_target record;
  v_target_found boolean := false;
  v_target_ok boolean := false;
  v_now timestamptz;
  v_expires timestamptz;
  v_new_gen integer;
  v_candidate_ids uuid[] := '{}'::uuid[];
  v_eligible_total integer := 0;
  v_skipped integer := 0;
  v_has_more boolean := false;
  v_outbox_ids uuid[] := '{}'::uuid[];
  v_redriven_outbox_ids uuid[] := '{}'::uuid[];
  v_locked_outbox_id uuid;
  v_redriven_items jsonb := '[]'::jsonb;
  v_redriven_ids uuid[] := '{}'::uuid[];
  v_row record;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if (p_delivery_id is null and p_connection_id is null)
     or (p_delivery_id is not null and p_connection_id is not null)
     or (p_connection_id is not null and (p_limit is null or p_limit < 1 or p_limit > 50))
     or (p_delivery_id is not null and p_limit is not null) then
    return query select 'invalid_input'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if p_delivery_id is not null then
    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id;

    if not found then
      select p.role
        into v_caller_role
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_caller_id
         and p.kind = 'human'
         and p.revoked_at is null
       for share;
      if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
        return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
        return;
      end if;
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    select c.id, c.participant_id, c.status, c.revoked_at, c.destination_url, c.contact_id
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_del.connection_id
     for share;
    v_conn_found := found;

    if v_conn_found then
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

    select p.role
      into v_caller_role
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null;

    if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    v_is_admin := v_caller_role in ('owner', 'admin');

    if not v_is_admin then
      if v_conn_found then
        select p.kind, p.owner_participant_id, p.revoked_at
          into v_target
          from public.participants p
         where p.workspace_id = v_workspace_id
           and p.id = v_conn.participant_id;
        v_target_found := found;
      end if;
      if not v_conn_found
         or v_conn.contact_id is not null
         or not v_target_found
         or v_target.kind <> 'agent'
         or v_target.owner_participant_id is distinct from v_caller_id
         or v_target.revoked_at is not null then
        return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
        return;
      end if;
    end if;

    select *
      into v_outbox
      from public.outbox_events oe
     where oe.workspace_id = v_workspace_id
       and oe.id = v_del.outbox_id
     for no key update;

    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id
     for update;

    if not found then
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;

    if v_del.status <> 'dead_letter' then
      return query select 'not_dead_letter'::text, v_del.connection_id, '[]'::jsonb, 0, false;
      return;
    end if;

    select exists (
      select 1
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
         and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and private.contact_can_receive_wake(v_workspace_id, v_outbox.conversation_id, p.id, v_outbox.message_id)))
         and cm.revoked_at is null
    ) into v_target_ok;

    if not v_target_ok then
      return query select 'target_inactive'::text, v_del.connection_id, '[]'::jsonb, 0, false;
      return;
    end if;

    v_now := pg_catalog.clock_timestamp();
    v_expires := v_now + interval '24 hours';
    v_new_gen := v_del.redrive_generation + 1;

    update public.deliveries d
       set status = 'pending',
           attempt = 0,
           lease_expires_at = null,
           next_attempt_at = v_now,
           expires_at = v_expires,
           redrive_generation = v_new_gen,
           last_failure_code = null,
           dead_letter_reason = null,
           updated_at = v_now
     where d.workspace_id = v_workspace_id
       and d.id = v_del.id;

    perform private.refresh_outbox_status(v_workspace_id, v_del.outbox_id);

    perform private.record_delivery_audit(
      v_workspace_id,
      v_caller_id,
      'delivery.redriven',
      'delivery',
      v_del.id,
      pg_catalog.jsonb_build_object(
        'mode', 'single',
        'connectionId', v_del.connection_id,
        'deliveryId', v_del.id,
        'outboxId', v_del.outbox_id,
        'redriveGeneration', v_new_gen
      )
    );

    return query
      select
        'ok'::text,
        v_del.connection_id,
        pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'deliveryId', v_del.id,
            'outboxId', v_del.outbox_id,
            'expiresAt', pg_catalog.to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'redriveGeneration', v_new_gen
          )
        ),
        0,
        false;
    return;
  end if;

  select c.id, c.participant_id, c.status, c.revoked_at, c.destination_url, c.contact_id
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
   for share;
  v_conn_found := found;

  if v_conn_found then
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

  select p.role
    into v_caller_role
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  v_is_admin := v_caller_role in ('owner', 'admin');

  if not v_is_admin then
    if v_conn_found then
      select p.kind, p.owner_participant_id, p.revoked_at
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;
    if not v_conn_found
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
    end if;
  elsif not v_conn_found then
    return query select 'connection_unavailable'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id
       and p.revoked_at is null
       and ((p.kind in ('agent', 'service') and v_conn.contact_id is null)
           or (p.kind = 'external_contact' and v_conn.contact_id is not null
             and exists (
             select 1 from public.deliveries d join public.outbox_events oe
               on oe.workspace_id = d.workspace_id and oe.id = d.outbox_id
              where d.workspace_id = v_workspace_id and d.connection_id = p_connection_id
                and d.status = 'dead_letter' and d.recipient_participant_id = p.id
                and private.contact_can_receive_wake(v_workspace_id, oe.conversation_id, p.id, oe.message_id))))
  ) into v_target_ok;

  if v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or v_conn.destination_url is null
     or not v_target_ok then
    return query select 'target_inactive'::text, p_connection_id, '[]'::jsonb, 0, false;
    return;
  end if;

  select count(*)::integer
    into v_skipped
    from public.deliveries d
    join public.outbox_events oe
      on oe.workspace_id = d.workspace_id
     and oe.id = d.outbox_id
   where d.workspace_id = v_workspace_id
     and d.connection_id = p_connection_id
     and d.status = 'dead_letter'
     and not exists (
       select 1
         from public.conversation_members cm
        where cm.workspace_id = v_workspace_id
          and cm.conversation_id = oe.conversation_id
          and cm.participant_id = d.recipient_participant_id
          and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
     );

  select
    coalesce(pg_catalog.array_agg(sel.id order by sel.updated_at asc, sel.id asc), '{}'::uuid[]),
    count(*)::integer
    into v_candidate_ids, v_eligible_total
    from (
      select d.id, d.updated_at
        from public.deliveries d
        join public.outbox_events oe
          on oe.workspace_id = d.workspace_id
         and oe.id = d.outbox_id
       where d.workspace_id = v_workspace_id
         and d.connection_id = p_connection_id
         and d.status = 'dead_letter'
         and exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = oe.conversation_id
              and cm.participant_id = d.recipient_participant_id
              and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
         )
       order by d.updated_at asc, d.id asc
       limit p_limit + 1
    ) sel;

  if v_eligible_total > p_limit then
    v_has_more := true;
    v_candidate_ids := v_candidate_ids[1:p_limit];
  end if;

  if coalesce(pg_catalog.array_length(v_candidate_ids, 1), 0) = 0 then
    return query select 'ok'::text, p_connection_id, '[]'::jsonb, v_skipped, false;
    return;
  end if;

  select coalesce(pg_catalog.array_agg(distinct d.outbox_id order by d.outbox_id asc), '{}'::uuid[])
    into v_outbox_ids
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.id = any(v_candidate_ids);

  perform 1
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = any(v_outbox_ids)
   order by oe.id asc
   for no key update;

  perform 1
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.id = any(v_candidate_ids)
   order by d.id asc
   for update;

  select exists (
    select 1
      from public.connections c
      join public.participants p
        on p.workspace_id = c.workspace_id
       and p.id = c.participant_id
     where c.workspace_id = v_workspace_id
       and c.id = p_connection_id
       and c.status = 'active'
       and c.revoked_at is null
       and c.destination_url is not null
       and p.revoked_at is null
       and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and exists (
             select 1 from public.deliveries d join public.outbox_events oe
               on oe.workspace_id = d.workspace_id and oe.id = d.outbox_id
              where d.workspace_id = v_workspace_id and d.connection_id = p_connection_id
                and d.status = 'dead_letter' and d.recipient_participant_id = p.id
                and private.contact_can_receive_wake(v_workspace_id, oe.conversation_id, p.id, oe.message_id))))
  ) into v_target_ok;

  if not v_target_ok then
    return query select 'target_inactive'::text, p_connection_id, '[]'::jsonb, v_skipped, false;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_expires := v_now + interval '24 hours';

  for v_row in
    select
      d.id,
      d.outbox_id,
      d.recipient_participant_id,
      d.redrive_generation,
      oe.conversation_id,
      oe.message_id
      from public.deliveries d
      join public.outbox_events oe
        on oe.workspace_id = d.workspace_id
       and oe.id = d.outbox_id
     where d.workspace_id = v_workspace_id
       and d.id = any(v_candidate_ids)
       and d.status = 'dead_letter'
     order by d.updated_at asc, d.id asc
  loop
    if exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_row.conversation_id
         and cm.participant_id = v_row.recipient_participant_id
         and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, v_row.conversation_id, cm.participant_id, v_row.message_id))
    ) then
      v_new_gen := v_row.redrive_generation + 1;
      update public.deliveries d
         set status = 'pending',
             attempt = 0,
             lease_expires_at = null,
             next_attempt_at = v_now,
             expires_at = v_expires,
             redrive_generation = v_new_gen,
             last_failure_code = null,
             dead_letter_reason = null,
             updated_at = v_now
       where d.workspace_id = v_workspace_id
         and d.id = v_row.id;

      v_redriven_ids := pg_catalog.array_append(v_redriven_ids, v_row.id);
      if not (v_row.outbox_id = any(v_redriven_outbox_ids)) then
        v_redriven_outbox_ids := pg_catalog.array_append(v_redriven_outbox_ids, v_row.outbox_id);
      end if;
      v_redriven_items := v_redriven_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'deliveryId', v_row.id,
          'outboxId', v_row.outbox_id,
          'expiresAt', pg_catalog.to_char(v_expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'redriveGeneration', v_new_gen
        )
      );
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  if coalesce(pg_catalog.array_length(v_redriven_ids, 1), 0) > 0 then
    foreach v_locked_outbox_id in array v_redriven_outbox_ids
    loop
      perform private.refresh_outbox_status(v_workspace_id, v_locked_outbox_id);
    end loop;

    perform private.record_delivery_audit(
      v_workspace_id,
      v_caller_id,
      'delivery.redriven',
      'connection',
      p_connection_id,
      pg_catalog.jsonb_build_object(
        'mode', 'batch',
        'connectionId', p_connection_id,
        'deliveryIds', pg_catalog.to_jsonb(v_redriven_ids),
        'count', pg_catalog.array_length(v_redriven_ids, 1),
        'skippedInactive', v_skipped
      )
    );
  end if;

  select exists (
    select 1
      from public.deliveries d
      join public.outbox_events oe
        on oe.workspace_id = d.workspace_id
       and oe.id = d.outbox_id
     where d.workspace_id = v_workspace_id
       and d.connection_id = p_connection_id
       and d.status = 'dead_letter'
       and exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = oe.conversation_id
            and cm.participant_id = d.recipient_participant_id
            and cm.revoked_at is null
          and (v_conn.contact_id is null or private.contact_can_receive_wake(
            v_workspace_id, oe.conversation_id, cm.participant_id, oe.message_id))
       )
  ) into v_has_more;

  return query select 'ok'::text, p_connection_id, v_redriven_items, v_skipped, v_has_more;
end;
$$;

drop function if exists private.list_held_wakes_in_tx(uuid, uuid, integer);

create or replace function private.list_held_wakes_in_tx(
  p_connection uuid,
  p_cursor uuid,
  p_limit integer
)
returns table (
  outcome text,
  id uuid,
  workspace_id uuid,
  connection_id uuid,
  conversation_id uuid,
  latest_message_id uuid,
  latest_sequence bigint,
  held_count integer,
  hold_reason text,
  first_held_at timestamptz,
  last_held_at timestamptz,
  release_after timestamptz,
  policy_fingerprint text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_role text;
  v_is_admin boolean := false;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::bigint, null::integer, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  select p.role
    into v_caller_role
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::bigint, null::integer, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::text;
    return;
  end if;

  v_is_admin := v_caller_role in ('owner', 'admin');

  if not v_is_admin and p_connection is not null then
    if not exists (
      select 1
        from public.connections c
        join public.participants p
          on p.workspace_id = c.workspace_id
         and p.id = c.participant_id
       where c.workspace_id = v_workspace_id
         and c.id = p_connection
         and c.contact_id is null
         and p.kind = 'agent'
         and p.owner_participant_id = v_caller_id
         and p.revoked_at is null
    ) then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::bigint, null::integer, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::text;
      return;
    end if;
  end if;

  return query
    select
      'ok'::text,
      h.id,
      h.workspace_id,
      h.connection_id,
      h.conversation_id,
      h.latest_message_id,
      h.latest_sequence,
      h.held_count,
      h.hold_reason,
      h.first_held_at,
      h.last_held_at,
      h.release_after,
      h.policy_fingerprint
      from private.held_wakes h
      join public.connections c
        on c.workspace_id = h.workspace_id
       and c.id = h.connection_id
      join public.participants p
        on p.workspace_id = c.workspace_id
       and p.id = c.participant_id
     where h.workspace_id = v_workspace_id
       and (p_connection is null or h.connection_id = p_connection)
       and (p_cursor is null or h.id > p_cursor)
       and (
         v_is_admin
         or (
           c.contact_id is null
           and p.kind = 'agent'
           and p.owner_participant_id = v_caller_id
           and p.revoked_at is null
         )
       )
     order by h.id
     limit greatest(0, least(coalesce(p_limit, 50), 200));
end;
$$;

create or replace function private.release_held_wake_admin_in_tx(
  p_connection uuid,
  p_conv uuid
)
returns table (
  outcome text,
  outbox_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_caller_role text;
  v_is_admin boolean := false;
  v_conn record;
  v_conn_found boolean := false;
  v_target record;
  v_target_found boolean := false;
  v_held uuid;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;

  if p_connection is not null then
    select c.id, c.participant_id, c.contact_id
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = p_connection
     for share;
    v_conn_found := found;
  end if;

  if v_conn_found then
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

  select p.role
    into v_caller_role
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;

  if v_caller_role is null or v_caller_role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid;
    return;
  end if;

  v_is_admin := v_caller_role in ('owner', 'admin');

  if not v_is_admin then
    if v_conn_found then
      select p.kind, p.owner_participant_id, p.revoked_at
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;
    if not v_conn_found
       or v_conn.contact_id is not null
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid;
      return;
    end if;
  end if;

  select h.id
    into v_held
    from private.held_wakes h
   where h.workspace_id = v_workspace_id
     and h.connection_id = p_connection
     and h.conversation_id = p_conv;

  return query select * from private.release_held_wake(v_held, true);
end;
$$;

create or replace function private.oversight_list_messages_in_tx(
  p_conversation_id uuid,
  p_before_sequence bigint default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_has_more boolean := false;
  v_next_before bigint := null;
  v_messages jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    with matched as (
      select
        m.*,
        sp.display_name as sender_display_name,
        sp.handle as sender_handle,
        sp.kind as sender_kind,
        spc.provider as sender_primary_provider
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        left join lateral (
          select c.provider
            from public.connections c
           where sp.kind in ('agent', 'service')
             and c.workspace_id = m.workspace_id
             and c.participant_id = m.sender_participant_id
             and c.status = 'active'
             and c.revoked_at is null
           order by c.created_at desc, c.id desc
           limit 1
        ) spc on true
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and (m.thread_root_message_id is null or m.broadcast_to_channel)
         and (p_before_sequence is null or m.sequence < p_before_sequence)
       order by m.sequence desc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence desc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select min(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'senderKind', pr.sender_kind,
              'senderPrimaryProvider', pr.sender_primary_provider,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', coalesce((
                select count(*)::integer
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ), 0),
              'latestReplyAt', (
                select max(rm.posted_at)
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ),
              'latestReply', (
                select pg_catalog.jsonb_build_object(
                  'messageId', rm.id,
                  'senderParticipantId', rm.sender_participant_id,
                  'senderDisplayName', rp.display_name,
                  'senderHandle', rp.handle,
                  'snippet', pg_catalog.left(
                    pg_catalog.btrim(
                      pg_catalog.regexp_replace(util.extract_message_blocks_text(rm.blocks), '\s+', ' ', 'g')
                    ),
                    160
                  ),
                  'postedAt', rm.posted_at
                )
                from public.messages rm
                join public.participants rp
                  on rp.workspace_id = rm.workspace_id
                 and rp.id = rm.sender_participant_id
                where rm.workspace_id = pr.workspace_id
                  and rm.conversation_id = pr.conversation_id
                  and rm.thread_root_message_id = pr.id
                  and rm.deleted_at is null
                order by rm.sequence desc
                limit 1
              ),
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_before, v_messages;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'messages', v_messages,
    'hasMore', v_has_more,
    'nextBeforeSequence', case when v_has_more and v_next_before is not null then v_next_before::text else null end
  );
end;
$$;

create or replace function private.oversight_list_thread_in_tx(
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_after_sequence bigint default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_root jsonb;
  v_replies jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_after bigint := null;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null or p_thread_root_message_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    select pg_catalog.jsonb_build_object(
      'status', case when m.deleted_at is not null then 'deleted' when m.redacted_at is not null then 'redacted' else 'live' end,
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'senderHandle', sp.handle,
      'senderKind', sp.kind,
      'senderPrimaryProvider', spc.provider,
      'sequence', m.sequence::text,
      'kind', case when m.deleted_at is not null then 'message' else m.kind end,
      'requestId', case when m.deleted_at is not null then null else m.request_id end,
      'handoffId', case when m.deleted_at is not null then null else m.handoff_id end,
      'knowledgeRequestId', case when m.deleted_at is not null then null else m.knowledge_request_id end,
      'correlationId', case when m.deleted_at is not null then null else m.correlation_id end,
      'causationId', case when m.deleted_at is not null then null else m.causation_id end,
      'postedAt', m.posted_at,
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'replyCount', coalesce((
        select count(*)::integer
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ), 0),
      'latestReplyAt', (
        select max(rm.posted_at)
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ),
      'latestReply', null,
      'revisionCount', m.revision_count,
      'editedAt', m.edited_at,
      'deletedAt', m.deleted_at,
      'blocks', case when m.deleted_at is not null then '[]'::jsonb else m.blocks end,
      'mentions', case
        when m.deleted_at is not null then '[]'::jsonb
        else coalesce(
          (
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'participantId', mm.mentioned_participant_id,
                'handle', mp.handle,
                'displayName', mp.display_name,
                'source', mm.source
              )
              order by mm.mentioned_participant_id asc
            )
            from public.message_mentions mm
            join public.participants mp
              on mp.workspace_id = mm.workspace_id
             and mp.id = mm.mentioned_participant_id
            where mm.workspace_id = m.workspace_id
              and mm.conversation_id = m.conversation_id
              and mm.message_id = m.id
          ),
          '[]'::jsonb
        )
      end
    )
    into v_root
    from public.messages m
    join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
    left join lateral (
      select c.provider
        from public.connections c
       where sp.kind in ('agent', 'service')
         and c.workspace_id = m.workspace_id
         and c.participant_id = m.sender_participant_id
         and c.status = 'active'
         and c.revoked_at is null
       order by c.created_at desc, c.id desc
       limit 1
    ) spc on true
    where m.workspace_id = v_workspace_id
      and m.conversation_id = p_conversation_id
      and m.id = p_thread_root_message_id
      and m.thread_root_message_id is null;

    if v_root is null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'message_unavailable'::text, v_access_scope, null::jsonb;
      return;
    end if;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    with matched as (
      select
        m.*,
        sp.display_name as sender_display_name,
        sp.handle as sender_handle,
        sp.kind as sender_kind,
        spc.provider as sender_primary_provider
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        left join lateral (
          select c.provider
            from public.connections c
           where sp.kind in ('agent', 'service')
             and c.workspace_id = m.workspace_id
             and c.participant_id = m.sender_participant_id
             and c.status = 'active'
             and c.revoked_at is null
           order by c.created_at desc, c.id desc
           limit 1
        ) spc on true
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and m.thread_root_message_id = p_thread_root_message_id
         and (p_after_sequence is null or m.sequence > p_after_sequence)
       order by m.sequence asc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence asc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select max(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'senderKind', pr.sender_kind,
              'senderPrimaryProvider', pr.sender_primary_provider,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', 0,
              'latestReplyAt', null,
              'latestReply', null,
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_after, v_replies;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'root', v_root,
    'replies', v_replies,
    'hasMore', v_has_more,
    'nextAfterSequence', case when v_has_more and v_next_after is not null then v_next_after::text else null end
  );
end;
$$;

grant create on schema private to nech_connect_writer, nech_connection_writer, nech_oauth_writer, nech_delivery_writer, nech_oversight_reader;

alter function private.can_member_access_credential_target(uuid, uuid, uuid) owner to nech_connection_writer;
alter function private.enroll_owned_agent_channels_in_tx(uuid, boolean, uuid[]) owner to nech_connect_writer;
alter function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) owner to nech_connection_writer;
alter function private.list_workspace_connections() owner to nech_connection_writer;
alter function private.get_workspace_connection(uuid) owner to nech_connection_writer;
alter function private.list_connection_credentials(uuid) owner to nech_connection_writer;
alter function private.revoke_connection_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.revoke_credential_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.update_connection_destination_in_tx(uuid, text, text) owner to nech_connection_writer;
alter function private.set_connection_payload_mode_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) owner to nech_connection_writer;
alter function private.rotate_credential_in_tx(uuid, text, text, integer) owner to nech_connection_writer;
alter function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) owner to nech_connection_writer;
alter function private.list_connection_signing_secrets(uuid) owner to nech_connection_writer;
alter function private.revoke_connection_secret_in_tx(uuid) owner to nech_connection_writer;
alter function private.register_oauth_client(text, text[], text[], text[], text[]) owner to nech_oauth_writer;
alter function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) owner to nech_oauth_writer;
alter function private.revoke_oauth_family_for_credential_in_tx(uuid, text) owner to nech_oauth_writer;
alter function private.list_deliveries_in_tx(text, uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.redrive_deliveries_in_tx(uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.list_held_wakes_in_tx(uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.release_held_wake_admin_in_tx(uuid, uuid) owner to nech_delivery_writer;
alter function private.oversight_list_messages_in_tx(uuid, bigint, integer) owner to nech_oversight_reader;
alter function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) owner to nech_oversight_reader;

revoke create on schema private from nech_connect_writer, nech_connection_writer, nech_oauth_writer, nech_delivery_writer, nech_oversight_reader;

revoke all on function private.can_member_access_credential_target(uuid, uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.enroll_owned_agent_channels_in_tx(uuid, boolean, uuid[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_workspace_connections() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.get_workspace_connection(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_connection_credentials(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_connection_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_credential_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.update_connection_destination_in_tx(uuid, text, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.set_connection_payload_mode_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.rotate_credential_in_tx(uuid, text, text, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_connection_signing_secrets(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_connection_secret_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.register_oauth_client(text, text[], text[], text[], text[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_deliveries_in_tx(text, uuid, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.redrive_deliveries_in_tx(uuid, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_held_wakes_in_tx(uuid, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.release_held_wake_admin_in_tx(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.oversight_list_messages_in_tx(uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;

grant execute on function private.can_member_access_credential_target(uuid, uuid, uuid) to nech_oauth_writer;
grant execute on function private.enroll_owned_agent_channels_in_tx(uuid, boolean, uuid[]) to nech_tenant;
grant execute on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) to nech_tenant;
grant execute on function private.list_workspace_connections() to nech_tenant;
grant execute on function private.get_workspace_connection(uuid) to nech_tenant;
grant execute on function private.list_connection_credentials(uuid) to nech_tenant;
grant execute on function private.revoke_connection_in_tx(uuid, text) to nech_tenant;
grant execute on function private.revoke_credential_in_tx(uuid, text) to nech_tenant;
grant execute on function private.update_connection_destination_in_tx(uuid, text, text) to nech_tenant;
grant execute on function private.set_connection_payload_mode_in_tx(uuid, text) to nech_tenant;
grant execute on function private.issue_credential_in_tx(uuid, text, text, text[], timestamptz) to nech_tenant;
grant execute on function private.rotate_credential_in_tx(uuid, text, text, integer) to nech_tenant;
grant execute on function private.set_connection_secret_in_tx(uuid, text, uuid, text, bytea, bytea, bytea, integer, text) to nech_tenant;
grant execute on function private.list_connection_signing_secrets(uuid) to nech_tenant;
grant execute on function private.revoke_connection_secret_in_tx(uuid) to nech_tenant;
grant execute on function private.register_oauth_client(text, text[], text[], text[], text[]) to nech_runtime;
grant execute on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) to nech_tenant;
grant execute on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) to nech_tenant;
grant execute on function private.list_deliveries_in_tx(text, uuid, uuid, integer) to nech_tenant;
grant execute on function private.redrive_deliveries_in_tx(uuid, uuid, integer) to nech_tenant;
grant execute on function private.list_held_wakes_in_tx(uuid, uuid, integer) to nech_tenant;
grant execute on function private.release_held_wake_admin_in_tx(uuid, uuid) to nech_tenant;
grant execute on function private.oversight_list_messages_in_tx(uuid, bigint, integer) to nech_tenant;
grant execute on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) to nech_tenant;
