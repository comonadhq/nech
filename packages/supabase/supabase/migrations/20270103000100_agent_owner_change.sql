set lock_timeout = '5s';

grant update (destination_url) on table public.connections to nech_billing_writer;

create or replace function private.record_agent_access_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_event_type not in (
    'connection.destination_updated',
    'connection_secret.revoked',
    'credential.revoked',
    'mcp_events.subscription_revoked',
    'oauth.authorization_revoked',
    'oauth.token_revoked',
    'participant.owner_message_not_sent'
  ) then
    raise exception 'unsupported agent access audit event type %', p_event_type;
  end if;

  insert into public.audit_events (
    workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata
  ) values (
    p_workspace_id,
    case when p_actor_participant_id is null then 'system_worker' else 'participant' end,
    p_actor_participant_id,
    p_event_type,
    p_entity_type,
    p_entity_id,
    p_metadata
  );
end;
$$;

create or replace function private.connection_address_maker(
  p_workspace_id uuid,
  p_connection_id uuid,
  p_destination_url text
)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.actor_participant_id
    from (
      select a.actor_participant_id, a.metadata
        from public.audit_events a
       where a.workspace_id = p_workspace_id
         and a.entity_type = 'connection'
         and a.entity_id = p_connection_id
         and a.event_type in ('connection.created', 'connection.destination_updated')
         and a.metadata ->> 'destinationHost' is not null
       order by a.occurred_at desc, a.id desc
       limit 1
    ) e
   where e.metadata ->> 'destinationHost'
       = pg_catalog.lower(pg_catalog.substring(p_destination_url, '^https://([^/:?#]+)'))
$$;

create or replace function private.end_connection_subscriptions(
  p_workspace_id uuid,
  p_connection_ids uuid[],
  p_reason text
)
returns table (connection_id uuid, subscription_id text)
language sql
volatile
security definer
set search_path = ''
as $$
  update private.mcp_event_subscriptions s
     set revoked_at = pg_catalog.clock_timestamp(),
         revoke_reason = p_reason,
         updated_at = pg_catalog.clock_timestamp()
   where s.workspace_id = p_workspace_id
     and s.connection_id = any (p_connection_ids)
     and s.revoked_at is null
  returning s.connection_id, s.id
$$;

