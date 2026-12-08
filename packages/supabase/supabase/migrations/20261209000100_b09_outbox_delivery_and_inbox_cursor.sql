do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_delivery_writer') then
    create role nech_delivery_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_delivery_writer from nech_runtime;
revoke nech_delivery_writer from nech_worker_runtime;
grant nech_delivery_writer to postgres with inherit true, set true;

grant usage on schema public to nech_delivery_writer;
grant usage on schema private to nech_delivery_writer;

do $$
begin
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'deliveries'
       and column_name = 'connection_id'
  ) and exists (select 1 from public.deliveries) then
    raise exception 'B09 cutover requires empty public.deliveries; drain or archive legacy rows before applying'
      using errcode = '55000';
  end if;
end
$$;

alter table public.deliveries
  drop constraint if exists deliveries_status_check,
  drop constraint if exists deliveries_attempt_check,
  add column if not exists connection_id uuid not null,
  add column if not exists lease_token bigint not null default 0,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists expires_at timestamptz not null,
  add column if not exists redrive_generation integer not null default 0,
  add column if not exists last_failure_code text,
  add column if not exists dead_letter_reason text,
  add constraint deliveries_status_check check (status in ('pending', 'leased', 'sent', 'dead_letter')),
  add constraint deliveries_attempt_check check (attempt between 0 and 8),
  add constraint deliveries_lease_token_check check (lease_token >= 0),
  add constraint deliveries_redrive_generation_check check (redrive_generation >= 0),
  add constraint deliveries_lease_check check ((status = 'leased') = (lease_expires_at is not null)),
  add constraint deliveries_dead_reason_check check ((status = 'dead_letter') = (dead_letter_reason is not null)),
  add constraint deliveries_failure_code_check check (
    last_failure_code is null
    or last_failure_code in (
      'HTTP_408',
      'HTTP_429',
      'HTTP_5XX',
      'DNS_FAILURE',
      'TIMEOUT',
      'TRANSPORT_ERROR',
      'HTTP_4XX',
      'HTTP_UNEXPECTED_STATUS',
      'REDIRECT_REFUSED',
      'DESTINATION_SYNTAX',
      'DESTINATION_ADDRESS',
      'RESPONSE_TOO_LARGE',
      'MISSING_SIGNING_SECRET',
      'SECRET_UNREADABLE',
      'TARGET_REVOKED',
      'MAX_ATTEMPTS',
      'TTL_EXPIRED',
      'LEASE_EXPIRED'
    )
  ),
  add constraint deliveries_dead_reason_code_check check (
    dead_letter_reason is null
    or dead_letter_reason in (
      'HTTP_4XX',
      'HTTP_UNEXPECTED_STATUS',
      'REDIRECT_REFUSED',
      'DESTINATION_SYNTAX',
      'DESTINATION_ADDRESS',
      'RESPONSE_TOO_LARGE',
      'MISSING_SIGNING_SECRET',
      'SECRET_UNREADABLE',
      'TARGET_REVOKED',
      'MAX_ATTEMPTS',
      'TTL_EXPIRED'
    )
  ),
  add constraint deliveries_workspace_id_id_key unique (workspace_id, id),
  add constraint deliveries_outbox_connection_key unique (workspace_id, outbox_id, connection_id),
  add constraint deliveries_workspace_connection_fkey foreign key (workspace_id, connection_id)
    references public.connections (workspace_id, id) on delete restrict;

alter table public.deliveries
  alter column status set default 'pending',
  alter column attempt set default 0;

create index if not exists deliveries_due_idx
  on public.deliveries (next_attempt_at)
  where status = 'pending';

create index if not exists deliveries_lease_idx
  on public.deliveries (lease_expires_at)
  where status = 'leased';

create index if not exists deliveries_admin_idx
  on public.deliveries (workspace_id, connection_id, status, created_at desc, id desc);

create index if not exists outbox_events_pending_idx
  on public.outbox_events (created_at)
  where status = 'pending';

