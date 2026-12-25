set lock_timeout = '5s';

do $$ begin
  lock table private.credentials in share row exclusive mode;
  lock table private.oauth_refresh_tokens in share row exclusive mode;
end $$;

create index if not exists oauth_refresh_tokens_live_family_idx
  on private.oauth_refresh_tokens (family_id)
  where revoked_at is null and consumed_at is null;

alter table private.mcp_event_subscriptions
  add column if not exists credential_id uuid null;

create index if not exists mcp_event_subscriptions_credential_idx
  on private.mcp_event_subscriptions (workspace_id, credential_id)
  where credential_id is not null;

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
    'mcp_events.subscription_created',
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

create or replace function private.subscription_access_continues(p_workspace_id uuid, p_credential_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_credential_id is null or exists (
    select 1
      from private.credentials k
     where k.workspace_id = p_workspace_id
       and k.id = p_credential_id
       and k.revoked_at is null
       and (
         k.expires_at is null
         or k.expires_at > pg_catalog.clock_timestamp()
         or exists (
           select 1
             from private.oauth_refresh_tokens made
             join private.oauth_refresh_tokens r
               on r.workspace_id = made.workspace_id
              and r.family_id = made.family_id
             join private.credentials paired
               on paired.workspace_id = r.workspace_id
              and paired.id = r.access_credential_id
            where made.workspace_id = k.workspace_id
              and made.access_credential_id = k.id
              and r.revoked_at is null
              and r.consumed_at is null
              and r.expires_at > pg_catalog.clock_timestamp()
              and paired.revoked_at is null
         )
       )
  )
$$;

create or replace function private.record_event_subscription_audit()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_starts boolean := tg_op = 'INSERT';
  v_previous_credential_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.revoked_at is not null then
      if old.revoked_at is not null or new.revoke_reason in ('agent_owner_changed', 'made_by_different_person') then
        return null;
      end if;
    else
      v_previous_credential_id := old.credential_id;
      v_starts := old.revoked_at is not null
        or old.expires_at <= pg_catalog.clock_timestamp()
        or new.credential_id is distinct from old.credential_id;
      if not v_starts then
        return null;
      end if;
    end if;
  end if;

  perform private.record_agent_access_audit(
    new.workspace_id,
    case when v_starts or new.revoke_reason = 'unsubscribed' then new.owner_participant_id end,
    case when v_starts then 'mcp_events.subscription_created' else 'mcp_events.subscription_revoked' end,
    case new.principal_kind when 'machine' then 'connection' when 'external-contact' then 'contact' else 'participant' end,
    case new.principal_kind when 'machine' then new.connection_id when 'external-contact' then new.contact_id else new.owner_participant_id end,
    pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
      'subscriptionId', new.id,
      'eventName', new.event_name,
      'conversation_id', new.conversation_id,
      'callbackHost', new.callback_host,
      'payloadMode', new.payload_mode,
      'credentialId', new.credential_id,
      'previousCredentialId', v_previous_credential_id,
      'expiresAt', case when v_starts then new.expires_at end,
      'reason', new.revoke_reason
    ))
  );
  return null;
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
     or private.current_auth_mode() = 'adapter'
     or not private.is_active_principal() then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if (v_kind <> 'human' and not private.lock_active_credential(v_ws, private.current_credential_id()))
     or (v_kind = 'machine' and not private.lock_active_connection(v_ws, v_conn)) then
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
     and s.expires_at > v_now
     and private.subscription_access_continues(s.workspace_id, s.credential_id);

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
  v_credential uuid := case when private.current_principal_kind() <> 'human' then private.current_credential_id() end;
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
     or private.current_auth_mode() = 'adapter'
     or not private.is_active_principal() then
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
     and s.id <> p_id and s.revoked_at is null and s.expires_at > v_now
     and private.subscription_access_continues(s.workspace_id, s.credential_id);
  if v_active_count >= 32 then
    return query select 'cap_reached'::text, null::text, null::integer, null::timestamptz, null::timestamptz;
    return;
  end if;

  insert into private.mcp_event_subscriptions (
    id, workspace_id, owner_key, owner_participant_id, principal_kind,
    connection_id, contact_id, credential_id, bound_scopes, payload_mode, event_name,
    conversation_id, canonical_arguments_json, callback_url, callback_host,
    generation, secret_sha256, secret_key_id, secret_iv, secret_ciphertext, secret_auth_tag,
    prev_secret_sha256, prev_secret_key_id, prev_secret_iv, prev_secret_ciphertext, prev_secret_auth_tag,
    prev_overlap_until, expires_at, refresh_before, revoked_at, revoke_reason, created_at, updated_at
  ) values (
    p_id, v_ws, p_owner_key, v_actor, v_kind,
    case when v_kind = 'machine' then v_conn else null end,
    case when v_kind = 'external-contact' then v_contact else null end,
    v_credential,
    p_bound_scopes,
    v_effective_mode,
    p_event_name, p_conversation_id, p_canonical_arguments_json, p_callback_url, p_callback_host,
    1, p_secret_sha256, p_secret_key_id, p_secret_iv, p_secret_ciphertext, p_secret_auth_tag,
    null, null, null, null, null, null,
    p_expires_at, p_refresh_before, null, null, pg_catalog.now(), v_now
  )
  on conflict (workspace_id, id) do update set
    credential_id = excluded.credential_id,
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
        or not private.subscription_access_continues(
          private.mcp_event_subscriptions.workspace_id, private.mcp_event_subscriptions.credential_id)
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
    with matched as materialized (
    select s.id, s.generation, s.event_name, s.owner_participant_id,
           s.principal_kind, s.connection_id, s.contact_id, s.credential_id, s.bound_scopes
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
    ), ended as materialized (
      select t.credential_id
        from (select distinct m.credential_id from matched m) t
       where not private.subscription_access_continues(v_ws, t.credential_id)
    )
    select m.*
      from matched m
     where not exists (select 1 from ended e where e.credential_id = m.credential_id)
     order by m.id asc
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

  select coalesce(s.connection_id, s.contact_id, s.owner_participant_id)
    into v_bucket_subject
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = v_del.subscription_id;
  perform pg_catalog.pg_advisory_xact_lock(9195, pg_catalog.hashtext(v_bucket_subject::text));
  v_now := pg_catalog.clock_timestamp();

  select *
    into v_sub
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = v_del.subscription_id;

  if v_dlq_reason is null and (not found or v_sub.revoked_at is not null or v_sub.expires_at <= v_now) then
    v_dlq_reason := 'subscription_inactive';
  end if;

  if v_dlq_reason is null and not private.subscription_access_continues(v_ws, v_sub.credential_id) then
    v_dlq_reason := 'access_ended';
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

grant create on schema private to nech_billing_writer;
alter function private.subscription_access_continues(uuid, uuid) owner to nech_billing_writer;
alter function private.record_event_subscription_audit() owner to nech_billing_writer;
revoke create on schema private from nech_billing_writer;

revoke all on function private.subscription_access_continues(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function private.record_event_subscription_audit() from public, anon, authenticated, service_role;
grant execute on function private.subscription_access_continues(uuid, uuid) to nech_mcp_events_writer;
grant execute on function private.is_active_principal() to nech_mcp_events_writer;

create or replace trigger mcp_event_subscriptions_audit
  after insert or update on private.mcp_event_subscriptions
  for each row
  execute function private.record_event_subscription_audit();

alter table private.mcp_event_subscriptions
  drop constraint if exists mcp_event_subscriptions_credential_fkey;
alter table private.mcp_event_subscriptions
  add constraint mcp_event_subscriptions_credential_fkey foreign key (workspace_id, credential_id)
    references private.credentials (workspace_id, id) on delete cascade;

reset lock_timeout;