create or replace function private.list_agent_access(p_workspace_id uuid, p_agent_id uuid)
returns table (access_kind text, access_id text, connection_id uuid, made_by_participant_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with live_connections as (
    select c.id, c.destination_url
      from public.connections c
     where c.workspace_id = p_workspace_id
       and c.participant_id = p_agent_id
       and c.revoked_at is null
  )
  select 'code', o.code_hash, o.connection_id, o.approved_by_participant_id
    from live_connections c
    join private.oauth_authorization_codes o
      on o.workspace_id = p_workspace_id and o.connection_id = c.id
   where o.revoked_at is null
     and o.consumed_at is null
     and o.expires_at > pg_catalog.clock_timestamp()
  union all
  select 'sign_in', f.family_id::text, f.connection_id, o.approved_by_participant_id
    from (
      select r.family_id, r.connection_id
        from live_connections c
        join private.oauth_refresh_tokens r
          on r.workspace_id = p_workspace_id and r.connection_id = c.id
       where r.revoked_at is null
         and r.consumed_at is null
         and r.expires_at > pg_catalog.clock_timestamp()
      union
      select r.family_id, r.connection_id
        from live_connections c
        join private.credentials k
          on k.workspace_id = p_workspace_id and k.connection_id = c.id
        join private.oauth_refresh_tokens r
          on r.workspace_id = p_workspace_id and r.access_credential_id = k.id
       where k.token_prefix = 'nech_mcp_'
         and k.revoked_at is null
         and k.expires_at > pg_catalog.clock_timestamp()
    ) f
    left join private.oauth_authorization_codes o
      on o.workspace_id = p_workspace_id
     and o.connection_id = f.connection_id
     and o.exchanged_family_id = f.family_id
  union all
  select 'token', k.id::text, k.connection_id, k.created_by_participant_id
    from live_connections c
    join private.credentials k
      on k.workspace_id = p_workspace_id and k.connection_id = c.id
   where k.usage = 'bearer'
     and k.token_prefix is distinct from 'nech_mcp_'
     and k.revoked_at is null
     and (k.expires_at is null or k.expires_at > pg_catalog.clock_timestamp())
  union all
  select 'secret', s.id::text, s.connection_id, s.created_by_participant_id
    from live_connections c
    join private.connection_secrets s
      on s.workspace_id = p_workspace_id and s.connection_id = c.id
   where s.revoked_at is null
     and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
  union all
  select 'address', c.id::text, c.id, private.connection_address_maker(p_workspace_id, c.id, c.destination_url)
    from live_connections c
   where c.destination_url is not null
$$;

create or replace function private.lock_agent_access(p_workspace_id uuid, p_agent_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_connections uuid[];
  v_paired_credentials uuid[];
begin
  select coalesce(pg_catalog.array_agg(c.id order by c.id), '{}')
    into v_connections
    from public.connections c
   where c.workspace_id = p_workspace_id
     and c.participant_id = p_agent_id
     and c.revoked_at is null;

  perform 1
    from private.oauth_authorization_codes o
   where o.workspace_id = p_workspace_id
     and o.connection_id = any (v_connections)
     and o.revoked_at is null
     and o.consumed_at is null
   order by o.code_hash
     for no key update;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(f.family_id::text))
    from (
      select distinct r.family_id
        from private.oauth_refresh_tokens r
       where r.workspace_id = p_workspace_id
         and r.connection_id = any (v_connections)
         and r.revoked_at is null
         and r.consumed_at is null
       order by r.family_id
    ) f;

  perform 1
    from private.oauth_refresh_tokens r
   where r.workspace_id = p_workspace_id
     and r.connection_id = any (v_connections)
     and r.revoked_at is null
     and r.consumed_at is null
   order by r.id
     for no key update;

  select coalesce(pg_catalog.array_agg(r.access_credential_id), '{}')
    into v_paired_credentials
    from private.oauth_refresh_tokens r
   where r.workspace_id = p_workspace_id
     and r.connection_id = any (v_connections)
     and r.revoked_at is null
     and r.consumed_at is null;

  perform 1
    from private.credentials k
   where k.workspace_id = p_workspace_id
     and k.connection_id = any (v_connections)
     and k.revoked_at is null
     and (
       k.expires_at is null
       or k.expires_at > pg_catalog.clock_timestamp()
       or k.id = any (v_paired_credentials)
     )
   order by k.id
     for no key update;

  perform 1
    from public.connections c
   where c.workspace_id = p_workspace_id
     and c.id = any (v_connections)
   order by c.id
     for no key update;
end;
$$;

create or replace function private.lock_agent_access_in_tx(p_agent_id uuid)
returns table (display_name text, owner_participant_id uuid, profile_revision integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
begin
  if private.current_principal_kind() is distinct from 'human'
     or not private.is_workspace_admin()
     or not private.is_workspace_writable(v_workspace_id) then
    return;
  end if;
  perform private.lock_agent_access(v_workspace_id, p_agent_id);
  return query
    select p.display_name, p.owner_participant_id, p.profile_revision
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_agent_id
       and p.kind = 'agent'
       for no key update;
end;
$$;

create or replace function private.lock_own_direct_messages_in_tx(p_conversation_ids uuid[])
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  select c.id
    from public.conversations c
   where c.workspace_id = private.current_workspace_id()
     and c.id = any (p_conversation_ids)
     and c.kind = 'dm'
     and private.current_participant_id()::text = any (pg_catalog.string_to_array(c.dm_pair_key, ':'))
   order by c.id
     for no key update
$$;

create or replace function private.end_agent_access(
  p_workspace_id uuid,
  p_agent_id uuid,
  p_actor_participant_id uuid,
  p_reason text,
  p_end_unknown_maker boolean
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_access record;
  v_binding_id uuid;
  v_credentials uuid[];
  v_connections uuid[] := '{}';
  v_subscription record;
  v_now timestamptz;
  v_ended integer := 0;
begin
  perform private.lock_agent_access(p_workspace_id, p_agent_id);

  select p.owner_participant_id
    into v_owner_id
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = p_agent_id
     and p.kind = 'agent'
     and p.revoked_at is null
     for share;
  if not found then
    return 0;
  end if;

  v_now := pg_catalog.clock_timestamp();

  for v_access in
    select a.access_kind, a.access_id, a.connection_id
      from private.list_agent_access(p_workspace_id, p_agent_id) a
     where v_owner_id is null
        or a.made_by_participant_id <> v_owner_id
        or (a.made_by_participant_id is null and p_end_unknown_maker)
     order by a.access_kind, a.access_id
  loop
    case v_access.access_kind
      when 'code' then
        update private.oauth_authorization_codes o
           set revoked_at = v_now
         where o.code_hash = v_access.access_id;
        perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
          'oauth.authorization_revoked', 'connection', v_access.connection_id,
          pg_catalog.jsonb_build_object('connectionId', v_access.connection_id, 'reason', p_reason));

      when 'sign_in' then
        select coalesce(pg_catalog.array_agg(k.id), '{}')
          into v_credentials
          from private.credentials k
         where k.workspace_id = p_workspace_id
           and k.connection_id = v_access.connection_id
           and k.token_prefix = 'nech_mcp_'
           and k.revoked_at is null
           and k.expires_at > v_now
           and v_access.access_id::uuid = (
             select r.family_id
               from private.oauth_refresh_tokens r
              where r.workspace_id = p_workspace_id
                and r.access_credential_id = k.id
           );
        with ended as (
          update private.oauth_refresh_tokens r
             set revoked_at = v_now, revocation_reason = 'credential_revoked'
           where r.workspace_id = p_workspace_id
             and r.family_id = v_access.access_id::uuid
             and r.revoked_at is null
             and r.consumed_at is null
          returning r.access_credential_id
        )
        select v_credentials || coalesce(pg_catalog.array_agg(e.access_credential_id), '{}')
          into v_credentials
          from ended e;
        update private.credentials k
           set revoked_at = v_now, revoked_by_participant_id = p_actor_participant_id, revoke_reason = p_reason
         where k.workspace_id = p_workspace_id
           and k.id = any (v_credentials)
           and k.revoked_at is null;
        perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
          'oauth.token_revoked', 'oauth_session', v_access.access_id::uuid,
          pg_catalog.jsonb_build_object('connectionId', v_access.connection_id, 'reason', p_reason));

      when 'token' then
        update private.credentials k
           set revoked_at = v_now, revoked_by_participant_id = p_actor_participant_id, revoke_reason = p_reason
         where k.workspace_id = p_workspace_id
           and k.id = v_access.access_id::uuid;
        perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
          'credential.revoked', 'credential', v_access.access_id::uuid,
          pg_catalog.jsonb_build_object('connectionId', v_access.connection_id, 'reason', p_reason));

      when 'secret' then
        update private.connection_secrets s
           set revoked_at = v_now
         where s.workspace_id = p_workspace_id
           and s.id = v_access.access_id::uuid
        returning s.credential_id into v_binding_id;
        update private.credentials k
           set revoked_at = v_now, revoked_by_participant_id = p_actor_participant_id, revoke_reason = p_reason
         where k.workspace_id = p_workspace_id
           and k.id = v_binding_id
           and k.revoked_at is null
           and not exists (
             select 1
               from private.connection_secrets s
              where s.workspace_id = p_workspace_id
                and s.connection_id = v_access.connection_id
                and s.credential_id = v_binding_id
                and s.revoked_at is null
                and (s.not_after is null or s.not_after > v_now)
           );
        perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
          'connection_secret.revoked', 'connection_secret', v_access.access_id::uuid,
          pg_catalog.jsonb_build_object('connectionId', v_access.connection_id, 'reason', p_reason));

      when 'address' then
        update public.connections c
           set destination_url = null
         where c.workspace_id = p_workspace_id
           and c.id = v_access.connection_id;
        perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
          'connection.destination_updated', 'connection', v_access.connection_id,
          pg_catalog.jsonb_build_object('destinationHost', null, 'cleared', true, 'reason', p_reason));
    end case;

    if v_access.access_kind in ('secret', 'address') then
      update public.connections c
         set revoke_reason = p_reason
       where c.workspace_id = p_workspace_id
         and c.id = v_access.connection_id
         and c.transport = 'webhook';
    end if;
    v_connections := pg_catalog.array_append(v_connections, v_access.connection_id);
    v_ended := v_ended + 1;
  end loop;

  if v_owner_id is null or p_end_unknown_maker then
    select coalesce(pg_catalog.array_agg(c.id), '{}')
      into v_connections
      from public.connections c
     where c.workspace_id = p_workspace_id
       and c.participant_id = p_agent_id
       and c.revoked_at is null;
  end if;

  for v_subscription in
    select s.connection_id, s.subscription_id
      from private.end_connection_subscriptions(p_workspace_id, v_connections, p_reason) s
  loop
    perform private.record_agent_access_audit(p_workspace_id, p_actor_participant_id,
      'mcp_events.subscription_revoked', 'connection', v_subscription.connection_id,
      pg_catalog.jsonb_build_object('subscriptionId', v_subscription.subscription_id, 'reason', p_reason));
    v_ended := v_ended + 1;
  end loop;

  return v_ended;
