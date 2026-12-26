set lock_timeout = '5s';

alter table private.upload_addresses
  add column if not exists purpose text not null default 'link',
  add column if not exists request_key text null,
  add column if not exists declared_size_bytes bigint null,
  add column if not exists description text null,
  add column if not exists closed_at timestamptz null;

alter table private.upload_addresses drop constraint if exists upload_addresses_purpose_check;
alter table private.upload_addresses add constraint upload_addresses_purpose_check check (
  purpose in ('link', 'app')
  and (purpose = 'app') = (request_key is not null)
  and (purpose = 'app') = (declared_size_bytes is not null)
  and (purpose = 'link' or principal_kind in ('human', 'external-contact'))
  and (request_key is null or pg_catalog.char_length(request_key) between 1 and 256)
  and (declared_size_bytes is null or declared_size_bytes between 1 and 26214400)
  and (description is null or (purpose = 'app' and pg_catalog.char_length(description) between 1 and 2000))
);

alter table private.upload_addresses drop constraint if exists upload_addresses_closed_check;
alter table private.upload_addresses add constraint upload_addresses_closed_check check (
  closed_at is null or (purpose = 'app' and used_at is null)
);

create unique index if not exists upload_addresses_open_request_key
  on private.upload_addresses (workspace_id, conversation_id, owner_participant_id, request_key)
  where purpose = 'app' and used_at is null and closed_at is null;

create or replace function private.app_upload_bytes_today(p_owner_participant_id uuid, p_except_address_id uuid)
returns bigint
language sql
volatile
security definer
set search_path = ''
as $$
  with owner as (
    select p.workspace_id, p.id, p.user_id
      from public.participants p
     where p.id = p_owner_participant_id
  ), same_person as (
    select owner.workspace_id, owner.id from owner
    union
    select p.workspace_id, p.id
      from owner
      join public.participants p
        on p.user_id = owner.user_id
       and p.kind = 'human'
       and p.revoked_at is null
  )
  select coalesce(pg_catalog.sum(case
           when a.used_size_bytes is not null then a.used_size_bytes
           when a.closed_at is null
            and a.expires_at > pg_catalog.clock_timestamp() - interval '3 minutes'
            and a.id is distinct from p_except_address_id then a.declared_size_bytes
         end), 0)::bigint
    from same_person
    join private.upload_addresses a
      on a.workspace_id = same_person.workspace_id
     and a.owner_participant_id = same_person.id
     and a.purpose = 'app'
     and a.created_at > pg_catalog.clock_timestamp() - interval '24 hours'
$$;

create or replace function private.upload_refusal(
  p_workspace_id uuid,
  p_owner_participant_id uuid,
  p_is_guest boolean,
  p_purpose text,
  p_except_address_id uuid,
  p_more_bytes bigint,
  p_bytes_a_day bigint,
  p_workspace_bytes bigint,
  p_guest_bytes bigint
)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  with held as (
    select coalesce(pg_catalog.sum(a.used_size_bytes) filter (where a.purpose = 'link'), 0) as link_bytes,
           coalesce(pg_catalog.sum(a.used_size_bytes) filter (where a.principal_kind = 'external-contact'), 0) as guest_bytes
      from private.upload_addresses a
      join public.artefact_versions av
        on av.workspace_id = a.workspace_id
       and av.id = a.used_version_id
       and av.storage_deleted_at is null
     where a.workspace_id = p_workspace_id
  ), today as (
    select coalesce(pg_catalog.sum(a.used_size_bytes) filter (where p_is_guest or p_purpose = 'link'), 0)
           + case when p_is_guest or p_purpose = 'app'
               then private.app_upload_bytes_today(p_owner_participant_id, p_except_address_id)
               else 0
             end as bytes
      from private.upload_addresses a
     where a.workspace_id = p_workspace_id
       and a.owner_participant_id = p_owner_participant_id
       and a.purpose = 'link'
       and a.created_at > pg_catalog.clock_timestamp() - interval '24 hours'
  )
  select case
    when today.bytes + p_more_bytes > p_bytes_a_day then 'too_many_today'
    when p_is_guest and held.guest_bytes + p_more_bytes > p_guest_bytes then 'guests_full'
    when p_purpose = 'link' and held.link_bytes + p_more_bytes > p_workspace_bytes then 'workspace_full'
  end
    from held, today
$$;

