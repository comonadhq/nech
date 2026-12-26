set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.workspace_exports, public.artefact_versions, public.artefacts in access exclusive mode;
      lock table public.conversations, public.participants in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create table if not exists private.upload_addresses (
  id uuid not null default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  owner_participant_id uuid not null,
  person_participant_id uuid null,
  principal_kind text not null,
  credential_id uuid null,
  token_hash text not null,
  artefact_id uuid not null default pg_catalog.gen_random_uuid(),
  title text not null,
  filename text not null,
  declared_mime_type text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  try_count integer not null default 0,
  try_version_ids uuid[] not null default '{}',
  used_version_id uuid null,
  used_size_bytes bigint null,
  used_at timestamptz null,
  constraint upload_addresses_pkey primary key (id),
  constraint upload_addresses_workspace_id_id_key unique (workspace_id, id),
  constraint upload_addresses_token_hash_key unique (token_hash),
  constraint upload_addresses_artefact_id_key unique (artefact_id),
  constraint upload_addresses_owner_fkey foreign key (workspace_id, owner_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint upload_addresses_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade,
  constraint upload_addresses_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint upload_addresses_principal_check check (
    principal_kind in ('human', 'machine', 'external-contact')
    and (principal_kind = 'human') = (credential_id is null)
  ),
  constraint upload_addresses_life_check check (
    expires_at > created_at and expires_at <= created_at + interval '1 hour'
  ),
  constraint upload_addresses_tries_check check (
    try_count <= 10 and pg_catalog.cardinality(try_version_ids) <= try_count
  ),
  constraint upload_addresses_used_check check (
    (used_at is null) = (used_version_id is null)
    and (used_at is null) = (used_size_bytes is null)
    and (used_version_id is null or used_version_id = any (try_version_ids))
  )
);

create index if not exists upload_addresses_owner_idx
  on private.upload_addresses (workspace_id, owner_participant_id, created_at);
create index if not exists upload_addresses_conversation_idx
  on private.upload_addresses (workspace_id, conversation_id);

alter table private.upload_addresses enable row level security;
alter table private.upload_addresses force row level security;

create or replace function private.live_credential_in_tx(p_workspace_id uuid, p_credential_id uuid)
returns table (credential_id uuid, connection_id uuid, contact_id uuid, expires_at timestamptz)
language sql
volatile
security definer
set search_path = ''
as $$
  with made as (
    select k.*
      from private.credentials k
     where k.workspace_id = p_workspace_id
       and k.id = p_credential_id
       and k.revoked_at is null
  ), live as (
    select made.id, made.connection_id, made.contact_id, made.expires_at
      from made
    union all
    select paired.id, paired.connection_id, paired.contact_id, paired.expires_at
      from made
      join private.oauth_refresh_tokens first_token
        on first_token.workspace_id = made.workspace_id
       and first_token.access_credential_id = made.id
      join private.oauth_refresh_tokens newest
        on newest.workspace_id = first_token.workspace_id
       and newest.family_id = first_token.family_id
       and newest.revoked_at is null
      join private.credentials paired
        on paired.workspace_id = newest.workspace_id
       and paired.id = newest.access_credential_id
       and paired.participant_id = made.participant_id
       and paired.revoked_at is null
  )
  select live.id, live.connection_id, live.contact_id, live.expires_at
    from live
   where live.expires_at is null or live.expires_at > pg_catalog.clock_timestamp()
   order by live.expires_at desc nulls first
   limit 1
$$;

create or replace function private.upload_address_refusal(
  p_workspace_id uuid,
  p_owner_participant_id uuid,
  p_is_guest boolean,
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
    select coalesce(pg_catalog.sum(a.used_size_bytes), 0) as bytes,
           coalesce(pg_catalog.sum(a.used_size_bytes) filter (where a.principal_kind = 'external-contact'), 0) as guest_bytes
      from private.upload_addresses a
      join public.artefact_versions av
        on av.workspace_id = a.workspace_id
       and av.id = a.used_version_id
       and av.storage_deleted_at is null
     where a.workspace_id = p_workspace_id
  ), today as (
    select coalesce(pg_catalog.sum(a.used_size_bytes), 0) as bytes
      from private.upload_addresses a
     where a.workspace_id = p_workspace_id
       and a.owner_participant_id = p_owner_participant_id
       and a.created_at > pg_catalog.clock_timestamp() - interval '24 hours'
  )
  select case
    when today.bytes + p_more_bytes > p_bytes_a_day then 'too_many_today'
    when p_is_guest and held.guest_bytes + p_more_bytes > p_guest_bytes then 'guests_full'
    when held.bytes + p_more_bytes > p_workspace_bytes then 'workspace_full'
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
     and a.created_at > v_now - interval '24 hours';
  if v_open >= p_open_limit then
    return query select 'too_many_open'::text, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;
  if v_files >= p_files_a_day then
    return query select 'too_many_today'::text, null::uuid, null::uuid, null::timestamptz, null::timestamptz;
    return;
  end if;
  v_refusal := private.upload_address_refusal(
    v_workspace_id, v_owner_id, v_kind = 'external-contact', 1, p_bytes_a_day, p_workspace_bytes, p_guest_bytes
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
    a.try_count < 10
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
    and p_grace_seconds between 0 and 300
    and a.expires_at > pg_catalog.clock_timestamp() - pg_catalog.make_interval(secs => p_grace_seconds)
    and private.is_workspace_writable(a.workspace_id)
    and case a.principal_kind
      when 'human' then p.kind = 'human'
      when 'machine' then conn.id is not null and 'artefacts:write' = any (k.scopes)
      else ct.id is not null and 'artefacts:write' = any (k.scopes) and 'artefacts:write' = any (ct.scopes)
    end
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
  if not found or v_address.expires_at <= v_now - interval '3 minutes' then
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
  v_refusal := private.upload_address_refusal(
    v_workspace_id, v_owner_id, v_address.principal_kind = 'external-contact', p_size_bytes,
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
     and av.uploaded_by_participant_id = v_owner_id;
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
    private.upload_address_refusal(
      v_workspace_id, v_owner_id, v_address.principal_kind = 'external-contact', 0,
      p_bytes_a_day, p_workspace_bytes, p_guest_bytes
    ),
    'ok'
  );
end;
$$;

create or replace function private.stored_bytes_of_all_workspaces()
returns bigint
language sql
volatile
security definer
set search_path = ''
as $$
  select (
    coalesce((select pg_catalog.sum(u.used_bytes) from public.usage_storage u), 0)
    + coalesce((
        select pg_catalog.sum(x.size_bytes) from public.workspace_exports x where x.blob_deleted_at is null
      ), 0)
  )::bigint
$$;

create or replace function private.check_storage_limit_in_tx(p_all_limit bigint)
returns table (outcome text, nearly_full boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_stored bigint;
begin
  if p_all_limit is null or p_all_limit < 1 then
    return query select 'invalid_input'::text, false;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(9251, 0);
  v_stored := private.stored_bytes_of_all_workspaces();
  return query select
    case when v_stored > p_all_limit then 'all_full'::text else 'ok'::text end,
    v_stored * 5 > p_all_limit * 4;
end;
$$;

create or replace function private.has_storage_for_in_tx(p_more_bytes bigint, p_all_limit bigint)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select coalesce(
    p_more_bytes >= 0 and private.stored_bytes_of_all_workspaces() + p_more_bytes <= p_all_limit,
    false
  )
$$;

create or replace function private.export_space_in_tx(
  p_export_id uuid,
  p_more_bytes bigint,
  p_all_limit bigint,
  p_workspace_limit bigint
)
returns text
language sql
volatile
security definer
set search_path = ''
as $$
  select case
    when p_more_bytes + (
      select coalesce(pg_catalog.sum(other.size_bytes), 0)
        from public.workspace_exports mine
        join public.workspace_exports other
          on other.workspace_id = mine.workspace_id
         and other.blob_deleted_at is null
       where mine.id = p_export_id
    ) > p_workspace_limit then 'older_export_takes_space'
    when private.has_storage_for_in_tx(p_more_bytes, p_all_limit) then 'ok'
    else 'no_space'
  end
$$;

alter table public.workspace_exports drop constraint if exists workspace_exports_error_check;
alter table public.workspace_exports add constraint workspace_exports_error_check check (
  (status = 'failed') = (error_code is not null)
  and (error_code is null or error_code in ('archive_too_large', 'storage_unavailable', 'lease_exhausted', 'deletion_due', 'internal_error', 'older_export_takes_space', 'no_space'))
) not valid;

create or replace function private.fail_workspace_export_in_tx(p_export_id uuid, p_lease_token integer, p_error_code text)
returns table (outcome text, status text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_x public.workspace_exports%rowtype;
  v_now timestamptz;
begin
  if p_error_code is null
     or p_error_code not in ('archive_too_large', 'storage_unavailable', 'lease_exhausted', 'deletion_due', 'internal_error', 'older_export_takes_space', 'no_space') then
    return query select 'invalid_input'::text, null::text;
    return;
  end if;
  select * into v_x from public.workspace_exports x where x.id = p_export_id for update;
  v_now := pg_catalog.clock_timestamp();
  if not found or p_lease_token is null then
    return query select 'stale'::text, null::text;
    return;
  end if;
  if v_x.status = 'ready' and v_x.lease_token = p_lease_token then
    return query select 'already_published'::text, 'ready'::text;
    return;
  end if;
  if v_x.status <> 'exporting' or v_x.lease_token is distinct from p_lease_token or v_x.lease_expires_at <= v_now then
    return query select 'stale'::text, null::text;
    return;
  end if;
  update public.workspace_exports x
     set status = 'failed', lease_expires_at = null, error_code = p_error_code, updated_at = v_now
   where x.id = p_export_id;
  perform private.record_compliance_audit(v_x.workspace_id, null, 'workspace.export_failed', 'workspace_export', p_export_id,
    pg_catalog.jsonb_build_object('error_code', p_error_code, 'lease_token', p_lease_token));
  return query select 'failed'::text, 'failed'::text;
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

create or replace function private.artefact_ids_in_use(p_artefact_ids uuid[])
returns table (artefact_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  with file as materialized (
    select a.workspace_id, a.id, a.conversation_id, a.request_id, v.id as version_id,
           pg_catalog.jsonb_build_array(
             pg_catalog.jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', v.id)) as source
      from public.artefacts a
      join public.artefact_versions v
        on v.workspace_id = a.workspace_id
       and v.artefact_id = a.id
     where a.workspace_id = (select private.current_workspace_id())
       and a.id = any (p_artefact_ids)
       and (select private.current_principal_kind()) is distinct from 'external-contact'
  )
  select r.artefact_id
    from private.message_artefact_refs r
    join public.messages m
      on m.workspace_id = r.workspace_id
     and m.id = r.message_id
   where r.workspace_id = (select private.current_workspace_id())
     and r.artefact_id = any (p_artefact_ids)
     and r.conversation_id in (select private.member_conversation_ids_without_window('messages:read'))
     and (m.approval_id is null or private.is_approval_visible_to_principal(m.workspace_id, m.approval_id))
  union
  select hi.artefact_id
    from public.handoff_items hi
   where hi.workspace_id = (select private.current_workspace_id())
     and hi.artefact_id = any (p_artefact_ids)
     and hi.conversation_id in (select private.member_conversation_ids_without_window('handoffs:read'))
  union
  select file.id
    from file
    cross join lateral (
      select kr.workspace_id, kr.conversation_id
        from public.knowledge_responses kr
       where kr.sources @> file.source
      offset 0
    ) as answer
   where answer.workspace_id = file.workspace_id
     and answer.conversation_id in (select private.member_conversation_ids_without_window('knowledge:read'))
  union
  select file.id
    from file
   where file.request_id is not null
     and file.conversation_id in (select private.member_conversation_ids_without_window('requests:read'))
  union
  select file.id
    from file
    cross join lateral (
      select ap.id
        from public.approvals ap
       where ap.workspace_id = file.workspace_id
         and ap.artefact_version_id = file.version_id
         and ap.status in ('pending', 'clarification_requested', 'approved')
         and ap.expires_at > pg_catalog.clock_timestamp()
      offset 0
    ) as approval
   where private.is_approval_visible_to_principal(file.workspace_id, approval.id)
  union
  select file.id
    from file
    cross join lateral (
      select mv.workspace_id, mv.memory_id, mv.version
        from public.memory_versions mv
       where mv.sources @> file.source
      offset 0
    ) as fact
    join public.memory_records mr
      on mr.workspace_id = file.workspace_id
     and mr.workspace_id = fact.workspace_id
     and mr.id = fact.memory_id
     and mr.current_version = fact.version
     and mr.status in ('proposed', 'active', 'disputed')
   where (select private.has_scope('memory:read'))
     and (mr.scope = 'workspace'
       or mr.owner_participant_id = (select private.current_participant_id())
       or mr.conversation_id in (select private.member_conversation_ids_without_window('memory:read')))
$$;

create or replace function private.list_ended_upload_addresses_in_tx(
  p_age_seconds integer,
  p_after_id uuid,
  p_limit integer
)
returns table (address_id uuid, workspace_id uuid, storage_object_keys text[])
language sql
volatile
security definer
set search_path = ''
as $$
  select
    a.id,
    a.workspace_id,
    array(
      select a.workspace_id::text || '/' || a.artefact_id::text || '/' || t.version_id::text
        from pg_catalog.unnest(a.try_version_ids) as t (version_id)
       where not exists (
         select 1
           from public.artefact_versions av
          where av.workspace_id = a.workspace_id
            and av.id = t.version_id
       )
    )
  from private.upload_addresses a
  where a.expires_at < pg_catalog.clock_timestamp()
          - pg_catalog.make_interval(secs => greatest(coalesce(p_age_seconds, 90000), 3600))
    and (p_after_id is null or a.id > p_after_id)
    and (
      a.used_at is null
      or pg_catalog.cardinality(a.try_version_ids) > 1
      or exists (
        select 1
          from public.artefact_versions av
         where av.workspace_id = a.workspace_id
           and av.id = a.used_version_id
           and av.storage_deleted_at is not null
      )
    )
  order by a.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create or replace function private.close_upload_address_in_tx(p_address_id uuid, p_age_seconds integer)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_address private.upload_addresses%rowtype;
begin
  select a.*
    into v_address
    from private.upload_addresses a
   where a.id = p_address_id
     for update skip locked;
  if not found then
    return query select 'busy_or_gone'::text;
    return;
  end if;
  if v_address.expires_at >= pg_catalog.clock_timestamp()
       - pg_catalog.make_interval(secs => greatest(coalesce(p_age_seconds, 90000), 3600)) then
    return query select 'not_due'::text;
    return;
  end if;

  if v_address.used_at is not null
     and exists (
       select 1
         from public.artefact_versions av
        where av.workspace_id = v_address.workspace_id
          and av.id = v_address.used_version_id
          and av.storage_deleted_at is null
     ) then
    update private.upload_addresses a
       set try_version_ids = array[a.used_version_id]
     where a.id = v_address.id;
    return query select 'kept'::text;
    return;
  end if;

  delete from private.upload_addresses a where a.id = v_address.id;
  return query select 'deleted'::text;
end;
$$;

create or replace function private.record_artefact_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'artefacts' then
    if tg_op = 'UPDATE' and old.revoked_at is null and new.revoked_at is not null then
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
        'participant',
        new.revoked_by_participant_id,
        'artefact.revoked',
        'artefact',
        new.id,
        pg_catalog.jsonb_build_object(
          'conversation_id', new.conversation_id,
          'reason', new.revoke_reason
        )
      );
    end if;
    return new;
  end if;

  if tg_op = 'INSERT' then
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
      'participant',
      new.uploaded_by_participant_id,
      'artefact.version_published',
      'artefact_version',
      new.id,
      pg_catalog.jsonb_build_object(
        'artefact_id', new.artefact_id,
        'version_number', new.version_number,
        'sha256', new.sha256,
        'size_bytes', new.size_bytes,
        'detected_mime_type', new.detected_mime_type
      ) || coalesce((
        select pg_catalog.jsonb_build_object(
          'upload_address_id', a.id,
          'upload_address_credential_id', a.credential_id
        )
          from private.upload_addresses a
         where a.workspace_id = new.workspace_id
           and a.artefact_id = new.artefact_id
           and new.id = any (a.try_version_ids)
      ), '{}'::jsonb)
    );
    return new;
  end if;

  if old.scan_status is distinct from new.scan_status
     and new.scan_status in ('clean', 'quarantined', 'scan_failed') then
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
      'system_worker',
      null,
      case new.scan_status
        when 'clean' then 'artefact.scan_clean'
        when 'quarantined' then 'artefact.scan_quarantined'
        else 'artefact.scan_failed'
      end,
      'artefact_version',
      new.id,
      pg_catalog.jsonb_build_object(
        'artefact_id', new.artefact_id,
        'version_number', new.version_number,
        'sha256', new.sha256,
        'scan_status', new.scan_status,
        'scan_engine', new.scan_engine,
        'scan_verdict', new.scan_verdict,
        'scan_attempt', new.scan_attempt
      )
    );
  end if;

  if old.storage_deleted_at is null and new.storage_deleted_at is not null then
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
      'system_worker',
      null,
      case when new.scan_status = 'quarantined' then 'artefact.quarantine_blob_purged' else 'artefact.retention_blob_purged' end,
      'artefact_version',
      new.id,
      pg_catalog.jsonb_build_object(
        'artefact_id', new.artefact_id,
        'version_number', new.version_number,
        'sha256', new.sha256
      )
    );
  end if;

  if old.revoked_at is null and new.revoked_at is not null then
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
      'participant',
      new.revoked_by_participant_id,
      'artefact.version_revoked',
      'artefact_version',
      new.id,
      pg_catalog.jsonb_build_object(
        'artefact_id', new.artefact_id,
        'version_number', new.version_number,
        'reason', new.revoke_reason
      )
    );
  end if;

  return new;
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
    'private.upload_addresses',
    'private.pending_answers', 'private.answer_permissions', 'private.oversight_read_receipts',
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
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes',
    'private.credentials', 'public.connections', 'private.contact_rate_limits', 'public.contacts', 'public.invitations',
    'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts',
    'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'public.workspace_exports', 'public.workspace_retention_settings', 'public.conversations', 'public.participants'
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

drop policy if exists upload_addresses_select_artefact_writer on private.upload_addresses;
create policy upload_addresses_select_artefact_writer on private.upload_addresses
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists upload_addresses_insert_artefact_writer on private.upload_addresses;
create policy upload_addresses_insert_artefact_writer on private.upload_addresses
  for insert to nech_artefact_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists upload_addresses_update_artefact_writer on private.upload_addresses;
create policy upload_addresses_update_artefact_writer on private.upload_addresses
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists upload_addresses_select_auth_helper on private.upload_addresses;
create policy upload_addresses_select_auth_helper on private.upload_addresses
  for select to nech_auth_helper
  using (true);

drop policy if exists upload_addresses_select_audit_writer on private.upload_addresses;
create policy upload_addresses_select_audit_writer on private.upload_addresses
  for select to nech_audit_writer
  using (true);

drop policy if exists upload_addresses_compliance_writer on private.upload_addresses;
create policy upload_addresses_compliance_writer on private.upload_addresses
  for all to nech_compliance_writer
  using (true)
  with check (true);

drop policy if exists artefact_versions_select_auth_helper on public.artefact_versions;
create policy artefact_versions_select_auth_helper on public.artefact_versions
  for select to nech_auth_helper
  using (true);

drop policy if exists artefact_versions_select_artefact_writer on public.artefact_versions;
create policy artefact_versions_select_artefact_writer on public.artefact_versions
  for select to nech_artefact_writer
  using (
    (select private.current_workspace_id() as current_workspace_id) is null
    or workspace_id = (select private.current_workspace_id() as current_workspace_id)
  );

drop policy if exists artefacts_select_auth_helper on public.artefacts;
create policy artefacts_select_auth_helper on public.artefacts
  for select to nech_auth_helper
  using (true);

drop policy if exists workspace_exports_select_billing_writer on public.workspace_exports;
create policy workspace_exports_select_billing_writer on public.workspace_exports
  for select to nech_billing_writer
  using (true);

revoke all on table private.upload_addresses from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant select, insert, update (try_count, try_version_ids, used_version_id, used_size_bytes, used_at, filename, declared_mime_type) on table private.upload_addresses to nech_artefact_writer;
grant select on table private.upload_addresses to nech_auth_helper;
grant select (id, workspace_id, artefact_id, credential_id, try_version_ids) on table private.upload_addresses to nech_audit_writer;
grant select, update (try_version_ids), delete on table private.upload_addresses to nech_compliance_writer;
grant select (id, workspace_id, scan_status, revoked_at) on table public.artefact_versions to nech_auth_helper;
grant select (id, workspace_id, revoked_at) on table public.artefacts to nech_auth_helper;
grant select (id, workspace_id, size_bytes, blob_deleted_at) on table public.workspace_exports to nech_billing_writer;
grant execute on function private.is_workspace_writable(uuid) to nech_auth_helper;
grant execute on function private.shares_conversation_with(uuid, uuid) to nech_artefact_writer;
grant execute on function private.member_conversation_ids_without_window(text) to nech_artefact_writer;
grant execute on function private.member_conversation_ids_without_window(text) to nech_compliance_writer;
grant execute on function private.is_approval_visible_to_principal(uuid, uuid) to nech_compliance_writer;
grant execute on function private.has_scope(text) to nech_compliance_writer;

grant create on schema private to nech_artefact_writer, nech_auth_helper, nech_billing_writer, nech_compliance_writer;

alter function private.live_credential_in_tx(uuid, uuid) owner to nech_billing_writer;
revoke all on function private.live_credential_in_tx(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.live_credential_in_tx(uuid, uuid) to nech_auth_helper, nech_artefact_writer;

alter function private.upload_address_refusal(uuid, uuid, boolean, bigint, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.upload_address_refusal(uuid, uuid, boolean, bigint, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

alter function private.create_upload_address_in_tx(text, uuid, text, text, text, integer, integer, integer, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.create_upload_address_in_tx(text, uuid, text, text, text, integer, integer, integer, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.create_upload_address_in_tx(text, uuid, text, text, text, integer, integer, integer, bigint, bigint, bigint) to nech_tenant;

alter function private.take_upload_try_in_tx(uuid) owner to nech_artefact_writer;
revoke all on function private.take_upload_try_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.take_upload_try_in_tx(uuid) to nech_tenant;

alter function private.begin_upload_try_in_tx(uuid, uuid, bigint, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.begin_upload_try_in_tx(uuid, uuid, bigint, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.begin_upload_try_in_tx(uuid, uuid, bigint, bigint, bigint, bigint) to nech_tenant;

alter function private.finish_upload_in_tx(uuid, uuid, bigint, bigint, bigint) owner to nech_artefact_writer;
revoke all on function private.finish_upload_in_tx(uuid, uuid, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.finish_upload_in_tx(uuid, uuid, bigint, bigint, bigint) to nech_tenant;

alter function private.export_space_in_tx(uuid, bigint, bigint, bigint) owner to nech_billing_writer;
revoke all on function private.export_space_in_tx(uuid, bigint, bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.export_space_in_tx(uuid, bigint, bigint, bigint) to nech_worker;

alter function private.upload_address_owners(uuid[]) owner to nech_artefact_writer;
revoke all on function private.upload_address_owners(uuid[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.upload_address_owners(uuid[]) to nech_tenant;

alter function private.read_upload_address(text, integer) owner to nech_auth_helper;
revoke all on function private.read_upload_address(text, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.read_upload_address(text, integer) to nech_runtime;

alter function private.stored_bytes_of_all_workspaces() owner to nech_billing_writer;
revoke all on function private.stored_bytes_of_all_workspaces() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

alter function private.check_storage_limit_in_tx(bigint) owner to nech_billing_writer;
revoke all on function private.check_storage_limit_in_tx(bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.check_storage_limit_in_tx(bigint) to nech_tenant, nech_worker;

alter function private.has_storage_for_in_tx(bigint, bigint) owner to nech_billing_writer;
revoke all on function private.has_storage_for_in_tx(bigint, bigint) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.has_storage_for_in_tx(bigint, bigint) to nech_tenant, nech_worker;

alter function private.artefact_ids_in_use(uuid[]) owner to nech_compliance_writer;
revoke all on function private.artefact_ids_in_use(uuid[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_artefact_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.artefact_ids_in_use(uuid[]) to nech_tenant;

alter function private.list_ended_upload_addresses_in_tx(integer, uuid, integer) owner to nech_compliance_writer;
revoke all on function private.list_ended_upload_addresses_in_tx(integer, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.list_ended_upload_addresses_in_tx(integer, uuid, integer) to nech_worker;

alter function private.close_upload_address_in_tx(uuid, integer) owner to nech_compliance_writer;
revoke all on function private.close_upload_address_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.close_upload_address_in_tx(uuid, integer) to nech_worker;

revoke create on schema private from nech_artefact_writer, nech_auth_helper, nech_billing_writer, nech_compliance_writer;

reset lock_timeout;
