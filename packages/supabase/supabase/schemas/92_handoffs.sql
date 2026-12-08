do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_handoff_writer') then
    create role nech_handoff_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_handoff_writer from nech_runtime;
revoke nech_handoff_writer from nech_worker_runtime;
grant nech_handoff_writer to postgres with inherit true, set true;

grant usage on schema public to nech_handoff_writer;
grant usage on schema private to nech_handoff_writer;
grant usage on schema util to nech_handoff_writer;

create or replace function private.current_handoff_export_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.handoff_export_id')
$$;

revoke all on function private.current_handoff_export_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
grant execute on function private.current_handoff_export_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_handoff_writer;

alter table public.artefacts
  add column if not exists restricted_to_participant_id uuid null;

alter table public.artefacts
  add constraint artefacts_restricted_participant_fkey
  foreign key (workspace_id, restricted_to_participant_id)
  references public.participants (workspace_id, id)
  on delete restrict
  not valid;

alter table public.artefacts validate constraint artefacts_restricted_participant_fkey;

grant select (restricted_to_participant_id) on table public.artefacts to nech_tenant;

create or replace function private.guard_artefact_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.request_id is distinct from old.request_id
     or new.source_message_id is distinct from old.source_message_id
     or new.created_by_participant_id is distinct from old.created_by_participant_id
     or new.restricted_to_participant_id is distinct from old.restricted_to_participant_id
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable artefact column cannot change' using errcode = '42501';
  end if;

  if new.latest_version_number < old.latest_version_number then
    raise exception 'artefact latest_version_number cannot decrease' using errcode = '42501';
  end if;

  if old.restricted_to_participant_id is not null
     and new.latest_version_number is distinct from old.latest_version_number then
    raise exception 'restricted artefact version history is immutable' using errcode = '42501';
  end if;

  if old.revoked_at is not null
     and (
       new.revoked_at is distinct from old.revoked_at
       or new.revoked_by_participant_id is distinct from old.revoked_by_participant_id
       or new.revoke_reason is distinct from old.revoke_reason
       or new.latest_version_number is distinct from old.latest_version_number
     ) then
    raise exception 'revoked artefact is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop policy if exists artefacts_select_member on public.artefacts;
create policy artefacts_select_member on public.artefacts
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
    and (
      restricted_to_participant_id is null
      or restricted_to_participant_id = private.current_participant_id()
    )
  );

drop policy if exists artefact_versions_select_member on public.artefact_versions;
create policy artefact_versions_select_member on public.artefact_versions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
    and exists (
      select 1
        from public.artefacts a
       where a.workspace_id = artefact_versions.workspace_id
         and a.id = artefact_versions.artefact_id
         and (
           a.restricted_to_participant_id is null
           or a.restricted_to_participant_id = private.current_participant_id()
         )
    )
  );

create or replace function private.resolve_artefact_download_in_tx(
  p_artefact_id uuid,
  p_version_number integer,
  p_record_audit boolean
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  storage_bucket text,
  storage_object_key text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text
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
  v_conversation_id uuid;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_target_version integer;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or (p_version_number is not null and p_version_number < 1) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  select a.conversation_id
    into v_conversation_id
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  select *
    into v_art
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.conversation_id = v_conversation_id
     and a.id = p_artefact_id
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_art.restricted_to_participant_id is not null
     and v_art.restricted_to_participant_id <> v_caller_id then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  v_target_version := coalesce(p_version_number, v_art.latest_version_number);

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.artefact_id = v_art.id
     and av.version_number = v_target_version
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_art.revoked_at is not null or v_ver.revoked_at is not null then
    return query select 'artefact_revoked'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status in ('pending', 'scanning') then
    return query select 'artefact_not_ready'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status = 'quarantined' or v_ver.storage_deleted_at is not null then
    return query select 'artefact_quarantined'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if v_ver.scan_status = 'scan_failed' then
    return query select 'artefact_scan_failed'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if coalesce(p_record_audit, true) then
    perform private.record_artefact_download_audit(
      v_workspace_id,
      v_caller_id,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_ver.sha256
    );
  end if;

  return query
    select
      'ok'::text,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_ver.storage_bucket,
      v_ver.storage_object_key,
      v_ver.filename,
      v_ver.declared_mime_type,
      v_ver.detected_mime_type,
      v_ver.size_bytes,
      v_ver.sha256;
end;
$$;

create or replace function private.revoke_artefact_in_tx(
  p_artefact_id uuid,
  p_version_number integer,
  p_reason text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  revoked_at timestamptz,
  replayed boolean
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
  v_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason, E' \t\r\n') end;
  v_conversation_id uuid;
  v_is_admin boolean := false;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or (p_version_number is not null and p_version_number < 1)
     or (v_reason is not null and (pg_catalog.char_length(v_reason) < 1 or pg_catalog.char_length(v_reason) > 500)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  v_is_admin := private.is_workspace_admin();

  select a.conversation_id
    into v_conversation_id
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  select *
    into v_art
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.conversation_id = v_conversation_id
     and a.id = p_artefact_id
   for no key update;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_art.restricted_to_participant_id is not null
     and v_art.restricted_to_participant_id <> v_caller_id then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if p_version_number is null then
    if v_caller_id <> v_art.created_by_participant_id and not v_is_admin then
      return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'ok'::text, v_art.id, null::uuid, null::integer, v_art.revoked_at, true;
      return;
    end if;

    v_now := pg_catalog.clock_timestamp();
    update public.artefacts a
       set revoked_at = v_now,
           revoked_by_participant_id = v_caller_id,
           revoke_reason = v_reason,
           updated_at = v_now
     where a.workspace_id = v_workspace_id
       and a.id = v_art.id
    returning * into v_art;

    return query select 'ok'::text, v_art.id, null::uuid, null::integer, v_art.revoked_at, false;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.artefact_id = v_art.id
     and av.version_number = p_version_number
   for no key update;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_caller_id <> v_ver.uploaded_by_participant_id
     and v_caller_id <> v_art.created_by_participant_id
     and not v_is_admin then
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if v_ver.revoked_at is not null then
    return query select 'ok'::text, v_art.id, v_ver.id, v_ver.version_number, v_ver.revoked_at, true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  update public.artefact_versions av
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_reason,
         updated_at = v_now
   where av.workspace_id = v_workspace_id
     and av.id = v_ver.id
  returning * into v_ver;

  return query select 'ok'::text, v_art.id, v_ver.id, v_ver.version_number, v_ver.revoked_at, false;
end;
$$;

create or replace function private.publish_artefact_core_in_tx(
  p_conversation_id uuid,
  p_artefact_id uuid,
  p_version_id uuid,
  p_uploaded_by_participant_id uuid,
  p_restricted_to_participant_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_detected_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_idempotency_key text,
  p_payload_hash text
)
returns table (
  artefact_id uuid,
  version_id uuid,
  version_number integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_object_key text;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if v_workspace_id is null
     or p_conversation_id is null
     or p_artefact_id is null
     or p_version_id is null
     or p_uploaded_by_participant_id is null
     or p_title is null
     or p_filename is null
     or p_declared_mime_type is null
     or p_detected_mime_type is null
     or p_size_bytes is null
     or p_size_bytes < 1
     or p_size_bytes > 104857600
     or p_sha256 is null
     or p_idempotency_key is null
     or p_payload_hash is null then
    raise exception 'invalid publish_artefact_core_in_tx arguments' using errcode = '22023';
  end if;

  v_object_key := v_workspace_id::text || '/' || p_artefact_id::text || '/' || p_version_id::text;

  insert into public.artefacts (
    id,
    workspace_id,
    conversation_id,
    request_id,
    source_message_id,
    created_by_participant_id,
    restricted_to_participant_id,
    title,
    description,
    latest_version_number,
    created_at,
    updated_at
  ) values (
    p_artefact_id,
    v_workspace_id,
    p_conversation_id,
    null,
    null,
    p_uploaded_by_participant_id,
    p_restricted_to_participant_id,
    p_title,
    p_description,
    1,
    v_now,
    v_now
  );

  insert into public.artefact_versions (
    id,
    workspace_id,
    conversation_id,
    artefact_id,
    version_number,
    uploaded_by_participant_id,
    filename,
    declared_mime_type,
    detected_mime_type,
    size_bytes,
    sha256,
    storage_bucket,
    storage_object_key,
    scan_status,
    scan_attempt,
    next_scan_at,
    idempotency_key,
    payload_hash,
    created_at,
    updated_at
  ) values (
    p_version_id,
    v_workspace_id,
    p_conversation_id,
    p_artefact_id,
    1,
    p_uploaded_by_participant_id,
    p_filename,
    p_declared_mime_type,
    p_detected_mime_type,
    p_size_bytes,
    p_sha256,
    'artefacts',
    v_object_key,
    'pending',
    0,
    v_now,
    p_idempotency_key,
    p_payload_hash,
    v_now,
    v_now
  );

  return query select p_artefact_id, p_version_id, 1;
end;
$$;

create or replace function private.lock_and_verify_clean_artefact_versions_in_tx(
  p_version_ids uuid[],
  p_required_conversation_id uuid
)
returns table (
  version_id uuid,
  artefact_id uuid,
  conversation_id uuid,
  version_number integer,
  filename text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_unique_ids uuid[];
  v_artefact_ids uuid[];
  v_found_count integer := 0;
begin
  if v_workspace_id is null
     or p_version_ids is null
     or coalesce(pg_catalog.array_length(p_version_ids, 1), 0) = 0 then
    return;
  end if;

  select coalesce(pg_catalog.array_agg(distinct vid order by vid asc), '{}'::uuid[])
    into v_unique_ids
    from pg_catalog.unnest(p_version_ids) as vid
   where vid is not null;

  select coalesce(pg_catalog.array_agg(distinct av.artefact_id order by av.artefact_id asc), '{}'::uuid[])
    into v_artefact_ids
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids);

  if coalesce(pg_catalog.array_length(v_artefact_ids, 1), 0) > 0 then
    perform 1
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = any(v_artefact_ids)
     order by a.id::text asc
     for share;
  end if;

  perform 1
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids)
   order by av.id::text asc
   for share;

  select pg_catalog.count(*)::integer
    into v_found_count
    from public.artefact_versions av
    join public.artefacts a
      on a.workspace_id = av.workspace_id
     and a.id = av.artefact_id
   where av.workspace_id = v_workspace_id
     and av.id = any(v_unique_ids)
     and a.revoked_at is null
     and a.restricted_to_participant_id is null
     and av.revoked_at is null
     and av.scan_status = 'clean'
     and av.storage_deleted_at is null
     and (p_required_conversation_id is null or a.conversation_id = p_required_conversation_id);

  if v_found_count <> coalesce(pg_catalog.array_length(v_unique_ids, 1), 0) then
    return;
  end if;

  return query
    select
      av.id,
      av.artefact_id,
      a.conversation_id,
      av.version_number,
      av.filename,
      av.detected_mime_type,
      av.size_bytes,
      av.sha256
      from public.artefact_versions av
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
     where av.workspace_id = v_workspace_id
       and av.id = any(v_unique_ids)
     order by av.id::text asc;
end;
$$;

create or replace function private.load_artefact_version_for_handoff_export_in_tx(
  p_version_id uuid
)
returns table (
  version_id uuid,
  artefact_id uuid,
  conversation_id uuid,
  version_number integer,
  title text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  storage_bucket text,
  storage_object_key text,
  storage_deleted_at timestamptz,
  scan_status text,
  artefact_revoked_at timestamptz,
  version_revoked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
begin
  if v_workspace_id is null or p_version_id is null then
    return;
  end if;

  return query
    select
      av.id,
      av.artefact_id,
      a.conversation_id,
      av.version_number,
      a.title,
      av.filename,
      av.declared_mime_type,
      av.detected_mime_type,
      av.size_bytes,
      av.sha256,
      av.storage_bucket,
      av.storage_object_key,
      av.storage_deleted_at,
      av.scan_status,
      a.revoked_at,
      av.revoked_at
      from public.artefact_versions av
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
     where av.workspace_id = v_workspace_id
       and av.id = p_version_id
       and a.restricted_to_participant_id is null;
end;
$$;

create or replace function private.preflight_publish_artefact_in_tx(
  p_conversation_id uuid,
  p_artefact_id uuid,
  p_is_new_artefact boolean,
  p_request_id uuid,
  p_source_message_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_detected_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_idempotency_key text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  conversation_id uuid,
  request_id uuid,
  source_message_id uuid,
  title text,
  description text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  scan_status text,
  scan_verdict text,
  scanned_at timestamptz,
  created_by_participant_id uuid,
  uploaded_by_participant_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  artefact_latest_version_number integer,
  artefact_revoked_at timestamptz,
  artefact_revoked_by_participant_id uuid,
  artefact_revoke_reason text,
  artefact_created_at timestamptz,
  artefact_updated_at timestamptz,
  scan_engine text,
  version_revoked_at timestamptz,
  version_revoked_by_participant_id uuid,
  version_revoke_reason text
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
  v_title text;
  v_description text;
  v_filename text;
  v_declared_mime text;
  v_detected_mime text;
  v_sha256 text;
  v_payload_hash text;
  v_conv record;
  v_dm_peer_id uuid := null;
  v_art public.artefacts%rowtype;
  v_existing public.artefact_versions%rowtype;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_is_new_artefact is null
     or p_filename is null
     or p_declared_mime_type is null
     or p_detected_mime_type is null
     or p_size_bytes is null
     or p_sha256 is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if p_is_new_artefact then
    if p_title is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
    v_title := pg_catalog.btrim(p_title, E' \t\r\n');
    v_description := case when p_description is null then null else pg_catalog.btrim(p_description, E' \t\r\n') end;
    if pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or (v_description is not null and (pg_catalog.char_length(v_description) < 1 or pg_catalog.char_length(v_description) > 2000)) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  else
    if p_artefact_id is null or p_title is not null or p_description is not null or p_request_id is not null or p_source_message_id is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
    v_title := null;
    v_description := null;
  end if;

  v_filename := pg_catalog.btrim(p_filename, E' \t\r\n');
  v_declared_mime := pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n'));
  v_detected_mime := pg_catalog.lower(pg_catalog.btrim(p_detected_mime_type, E' \t\r\n'));
  v_sha256 := pg_catalog.lower(pg_catalog.btrim(p_sha256, E' \t\r\n'));

  if pg_catalog.char_length(v_filename) < 1
     or pg_catalog.char_length(v_filename) > 255
     or pg_catalog.char_length(v_declared_mime) < 1
     or pg_catalog.char_length(v_declared_mime) > 128
     or pg_catalog.char_length(v_detected_mime) < 1
     or pg_catalog.char_length(v_detected_mime) > 128
     or p_size_bytes < 1
     or p_size_bytes > 104857600
     or v_sha256 !~ '^[0-9a-f]{64}$'
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if not private.is_active_principal() then
    return query select 'forbidden_principal'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'artefactId', case when p_is_new_artefact then null else p_artefact_id end,
          'requestId', p_request_id,
          'sourceMessageId', p_source_message_id,
          'title', v_title,
          'description', v_description,
          'filename', v_filename,
          'declaredMimeType', v_declared_mime,
          'detectedMimeType', v_detected_mime,
          'sizeBytes', p_size_bytes,
          'sha256', v_sha256
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select *
    into v_existing
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.conversation_id = p_conversation_id
     and av.uploaded_by_participant_id = v_caller_id
     and av.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;

    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = v_existing.artefact_id;

    return query
      select
        'replayed'::text,
        v_art.id,
        v_existing.id,
        v_existing.version_number,
        v_art.conversation_id,
        v_art.request_id,
        v_art.source_message_id,
        v_art.title,
        v_art.description,
        v_existing.filename,
        v_existing.declared_mime_type,
        v_existing.detected_mime_type,
        v_existing.size_bytes,
        v_existing.sha256,
        v_existing.scan_status,
        v_existing.scan_verdict,
        v_existing.scanned_at,
        v_art.created_by_participant_id,
        v_existing.uploaded_by_participant_id,
        v_existing.created_at,
        v_existing.updated_at,
        v_art.latest_version_number,
        v_art.revoked_at,
        v_art.revoked_by_participant_id,
        v_art.revoke_reason,
        v_art.created_at,
        v_art.updated_at,
        v_existing.scan_engine,
        v_existing.revoked_at,
        v_existing.revoked_by_participant_id,
        v_existing.revoke_reason;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_conv.dm_pair_key is not null then
      if pg_catalog.split_part(v_conv.dm_pair_key, ':', 1) = v_caller_id::text then
        v_dm_peer_id := pg_catalog.split_part(v_conv.dm_pair_key, ':', 2)::uuid;
      elsif pg_catalog.split_part(v_conv.dm_pair_key, ':', 2) = v_caller_id::text then
        v_dm_peer_id := pg_catalog.split_part(v_conv.dm_pair_key, ':', 1)::uuid;
      end if;
    end if;

    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
       )
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_dm_peer_id
            and cm.revoked_at is null
       ) then
      return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if p_request_id is not null then
    if not exists (
      select 1
        from public.requests r
       where r.workspace_id = v_workspace_id
         and r.conversation_id = p_conversation_id
         and r.id = p_request_id
    ) then
      return query select 'request_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if not p_is_new_artefact then
    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.conversation_id = p_conversation_id
       and a.id = p_artefact_id
       and a.restricted_to_participant_id is null;

    if not found then
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'artefact_revoked'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  if p_source_message_id is not null then
    if not exists (
      select 1
        from public.messages m
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and m.id = p_source_message_id
         and m.deleted_at is null
    ) then
      return query select 'message_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
      return;
    end if;
  end if;

  return query select 'ready'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text;
end;
$$;

create or replace function private.publish_artefact_version_in_tx(
  p_artefact_id uuid,
  p_version_id uuid,
  p_is_new_artefact boolean,
  p_conversation_id uuid,
  p_request_id uuid,
  p_source_message_id uuid,
  p_title text,
  p_description text,
  p_filename text,
  p_declared_mime_type text,
  p_detected_mime_type text,
  p_size_bytes bigint,
  p_sha256 text,
  p_idempotency_key text
)
returns table (
  outcome text,
  artefact_id uuid,
  version_id uuid,
  version_number integer,
  conversation_id uuid,
  request_id uuid,
  source_message_id uuid,
  title text,
  description text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  scan_status text,
  scan_verdict text,
  scanned_at timestamptz,
  created_by_participant_id uuid,
  uploaded_by_participant_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  artefact_latest_version_number integer,
  artefact_revoked_at timestamptz,
  artefact_revoked_by_participant_id uuid,
  artefact_revoke_reason text,
  artefact_created_at timestamptz,
  artefact_updated_at timestamptz,
  scan_engine text,
  version_revoked_at timestamptz,
  version_revoked_by_participant_id uuid,
  version_revoke_reason text,
  replayed boolean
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
  v_title text;
  v_description text;
  v_filename text;
  v_declared_mime text;
  v_detected_mime text;
  v_sha256 text;
  v_payload_hash text;
  v_dm_pair_key text := null;
  v_dm_peer_id uuid := null;
  v_lock_participant_ids uuid[];
  v_caller_active boolean := false;
  v_conv record;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_existing public.artefact_versions%rowtype;
  v_next_version integer;
  v_now timestamptz;
  v_object_key text;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_artefact_id is null
     or p_version_id is null
     or p_is_new_artefact is null
     or p_conversation_id is null
     or p_filename is null
     or p_declared_mime_type is null
     or p_detected_mime_type is null
     or p_size_bytes is null
     or p_sha256 is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  if p_is_new_artefact then
    if p_title is null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
    v_title := pg_catalog.btrim(p_title, E' \t\r\n');
    v_description := case when p_description is null then null else pg_catalog.btrim(p_description, E' \t\r\n') end;
    if pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or (v_description is not null and (pg_catalog.char_length(v_description) < 1 or pg_catalog.char_length(v_description) > 2000)) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  else
    if p_title is not null or p_description is not null or p_request_id is not null or p_source_message_id is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
    v_title := null;
    v_description := null;
  end if;

  v_filename := pg_catalog.btrim(p_filename, E' \t\r\n');
  v_declared_mime := pg_catalog.lower(pg_catalog.btrim(p_declared_mime_type, E' \t\r\n'));
  v_detected_mime := pg_catalog.lower(pg_catalog.btrim(p_detected_mime_type, E' \t\r\n'));
  v_sha256 := pg_catalog.lower(pg_catalog.btrim(p_sha256, E' \t\r\n'));

  if pg_catalog.char_length(v_filename) < 1
     or pg_catalog.char_length(v_filename) > 255
     or pg_catalog.char_length(v_declared_mime) < 1
     or pg_catalog.char_length(v_declared_mime) > 128
     or pg_catalog.char_length(v_detected_mime) < 1
     or pg_catalog.char_length(v_detected_mime) > 128
     or p_size_bytes < 1
     or p_size_bytes > 104857600
     or v_sha256 !~ '^[0-9a-f]{64}$'
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'artefactId', case when p_is_new_artefact then null else p_artefact_id end,
          'requestId', p_request_id,
          'sourceMessageId', p_source_message_id,
          'title', v_title,
          'description', v_description,
          'filename', v_filename,
          'declaredMimeType', v_declared_mime,
          'detectedMimeType', v_detected_mime,
          'sizeBytes', p_size_bytes,
          'sha256', v_sha256
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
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
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if not private.has_scope('artefacts:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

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
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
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
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  select *
    into v_existing
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.conversation_id = p_conversation_id
     and av.uploaded_by_participant_id = v_caller_id
     and av.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;

    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = v_existing.artefact_id;

    return query
      select
        'ok'::text,
        v_art.id,
        v_existing.id,
        v_existing.version_number,
        v_art.conversation_id,
        v_art.request_id,
        v_art.source_message_id,
        v_art.title,
        v_art.description,
        v_existing.filename,
        v_existing.declared_mime_type,
        v_existing.detected_mime_type,
        v_existing.size_bytes,
        v_existing.sha256,
        v_existing.scan_status,
        v_existing.scan_verdict,
        v_existing.scanned_at,
        v_art.created_by_participant_id,
        v_existing.uploaded_by_participant_id,
        v_existing.created_at,
        v_existing.updated_at,
        v_art.latest_version_number,
        v_art.revoked_at,
        v_art.revoked_by_participant_id,
        v_art.revoke_reason,
        v_art.created_at,
        v_art.updated_at,
        v_existing.scan_engine,
        v_existing.revoked_at,
        v_existing.revoked_by_participant_id,
        v_existing.revoke_reason,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
       )
       or not exists (
         select 1
           from public.conversation_members cm
          where cm.workspace_id = v_workspace_id
            and cm.conversation_id = p_conversation_id
            and cm.participant_id = v_dm_peer_id
            and cm.revoked_at is null
       ) then
      return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if p_request_id is not null then
    perform 1
      from public.requests r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.id = p_request_id
     for share;

    if not found then
      return query select 'request_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if not p_is_new_artefact then
    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.conversation_id = p_conversation_id
       and a.id = p_artefact_id
       and a.restricted_to_participant_id is null
     for no key update;

    if not found then
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;

    if v_art.revoked_at is not null then
      return query select 'artefact_revoked'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  if p_source_message_id is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_source_message_id
       and m.deleted_at is null
     for share;

    if not found then
      return query select 'message_unavailable'::text, null::uuid, null::uuid, null::integer, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::text, null::text, null::timestamptz, null::uuid, null::uuid, null::timestamptz, null::timestamptz, null::integer, null::timestamptz, null::uuid, null::text, null::timestamptz, null::timestamptz, null::text, null::timestamptz, null::uuid, null::text, false;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_is_new_artefact then
    v_next_version := 1;
    insert into public.artefacts (
      id,
      workspace_id,
      conversation_id,
      request_id,
      source_message_id,
      created_by_participant_id,
      title,
      description,
      latest_version_number,
      created_at,
      updated_at
    ) values (
      p_artefact_id,
      v_workspace_id,
      p_conversation_id,
      p_request_id,
      p_source_message_id,
      v_caller_id,
      v_title,
      v_description,
      1,
      v_now,
      v_now
    )
    returning * into v_art;
  else
    v_next_version := v_art.latest_version_number + 1;
    update public.artefacts a
       set latest_version_number = v_next_version,
           updated_at = v_now
     where a.workspace_id = v_workspace_id
       and a.id = v_art.id
    returning * into v_art;
  end if;

  v_object_key := v_workspace_id::text || '/' || v_art.id::text || '/' || p_version_id::text;

  insert into public.artefact_versions (
    id,
    workspace_id,
    conversation_id,
    artefact_id,
    version_number,
    uploaded_by_participant_id,
    filename,
    declared_mime_type,
    detected_mime_type,
    size_bytes,
    sha256,
    storage_bucket,
    storage_object_key,
    scan_status,
    scan_attempt,
    next_scan_at,
    idempotency_key,
    payload_hash,
    created_at,
    updated_at
  ) values (
    p_version_id,
    v_workspace_id,
    p_conversation_id,
    v_art.id,
    v_next_version,
    v_caller_id,
    v_filename,
    v_declared_mime,
    v_detected_mime,
    p_size_bytes,
    v_sha256,
    'artefacts',
    v_object_key,
    'pending',
    0,
    v_now,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now
  )
  returning * into v_ver;

  return query
    select
      'ok'::text,
      v_art.id,
      v_ver.id,
      v_ver.version_number,
      v_art.conversation_id,
      v_art.request_id,
      v_art.source_message_id,
      v_art.title,
      v_art.description,
      v_ver.filename,
      v_ver.declared_mime_type,
      v_ver.detected_mime_type,
      v_ver.size_bytes,
      v_ver.sha256,
      v_ver.scan_status,
      v_ver.scan_verdict,
      v_ver.scanned_at,
      v_art.created_by_participant_id,
      v_ver.uploaded_by_participant_id,
      v_ver.created_at,
      v_ver.updated_at,
      v_art.latest_version_number,
      v_art.revoked_at,
      v_art.revoked_by_participant_id,
      v_art.revoke_reason,
      v_art.created_at,
      v_art.updated_at,
      v_ver.scan_engine,
      v_ver.revoked_at,
      v_ver.revoked_by_participant_id,
      v_ver.revoke_reason,
      false;
end;
$$;


create or replace function util.are_valid_handoff_text_array(
  p_arr jsonb,
  p_max_items integer,
  p_max_len integer
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_text text;
begin
  if p_arr is null
     or p_max_items is null
     or p_max_len is null
     or p_max_items < 0
     or p_max_len < 1
     or pg_catalog.jsonb_typeof(p_arr) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_arr) > p_max_items then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_arr)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'string' then
      return false;
    end if;

    v_text := v_elem #>> '{}';
    if v_text is null
       or pg_catalog.char_length(v_text) < 1
       or pg_catalog.char_length(v_text) > p_max_len
       or pg_catalog.char_length(pg_catalog.btrim(v_text, E' \t\r\n')) < 1 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.are_valid_handoff_citations(p_arr jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_label text;
  v_ref text;
begin
  if p_arr is null or pg_catalog.jsonb_typeof(p_arr) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_arr) > 50 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_arr)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    select pg_catalog.count(*)::integer
      into v_key_count
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_key_count <> 2
       or pg_catalog.jsonb_typeof(v_elem->'label') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_elem->'reference') is distinct from 'string' then
      return false;
    end if;

    v_label := v_elem->>'label';
    v_ref := v_elem->>'reference';
    if v_label is null
       or pg_catalog.char_length(v_label) < 1
       or pg_catalog.char_length(v_label) > 200
       or pg_catalog.char_length(pg_catalog.btrim(v_label, E' \t\r\n')) < 1
       or v_ref is null
       or pg_catalog.char_length(v_ref) < 1
       or pg_catalog.char_length(v_ref) > 500
       or pg_catalog.char_length(pg_catalog.btrim(v_ref, E' \t\r\n')) < 1 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.are_valid_client_text_blocks(p_blocks jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_text text;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_blocks) < 1 or pg_catalog.jsonb_array_length(p_blocks) > 64 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_blocks)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    select pg_catalog.count(*)::integer
      into v_key_count
      from pg_catalog.jsonb_object_keys(v_elem);

    if v_key_count <> 2
       or pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string'
       or (v_elem->>'type') is distinct from 'text'
       or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
      return false;
    end if;

    v_text := v_elem->>'text';
    if v_text is null or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 16000 then
      return false;
    end if;
  end loop;

  return true;