create or replace function private.create_upload_address_in_tx(
  p_token_hash text,
  p_conversation_id uuid,
  p_title text,
  p_filename text,
  p_declared_mime_type text,
  p_life_seconds integer,
  p_open_limit integer,
  p_files_a_day integer,
  p_bytes_a_day bigint,
  p_workspace_bytes bigint,
  p_guest_bytes bigint
)
returns table (
  outcome text,
  address_id uuid,
  artefact_id uuid,
  expires_at timestamptz,
  certain_until timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_owner_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_now timestamptz;
  v_allowed text;
  v_open bigint;
  v_files bigint;
  v_refusal text;
  v_credential_end timestamptz;
  v_address private.upload_addresses%rowtype;
begin
  if p_token_hash is null
     or p_life_seconds is null or p_life_seconds not between 60 and 3600
     or p_open_limit is null or p_files_a_day is null or p_bytes_a_day is null
     or p_workspace_bytes is null or p_guest_bytes is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  select f.outcome
    into v_allowed
    from private.preflight_publish_artefact_in_tx(
      p_conversation_id, null, true, null, null, p_title, null, p_filename,
      p_declared_mime_type, p_declared_mime_type, 1, pg_catalog.repeat('0', 64),
      'upload-address:' || p_token_hash
    ) f;
  if v_allowed is distinct from 'ready' then
    return query select coalesce(v_allowed, 'invalid_input'), null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9251, pg_catalog.hashtext(v_owner_id::text));
  v_now := pg_catalog.clock_timestamp();

  select pg_catalog.count(*) filter (where a.used_at is null and a.expires_at > v_now and a.try_count < 10),
         pg_catalog.count(*) filter (
           where a.expires_at > v_now or a.try_count > 0
         )
    into v_open, v_files
    from private.upload_addresses a
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.purpose = 'link'
     and a.created_at > v_now - interval '24 hours';
  if v_open >= p_open_limit then
    return query select 'too_many_open'::text, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;
  if v_files >= p_files_a_day then
    return query select 'too_many_today'::text, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;
  v_refusal := private.upload_refusal(
    v_workspace_id, v_owner_id, v_kind = 'external-contact', 'link', null, 1, p_bytes_a_day, p_workspace_bytes, p_guest_bytes
  );
  if v_refusal is not null then
    return query select v_refusal, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_kind <> 'human' then
    select l.expires_at
      into v_credential_end
      from private.live_credential_in_tx(v_workspace_id, v_credential_id) l;
  end if;

  insert into private.upload_addresses (
    workspace_id, conversation_id, owner_participant_id, person_participant_id, principal_kind,
    credential_id, token_hash, title, filename, declared_mime_type, created_at, expires_at
  ) values (
    v_workspace_id, p_conversation_id, v_owner_id,
    (select p.owner_participant_id from public.participants p where p.workspace_id = v_workspace_id and p.id = v_owner_id),
    v_kind,
    case when v_kind = 'human' then null else v_credential_id end,
    p_token_hash, pg_catalog.btrim(p_title, E' \t\r\n'), pg_catalog.btrim(p_filename, E' \t\r\n'),
    pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n')),
    v_now, v_now + pg_catalog.make_interval(secs => p_life_seconds)
  )
  returning * into v_address;

  return query select 'ok'::text, v_address.id, v_address.artefact_id, v_address.expires_at,
    least(v_address.expires_at, v_credential_end);
end;
$$;