create table if not exists private.delivery_attempts (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  delivery_id uuid not null,
  lease_token bigint not null,
  attempt_number integer not null,
  redrive_generation integer not null,
  outcome text not null,
  failure_code text,
  http_status integer,
  started_at timestamptz not null,
  finished_at timestamptz not null default now(),
  constraint delivery_attempts_pkey primary key (id),
  constraint delivery_attempts_lease_key unique (workspace_id, delivery_id, lease_token),
  constraint delivery_attempts_lease_token_check check (lease_token >= 1),
  constraint delivery_attempts_attempt_number_check check (attempt_number between 0 and 8),
  constraint delivery_attempts_redrive_generation_check check (redrive_generation >= 0),
  constraint delivery_attempts_outcome_check check (outcome in ('sent', 'retry', 'dead_letter')),
  constraint delivery_attempts_code_check check (
    failure_code is null
    or failure_code in (
      'HTTP_408',
      'HTTP_429',
      'HTTP_5XX',
      'DNS_FAILURE',
      'TIMEOUT',
      'TRANSPORT_ERROR',
      'HTTP_4XX',
      'HTTP_UNEXPECTED_STATUS',
      'REDIRECT_REFUSED',
      'DESTINATION_SYNTAX',
      'DESTINATION_ADDRESS',
      'RESPONSE_TOO_LARGE',
      'MISSING_SIGNING_SECRET',
      'SECRET_UNREADABLE',
      'TARGET_REVOKED',
      'MAX_ATTEMPTS',
      'TTL_EXPIRED',
      'LEASE_EXPIRED'
    )
  ),
  constraint delivery_attempts_http_status_check check (http_status is null or http_status between 100 and 599),
  constraint delivery_attempts_delivery_fkey foreign key (workspace_id, delivery_id)
    references public.deliveries (workspace_id, id) on delete restrict
);

create index if not exists delivery_attempts_delivery_idx
  on private.delivery_attempts (workspace_id, delivery_id, lease_token desc);

alter table public.inbox_items
  add column if not exists inbox_cursor bigint not null generated always as identity;

create index if not exists inbox_items_recipient_cursor_idx
  on public.inbox_items (workspace_id, recipient_participant_id, inbox_cursor);

create or replace function private.prevent_delivery_attempt_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'delivery_attempts is append-only' using errcode = '42501';
end;
$$;

