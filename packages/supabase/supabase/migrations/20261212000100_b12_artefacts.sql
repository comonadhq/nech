do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_artefact_writer') then
    create role nech_artefact_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_artefact_writer from nech_runtime;
revoke nech_artefact_writer from nech_worker_runtime;
grant nech_artefact_writer to postgres with inherit true, set true;

grant usage on schema public to nech_artefact_writer;
grant usage on schema private to nech_artefact_writer;
grant usage on schema util to nech_artefact_writer;

create or replace function private.current_artefact_version_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.artefact_version_id')
$$;

revoke all on function private.current_artefact_version_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
grant execute on function private.current_artefact_version_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_artefact_writer;

create table if not exists public.artefacts (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  request_id uuid null,
  source_message_id uuid null,
  created_by_participant_id uuid not null,
  title text not null,
  description text null,
  latest_version_number integer not null default 0,
  revoked_at timestamptz null,
  revoked_by_participant_id uuid null,
  revoke_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint artefacts_pkey primary key (id),
  constraint artefacts_workspace_id_id_key unique (workspace_id, id),
  constraint artefacts_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint artefacts_workspace_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint artefacts_workspace_request_fkey foreign key (workspace_id, conversation_id, request_id) references public.requests (workspace_id, conversation_id, id) on delete cascade,
  constraint artefacts_workspace_source_message_fkey foreign key (workspace_id, conversation_id, source_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint artefacts_creator_fkey foreign key (workspace_id, created_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint artefacts_revoker_fkey foreign key (workspace_id, revoked_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint artefacts_title_check check (
    pg_catalog.char_length(title) between 1 and 200
    and pg_catalog.char_length(pg_catalog.btrim(title, E' \t\r\n')) >= 1
  ),
  constraint artefacts_description_check check (
    description is null
    or (
      pg_catalog.char_length(description) between 1 and 2000
      and pg_catalog.char_length(pg_catalog.btrim(description, E' \t\r\n')) >= 1
    )
  ),
  constraint artefacts_latest_version_check check (latest_version_number >= 0),
  constraint artefacts_revoked_pair_check check (
    (revoked_at is null) = (revoked_by_participant_id is null)
    and (revoked_at is not null or revoke_reason is null)
  ),
  constraint artefacts_revoke_reason_check check (
    revoke_reason is null
    or (
      pg_catalog.char_length(revoke_reason) between 1 and 500
      and pg_catalog.char_length(pg_catalog.btrim(revoke_reason, E' \t\r\n')) >= 1
    )
  )
);

create index if not exists artefacts_workspace_created_idx
  on public.artefacts (workspace_id, created_at desc, id desc);

create index if not exists artefacts_conversation_created_idx
  on public.artefacts (workspace_id, conversation_id, created_at desc, id desc);

create index if not exists artefacts_request_idx
  on public.artefacts (workspace_id, request_id, created_at desc, id desc)
  where request_id is not null;

create table if not exists public.artefact_versions (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  artefact_id uuid not null,
  version_number integer not null,
  uploaded_by_participant_id uuid not null,
  filename text not null,
  declared_mime_type text not null,
  detected_mime_type text not null,
  size_bytes bigint not null,
  sha256 text not null,
  storage_bucket text not null,
  storage_object_key text not null,
  storage_deleted_at timestamptz null,
  scan_status text not null default 'pending',
  scan_verdict text null,
  scan_engine text null,
  scan_attempt integer not null default 0,
  scan_lease_token uuid null,
  scan_lease_expires_at timestamptz null,
  next_scan_at timestamptz not null default now(),
  scanned_at timestamptz null,
  idempotency_key text not null,
  payload_hash text not null,
  revoked_at timestamptz null,
  revoked_by_participant_id uuid null,
  revoke_reason text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint artefact_versions_pkey primary key (id),
  constraint artefact_versions_workspace_id_id_key unique (workspace_id, id),
  constraint artefact_versions_number_key unique (workspace_id, artefact_id, version_number),
  constraint artefact_versions_storage_object_key unique (storage_bucket, storage_object_key),
  constraint artefact_versions_idempotency_key unique (workspace_id, conversation_id, uploaded_by_participant_id, idempotency_key),
  constraint artefact_versions_artefact_fkey foreign key (workspace_id, conversation_id, artefact_id) references public.artefacts (workspace_id, conversation_id, id) on delete cascade,
  constraint artefact_versions_uploader_fkey foreign key (workspace_id, uploaded_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint artefact_versions_revoker_fkey foreign key (workspace_id, revoked_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint artefact_versions_number_check check (version_number >= 1),
  constraint artefact_versions_filename_check check (
    pg_catalog.char_length(filename) between 1 and 255
    and pg_catalog.char_length(pg_catalog.btrim(filename, E' \t\r\n')) >= 1
  ),
  constraint artefact_versions_declared_mime_check check (pg_catalog.char_length(declared_mime_type) between 1 and 128),
  constraint artefact_versions_detected_mime_check check (pg_catalog.char_length(detected_mime_type) between 1 and 128),
  constraint artefact_versions_size_check check (size_bytes between 1 and 104857600),
  constraint artefact_versions_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint artefact_versions_bucket_check check (storage_bucket = 'artefacts'),
  constraint artefact_versions_object_key_check check (storage_object_key = (workspace_id::text || '/' || artefact_id::text || '/' || id::text)),
  constraint artefact_versions_scan_status_check check (scan_status in ('pending', 'scanning', 'clean', 'quarantined', 'scan_failed')),
  constraint artefact_versions_scan_attempt_check check (scan_attempt between 0 and 5),
  constraint artefact_versions_lease_pair_check check (
    (scan_status = 'scanning' and scan_lease_token is not null and scan_lease_expires_at is not null)
    or (scan_status <> 'scanning' and scan_lease_token is null and scan_lease_expires_at is null)
  ),
  constraint artefact_versions_scanned_at_check check ((scan_status in ('clean', 'quarantined', 'scan_failed')) = (scanned_at is not null)),
  constraint artefact_versions_verdict_check check (scan_status not in ('quarantined', 'scan_failed') or scan_verdict is not null),
  constraint artefact_versions_storage_deleted_check check (storage_deleted_at is null or scan_status = 'quarantined'),
  constraint artefact_versions_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint artefact_versions_payload_hash_check check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint artefact_versions_revoked_pair_check check (
    (revoked_at is null) = (revoked_by_participant_id is null)
    and (revoked_at is not null or revoke_reason is null)
  ),
  constraint artefact_versions_revoke_reason_check check (
    revoke_reason is null
    or (
      pg_catalog.char_length(revoke_reason) between 1 and 500
      and pg_catalog.char_length(pg_catalog.btrim(revoke_reason, E' \t\r\n')) >= 1
    )
  )
);

create index if not exists artefact_versions_artefact_ver_idx
  on public.artefact_versions (workspace_id, artefact_id, version_number desc);

create index if not exists artefact_versions_due_scan_idx
  on public.artefact_versions (next_scan_at asc, id asc)
  where scan_status = 'pending';

create index if not exists artefact_versions_stale_scan_idx
  on public.artefact_versions (scan_lease_expires_at asc, id asc)
  where scan_status = 'scanning';

create index if not exists artefact_versions_quarantine_purge_idx
  on public.artefact_versions (scanned_at asc, id asc)
  where scan_status = 'quarantined' and storage_deleted_at is null;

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
     or new.title is distinct from old.title
     or new.description is distinct from old.description
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable artefact column cannot change' using errcode = '42501';
  end if;

  if new.latest_version_number < old.latest_version_number then
    raise exception 'artefact latest_version_number cannot decrease' using errcode = '42501';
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

create or replace function private.guard_artefact_version_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.artefact_id is distinct from old.artefact_id
     or new.version_number is distinct from old.version_number
     or new.uploaded_by_participant_id is distinct from old.uploaded_by_participant_id
     or new.filename is distinct from old.filename
     or new.declared_mime_type is distinct from old.declared_mime_type
     or new.detected_mime_type is distinct from old.detected_mime_type
     or new.size_bytes is distinct from old.size_bytes
     or new.sha256 is distinct from old.sha256
     or new.storage_bucket is distinct from old.storage_bucket
     or new.storage_object_key is distinct from old.storage_object_key
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable artefact version column cannot change' using errcode = '42501';
  end if;

  if new.scan_attempt < old.scan_attempt then
    raise exception 'artefact scan_attempt cannot decrease' using errcode = '42501';
  end if;

  if old.scan_status in ('clean', 'quarantined', 'scan_failed')
     and (
       new.scan_status is distinct from old.scan_status
       or new.scan_verdict is distinct from old.scan_verdict
       or new.scan_engine is distinct from old.scan_engine
       or new.scan_attempt is distinct from old.scan_attempt
       or new.scan_lease_token is distinct from old.scan_lease_token
       or new.scan_lease_expires_at is distinct from old.scan_lease_expires_at
       or new.next_scan_at is distinct from old.next_scan_at
       or new.scanned_at is distinct from old.scanned_at
     ) then
    raise exception 'terminal artefact scan verdict is immutable' using errcode = '42501';
  end if;

  if old.revoked_at is not null
     and (
       new.revoked_at is distinct from old.revoked_at
       or new.revoked_by_participant_id is distinct from old.revoked_by_participant_id
       or new.revoke_reason is distinct from old.revoke_reason
     ) then
    raise exception 'revoked artefact version cannot unrevoke' using errcode = '42501';
  end if;

  if old.storage_deleted_at is not null
     and new.storage_deleted_at is distinct from old.storage_deleted_at then
    raise exception 'artefact storage_deleted_at is immutable' using errcode = '42501';
  end if;

  if new.storage_deleted_at is not null and new.scan_status <> 'quarantined' then
    raise exception 'only quarantined artefact blobs can be purged' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_artefact_delete()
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

  if tg_table_name = 'artefacts' then
    if exists (
      select 1
        from public.conversations c
       where c.workspace_id = old.workspace_id
         and c.id = old.conversation_id
    ) then
      raise exception 'artefacts cannot be deleted directly' using errcode = '42501';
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
      from public.artefacts a
     where a.workspace_id = old.workspace_id
       and a.id = old.artefact_id
  ) then
    raise exception 'artefact_versions cannot be deleted directly' using errcode = '42501';
  end if;

  return old;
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
      )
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
      'artefact.quarantine_blob_purged',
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

create or replace function private.record_artefact_download_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_artefact_id uuid,
  p_version_id uuid,
  p_version_number integer,
  p_sha256 text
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
     or p_artefact_id is null
     or p_version_id is null
     or p_version_number is null
     or p_sha256 is null then
    raise exception 'invalid download audit payload' using errcode = '22023';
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
    p_workspace_id,
    'participant',
    p_actor_participant_id,
    'artefact.downloaded',
    'artefact_version',
    p_version_id,
    pg_catalog.jsonb_build_object(
      'artefact_id', p_artefact_id,
      'version_number', p_version_number,
      'sha256', p_sha256
    )
  );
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
       and a.id = p_artefact_id;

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

create or replace function private.admin_revoke_artefact_in_tx(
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
  v_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason, E' \t\r\n') end;
  v_admin_ok boolean := false;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_caller_id is null
     or not private.is_workspace_admin() then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if p_artefact_id is null
     or (p_version_number is not null and p_version_number < 1)
     or (v_reason is not null and (pg_catalog.char_length(v_reason) < 1 or pg_catalog.char_length(v_reason) > 500)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.role in ('owner', 'admin')
       and p.revoked_at is null
  ) into v_admin_ok;

  if not v_admin_ok then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  select *
    into v_art
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id
   for no key update;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::timestamptz, false;
    return;
  end if;

  if p_version_number is null then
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

create or replace function private.list_due_artefact_work_for_worker(
  p_after_sort_at timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns table (
  workspace_id uuid,
  artefact_version_id uuid,
  work_kind text,
  sort_at timestamptz,
  sort_at_cursor text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'invalid limit for list_due_artefact_work_for_worker' using errcode = '22023';
  end if;

  if (p_after_sort_at is null) <> (p_after_id is null) then
    raise exception 'invalid cursor for list_due_artefact_work_for_worker' using errcode = '22023';
  end if;

  return query
    with due as (
      (
        select
          av.workspace_id,
          av.id as artefact_version_id,
          'scan'::text as work_kind,
          av.next_scan_at as sort_at
        from public.artefact_versions av
        where av.scan_status = 'pending'
          and av.next_scan_at <= v_now
          and (
            p_after_sort_at is null
            or (av.next_scan_at, av.id) > (p_after_sort_at, p_after_id)
          )
        order by av.next_scan_at asc, av.id asc
        limit p_limit
      )
      union all
      (
        select
          av.workspace_id,
          av.id as artefact_version_id,
          'scan'::text as work_kind,
          av.scan_lease_expires_at as sort_at
        from public.artefact_versions av
        where av.scan_status = 'scanning'
          and av.scan_lease_expires_at <= v_now
          and (
            p_after_sort_at is null
            or (av.scan_lease_expires_at, av.id) > (p_after_sort_at, p_after_id)
          )
        order by av.scan_lease_expires_at asc, av.id asc
        limit p_limit
      )
      union all
      (
        select
          av.workspace_id,
          av.id as artefact_version_id,
          'purge'::text as work_kind,
          av.scanned_at as sort_at
        from public.artefact_versions av
        where av.scan_status = 'quarantined'
          and av.storage_deleted_at is null
          and (
            p_after_sort_at is null
            or (av.scanned_at, av.id) > (p_after_sort_at, p_after_id)
          )
        order by av.scanned_at asc, av.id asc
        limit p_limit
      )
    )
    select
      d.workspace_id,
      d.artefact_version_id,
      d.work_kind,
      d.sort_at,
      pg_catalog.to_char(d.sort_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as sort_at_cursor
    from due d
    order by d.sort_at asc, d.artefact_version_id asc
    limit p_limit;
end;
$$;

create or replace function private.lookup_artefact_version_for_worker(
  p_workspace_id uuid,
  p_artefact_version_id uuid
)
returns table (
  workspace_id uuid,
  artefact_version_id uuid
)
language sql
volatile
security definer
set search_path = ''
as $$
  select av.workspace_id, av.id
    from public.artefact_versions av
   where p_workspace_id is not null
     and p_artefact_version_id is not null
     and av.workspace_id = p_workspace_id
     and av.id = p_artefact_version_id
$$;

create or replace function private.claim_artefact_scan_in_tx(
  p_artefact_version_id uuid,
  p_lease_seconds integer
)
returns table (
  outcome text,
  artefact_id uuid,
  version_number integer,
  storage_bucket text,
  storage_object_key text,
  filename text,
  declared_mime_type text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  scan_lease_token uuid,
  scan_attempt integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_version_id uuid := private.current_artefact_version_id();
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz;
  v_lease_token uuid;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_version_id is null
     or p_artefact_version_id is null
     or v_bound_version_id is distinct from p_artefact_version_id
     or p_lease_seconds is null
     or p_lease_seconds < 30
     or p_lease_seconds > 600 then
    return query select 'forbidden'::text, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, null::integer;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = p_artefact_version_id
   for no key update of av skip locked;

  if not found then
    if exists (
      select 1
        from public.artefact_versions av
       where av.workspace_id = v_workspace_id
         and av.id = p_artefact_version_id
    ) then
      return query select 'busy'::text, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, null::integer;
      return;
    end if;
    return query select 'not_found'::text, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, null::integer;
    return;
  end if;

  if v_ver.scan_status in ('clean', 'quarantined', 'scan_failed') then
    return query select 'already_terminal'::text, v_ver.artefact_id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, v_ver.scan_attempt;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_ver.scan_status = 'pending' and v_ver.next_scan_at > v_now then
    return query select 'not_due'::text, v_ver.artefact_id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, v_ver.scan_attempt;
    return;
  end if;

  if v_ver.scan_status = 'scanning' and v_ver.scan_lease_expires_at > v_now then
    return query select 'busy'::text, v_ver.artefact_id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, v_ver.scan_attempt;
    return;
  end if;

  if v_ver.scan_attempt >= 5 then
    update public.artefact_versions av
       set scan_status = 'scan_failed',
           scan_verdict = 'scan lease retry budget exhausted',
           scan_engine = coalesce(av.scan_engine, 'worker'),
           scan_lease_token = null,
           scan_lease_expires_at = null,
           scanned_at = v_now,
           updated_at = v_now
     where av.workspace_id = v_workspace_id
       and av.id = v_ver.id;

    return query select 'exhausted'::text, v_ver.artefact_id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::uuid, v_ver.scan_attempt;
    return;
  end if;

  v_lease_token := pg_catalog.gen_random_uuid();

  update public.artefact_versions av
     set scan_status = 'scanning',
         scan_attempt = av.scan_attempt + 1,
         scan_lease_token = v_lease_token,
         scan_lease_expires_at = v_now + pg_catalog.make_interval(secs => p_lease_seconds),
         updated_at = v_now
   where av.workspace_id = v_workspace_id
     and av.id = v_ver.id
  returning * into v_ver;

  return query
    select
      'claimed'::text,
      v_ver.artefact_id,
      v_ver.version_number,
      v_ver.storage_bucket,
      v_ver.storage_object_key,
      v_ver.filename,
      v_ver.declared_mime_type,
      v_ver.detected_mime_type,
      v_ver.size_bytes,
      v_ver.sha256,
      v_ver.scan_lease_token,
      v_ver.scan_attempt;
end;
$$;

create or replace function private.complete_artefact_scan_in_tx(
  p_artefact_version_id uuid,
  p_lease_token uuid,
  p_result_status text,
  p_scan_engine text,
  p_scan_verdict text,
  p_retry_delay_seconds integer
)
returns table (
  outcome text,
  scan_status text,
  scan_attempt integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_version_id uuid := private.current_artefact_version_id();
  v_ver public.artefact_versions%rowtype;
  v_engine text := case when p_scan_engine is null then null else pg_catalog.btrim(p_scan_engine, E' \t\r\n') end;
  v_verdict text := case when p_scan_verdict is null then null else pg_catalog.btrim(p_scan_verdict, E' \t\r\n') end;
  v_delay integer := coalesce(p_retry_delay_seconds, 15);
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_version_id is null
     or p_artefact_version_id is null
     or v_bound_version_id is distinct from p_artefact_version_id
     or p_lease_token is null
     or p_result_status is null
     or p_result_status not in ('clean', 'quarantined', 'scan_failed', 'retry')
     or v_engine is null
     or pg_catalog.char_length(v_engine) < 1
     or pg_catalog.char_length(v_engine) > 64
     or (v_verdict is not null and (pg_catalog.char_length(v_verdict) < 1 or pg_catalog.char_length(v_verdict) > 500))
     or (p_result_status in ('quarantined', 'scan_failed', 'retry') and v_verdict is null)
     or v_delay < 1
     or v_delay > 3600 then
    return query select 'invalid_input'::text, null::text, null::integer;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = p_artefact_version_id
   for no key update of av;

  if not found then
    return query select 'not_found'::text, null::text, null::integer;
    return;
  end if;

  if v_ver.scan_status <> 'scanning' or v_ver.scan_lease_token is distinct from p_lease_token then
    return query select 'stale_lease'::text, v_ver.scan_status, v_ver.scan_attempt;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if p_result_status = 'retry' and v_ver.scan_attempt < 5 then
    update public.artefact_versions av
       set scan_status = 'pending',
           scan_engine = v_engine,
           scan_verdict = v_verdict,
           scan_lease_token = null,
           scan_lease_expires_at = null,
           next_scan_at = v_now + pg_catalog.make_interval(secs => v_delay),
           updated_at = v_now
     where av.workspace_id = v_workspace_id
       and av.id = v_ver.id
    returning * into v_ver;

    return query select 'requeued'::text, v_ver.scan_status, v_ver.scan_attempt;
    return;
  end if;

  update public.artefact_versions av
     set scan_status = case when p_result_status = 'retry' then 'scan_failed' else p_result_status end,
         scan_engine = v_engine,
         scan_verdict = case when p_result_status = 'clean' then coalesce(v_verdict, 'clean') else v_verdict end,
         scan_lease_token = null,
         scan_lease_expires_at = null,
         scanned_at = v_now,
         updated_at = v_now
   where av.workspace_id = v_workspace_id
     and av.id = v_ver.id
  returning * into v_ver;

  return query select 'committed'::text, v_ver.scan_status, v_ver.scan_attempt;
end;
$$;

create or replace function private.lookup_quarantined_blob_for_purge_in_tx(
  p_artefact_version_id uuid
)
returns table (
  outcome text,
  storage_bucket text,
  storage_object_key text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_version_id uuid := private.current_artefact_version_id();
  v_ver public.artefact_versions%rowtype;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_version_id is null
     or p_artefact_version_id is null
     or v_bound_version_id is distinct from p_artefact_version_id then
    return query select 'forbidden'::text, null::text, null::text;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = p_artefact_version_id
   for share of av skip locked;

  if not found then
    if exists (
      select 1
        from public.artefact_versions av
       where av.workspace_id = v_workspace_id
         and av.id = p_artefact_version_id
    ) then
      return query select 'busy'::text, null::text, null::text;
      return;
    end if;
    return query select 'not_found'::text, null::text, null::text;
    return;
  end if;

  if v_ver.scan_status <> 'quarantined' then
    return query select 'not_quarantined'::text, null::text, null::text;
    return;
  end if;

  if v_ver.storage_deleted_at is not null then
    return query select 'already_deleted'::text, null::text, null::text;
    return;
  end if;

  return query select 'ready'::text, v_ver.storage_bucket, v_ver.storage_object_key;
end;
$$;

create or replace function private.mark_artefact_storage_deleted_in_tx(
  p_artefact_version_id uuid
)
returns table (
  outcome text,
  storage_deleted_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_bound_version_id uuid := private.current_artefact_version_id();
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_bound_version_id is null
     or p_artefact_version_id is null
     or v_bound_version_id is distinct from p_artefact_version_id then
    return query select 'forbidden'::text, null::timestamptz;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = p_artefact_version_id
   for no key update of av skip locked;

  if not found then
    if exists (
      select 1
        from public.artefact_versions av
       where av.workspace_id = v_workspace_id
         and av.id = p_artefact_version_id
    ) then
      return query select 'busy'::text, null::timestamptz;
      return;
    end if;
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  if v_ver.scan_status <> 'quarantined' then
    return query select 'not_quarantined'::text, null::timestamptz;
    return;
  end if;

  if v_ver.storage_deleted_at is not null then
    return query select 'already_deleted'::text, v_ver.storage_deleted_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.artefact_versions av
     set storage_deleted_at = v_now,
         updated_at = v_now
   where av.workspace_id = v_workspace_id
     and av.id = v_ver.id
  returning * into v_ver;

  return query select 'marked'::text, v_ver.storage_deleted_at;
end;
$$;

grant create on schema private to nech_audit_writer, nech_artefact_writer;

alter function private.prevent_artefact_delete() owner to nech_artefact_writer;
alter function private.record_artefact_audit() owner to nech_audit_writer;
alter function private.record_artefact_download_audit(uuid, uuid, uuid, uuid, integer, text) owner to nech_audit_writer;
alter function private.preflight_publish_artefact_in_tx(uuid, uuid, boolean, uuid, uuid, text, text, text, text, text, bigint, text, text) owner to nech_artefact_writer;
alter function private.publish_artefact_version_in_tx(uuid, uuid, boolean, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text) owner to nech_artefact_writer;
alter function private.resolve_artefact_download_in_tx(uuid, integer, boolean) owner to nech_artefact_writer;
alter function private.revoke_artefact_in_tx(uuid, integer, text) owner to nech_artefact_writer;
alter function private.admin_revoke_artefact_in_tx(uuid, integer, text) owner to nech_artefact_writer;
alter function private.list_due_artefact_work_for_worker(timestamptz, uuid, integer) owner to nech_artefact_writer;
alter function private.lookup_artefact_version_for_worker(uuid, uuid) owner to nech_artefact_writer;
alter function private.claim_artefact_scan_in_tx(uuid, integer) owner to nech_artefact_writer;
alter function private.complete_artefact_scan_in_tx(uuid, uuid, text, text, text, integer) owner to nech_artefact_writer;
alter function private.lookup_quarantined_blob_for_purge_in_tx(uuid) owner to nech_artefact_writer;
alter function private.mark_artefact_storage_deleted_in_tx(uuid) owner to nech_artefact_writer;

revoke create on schema private from nech_audit_writer, nech_artefact_writer;

revoke all on function private.guard_artefact_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.guard_artefact_version_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.prevent_artefact_delete() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.record_artefact_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.record_artefact_download_audit(uuid, uuid, uuid, uuid, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on function private.preflight_publish_artefact_in_tx(uuid, uuid, boolean, uuid, uuid, text, text, text, text, text, bigint, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.publish_artefact_version_in_tx(uuid, uuid, boolean, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.resolve_artefact_download_in_tx(uuid, integer, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.revoke_artefact_in_tx(uuid, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.admin_revoke_artefact_in_tx(uuid, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.list_due_artefact_work_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.lookup_artefact_version_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.claim_artefact_scan_in_tx(uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.complete_artefact_scan_in_tx(uuid, uuid, text, text, text, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.lookup_quarantined_blob_for_purge_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;
revoke all on function private.mark_artefact_storage_deleted_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer;

grant execute on function private.read_uuid_claim(text) to nech_artefact_writer;
grant execute on function private.current_workspace_id() to nech_artefact_writer;
grant execute on function private.current_participant_id() to nech_artefact_writer;
grant execute on function private.current_user_id() to nech_artefact_writer;
grant execute on function private.current_credential_id() to nech_artefact_writer;
grant execute on function private.current_connection_id() to nech_artefact_writer;
grant execute on function private.current_contact_id() to nech_artefact_writer;
grant execute on function private.current_principal_kind() to nech_artefact_writer;
grant execute on function private.is_active_principal() to nech_artefact_writer;
grant execute on function private.has_scope(text) to nech_artefact_writer;
grant execute on function private.is_workspace_admin() to nech_artefact_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_artefact_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_artefact_writer;
grant execute on function private.lock_active_contact(uuid, uuid) to nech_artefact_writer;
grant execute on function private.lock_active_participant(uuid, uuid) to nech_artefact_writer;
grant execute on function private.record_artefact_download_audit(uuid, uuid, uuid, uuid, integer, text) to nech_artefact_writer;

grant execute on function private.preflight_publish_artefact_in_tx(uuid, uuid, boolean, uuid, uuid, text, text, text, text, text, bigint, text, text) to nech_tenant;
grant execute on function private.publish_artefact_version_in_tx(uuid, uuid, boolean, uuid, uuid, uuid, text, text, text, text, text, bigint, text, text) to nech_tenant;
grant execute on function private.resolve_artefact_download_in_tx(uuid, integer, boolean) to nech_tenant;
grant execute on function private.revoke_artefact_in_tx(uuid, integer, text) to nech_tenant;
grant execute on function private.admin_revoke_artefact_in_tx(uuid, integer, text) to nech_tenant;
grant execute on function private.list_due_artefact_work_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
grant execute on function private.lookup_artefact_version_for_worker(uuid, uuid) to nech_worker_runtime;
grant execute on function private.claim_artefact_scan_in_tx(uuid, integer) to nech_worker;
grant execute on function private.complete_artefact_scan_in_tx(uuid, uuid, text, text, text, integer) to nech_worker;
grant execute on function private.lookup_quarantined_blob_for_purge_in_tx(uuid) to nech_worker;
grant execute on function private.mark_artefact_storage_deleted_in_tx(uuid) to nech_worker;

drop trigger if exists artefacts_guard_update on public.artefacts;
create trigger artefacts_guard_update
  before update on public.artefacts
  for each row execute function private.guard_artefact_update();

drop trigger if exists artefacts_prevent_delete on public.artefacts;
create trigger artefacts_prevent_delete
  before delete on public.artefacts
  for each row execute function private.prevent_artefact_delete();

drop trigger if exists artefacts_record_audit on public.artefacts;
create trigger artefacts_record_audit
  after update on public.artefacts
  for each row execute function private.record_artefact_audit();

drop trigger if exists artefact_versions_guard_update on public.artefact_versions;
create trigger artefact_versions_guard_update
  before update on public.artefact_versions
  for each row execute function private.guard_artefact_version_update();

drop trigger if exists artefact_versions_prevent_delete on public.artefact_versions;
create trigger artefact_versions_prevent_delete
  before delete on public.artefact_versions
  for each row execute function private.prevent_artefact_delete();

drop trigger if exists artefact_versions_record_audit on public.artefact_versions;
create trigger artefact_versions_record_audit
  after insert or update on public.artefact_versions
  for each row execute function private.record_artefact_audit();

alter table public.artefacts enable row level security;
alter table public.artefacts force row level security;

alter table public.artefact_versions enable row level security;
alter table public.artefact_versions force row level security;

drop policy if exists artefacts_select_member on public.artefacts;
create policy artefacts_select_member on public.artefacts
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
  );

drop policy if exists artefact_versions_select_member on public.artefact_versions;
create policy artefact_versions_select_member on public.artefact_versions
  for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('artefacts:read')
  );

drop policy if exists artefacts_select_artefact_writer on public.artefacts;
create policy artefacts_select_artefact_writer on public.artefacts
  for select to nech_artefact_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists artefacts_insert_artefact_writer on public.artefacts;
create policy artefacts_insert_artefact_writer on public.artefacts
  for insert to nech_artefact_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists artefacts_update_artefact_writer on public.artefacts;
create policy artefacts_update_artefact_writer on public.artefacts
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists artefact_versions_select_artefact_writer on public.artefact_versions;
create policy artefact_versions_select_artefact_writer on public.artefact_versions
  for select to nech_artefact_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists artefact_versions_insert_artefact_writer on public.artefact_versions;
create policy artefact_versions_insert_artefact_writer on public.artefact_versions
  for insert to nech_artefact_writer
  with check (workspace_id = private.current_workspace_id());

drop policy if exists artefact_versions_update_artefact_writer on public.artefact_versions;
create policy artefact_versions_update_artefact_writer on public.artefact_versions
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

drop policy if exists participants_select_artefact_writer on public.participants;
create policy participants_select_artefact_writer on public.participants
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists participants_update_lock_artefact_writer on public.participants;
create policy participants_update_lock_artefact_writer on public.participants
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists contacts_select_artefact_writer on public.contacts;
create policy contacts_select_artefact_writer on public.contacts
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists contacts_update_lock_artefact_writer on public.contacts;
create policy contacts_update_lock_artefact_writer on public.contacts
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversations_select_artefact_writer on public.conversations;
create policy conversations_select_artefact_writer on public.conversations
  for select to nech_artefact_writer
  using (
    private.current_workspace_id() is null
    or workspace_id = private.current_workspace_id()
  );

drop policy if exists conversations_update_lock_artefact_writer on public.conversations;
create policy conversations_update_lock_artefact_writer on public.conversations
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists conversation_members_select_artefact_writer on public.conversation_members;
create policy conversation_members_select_artefact_writer on public.conversation_members
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists conversation_members_update_lock_artefact_writer on public.conversation_members;
create policy conversation_members_update_lock_artefact_writer on public.conversation_members
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists requests_select_artefact_writer on public.requests;
create policy requests_select_artefact_writer on public.requests
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists requests_update_lock_artefact_writer on public.requests;
create policy requests_update_lock_artefact_writer on public.requests
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

drop policy if exists messages_select_artefact_writer on public.messages;
create policy messages_select_artefact_writer on public.messages
  for select to nech_artefact_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists messages_update_lock_artefact_writer on public.messages;
create policy messages_update_lock_artefact_writer on public.messages
  for update to nech_artefact_writer
  using (workspace_id = private.current_workspace_id())
  with check (false);

revoke all on table public.artefacts from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;
revoke all on table public.artefact_versions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer;

grant select (id, workspace_id, conversation_id, request_id, source_message_id, created_by_participant_id, title, description, latest_version_number, revoked_at, revoked_by_participant_id, revoke_reason, created_at, updated_at) on table public.artefacts to nech_tenant;
grant select (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, scan_status, scan_verdict, scan_engine, scanned_at, revoked_at, revoked_by_participant_id, revoke_reason, created_at, updated_at) on table public.artefact_versions to nech_tenant;

grant select, insert, update (latest_version_number, revoked_at, revoked_by_participant_id, revoke_reason, updated_at) on table public.artefacts to nech_artefact_writer;
grant select, insert, update (storage_deleted_at, scan_status, scan_verdict, scan_engine, scan_attempt, scan_lease_token, scan_lease_expires_at, next_scan_at, scanned_at, revoked_at, revoked_by_participant_id, revoke_reason, updated_at) on table public.artefact_versions to nech_artefact_writer;
grant select, update (revoked_at) on table public.participants to nech_artefact_writer;
grant select, update (revoked_at) on table public.contacts to nech_artefact_writer;
grant select, update (updated_at) on table public.conversations to nech_artefact_writer;
grant select, update (revoked_at) on table public.conversation_members to nech_artefact_writer;
grant select, update (updated_at) on table public.requests to nech_artefact_writer;
grant select, update (edited_at) on table public.messages to nech_artefact_writer;