create or replace function private.start_app_upload_in_tx(
  p_token_hash text,
  p_request_key text,
  p_conversation_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_size_bytes bigint,
  p_life_seconds integer,
  p_open_limit integer,
  p_starts_a_day integer,
  p_bytes_a_day bigint,
  p_guest_bytes bigint,
  p_all_limit bigint
)
returns table (
  outcome text,
  address_id uuid,
  artefact_id uuid,
  version_id uuid,
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_owner_id uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_filename text := pg_catalog.btrim(p_filename, E' \t\r\n');
  v_now timestamptz;
  v_allowed text;
  v_open bigint;
  v_starts bigint;
  v_refusal text;
  v_credential_end timestamptz;
  v_stored record;
  v_address private.upload_addresses%rowtype;
begin
  if v_kind is null or v_kind not in ('human', 'external-contact') then
    return query select 'forbidden_principal'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  if p_token_hash is null or p_request_key is null
     or pg_catalog.char_length(p_request_key) not between 1 and 256
     or p_size_bytes is null or p_size_bytes not between 1 and 26214400
     or p_life_seconds is null or p_life_seconds not between 60 and 3600
     or p_open_limit is null or p_starts_a_day is null or p_bytes_a_day is null
     or p_guest_bytes is null or p_all_limit is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  if not private.is_active_principal() then
    return query select 'forbidden_principal'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9251, pg_catalog.hashtext(coalesce(p.user_id, p.id)::text))
     from public.participants p
    where p.workspace_id = v_workspace_id
      and p.id = v_owner_id;
  update private.upload_addresses a
     set closed_at = pg_catalog.clock_timestamp()
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.conversation_id = p_conversation_id
     and a.purpose = 'app'
     and a.request_key = p_request_key
     and a.used_at is null
     and a.closed_at is null;

  select av.id, av.artefact_id, av.filename
    into v_stored
    from public.artefact_versions av
    join public.conversation_members cm
      on cm.workspace_id = av.workspace_id
     and cm.conversation_id = av.conversation_id
     and cm.participant_id = av.uploaded_by_participant_id
     and cm.revoked_at is null
   where av.workspace_id = v_workspace_id
     and av.conversation_id = p_conversation_id
     and av.uploaded_by_participant_id = v_owner_id
     and av.idempotency_key = p_request_key;
  if found then
    return query select
      case when v_stored.filename = v_filename then 'stored'::text else 'idempotency_conflict'::text end,
      null::uuid, v_stored.artefact_id, v_stored.id, null::timestamptz;
    return;
  end if;

  select f.outcome
    into v_allowed
    from private.preflight_publish_artefact_in_tx(
      p_conversation_id, null, true, null, null, p_title, p_description, p_filename,
      p_declared_mime_type, p_declared_mime_type, p_size_bytes, pg_catalog.repeat('0', 64),
      p_request_key
    ) f;
  if v_allowed is distinct from 'ready' then
    return query select coalesce(v_allowed, 'invalid_input'), null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  select pg_catalog.count(*) filter (where a.used_at is null and a.closed_at is null and a.expires_at > v_now),
         pg_catalog.count(*)
    into v_open, v_starts
    from private.upload_addresses a
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.purpose = 'app'
     and a.created_at > v_now - interval '24 hours';
  if v_open >= p_open_limit then
    return query select 'too_many_open'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  if v_starts >= p_starts_a_day then
    return query select 'too_many_today'::text, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;
  v_refusal := private.upload_refusal(
    v_workspace_id, v_owner_id, v_kind = 'external-contact', 'app', null, p_size_bytes,
    p_bytes_a_day, 0, p_guest_bytes
  );
  if v_refusal is null and not private.has_storage_for_in_tx(p_size_bytes, p_all_limit) then
    v_refusal := 'all_full';
  end if;
  if v_refusal is not null then
    return query select v_refusal, null::uuid, null::uuid, null::uuid, null::timestamptz;
    return;
  end if;

  if v_kind <> 'human' then
    select l.expires_at
      into v_credential_end
      from private.live_credential_in_tx(v_workspace_id, v_credential_id) l;
  end if;

  insert into private.upload_addresses (
    workspace_id, conversation_id, owner_participant_id, person_participant_id, principal_kind,
    credential_id, token_hash, title, filename, declared_mime_type, created_at, expires_at,
    purpose, request_key, declared_size_bytes, description
  ) values (
    v_workspace_id, p_conversation_id, v_owner_id,
    (select p.owner_participant_id from public.participants p where p.workspace_id = v_workspace_id and p.id = v_owner_id),
    v_kind,
    case when v_kind = 'human' then null else v_credential_id end,
    p_token_hash, pg_catalog.btrim(p_title, E' \t\r\n'), v_filename,
    pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n')),
    v_now, v_now + pg_catalog.make_interval(secs => p_life_seconds),
    'app', p_request_key, p_size_bytes, pg_catalog.btrim(p_description, E' \t\r\n')
  )
  returning * into v_address;

  return query select 'ok'::text, v_address.id, v_address.artefact_id, null::uuid,
    least(v_address.expires_at, v_credential_end);
end;
$$;