end;
$$;

create or replace function private.end_access_after_owner_change()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if new.owner_participant_id is distinct from old.owner_participant_id then
    perform private.end_agent_access(
      new.workspace_id,
      new.id,
      case when private.current_workspace_id() = new.workspace_id then private.current_participant_id() end,
      'agent_owner_changed',
      true
    );
  end if;
  return new;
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

  if v_kind = 'machine'
     and not (
       private.lock_active_credential(v_ws, private.current_credential_id())
       and private.lock_active_connection(v_ws, v_conn)
     ) then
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

create or replace function private.has_live_outbound_secret(p_workspace_id uuid, p_connection_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from private.connection_secrets s
     where s.workspace_id = p_workspace_id
       and s.connection_id = p_connection_id
       and s.purpose = 'outbound_sign'
       and s.revoked_at is null
       and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
  )
$$;

create or replace function private.clear_ended_access_reason()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'connections' then
    if new.revoke_reason in ('agent_owner_changed', 'made_by_different_person')
       and new.destination_url is not null
       and private.has_live_outbound_secret(new.workspace_id, new.id) then
      new.revoke_reason := null;
    end if;
    return new;
  end if;
  update public.connections c
     set revoke_reason = null
   where c.workspace_id = new.workspace_id
     and c.id = new.connection_id
     and c.revoke_reason in ('agent_owner_changed', 'made_by_different_person')
     and c.destination_url is not null
     and private.has_live_outbound_secret(new.workspace_id, new.connection_id);
  return new;