end;
$$;

create or replace function util.is_valid_artefact_ref_block(p_elem jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key_count integer;
  v_version_text text;
  v_size_text text;
  v_filename text;
  v_mime text;
  v_sha text;
begin
  if p_elem is null or pg_catalog.jsonb_typeof(p_elem) <> 'object' then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_key_count
    from pg_catalog.jsonb_object_keys(p_elem);

  if v_key_count <> 8
     or pg_catalog.jsonb_typeof(p_elem->'type') is distinct from 'string'
     or (p_elem->>'type') is distinct from 'artefact_ref'
     or pg_catalog.jsonb_typeof(p_elem->'artefactId') is distinct from 'string'
     or (p_elem->>'artefactId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or pg_catalog.jsonb_typeof(p_elem->'versionId') is distinct from 'string'
     or (p_elem->>'versionId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or pg_catalog.jsonb_typeof(p_elem->'versionNumber') is distinct from 'number'
     or pg_catalog.jsonb_typeof(p_elem->'filename') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_elem->'detectedMimeType') is distinct from 'string'
     or pg_catalog.jsonb_typeof(p_elem->'sizeBytes') is distinct from 'number'
     or pg_catalog.jsonb_typeof(p_elem->'sha256') is distinct from 'string' then
    return false;
  end if;

  v_version_text := p_elem->>'versionNumber';
  v_size_text := p_elem->>'sizeBytes';
  v_filename := p_elem->>'filename';
  v_mime := p_elem->>'detectedMimeType';
  v_sha := p_elem->>'sha256';

  if v_version_text !~ '^[1-9][0-9]{0,8}$'
     or v_size_text !~ '^[1-9][0-9]{0,8}$'
     or v_size_text::bigint > 104857600
     or pg_catalog.char_length(v_filename) < 1
     or pg_catalog.char_length(v_filename) > 255
     or pg_catalog.char_length(v_mime) < 1
     or pg_catalog.char_length(v_mime) > 128
     or v_sha !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  return true;
end;
$$;

create or replace function util.are_valid_live_message_blocks(p_blocks jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_text text;
  v_text_count integer := 0;
  v_ref_count integer := 0;
  v_seen_ref boolean := false;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_blocks) < 1 or pg_catalog.jsonb_array_length(p_blocks) > 74 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_blocks)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string' then
      return false;
    end if;

    if (v_elem->>'type') = 'text' then
      if v_seen_ref then
        return false;
      end if;

      select pg_catalog.count(*)::integer
        into v_key_count
        from pg_catalog.jsonb_object_keys(v_elem);

      if v_key_count <> 2 or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
        return false;
      end if;

      v_text := v_elem->>'text';
      if v_text is null or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 16000 then
        return false;
      end if;

      v_text_count := v_text_count + 1;
      if v_text_count > 64 then
        return false;
      end if;
    elsif (v_elem->>'type') = 'artefact_ref' then
      if not util.is_valid_artefact_ref_block(v_elem) then
        return false;
      end if;
      v_seen_ref := true;
      v_ref_count := v_ref_count + 1;
      if v_ref_count > 10 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return v_text_count >= 1;
end;
$$;

create or replace function util.are_valid_handoff_message_blocks(
  p_blocks jsonb,
  p_handoff_id uuid
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_text_block jsonb;
  v_ref_block jsonb;
  v_text_keys integer;
  v_ref_keys integer;
  v_text text;
  v_action text;
  v_status text;
begin
  if p_handoff_id is null
     or p_blocks is null
     or pg_catalog.jsonb_typeof(p_blocks) <> 'array'
     or pg_catalog.jsonb_array_length(p_blocks) <> 2 then
    return false;
  end if;

  v_text_block := p_blocks->0;
  v_ref_block := p_blocks->1;

  if pg_catalog.jsonb_typeof(v_text_block) <> 'object'
     or pg_catalog.jsonb_typeof(v_ref_block) <> 'object' then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_text_keys
    from pg_catalog.jsonb_object_keys(v_text_block);

  if v_text_keys <> 2
     or pg_catalog.jsonb_typeof(v_text_block->'type') is distinct from 'string'
     or (v_text_block->>'type') is distinct from 'text'
     or pg_catalog.jsonb_typeof(v_text_block->'text') is distinct from 'string' then
    return false;
  end if;

  v_text := v_text_block->>'text';
  if v_text is null
     or pg_catalog.char_length(v_text) < 1
     or pg_catalog.char_length(v_text) > 16000 then
    return false;
  end if;

  select pg_catalog.count(*)::integer
    into v_ref_keys
    from pg_catalog.jsonb_object_keys(v_ref_block);

  if v_ref_keys <> 4
     or pg_catalog.jsonb_typeof(v_ref_block->'type') is distinct from 'string'
     or (v_ref_block->>'type') is distinct from 'handoff_ref'
     or pg_catalog.jsonb_typeof(v_ref_block->'handoffId') is distinct from 'string'
     or (v_ref_block->>'handoffId') is distinct from p_handoff_id::text
     or pg_catalog.jsonb_typeof(v_ref_block->'action') is distinct from 'string'
     or pg_catalog.jsonb_typeof(v_ref_block->'status') is distinct from 'string' then
    return false;
  end if;

  v_action := v_ref_block->>'action';
  v_status := v_ref_block->>'status';

  if v_action not in ('create', 'accept', 'ask_clarification', 'provide_clarification', 'return_result', 'complete', 'decline', 'cancel')
     or v_status not in ('open', 'accepted', 'needs_clarification', 'returned', 'completed', 'declined', 'cancelled') then
    return false;
  end if;

  return true;
end;
$$;

create table if not exists public.handoffs (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  request_id uuid null,
  sender_participant_id uuid not null,
  recipient_participant_id uuid not null,
  status text not null default 'open',
  title text not null,
  objective text not null,
  summary text not null,
  expected_result text not null,
  decisions jsonb not null default '[]'::jsonb,
  constraints jsonb not null default '[]'::jsonb,
  open_questions jsonb not null default '[]'::jsonb,
  citations jsonb not null default '[]'::jsonb,
  result_summary text null,
  origin_message_id uuid null,
  latest_message_id uuid null,
  idempotency_key text not null,
  payload_hash text not null,
  closed_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint handoffs_pkey primary key (id),
  constraint handoffs_workspace_id_id_key unique (workspace_id, id),
  constraint handoffs_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint handoffs_sender_idempotency_key unique (workspace_id, conversation_id, sender_participant_id, idempotency_key),
  constraint handoffs_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint handoffs_workspace_request_fkey foreign key (workspace_id, conversation_id, request_id) references public.requests (workspace_id, conversation_id, id) on delete cascade,
  constraint handoffs_sender_fkey foreign key (workspace_id, sender_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint handoffs_recipient_fkey foreign key (workspace_id, recipient_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint handoffs_origin_message_fkey foreign key (workspace_id, conversation_id, origin_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint handoffs_latest_message_fkey foreign key (workspace_id, conversation_id, latest_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint handoffs_status_check check (status in ('open', 'accepted', 'needs_clarification', 'returned', 'completed', 'declined', 'cancelled')),
  constraint handoffs_closed_pair_check check ((status in ('completed', 'declined', 'cancelled')) = (closed_at is not null)),
  constraint handoffs_not_self_check check (sender_participant_id <> recipient_participant_id),
  constraint handoffs_title_check check (pg_catalog.char_length(title) between 1 and 200 and pg_catalog.char_length(pg_catalog.btrim(title, E' \t\r\n')) >= 1),
  constraint handoffs_objective_check check (pg_catalog.char_length(objective) between 1 and 2000 and pg_catalog.char_length(pg_catalog.btrim(objective, E' \t\r\n')) >= 1),
  constraint handoffs_summary_check check (pg_catalog.char_length(summary) between 1 and 12000 and pg_catalog.char_length(pg_catalog.btrim(summary, E' \t\r\n')) >= 1),
  constraint handoffs_expected_result_check check (pg_catalog.char_length(expected_result) between 1 and 4000 and pg_catalog.char_length(pg_catalog.btrim(expected_result, E' \t\r\n')) >= 1),
  constraint handoffs_decisions_check check (util.are_valid_handoff_text_array(decisions, 50, 500)),
  constraint handoffs_constraints_check check (util.are_valid_handoff_text_array(constraints, 50, 500)),
  constraint handoffs_open_questions_check check (util.are_valid_handoff_text_array(open_questions, 50, 500)),
  constraint handoffs_citations_check check (util.are_valid_handoff_citations(citations)),
  constraint handoffs_result_summary_check check (result_summary is null or (pg_catalog.char_length(result_summary) between 1 and 12000 and pg_catalog.char_length(pg_catalog.btrim(result_summary, E' \t\r\n')) >= 1)),
  constraint handoffs_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint handoffs_payload_hash_check check (payload_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists handoffs_workspace_created_idx
  on public.handoffs (workspace_id, created_at desc, id desc);

create index if not exists handoffs_conversation_created_idx
  on public.handoffs (workspace_id, conversation_id, created_at desc, id desc);

create index if not exists handoffs_recipient_status_idx
  on public.handoffs (workspace_id, recipient_participant_id, status, created_at desc, id desc);

create table if not exists public.handoff_items (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  handoff_id uuid not null,
  position integer not null,
  item_kind text not null,
  source_conversation_id uuid not null,
  message_id uuid null,
  artefact_id uuid null,
  artefact_version_id uuid null,
  note text null,
  created_at timestamptz not null default now(),
  constraint handoff_items_pkey primary key (id),
  constraint handoff_items_workspace_id_id_key unique (workspace_id, id),
  constraint handoff_items_handoff_position_key unique (workspace_id, handoff_id, position),
  constraint handoff_items_handoff_fkey foreign key (workspace_id, conversation_id, handoff_id) references public.handoffs (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_items_source_conversation_fkey foreign key (workspace_id, source_conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint handoff_items_message_fkey foreign key (workspace_id, source_conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_items_artefact_fkey foreign key (workspace_id, source_conversation_id, artefact_id) references public.artefacts (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_items_artefact_version_fkey foreign key (workspace_id, artefact_version_id) references public.artefact_versions (workspace_id, id) on delete cascade,
  constraint handoff_items_position_check check (position between 1 and 50),
  constraint handoff_items_kind_check check (item_kind in ('message', 'artefact_version')),
  constraint handoff_items_ref_pair_check check (
    (item_kind = 'message' and message_id is not null and artefact_id is null and artefact_version_id is null)
    or (item_kind = 'artefact_version' and message_id is null and artefact_id is not null and artefact_version_id is not null)
  ),
  constraint handoff_items_note_check check (note is null or (pg_catalog.char_length(note) between 1 and 500 and pg_catalog.char_length(pg_catalog.btrim(note, E' \t\r\n')) >= 1))
);

create unique index if not exists handoff_items_handoff_message_key
  on public.handoff_items (workspace_id, handoff_id, message_id)
  where message_id is not null;

create unique index if not exists handoff_items_handoff_artefact_version_key
  on public.handoff_items (workspace_id, handoff_id, artefact_version_id)
  where artefact_version_id is not null;

create table if not exists public.handoff_transitions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  handoff_id uuid not null,
  actor_participant_id uuid not null,
  via_admin boolean not null default false,
  action text not null,
  from_status text null,
  to_status text not null,
  note text null,
  message_id uuid null,
  idempotency_key text not null,
  payload_hash text not null,
  created_at timestamptz not null default now(),
  constraint handoff_transitions_pkey primary key (id),
  constraint handoff_transitions_workspace_id_id_key unique (workspace_id, id),
  constraint handoff_transitions_actor_idempotency_key unique (workspace_id, handoff_id, actor_participant_id, idempotency_key),
  constraint handoff_transitions_handoff_fkey foreign key (workspace_id, conversation_id, handoff_id) references public.handoffs (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_transitions_actor_fkey foreign key (workspace_id, actor_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint handoff_transitions_message_fkey foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_transitions_action_check check (action in ('create', 'accept', 'ask_clarification', 'provide_clarification', 'return_result', 'complete', 'decline', 'cancel')),
  constraint handoff_transitions_status_check check (
    (from_status is null or from_status in ('open', 'accepted', 'needs_clarification', 'returned', 'completed', 'declined', 'cancelled'))
    and to_status in ('open', 'accepted', 'needs_clarification', 'returned', 'completed', 'declined', 'cancelled')
  ),
  constraint handoff_transitions_create_check check ((action = 'create') = (from_status is null)),
  constraint handoff_transitions_admin_check check (not via_admin or (action = 'cancel' and message_id is null)),
  constraint handoff_transitions_note_check check (note is null or (pg_catalog.char_length(note) between 1 and 4000 and pg_catalog.char_length(pg_catalog.btrim(note, E' \t\r\n')) >= 1)),
  constraint handoff_transitions_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint handoff_transitions_payload_hash_check check (payload_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists handoff_transitions_handoff_created_idx
  on public.handoff_transitions (workspace_id, handoff_id, created_at asc, id asc);

create table if not exists public.handoff_exports (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  handoff_id uuid not null,
  requested_by_participant_id uuid not null,
  requested_by_credential_id uuid null,
  requested_by_connection_id uuid null,
  status text not null default 'pending',
  schema_version text not null default 'nech.handoff.v1',
  artefact_id uuid null,
  artefact_version_id uuid null,
  manifest_sha256 text null,
  archive_sha256 text null,
  archive_size_bytes bigint null,
  redacted_item_count integer not null default 0,
  error_reason text null,
  attempt integer not null default 0,
  lease_token uuid null,
  lease_expires_at timestamptz null,
  next_attempt_at timestamptz not null default now(),
  completed_at timestamptz null,
  requester_can_read_messages boolean not null default false,
  requester_can_read_artefacts boolean not null default false,
  idempotency_key text not null,
  payload_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint handoff_exports_pkey primary key (id),
  constraint handoff_exports_workspace_id_id_key unique (workspace_id, id),
  constraint handoff_exports_requester_idempotency_key unique (workspace_id, handoff_id, requested_by_participant_id, idempotency_key),
  constraint handoff_exports_handoff_fkey foreign key (workspace_id, conversation_id, handoff_id) references public.handoffs (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_exports_requester_fkey foreign key (workspace_id, requested_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint handoff_exports_artefact_fkey foreign key (workspace_id, conversation_id, artefact_id) references public.artefacts (workspace_id, conversation_id, id) on delete cascade,
  constraint handoff_exports_artefact_version_fkey foreign key (workspace_id, artefact_version_id) references public.artefact_versions (workspace_id, id) on delete cascade,
  constraint handoff_exports_status_check check (status in ('pending', 'exporting', 'ready', 'failed')),
  constraint handoff_exports_schema_version_check check (schema_version = 'nech.handoff.v1'),
  constraint handoff_exports_attempt_check check (attempt between 0 and 5),
  constraint handoff_exports_lease_pair_check check (
    (status = 'exporting' and lease_token is not null and lease_expires_at is not null)
    or (status <> 'exporting' and lease_token is null and lease_expires_at is null)
  ),
  constraint handoff_exports_ready_check check (
    (status = 'ready' and artefact_id is not null and artefact_version_id is not null and manifest_sha256 is not null and archive_sha256 is not null and archive_size_bytes is not null and completed_at is not null and error_reason is null)
    or (status <> 'ready' and artefact_id is null and artefact_version_id is null and manifest_sha256 is null and archive_sha256 is null and archive_size_bytes is null)
  ),
  constraint handoff_exports_terminal_check check (
    (status in ('ready', 'failed')) = (completed_at is not null)
    and (status <> 'failed' or error_reason is not null)
  ),
  constraint handoff_exports_sha_check check (
    (manifest_sha256 is null or manifest_sha256 ~ '^[0-9a-f]{64}$')
    and (archive_sha256 is null or archive_sha256 ~ '^[0-9a-f]{64}$')
  ),
  constraint handoff_exports_size_check check (archive_size_bytes is null or archive_size_bytes between 1 and 104857600),
  constraint handoff_exports_redacted_check check (redacted_item_count >= 0),
  constraint handoff_exports_error_reason_check check (error_reason is null or (pg_catalog.char_length(error_reason) between 1 and 500 and pg_catalog.char_length(pg_catalog.btrim(error_reason, E' \t\r\n')) >= 1)),
  constraint handoff_exports_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint handoff_exports_payload_hash_check check (payload_hash ~ '^[0-9a-f]{64}$')
);

create index if not exists handoff_exports_handoff_created_idx
  on public.handoff_exports (workspace_id, handoff_id, created_at desc, id desc);

create index if not exists handoff_exports_due_idx
  on public.handoff_exports (next_attempt_at asc, id asc)
  where status = 'pending';

create index if not exists handoff_exports_stale_idx
  on public.handoff_exports (lease_expires_at asc, id asc)
  where status = 'exporting';

alter table public.messages
  add column if not exists handoff_id uuid null;

alter table public.messages
  add constraint messages_handoff_fkey
  foreign key (workspace_id, conversation_id, handoff_id)
  references public.handoffs (workspace_id, conversation_id, id)
  on delete cascade
  not valid;

alter table public.messages
  drop constraint if exists messages_kind_check;

alter table public.messages
  add constraint messages_kind_check
  check (kind in ('message', 'request', 'response', 'event', 'handoff'))
  not valid;

alter table public.messages
  drop constraint if exists messages_kind_request_pair_check;

alter table public.messages
  add constraint messages_kind_request_pair_check
  check (
    (kind = 'message' and request_id is null and handoff_id is null)
    or (kind in ('request', 'response', 'event') and request_id is not null and handoff_id is null and correlation_id is not null)
    or (kind = 'handoff' and handoff_id is not null and request_id is null and correlation_id is not null)
  )
  not valid;

alter table public.messages
  drop constraint if exists messages_blocks_live_or_tombstone_check;

alter table public.messages
  add constraint messages_blocks_live_or_tombstone_check
  check (
    (deleted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
    or (deleted_at is null and kind in ('request', 'response', 'event') and util.are_valid_request_message_blocks(blocks, request_id))
    or (deleted_at is null and kind = 'handoff' and util.are_valid_handoff_message_blocks(blocks, handoff_id))
    or (deleted_at is not null and kind = 'message' and blocks = '[]'::jsonb)
  )
  not valid;

alter table public.messages validate constraint messages_handoff_fkey;
alter table public.messages validate constraint messages_kind_check;
alter table public.messages validate constraint messages_kind_request_pair_check;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;

create index if not exists messages_workspace_handoff_idx
  on public.messages (workspace_id, handoff_id)
  where handoff_id is not null;

grant select (handoff_id) on table public.messages to nech_tenant, nech_delivery_writer;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_refs jsonb;
  v_new_refs jsonb;
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.sequence is distinct from old.sequence
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.thread_root_message_id is distinct from old.thread_root_message_id
     or new.broadcast_to_channel is distinct from old.broadcast_to_channel
     or new.posted_at is distinct from old.posted_at
     or new.kind is distinct from old.kind
     or new.request_id is distinct from old.request_id
     or new.handoff_id is distinct from old.handoff_id
     or new.correlation_id is distinct from old.correlation_id
     or new.causation_id is distinct from old.causation_id then
    raise exception 'immutable message envelope column cannot change' using errcode = '42501';
  end if;

  if old.kind <> 'message' then
    if new.blocks is distinct from old.blocks
       or new.deleted_at is distinct from old.deleted_at
       or new.deleted_by_participant_id is distinct from old.deleted_by_participant_id
       or new.revision_count is distinct from old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'correlated message is immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.deleted_at is not null then
    raise exception 'soft-deleted message tombstone is immutable' using errcode = '42501';
  end if;

  if new.deleted_at is null then
    if new.deleted_by_participant_id is not null then
      raise exception 'deleted_by_participant_id must be null on live message' using errcode = '23514';
    end if;
    if not util.are_valid_live_message_blocks(new.blocks) then
      raise exception 'invalid live message blocks' using errcode = '23514';
    end if;
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_old_refs
      from pg_catalog.jsonb_array_elements(old.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_new_refs
      from pg_catalog.jsonb_array_elements(new.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    if v_new_refs is distinct from v_old_refs then
      raise exception 'message artefact_ref attachments are immutable' using errcode = '42501';
    end if;
    if new.blocks is distinct from old.blocks then
      if new.revision_count <> old.revision_count + 1 or new.edited_at is null then
        raise exception 'body edit must increment revision_count by 1 and set edited_at' using errcode = '23514';
      end if;
    else
      if new.revision_count <> old.revision_count or new.edited_at is distinct from old.edited_at then
        raise exception 'no-op body edit cannot increment revision_count' using errcode = '23514';
      end if;
    end if;
  else
    if new.deleted_by_participant_id is null
       or new.blocks <> '[]'::jsonb
       or new.revision_count <> old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'invalid soft-delete message transition' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop function if exists private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer);

create or replace function private.edit_message_in_tx(
  p_conversation_id uuid,
  p_message_id uuid,
  p_blocks jsonb,
  p_replace_mentions boolean,
  p_mention_participant_ids uuid[],
  p_expected_revision integer
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  revision_count integer,
  edited_at timestamptz,
  posted_at timestamptz,
  thread_root_message_id uuid,
  broadcast_to_channel boolean,
  sender_participant_id uuid,
  blocks jsonb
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
  v_requested_mentions uuid[] := '{}'::uuid[];
  v_existing_mentions uuid[] := '{}'::uuid[];
  v_added_mentions uuid[] := '{}'::uuid[];
  v_removed_mentions uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_msg record;
  v_target_id uuid;
  v_target_ok boolean;
  v_existing_refs jsonb := '[]'::jsonb;
  v_merged_blocks jsonb;
  v_next_revision integer;
  v_next_edited_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null
     or p_replace_mentions is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if p_expected_revision is not null and p_expected_revision < 0 then
    return query select 'invalid_input'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if p_replace_mentions then
    if p_mention_participant_ids is not null then
      if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
        return;
      end if;
      select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
        into v_requested_mentions
        from pg_catalog.unnest(p_mention_participant_ids) as pid;
      if coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 50 then
        return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
        return;
      end if;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact'
     or (p_replace_mentions and coalesce(pg_catalog.array_length(v_requested_mentions, 1), 0) > 0) then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or (p_replace_mentions and ct.participant_id = any(v_requested_mentions))
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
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
      || v_requested_mentions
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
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
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
      return;
    end if;
  end if;

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.blocks,
    m.revision_count,
    m.edited_at,
    m.posted_at,
    m.deleted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if v_msg.sender_participant_id <> v_caller_id then
    return query select 'forbidden_author'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query select 'message_deleted'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
    return;
  end if;

  if p_expected_revision is not null and v_msg.revision_count <> p_expected_revision then
    return query select 'stale_revision'::text, null::uuid, null::bigint, v_msg.revision_count, v_msg.edited_at, v_msg.posted_at, v_msg.thread_root_message_id, v_msg.broadcast_to_channel, v_msg.sender_participant_id, v_msg.blocks;
    return;
  end if;

  if p_replace_mentions then
    select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id::text asc), '{}'::uuid[])
      into v_existing_mentions
      from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = p_message_id;

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_added_mentions
      from pg_catalog.unnest(v_requested_mentions) as pid
     where not (pid = any(v_existing_mentions));

    select coalesce(pg_catalog.array_agg(pid order by pid::text asc), '{}'::uuid[])
      into v_removed_mentions
      from pg_catalog.unnest(v_existing_mentions) as pid
     where not (pid = any(v_requested_mentions));

    foreach v_target_id in array v_added_mentions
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
        return query select 'invalid_mention_target'::text, null::uuid, null::bigint, 0, null::timestamptz, null::timestamptz, null::uuid, false, null::uuid, null::jsonb;
        return;
      end if;
    end loop;

    if coalesce(pg_catalog.array_length(v_removed_mentions, 1), 0) > 0 then
      delete from public.message_mentions mm
       where mm.workspace_id = v_workspace_id
         and mm.conversation_id = p_conversation_id
         and mm.message_id = p_message_id
         and mm.mentioned_participant_id = any(v_removed_mentions);
    end if;

    if coalesce(pg_catalog.array_length(v_added_mentions, 1), 0) > 0 then
      insert into public.message_mentions (
        workspace_id,
        conversation_id,
        message_id,
        mentioned_participant_id
      )
      select
        v_workspace_id,
        p_conversation_id,
        p_message_id,
        pid
        from pg_catalog.unnest(v_added_mentions) as pid;
    end if;
  end if;

  select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
    into v_existing_refs
    from pg_catalog.jsonb_array_elements(v_msg.blocks) with ordinality as items(elem, ord)
   where elem->>'type' = 'artefact_ref';

  v_merged_blocks := p_blocks || v_existing_refs;

  if v_msg.blocks is distinct from v_merged_blocks then
    v_next_revision := v_msg.revision_count + 1;
    v_next_edited_at := now();

    update public.messages m
       set blocks = v_merged_blocks,
           revision_count = v_next_revision,
           edited_at = v_next_edited_at
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;
  else
    v_next_revision := v_msg.revision_count;
    v_next_edited_at := v_msg.edited_at;
  end if;

  return query
    select
      'ok'::text,
      v_msg.id,
      v_msg.sequence,
      v_next_revision,
      v_next_edited_at,
      v_msg.posted_at,
      v_msg.thread_root_message_id,
      v_msg.broadcast_to_channel,
      v_msg.sender_participant_id,
      v_merged_blocks;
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
      'kind', m.kind,
      'requestId', m.request_id,
      'handoffId', m.handoff_id,
      'correlationId', m.correlation_id,
      'causationId', m.causation_id,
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

create or replace function private.append_message_core_with_handoff_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_handoff_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[]
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_next_sequence bigint;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
begin
  if v_workspace_id is null
     or p_conversation_id is null
     or p_sender_participant_id is null
     or p_message_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_blocks is null
     or p_kind is null
     or p_broadcast_to_channel is null then
    raise exception 'invalid append_message_core_with_handoff_in_tx arguments' using errcode = '22023';
  end if;

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  if not found then
    raise exception 'conversation unavailable in append_message_core_with_handoff_in_tx' using errcode = '22023';
  end if;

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
    kind,
    request_id,
    handoff_id,
    correlation_id,
    causation_id,
    posted_at,
    thread_root_message_id,
    broadcast_to_channel,
    revision_count,
    edited_at,
    deleted_at,
    deleted_by_participant_id
  ) values (
    p_message_id,
    v_workspace_id,
    p_conversation_id,
    p_sender_participant_id,
    v_next_sequence,
    p_idempotency_key,
    p_payload_hash,
    p_blocks,
    p_kind,
    p_request_id,
    p_handoff_id,
    p_correlation_id,
    p_causation_id,
    v_posted_at,
    p_thread_root_message_id,
    p_broadcast_to_channel,
    0,
    null,
    null,
    null
  );

  if p_mention_participant_ids is not null
     and coalesce(pg_catalog.array_length(p_mention_participant_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      pid
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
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
    p_message_id,
    cm.participant_id
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and p.revoked_at is null
     and cm.participant_id <> p_sender_participant_id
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
    p_message_id,
    'message.appended',
    'pending'
  );

  return query
    select
      p_message_id,
      v_next_sequence,
      v_posted_at,
      v_new_outbox_id,
      v_inbox_count;
end;
$$;

create or replace function private.append_message_core_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[]
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return query
    select *
      from private.append_message_core_with_handoff_in_tx(
        p_conversation_id,
        p_sender_participant_id,
        p_message_id,
        p_idempotency_key,
        p_payload_hash,
        p_blocks,
        p_kind,
        p_request_id,
        null,
        p_correlation_id,
        p_causation_id,
        p_thread_root_message_id,
        p_broadcast_to_channel,
        p_mention_participant_ids
      );
end;
$$;

drop function if exists private.append_message_in_tx(
  uuid,
  text,
  text,
  jsonb,
  uuid,
  boolean,
  uuid[],
  text,
  uuid,
  text
);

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
  p_webhook_event_id text,
  p_artefact_version_ids uuid[] default null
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
  v_artefact_version_ids uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_claim_outcome text;
  v_existing record;
  v_root record;
  v_target_id uuid;
  v_target_ok boolean;
  v_artefact_blocks jsonb := '[]'::jsonb;
  v_verified_artefact_count integer := 0;
  v_final_blocks jsonb;
  v_core record;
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

  if not util.are_valid_client_text_blocks(p_blocks) then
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

  if p_artefact_version_ids is not null then
    if pg_catalog.array_position(p_artefact_version_ids, null::uuid) is not null then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
    select coalesce(pg_catalog.array_agg(vid order by first_ord asc), '{}'::uuid[])
      into v_artefact_version_ids
      from (
        select u.vid, pg_catalog.min(u.ord) as first_ord
          from pg_catalog.unnest(p_artefact_version_ids) with ordinality as u(vid, ord)
         group by u.vid
      ) dedup;
    if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 10 then
      return query select 'artefact_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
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

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0
     and not private.has_scope('artefacts:read') then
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

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0 then
    select
      pg_catalog.count(*)::integer,
      coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'type', 'artefact_ref',
            'artefactId', v.artefact_id,
            'versionId', v.version_id,
            'versionNumber', v.version_number,
            'filename', v.filename,
            'detectedMimeType', v.detected_mime_type,
            'sizeBytes', v.size_bytes,
            'sha256', v.sha256
          )
          order by pg_catalog.array_position(v_artefact_version_ids, v.version_id) asc
        ),
        '[]'::jsonb
      )
      into v_verified_artefact_count, v_artefact_blocks
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_artefact_version_ids, p_conversation_id) as v;

    if v_verified_artefact_count <> coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false;
      return;
    end if;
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

  v_final_blocks := p_blocks || v_artefact_blocks;

  select *
    into v_core
    from private.append_message_core_with_handoff_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      p_idempotency_key,
      p_payload_hash,
      v_final_blocks,
      'message',
      null,
      null,
      null,
      null,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_mention_ids
    );

  return query
    select
      'ok'::text,
      v_core.message_id,
      v_core.sequence,
      v_core.posted_at,
      v_core.outbox_id,
      v_core.inbox_count,
      false,
      p_thread_root_message_id,
      p_broadcast_to_channel;
end;
$$;

create or replace function private.handoff_next_status(
  p_from_status text,
  p_action text,
  p_actor_role text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_from_status = 'open' and p_action = 'accept' and p_actor_role = 'recipient' then 'accepted'
    when p_from_status = 'open' and p_action = 'ask_clarification' and p_actor_role = 'recipient' then 'needs_clarification'
    when p_from_status = 'open' and p_action = 'return_result' and p_actor_role = 'recipient' then 'returned'
    when p_from_status = 'open' and p_action = 'decline' and p_actor_role = 'recipient' then 'declined'
    when p_from_status = 'open' and p_action = 'cancel' and p_actor_role in ('sender', 'admin') then 'cancelled'
    when p_from_status = 'accepted' and p_action = 'ask_clarification' and p_actor_role = 'recipient' then 'needs_clarification'
    when p_from_status = 'accepted' and p_action = 'return_result' and p_actor_role = 'recipient' then 'returned'
    when p_from_status = 'accepted' and p_action = 'decline' and p_actor_role = 'recipient' then 'declined'
    when p_from_status = 'accepted' and p_action = 'cancel' and p_actor_role in ('sender', 'admin') then 'cancelled'
    when p_from_status = 'needs_clarification' and p_action = 'provide_clarification' and p_actor_role = 'sender' then 'accepted'
    when p_from_status = 'needs_clarification' and p_action = 'return_result' and p_actor_role = 'recipient' then 'returned'
    when p_from_status = 'needs_clarification' and p_action = 'decline' and p_actor_role = 'recipient' then 'declined'
    when p_from_status = 'needs_clarification' and p_action = 'cancel' and p_actor_role in ('sender', 'admin') then 'cancelled'
    when p_from_status = 'returned' and p_action = 'complete' and p_actor_role = 'sender' then 'completed'
    when p_from_status = 'returned' and p_action = 'cancel' and p_actor_role in ('sender', 'admin') then 'cancelled'
    else null
  end
$$;

create or replace function private.handoff_message_text(
  p_action text,
  p_title text,
  p_note text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select pg_catalog.left(
    case p_action
      when 'create' then 'Handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'accept' then 'Accepted handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'ask_clarification' then 'Requested clarification on handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'provide_clarification' then 'Provided clarification on handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'return_result' then 'Returned result for handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'complete' then 'Completed handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'decline' then 'Declined handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      when 'cancel' then 'Cancelled handoff: ' || p_title || case when p_note is not null then E'\n' || p_note else '' end
      else 'Handoff update: ' || p_title
    end,
    16000
  )
$$;

create or replace function private.guard_handoff_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.request_id is distinct from old.request_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.recipient_participant_id is distinct from old.recipient_participant_id
     or new.title is distinct from old.title
     or new.objective is distinct from old.objective
     or new.summary is distinct from old.summary
     or new.expected_result is distinct from old.expected_result
     or new.decisions is distinct from old.decisions
     or new.constraints is distinct from old.constraints
     or new.open_questions is distinct from old.open_questions
     or new.citations is distinct from old.citations
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable handoff column cannot change' using errcode = '42501';
  end if;

  if old.origin_message_id is not null and new.origin_message_id is distinct from old.origin_message_id then
    raise exception 'handoff origin_message_id is immutable' using errcode = '42501';
  end if;

  if old.closed_at is not null then
    raise exception 'terminal handoff is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.guard_handoff_export_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.handoff_id is distinct from old.handoff_id
     or new.requested_by_participant_id is distinct from old.requested_by_participant_id
     or new.schema_version is distinct from old.schema_version
     or new.requester_can_read_messages is distinct from old.requester_can_read_messages
     or new.requester_can_read_artefacts is distinct from old.requester_can_read_artefacts
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable handoff export column cannot change' using errcode = '42501';
  end if;

  if new.attempt < old.attempt then
    raise exception 'handoff export attempt cannot decrease' using errcode = '42501';
  end if;

  if old.status in ('ready', 'failed') then
    raise exception 'terminal handoff export is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_handoff_child_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) and exists (
    select 1
      from public.handoffs h
     where h.workspace_id = old.workspace_id
       and h.id = old.handoff_id
  ) then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.prevent_handoff_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception '% cannot be deleted directly', tg_table_name using errcode = '42501';
  end if;

  if tg_table_name = 'handoffs' then
    if exists (
      select 1
        from public.conversations c
       where c.workspace_id = old.workspace_id
         and c.id = old.conversation_id
    ) then
      raise exception 'handoffs cannot be deleted directly' using errcode = '42501';
    end if;
    return old;
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) and exists (
    select 1
      from public.handoffs h
     where h.workspace_id = old.workspace_id
       and h.id = old.handoff_id
  ) then
    raise exception 'handoff_exports cannot be deleted directly' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.record_handoff_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
begin
  if tg_table_name = 'handoff_transitions' then
    v_event_type := case new.action
      when 'create' then 'handoff.created'
      when 'accept' then 'handoff.accepted'
      when 'ask_clarification' then 'handoff.clarification_requested'
      when 'provide_clarification' then 'handoff.clarification_provided'
      when 'return_result' then 'handoff.result_returned'
      when 'complete' then 'handoff.completed'
      when 'decline' then 'handoff.declined'
      when 'cancel' then 'handoff.cancelled'
      else null
    end;

    if v_event_type is null then
      raise exception 'unsupported handoff audit action: %', new.action using errcode = '22023';
    end if;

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
      new.actor_participant_id,
      v_event_type,
      'handoff',
      new.handoff_id,
      pg_catalog.jsonb_build_object(
        'conversation_id', new.conversation_id,
        'from', new.from_status,
        'to', new.to_status,
        'via_admin', new.via_admin
      )
    );
    return new;
  end if;

  if tg_table_name = 'handoff_exports' then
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
        new.requested_by_participant_id,
        'handoff.export_requested',
        'handoff_export',
        new.id,
        pg_catalog.jsonb_build_object(
          'handoff_id', new.handoff_id,
          'conversation_id', new.conversation_id,
          'schema_version', new.schema_version
        )
      );
      return new;
    end if;

    if old.status is distinct from new.status and new.status in ('ready', 'failed') then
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
        case when new.status = 'ready' then 'handoff.export_ready' else 'handoff.export_failed' end,
        'handoff_export',
        new.id,
        pg_catalog.jsonb_build_object(
          'handoff_id', new.handoff_id,
          'conversation_id', new.conversation_id,
          'artefact_id', new.artefact_id,
          'artefact_version_id', new.artefact_version_id,
          'archive_sha256', new.archive_sha256,
          'redacted_item_count', new.redacted_item_count,
          'error_reason', new.error_reason,
          'attempt', new.attempt
        )
      );
    end if;
    return new;
  end if;

  return new;
end;
$$;

create or replace function private.notify_realtime_m4_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_restricted_participant_id uuid := null;
begin
  if v_table = 'public.requests' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.awaiting is distinct from old.awaiting
           or new.transition_count is distinct from old.transition_count
           or new.terminal_at is distinct from old.terminal_at
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'request.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'q', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefacts' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.latest_version_number is distinct from old.latest_version_number
           or new.revoked_at is distinct from old.revoked_at
         )
       ) then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.id,
          'p', new.restricted_to_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.artefact_versions' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.scan_status is distinct from old.scan_status
           or new.revoked_at is distinct from old.revoked_at
           or new.storage_deleted_at is distinct from old.storage_deleted_at
         )
       ) then
      select a.restricted_to_participant_id
        into v_restricted_participant_id
        from public.artefacts a
       where a.workspace_id = new.workspace_id
         and a.id = new.artefact_id;

      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'artefact.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'a', new.artefact_id,
          'p', v_restricted_participant_id
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoffs' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.closed_at is distinct from old.closed_at
           or new.latest_message_id is distinct from old.latest_message_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.handoff_exports' then
    if tg_op = 'INSERT'
       or (
         tg_op = 'UPDATE'
         and (
           new.status is distinct from old.status
           or new.artefact_id is distinct from old.artefact_id
           or new.artefact_version_id is distinct from old.artefact_version_id
         )
       ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'handoff.updated',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'h', new.handoff_id,
        'p', new.requested_by_participant_id
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected m4 realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

create or replace function private.create_handoff_in_tx(
  p_conversation_id uuid,
  p_recipient_participant_id uuid,
  p_request_id uuid,
  p_title text,
  p_objective text,
  p_summary text,
  p_expected_result text,
  p_decisions jsonb,
  p_constraints jsonb,
  p_open_questions jsonb,
  p_citations jsonb,
  p_items jsonb,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  status text,
  origin_message_id uuid,
  latest_message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  replayed boolean,
  closed_at timestamptz,
  result_summary text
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
  v_title text;
  v_objective text;
  v_summary text;
  v_expected_result text;
  v_decisions jsonb := coalesce(p_decisions, '[]'::jsonb);
  v_constraints jsonb := coalesce(p_constraints, '[]'::jsonb);
  v_open_questions jsonb := coalesce(p_open_questions, '[]'::jsonb);
  v_citations jsonb := coalesce(p_citations, '[]'::jsonb);
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_item_count integer := 0;
  v_elem jsonb;
  v_item_kind text;
  v_src_conv_text text;
  v_src_conv_id uuid;
  v_msg_text text;
  v_msg_id uuid;
  v_art_text text;
  v_art_id uuid;
  v_ver_text text;
  v_ver_id uuid;
  v_note text;
  v_has_message_items boolean := false;
  v_has_artefact_items boolean := false;
  v_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_msg_ids uuid[] := '{}'::uuid[];
  v_ver_ids uuid[] := '{}'::uuid[];
  v_seen_msg_ids uuid[] := '{}'::uuid[];
  v_seen_ver_ids uuid[] := '{}'::uuid[];
  v_normalized_items jsonb := '[]'::jsonb;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_participant_ids uuid[];
  v_cid uuid;
  v_conv record;
  v_return_conv record;
  v_return_conv_found boolean := false;
  v_all_sources_found boolean := true;
  v_existing public.handoffs%rowtype;
  v_verified_ver_count integer := 0;
  v_verified_msg_count integer := 0;
  v_handoff_id uuid;
  v_now timestamptz;
  v_msg_blocks jsonb;
  v_core record;
  v_pos integer := 0;
  v_item_ok boolean;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_recipient_participant_id is null
     or p_title is null
     or p_objective is null
     or p_summary is null
     or p_expected_result is null
     or p_idempotency_key is null then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if p_recipient_participant_id = v_caller_id then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  v_objective := pg_catalog.btrim(p_objective, E' \t\r\n');
  v_summary := pg_catalog.btrim(p_summary, E' \t\r\n');
  v_expected_result := pg_catalog.btrim(p_expected_result, E' \t\r\n');

  if pg_catalog.char_length(v_title) < 1 or pg_catalog.char_length(v_title) > 200
     or pg_catalog.char_length(v_objective) < 1 or pg_catalog.char_length(v_objective) > 2000
     or pg_catalog.char_length(v_summary) < 1 or pg_catalog.char_length(v_summary) > 12000
     or pg_catalog.char_length(v_expected_result) < 1 or pg_catalog.char_length(v_expected_result) > 4000
     or pg_catalog.char_length(p_idempotency_key) < 1 or pg_catalog.char_length(p_idempotency_key) > 256
     or not util.are_valid_handoff_text_array(v_decisions, 50, 500)
     or not util.are_valid_handoff_text_array(v_constraints, 50, 500)
     or not util.are_valid_handoff_text_array(v_open_questions, 50, 500)
     or not util.are_valid_handoff_citations(v_citations)
     or pg_catalog.jsonb_typeof(v_items) <> 'array' then
    return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  v_item_count := pg_catalog.jsonb_array_length(v_items);
  if v_item_count > 50 then
    return query select 'item_limit_exceeded'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_items)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object'
       or pg_catalog.jsonb_typeof(v_elem->'itemKind') is distinct from 'string'
       or pg_catalog.jsonb_typeof(v_elem->'sourceConversationId') is distinct from 'string' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;

    v_item_kind := v_elem->>'itemKind';
    v_src_conv_text := v_elem->>'sourceConversationId';
    if v_src_conv_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
    v_src_conv_id := v_src_conv_text::uuid;

    if (v_elem ? 'note') and pg_catalog.jsonb_typeof(v_elem->'note') <> 'null' then
      if pg_catalog.jsonb_typeof(v_elem->'note') <> 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_note := pg_catalog.btrim(v_elem->>'note', E' \t\r\n');
      if pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 500 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
    else
      v_note := null;
    end if;

    v_source_conv_ids := v_source_conv_ids || v_src_conv_id;

    if v_item_kind = 'message' then
      if pg_catalog.jsonb_typeof(v_elem->'messageId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_msg_text := v_elem->>'messageId';
      if v_msg_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_msg_id := v_msg_text::uuid;
      if v_msg_id = any(v_seen_msg_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_seen_msg_ids := v_seen_msg_ids || v_msg_id;
      v_msg_ids := v_msg_ids || v_msg_id;
      v_has_message_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'message',
          'sourceConversationId', v_src_conv_id,
          'messageId', v_msg_id,
          'artefactId', null,
          'artefactVersionId', null,
          'note', v_note
        )
      );
    elsif v_item_kind = 'artefact_version' then
      if pg_catalog.jsonb_typeof(v_elem->'artefactId') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_elem->'artefactVersionId') is distinct from 'string' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_art_text := v_elem->>'artefactId';
      v_ver_text := v_elem->>'artefactVersionId';
      if v_art_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or v_ver_text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_art_id := v_art_text::uuid;
      v_ver_id := v_ver_text::uuid;
      if v_ver_id = any(v_seen_ver_ids) then
        return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
      v_seen_ver_ids := v_seen_ver_ids || v_ver_id;
      v_ver_ids := v_ver_ids || v_ver_id;
      v_has_artefact_items := true;
      v_normalized_items := v_normalized_items || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'itemKind', 'artefact_version',
          'sourceConversationId', v_src_conv_id,
          'messageId', null,
          'artefactId', v_art_id,
          'artefactVersionId', v_ver_id,
          'note', v_note
        )
      );
    else
      return query select 'invalid_input'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end loop;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'conversationId', p_conversation_id,
          'recipientParticipantId', p_recipient_participant_id,
          'requestId', p_request_id,
          'title', v_title,
          'objective', v_objective,
          'summary', v_summary,
          'expectedResult', v_expected_result,
          'decisions', v_decisions,
          'constraints', v_constraints,
          'openQuestions', v_open_questions,
          'citations', v_citations,
          'items', v_normalized_items
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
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
      array[v_caller_id, p_recipient_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_has_message_items and not private.has_scope('messages:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_has_artefact_items and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[p_conversation_id] || v_source_conv_ids) as cid;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid = p_conversation_id then
      select c.id, c.kind, c.archived_at, c.dm_pair_key
        into v_return_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for no key update;

      v_return_conv_found := found;
    else
      select c.id
        into v_conv
        from public.conversations c
       where c.workspace_id = v_workspace_id
         and c.id = v_cid
       for share;

      if not found then
        v_all_sources_found := false;
      end if;
    end if;
  end loop;

  if not v_return_conv_found then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_all_conv_ids)
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  select *
    into v_existing
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = p_conversation_id
     and h.sender_participant_id = v_caller_id
     and h.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.status,
        v_existing.origin_message_id,
        v_existing.latest_message_id,
        (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_existing.conversation_id
             and m.id = v_existing.origin_message_id
        ),
        null::uuid,
        0,
        v_existing.created_at,
        v_existing.updated_at,
        true,
        v_existing.closed_at,
        v_existing.result_summary;
    return;
  end if;

  if v_return_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_recipient_participant_id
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
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = p_recipient_participant_id
       and cm.revoked_at is null
  ) then
    return query select 'invalid_recipient'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  if v_return_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id <> p_recipient_participant_id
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if not v_all_sources_found then
    return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
    return;
  end if;

  foreach v_cid in array v_all_conv_ids
  loop
    if v_cid <> p_conversation_id then
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = v_caller_id
           and cm.revoked_at is null
      ) or not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = p_recipient_participant_id
           and cm.revoked_at is null
      ) then
        return query select 'forbidden_source_membership'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
        return;
      end if;
    end if;
  end loop;

  if p_request_id is not null then
    perform 1
      from public.requests r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.id = p_request_id
     for share;

    if not found then
      return query select 'request_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) > 0 then
    select pg_catalog.count(*)::integer
      into v_verified_ver_count
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_ver_ids, null) as v
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'artefact_version'
       and (elem->>'artefactVersionId')::uuid = v.version_id
       and (elem->>'artefactId')::uuid = v.artefact_id
       and (elem->>'sourceConversationId')::uuid = v.conversation_id;

    if v_verified_ver_count <> coalesce(pg_catalog.array_length(v_ver_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  if coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) > 0 then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(v_msg_ids)
     order by m.id::text asc
     for share;

    select pg_catalog.count(*)::integer
      into v_verified_msg_count
      from public.messages m
      join pg_catalog.jsonb_array_elements(v_normalized_items) as elem
        on elem->>'itemKind' = 'message'
       and (elem->>'messageId')::uuid = m.id
       and (elem->>'sourceConversationId')::uuid = m.conversation_id
     where m.workspace_id = v_workspace_id
       and m.deleted_at is null;

    if v_verified_msg_count <> coalesce(pg_catalog.array_length(v_msg_ids, 1), 0) then
      return query select 'message_unavailable'::text, null::uuid, null::text, null::uuid, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false, null::timestamptz, null::text;
      return;
    end if;
  end if;

  v_handoff_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();

  insert into public.handoffs (
    id,
    workspace_id,
    conversation_id,
    request_id,
    sender_participant_id,
    recipient_participant_id,
    status,
    title,
    objective,
    summary,
    expected_result,
    decisions,
    constraints,
    open_questions,
    citations,
    result_summary,
    origin_message_id,
    latest_message_id,
    idempotency_key,
    payload_hash,
    closed_at,
    created_at,
    updated_at
  ) values (
    v_handoff_id,
    v_workspace_id,
    p_conversation_id,
    p_request_id,
    v_caller_id,
    p_recipient_participant_id,
    'open',
    v_title,
    v_objective,
    v_summary,
    v_expected_result,
    v_decisions,
    v_constraints,
    v_open_questions,
    v_citations,
    null,
    null,
    null,
    p_idempotency_key,
    v_payload_hash,
    null,
    v_now,
    v_now
  );

  for v_elem in select value from pg_catalog.jsonb_array_elements(v_normalized_items)
  loop
    v_pos := v_pos + 1;
    insert into public.handoff_items (
      workspace_id,
      conversation_id,
      handoff_id,
      position,
      item_kind,
      source_conversation_id,
      message_id,
      artefact_id,
      artefact_version_id,
      note,
      created_at
    ) values (
      v_workspace_id,
      p_conversation_id,
      v_handoff_id,
      v_pos,
      v_elem->>'itemKind',
      (v_elem->>'sourceConversationId')::uuid,
      case when (v_elem->>'itemKind') = 'message' then (v_elem->>'messageId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactId')::uuid else null end,
      case when (v_elem->>'itemKind') = 'artefact_version' then (v_elem->>'artefactVersionId')::uuid else null end,
      v_elem->>'note',
      v_now
    );
  end loop;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text('create', v_title, v_objective)
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff_id,
      'action', 'create',
      'status', 'open'
    )
  );

  select *
    into v_core
    from private.append_message_core_with_handoff_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:create:' || v_handoff_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff_id,
      v_handoff_id,
      null,
      null,
      false,
      array[p_recipient_participant_id]
    );

  update public.handoffs h
     set origin_message_id = v_core.message_id,
         latest_message_id = v_core.message_id,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff_id;

  insert into public.handoff_transitions (
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_workspace_id,
    p_conversation_id,
    v_handoff_id,
    v_caller_id,
    false,
    'create',
    null,
    'open',
    null,
    v_core.message_id,
    'create:' || v_handoff_id::text,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff_id,
      'open'::text,
      v_core.message_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_now,
      v_now,
      false,
      null::timestamptz,
      null::text;
end;
$$;

create or replace function private.transition_handoff_in_tx(
  p_handoff_id uuid,
  p_action text,
  p_note text,
  p_result_summary text,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  transition_id uuid,
  from_status text,
  to_status text,
  message_id uuid,
  message_sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  closed_at timestamptz,
  updated_at timestamptz,
  replayed boolean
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
  v_note text := case when p_note is null then null else pg_catalog.btrim(p_note, E' \t\r\n') end;
  v_result_summary text := case when p_result_summary is null then null else pg_catalog.btrim(p_result_summary, E' \t\r\n') end;
  v_payload_hash text;
  v_peek record;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_counterparty_id uuid;
  v_lock_participant_ids uuid[];
  v_conv record;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_transitions%rowtype;
  v_actor_role text;
  v_other_role text;
  v_next_status text;
  v_transition_id uuid;
  v_now timestamptz;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_blocks jsonb;
  v_core record;
  v_closed_at timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_handoff_id is null
     or p_action is null
     or p_action not in ('accept', 'ask_clarification', 'provide_clarification', 'return_result', 'complete', 'decline', 'cancel')
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or (v_note is not null and (pg_catalog.char_length(v_note) < 1 or pg_catalog.char_length(v_note) > 4000))
     or (v_result_summary is not null and (pg_catalog.char_length(v_result_summary) < 1 or pg_catalog.char_length(v_result_summary) > 12000)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action = 'return_result' and v_result_summary is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action <> 'return_result' and v_result_summary is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_action in ('ask_clarification', 'provide_clarification') and v_note is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'handoffId', p_handoff_id,
          'action', p_action,
          'note', v_note,
          'resultSummary', v_result_summary
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  select h.conversation_id, h.sender_participant_id, h.recipient_participant_id
    into v_peek
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_caller_id = v_peek.sender_participant_id then
    v_counterparty_id := v_peek.recipient_participant_id;
  elsif v_caller_id = v_peek.recipient_participant_id then
    v_counterparty_id := v_peek.sender_participant_id;
  else
    v_counterparty_id := null;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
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
      || case when v_counterparty_id is not null then array[v_counterparty_id] else '{}'::uuid[] end
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_participant_ids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_peek.conversation_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_peek.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_peek.conversation_id
     and h.id = p_handoff_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.handoff_transitions ht
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id
     and ht.actor_participant_id = v_caller_id
     and ht.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_handoff.id,
        v_existing.id,
        v_existing.from_status,
        v_existing.to_status,
        v_existing.message_id,
        case when v_existing.message_id is null then null else (
          select m.sequence
            from public.messages m
           where m.workspace_id = v_workspace_id
             and m.conversation_id = v_handoff.conversation_id
             and m.id = v_existing.message_id
        ) end,
        null::uuid,
        0,
        v_handoff.closed_at,
        v_handoff.updated_at,
        true;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = v_handoff.conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_caller_id = v_handoff.sender_participant_id then
    v_actor_role := 'sender';
    v_other_role := 'recipient';
  elsif v_caller_id = v_handoff.recipient_participant_id then
    v_actor_role := 'recipient';
    v_other_role := 'sender';
  else
    return query select 'forbidden_actor'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::bigint, null::uuid, 0, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_next_status := private.handoff_next_status(v_handoff.status, p_action, v_actor_role);
  if v_next_status is null then
    if private.handoff_next_status(v_handoff.status, p_action, v_other_role) is not null then
      return query select 'forbidden_actor'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
      return;
    end if;
    return query select 'invalid_transition'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, null::uuid, null::bigint, null::uuid, 0, v_handoff.closed_at, v_handoff.updated_at, false;
    return;
  end if;

  if v_counterparty_id is not null and exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_handoff.conversation_id
       and cm.participant_id = v_counterparty_id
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
  ) then
    v_mention_ids := array[v_counterparty_id];
  end if;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();
  v_closed_at := case when v_next_status in ('completed', 'declined', 'cancelled') then v_now else null end;

  v_msg_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object(
      'type', 'text',
      'text', private.handoff_message_text(p_action, v_handoff.title, coalesce(v_note, v_result_summary))
    ),
    pg_catalog.jsonb_build_object(
      'type', 'handoff_ref',
      'handoffId', v_handoff.id,
      'action', p_action,
      'status', v_next_status
    )
  );

  select *
    into v_core
    from private.append_message_core_with_handoff_in_tx(
      v_handoff.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      'handoff:transition:' || v_transition_id::text,
      v_payload_hash,
      v_msg_blocks,
      'handoff',
      null,
      v_handoff.id,
      v_handoff.id,
      v_handoff.latest_message_id,
      v_handoff.origin_message_id,
      false,
      v_mention_ids
    );

  update public.handoffs h
     set status = v_next_status,
         result_summary = case when p_action = 'return_result' then v_result_summary else h.result_summary end,
         latest_message_id = v_core.message_id,
         closed_at = v_closed_at,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff.id;

  insert into public.handoff_transitions (
    id,
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_transition_id,
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    false,
    p_action,
    v_handoff.status,
    v_next_status,
    coalesce(v_note, case when p_action = 'return_result' then pg_catalog.left(v_result_summary, 4000) else null end),
    v_core.message_id,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff.id,
      v_transition_id,
      v_handoff.status,
      v_next_status,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      v_core.inbox_count,
      v_closed_at,
      v_now,
      false;
end;
$$;

create or replace function private.admin_cancel_handoff_in_tx(
  p_handoff_id uuid,
  p_reason text,
  p_idempotency_key text
)
returns table (
  outcome text,
  handoff_id uuid,
  transition_id uuid,
  from_status text,
  to_status text,
  closed_at timestamptz,
  updated_at timestamptz,
  replayed boolean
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
  v_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason, E' \t\r\n') end;
  v_payload_hash text;
  v_conversation_id uuid;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_transitions%rowtype;
  v_caller_ok boolean := false;
  v_transition_id uuid;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is distinct from 'human'
     or not private.is_workspace_admin() then
    return query select 'forbidden_admin'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_handoff_id is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or (v_reason is not null and (pg_catalog.char_length(v_reason) < 1 or pg_catalog.char_length(v_reason) > 4000)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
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
    return query select 'forbidden_admin'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'handoffId', p_handoff_id,
          'action', 'admin_cancel',
          'reason', v_reason
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select h.conversation_id
    into v_conversation_id
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_conversation_id
     and h.id = p_handoff_id
   for no key update;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_existing
    from public.handoff_transitions ht
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id
     and ht.actor_participant_id = v_caller_id
     and ht.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_handoff.id,
        v_existing.id,
        v_existing.from_status,
        v_existing.to_status,
        v_handoff.closed_at,
        v_handoff.updated_at,
        true;
    return;
  end if;

  if private.handoff_next_status(v_handoff.status, 'cancel', 'admin') is null then
    return query select 'invalid_transition'::text, v_handoff.id, null::uuid, v_handoff.status, null::text, v_handoff.closed_at, v_handoff.updated_at, false;
    return;
  end if;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_now := pg_catalog.clock_timestamp();

  update public.handoffs h
     set status = 'cancelled',
         closed_at = v_now,
         updated_at = v_now
   where h.workspace_id = v_workspace_id
     and h.id = v_handoff.id;

  insert into public.handoff_transitions (
    id,
    workspace_id,
    conversation_id,
    handoff_id,
    actor_participant_id,
    via_admin,
    action,
    from_status,
    to_status,
    note,
    message_id,
    idempotency_key,
    payload_hash,
    created_at
  ) values (
    v_transition_id,
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    true,
    'cancel',
    v_handoff.status,
    'cancelled',
    v_reason,
    null,
    p_idempotency_key,
    v_payload_hash,
    v_now
  );

  return query
    select
      'ok'::text,
      v_handoff.id,
      v_transition_id,
      v_handoff.status,
      'cancelled'::text,
      v_now,
      v_now,
      false;
end;
$$;

create or replace function private.request_handoff_export_in_tx(
  p_handoff_id uuid,
  p_idempotency_key text
)
returns table (
  outcome text,
  export_id uuid,
  handoff_id uuid,
  conversation_id uuid,
  status text,
  schema_version text,
  artefact_id uuid,
  artefact_version_id uuid,
  manifest_sha256 text,
  archive_sha256 text,
  archive_size_bytes bigint,
  redacted_item_count integer,
  error_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  completed_at timestamptz,
  replayed boolean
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
  v_can_read_messages boolean := false;
  v_can_read_artefacts boolean := false;
  v_payload_hash text;
  v_conversation_id uuid;
  v_handoff public.handoffs%rowtype;
  v_existing public.handoff_exports%rowtype;
  v_created public.handoff_exports%rowtype;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_handoff_id is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;
  end if;

  if not private.has_scope('handoffs:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if not private.lock_active_participant(v_workspace_id, v_caller_id) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_can_read_messages := private.has_scope('messages:read');
  v_can_read_artefacts := private.has_scope('artefacts:read');

  select h.conversation_id
    into v_conversation_id
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = p_handoff_id;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_conversation_id
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_conversation_id
     and h.id = p_handoff_id
   for share;

  if not found then
    return query select 'handoff_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'v', 1,
          'handoffId', v_handoff.id,
          'schemaVersion', 'nech.handoff.v1',
          'canReadMessages', v_can_read_messages,
          'canReadArtefacts', v_can_read_artefacts
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );

  select *
    into v_existing
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.handoff_id = v_handoff.id
     and he.requested_by_participant_id = v_caller_id
     and he.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.handoff_id,
        v_existing.conversation_id,
        v_existing.status,
        v_existing.schema_version,
        v_existing.artefact_id,
        v_existing.artefact_version_id,
        v_existing.manifest_sha256,
        v_existing.archive_sha256,
        v_existing.archive_size_bytes,
        v_existing.redacted_item_count,
        v_existing.error_reason,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.completed_at,
        true;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  insert into public.handoff_exports (
    workspace_id,
    conversation_id,
    handoff_id,
    requested_by_participant_id,
    requested_by_credential_id,
    requested_by_connection_id,
    status,
    schema_version,
    redacted_item_count,
    attempt,
    next_attempt_at,
    requester_can_read_messages,
    requester_can_read_artefacts,
    idempotency_key,
    payload_hash,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_handoff.conversation_id,
    v_handoff.id,
    v_caller_id,
    v_credential_id,
    v_connection_id,
    'pending',
    'nech.handoff.v1',
    0,
    0,
    v_now,
    v_can_read_messages,
    v_can_read_artefacts,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now
  )
  on conflict on constraint handoff_exports_requester_idempotency_key do nothing
  returning * into v_created;

  if not found then
    select *
      into v_existing
      from public.handoff_exports he
     where he.workspace_id = v_workspace_id
       and he.handoff_id = v_handoff.id
       and he.requested_by_participant_id = v_caller_id
       and he.idempotency_key = p_idempotency_key
     limit 1;

    if not found then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    if v_existing.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::uuid, null::text, null::text, null::bigint, 0, null::text, null::timestamptz, null::timestamptz, null::timestamptz, false;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.handoff_id,
        v_existing.conversation_id,
        v_existing.status,
        v_existing.schema_version,
        v_existing.artefact_id,
        v_existing.artefact_version_id,
        v_existing.manifest_sha256,
        v_existing.archive_sha256,
        v_existing.archive_size_bytes,
        v_existing.redacted_item_count,
        v_existing.error_reason,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.completed_at,
        true;
    return;
  end if;

  return query
    select
      'ok'::text,
      v_created.id,
      v_created.handoff_id,
      v_created.conversation_id,
      v_created.status,
      v_created.schema_version,
      v_created.artefact_id,
      v_created.artefact_version_id,
      v_created.manifest_sha256,
      v_created.archive_sha256,
      v_created.archive_size_bytes,
      v_created.redacted_item_count,
      v_created.error_reason,
      v_created.created_at,
      v_created.updated_at,
      v_created.completed_at,
      false;
end;
$$;

create or replace function private.list_due_handoff_exports_for_worker(
  p_before timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns table (
  workspace_id uuid,
  handoff_export_id uuid,
  handoff_id uuid,
  conversation_id uuid,
  status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_before timestamptz := coalesce(p_before, pg_catalog.clock_timestamp());
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  return query
    select
      he.workspace_id,
      he.id,
      he.handoff_id,
      he.conversation_id,
      he.status
      from public.handoff_exports he
     where (
       (he.status = 'pending' and he.next_attempt_at <= v_before)
       or (he.status = 'exporting' and he.lease_expires_at <= v_before)
     )
       and (p_after_id is null or he.id > p_after_id)
     order by he.id asc
     limit v_limit;
end;
$$;

create or replace function private.lookup_handoff_export_for_worker(
  p_workspace_id uuid,
  p_handoff_export_id uuid
)
returns table (
  workspace_id uuid,
  handoff_export_id uuid,
  handoff_id uuid,
  conversation_id uuid,
  status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null or p_handoff_export_id is null then
    return;
  end if;

  return query
    select
      he.workspace_id,
      he.id,
      he.handoff_id,
      he.conversation_id,
      he.status
      from public.handoff_exports he
     where he.workspace_id = p_workspace_id
       and he.id = p_handoff_export_id
     limit 1;
end;
$$;

create or replace function private.claim_handoff_export_in_tx(
  p_handoff_export_id uuid,
  p_lease_seconds integer
)
returns table (
  outcome text,
  export_id uuid,
  handoff_id uuid,
  conversation_id uuid,
  requested_by_participant_id uuid,
  lease_token uuid,
  attempt integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_export_id uuid := private.current_handoff_export_id();
  v_exp public.handoff_exports%rowtype;
  v_now timestamptz;
  v_lease_token uuid;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_export_id is null
     or p_handoff_export_id is null
     or v_bound_export_id is distinct from p_handoff_export_id
     or p_lease_seconds is null
     or p_lease_seconds < 30
     or p_lease_seconds > 600 then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::integer;
    return;
  end if;

  select *
    into v_exp
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id
   for no key update of he skip locked;

  if not found then
    if exists (
      select 1
        from public.handoff_exports he
       where he.workspace_id = v_workspace_id
         and he.id = p_handoff_export_id
    ) then
      return query select 'busy'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::integer;
      return;
    end if;
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::uuid, null::integer;
    return;
  end if;

  if v_exp.status in ('ready', 'failed') then
    return query select 'already_terminal'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_exp.status = 'pending' and v_exp.next_attempt_at > v_now then
    return query select 'not_due'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  if v_exp.status = 'exporting' and v_exp.lease_expires_at > v_now then
    return query select 'busy'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  if v_exp.attempt >= 5 then
    update public.handoff_exports he
       set status = 'failed',
           error_reason = 'export lease retry budget exhausted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id;

    return query select 'exhausted'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  v_lease_token := pg_catalog.gen_random_uuid();

  update public.handoff_exports he
     set status = 'exporting',
         attempt = he.attempt + 1,
         lease_token = v_lease_token,
         lease_expires_at = v_now + pg_catalog.make_interval(secs => p_lease_seconds),
         updated_at = v_now
   where he.workspace_id = v_workspace_id
     and he.id = v_exp.id
  returning * into v_exp;

  return query
    select
      'claimed'::text,
      v_exp.id,
      v_exp.handoff_id,
      v_exp.conversation_id,
      v_exp.requested_by_participant_id,
      v_exp.lease_token,
      v_exp.attempt;
end;
$$;

create or replace function private.check_handoff_export_requester_auth_in_tx(
  p_workspace_id uuid,
  p_participant_id uuid,
  p_credential_id uuid,
  p_connection_id uuid,
  p_lock boolean
)
returns table (
  is_active boolean,
  can_read_handoffs boolean,
  can_read_messages boolean,
  can_read_artefacts boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_cred record;
  v_cred_scopes text[] := null;
  v_conn_found boolean := false;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or p_workspace_id is null
     or p_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id() then
    return query select false, false, false, false;
    return;
  end if;

  if p_credential_id is not null then
    if coalesce(p_lock, false) then
      select c.scopes
        into v_cred
        from private.credentials c
       where c.workspace_id = p_workspace_id
         and c.id = p_credential_id
         and c.participant_id = p_participant_id
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp())
       for share;
    else
      select c.scopes
        into v_cred
        from private.credentials c
       where c.workspace_id = p_workspace_id
         and c.id = p_credential_id
         and c.participant_id = p_participant_id
         and c.revoked_at is null
         and (c.expires_at is null or c.expires_at > pg_catalog.clock_timestamp());
    end if;

    if not found then
      return query select false, false, false, false;
      return;
    end if;
    v_cred_scopes := v_cred.scopes;
  end if;

  if p_connection_id is not null then
    if coalesce(p_lock, false) then
      perform 1
        from public.connections cn
       where cn.workspace_id = p_workspace_id
         and cn.id = p_connection_id
         and cn.participant_id = p_participant_id
         and cn.revoked_at is null
       for share;
      v_conn_found := found;
    else
      select exists (
        select 1
          from public.connections cn
         where cn.workspace_id = p_workspace_id
           and cn.id = p_connection_id
           and cn.participant_id = p_participant_id
           and cn.revoked_at is null
      ) into v_conn_found;
    end if;

    if not v_conn_found then
      return query select false, false, false, false;
      return;
    end if;
  end if;

  return query
    select
      true,
      (v_cred_scopes is null or 'handoffs:read' = any(v_cred_scopes)),
      (v_cred_scopes is null or 'messages:read' = any(v_cred_scopes)),
      (v_cred_scopes is null or 'artefacts:read' = any(v_cred_scopes));
end;
$$;

create or replace function private.load_handoff_export_context_in_tx(
  p_handoff_export_id uuid,
  p_lease_token uuid
)
returns table (
  outcome text,
  handoff_json jsonb,
  items_json jsonb,
  transitions_json jsonb,
  return_conversation_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_export_id uuid := private.current_handoff_export_id();
  v_exp public.handoff_exports%rowtype;
  v_handoff public.handoffs%rowtype;
  v_auth record;
  v_requester record;
  v_contact_scopes text[] := null;
  v_can_read_messages boolean := false;
  v_can_read_artefacts boolean := false;
  v_return_conv_json jsonb;
  v_handoff_json jsonb;
  v_transitions_json jsonb := '[]'::jsonb;
  v_items_json jsonb := '[]'::jsonb;
  v_item record;
  v_is_source_member boolean;
  v_msg record;
  v_av record;
  v_item_entry jsonb;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_export_id is null
     or p_handoff_export_id is null
     or v_bound_export_id is distinct from p_handoff_export_id
     or p_lease_token is null then
    return query select 'forbidden'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select *
    into v_exp
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id
     and he.status = 'exporting'
     and he.lease_token = p_lease_token
     and he.lease_expires_at > pg_catalog.clock_timestamp();

  if not found then
    return query select 'stale_lease'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select *
    into v_auth
    from private.check_handoff_export_requester_auth_in_tx(
      v_workspace_id,
      v_exp.requested_by_participant_id,
      v_exp.requested_by_credential_id,
      v_exp.requested_by_connection_id,
      false
    );

  if not coalesce(v_auth.is_active, false) or not coalesce(v_auth.can_read_handoffs, false) then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select p.id, p.kind, p.display_name, p.revoked_at
    into v_requester
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_exp.requested_by_participant_id;

  if not found or v_requester.revoked_at is not null then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  if v_requester.kind = 'external_contact' then
    select ct.scopes
      into v_contact_scopes
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and ct.participant_id = v_requester.id
       and ct.revoked_at is null
     limit 1;

    if not found or not ('handoffs:read' = any(v_contact_scopes)) then
      return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
      return;
    end if;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_exp.conversation_id
       and cm.participant_id = v_exp.requested_by_participant_id
       and cm.revoked_at is null
  ) then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  v_can_read_messages := v_exp.requester_can_read_messages
    and coalesce(v_auth.can_read_messages, false)
    and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
  v_can_read_artefacts := v_exp.requester_can_read_artefacts
    and coalesce(v_auth.can_read_artefacts, false)
    and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = v_exp.handoff_id;

  if not found then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select pg_catalog.jsonb_build_object(
    'id', c.id,
    'kind', c.kind,
    'slug', ch.slug,
    'name', ch.name
  )
    into v_return_conv_json
    from public.conversations c
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
   where c.workspace_id = v_workspace_id
     and c.id = v_handoff.conversation_id;

  select pg_catalog.jsonb_build_object(
    'id', v_handoff.id,
    'workspaceId', v_handoff.workspace_id,
    'conversationId', v_handoff.conversation_id,
    'requestId', v_handoff.request_id,
    'senderParticipantId', v_handoff.sender_participant_id,
    'senderDisplayName', sp.display_name,
    'recipientParticipantId', v_handoff.recipient_participant_id,
    'recipientDisplayName', rp.display_name,
    'status', v_handoff.status,
    'title', v_handoff.title,
    'objective', v_handoff.objective,
    'summary', v_handoff.summary,
    'expectedResult', v_handoff.expected_result,
    'decisions', v_handoff.decisions,
    'constraints', v_handoff.constraints,
    'openQuestions', v_handoff.open_questions,
    'citations', v_handoff.citations,
    'resultSummary', v_handoff.result_summary,
    'originMessageId', v_handoff.origin_message_id,
    'latestMessageId', v_handoff.latest_message_id,
    'closedAt', case when v_handoff.closed_at is null then null else pg_catalog.to_char(v_handoff.closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'createdAt', pg_catalog.to_char(v_handoff.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updatedAt', pg_catalog.to_char(v_handoff.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
    into v_handoff_json
    from public.participants sp
    join public.participants rp
      on rp.workspace_id = v_workspace_id
     and rp.id = v_handoff.recipient_participant_id
   where sp.workspace_id = v_workspace_id
     and sp.id = v_handoff.sender_participant_id;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', ht.id,
        'actorParticipantId', ht.actor_participant_id,
        'actorDisplayName', ap.display_name,
        'viaAdmin', ht.via_admin,
        'action', ht.action,
        'fromStatus', ht.from_status,
        'toStatus', ht.to_status,
        'note', ht.note,
        'messageId', ht.message_id,
        'createdAt', pg_catalog.to_char(ht.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      )
      order by ht.created_at asc, ht.id asc
    ),
    '[]'::jsonb
  )
    into v_transitions_json
    from public.handoff_transitions ht
    left join public.participants ap
      on ap.workspace_id = ht.workspace_id
     and ap.id = ht.actor_participant_id
   where ht.workspace_id = v_workspace_id
     and ht.handoff_id = v_handoff.id;

  for v_item in
    select *
      from public.handoff_items hi
     where hi.workspace_id = v_workspace_id
       and hi.handoff_id = v_handoff.id
     order by hi.position asc
  loop
    select exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_item.source_conversation_id
         and cm.participant_id = v_exp.requested_by_participant_id
         and cm.revoked_at is null
    ) into v_is_source_member;

    if v_item.item_kind = 'message' then
      if not v_is_source_member or not v_can_read_messages then
        v_item_entry := pg_catalog.jsonb_build_object(
          'itemId', v_item.id,
          'position', v_item.position,
          'itemKind', 'message',
          'redacted', true,
          'reason', 'access_lost'
        );
      else
        select
          m.id,
          m.sequence,
          m.sender_participant_id,
          sp.display_name as sender_display_name,
          m.posted_at,
          m.blocks,
          m.deleted_at
          into v_msg
          from public.messages m
          left join public.participants sp
            on sp.workspace_id = m.workspace_id
           and sp.id = m.sender_participant_id
         where m.workspace_id = v_workspace_id
           and m.conversation_id = v_item.source_conversation_id
           and m.id = v_item.message_id;

        if not found or v_msg.deleted_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'message',
            'sourceConversationId', v_item.source_conversation_id,
            'messageId', v_item.message_id,
            'redacted', true,
            'reason', 'deleted'
          );
        else
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'message',
            'sourceConversationId', v_item.source_conversation_id,
            'messageId', v_msg.id,
            'sequence', v_msg.sequence::text,
            'senderParticipantId', v_msg.sender_participant_id,
            'senderDisplayName', v_msg.sender_display_name,
            'postedAt', pg_catalog.to_char(v_msg.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'blocks', v_msg.blocks,
            'note', v_item.note,
            'redacted', false
          );
        end if;
      end if;
    else
      if not v_is_source_member or not v_can_read_artefacts then
        v_item_entry := pg_catalog.jsonb_build_object(
          'itemId', v_item.id,
          'position', v_item.position,
          'itemKind', 'artefact_version',
          'redacted', true,
          'reason', 'access_lost'
        );
      else
        select *
          into v_av
          from private.load_artefact_version_for_handoff_export_in_tx(v_item.artefact_version_id);

        if not found
           or v_av.artefact_revoked_at is not null
           or v_av.version_revoked_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_item.artefact_id,
            'artefactVersionId', v_item.artefact_version_id,
            'redacted', true,
            'reason', 'revoked'
          );
        elsif v_av.scan_status <> 'clean' or v_av.storage_deleted_at is not null then
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_item.artefact_id,
            'artefactVersionId', v_item.artefact_version_id,
            'redacted', true,
            'reason', 'quarantined'
          );
        else
          v_item_entry := pg_catalog.jsonb_build_object(
            'itemId', v_item.id,
            'position', v_item.position,
            'itemKind', 'artefact_version',
            'sourceConversationId', v_item.source_conversation_id,
            'artefactId', v_av.artefact_id,
            'artefactVersionId', v_av.version_id,
            'versionNumber', v_av.version_number,
            'title', v_av.title,
            'filename', v_av.filename,
            'declaredMimeType', v_av.declared_mime_type,
            'detectedMimeType', v_av.detected_mime_type,
            'sizeBytes', v_av.size_bytes,
            'sha256', v_av.sha256,
            'storageBucket', v_av.storage_bucket,
            'storageObjectKey', v_av.storage_object_key,
            'note', v_item.note,
            'redacted', false
          );
        end if;
      end if;
    end if;

    v_items_json := v_items_json || pg_catalog.jsonb_build_array(v_item_entry);
  end loop;

  return query
    select
      'ok'::text,
      v_handoff_json,
      v_items_json,
      v_transitions_json,
      v_return_conv_json;
end;
$$;

create or replace function private.complete_handoff_export_in_tx(
  p_handoff_export_id uuid,
  p_lease_token uuid,
  p_result_status text,
  p_artefact_id uuid,
  p_version_id uuid,
  p_title text,
  p_filename text,
  p_manifest_sha256 text,
  p_archive_sha256 text,
  p_archive_size_bytes bigint,
  p_redacted_item_count integer,
  p_error_reason text,
  p_retry_delay_seconds integer,
  p_used_messages_read boolean default false,
  p_used_artefacts_read boolean default false,
  p_used_source_conversation_ids uuid[] default null
)
returns table (
  outcome text,
  status text,
  attempt integer,
  artefact_id uuid,
  artefact_version_id uuid
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_export_id uuid := private.current_handoff_export_id();
  v_peek record;
  v_exp public.handoff_exports%rowtype;
  v_auth record;
  v_requester record;
  v_contact_scopes text[] := null;
  v_live_can_read_messages boolean := false;
  v_live_can_read_artefacts boolean := false;
  v_check_source_conv_ids uuid[] := '{}'::uuid[];
  v_all_conv_ids uuid[] := '{}'::uuid[];
  v_cid uuid;
  v_title text := case when p_title is null then null else pg_catalog.btrim(p_title, E' \t\r\n') end;
  v_filename text := case when p_filename is null then null else pg_catalog.btrim(p_filename, E' \t\r\n') end;
  v_manifest_sha text := case when p_manifest_sha256 is null then null else pg_catalog.lower(pg_catalog.btrim(p_manifest_sha256, E' \t\r\n')) end;
  v_archive_sha text := case when p_archive_sha256 is null then null else pg_catalog.lower(pg_catalog.btrim(p_archive_sha256, E' \t\r\n')) end;
  v_error text := case when p_error_reason is null then null else pg_catalog.btrim(p_error_reason, E' \t\r\n') end;
  v_delay integer := coalesce(p_retry_delay_seconds, 15);
  v_redacted integer := coalesce(p_redacted_item_count, 0);
  v_now timestamptz;
  v_pub record;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_export_id is null
     or p_handoff_export_id is null
     or v_bound_export_id is distinct from p_handoff_export_id
     or p_lease_token is null
     or p_result_status is null
     or p_result_status not in ('ready', 'failed', 'retry')
     or v_redacted < 0
     or v_delay < 1
     or v_delay > 3600
     or (v_error is not null and (pg_catalog.char_length(v_error) < 1 or pg_catalog.char_length(v_error) > 500))
     or (
       p_used_source_conversation_ids is not null
       and (
         coalesce(pg_catalog.array_length(p_used_source_conversation_ids, 1), 0) > 51
         or exists (
           select 1
             from pg_catalog.unnest(p_used_source_conversation_ids) as cid
            where cid is null
         )
       )
     ) then
    return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    if p_artefact_id is null
       or p_version_id is null
       or v_title is null
       or pg_catalog.char_length(v_title) < 1
       or pg_catalog.char_length(v_title) > 200
       or v_filename is null
       or pg_catalog.char_length(v_filename) < 1
       or pg_catalog.char_length(v_filename) > 255
       or v_manifest_sha is null
       or v_manifest_sha !~ '^[0-9a-f]{64}$'
       or v_archive_sha is null
       or v_archive_sha !~ '^[0-9a-f]{64}$'
       or p_archive_size_bytes is null
       or p_archive_size_bytes < 1
       or p_archive_size_bytes > 104857600 then
      return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
      return;
    end if;
  elsif v_error is null then
    return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  select
    he.conversation_id,
    he.handoff_id,
    he.requested_by_participant_id,
    he.requested_by_credential_id,
    he.requested_by_connection_id
    into v_peek
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id;

  if not found then
    return query select 'not_found'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    if p_used_source_conversation_ids is not null then
      select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
        into v_check_source_conv_ids
        from pg_catalog.unnest(p_used_source_conversation_ids) as cid;
    elsif v_redacted = 0 then
      select coalesce(pg_catalog.array_agg(distinct hi.source_conversation_id order by hi.source_conversation_id asc), '{}'::uuid[])
        into v_check_source_conv_ids
        from public.handoff_items hi
       where hi.workspace_id = v_workspace_id
         and hi.handoff_id = v_peek.handoff_id;
    end if;
  end if;

  select pg_catalog.array_agg(distinct cid order by cid asc)
    into v_all_conv_ids
    from pg_catalog.unnest(array[v_peek.conversation_id] || v_check_source_conv_ids) as cid;

  select *
    into v_auth
    from private.check_handoff_export_requester_auth_in_tx(
      v_workspace_id,
      v_peek.requested_by_participant_id,
      v_peek.requested_by_credential_id,
      v_peek.requested_by_connection_id,
      true
    );

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and ct.participant_id = v_peek.requested_by_participant_id
   order by ct.id::text asc
   for share;

  select p.id, p.kind, p.revoked_at
    into v_requester
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_peek.requested_by_participant_id
   for share;

  foreach v_cid in array v_all_conv_ids
  loop
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_cid
     for share;
  end loop;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = any(v_all_conv_ids)
     and cm.participant_id = v_peek.requested_by_participant_id
   order by cm.conversation_id::text asc, cm.participant_id::text asc
   for share;

  perform 1
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.conversation_id = v_peek.conversation_id
     and h.id = v_peek.handoff_id
   for share;

  select *
    into v_exp
    from public.handoff_exports he
   where he.workspace_id = v_workspace_id
     and he.id = p_handoff_export_id
   for no key update of he;

  if not found then
    return query select 'not_found'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if v_exp.status <> 'exporting' or v_exp.lease_token is distinct from p_lease_token then
    return query select 'stale_lease'::text, v_exp.status, v_exp.attempt, v_exp.artefact_id, v_exp.artefact_version_id;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_result_status = 'ready' then
    if not coalesce(v_auth.is_active, false)
       or not coalesce(v_auth.can_read_handoffs, false)
       or v_requester.id is null
       or v_requester.revoked_at is not null then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    if v_requester.kind = 'external_contact' then
      select ct.scopes
        into v_contact_scopes
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.participant_id = v_requester.id
         and ct.revoked_at is null
       limit 1;

      if not found or not ('handoffs:read' = any(v_contact_scopes)) then
        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'requester_access_lost',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id;

        return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end if;

    v_live_can_read_messages := v_exp.requester_can_read_messages
      and coalesce(v_auth.can_read_messages, false)
      and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
    v_live_can_read_artefacts := v_exp.requester_can_read_artefacts
      and coalesce(v_auth.can_read_artefacts, false)
      and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));

    if (coalesce(p_used_messages_read, false) and not v_live_can_read_messages)
       or (coalesce(p_used_artefacts_read, false) and not v_live_can_read_artefacts) then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    if not exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_exp.conversation_id
         and cm.participant_id = v_exp.requested_by_participant_id
         and cm.revoked_at is null
    ) then
      update public.handoff_exports he
         set status = 'failed',
             error_reason = 'requester_access_lost',
             lease_token = null,
             lease_expires_at = null,
             completed_at = v_now,
             updated_at = v_now
       where he.workspace_id = v_workspace_id
         and he.id = v_exp.id;

      return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
      return;
    end if;

    foreach v_cid in array v_check_source_conv_ids
    loop
      if not exists (
        select 1
          from public.conversation_members cm
         where cm.workspace_id = v_workspace_id
           and cm.conversation_id = v_cid
           and cm.participant_id = v_exp.requested_by_participant_id
           and cm.revoked_at is null
      ) then
        update public.handoff_exports he
           set status = 'failed',
               error_reason = 'requester_access_lost',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id;

        return query select 'requester_access_lost'::text, 'failed'::text, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end loop;

    select *
      into v_pub
      from private.publish_artefact_core_in_tx(
        v_exp.conversation_id,
        p_artefact_id,
        p_version_id,
        v_exp.requested_by_participant_id,
        v_exp.requested_by_participant_id,
        v_title,
        'Portable Handoff ZIP export (' || v_exp.handoff_id::text || ')',
        v_filename,
        'application/zip',
        'application/zip',
        p_archive_size_bytes,
        v_archive_sha,
        'handoff-export:' || v_exp.id::text || ':a' || v_exp.attempt::text,
        v_archive_sha
      );

    update public.handoff_exports he
       set status = 'ready',
           artefact_id = v_pub.artefact_id,
           artefact_version_id = v_pub.version_id,
           manifest_sha256 = v_manifest_sha,
           archive_sha256 = v_archive_sha,
           archive_size_bytes = p_archive_size_bytes,
           redacted_item_count = v_redacted,
           error_reason = null,
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'committed'::text, v_exp.status, v_exp.attempt, v_exp.artefact_id, v_exp.artefact_version_id;
    return;
  end if;

  if p_result_status = 'retry' and v_exp.attempt < 5 then
    update public.handoff_exports he
       set status = 'pending',
           error_reason = v_error,
           lease_token = null,
           lease_expires_at = null,
           next_attempt_at = v_now + pg_catalog.make_interval(secs => v_delay),
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'requeued'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
    return;
  end if;

  update public.handoff_exports he
     set status = 'failed',
         error_reason = v_error,
         lease_token = null,
         lease_expires_at = null,
         completed_at = v_now,
         updated_at = v_now
   where he.workspace_id = v_workspace_id
     and he.id = v_exp.id
  returning * into v_exp;

  return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
end;
$$;

grant create on schema private to nech_auth_helper, nech_audit_writer, nech_artefact_writer, nech_message_writer, nech_delivery_writer, nech_handoff_writer;

alter function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) owner to nech_auth_helper;

alter function private.resolve_artefact_download_in_tx(uuid, integer, boolean) owner to nech_artefact_writer;
alter function private.revoke_artefact_in_tx(uuid, integer, text) owner to nech_artefact_writer;
alter function private.preflight_publish_artefact_in_tx(uuid, uuid, boolean, uuid, uuid, text, text, text, text, text, bigint, text, text) owner to nech_artefact_writer;
alter function private.publish_artefact_version_in_tx(uuid, uuid, boolean, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text) owner to nech_artefact_writer;
alter function private.publish_artefact_core_in_tx(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text, text) owner to nech_artefact_writer;
alter function private.lock_and_verify_clean_artefact_versions_in_tx(uuid[], uuid) owner to nech_artefact_writer;
alter function private.load_artefact_version_for_handoff_export_in_tx(uuid) owner to nech_artefact_writer;

alter function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) owner to nech_message_writer;
alter function private.append_message_core_with_handoff_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) owner to nech_message_writer;

alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;

alter function private.record_handoff_audit() owner to nech_audit_writer;

alter function private.prevent_handoff_child_mutation() owner to nech_handoff_writer;
alter function private.prevent_handoff_delete() owner to nech_handoff_writer;
alter function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text) owner to nech_handoff_writer;
alter function private.transition_handoff_in_tx(uuid, text, text, text, text) owner to nech_handoff_writer;
alter function private.admin_cancel_handoff_in_tx(uuid, text, text) owner to nech_handoff_writer;
alter function private.request_handoff_export_in_tx(uuid, text) owner to nech_handoff_writer;
alter function private.list_due_handoff_exports_for_worker(timestamptz, uuid, integer) owner to nech_handoff_writer;
alter function private.lookup_handoff_export_for_worker(uuid, uuid) owner to nech_handoff_writer;
alter function private.claim_handoff_export_in_tx(uuid, integer) owner to nech_handoff_writer;
alter function private.load_handoff_export_context_in_tx(uuid, uuid) owner to nech_handoff_writer;
alter function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[]) owner to nech_handoff_writer;

revoke create on schema private from nech_auth_helper, nech_audit_writer, nech_artefact_writer, nech_message_writer, nech_delivery_writer, nech_handoff_writer;

revoke all on function util.are_valid_handoff_text_array(jsonb, integer, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function util.are_valid_handoff_citations(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function util.are_valid_client_text_blocks(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function util.is_valid_artefact_ref_block(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function util.are_valid_live_message_blocks(jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function util.are_valid_handoff_message_blocks(jsonb, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;

revoke all on function private.publish_artefact_core_in_tx(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer;
revoke all on function private.lock_and_verify_clean_artefact_versions_in_tx(uuid[], uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer;
revoke all on function private.load_artefact_version_for_handoff_export_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_handoff_writer;

revoke all on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.append_message_core_with_handoff_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;

revoke all on function private.handoff_next_status(text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.handoff_message_text(text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.guard_handoff_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.guard_handoff_export_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.prevent_handoff_child_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.prevent_handoff_delete() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.record_handoff_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.notify_realtime_m4_row() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;

revoke all on function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.transition_handoff_in_tx(uuid, text, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.admin_cancel_handoff_in_tx(uuid, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.request_handoff_export_in_tx(uuid, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.list_due_handoff_exports_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.lookup_handoff_export_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.claim_handoff_export_in_tx(uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.load_handoff_export_context_in_tx(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;

grant execute on function util.are_valid_handoff_text_array(jsonb, integer, integer) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_handoff_writer;
grant execute on function util.are_valid_handoff_citations(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_handoff_writer;
grant execute on function util.are_valid_client_text_blocks(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer;
grant execute on function util.is_valid_artefact_ref_block(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_request_writer, nech_handoff_writer;
grant execute on function util.are_valid_live_message_blocks(jsonb) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_request_writer, nech_handoff_writer;
grant execute on function util.are_valid_handoff_message_blocks(jsonb, uuid) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_handoff_writer;

grant execute on function private.read_uuid_claim(text) to nech_handoff_writer;
grant execute on function private.current_workspace_id() to nech_handoff_writer;
grant execute on function private.current_participant_id() to nech_handoff_writer;
grant execute on function private.current_user_id() to nech_handoff_writer;
grant execute on function private.current_credential_id() to nech_handoff_writer;
grant execute on function private.current_connection_id() to nech_handoff_writer;
grant execute on function private.current_contact_id() to nech_handoff_writer;
grant execute on function private.current_principal_kind() to nech_handoff_writer;
grant execute on function private.is_active_principal() to nech_handoff_writer;
grant execute on function private.has_scope(text) to nech_handoff_writer;
grant execute on function private.is_workspace_admin() to nech_handoff_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_handoff_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_handoff_writer;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_handoff_writer;
grant execute on function private.lock_active_participant(uuid, uuid) to nech_handoff_writer;

grant execute on function private.handoff_next_status(text, text, text) to nech_handoff_writer;
grant execute on function private.handoff_message_text(text, text, text) to nech_handoff_writer;

grant execute on function private.publish_artefact_core_in_tx(uuid, uuid, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text, text) to nech_handoff_writer;
grant execute on function private.lock_and_verify_clean_artefact_versions_in_tx(uuid[], uuid) to nech_message_writer, nech_handoff_writer;
grant execute on function private.load_artefact_version_for_handoff_export_in_tx(uuid) to nech_handoff_writer;

grant execute on function private.edit_message_in_tx(uuid, uuid, jsonb, boolean, uuid[], integer) to nech_tenant;
grant execute on function private.append_message_core_with_handoff_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[]) to nech_request_writer, nech_handoff_writer;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) to nech_tenant;

grant execute on function private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text) to nech_tenant;
grant execute on function private.transition_handoff_in_tx(uuid, text, text, text, text) to nech_tenant;
grant execute on function private.admin_cancel_handoff_in_tx(uuid, text, text) to nech_tenant;
grant execute on function private.request_handoff_export_in_tx(uuid, text) to nech_tenant;
grant execute on function private.list_due_handoff_exports_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
grant execute on function private.lookup_handoff_export_for_worker(uuid, uuid) to nech_worker_runtime;
grant execute on function private.claim_handoff_export_in_tx(uuid, integer) to nech_worker;
grant execute on function private.load_handoff_export_context_in_tx(uuid, uuid) to nech_worker;
grant execute on function private.check_handoff_export_requester_auth_in_tx(uuid, uuid, uuid, uuid, boolean) to nech_handoff_writer;
grant execute on function private.complete_handoff_export_in_tx(uuid, uuid, text, uuid, uuid, text, text, text, text, bigint, integer, text, integer, boolean, boolean, uuid[]) to nech_worker;

drop trigger if exists handoffs_guard_update on public.handoffs;
create trigger handoffs_guard_update
  before update on public.handoffs
  for each row execute function private.guard_handoff_update();

drop trigger if exists handoffs_prevent_delete on public.handoffs;
create trigger handoffs_prevent_delete
  before delete on public.handoffs
  for each row execute function private.prevent_handoff_delete();

drop trigger if exists handoff_items_prevent_mutation on public.handoff_items;
create trigger handoff_items_prevent_mutation
  before update or delete on public.handoff_items
  for each row execute function private.prevent_handoff_child_mutation();

drop trigger if exists handoff_transitions_prevent_mutation on public.handoff_transitions;
create trigger handoff_transitions_prevent_mutation
  before update or delete on public.handoff_transitions
  for each row execute function private.prevent_handoff_child_mutation();

drop trigger if exists handoff_transitions_record_audit on public.handoff_transitions;
create trigger handoff_transitions_record_audit
  after insert on public.handoff_transitions
  for each row execute function private.record_handoff_audit();

drop trigger if exists handoff_exports_guard_update on public.handoff_exports;
create trigger handoff_exports_guard_update
  before update on public.handoff_exports
  for each row execute function private.guard_handoff_export_update();

drop trigger if exists handoff_exports_prevent_delete on public.handoff_exports;
create trigger handoff_exports_prevent_delete
  before delete on public.handoff_exports
  for each row execute function private.prevent_handoff_delete();

drop trigger if exists handoff_exports_record_audit on public.handoff_exports;
create trigger handoff_exports_record_audit
  after insert or update on public.handoff_exports
  for each row execute function private.record_handoff_audit();

drop trigger if exists requests_notify_realtime_m4 on public.requests;
create trigger requests_notify_realtime_m4
  after insert or update of status, awaiting, transition_count, terminal_at on public.requests
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists artefacts_notify_realtime_m4 on public.artefacts;
create trigger artefacts_notify_realtime_m4
  after insert or update of latest_version_number, revoked_at on public.artefacts
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists artefact_versions_notify_realtime_m4 on public.artefact_versions;
create trigger artefact_versions_notify_realtime_m4
  after insert or update of scan_status, revoked_at, storage_deleted_at on public.artefact_versions
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists handoffs_notify_realtime_m4 on public.handoffs;
create trigger handoffs_notify_realtime_m4
  after insert or update of status, closed_at, latest_message_id on public.handoffs
  for each row execute function private.notify_realtime_m4_row();

drop trigger if exists handoff_exports_notify_realtime_m4 on public.handoff_exports;
create trigger handoff_exports_notify_realtime_m4
  after insert or update of status, artefact_id, artefact_version_id on public.handoff_exports
  for each row execute function private.notify_realtime_m4_row();

alter table public.handoffs enable row level security;
alter table public.handoffs force row level security;

alter table public.handoff_items enable row level security;
alter table public.handoff_items force row level security;

alter table public.handoff_transitions enable row level security;
alter table public.handoff_transitions force row level security;

alter table public.handoff_exports enable row level security;
alter table public.handoff_exports force row level security;

drop policy if exists handoffs_select_member on public.handoffs;
create policy handoffs_select_member on public.handoffs
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
  );

drop policy if exists handoff_items_select_member on public.handoff_items;
create policy handoff_items_select_member on public.handoff_items
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
  );

drop policy if exists handoff_transitions_select_member on public.handoff_transitions;
create policy handoff_transitions_select_member on public.handoff_transitions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
  );

drop policy if exists handoff_exports_select_requester on public.handoff_exports;
create policy handoff_exports_select_requester on public.handoff_exports
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('handoffs:read')
    and requested_by_participant_id = private.current_participant_id()
  );

drop policy if exists handoffs_select_handoff_writer on public.handoffs;
create policy handoffs_select_handoff_writer on public.handoffs
  for select to nech_handoff_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists handoffs_insert_handoff_writer on public.handoffs;
create policy handoffs_insert_handoff_writer on public.handoffs
  for insert to nech_handoff_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists handoffs_update_handoff_writer on public.handoffs;
create policy handoffs_update_handoff_writer on public.handoffs
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists handoff_items_select_handoff_writer on public.handoff_items;
create policy handoff_items_select_handoff_writer on public.handoff_items
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists handoff_items_insert_handoff_writer on public.handoff_items;
create policy handoff_items_insert_handoff_writer on public.handoff_items
  for insert to nech_handoff_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists handoff_transitions_select_handoff_writer on public.handoff_transitions;
create policy handoff_transitions_select_handoff_writer on public.handoff_transitions
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists handoff_transitions_insert_handoff_writer on public.handoff_transitions;
create policy handoff_transitions_insert_handoff_writer on public.handoff_transitions
  for insert to nech_handoff_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists handoff_exports_select_handoff_writer on public.handoff_exports;
create policy handoff_exports_select_handoff_writer on public.handoff_exports
  for select to nech_handoff_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists handoff_exports_insert_handoff_writer on public.handoff_exports;
create policy handoff_exports_insert_handoff_writer on public.handoff_exports
  for insert to nech_handoff_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists handoff_exports_update_handoff_writer on public.handoff_exports;
create policy handoff_exports_update_handoff_writer on public.handoff_exports
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_handoff_writer on public.participants;
create policy participants_select_handoff_writer on public.participants
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_lock_handoff_writer on public.participants;
create policy participants_update_lock_handoff_writer on public.participants
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists contacts_select_handoff_writer on public.contacts;
create policy contacts_select_handoff_writer on public.contacts
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_update_lock_handoff_writer on public.contacts;
create policy contacts_update_lock_handoff_writer on public.contacts
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_handoff_writer on public.conversations;
create policy conversations_select_handoff_writer on public.conversations
  for select to nech_handoff_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists conversations_update_lock_handoff_writer on public.conversations;
create policy conversations_update_lock_handoff_writer on public.conversations
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists channels_select_handoff_writer on public.channels;
create policy channels_select_handoff_writer on public.channels
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_select_handoff_writer on public.conversation_members;
create policy conversation_members_select_handoff_writer on public.conversation_members
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_lock_handoff_writer on public.conversation_members;
create policy conversation_members_update_lock_handoff_writer on public.conversation_members
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists requests_select_handoff_writer on public.requests;
create policy requests_select_handoff_writer on public.requests
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists requests_update_lock_handoff_writer on public.requests;
create policy requests_update_lock_handoff_writer on public.requests
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists messages_select_handoff_writer on public.messages;
create policy messages_select_handoff_writer on public.messages
  for select to nech_handoff_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_lock_handoff_writer on public.messages;
create policy messages_update_lock_handoff_writer on public.messages
  for update to nech_handoff_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

revoke all on table public.handoffs from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on table public.handoff_items from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on table public.handoff_transitions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;
revoke all on table public.handoff_exports from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer;

grant select (id, workspace_id, conversation_id, request_id, sender_participant_id, recipient_participant_id, status, title, objective, summary, expected_result, decisions, constraints, open_questions, citations, result_summary, origin_message_id, latest_message_id, closed_at, created_at, updated_at) on table public.handoffs to nech_tenant;
grant select (id, workspace_id, conversation_id, handoff_id, position, item_kind, source_conversation_id, message_id, artefact_id, artefact_version_id, note, created_at) on table public.handoff_items to nech_tenant;
grant select (id, workspace_id, conversation_id, handoff_id, actor_participant_id, via_admin, action, from_status, to_status, note, message_id, created_at) on table public.handoff_transitions to nech_tenant;
grant select (id, workspace_id, conversation_id, handoff_id, requested_by_participant_id, status, schema_version, artefact_id, artefact_version_id, manifest_sha256, archive_sha256, archive_size_bytes, redacted_item_count, error_reason, completed_at, created_at, updated_at) on table public.handoff_exports to nech_tenant;

grant select, insert, update (status, result_summary, origin_message_id, latest_message_id, closed_at, updated_at) on table public.handoffs to nech_handoff_writer;
grant select, insert on table public.handoff_items to nech_handoff_writer;
grant select, insert on table public.handoff_transitions to nech_handoff_writer;
grant select, insert, update (status, artefact_id, artefact_version_id, manifest_sha256, archive_sha256, archive_size_bytes, redacted_item_count, error_reason, attempt, lease_token, lease_expires_at, next_attempt_at, completed_at, updated_at) on table public.handoff_exports to nech_handoff_writer;

grant select, update (revoked_at) on table public.participants to nech_handoff_writer;
grant select, update (revoked_at) on table public.contacts to nech_handoff_writer;
grant select, update (updated_at) on table public.conversations to nech_handoff_writer;
grant select on table public.channels to nech_handoff_writer;
grant select, update (revoked_at) on table public.conversation_members to nech_handoff_writer;
grant select, update (updated_at) on table public.requests to nech_handoff_writer;
grant select, update (edited_at) on table public.messages to nech_handoff_writer;