create or replace function private.close_app_upload_in_tx(p_conversation_id uuid, p_request_key text)
returns table (outcome text, stored_artefact_id uuid)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_owner_id uuid := private.current_participant_id();
begin
  if coalesce(private.current_principal_kind(), '') not in ('human', 'external-contact') then
    return query select 'forbidden_principal'::text, null::uuid;
    return;
  end if;
  if p_conversation_id is null or p_request_key is null then
    return query select 'invalid_input'::text, null::uuid;
    return;
  end if;

  update private.upload_addresses a
     set closed_at = pg_catalog.clock_timestamp()
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.conversation_id = p_conversation_id
     and a.purpose = 'app'
     and a.request_key = p_request_key
     and a.used_at is null
     and a.closed_at is null;

  return query select 'ok'::text, (
    select av.artefact_id
      from public.artefact_versions av
      join public.conversation_members cm
        on cm.workspace_id = av.workspace_id
       and cm.conversation_id = av.conversation_id
       and cm.participant_id = av.uploaded_by_participant_id
       and cm.revoked_at is null
     where av.workspace_id = v_workspace_id
       and av.conversation_id = p_conversation_id
       and av.uploaded_by_participant_id = v_owner_id
       and av.idempotency_key = p_request_key
  );
end;
$$;

create or replace function private.find_upload_address(p_token_hash text, p_grace_seconds integer)
returns table (
  address_id uuid,
  workspace_id uuid,
  workspace_name text,
  conversation_id uuid,
  conversation_kind text,
  conversation_name text,
  owner_participant_id uuid,
  owner_name text,
  owner_kind text,
  principal_kind text,
  user_id uuid,
  credential_id uuid,
  connection_id uuid,
  contact_id uuid,
  credential_expires_at timestamptz,
  artefact_id uuid,
  title text,
  filename text,
  declared_mime_type text,
  expires_at timestamptz,
  state text,
  has_tries_left boolean,
  purpose text,
  request_key text,
  declared_size_bytes bigint,
  description text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    a.id,
    a.workspace_id,
    w.name,
    a.conversation_id,
    c.kind,
    ch.name,
    a.owner_participant_id,
    p.display_name,
    p.kind,
    a.principal_kind,
    p.user_id,
    k.id,
    k.connection_id,
    k.contact_id,
    k.expires_at,
    a.artefact_id,
    a.title,
    a.filename,
    a.declared_mime_type,
    least(a.expires_at, k.expires_at),
    case
      when a.used_at is null then 'open'
      when av.revoked_at is not null or f.revoked_at is not null then 'removed'
      when av.scan_status = 'clean' then 'ready'
      when av.scan_status in ('pending', 'scanning') then 'checking'
      else 'refused'
    end,
    a.try_count < 10,
    a.purpose,
    a.request_key,
    a.declared_size_bytes,
    a.description
  from private.upload_addresses a
  join public.workspaces w
    on w.id = a.workspace_id
  join public.participants p
    on p.workspace_id = a.workspace_id
   and p.id = a.owner_participant_id
   and p.owner_participant_id is not distinct from a.person_participant_id
   and p.revoked_at is null
  join public.conversations c
    on c.workspace_id = a.workspace_id
   and c.id = a.conversation_id
   and c.archived_at is null
  join public.conversation_members cm
    on cm.workspace_id = a.workspace_id
   and cm.conversation_id = a.conversation_id
   and cm.participant_id = a.owner_participant_id
   and cm.revoked_at is null
  left join public.channels ch
    on ch.workspace_id = a.workspace_id
   and ch.conversation_id = a.conversation_id
  left join lateral private.live_credential_in_tx(a.workspace_id, a.credential_id) live on true
  left join private.credentials k
    on k.workspace_id = a.workspace_id
   and k.id = live.credential_id
   and k.participant_id = a.owner_participant_id
  left join public.connections conn
    on conn.workspace_id = a.workspace_id
   and conn.id = k.connection_id
   and conn.participant_id = a.owner_participant_id
   and conn.status = 'active'
   and conn.revoked_at is null
  left join public.contacts ct
    on ct.workspace_id = a.workspace_id
   and ct.id = k.contact_id
   and ct.participant_id = a.owner_participant_id
   and ct.status = 'active'
   and ct.revoked_at is null
  left join public.artefact_versions av
    on av.workspace_id = a.workspace_id
   and av.id = a.used_version_id
  left join public.artefacts f
    on f.workspace_id = a.workspace_id
   and f.id = a.artefact_id
  where a.token_hash = p_token_hash
    and a.closed_at is null
    and p_grace_seconds between 0 and 300
    and a.expires_at > pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => p_grace_seconds)
    and private.is_workspace_writable(a.workspace_id)
    and case a.principal_kind
      when 'human' then p.kind = 'human'
      when 'machine' then conn.id is not null and 'artefacts:write' = any (k.scopes)
      else ct.id is not null and 'artefacts:write' = any (k.scopes) and 'artefacts:write' = any (ct.scopes)
    end