end;
$$;

create or replace function private.end_foreign_agent_access()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_agent record;
begin
  for v_agent in
    select p.workspace_id, p.id
      from public.participants p
     where p.kind = 'agent'
       and p.revoked_at is null
       and p.owner_participant_id is not null
       and exists (
         select 1
           from private.list_agent_access(p.workspace_id, p.id) a
          where a.made_by_participant_id <> p.owner_participant_id
       )
     order by p.workspace_id, p.id
  loop
    perform private.end_agent_access(v_agent.workspace_id, v_agent.id, null, 'made_by_different_person', false);
  end loop;
end;
$$;

create or replace function private.record_owner_message_not_sent_in_tx(
  p_agent_id uuid,
  p_recipient_id uuid,
  p_reason text
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    raise exception 'only an owner or admin records an owner message' using errcode = '42501';
  end if;
  perform private.record_agent_access_audit(
    private.current_workspace_id(),
    private.current_participant_id(),
    'participant.owner_message_not_sent',
    'participant',
    p_agent_id,
    pg_catalog.jsonb_build_object('recipientParticipantId', p_recipient_id, 'reason', p_reason)
  );
end;
$$;

grant create on schema private to nech_audit_writer, nech_compliance_writer, nech_mcp_events_writer, nech_billing_writer, nech_message_writer;
alter function private.record_agent_access_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.connection_address_maker(uuid, uuid, text) owner to nech_compliance_writer;
alter function private.end_connection_subscriptions(uuid, uuid[], text) owner to nech_mcp_events_writer;
alter function private.list_agent_access(uuid, uuid) owner to nech_billing_writer;
alter function private.lock_agent_access(uuid, uuid) owner to nech_billing_writer;
alter function private.lock_agent_access_in_tx(uuid) owner to nech_billing_writer;
alter function private.end_agent_access(uuid, uuid, uuid, text, boolean) owner to nech_billing_writer;
alter function private.end_access_after_owner_change() owner to nech_billing_writer;
alter function private.record_owner_message_not_sent_in_tx(uuid, uuid, text) owner to nech_billing_writer;
alter function private.lock_own_direct_messages_in_tx(uuid[]) owner to nech_message_writer;
alter function private.end_foreign_agent_access() owner to nech_billing_writer;
alter function private.clear_ended_access_reason() owner to nech_billing_writer;
alter function private.has_live_outbound_secret(uuid, uuid) owner to nech_billing_writer;
revoke create on schema private from nech_audit_writer, nech_compliance_writer, nech_mcp_events_writer, nech_billing_writer, nech_message_writer;

revoke all on function private.record_agent_access_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.connection_address_maker(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.end_connection_subscriptions(uuid, uuid[], text) from public, anon, authenticated, service_role;
revoke all on function private.list_agent_access(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.lock_agent_access(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.lock_agent_access_in_tx(uuid) from public, anon, authenticated, service_role;
revoke all on function private.end_agent_access(uuid, uuid, uuid, text, boolean) from public, anon, authenticated, service_role;
revoke all on function private.end_access_after_owner_change() from public, anon, authenticated, service_role;
revoke all on function private.record_owner_message_not_sent_in_tx(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.lock_own_direct_messages_in_tx(uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.end_foreign_agent_access() from public, anon, authenticated, service_role;
revoke all on function private.clear_ended_access_reason() from public, anon, authenticated, service_role;
revoke all on function private.has_live_outbound_secret(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function private.record_agent_access_audit(uuid, uuid, text, text, uuid, jsonb) to nech_billing_writer;
grant execute on function private.connection_address_maker(uuid, uuid, text) to nech_billing_writer;
grant execute on function private.end_connection_subscriptions(uuid, uuid[], text) to nech_billing_writer;
grant execute on function private.lock_agent_access_in_tx(uuid) to nech_tenant;
grant execute on function private.lock_own_direct_messages_in_tx(uuid[]) to nech_tenant;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_mcp_events_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_mcp_events_writer;
grant execute on function private.current_credential_id() to nech_mcp_events_writer;
grant execute on function private.record_owner_message_not_sent_in_tx(uuid, uuid, text) to nech_tenant;

select private.end_foreign_agent_access();

create or replace trigger connections_clear_ended_access
  before update of destination_url on public.connections
  for each row
  execute function private.clear_ended_access_reason();

create or replace trigger connection_secrets_clear_ended_access
  after insert on private.connection_secrets
  for each row
  execute function private.clear_ended_access_reason();

create or replace trigger participants_withdraw_access
  after update of owner_participant_id on public.participants
  for each row
  execute function private.end_access_after_owner_change();

select private.end_foreign_agent_access();

reset lock_timeout;