create or replace function private.record_delivery_audit(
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
  if p_workspace_id is null
     or p_actor_participant_id is null
     or p_entity_id is null
     or p_event_type is distinct from 'delivery.redriven'
     or p_entity_type not in ('delivery', 'connection') then
    raise exception 'invalid delivery audit event' using errcode = '22023';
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

create or replace function private.read_outbound_sign_envelopes(
  p_workspace_id uuid,
  p_connection_id uuid
)
returns table (
  secret_id uuid,
  version integer,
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
    s.id,
    s.version,
    s.key_id,
    s.iv,
    s.ciphertext,
    s.auth_tag
    from private.connection_secrets s
   where p_workspace_id is not null
     and p_connection_id is not null
     and s.workspace_id = p_workspace_id
     and s.connection_id = p_connection_id
     and s.purpose = 'outbound_sign'
     and s.revoked_at is null
     and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
   order by (s.not_after is null) desc, s.version desc, s.id asc
$$;

create or replace function private.refresh_outbox_status(
  p_workspace_id uuid,
  p_outbox_id uuid
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_total integer := 0;
  v_active integer := 0;
  v_dead integer := 0;
  v_next_status text;
begin
  select
    count(*)::integer,
    count(*) filter (where d.status in ('pending', 'leased'))::integer,
    count(*) filter (where d.status = 'dead_letter')::integer
    into v_total, v_active, v_dead
    from public.deliveries d
   where d.workspace_id = p_workspace_id
     and d.outbox_id = p_outbox_id;

  if v_total = 0 then
    v_next_status := 'delivered';
  elsif v_active > 0 then
    v_next_status := 'processing';
  elsif v_dead > 0 then
    v_next_status := 'dead_letter';
  else
    v_next_status := 'delivered';
  end if;

  update public.outbox_events oe
     set status = v_next_status,
         updated_at = pg_catalog.clock_timestamp()
   where oe.workspace_id = p_workspace_id
     and oe.id = p_outbox_id;

  return v_next_status;
end;
$$;

create or replace function private.list_due_outbox_for_worker(
  p_limit integer default 100
)
returns table (
  workspace_id uuid,
  outbox_id uuid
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

  return query
    select due.workspace_id, due.outbox_id
      from (
        select
          oe.workspace_id,
          oe.id as outbox_id,
          oe.created_at as due_at
          from public.outbox_events oe
         where oe.status = 'pending'
        union all
        select
          d.workspace_id,
          d.outbox_id,
          min(
            case
              when d.status = 'pending' then d.next_attempt_at
              else d.lease_expires_at
            end
          ) as due_at
          from public.deliveries d
         where (d.status = 'pending' and d.next_attempt_at <= v_now)
            or (d.status = 'leased' and d.lease_expires_at <= v_now)
         group by d.workspace_id, d.outbox_id
      ) due
     group by due.workspace_id, due.outbox_id
     order by min(due.due_at) asc, due.outbox_id asc
     limit p_limit;
end;
$$;

create or replace function private.expand_outbox_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  target_count integer,
  outbox_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_outbox public.outbox_events%rowtype;
  v_sender_id uuid;
  v_now timestamptz;
  v_existing_count integer := 0;
  v_new_status text;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox_id then
    return query select 'forbidden'::text, 0, null::text;
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = p_outbox_id
   for no key update skip locked;

  if not found then
    if exists (
      select 1
        from public.outbox_events oe
       where oe.workspace_id = v_workspace_id
         and oe.id = p_outbox_id
    ) then
      return query select 'busy'::text, 0, null::text;
      return;
    end if;
    return query select 'not_found'::text, 0, null::text;
    return;
  end if;

  if v_outbox.status <> 'pending' then
    select count(*)::integer
      into v_existing_count
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.outbox_id = p_outbox_id;
    return query select 'already_expanded'::text, v_existing_count, v_outbox.status;
    return;
  end if;

  select m.sender_participant_id
    into v_sender_id
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.id = v_outbox.message_id;

  if v_sender_id is null then
    return query select 'not_found'::text, 0, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  insert into public.deliveries (
    workspace_id,
    outbox_id,
    message_id,
    recipient_participant_id,
    connection_id,
    status,
    attempt,
    lease_token,
    lease_expires_at,
    next_attempt_at,
    expires_at,
    redrive_generation,
    created_at,
    updated_at
  )
  select
    v_workspace_id,
    v_outbox.id,
    v_outbox.message_id,
    cm.participant_id,
    c.id,
    'pending',
    0,
    0,
    null,
    v_now,
    v_outbox.created_at + interval '24 hours',
    0,
    v_now,
    v_now
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
    join public.connections c
      on c.workspace_id = p.workspace_id
     and c.participant_id = p.id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_outbox.conversation_id
     and cm.revoked_at is null
     and cm.participant_id <> v_sender_id
     and p.revoked_at is null
     and p.kind in ('agent', 'service')
     and c.status = 'active'
     and c.revoked_at is null
     and c.destination_url is not null
  on conflict (workspace_id, outbox_id, connection_id) do nothing;

  select count(*)::integer
    into v_existing_count
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = p_outbox_id;

  v_new_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

  return query select 'expanded'::text, v_existing_count, v_new_status;
end;
$$;

create or replace function private.claim_delivery_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  delivery_id uuid,
  lease_token bigint,
  attempt integer,
  connection_id uuid,
  destination_url text,
  recipient_participant_id uuid,
  expires_at timestamptz,
  next_due_at timestamptz,
  dead_letter_reason text,
  outbox_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_outbox public.outbox_events%rowtype;
  v_del public.deliveries%rowtype;
  v_now timestamptz;
  v_next_due timestamptz;
  v_dest_url text;
  v_target_active boolean := false;
  v_has_secret boolean := false;
  v_terminal text;
  v_next_token bigint;
  v_next_attempt integer;
  v_lease_expires timestamptz;
  v_new_outbox_status text;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox_id then
    return query select 'forbidden'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = p_outbox_id
   for no key update skip locked;

  if not found then
    if exists (
      select 1
        from public.outbox_events oe
       where oe.workspace_id = v_workspace_id
         and oe.id = p_outbox_id
    ) then
      return query select 'busy'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
      return;
    end if;
    return query select 'not_found'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, null::timestamptz, null::text, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = p_outbox_id
     and (
       (d.status = 'pending' and d.next_attempt_at <= v_now)
       or (d.status = 'leased' and d.lease_expires_at <= v_now)
     )
   order by coalesce(d.lease_expires_at, d.next_attempt_at) asc, d.id asc
   for update skip locked
   limit 1;

  if not found then
    select min(
      case
        when d.status = 'pending' then d.next_attempt_at
        else d.lease_expires_at
      end
    )
      into v_next_due
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.outbox_id = p_outbox_id
       and d.status in ('pending', 'leased');

    return query select 'none'::text, null::uuid, null::bigint, null::integer, null::uuid, null::text, null::uuid, null::timestamptz, v_next_due, null::text, v_outbox.status;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_del.status = 'leased' then
    insert into private.delivery_attempts (
      workspace_id,
      delivery_id,
      lease_token,
      attempt_number,
      redrive_generation,
      outcome,
      failure_code,
      http_status,
      started_at,
      finished_at
    ) values (
      v_workspace_id,
      v_del.id,
      v_del.lease_token,
      v_del.attempt,
      v_del.redrive_generation,
      'retry',
      'LEASE_EXPIRED',
      null,
      coalesce(v_del.updated_at, v_now),
      v_now
    );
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

  if not v_target_active then
    v_terminal := 'TARGET_REVOKED';
  elsif v_del.expires_at <= v_now then
    v_terminal := 'TTL_EXPIRED';
  elsif v_del.attempt >= 8 then
    v_terminal := 'MAX_ATTEMPTS';
  else
    select exists (
      select 1
        from private.read_outbound_sign_envelopes(v_workspace_id, v_del.connection_id)
    ) into v_has_secret;
    if not v_has_secret then
      v_terminal := 'MISSING_SIGNING_SECRET';
    end if;
  end if;

  v_next_token := v_del.lease_token + 1;

  if v_terminal is not null then
    update public.deliveries d
       set status = 'dead_letter',
           lease_token = v_next_token,
           lease_expires_at = null,
           last_failure_code = v_terminal,
           dead_letter_reason = v_terminal,
           updated_at = v_now
     where d.workspace_id = v_workspace_id
       and d.id = v_del.id;

    insert into private.delivery_attempts (
      workspace_id,
      delivery_id,
      lease_token,
      attempt_number,
      redrive_generation,
      outcome,
      failure_code,
      http_status,
      started_at,
      finished_at
    ) values (
      v_workspace_id,
      v_del.id,
      v_next_token,
      v_del.attempt,
      v_del.redrive_generation,
      'dead_letter',
      v_terminal,
      null,
      v_now,
      v_now
    );

    v_new_outbox_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

    return query
      select
        'dead_lettered'::text,
        v_del.id,
        v_next_token,
        v_del.attempt,
        v_del.connection_id,
        null::text,
        v_del.recipient_participant_id,
        v_del.expires_at,
        null::timestamptz,
        v_terminal,
        v_new_outbox_status;
    return;
  end if;

  v_next_attempt := v_del.attempt + 1;
  v_lease_expires := v_now + interval '90 seconds';

  update public.deliveries d
     set status = 'leased',
         lease_token = v_next_token,
         attempt = v_next_attempt,
         lease_expires_at = v_lease_expires,
         updated_at = v_now
   where d.workspace_id = v_workspace_id
     and d.id = v_del.id;

  v_new_outbox_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

  return query
    select
      'claimed'::text,
      v_del.id,
      v_next_token,
      v_next_attempt,
      v_del.connection_id,
      v_dest_url,
      v_del.recipient_participant_id,
      v_del.expires_at,
      null::timestamptz,
      null::text,
      v_new_outbox_status;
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

create or replace function private.complete_delivery_in_tx(
  p_delivery_id uuid,
  p_lease_token bigint,
  p_verdict text,
  p_failure_code text,
  p_http_status integer,
  p_retry_delay_ms integer,
  p_started_at timestamptz
)
returns table (
  outcome text,
  status text,
  outbox_status text,
  next_attempt_at timestamptz,
  dead_letter_reason text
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
  v_now timestamptz;
  v_next_status text;
  v_attempt_outcome text;
  v_dead_reason text := null;
  v_last_failure text := null;
  v_next_attempt timestamptz := null;
  v_updated_rows integer := 0;
  v_outbox_status text;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null then
    return query select 'forbidden'::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;

  if p_delivery_id is null
     or p_lease_token is null
     or p_lease_token < 1
     or p_started_at is null
     or p_verdict is null
     or p_verdict not in ('sent', 'transient', 'terminal')
     or (p_http_status is not null and (p_http_status < 100 or p_http_status > 599)) then
    raise exception 'invalid complete_delivery_in_tx arguments' using errcode = '22023';
  end if;

  if p_verdict = 'sent' then
    if p_failure_code is not null
       or p_retry_delay_ms is not null
       or p_http_status is null
       or p_http_status < 200
       or p_http_status > 299 then
      raise exception 'invalid sent completion arguments' using errcode = '22023';
    end if;
  elsif p_verdict = 'transient' then
    if p_failure_code is null
       or p_failure_code not in ('HTTP_408', 'HTTP_429', 'HTTP_5XX', 'DNS_FAILURE', 'TIMEOUT', 'TRANSPORT_ERROR')
       or p_retry_delay_ms is null
       or p_retry_delay_ms < 15000
       or p_retry_delay_ms > 900000 then
      raise exception 'invalid transient completion arguments' using errcode = '22023';
    end if;
  else
    if p_failure_code is null
       or p_failure_code not in (
         'HTTP_4XX',
         'HTTP_UNEXPECTED_STATUS',
         'REDIRECT_REFUSED',
         'DESTINATION_SYNTAX',
         'DESTINATION_ADDRESS',
         'RESPONSE_TOO_LARGE',
         'MISSING_SIGNING_SECRET',
         'SECRET_UNREADABLE',
         'TARGET_REVOKED'
       )
       or p_retry_delay_ms is not null then
      raise exception 'invalid terminal completion arguments' using errcode = '22023';
    end if;
  end if;

  perform 1
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = v_auth_outbox_id
   for no key update;

  if not found then
    return query select 'stale_lease'::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = v_auth_outbox_id
     and d.id = p_delivery_id
   for update;

  if not found
     or v_del.lease_token <> p_lease_token
     or v_del.status <> 'leased' then
    return query select 'stale_lease'::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_verdict = 'sent' then
    v_next_status := 'sent';
    v_attempt_outcome := 'sent';
    v_last_failure := null;
    v_dead_reason := null;
    v_next_attempt := v_del.next_attempt_at;
  elsif p_verdict = 'terminal' then
    v_next_status := 'dead_letter';
    v_attempt_outcome := 'dead_letter';
    v_last_failure := p_failure_code;
    v_dead_reason := p_failure_code;
    v_next_attempt := v_del.next_attempt_at;
  else
    v_last_failure := p_failure_code;
    v_next_attempt := v_now + (p_retry_delay_ms * interval '1 millisecond');
    if v_del.attempt >= 8 then
      v_next_status := 'dead_letter';
      v_attempt_outcome := 'dead_letter';
      v_dead_reason := 'MAX_ATTEMPTS';
      v_next_attempt := v_del.next_attempt_at;
    elsif v_del.expires_at <= v_now or v_next_attempt > v_del.expires_at then
      v_next_status := 'dead_letter';
      v_attempt_outcome := 'dead_letter';
      v_dead_reason := 'TTL_EXPIRED';
      v_next_attempt := v_del.next_attempt_at;
    else
      v_next_status := 'pending';
      v_attempt_outcome := 'retry';
      v_dead_reason := null;
    end if;
  end if;

  update public.deliveries d
     set status = v_next_status,
         lease_expires_at = null,
         next_attempt_at = v_next_attempt,
         last_failure_code = v_last_failure,
         dead_letter_reason = v_dead_reason,
         updated_at = v_now
   where d.workspace_id = v_workspace_id
     and d.outbox_id = v_auth_outbox_id
     and d.id = p_delivery_id
     and d.lease_token = p_lease_token
     and d.status = 'leased';

  get diagnostics v_updated_rows = row_count;
  if v_updated_rows = 0 then
    return query select 'stale_lease'::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;

  insert into private.delivery_attempts (
    workspace_id,
    delivery_id,
    lease_token,
    attempt_number,
    redrive_generation,
    outcome,
    failure_code,
    http_status,
    started_at,
    finished_at
  ) values (
    v_workspace_id,
    p_delivery_id,
    p_lease_token,
    v_del.attempt,
    v_del.redrive_generation,
    v_attempt_outcome,
    coalesce(v_dead_reason, v_last_failure),
    p_http_status,
    p_started_at,
    v_now
  );

  v_outbox_status := private.refresh_outbox_status(v_workspace_id, v_auth_outbox_id);

  return query
    select
      'ok'::text,
      v_next_status,
      v_outbox_status,
      case when v_next_status = 'pending' then v_next_attempt else null::timestamptz end,
      v_dead_reason;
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
  v_anchor_created_at timestamptz;
  v_anchor_id uuid;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_limit is null
     or p_limit < 1
     or p_limit > 100
     or (p_status is not null and p_status not in ('pending', 'leased', 'sent', 'dead_letter')) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::integer, null::integer, null::timestamptz, null::timestamptz, null::text, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_before_id is not null then
    select d.created_at, d.id
      into v_anchor_created_at, v_anchor_id
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_before_id;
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
     where d.workspace_id = v_workspace_id
       and (p_status is null or d.status = p_status)
       and (p_connection_id is null or d.connection_id = p_connection_id)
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
  v_caller_ok boolean := false;
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_conn record;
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
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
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

  select true
    into v_caller_ok
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.role in ('owner', 'admin')
     and p.revoked_at is null
   for share;

  if coalesce(v_caller_ok, false) is false
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  if p_delivery_id is not null then
    select *
      into v_del
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.id = p_delivery_id;

    if not found then
      return query select 'not_found'::text, null::uuid, '[]'::jsonb, 0, false;
      return;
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
         and p.kind in ('agent', 'service')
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

  select c.id, c.participant_id, c.status, c.revoked_at, c.destination_url
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, '[]'::jsonb, 0, false;
    return;
  end if;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id
       and p.revoked_at is null
       and p.kind in ('agent', 'service')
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
       and p.kind in ('agent', 'service')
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
      oe.conversation_id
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
       )
  ) into v_has_more;

  return query select 'ok'::text, p_connection_id, v_redriven_items, v_skipped, v_has_more;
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
  v_next_sequence bigint;
  v_new_message_id uuid;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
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

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  v_new_message_id := pg_catalog.gen_random_uuid();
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
    posted_at,
    thread_root_message_id,
    broadcast_to_channel,
    revision_count,
    edited_at,
    deleted_at,
    deleted_by_participant_id
  ) values (
    v_new_message_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    v_next_sequence,
    p_idempotency_key,
    p_payload_hash,
    p_blocks,
    v_posted_at,
    p_thread_root_message_id,
    p_broadcast_to_channel,
    0,
    null,
    null,
    null
  );

  if coalesce(pg_catalog.array_length(v_mention_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id
    )
    select
      v_workspace_id,
      p_conversation_id,
      v_new_message_id,
      pid
      from pg_catalog.unnest(v_mention_ids) as pid;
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
    v_new_message_id,
    cm.participant_id
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and p.revoked_at is null
     and cm.participant_id <> v_caller_id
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
    v_new_message_id,
    'message.appended',
    'pending'
  );

  return query
    select
      'ok'::text,
      v_new_message_id,
      v_next_sequence,
      v_posted_at,
      v_new_outbox_id,
      v_inbox_count,
      false,
      p_thread_root_message_id,
      p_broadcast_to_channel;
end;
$$;

grant create on schema private to nech_audit_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer;

alter function private.prevent_delivery_attempt_mutation() owner to nech_audit_writer;
alter function private.record_delivery_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.read_outbound_sign_envelopes(uuid, uuid) owner to nech_connection_writer;
alter function private.refresh_outbox_status(uuid, uuid) owner to nech_delivery_writer;
alter function private.list_due_outbox_for_worker(integer) owner to nech_delivery_writer;
alter function private.expand_outbox_in_tx(uuid) owner to nech_delivery_writer;
alter function private.claim_delivery_in_tx(uuid) owner to nech_delivery_writer;
alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;
alter function private.complete_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz) owner to nech_delivery_writer;
alter function private.list_deliveries_in_tx(text, uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.redrive_deliveries_in_tx(uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text) owner to nech_message_writer;

revoke create on schema private from nech_audit_writer, nech_connection_writer, nech_delivery_writer, nech_message_writer;

revoke all on function private.prevent_delivery_attempt_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.record_delivery_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;
revoke all on function private.read_outbound_sign_envelopes(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer;
revoke all on function private.refresh_outbox_status(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.list_due_outbox_for_worker(integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.expand_outbox_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.claim_delivery_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.load_delivery_payload_in_tx(uuid, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.complete_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.list_deliveries_in_tx(text, uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;
revoke all on function private.redrive_deliveries_in_tx(uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer;

grant execute on function private.read_uuid_claim(text) to nech_delivery_writer;
grant execute on function private.current_workspace_id() to nech_delivery_writer;
grant execute on function private.current_participant_id() to nech_delivery_writer;
grant execute on function private.current_outbox_id() to nech_delivery_writer;
grant execute on function private.current_principal_kind() to nech_delivery_writer;
grant execute on function private.is_active_principal() to nech_delivery_writer;
grant execute on function private.has_scope(text) to nech_delivery_writer;
grant execute on function private.is_workspace_admin() to nech_delivery_writer;
grant execute on function private.read_outbound_sign_envelopes(uuid, uuid) to nech_delivery_writer;
grant execute on function private.record_delivery_audit(uuid, uuid, text, text, uuid, jsonb) to nech_delivery_writer;

grant execute on function private.list_due_outbox_for_worker(integer) to nech_worker_runtime;
grant execute on function private.expand_outbox_in_tx(uuid) to nech_worker;
grant execute on function private.claim_delivery_in_tx(uuid) to nech_worker;
grant execute on function private.load_delivery_payload_in_tx(uuid, bigint) to nech_worker;
grant execute on function private.complete_delivery_in_tx(uuid, bigint, text, text, integer, integer, timestamptz) to nech_worker;
grant execute on function private.list_deliveries_in_tx(text, uuid, uuid, integer) to nech_tenant;
grant execute on function private.redrive_deliveries_in_tx(uuid, uuid, integer) to nech_tenant;

alter table private.delivery_attempts enable row level security;
alter table private.delivery_attempts force row level security;

drop trigger if exists delivery_attempts_prevent_mutation on private.delivery_attempts;
create trigger delivery_attempts_prevent_mutation before update or delete on private.delivery_attempts for each row execute function private.prevent_delivery_attempt_mutation();

revoke update (status, attempts, updated_at) on table public.outbox_events from nech_worker;
revoke update on table public.outbox_events from nech_worker;
revoke insert, update (status, attempt, updated_at) on table public.deliveries from nech_worker;
revoke insert, update on table public.deliveries from nech_worker;

drop policy if exists outbox_events_update_worker on public.outbox_events;
drop policy if exists deliveries_insert_worker on public.deliveries;
drop policy if exists deliveries_update_worker on public.deliveries;

drop policy if exists outbox_events_select_delivery_writer on public.outbox_events;
create policy outbox_events_select_delivery_writer on public.outbox_events
  for select to nech_delivery_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists outbox_events_update_delivery_writer on public.outbox_events;
create policy outbox_events_update_delivery_writer on public.outbox_events
  for update to nech_delivery_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists deliveries_select_delivery_writer on public.deliveries;
create policy deliveries_select_delivery_writer on public.deliveries
  for select to nech_delivery_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists deliveries_insert_delivery_writer on public.deliveries;
create policy deliveries_insert_delivery_writer on public.deliveries
  for insert to nech_delivery_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists deliveries_update_delivery_writer on public.deliveries;
create policy deliveries_update_delivery_writer on public.deliveries
  for update to nech_delivery_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists delivery_attempts_select_delivery_writer on private.delivery_attempts;
create policy delivery_attempts_select_delivery_writer on private.delivery_attempts
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists delivery_attempts_insert_delivery_writer on private.delivery_attempts;
create policy delivery_attempts_insert_delivery_writer on private.delivery_attempts
  for insert to nech_delivery_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists connections_select_delivery_writer on public.connections;
create policy connections_select_delivery_writer on public.connections
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_delivery_writer on public.participants;
create policy participants_select_delivery_writer on public.participants
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_lock_delivery_writer on public.participants;
create policy participants_update_lock_delivery_writer on public.participants
  for update to nech_delivery_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversation_members_select_delivery_writer on public.conversation_members;
create policy conversation_members_select_delivery_writer on public.conversation_members
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_select_delivery_writer on public.messages;
create policy messages_select_delivery_writer on public.messages
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists message_mentions_select_delivery_writer on public.message_mentions;
create policy message_mentions_select_delivery_writer on public.message_mentions
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversations_select_delivery_writer on public.conversations;
create policy conversations_select_delivery_writer on public.conversations
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists channels_select_delivery_writer on public.channels;
create policy channels_select_delivery_writer on public.channels
  for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

revoke all on table private.delivery_attempts from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer;

grant select, update (status, updated_at) on table public.outbox_events to nech_delivery_writer;
grant select, insert, update (status, attempt, lease_token, lease_expires_at, next_attempt_at, expires_at, redrive_generation, last_failure_code, dead_letter_reason, updated_at) on table public.deliveries to nech_delivery_writer;
grant select, insert on table private.delivery_attempts to nech_delivery_writer;
grant select (id, workspace_id, participant_id, status, revoked_at, destination_url) on table public.connections to nech_delivery_writer;
grant select (id, workspace_id, kind, role, display_name, revoked_at), update (revoked_at) on table public.participants to nech_delivery_writer;
grant select (workspace_id, conversation_id, participant_id, revoked_at) on table public.conversation_members to nech_delivery_writer;
grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, blocks, posted_at, thread_root_message_id, broadcast_to_channel, revision_count, edited_at, deleted_at) on table public.messages to nech_delivery_writer;
grant select (workspace_id, message_id, mentioned_participant_id) on table public.message_mentions to nech_delivery_writer;
grant select (id, workspace_id, kind) on table public.conversations to nech_delivery_writer;
grant select (workspace_id, conversation_id, slug, name) on table public.channels to nech_delivery_writer;