$$;

create or replace function private.read_upload_address(p_token_hash text, p_grace_seconds integer)
returns table (
  address_id uuid,
  workspace_id uuid,
  workspace_name text,
  conversation_id uuid,
  conversation_kind text,
  conversation_name text,
  owner_participant_id uuid,
  owner_name text,
  owner_kind text,
  principal_kind text,
  user_id uuid,
  credential_id uuid,
  connection_id uuid,
  contact_id uuid,
  credential_expires_at timestamptz,
  artefact_id uuid,
  title text,
  filename text,
  declared_mime_type text,
  expires_at timestamptz,
  state text,
  has_tries_left boolean
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    f.address_id,
    f.workspace_id,
    f.workspace_name,
    f.conversation_id,
    f.conversation_kind,
    f.conversation_name,
    f.owner_participant_id,
    f.owner_name,
    f.owner_kind,
    f.principal_kind,
    f.user_id,
    f.credential_id,
    f.connection_id,
    f.contact_id,
    f.credential_expires_at,
    f.artefact_id,
    f.title,
    f.filename,
    f.declared_mime_type,
    f.expires_at,
    f.state,
    f.has_tries_left
  from private.find_upload_address(p_token_hash, p_grace_seconds) f
  where f.purpose = 'link'
$$;

create or replace function private.take_upload_try_in_tx(p_address_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_tries integer;
begin
  select a.try_count
    into v_tries
    from private.upload_addresses a
   where a.workspace_id = private.current_workspace_id()
     and a.owner_participant_id = private.current_participant_id()
     and a.id = p_address_id
     and a.closed_at is null
     for update;
  if not found then
    return query select 'address_unavailable'::text;
    return;
  end if;
  if v_tries >= 10 then
    return query select 'too_many_tries'::text;
    return;
  end if;
  update private.upload_addresses a set try_count = v_tries + 1 where a.id = p_address_id;
  return query select 'ok'::text;
end;
$$;

create or replace function private.begin_upload_try_in_tx(
  p_address_id uuid,
  p_version_id uuid,
  p_size_bytes bigint,
  p_bytes_a_day bigint,
  p_workspace_bytes bigint,
  p_guest_bytes bigint
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_owner_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_refusal text;
  v_address private.upload_addresses%rowtype;
begin
  if p_version_id is null or p_size_bytes is null or p_size_bytes < 1
     or p_bytes_a_day is null or p_workspace_bytes is null or p_guest_bytes is null then
    return query select 'invalid_input'::text;
    return;
  end if;

  select a.*
    into v_address
    from private.upload_addresses a
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.id = p_address_id
     for update;
  v_now := pg_catalog.clock_timestamp();
  if not found or v_address.closed_at is not null or v_address.expires_at <= v_now - interval '3 minutes' then
    return query select 'address_unavailable'::text;
    return;
  end if;
  if v_address.used_at is not null then
    return query select 'already_used'::text;
    return;
  end if;
  if pg_catalog.cardinality(v_address.try_version_ids) >= v_address.try_count then
    return query select 'too_many_tries'::text;
    return;
  end if;
  v_refusal := private.upload_refusal(
    v_workspace_id, v_owner_id, v_address.principal_kind = 'external-contact', v_address.purpose, v_address.id, p_size_bytes,
    p_bytes_a_day, p_workspace_bytes, p_guest_bytes
  );
  if v_refusal is not null then
    return query select v_refusal;
    return;
  end if;

  update private.upload_addresses a
     set try_version_ids = pg_catalog.array_append(a.try_version_ids, p_version_id)
   where a.id = v_address.id;
  return query select 'ok'::text;
end;
$$;

create or replace function private.finish_upload_in_tx(
  p_address_id uuid,
  p_version_id uuid,
  p_bytes_a_day bigint,
  p_workspace_bytes bigint,
  p_guest_bytes bigint
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_owner_id uuid := private.current_participant_id();
  v_address private.upload_addresses%rowtype;
  v_version public.artefact_versions%rowtype;
begin
  if p_version_id is null or p_bytes_a_day is null or p_workspace_bytes is null or p_guest_bytes is null then
    return query select 'invalid_input'::text;
    return;
  end if;

  select a.*
    into v_address
    from private.upload_addresses a
   where a.workspace_id = v_workspace_id
     and a.owner_participant_id = v_owner_id
     and a.id = p_address_id
     for update;
  if not found
     or v_address.closed_at is not null
     or v_address.expires_at <= pg_catalog.clock_timestamp() - interval '30 minutes'
     or not (p_version_id = any (v_address.try_version_ids))
     or not exists (
       select 1
         from public.participants p
        where p.workspace_id = v_workspace_id
          and p.id = v_owner_id
          and p.owner_participant_id is not distinct from v_address.person_participant_id
     ) then
    return query select 'address_unavailable'::text;
    return;
  end if;
  if v_address.used_at is not null then
    return query select 'already_used'::text;
    return;
  end if;

  select av.*
    into v_version
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = p_version_id
     and av.artefact_id = v_address.artefact_id
     and av.conversation_id = v_address.conversation_id
     and av.uploaded_by_participant_id = v_owner_id
     and (v_address.purpose = 'link' or av.idempotency_key = v_address.request_key);
  if not found then
    return query select 'address_unavailable'::text;
    return;
  end if;

  update private.upload_addresses a
     set used_version_id = v_version.id,
         used_size_bytes = v_version.size_bytes,
         used_at = pg_catalog.clock_timestamp(),
         filename = v_version.filename,
         declared_mime_type = v_version.declared_mime_type
   where a.id = v_address.id;

  return query select coalesce(
    private.upload_refusal(
      v_workspace_id, v_owner_id, v_address.principal_kind = 'external-contact', v_address.purpose, v_address.id, 0,
      p_bytes_a_day, p_workspace_bytes, p_guest_bytes
    ),
    'ok'
  );
end;
$$;

create or replace function private.upload_address_owners(p_artefact_ids uuid[])
returns table (artefact_id uuid, owner_name text, owner_kind text)
language sql
volatile
security definer
set search_path = ''
as $$
  with readable as materialized (
    select a.workspace_id, a.artefact_id, a.owner_participant_id
      from private.upload_addresses a
     where a.workspace_id = (select private.current_workspace_id())
       and a.artefact_id = any (p_artefact_ids)
       and a.used_at is not null
       and a.purpose = 'link'
       and (a.conversation_id in (select private.member_conversation_ids_without_window('artefacts:read'))
         or a.used_version_id in (select shown.version_id from private.versions_shown_to_guest() as shown(artefact_id, version_id)))
  ), owner as materialized (
    select p.id, p.display_name, p.kind,
           private.current_principal_kind() is distinct from 'external-contact'
             or p.id = private.current_participant_id()
             or private.shares_conversation_with(p.workspace_id, p.id) as is_known
      from (select distinct readable.workspace_id, readable.owner_participant_id from readable) as one
      join public.participants p
        on p.workspace_id = one.workspace_id
       and p.id = one.owner_participant_id
  )
  select readable.artefact_id,
         case when owner.is_known then owner.display_name else 'Former Member' end,
         case when owner.is_known then owner.kind end
    from readable
    join owner on owner.id = readable.owner_participant_id
$$;

grant update (closed_at) on table private.upload_addresses to nech_artefact_writer;
grant execute on function private.has_storage_for_in_tx(bigint, bigint) to nech_artefact_writer;

grant create on schema private to nech_artefact_writer, nech_auth_helper;

alter function private.app_upload_bytes_today(uuid, uuid) owner to nech_auth_helper;
revoke all on function private.app_upload_bytes_today(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.app_upload_bytes_today(uuid, uuid) to nech_artefact_writer;

alter function private.upload_refusal(uuid, uuid, boolean, text, uuid, bigint, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.upload_refusal(uuid, uuid, boolean, text, uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

alter function private.start_app_upload_in_tx(text, text, uuid, text, text, text, text, bigint, integer, integer, integer, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.start_app_upload_in_tx(text, text, uuid, text, text, text, text, bigint, integer, integer, integer, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.start_app_upload_in_tx(text, text, uuid, text, text, text, text, bigint, integer, integer, integer, bigint, bigint, bigint) to nech_tenant;

alter function private.close_app_upload_in_tx(uuid, text) owner to nech_artefact_writer;
revoke all on function private.close_app_upload_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.close_app_upload_in_tx(uuid, text) to nech_tenant;

alter function private.find_upload_address(text, integer) owner to nech_auth_helper;
revoke all on function private.find_upload_address(text, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.find_upload_address(text, integer) to nech_runtime;

revoke create on schema private from nech_artefact_writer, nech_auth_helper;

reset lock_timeout;
