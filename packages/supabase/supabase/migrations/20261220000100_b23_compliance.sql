do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nech_compliance_writer') then
    create role nech_compliance_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke nech_compliance_writer from nech_runtime;
revoke nech_compliance_writer from nech_worker_runtime;
grant nech_compliance_writer to postgres with inherit true, set true;
grant nech_audit_reader to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_compliance_writer;

alter table public.workspaces
  add column if not exists deletion_scheduled_at timestamptz,
  add column if not exists deletion_due_at timestamptz,
  add column if not exists deletion_requested_by_participant_id uuid,
  add column if not exists deletion_storage_purged_at timestamptz;

alter table public.workspaces drop constraint if exists workspaces_deletion_schedule_check;
alter table public.workspaces add constraint workspaces_deletion_schedule_check check (
  ((deletion_scheduled_at is null) = (deletion_due_at is null))
  and ((deletion_scheduled_at is null) = (deletion_requested_by_participant_id is null))
  and (deletion_due_at is null or deletion_due_at = deletion_scheduled_at + interval '7 days')
  and (deletion_storage_purged_at is null or deletion_due_at <= deletion_storage_purged_at)
) not valid;
alter table public.workspaces validate constraint workspaces_deletion_schedule_check;

alter table public.messages
  add column if not exists redacted_at timestamptz,
  add column if not exists redacted_by_participant_id uuid,
  add column if not exists metadata_purged_at timestamptz;

alter table public.messages drop constraint if exists messages_redacted_by_fkey;
alter table public.messages add constraint messages_redacted_by_fkey
  foreign key (workspace_id, redacted_by_participant_id) references public.participants (workspace_id, id) on delete restrict not valid;
alter table public.messages validate constraint messages_redacted_by_fkey;

alter table public.messages drop constraint if exists messages_redacted_pair_check;
alter table public.messages add constraint messages_redacted_pair_check check (
  ((redacted_at is null) = (redacted_by_participant_id is null))
  and (redacted_at is null or (kind <> 'message' and deleted_at is null))
) not valid;
alter table public.messages validate constraint messages_redacted_pair_check;

alter table public.messages drop constraint if exists messages_metadata_purged_check;
alter table public.messages add constraint messages_metadata_purged_check check (
  metadata_purged_at is null or deleted_at is not null
) not valid;
alter table public.messages validate constraint messages_metadata_purged_check;

create or replace function util.are_valid_redacted_message_blocks(
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_handoff_id uuid,
  p_knowledge_request_id uuid
)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then false
    when p_blocks -> 0 is distinct from '{"type": "redacted", "reason": "correlated_redaction"}'::jsonb then false
    when p_kind in ('approval_request', 'approval_response') then pg_catalog.jsonb_array_length(p_blocks) = 1
    when p_kind in ('request', 'response', 'event') then pg_catalog.jsonb_array_length(p_blocks) = 2
      and p_blocks -> 1 ->> 'type' = 'request_ref'
      and p_blocks -> 1 ->> 'requestId' = p_request_id::text
    when p_kind = 'handoff' then pg_catalog.jsonb_array_length(p_blocks) = 2
      and p_blocks -> 1 ->> 'type' = 'handoff_ref'
      and p_blocks -> 1 ->> 'handoffId' = p_handoff_id::text
    when p_kind in ('knowledge_request', 'knowledge_response') then pg_catalog.jsonb_array_length(p_blocks) = 2
      and p_blocks -> 1 ->> 'type' = 'knowledge_ref'
      and p_blocks -> 1 ->> 'knowledgeRequestId' = p_knowledge_request_id::text
    else false
  end
$$;

alter table public.messages drop constraint if exists messages_blocks_live_or_tombstone_check;
alter table public.messages add constraint messages_blocks_live_or_tombstone_check check (
  (deleted_at is null and redacted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is null and redacted_at is null and kind in ('request','response','event') and util.are_valid_request_message_blocks(blocks, request_id))
  or (deleted_at is null and redacted_at is null and kind = 'handoff' and util.are_valid_handoff_message_blocks(blocks, handoff_id))
  or (deleted_at is null and redacted_at is null and kind in ('knowledge_request','knowledge_response') and util.are_valid_knowledge_message_blocks(blocks, knowledge_request_id, kind))
  or (deleted_at is null and redacted_at is null and kind in ('approval_request','approval_response') and jsonb_typeof(blocks) = 'array'
      and jsonb_array_length(blocks) >= 1 and not jsonb_path_exists(blocks, '$[*] ? (@.type != "text")')
      and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is not null and redacted_at is null and kind = 'message' and blocks = '[]'::jsonb)
  or (deleted_at is null and redacted_at is not null and kind <> 'message'
      and util.are_valid_redacted_message_blocks(blocks, kind, request_id, handoff_id, knowledge_request_id))
) not valid;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;

alter table public.artefact_versions add column if not exists purge_claimed_at timestamptz;

alter table public.artefact_versions drop constraint if exists artefact_versions_purge_claim_check;
alter table public.artefact_versions add constraint artefact_versions_purge_claim_check check (
  purge_claimed_at is null or scan_status = 'clean'
) not valid;
alter table public.artefact_versions validate constraint artefact_versions_purge_claim_check;

alter table public.artefact_versions drop constraint if exists artefact_versions_storage_deleted_check;
alter table public.artefact_versions add constraint artefact_versions_storage_deleted_check check (
  storage_deleted_at is null or scan_status = 'quarantined' or (scan_status = 'clean' and purge_claimed_at is not null)
) not valid;
alter table public.artefact_versions validate constraint artefact_versions_storage_deleted_check;

create table if not exists public.workspace_retention_settings (
  workspace_id uuid not null,
  revoked_blob_retention_days integer not null default 30,
  deleted_message_retention_days integer not null default 30,
  ai_usage_retention_days integer not null default 90,
  audit_retention_days integer not null default 365,
  updated_by_participant_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint workspace_retention_settings_pkey primary key (workspace_id),
  constraint workspace_retention_settings_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint workspace_retention_settings_updater_fkey foreign key (workspace_id, updated_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint workspace_retention_settings_bounds_check check (
    revoked_blob_retention_days between 1 and 365
    and deleted_message_retention_days between 1 and 365
    and ai_usage_retention_days between 30 and 365
    and audit_retention_days between 365 and 2555
  )
);

create table if not exists public.workspace_exports (
  id uuid not null default gen_random_uuid(),
  workspace_id uuid not null,
  requested_by_participant_id uuid not null,
  status text not null default 'pending',
  idempotency_key text not null,
  lease_token integer not null default 0,
  lease_expires_at timestamptz,
  attempt integer not null default 0,
  storage_bucket text,
  storage_object_key text,
  size_bytes bigint,
  sha256 text,
  manifest_sha256 text,
  binary_bytes bigint not null default 0,
  binaries_truncated boolean not null default false,
  error_code text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  blob_deleted_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint workspace_exports_pkey primary key (id),
  constraint workspace_exports_workspace_id_id_key unique (workspace_id, id),
  constraint workspace_exports_idempotency_key unique (workspace_id, requested_by_participant_id, idempotency_key),
  constraint workspace_exports_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint workspace_exports_requester_fkey foreign key (workspace_id, requested_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint workspace_exports_status_check check (status in ('pending', 'exporting', 'ready', 'failed', 'expired')),
  constraint workspace_exports_idempotency_len_check check (pg_catalog.char_length(idempotency_key) between 1 and 256),
  constraint workspace_exports_attempt_check check (attempt between 0 and 5 and lease_token >= 0),
  constraint workspace_exports_lease_check check ((status = 'exporting') = (lease_expires_at is not null)),
  constraint workspace_exports_bucket_check check (storage_bucket is null or storage_bucket = 'workspace-exports'),
  constraint workspace_exports_object_key_check check (
    storage_object_key is null
    or storage_object_key = (workspace_id::text || '/exports/' || id::text || '/' || lease_token::text || '.zip')
  ),
  constraint workspace_exports_size_check check (size_bytes is null or size_bytes between 22 and 268435456),
  constraint workspace_exports_binary_check check (binary_bytes between 0 and 104857600),
  constraint workspace_exports_sha256_check check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  constraint workspace_exports_manifest_sha256_check check (manifest_sha256 is null or manifest_sha256 ~ '^[0-9a-f]{64}$'),
  constraint workspace_exports_ready_check check (
    status not in ('ready', 'expired')
    or (storage_bucket is not null and storage_object_key is not null and size_bytes is not null and sha256 is not null
        and manifest_sha256 is not null and completed_at is not null and expires_at = completed_at + interval '7 days')
  ),
  constraint workspace_exports_expired_check check (
    (status <> 'expired' or blob_deleted_at is not null)
    and (blob_deleted_at is null or status in ('expired', 'failed'))
  ),
  constraint workspace_exports_error_check check (
    (status = 'failed') = (error_code is not null)
    and (error_code is null or error_code in ('archive_too_large', 'storage_unavailable', 'lease_exhausted', 'deletion_due', 'internal_error'))
  )
);

create unique index if not exists workspace_exports_one_live_key
  on public.workspace_exports (workspace_id)
  where status in ('pending', 'exporting');
create index if not exists workspace_exports_workspace_created_idx
  on public.workspace_exports (workspace_id, created_at desc, id desc);
create index if not exists workspace_exports_claim_idx
  on public.workspace_exports (created_at asc, id asc)
  where status in ('pending', 'exporting');
create index if not exists workspace_exports_expiry_idx
  on public.workspace_exports (expires_at asc, id asc)
  where status = 'ready';
create index if not exists workspace_exports_failed_sweep_idx
  on public.workspace_exports (updated_at asc, id asc)
  where status = 'failed' and blob_deleted_at is null;

create table if not exists private.compliance_operations (
  txid xid8 not null,
  kind text not null,
  workspace_id uuid not null,
  started_at timestamptz not null default pg_catalog.clock_timestamp(),
  constraint compliance_operations_pkey primary key (txid, kind, workspace_id),
  constraint compliance_operations_kind_check check (kind in ('redact', 'purge', 'finalize'))
);

create table if not exists private.workspace_deletion_receipts (
  workspace_id uuid not null,
  deletion_scheduled_at timestamptz not null,
  deletion_due_at timestamptz not null,
  storage_purged_at timestamptz not null,
  finalized_at timestamptz not null,
  deleted_rows bigint not null,
  constraint workspace_deletion_receipts_pkey primary key (workspace_id),
  constraint workspace_deletion_receipts_order_check check (
    deletion_due_at <= storage_purged_at and storage_purged_at <= finalized_at and deleted_rows >= 0
  )
);

create index if not exists audit_events_workspace_occurred_idx
  on public.audit_events (workspace_id, occurred_at desc, id desc);
create index if not exists audit_events_workspace_event_type_idx
  on public.audit_events (workspace_id, event_type, occurred_at desc, id desc);
create index if not exists audit_events_workspace_entity_idx
  on public.audit_events (workspace_id, entity_type, entity_id, occurred_at desc, id desc);
create index if not exists audit_events_workspace_actor_idx
  on public.audit_events (workspace_id, actor_participant_id, occurred_at desc, id desc)
  where actor_participant_id is not null;
create index if not exists audit_events_workspace_conversation_idx
  on public.audit_events (workspace_id, ((metadata ->> 'conversation_id')), occurred_at desc, id desc)
  where metadata ? 'conversation_id';

create index if not exists artefact_versions_retention_purge_idx
  on public.artefact_versions (workspace_id, artefact_id, id)
  where scan_status = 'clean' and storage_deleted_at is null;
create index if not exists artefact_versions_purge_claimed_idx
  on public.artefact_versions (workspace_id, id)
  where scan_status = 'clean' and storage_deleted_at is null and purge_claimed_at is not null;
create index if not exists artefact_versions_revoked_clean_idx
  on public.artefact_versions (revoked_at asc, workspace_id, id)
  where scan_status = 'clean' and storage_deleted_at is null and revoked_at is not null;
create index if not exists artefacts_revoked_at_idx
  on public.artefacts (revoked_at asc, workspace_id, id)
  where revoked_at is not null;
create index if not exists messages_retention_purge_idx
  on public.messages (workspace_id, deleted_at asc, id asc)
  where deleted_at is not null and metadata_purged_at is null;
create index if not exists messages_retention_deleted_at_idx
  on public.messages (deleted_at asc, workspace_id, id asc)
  where deleted_at is not null and metadata_purged_at is null;
create index if not exists ai_usage_events_retention_created_idx
  on private.ai_usage_events (created_at asc, workspace_id, id asc);
create index if not exists workspaces_deletion_due_idx
  on public.workspaces (deletion_due_at asc, id asc)
  where deletion_due_at is not null;
create or replace function private.compliance_op_active(p_kind text, p_workspace_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return exists (
    select 1
      from private.compliance_operations o
     where o.txid = pg_catalog.pg_current_xact_id()
       and o.kind = p_kind
       and o.workspace_id = p_workspace_id
  );
end;
$$;

create or replace function private.begin_compliance_op(p_kind text, p_workspace_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  insert into private.compliance_operations (txid, kind, workspace_id)
  values (pg_catalog.pg_current_xact_id(), p_kind, p_workspace_id)
  on conflict (txid, kind, workspace_id) do nothing;
  perform pg_catalog.set_config('nech.compliance_op', p_kind, true);
end;
$$;

create or replace function private.end_compliance_op(p_kind text, p_workspace_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from private.compliance_operations o
   where o.txid = pg_catalog.pg_current_xact_id()
     and o.kind = p_kind
     and o.workspace_id = p_workspace_id;
  perform pg_catalog.set_config('nech.compliance_op', '', true);
end;
$$;

create or replace function private.compliance_scrub_columns(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_table
    when 'requests' then array['title', 'body', 'input', 'updated_at']
    when 'request_responses' then array['text', 'data']
    when 'request_transitions' then array['note']
    when 'handoffs' then array['title', 'objective', 'summary', 'expected_result', 'decisions', 'constraints',
      'open_questions', 'citations', 'result_summary', 'updated_at']
    when 'handoff_items' then array['note']
    when 'handoff_transitions' then array['note']
    when 'handoff_memories' then array['note']
    when 'knowledge_requests' then array['question', 'purpose', 'updated_at']
    when 'knowledge_responses' then array['answer', 'note', 'sources', 'uncertainties']
    when 'approvals' then array['parameters', 'reason', 'consequences', 'updated_at']
    when 'approval_decisions' then array['note']
    else array[]::text[]
  end
$$;

create or replace function private.compliance_scrub_allowed(p_table text, p_old jsonb, p_new jsonb)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not private.compliance_op_active('redact', (p_old ->> 'workspace_id')::uuid) then
    return false;
  end if;
  return not exists (
    select 1
      from pg_catalog.jsonb_each(p_new) n
     where n.value is distinct from p_old -> n.key
       and not (n.key = any (private.compliance_scrub_columns(p_table)))
  );
end;
$$;

create or replace function private.compliance_finalize_allowed(p_workspace_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return private.compliance_op_active('finalize', p_workspace_id)
    and exists (
      select 1
        from public.workspaces w
       where w.id = p_workspace_id
         and w.deletion_due_at is not null
         and w.deletion_due_at <= pg_catalog.clock_timestamp()
         and w.deletion_storage_purged_at is not null
    );
end;
$$;

create or replace function private.retention_bounds(p_plan text)
returns table (
  blob_min integer,
  blob_max integer,
  message_min integer,
  message_max integer,
  ai_min integer,
  ai_max integer,
  audit_min integer,
  audit_max integer
)
language sql
immutable
set search_path = ''
as $$
  select case when p_plan in ('team', 'business') then 1 else 7 end,
         case when p_plan in ('team', 'business') then 365 else 90 end,
         case when p_plan in ('team', 'business') then 1 else 7 end,
         case when p_plan in ('team', 'business') then 365 else 90 end,
         30,
         case when p_plan in ('team', 'business') then 365 else 90 end,
         365,
         case when p_plan in ('team', 'business') then 2555 else 365 end
$$;

create or replace function private.effective_retention(p_workspace_id uuid)
returns table (
  plan text,
  revoked_blob_days integer,
  deleted_message_days integer,
  ai_usage_days integer,
  audit_days integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_plan text;
  v_row public.workspace_retention_settings%rowtype;
  v_b record;
begin
  select coalesce((select s.plan from public.billing_subscriptions s where s.workspace_id = p_workspace_id), 'beta')
    into v_plan;
  select * into v_b from private.retention_bounds(v_plan);
  select * into v_row from public.workspace_retention_settings r where r.workspace_id = p_workspace_id;
  plan := v_plan;
  revoked_blob_days := least(greatest(coalesce(v_row.revoked_blob_retention_days, 30), v_b.blob_min), v_b.blob_max);
  deleted_message_days := least(greatest(coalesce(v_row.deleted_message_retention_days, 30), v_b.message_min), v_b.message_max);
  ai_usage_days := least(greatest(coalesce(v_row.ai_usage_retention_days, 90), v_b.ai_min), v_b.ai_max);
  audit_days := least(greatest(coalesce(v_row.audit_retention_days, 365), v_b.audit_min), v_b.audit_max);
  return next;
end;
$$;

create or replace function private.export_key_excluded(p_key text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_key like any (array[
    '%token%', '%hash%', '%secret%', '%challenge%', '%idempotency%', 'search_vector%', 'code_%',
    'storage_bucket', 'storage_object_key', 'frozen_email_body', 'ciphertext', 'iv', 'auth_tag', 'key_id',
    'dm_pair_key', 'lease_expires_at', 'scan_lease_expires_at'
  ])
$$;

create or replace function private.export_redact(p_row jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(pg_catalog.jsonb_object_agg(
    e.key,
    case
      when e.key = 'metadata' and pg_catalog.jsonb_typeof(e.value) = 'object' then coalesce((
        select pg_catalog.jsonb_object_agg(m.key, m.value)
          from pg_catalog.jsonb_each(e.value) m
         where not private.export_key_excluded(m.key)
      ), '{}'::jsonb)
      else e.value
    end
  ), '{}'::jsonb)
    from pg_catalog.jsonb_each(p_row) e
   where not private.export_key_excluded(e.key)
$$;

create or replace function private.record_compliance_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_metadata jsonb
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.audit_events (workspace_id, actor_participant_id, actor_kind, event_type, entity_type, entity_id, metadata)
  values (p_workspace_id, p_actor_participant_id,
    case when p_actor_participant_id is null then 'system_worker' else 'participant' end,
    p_event_type, p_entity_type, p_entity_id, coalesce(p_metadata, '{}'::jsonb))
$$;
create or replace function private.guard_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.requester_participant_id is distinct from old.requester_participant_id
     or new.title is distinct from old.title
     or new.body is distinct from old.body
     or new.input is distinct from old.input
     or new.requires_review is distinct from old.requires_review
     or new.correlation_id is distinct from old.correlation_id
     or new.create_idempotency_key is distinct from old.create_idempotency_key
     or new.create_payload_hash is distinct from old.create_payload_hash
     or new.created_at is distinct from old.created_at
     or new.claimable is distinct from old.claimable
     or new.required_capabilities is distinct from old.required_capabilities then
    raise exception 'immutable request column cannot change' using errcode = '42501';
  end if;

  if new.assignee_participant_id is distinct from old.assignee_participant_id then
    if not old.claimable
       or not (
         (old.assignee_participant_id is null and new.assignee_participant_id is not null)
         or (old.assignee_participant_id is not null and new.assignee_participant_id is null)
       ) then
      raise exception 'request assignee_participant_id transition is forbidden' using errcode = '42501';
    end if;
  end if;

  if new.claim_lease_token is distinct from old.claim_lease_token then
    if not old.claimable
       or old.assignee_participant_id is not null
       or new.assignee_participant_id is null
       or new.claim_lease_token <> old.claim_lease_token + 1 then
      raise exception 'request claim_lease_token may increment only by 1 on claim' using errcode = '42501';
    end if;
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal request is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_request_child_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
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
      from public.requests r
     where r.workspace_id = old.workspace_id
       and r.id = old.request_id
  ) then
    raise exception '% is append-only', tg_table_name using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.guard_handoff_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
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

create or replace function private.prevent_handoff_child_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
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

create or replace function private.guard_knowledge_request_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.requester_participant_id is distinct from old.requester_participant_id
     or new.recipient_participant_id is distinct from old.recipient_participant_id
     or new.question is distinct from old.question
     or new.purpose is distinct from old.purpose
     or new.domains is distinct from old.domains
     or new.sources_requested is distinct from old.sources_requested
     or new.follow_up_allowed is distinct from old.follow_up_allowed
     or new.persistence_preference is distinct from old.persistence_preference
     or new.correlation_id is distinct from old.correlation_id
     or new.expires_at is distinct from old.expires_at
     or new.created_at is distinct from old.created_at
     or new.create_idempotency_key is distinct from old.create_idempotency_key
     or new.create_payload_hash is distinct from old.create_payload_hash then
    raise exception 'immutable knowledge_request column cannot change' using errcode = '42501';
  end if;

  if old.origin_message_id is not null and new.origin_message_id is distinct from old.origin_message_id then
    raise exception 'knowledge_request origin_message_id is immutable' using errcode = '42501';
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal knowledge_request is immutable' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.prevent_knowledge_response_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) and exists (
    select 1
      from public.knowledge_requests kr
     where kr.workspace_id = old.workspace_id
       and kr.id = old.knowledge_request_id
  ) then
    raise exception 'knowledge_responses is append-only' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.guard_approval_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if old.status in ('declined','expired','consumed','cancelled') or
     (new.id, new.workspace_id, new.conversation_id, new.requester_participant_id, new.required_approver_participant_id,
      new.action, new.parameters, new.parameters_sha256, new.artefact_version_id, new.artefact_sha256,
      new.request_id, new.handoff_id, new.reason, new.consequences, new.expires_at,
      new.create_idempotency_key, new.create_payload_hash, new.created_at)
     is distinct from
     (old.id, old.workspace_id, old.conversation_id, old.requester_participant_id, old.required_approver_participant_id,
      old.action, old.parameters, old.parameters_sha256, old.artefact_version_id, old.artefact_sha256,
      old.request_id, old.handoff_id, old.reason, old.consequences, old.expires_at,
      old.create_idempotency_key, old.create_payload_hash, old.created_at) then
    raise exception 'immutable approval' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function private.approval_decisions_prevent_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
      return new;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'approval decisions are immutable' using errcode = '42501';
end $$;

create or replace function private.record_governance_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := nullif(current_setting('nech.participant_id',true),'')::uuid;
  entity text;
  event text;
  meta jsonb;
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
    if private.compliance_op_active('redact', new.workspace_id) then
      return new;
    end if;
  end if;
  if tg_table_name = 'policies' then
    entity := 'policy';
    event := 'policy.updated';
    meta := jsonb_build_object('scope',new.scope,'version',new.version);
  else
    entity := 'approval';
    event := case when tg_op = 'INSERT' then 'approval.requested' else 'approval.' || new.status end;
    meta := jsonb_build_object('status',new.status);
  end if;
  insert into public.audit_events(workspace_id, actor_participant_id, actor_kind, event_type, entity_type, entity_id, metadata)
    values (new.workspace_id, actor, case when actor is null then 'system_worker' else 'participant' end, event, entity, new.id, meta);
  return new;
end $$;

create or replace function private.prevent_audit_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'audit_events is append-only' using errcode = '42501';
end;
$$;

create or replace function private.prevent_delivery_attempt_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'delivery_attempts is append-only' using errcode = '42501';
end;
$$;

create or replace function private.prevent_channel_instruction_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'channel_instruction_versions is append-only' using errcode = '42501';
end;
$$;

create or replace function private.prevent_message_revision_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'purge' then
    if private.compliance_op_active('purge', old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'message_revisions is append-only' using errcode = '42501';
end;
$$;

create or replace function private.prevent_ai_usage_event_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'purge' then
    if private.compliance_op_active('purge', old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  raise exception 'ai_usage_events is append-only' using errcode = '42501';
end;
$$;

create or replace function private.prevent_memory_record_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'memory_records cannot be deleted directly' using errcode = '42501';
  end if;

  if old.scope = 'personal'
     and exists (
       select 1
         from public.participants p
        where p.workspace_id = old.workspace_id
          and p.id = old.owner_participant_id
          and p.revoked_at is not null
     ) then
    return old;
  end if;

  if old.scope = 'conversation'
     and not exists (
       select 1
         from public.conversations c
        where c.workspace_id = old.workspace_id
          and c.id = old.conversation_id
     ) then
    return old;
  end if;

  raise exception 'memory_records cannot be deleted directly' using errcode = '42501';
end;
$$;

create or replace function private.prevent_memory_version_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.memory_records r
     where r.workspace_id = old.workspace_id
       and r.id = old.memory_id
  ) then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.guard_memory_conflict_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'DELETE' then
    if private.current_workspace_id() is not null
       and private.current_workspace_id() is distinct from old.workspace_id then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    if exists (
      select 1
        from public.memory_records r
       where r.workspace_id = old.workspace_id
         and r.id = old.memory_id
    ) then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    return old;
  end if;

  if old.status <> 'open'
     or new.status not in ('resolved_kept', 'resolved_updated', 'resolved_superseded', 'resolved_archived')
     or new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.memory_id is distinct from old.memory_id
     or new.scope is distinct from old.scope
     or new.anchor_id is distinct from old.anchor_id
     or new.kind is distinct from old.kind
     or new.conflicting_memory_id is distinct from old.conflicting_memory_id
     or new.reason is distinct from old.reason
     or new.claim is distinct from old.claim
     or new.opened_version is distinct from old.opened_version
     or new.opened_action is distinct from old.opened_action
     or new.raised_by_participant_id is distinct from old.raised_by_participant_id
     or new.created_at is distinct from old.created_at
     or new.resolution_version is null
     or new.resolution_action is null
     or new.resolved_by_participant_id is null
     or new.resolved_at is null then
    raise exception 'memory_conflict update violates immutability' using errcode = '42501';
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
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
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

create or replace function private.prevent_handoff_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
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

create or replace function private.prevent_knowledge_request_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'knowledge_requests cannot be deleted directly' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.conversations c
     where c.workspace_id = old.workspace_id
       and c.id = old.conversation_id
  ) then
    raise exception 'knowledge_requests cannot be deleted directly' using errcode = '42501';
  end if;

  return old;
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

  if old.purge_claimed_at is not null
     and new.purge_claimed_at is distinct from old.purge_claimed_at then
    raise exception 'artefact purge_claimed_at is immutable' using errcode = '42501';
  end if;

  if (new.storage_deleted_at is not null and new.scan_status <> 'quarantined')
     or (new.purge_claimed_at is not null and old.purge_claimed_at is null) then
    if new.scan_status <> 'clean'
       or (new.revoked_at is null
           and not exists (
             select 1
               from public.artefacts a
              where a.workspace_id = new.workspace_id
                and a.id = new.artefact_id
                and a.revoked_at is not null
           )) then
      raise exception 'only quarantined artefact blobs can be purged' using errcode = '42501';
    end if;
  end if;

  return new;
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

create or replace function private.billing_guard_write()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_class text := private.billing_caller_class();
  v_ws uuid;
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_limits record;
  v_count bigint;
  v_starts_work boolean;
  v_participant uuid;
  v_revoked timestamptz;
begin
  v_new := pg_catalog.to_jsonb(new);
  v_ws := (v_new ->> 'workspace_id')::uuid;

  if tg_op = 'INSERT' and tg_table_name in ('connections', 'credentials') and v_new ->> 'participant_id' is not null then
    v_participant := (v_new ->> 'participant_id')::uuid;
    select p.revoked_at into v_revoked from public.participants p
     where p.workspace_id = v_ws and p.id = v_participant and p.kind in ('agent', 'service') for share;
    if v_revoked is not null then
      raise exception 'participant_revoked:%', v_participant using errcode = '42501';
    end if;
  end if;

  if v_class = 'operator' then
    if tg_op = 'INSERT' and tg_table_name = 'messages' then
      insert into public.usage_counters as u (workspace_id, period_start, operator_messages)
        values (v_ws, private.billing_period_of(coalesce((v_new ->> 'posted_at')::timestamptz, pg_catalog.now())), 1)
        on conflict (workspace_id, period_start) do update
          set operator_messages = u.operator_messages + 1, updated_at = pg_catalog.clock_timestamp();
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_old := pg_catalog.to_jsonb(old);
    if tg_table_name = 'artefact_versions' then
      if v_old ->> 'storage_deleted_at' is null and v_new ->> 'storage_deleted_at' is not null then
        update public.usage_storage u set used_bytes = greatest(u.used_bytes - (v_old ->> 'size_bytes')::bigint, 0),
          updated_at = pg_catalog.clock_timestamp() where u.workspace_id = v_ws;
      end if;
    end if;
    if v_class = 'worker' then
      return new;
    end if;
    if pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
      if private.compliance_op_active('redact', v_ws) then
        return new;
      end if;
    end if;
    select coalesce(pg_catalog.array_agg(n.key), '{}') into v_changed
      from pg_catalog.jsonb_each(v_new) n
     where n.key <> 'updated_at' and n.value is distinct from v_old -> n.key;
    if pg_catalog.cardinality(v_changed) = 0
       or (tg_table_name = 'conversations' and v_changed = array['last_sequence']
           and (v_new ->> 'last_sequence')::bigint = (v_old ->> 'last_sequence')::bigint + 1)
       or (tg_table_name = 'conversations' and v_changed = array['archived_at'] and v_old ->> 'archived_at' is null)
       or (tg_table_name = 'conversation_members' and v_changed = array['last_read_sequence'])
       or (tg_table_name = 'messages' and v_changed <@ array['blocks', 'deleted_at', 'deleted_by_participant_id']
           and v_old ->> 'deleted_at' is null and v_new ->> 'deleted_at' is not null
           and v_new -> 'blocks' = '[]'::jsonb)
       or (tg_table_name = 'credentials' and v_changed = array['expires_at'] and v_new ->> 'expires_at' is not null
           and (v_old ->> 'expires_at' is null
                or (v_new ->> 'expires_at')::timestamptz <= (v_old ->> 'expires_at')::timestamptz))
       or (tg_table_name = 'oauth_authorization_codes'
           and v_changed <@ array['consumed_at', 'exchanged_family_id']
           and v_old ->> 'consumed_at' is null and v_new ->> 'consumed_at' is not null)
       or (v_changed <@ private.billing_terminal_columns(tg_table_name)
           and ((v_old ? 'revoked_at' and v_old ->> 'revoked_at' is null and v_new ->> 'revoked_at' is not null)
                or (v_old ? 'status' and v_new ->> 'status' is distinct from v_old ->> 'status'
                    and v_new ->> 'status' in ('revoked', 'blocked', 'cancelled', 'expired', 'declined', 'failed',
                      'archived', 'disabled')))) then
      return new;
    end if;
    perform private.assert_workspace_writable(v_ws);
    return new;
  end if;

  if tg_table_name = 'messages' then
    v_starts_work := v_new ->> 'kind' in ('message', 'request', 'approval_request')
      or (v_new ->> 'kind' in ('handoff', 'knowledge_request') and v_new ->> 'causation_id' is null);
    if v_starts_work and v_class = 'tenant' then
      perform private.assert_workspace_writable(v_ws);
    end if;
    insert into public.usage_counters as u (workspace_id, period_start, messages_count)
      values (v_ws, private.billing_period_of(coalesce((v_new ->> 'posted_at')::timestamptz, pg_catalog.now())), 1)
      on conflict (workspace_id, period_start) do update
        set messages_count = u.messages_count + 1, updated_at = pg_catalog.clock_timestamp()
      returning u.messages_count into v_count;
    select * into v_limits from private.billing_limits(v_ws);
    if v_starts_work and v_class = 'tenant' and v_count > v_limits.max_monthly_messages then
      perform private.raise_quota_exceeded('monthly_messages', v_count, v_limits.max_monthly_messages);
    end if;
    return new;
  end if;

  if tg_table_name = 'credentials' and v_new ->> 'oauth_resource' is not null then
    return new;
  end if;

  if v_class = 'tenant' then
    perform private.assert_workspace_writable(v_ws);
  end if;
  select * into v_limits from private.billing_limits(v_ws);

  if tg_table_name = 'participants' and v_new ->> 'kind' in ('agent', 'service') then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.participants p
     where p.workspace_id = v_ws and p.kind in ('agent', 'service') and p.revoked_at is null;
    if v_count >= v_limits.max_active_agents then
      perform private.raise_quota_exceeded('active_agents', v_count + 1, v_limits.max_active_agents);
    end if;
  elsif tg_table_name = 'contacts' then
    perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.contacts c
     where c.workspace_id = v_ws and c.status <> 'revoked';
    if v_count >= v_limits.max_contacts then
      perform private.raise_quota_exceeded('contacts', v_count + 1, v_limits.max_contacts);
    end if;
  elsif tg_table_name = 'invitations' then
    perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.invitations i
     where i.workspace_id = v_ws and i.revoked_at is null and i.redeemed_at is null
       and i.expires_at > pg_catalog.clock_timestamp();
    if v_count >= v_limits.max_live_invitations then
      perform private.raise_quota_exceeded('live_invitations', v_count + 1, v_limits.max_live_invitations);
    end if;
  elsif tg_table_name = 'artefact_versions' then
    insert into public.usage_storage as u (workspace_id, used_bytes) values (v_ws, (v_new ->> 'size_bytes')::bigint)
      on conflict (workspace_id) do update
        set used_bytes = u.used_bytes + excluded.used_bytes, updated_at = pg_catalog.clock_timestamp()
      returning u.used_bytes into v_count;
    if v_class = 'tenant' and v_count > v_limits.max_storage_bytes then
      perform private.raise_quota_exceeded('storage', v_count, v_limits.max_storage_bytes);
    end if;
  elsif tg_table_name = 'handoff_exports' then
    select coalesce((select u.used_bytes from public.usage_storage u where u.workspace_id = v_ws), 0) into v_count;
    if v_count >= v_limits.max_storage_bytes then
      perform private.raise_quota_exceeded('storage', v_count, v_limits.max_storage_bytes);
    end if;
  end if;
  return new;
end $$;

create or replace function private.is_workspace_writable(p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select private.billing_effective_status(p_workspace_id) in ('beta_active', 'trialing', 'active', 'past_due')
    and not exists (
      select 1 from public.workspaces w where w.id = p_workspace_id and w.deletion_scheduled_at is not null
    )
$$;

create or replace function private.assert_workspace_writable(p_workspace_id uuid)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_status text;
begin
  if private.billing_caller_class() <> 'tenant' then
    return;
  end if;
  v_status := private.billing_effective_status(p_workspace_id);
  if v_status not in ('beta_active', 'trialing', 'active', 'past_due') then
    raise exception 'workspace_read_only:%', v_status using errcode = 'NB402';
  end if;
  if exists (select 1 from public.workspaces w where w.id = p_workspace_id and w.deletion_scheduled_at is not null) then
    raise exception 'workspace_read_only:%', 'deletion_scheduled' using errcode = 'NB402';
  end if;
end $$;

create or replace function private.sync_workspace_plan_limits(p_workspace_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_plan text;
  v_cat record;
begin
  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(p_workspace_id::text));
  perform 1 from private.workspace_connect_limits l where l.workspace_id = p_workspace_id for update;
  select s.plan into v_plan from public.billing_subscriptions s where s.workspace_id = p_workspace_id for update;
  select * into strict v_cat from private.billing_plan_catalog() c where c.plan = coalesce(v_plan, 'beta');
  insert into private.workspace_connect_limits as l (workspace_id, max_contacts, max_pending_invitations,
    ceiling_contacts, ceiling_pending_invitations, updated_at)
    values (p_workspace_id, v_cat.max_contacts, v_cat.max_live_invitations, v_cat.max_contacts,
      v_cat.max_live_invitations, pg_catalog.clock_timestamp())
    on conflict (workspace_id) do update set
      max_contacts = case when l.max_contacts >= l.ceiling_contacts then excluded.ceiling_contacts
        else least(l.max_contacts, excluded.ceiling_contacts) end,
      max_pending_invitations = case when l.max_pending_invitations >= l.ceiling_pending_invitations
        then excluded.ceiling_pending_invitations
        else least(l.max_pending_invitations, excluded.ceiling_pending_invitations) end,
      ceiling_contacts = excluded.ceiling_contacts,
      ceiling_pending_invitations = excluded.ceiling_pending_invitations,
      updated_at = excluded.updated_at
    where l.ceiling_contacts is distinct from excluded.ceiling_contacts
       or l.ceiling_pending_invitations is distinct from excluded.ceiling_pending_invitations;
  insert into public.usage_limits as u (workspace_id, plan, max_contacts, max_live_invitations, max_storage_bytes,
    max_monthly_messages, max_active_agents, max_monthly_ai_tokens, updated_at)
    values (p_workspace_id, v_cat.plan, v_cat.max_contacts, v_cat.max_live_invitations, v_cat.max_storage_bytes,
      v_cat.max_monthly_messages, v_cat.max_active_agents, v_cat.max_monthly_ai_tokens, pg_catalog.clock_timestamp())
    on conflict (workspace_id) do update set plan = excluded.plan, max_contacts = excluded.max_contacts,
      max_live_invitations = excluded.max_live_invitations, max_storage_bytes = excluded.max_storage_bytes,
      max_monthly_messages = excluded.max_monthly_messages, max_active_agents = excluded.max_active_agents,
      max_monthly_ai_tokens = excluded.max_monthly_ai_tokens, updated_at = excluded.updated_at
    where u.plan is distinct from excluded.plan;
  update public.workspace_retention_settings r
     set revoked_blob_retention_days = least(greatest(r.revoked_blob_retention_days, b.blob_min), b.blob_max),
         deleted_message_retention_days = least(greatest(r.deleted_message_retention_days, b.message_min), b.message_max),
         ai_usage_retention_days = least(greatest(r.ai_usage_retention_days, b.ai_min), b.ai_max),
         audit_retention_days = least(greatest(r.audit_retention_days, b.audit_min), b.audit_max),
         updated_at = pg_catalog.clock_timestamp()
    from private.retention_bounds(v_cat.plan) b
   where r.workspace_id = p_workspace_id
     and (r.revoked_blob_retention_days not between b.blob_min and b.blob_max
          or r.deleted_message_retention_days not between b.message_min and b.message_max
          or r.ai_usage_retention_days not between b.ai_min and b.ai_max
          or r.audit_retention_days not between b.audit_min and b.audit_max);
end $$;
create or replace function private.is_compliance_admin()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.current_workspace_id() is null then
    return false;
  end if;
  return private.is_workspace_admin();
end;
$$;

create or replace function private.list_audit_events_in_tx(
  p_event_type text,
  p_entity_type text,
  p_entity_id uuid,
  p_actor_participant_id uuid,
  p_conversation_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_after_occurred_at timestamptz,
  p_after_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  audit_event_id uuid,
  occurred_at timestamptz,
  event_type text,
  entity_type text,
  entity_id uuid,
  actor_kind text,
  actor_participant_id uuid,
  metadata jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_prev text := pg_catalog.current_setting('nech.principal_kind', true);
  v_limit integer := coalesce(p_limit, 50);
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz, null::text, null::text, null::uuid,
      null::text, null::uuid, null::jsonb;
    return;
  end if;
  if v_limit < 1 or v_limit > 200
     or (p_after_occurred_at is null) <> (p_after_id is null)
     or (p_from is not null and p_to is not null and p_from > p_to)
     or (p_event_type is not null and pg_catalog.char_length(p_event_type) not between 1 and 128)
     or (p_entity_type is not null and pg_catalog.char_length(p_entity_type) not between 1 and 64) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz, null::text, null::text, null::uuid,
      null::text, null::uuid, null::jsonb;
    return;
  end if;

  perform pg_catalog.set_config('nech.principal_kind', 'audit-reader', true);
  return query
    select 'ok'::text, e.id, e.occurred_at, e.event_type, e.entity_type, e.entity_id, e.actor_kind,
           e.actor_participant_id, e.metadata
      from public.audit_events e
     where e.workspace_id = private.current_workspace_id()
       and (p_event_type is null or e.event_type = p_event_type)
       and (p_entity_type is null or e.entity_type = p_entity_type)
       and (p_entity_id is null or e.entity_id = p_entity_id)
       and (p_actor_participant_id is null or e.actor_participant_id = p_actor_participant_id)
       and (p_conversation_id is null
            or e.metadata ->> 'conversation_id' = p_conversation_id::text
            or (e.entity_type in ('conversation', 'channel') and e.entity_id = p_conversation_id))
       and (p_from is null or e.occurred_at >= p_from)
       and (p_to is null or e.occurred_at < p_to)
       and (p_after_occurred_at is null or (e.occurred_at, e.id) < (p_after_occurred_at, p_after_id))
     order by e.occurred_at desc, e.id desc
     limit v_limit;
  perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prev, ''), true);
end;
$$;

create or replace function private.get_audit_event_in_tx(p_audit_event_id uuid)
returns table (
  outcome text,
  audit_event_id uuid,
  occurred_at timestamptz,
  event_type text,
  entity_type text,
  entity_id uuid,
  actor_kind text,
  actor_participant_id uuid,
  metadata jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_prev text := pg_catalog.current_setting('nech.principal_kind', true);
  v_found boolean;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::timestamptz, null::text, null::text, null::uuid,
      null::text, null::uuid, null::jsonb;
    return;
  end if;
  if p_audit_event_id is null then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz, null::text, null::text, null::uuid,
      null::text, null::uuid, null::jsonb;
    return;
  end if;

  perform pg_catalog.set_config('nech.principal_kind', 'audit-reader', true);
  return query
    select 'ok'::text, e.id, e.occurred_at, e.event_type, e.entity_type, e.entity_id, e.actor_kind,
           e.actor_participant_id, e.metadata
      from public.audit_events e
     where e.workspace_id = private.current_workspace_id()
       and e.id = p_audit_event_id;
  get diagnostics v_found = row_count;
  perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prev, ''), true);
  if not v_found then
    return query select 'not_found'::text, null::uuid, null::timestamptz, null::text, null::text, null::uuid,
      null::text, null::uuid, null::jsonb;
  end if;
end;
$$;

create or replace function private.get_compliance_settings_in_tx()
returns table (
  outcome text,
  plan text,
  revoked_blob_retention_days integer,
  deleted_message_retention_days integer,
  ai_usage_retention_days integer,
  audit_retention_days integer,
  bounds jsonb,
  deletion_scheduled_at timestamptz,
  deletion_due_at timestamptz,
  viewer_is_owner boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_eff record;
  v_b record;
  v_w public.workspaces%rowtype;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::text, null::integer, null::integer, null::integer, null::integer,
      null::jsonb, null::timestamptz, null::timestamptz, null::boolean;
    return;
  end if;
  select * into v_eff from private.effective_retention(v_ws);
  select * into v_b from private.retention_bounds(v_eff.plan);
  select * into v_w from public.workspaces w where w.id = v_ws;
  return query select 'ok'::text, v_eff.plan, v_eff.revoked_blob_days, v_eff.deleted_message_days, v_eff.ai_usage_days,
    v_eff.audit_days,
    pg_catalog.jsonb_build_object(
      'revokedBlobRetentionDays', pg_catalog.jsonb_build_object('min', v_b.blob_min, 'max', v_b.blob_max),
      'deletedMessageRetentionDays', pg_catalog.jsonb_build_object('min', v_b.message_min, 'max', v_b.message_max),
      'aiUsageRetentionDays', pg_catalog.jsonb_build_object('min', v_b.ai_min, 'max', v_b.ai_max),
      'auditRetentionDays', pg_catalog.jsonb_build_object('min', v_b.audit_min, 'max', v_b.audit_max)
    ),
    v_w.deletion_scheduled_at, v_w.deletion_due_at, private.is_workspace_owner();
end;
$$;

create or replace function private.update_retention_settings_in_tx(
  p_revoked_blob_days integer,
  p_deleted_message_days integer,
  p_ai_usage_days integer,
  p_audit_days integer
)
returns table (
  outcome text,
  plan text,
  revoked_blob_retention_days integer,
  deleted_message_retention_days integer,
  ai_usage_retention_days integer,
  audit_retention_days integer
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
  v_eff record;
  v_b record;
  v_blob integer;
  v_msg integer;
  v_ai integer;
  v_audit integer;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::text, null::integer, null::integer, null::integer, null::integer;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
  select * into v_eff from private.effective_retention(v_ws);
  select * into v_b from private.retention_bounds(v_eff.plan);
  v_blob := coalesce(p_revoked_blob_days, v_eff.revoked_blob_days);
  v_msg := coalesce(p_deleted_message_days, v_eff.deleted_message_days);
  v_ai := coalesce(p_ai_usage_days, v_eff.ai_usage_days);
  v_audit := coalesce(p_audit_days, v_eff.audit_days);
  if v_blob not between v_b.blob_min and v_b.blob_max
     or v_msg not between v_b.message_min and v_b.message_max
     or v_ai not between v_b.ai_min and v_b.ai_max
     or v_audit not between v_b.audit_min and v_b.audit_max then
    return query select 'out_of_bounds'::text, v_eff.plan, v_eff.revoked_blob_days, v_eff.deleted_message_days,
      v_eff.ai_usage_days, v_eff.audit_days;
    return;
  end if;
  insert into public.workspace_retention_settings as r (
    workspace_id, revoked_blob_retention_days, deleted_message_retention_days, ai_usage_retention_days,
    audit_retention_days, updated_by_participant_id, updated_at
  ) values (v_ws, v_blob, v_msg, v_ai, v_audit, v_actor, pg_catalog.clock_timestamp())
  on conflict (workspace_id) do update set
    revoked_blob_retention_days = excluded.revoked_blob_retention_days,
    deleted_message_retention_days = excluded.deleted_message_retention_days,
    ai_usage_retention_days = excluded.ai_usage_retention_days,
    audit_retention_days = excluded.audit_retention_days,
    updated_by_participant_id = excluded.updated_by_participant_id,
    updated_at = excluded.updated_at;
  perform private.record_compliance_audit(v_ws, v_actor, 'workspace.retention_updated', 'workspace', v_ws,
    pg_catalog.jsonb_build_object('revoked_blob_retention_days', v_blob, 'deleted_message_retention_days', v_msg,
      'ai_usage_retention_days', v_ai, 'audit_retention_days', v_audit));
  return query select 'updated'::text, v_eff.plan, v_blob, v_msg, v_ai, v_audit;
end;
$$;

create or replace function private.redact_correlated_message_in_tx(p_message_id uuid, p_reason_code text)
returns table (
  outcome text,
  message_id uuid,
  kind text,
  entity_type text,
  entity_id uuid,
  redacted_message_count integer,
  redacted_at timestamptz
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
  v_msg public.messages%rowtype;
  v_entity_type text;
  v_entity_id uuid;
  v_ids uuid[];
  v_now timestamptz;
  v_count integer;
  v_placeholder constant text := '[redacted]';
  v_block constant jsonb := '{"type": "redacted", "reason": "correlated_redaction"}'::jsonb;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if p_message_id is null
     or p_reason_code is null
     or p_reason_code not in ('personal_data', 'confidential', 'legal_request', 'other') then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if v_msg.kind = 'message' then
    return query select 'not_correlated'::text, v_msg.id, v_msg.kind, null::text, null::uuid, 0, null::timestamptz;
    return;
  end if;

  v_entity_type := case
    when v_msg.kind in ('request', 'response', 'event') then 'request'
    when v_msg.kind = 'handoff' then 'handoff'
    when v_msg.kind in ('knowledge_request', 'knowledge_response') then 'knowledge_request'
    else 'approval'
  end;
  v_entity_id := coalesce(v_msg.request_id, v_msg.handoff_id, v_msg.knowledge_request_id, v_msg.approval_id);

  if v_entity_type = 'approval' then
    perform 1 from public.approvals a where a.workspace_id = v_ws and a.id = v_entity_id for no key update;
  elsif v_entity_type = 'request' then
    perform 1 from public.requests r where r.workspace_id = v_ws and r.id = v_entity_id for no key update;
  elsif v_entity_type = 'knowledge_request' then
    perform 1 from public.knowledge_requests k where k.workspace_id = v_ws and k.id = v_entity_id for no key update;
  else
    perform 1
      from public.artefacts a
     where a.workspace_id = v_ws
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null)
     order by a.id
       for no key update;
    perform 1 from public.handoffs h where h.workspace_id = v_ws and h.id = v_entity_id for no key update;
    perform 1
      from public.handoff_exports x
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting')
     order by x.id
       for no key update;
  end if;

  select pg_catalog.array_agg(m.id order by m.id) into v_ids
    from (
      select m2.id
        from public.messages m2
       where m2.workspace_id = v_ws
         and m2.kind <> 'message'
         and m2.redacted_at is null
         and (
           (v_entity_type = 'request' and m2.request_id = v_entity_id)
           or (v_entity_type = 'handoff' and m2.handoff_id = v_entity_id)
           or (v_entity_type = 'knowledge_request' and m2.knowledge_request_id = v_entity_id)
           or (v_entity_type = 'approval' and m2.approval_id = v_entity_id)
         )
       order by m2.id
         for no key update
    ) m;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  if v_msg.redacted_at is not null then
    return query select 'already_redacted'::text, v_msg.id, v_msg.kind, v_entity_type, v_entity_id, 0, v_msg.redacted_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  perform private.begin_compliance_op('redact', v_ws);

  if v_entity_type = 'request' then
    update public.requests r set title = v_placeholder, body = v_placeholder, input = '{}'::jsonb, updated_at = v_now
     where r.workspace_id = v_ws and r.id = v_entity_id;
    update public.request_responses rr set text = v_placeholder, data = '{}'::jsonb
     where rr.workspace_id = v_ws and rr.request_id = v_entity_id;
    update public.request_transitions rt set note = null
     where rt.workspace_id = v_ws and rt.request_id = v_entity_id and rt.note is not null;
  elsif v_entity_type = 'handoff' then
    update public.handoffs h
       set title = v_placeholder, objective = v_placeholder, summary = v_placeholder, expected_result = v_placeholder,
           decisions = '[]'::jsonb, constraints = '[]'::jsonb, open_questions = '[]'::jsonb, citations = '[]'::jsonb,
           result_summary = case when h.result_summary is null then null else v_placeholder end, updated_at = v_now
     where h.workspace_id = v_ws and h.id = v_entity_id;
    update public.handoff_items hi set note = null
     where hi.workspace_id = v_ws and hi.handoff_id = v_entity_id and hi.note is not null;
    update public.handoff_transitions ht set note = null
     where ht.workspace_id = v_ws and ht.handoff_id = v_entity_id and ht.note is not null;
    update public.handoff_memories hm set note = null
     where hm.workspace_id = v_ws and hm.handoff_id = v_entity_id and hm.note is not null;
    update public.artefacts a
       set revoked_at = v_now, revoked_by_participant_id = v_actor, revoke_reason = 'correlated redaction', updated_at = v_now
     where a.workspace_id = v_ws
       and a.revoked_at is null
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null);
    update public.handoff_exports x
       set status = 'failed',
           error_reason = 'handoff_redacted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting');
  elsif v_entity_type = 'knowledge_request' then
    update public.knowledge_requests k set question = v_placeholder, purpose = v_placeholder, updated_at = v_now
     where k.workspace_id = v_ws and k.id = v_entity_id;
    update public.knowledge_responses kr
       set answer = case when kr.answer is null then null else v_placeholder end, note = null,
           sources = '[]'::jsonb, uncertainties = '{}'::text[]
     where kr.workspace_id = v_ws and kr.knowledge_request_id = v_entity_id;
  else
    update public.approvals a
       set parameters = '{}'::jsonb, reason = v_placeholder, consequences = v_placeholder, updated_at = v_now
     where a.workspace_id = v_ws and a.id = v_entity_id;
    update public.approval_decisions d set note = null
     where d.workspace_id = v_ws and d.approval_id = v_entity_id and d.note is not null;
  end if;

  update public.messages m
     set blocks = case
           when m.kind in ('approval_request', 'approval_response') then pg_catalog.jsonb_build_array(v_block)
           else pg_catalog.jsonb_build_array(v_block, m.blocks -> 1)
         end,
         redacted_at = v_now,
         redacted_by_participant_id = v_actor
   where m.workspace_id = v_ws and m.id = any (v_ids);
  get diagnostics v_count = row_count;

  delete from public.message_mentions mm where mm.workspace_id = v_ws and mm.message_id = any (v_ids);
  delete from private.message_artefact_refs r where r.workspace_id = v_ws and r.message_id = any (v_ids);
  update public.adapter_deliveries ad set frozen_email_body = null
   where ad.workspace_id = v_ws and ad.message_id = any (v_ids) and ad.frozen_email_body is not null;

  perform private.end_compliance_op('redact', v_ws);
  perform private.record_compliance_audit(v_ws, v_actor, 'message.correlated_redacted', 'message', p_message_id,
    pg_catalog.jsonb_build_object('conversation_id', v_msg.conversation_id, 'kind', v_msg.kind,
      'entity_type', v_entity_type, 'entity_id', v_entity_id, 'reason_code', p_reason_code,
      'message_count', v_count));
  return query select 'redacted'::text, p_message_id, v_msg.kind, v_entity_type, v_entity_id, v_count, v_now;
end;
$$;

create or replace function private.request_workspace_deletion_in_tx()
returns table (outcome text, deletion_scheduled_at timestamptz, deletion_due_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_w public.workspaces%rowtype;
  v_now timestamptz;
begin
  if not private.is_compliance_admin() or not private.is_workspace_owner() then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  select * into v_w from public.workspaces w where w.id = v_ws for no key update;
  if v_w.deletion_scheduled_at is not null then
    return query select 'already_scheduled'::text, v_w.deletion_scheduled_at, v_w.deletion_due_at;
    return;
  end if;
  v_now := pg_catalog.clock_timestamp();
  update public.workspaces w
     set deletion_scheduled_at = v_now,
         deletion_due_at = v_now + interval '7 days',
         deletion_requested_by_participant_id = v_actor
   where w.id = v_ws;
  perform private.record_compliance_audit(v_ws, v_actor, 'workspace.deletion_requested', 'workspace', v_ws,
    pg_catalog.jsonb_build_object('deletion_due_at', v_now + interval '7 days'));
  return query select 'scheduled'::text, v_now, v_now + interval '7 days';
end;
$$;

create or replace function private.cancel_workspace_deletion_in_tx()
returns table (outcome text, deletion_scheduled_at timestamptz, deletion_due_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_w public.workspaces%rowtype;
begin
  if not private.is_compliance_admin() or not private.is_workspace_owner() then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  select * into v_w from public.workspaces w where w.id = v_ws for no key update;
  if v_w.deletion_scheduled_at is null then
    return query select 'not_scheduled'::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at <= pg_catalog.clock_timestamp() then
    return query select 'too_late'::text, v_w.deletion_scheduled_at, v_w.deletion_due_at;
    return;
  end if;
  update public.workspaces w
     set deletion_scheduled_at = null,
         deletion_due_at = null,
         deletion_requested_by_participant_id = null
   where w.id = v_ws;
  perform private.record_compliance_audit(v_ws, v_actor, 'workspace.deletion_canceled', 'workspace', v_ws,
    pg_catalog.jsonb_build_object('deletion_due_at', v_w.deletion_due_at));
  return query select 'canceled'::text, null::timestamptz, null::timestamptz;
end;
$$;

create or replace function private.list_due_workspace_deletions_in_tx(p_limit integer)
returns table (workspace_id uuid, deletion_due_at timestamptz, storage_purged boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select w.id, w.deletion_due_at, w.deletion_storage_purged_at is not null
    from public.workspaces w
   where w.deletion_due_at is not null
     and w.deletion_due_at <= pg_catalog.clock_timestamp()
     and not exists (
       select 1
         from public.workspace_exports x
        where x.workspace_id = w.id
          and x.status = 'exporting'
          and x.lease_expires_at > pg_catalog.clock_timestamp()
     )
     and not exists (
       select 1
         from public.handoff_exports he
        where he.workspace_id = w.id
          and he.status = 'exporting'
          and he.lease_expires_at > pg_catalog.clock_timestamp()
     )
   order by w.deletion_due_at asc, w.id asc
   limit least(greatest(coalesce(p_limit, 10), 1), 100)
$$;

create or replace function private.mark_workspace_storage_purged_in_tx(p_workspace_id uuid)
returns table (outcome text, storage_purged_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_w public.workspaces%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select * into v_w from public.workspaces w where w.id = p_workspace_id for no key update;
  if not found then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  if v_w.deletion_due_at is null or v_w.deletion_due_at > v_now then
    return query select 'not_due'::text, null::timestamptz;
    return;
  end if;
  if v_w.deletion_storage_purged_at is not null then
    return query select 'already_marked'::text, v_w.deletion_storage_purged_at;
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
    return query select 'busy'::text, null::timestamptz;
    return;
  end if;
  update public.workspaces w set deletion_storage_purged_at = v_now where w.id = p_workspace_id;
  return query select 'marked'::text, v_now;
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
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes', 'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts', 'private.credentials',
    'public.connections', 'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'private.contact_rate_limits', 'public.contacts', 'public.invitations', 'public.workspace_exports',
    'public.workspace_retention_settings', 'public.conversations', 'public.participants'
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

create or replace function private.create_workspace_export_in_tx(p_idempotency_key text)
returns table (outcome text, export_id uuid, status text, created_at timestamptz, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_key text := pg_catalog.btrim(coalesce(p_idempotency_key, ''));
  v_x public.workspace_exports%rowtype;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  if pg_catalog.char_length(v_key) not between 1 and 256 then
    return query select 'invalid_input'::text, null::uuid, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  perform 1 from public.workspaces w where w.id = v_ws for no key update;
  select * into v_x from public.workspace_exports x
   where x.workspace_id = v_ws and x.requested_by_participant_id = v_actor and x.idempotency_key = v_key;
  if found then
    return query select 'replayed'::text, v_x.id, v_x.status, v_x.created_at, v_x.expires_at;
    return;
  end if;
  if exists (select 1 from public.workspaces w where w.id = v_ws and w.deletion_due_at <= pg_catalog.clock_timestamp()) then
    return query select 'deletion_due'::text, null::uuid, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  if exists (select 1 from public.workspace_exports x where x.workspace_id = v_ws and x.status in ('pending', 'exporting')) then
    return query select 'busy'::text, null::uuid, null::text, null::timestamptz, null::timestamptz;
    return;
  end if;
  insert into public.workspace_exports (workspace_id, requested_by_participant_id, idempotency_key)
  values (v_ws, v_actor, v_key)
  returning * into v_x;
  perform private.record_compliance_audit(v_ws, v_actor, 'workspace.export_requested', 'workspace_export', v_x.id, '{}'::jsonb);
  return query select 'created'::text, v_x.id, v_x.status, v_x.created_at, v_x.expires_at;
end;
$$;

create or replace function private.list_workspace_exports_in_tx(p_export_id uuid, p_limit integer)
returns table (
  outcome text,
  export_id uuid,
  status text,
  requested_by_participant_id uuid,
  size_bytes bigint,
  sha256 text,
  binary_bytes bigint,
  binaries_truncated boolean,
  error_code text,
  created_at timestamptz,
  completed_at timestamptz,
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
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::uuid, null::bigint, null::text, null::bigint,
      null::boolean, null::text, null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;
  return query
    select 'ok'::text, x.id, x.status, x.requested_by_participant_id, x.size_bytes, x.sha256, x.binary_bytes,
           x.binaries_truncated, x.error_code, x.created_at, x.completed_at, x.expires_at
      from public.workspace_exports x
     where x.workspace_id = v_ws
       and (p_export_id is null or x.id = p_export_id)
     order by x.created_at desc, x.id desc
     limit least(greatest(coalesce(p_limit, 20), 1), 50);
end;
$$;

create or replace function private.claim_workspace_export_in_tx(p_lease_seconds integer)
returns table (
  outcome text,
  export_id uuid,
  workspace_id uuid,
  lease_token integer,
  requested_by_participant_id uuid,
  storage_bucket text,
  storage_object_key text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_cand record;
  v_w public.workspaces%rowtype;
  v_x public.workspace_exports%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  for v_cand in
    select x.id, x.workspace_id
      from public.workspace_exports x
     where x.status = 'pending' or (x.status = 'exporting' and x.lease_expires_at <= v_now)
     order by x.created_at asc, x.id asc
     limit 50
  loop
    select * into v_w from public.workspaces w where w.id = v_cand.workspace_id for share skip locked;
    if not found then
      continue;
    end if;
    select * into v_x
      from public.workspace_exports x
     where x.id = v_cand.id
       and (x.status = 'pending' or (x.status = 'exporting' and x.lease_expires_at <= v_now))
       for update skip locked;
    if not found then
      continue;
    end if;
    v_now := pg_catalog.clock_timestamp();
    if v_x.attempt >= 5
       or (v_w.deletion_due_at is not null and v_w.deletion_due_at <= v_now)
       or v_w.deletion_storage_purged_at is not null then
      update public.workspace_exports x
         set status = 'failed', lease_expires_at = null,
             error_code = case when v_x.attempt >= 5 then 'lease_exhausted' else 'deletion_due' end,
             updated_at = v_now
       where x.id = v_x.id;
      return query select 'failed'::text, v_x.id, v_x.workspace_id, null::integer, null::uuid, null::text, null::text;
      return;
    end if;
    update public.workspace_exports x
       set status = 'exporting', lease_token = x.lease_token + 1, attempt = x.attempt + 1,
           lease_expires_at = v_now + pg_catalog.make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 60), 3600)),
           started_at = coalesce(x.started_at, v_now), updated_at = v_now
     where x.id = v_x.id
    returning * into v_x;
    return query select 'claimed'::text, v_x.id, v_x.workspace_id, v_x.lease_token, v_x.requested_by_participant_id,
      'workspace-exports'::text,
      v_x.workspace_id::text || '/exports/' || v_x.id::text || '/' || v_x.lease_token::text || '.zip';
    return;
  end loop;
  return query select 'idle'::text, null::uuid, null::uuid, null::integer, null::uuid, null::text, null::text;
end;
$$;

create or replace function private.export_lease_live(p_export_id uuid, p_lease_token integer)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select x.workspace_id
    from public.workspace_exports x
    join public.workspaces w on w.id = x.workspace_id
   where x.id = p_export_id
     and x.status = 'exporting'
     and x.lease_token = p_lease_token
     and x.lease_expires_at > pg_catalog.clock_timestamp()
     and (w.deletion_due_at is null or w.deletion_due_at > pg_catalog.clock_timestamp())
     and w.deletion_storage_purged_at is null
$$;

create or replace function private.renew_workspace_export_lease_in_tx(
  p_export_id uuid,
  p_lease_token integer,
  p_lease_seconds integer
)
returns table (outcome text, lease_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid;
  v_w public.workspaces%rowtype;
  v_x public.workspace_exports%rowtype;
  v_now timestamptz;
  v_expires timestamptz;
begin
  if p_lease_token is null then
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;
  select x.workspace_id into v_ws from public.workspace_exports x where x.id = p_export_id;
  if not found then
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;
  select * into v_w from public.workspaces w where w.id = v_ws for share;
  if not found then
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;
  select * into v_x from public.workspace_exports x where x.id = p_export_id for update;
  v_now := pg_catalog.clock_timestamp();
  if not found
     or v_x.status <> 'exporting'
     or v_x.lease_token is distinct from p_lease_token
     or v_x.lease_expires_at <= v_now then
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;
  if (v_w.deletion_due_at is not null and v_w.deletion_due_at <= v_now) or v_w.deletion_storage_purged_at is not null then
    update public.workspace_exports x
       set status = 'failed', lease_expires_at = null, error_code = 'deletion_due', updated_at = v_now
     where x.id = p_export_id;
    perform private.record_compliance_audit(v_x.workspace_id, null, 'workspace.export_failed', 'workspace_export', p_export_id,
      pg_catalog.jsonb_build_object('error_code', 'deletion_due', 'lease_token', p_lease_token));
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;
  v_expires := v_now + pg_catalog.make_interval(secs => least(greatest(coalesce(p_lease_seconds, 600), 60), 3600));
  update public.workspace_exports x
     set lease_expires_at = v_expires, updated_at = v_now
   where x.id = p_export_id;
  return query select 'renewed'::text, v_expires;
end;
$$;

create or replace function private.read_workspace_export_rows_in_tx(
  p_export_id uuid,
  p_lease_token integer,
  p_entity text,
  p_after_key text,
  p_limit integer
)
returns table (outcome text, row_key text, row_json jsonb)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.export_lease_live(p_export_id, p_lease_token);
  v_requester uuid;
  v_table text;
  v_key text := 't.id::text';
  v_scope text := 't.workspace_id = $1';
begin
  if v_ws is null then
    return query select 'stale'::text, null::text, null::jsonb;
    return;
  end if;
  select x.requested_by_participant_id into v_requester from public.workspace_exports x where x.id = p_export_id;
  v_table := case p_entity
    when 'workspace' then 'public.workspaces'
    when 'participants' then 'public.participants'
    when 'conversations' then 'public.conversations'
    when 'channels' then 'public.channels'
    when 'conversation_members' then 'public.conversation_members'
    when 'channel_instruction_versions' then 'public.channel_instruction_versions'
    when 'messages' then 'public.messages'
    when 'message_revisions' then 'public.message_revisions'
    when 'message_mentions' then 'public.message_mentions'
    when 'requests' then 'public.requests'
    when 'request_responses' then 'public.request_responses'
    when 'request_transitions' then 'public.request_transitions'
    when 'handoffs' then 'public.handoffs'
    when 'handoff_items' then 'public.handoff_items'
    when 'handoff_transitions' then 'public.handoff_transitions'
    when 'handoff_memories' then 'public.handoff_memories'
    when 'knowledge_requests' then 'public.knowledge_requests'
    when 'knowledge_responses' then 'public.knowledge_responses'
    when 'memory_records' then 'public.memory_records'
    when 'memory_versions' then 'public.memory_versions'
    when 'memory_conflicts' then 'public.memory_conflicts'
    when 'approvals' then 'public.approvals'
    when 'approval_decisions' then 'public.approval_decisions'
    when 'policies' then 'public.policies'
    when 'artefacts' then 'public.artefacts'
    when 'artefact_versions' then 'public.artefact_versions'
    when 'contacts' then 'public.contacts'
    when 'invitations' then 'public.invitations'
    when 'connections' then 'public.connections'
    when 'adapters' then 'public.adapters'
    when 'adapter_bindings' then 'public.adapter_bindings'
    when 'audit_events' then 'public.audit_events'
    when 'billing_subscriptions' then 'public.billing_subscriptions'
    when 'workspace_retention_settings' then 'public.workspace_retention_settings'
    else null
  end;
  if v_table is null or coalesce(p_limit, 0) not between 1 and 1000 then
    return query select 'invalid_input'::text, null::text, null::jsonb;
    return;
  end if;
  if p_entity = 'workspace' then
    v_scope := 't.id = $1';
  elsif p_entity = 'channels' then
    v_key := 't.conversation_id::text';
  elsif p_entity = 'conversation_members' then
    v_key := 't.conversation_id::text || '':'' || t.participant_id::text';
  elsif p_entity = 'message_mentions' then
    v_key := 't.message_id::text || '':'' || t.mentioned_participant_id::text';
  elsif p_entity in ('billing_subscriptions', 'workspace_retention_settings') then
    v_key := 't.workspace_id::text';
  elsif p_entity = 'memory_versions' then
    v_key := 't.memory_id::text || '':'' || pg_catalog.lpad(t.version::text, 10, ''0'')';
    v_scope := v_scope || ' and exists (select 1 from public.memory_records r where r.workspace_id = t.workspace_id'
      || ' and r.id = t.memory_id and (r.scope <> ''personal'' or r.owner_participant_id = $4))';
  elsif p_entity = 'memory_records' then
    v_scope := v_scope || ' and (t.scope <> ''personal'' or t.owner_participant_id = $4)';
  elsif p_entity = 'memory_conflicts' then
    v_scope := v_scope || ' and exists (select 1 from public.memory_records r where r.workspace_id = t.workspace_id'
      || ' and r.id = t.memory_id and (r.scope <> ''personal'' or r.owner_participant_id = $4))';
  end if;
  return query execute pg_catalog.format(
    'select ''ok''::text, %s, private.export_redact(pg_catalog.to_jsonb(t)) from %s t where %s and %s > $2 order by 2 limit $3',
    v_key, v_table, v_scope, v_key
  ) using v_ws, coalesce(p_after_key, ''), p_limit, v_requester;
end;
$$;

create or replace function private.list_workspace_export_artefacts_in_tx(
  p_export_id uuid,
  p_lease_token integer,
  p_after_id uuid,
  p_limit integer
)
returns table (
  outcome text,
  artefact_version_id uuid,
  artefact_id uuid,
  filename text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  storage_bucket text,
  storage_object_key text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.export_lease_live(p_export_id, p_lease_token);
  v_requester uuid;
begin
  if v_ws is null then
    return query select 'stale'::text, null::uuid, null::uuid, null::text, null::text, null::bigint, null::text,
      null::text, null::text;
    return;
  end if;
  select x.requested_by_participant_id into v_requester from public.workspace_exports x where x.id = p_export_id;
  return query
    select 'ok'::text, av.id, av.artefact_id, av.filename, av.detected_mime_type, av.size_bytes, av.sha256,
           av.storage_bucket, av.storage_object_key
      from public.artefact_versions av
      join public.artefacts a on a.workspace_id = av.workspace_id and a.id = av.artefact_id
     where av.workspace_id = v_ws
       and av.scan_status = 'clean'
       and av.storage_deleted_at is null
       and av.revoked_at is null
       and a.revoked_at is null
       and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = v_requester)
       and (p_after_id is null or av.id > p_after_id)
     order by av.id
     limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

create or replace function private.complete_workspace_export_in_tx(
  p_export_id uuid,
  p_lease_token integer,
  p_size_bytes bigint,
  p_sha256 text,
  p_manifest_sha256 text,
  p_binary_bytes bigint,
  p_binaries_truncated boolean
)
returns table (outcome text, status text, expires_at timestamptz, storage_object_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid;
  v_w public.workspaces%rowtype;
  v_x public.workspace_exports%rowtype;
  v_now timestamptz;
  v_key text;
begin
  if p_lease_token is null then
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  select x.workspace_id into v_ws from public.workspace_exports x where x.id = p_export_id;
  if not found then
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  select * into v_w from public.workspaces w where w.id = v_ws for share;
  if not found then
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  select * into v_x from public.workspace_exports x where x.id = p_export_id for update;
  v_now := pg_catalog.clock_timestamp();
  if not found then
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  if v_x.status = 'ready' and v_x.lease_token = p_lease_token then
    return query select 'already_published'::text, 'ready'::text, v_x.expires_at, v_x.storage_object_key;
    return;
  end if;
  if v_x.status <> 'exporting' or v_x.lease_token is distinct from p_lease_token or v_x.lease_expires_at <= v_now then
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  if (v_w.deletion_due_at is not null and v_w.deletion_due_at <= v_now) or v_w.deletion_storage_purged_at is not null then
    update public.workspace_exports x
       set status = 'failed', lease_expires_at = null, error_code = 'deletion_due', updated_at = v_now
     where x.id = p_export_id;
    perform private.record_compliance_audit(v_x.workspace_id, null, 'workspace.export_failed', 'workspace_export', p_export_id,
      pg_catalog.jsonb_build_object('error_code', 'deletion_due', 'lease_token', p_lease_token));
    return query select 'stale'::text, null::text, null::timestamptz, null::text;
    return;
  end if;
  v_key := v_x.workspace_id::text || '/exports/' || v_x.id::text || '/' || p_lease_token::text || '.zip';
  update public.workspace_exports x
     set status = 'ready', lease_expires_at = null,
         storage_bucket = 'workspace-exports',
         storage_object_key = v_key,
         size_bytes = p_size_bytes, sha256 = p_sha256, manifest_sha256 = p_manifest_sha256,
         binary_bytes = p_binary_bytes, binaries_truncated = coalesce(p_binaries_truncated, false),
         completed_at = v_now, expires_at = v_now + interval '7 days', updated_at = v_now
   where x.id = p_export_id;
  perform private.record_compliance_audit(v_x.workspace_id, null, 'workspace.export_ready', 'workspace_export', p_export_id,
    pg_catalog.jsonb_build_object('size_bytes', p_size_bytes, 'binary_bytes', p_binary_bytes,
      'binaries_truncated', coalesce(p_binaries_truncated, false), 'lease_token', p_lease_token));
  return query select 'ready'::text, 'ready'::text, v_now + interval '7 days', v_key;
end;
$$;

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
     or p_error_code not in ('archive_too_large', 'storage_unavailable', 'lease_exhausted', 'deletion_due', 'internal_error') then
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

create or replace function private.list_expired_workspace_exports_in_tx(p_limit integer)
returns table (export_id uuid, workspace_id uuid, status text, storage_bucket text, storage_prefix text)
language sql
stable
security definer
set search_path = ''
as $$
  select q.id, q.workspace_id, q.status, 'workspace-exports'::text,
         q.workspace_id::text || '/exports/' || q.id::text || '/'
    from (
      (select x.id, x.workspace_id, x.status, x.expires_at as due_at
         from public.workspace_exports x
        where x.status = 'ready'
          and x.expires_at <= pg_catalog.clock_timestamp()
        order by x.expires_at asc, x.id asc
        limit least(greatest(coalesce(p_limit, 50), 1), 200))
      union all
      (select x.id, x.workspace_id, x.status, x.updated_at as due_at
         from public.workspace_exports x
        where x.status = 'failed'
          and x.blob_deleted_at is null
        order by x.updated_at asc, x.id asc
        limit least(greatest(coalesce(p_limit, 50), 1), 200))
    ) q
   order by q.due_at asc, q.id asc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

create or replace function private.mark_workspace_export_expired_in_tx(p_export_id uuid)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_x public.workspace_exports%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select * into v_x from public.workspace_exports x where x.id = p_export_id for update skip locked;
  if not found then
    return query select 'busy'::text;
    return;
  end if;
  if v_x.status = 'expired' or (v_x.status = 'failed' and v_x.blob_deleted_at is not null) then
    return query select 'already_expired'::text;
    return;
  end if;
  if v_x.status = 'failed' then
    update public.workspace_exports x set blob_deleted_at = v_now, updated_at = v_now where x.id = p_export_id;
    return query select 'swept'::text;
    return;
  end if;
  if v_x.status <> 'ready' or v_x.expires_at > v_now then
    return query select 'not_due'::text;
    return;
  end if;
  update public.workspace_exports x set status = 'expired', blob_deleted_at = v_now, updated_at = v_now
   where x.id = p_export_id;
  perform private.record_compliance_audit(v_x.workspace_id, null, 'workspace.export_expired', 'workspace_export',
    p_export_id, '{}'::jsonb);
  return query select 'expired'::text;
end;
$$;

create or replace function private.resolve_workspace_export_download_in_tx(p_export_id uuid)
returns table (
  outcome text,
  storage_bucket text,
  storage_object_key text,
  size_bytes bigint,
  sha256 text,
  filename text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_x public.workspace_exports%rowtype;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::text, null::text, null::bigint, null::text, null::text;
    return;
  end if;
  select * into v_x from public.workspace_exports x where x.workspace_id = v_ws and x.id = p_export_id;
  if not found then
    return query select 'not_found'::text, null::text, null::text, null::bigint, null::text, null::text;
    return;
  end if;
  if v_x.requested_by_participant_id is distinct from private.current_participant_id() then
    return query select 'forbidden'::text, null::text, null::text, null::bigint, null::text, null::text;
    return;
  end if;
  if v_x.status = 'expired' or (v_x.status = 'ready' and v_x.expires_at <= pg_catalog.clock_timestamp()) then
    return query select 'expired'::text, null::text, null::text, null::bigint, null::text, null::text;
    return;
  end if;
  if v_x.status <> 'ready' then
    return query select 'not_ready'::text, null::text, null::text, null::bigint, null::text, null::text;
    return;
  end if;
  perform private.record_compliance_audit(v_ws, private.current_participant_id(), 'workspace.export_downloaded',
    'workspace_export', v_x.id, pg_catalog.jsonb_build_object('sha256', v_x.sha256));
  return query select 'ready'::text, v_x.storage_bucket, v_x.storage_object_key, v_x.size_bytes, v_x.sha256,
    'nech-workspace-export-' || v_x.id::text || '.zip';
end;
$$;

create or replace function private.list_due_retention_work_in_tx(p_limit integer)
returns table (work_kind text, workspace_id uuid, target_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_min_day_cutoff timestamptz := v_now - interval '1 day';
  v_month_start timestamptz := pg_catalog.date_trunc('month', v_now at time zone 'UTC') at time zone 'UTC';
  v_min_ai_cutoff timestamptz := least(v_now - interval '30 days', v_month_start);
  v_blob_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  return query
    with blob_candidates as (
      select av.workspace_id, av.id, av.purge_claimed_at, av.revoked_at as ver_revoked_at, a.revoked_at as art_revoked_at
        from public.artefact_versions av
        join public.artefacts a on a.workspace_id = av.workspace_id and a.id = av.artefact_id
       where av.scan_status = 'clean'
         and av.storage_deleted_at is null
         and av.purge_claimed_at is not null
      union
      select av.workspace_id, av.id, av.purge_claimed_at, av.revoked_at as ver_revoked_at, a.revoked_at as art_revoked_at
        from public.artefact_versions av
        join public.artefacts a on a.workspace_id = av.workspace_id and a.id = av.artefact_id
       where av.scan_status = 'clean'
         and av.storage_deleted_at is null
         and av.revoked_at is not null
         and av.revoked_at <= v_min_day_cutoff
      union
      select av.workspace_id, av.id, av.purge_claimed_at, av.revoked_at as ver_revoked_at, a.revoked_at as art_revoked_at
        from public.artefacts a
        join public.artefact_versions av
          on av.workspace_id = a.workspace_id
         and av.artefact_id = a.id
         and av.scan_status = 'clean'
         and av.storage_deleted_at is null
       where a.revoked_at is not null
         and a.revoked_at <= v_min_day_cutoff
    ),
    blob_due as (
      select 'blob'::text as work_kind, bc.workspace_id, bc.id as target_id
        from blob_candidates bc
        left join public.billing_subscriptions bs on bs.workspace_id = bc.workspace_id
        left join public.workspace_retention_settings rs on rs.workspace_id = bc.workspace_id
       where bc.purge_claimed_at is not null
          or least(bc.ver_revoked_at, bc.art_revoked_at) <= v_now - pg_catalog.make_interval(
               days => least(
                 greatest(
                   coalesce(rs.revoked_blob_retention_days, 30),
                   case when coalesce(bs.plan, 'beta') in ('team', 'business') then 1 else 7 end
                 ),
                 case when coalesce(bs.plan, 'beta') in ('team', 'business') then 365 else 90 end
               )
             )
       order by bc.workspace_id, bc.id
       limit v_blob_limit
    ),
    msg_workspaces as (
      select m.workspace_id, min(m.deleted_at) as oldest_deleted_at
        from public.messages m
       where m.deleted_at is not null
         and m.metadata_purged_at is null
         and m.deleted_at <= v_min_day_cutoff
       group by m.workspace_id
    ),
    msg_due as (
      select 'messages'::text as work_kind, mw.workspace_id, null::uuid as target_id
        from msg_workspaces mw
        left join public.billing_subscriptions bs on bs.workspace_id = mw.workspace_id
        left join public.workspace_retention_settings rs on rs.workspace_id = mw.workspace_id
       where mw.oldest_deleted_at <= v_now - pg_catalog.make_interval(
               days => least(
                 greatest(
                   coalesce(rs.deleted_message_retention_days, 30),
                   case when coalesce(bs.plan, 'beta') in ('team', 'business') then 1 else 7 end
                 ),
                 case when coalesce(bs.plan, 'beta') in ('team', 'business') then 365 else 90 end
               )
             )
       order by mw.workspace_id
       limit 100
    ),
    ai_workspaces as (
      select u.workspace_id, min(u.created_at) as oldest_created_at
        from private.ai_usage_events u
       where u.created_at < v_min_ai_cutoff
       group by u.workspace_id
    ),
    ai_due as (
      select 'ai_usage'::text as work_kind, aw.workspace_id, null::uuid as target_id
        from ai_workspaces aw
        left join public.billing_subscriptions bs on bs.workspace_id = aw.workspace_id
        left join public.workspace_retention_settings rs on rs.workspace_id = aw.workspace_id
       where aw.oldest_created_at < least(
               v_now - pg_catalog.make_interval(
                 days => least(
                   greatest(coalesce(rs.ai_usage_retention_days, 90), 30),
                   case when coalesce(bs.plan, 'beta') in ('team', 'business') then 365 else 90 end
                 )
               ),
               v_month_start
             )
       order by aw.workspace_id
       limit 100
    )
    select bd.work_kind, bd.workspace_id, bd.target_id from blob_due bd
    union all
    select md.work_kind, md.workspace_id, md.target_id from msg_due md
    union all
    select ad.work_kind, ad.workspace_id, ad.target_id from ai_due ad;
end;
$$;

create or replace function private.claim_retained_blob_purge_in_tx(p_artefact_version_id uuid)
returns table (outcome text, storage_bucket text, storage_object_key text, purge_claimed_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid;
  v_ver public.artefact_versions%rowtype;
  v_revoked timestamptz;
  v_days integer;
  v_now timestamptz;
begin
  select av.workspace_id into v_ws from public.artefact_versions av where av.id = p_artefact_version_id;
  if not found then
    return query select 'not_found'::text, null::text, null::text, null::timestamptz;
    return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(9170, pg_catalog.hashtext(v_ws::text));
  select av.* into v_ver from public.artefact_versions av where av.id = p_artefact_version_id for no key update skip locked;
  if not found then
    return query select 'busy'::text, null::text, null::text, null::timestamptz;
    return;
  end if;
  if v_ver.storage_deleted_at is not null then
    return query select 'already_deleted'::text, null::text, null::text, null::timestamptz;
    return;
  end if;
  if v_ver.purge_claimed_at is not null then
    return query select 'claimed'::text, v_ver.storage_bucket, v_ver.storage_object_key, v_ver.purge_claimed_at;
    return;
  end if;
  v_now := pg_catalog.clock_timestamp();
  select least(v_ver.revoked_at, a.revoked_at) into v_revoked
    from public.artefacts a where a.workspace_id = v_ver.workspace_id and a.id = v_ver.artefact_id;
  select e.revoked_blob_days into v_days from private.effective_retention(v_ver.workspace_id) e;
  if v_ver.scan_status <> 'clean' or v_revoked is null
     or v_revoked > v_now - pg_catalog.make_interval(days => v_days) then
    return query select 'not_due'::text, null::text, null::text, null::timestamptz;
    return;
  end if;
  update public.artefact_versions av set purge_claimed_at = v_now, updated_at = v_now where av.id = v_ver.id;
  return query select 'claimed'::text, v_ver.storage_bucket, v_ver.storage_object_key, v_now;
end;
$$;

create or replace function private.mark_retained_blob_purged_in_tx(p_artefact_version_id uuid)
returns table (outcome text, storage_deleted_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ver public.artefact_versions%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select av.* into v_ver from public.artefact_versions av where av.id = p_artefact_version_id for no key update skip locked;
  if not found then
    if exists (select 1 from public.artefact_versions av where av.id = p_artefact_version_id) then
      return query select 'busy'::text, null::timestamptz;
      return;
    end if;
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;
  if v_ver.storage_deleted_at is not null then
    return query select 'already_deleted'::text, v_ver.storage_deleted_at;
    return;
  end if;
  if v_ver.purge_claimed_at is null then
    return query select 'not_claimed'::text, null::timestamptz;
    return;
  end if;
  update public.artefact_versions av set storage_deleted_at = v_now, updated_at = v_now
   where av.id = v_ver.id;
  return query select 'marked'::text, v_now;
end;
$$;

create or replace function private.purge_deleted_message_metadata_in_tx(p_workspace_id uuid, p_limit integer)
returns table (outcome text, purged_messages integer, purged_revisions integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_days integer;
  v_ids uuid[];
  v_msgs integer := 0;
  v_revs integer := 0;
begin
  select e.deleted_message_days into v_days from private.effective_retention(p_workspace_id) e;
  select pg_catalog.array_agg(q.id order by q.id) into v_ids
    from (
      select m.id
        from public.messages m
       where m.workspace_id = p_workspace_id
         and m.deleted_at is not null
         and m.metadata_purged_at is null
         and m.deleted_at <= pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_days)
       order by m.id
       limit least(greatest(coalesce(p_limit, 200), 1), 1000)
         for no key update skip locked
    ) q;
  if v_ids is null then
    return query select 'idle'::text, 0, 0;
    return;
  end if;
  perform private.begin_compliance_op('purge', p_workspace_id);
  delete from public.message_revisions r where r.workspace_id = p_workspace_id and r.message_id = any (v_ids);
  get diagnostics v_revs = row_count;
  update public.adapter_deliveries ad set frozen_email_body = null
   where ad.workspace_id = p_workspace_id and ad.message_id = any (v_ids) and ad.frozen_email_body is not null;
  update public.messages m
     set idempotency_key = 'purged:' || m.id::text,
         payload_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('purged:' || m.id::text, 'UTF8')), 'hex'),
         metadata_purged_at = pg_catalog.clock_timestamp()
   where m.workspace_id = p_workspace_id and m.id = any (v_ids);
  get diagnostics v_msgs = row_count;
  perform private.end_compliance_op('purge', p_workspace_id);
  perform private.record_compliance_audit(p_workspace_id, null, 'retention.messages_purged', 'workspace', p_workspace_id,
    pg_catalog.jsonb_build_object('message_count', v_msgs, 'revision_count', v_revs, 'retention_days', v_days));
  return query select 'purged'::text, v_msgs, v_revs;
end;
$$;

create or replace function private.purge_ai_usage_events_in_tx(p_workspace_id uuid, p_limit integer)
returns table (outcome text, purged_rows integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_days integer;
  v_cutoff timestamptz;
  v_rows integer := 0;
begin
  select e.ai_usage_days into v_days from private.effective_retention(p_workspace_id) e;
  v_cutoff := least(
    pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_days),
    pg_catalog.date_trunc('month', pg_catalog.clock_timestamp() at time zone 'UTC') at time zone 'UTC'
  );
  perform private.begin_compliance_op('purge', p_workspace_id);
  delete from private.ai_usage_events u
   where u.id in (
     select e.id
       from private.ai_usage_events e
      where e.workspace_id = p_workspace_id
        and e.created_at < v_cutoff
        and not exists (
          select 1 from private.ai_usage_events r
           where r.workspace_id = e.workspace_id
             and r.actor_participant_id = e.actor_participant_id
             and r.receipt_event_id = e.id
        )
      order by e.created_at, e.id
      limit least(greatest(coalesce(p_limit, 500), 1), 5000)
   );
  get diagnostics v_rows = row_count;
  perform private.end_compliance_op('purge', p_workspace_id);
  if v_rows > 0 then
    perform private.record_compliance_audit(p_workspace_id, null, 'retention.ai_usage_purged', 'workspace', p_workspace_id,
      pg_catalog.jsonb_build_object('row_count', v_rows, 'retention_days', v_days, 'cutoff', v_cutoff));
  end if;
  return query select case when v_rows > 0 then 'purged' else 'idle' end, v_rows;
end;
$$;

create or replace function private.workspace_open_for_export_in_tx(
  p_workspace_id uuid,
  p_lock boolean
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_w public.workspaces%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_workspace_id is null then
    return false;
  end if;
  if coalesce(p_lock, false) then
    select * into v_w from public.workspaces w where w.id = p_workspace_id for share;
  else
    select * into v_w from public.workspaces w where w.id = p_workspace_id;
  end if;
  if not found then
    return false;
  end if;
  return (v_w.deletion_due_at is null or v_w.deletion_due_at > v_now)
    and v_w.deletion_storage_purged_at is null;
end;
$$;

create or replace function private.handoff_redacted_in_tx(
  p_workspace_id uuid,
  p_handoff_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_workspace_id is null or p_handoff_id is null then
    return false;
  end if;
  return exists (
    select 1
      from public.messages m
     where m.workspace_id = p_workspace_id
       and m.handoff_id = p_handoff_id
       and m.redacted_at is not null
  );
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
       and private.workspace_open_for_export_in_tx(he.workspace_id, false)
       and not private.handoff_redacted_in_tx(he.workspace_id, he.handoff_id)
     order by he.id asc
     limit v_limit;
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
  v_ws_open boolean;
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

  v_ws_open := private.workspace_open_for_export_in_tx(v_workspace_id, true);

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

  if v_exp.status = 'exporting' and v_exp.lease_expires_at > v_now then
    return query select 'busy'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  if not v_ws_open then
    update public.handoff_exports he
       set status = 'failed',
           error_reason = 'workspace_deletion_due',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id;

    return query select 'already_terminal'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  if private.handoff_redacted_in_tx(v_workspace_id, v_exp.handoff_id) then
    update public.handoff_exports he
       set status = 'failed',
           error_reason = 'handoff_redacted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id;

    return query select 'already_terminal'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
    return;
  end if;

  if v_exp.status = 'pending' and v_exp.next_attempt_at > v_now then
    return query select 'not_due'::text, v_exp.id, v_exp.handoff_id, v_exp.conversation_id, v_exp.requested_by_participant_id, null::uuid, v_exp.attempt;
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
  p_used_source_conversation_ids uuid[] default null,
  p_visible_memory_item_ids uuid[] default null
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
  v_ws_open boolean;
  v_peek record;
  v_exp public.handoff_exports%rowtype;
  v_auth record;
  v_auth2 record;
  v_requester record;
  v_contact_scopes text[] := null;
  v_live_can_read_messages boolean := false;
  v_live_can_read_artefacts boolean := false;
  v_live_can_read_memories boolean := false;
  v_check_source_conv_ids uuid[] := '{}'::uuid[];
  v_pin_ids uuid[] := '{}'::uuid[];
  v_pin_conv_ids uuid[] := '{}'::uuid[];
  v_pin_count integer := 0;
  v_worker_visible_ids uuid[] := '{}'::uuid[];
  v_visible_ids uuid[] := '{}'::uuid[];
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
     )
     or (
       p_visible_memory_item_ids is not null
       and (
         coalesce(pg_catalog.array_length(p_visible_memory_item_ids, 1), 0) > 20
         or exists (
           select 1
             from pg_catalog.unnest(p_visible_memory_item_ids) as vid
            where vid is null
         )
       )
     ) then
    return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    if p_used_source_conversation_ids is null
       or p_artefact_id is null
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

    if p_visible_memory_item_ids is not null then
      select coalesce(pg_catalog.array_agg(d.vid order by d.vid::text asc), '{}'::uuid[])
        into v_worker_visible_ids
        from (
          select distinct vid
            from pg_catalog.unnest(p_visible_memory_item_ids) as vid
           where vid is not null
        ) as d;

      if pg_catalog.cardinality(v_worker_visible_ids) <> coalesce(pg_catalog.array_length(p_visible_memory_item_ids, 1), 0) then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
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
    select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
      into v_check_source_conv_ids
      from pg_catalog.unnest(p_used_source_conversation_ids) as cid;

    select
      coalesce(pg_catalog.array_agg(hm.id order by hm.id::text asc), '{}'::uuid[]),
      coalesce(
        pg_catalog.array_agg(distinct hm.memory_anchor_id)
          filter (where hm.memory_scope = 'conversation'),
        '{}'::uuid[]
      )
      into v_pin_ids, v_pin_conv_ids
      from public.handoff_memories hm
     where hm.workspace_id = v_workspace_id
       and hm.handoff_id = v_peek.handoff_id;

    v_pin_count := coalesce(pg_catalog.array_length(v_pin_ids, 1), 0);

    if v_pin_count = 0 then
      if pg_catalog.cardinality(v_worker_visible_ids) > 0 then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
    elsif p_visible_memory_item_ids is not null then
      if exists (
        select 1
          from pg_catalog.unnest(v_worker_visible_ids) as wid
         where not (wid = any(v_pin_ids))
      ) then
        return query select 'invalid_input'::text, null::text, null::integer, null::uuid, null::uuid;
        return;
      end if;
    end if;
  end if;

  select pg_catalog.array_agg(d.cid order by d.cid::text asc)
    into v_all_conv_ids
    from (
      select distinct cid
        from pg_catalog.unnest(array[v_peek.conversation_id] || v_check_source_conv_ids || v_pin_conv_ids) as cid
    ) as d;

  v_ws_open := private.workspace_open_for_export_in_tx(v_workspace_id, true);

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

  if not v_ws_open then
    update public.handoff_exports he
       set status = 'failed',
           error_reason = 'workspace_deletion_due',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
    return;
  end if;

  if private.handoff_redacted_in_tx(v_workspace_id, v_exp.handoff_id) then
    update public.handoff_exports he
       set status = 'failed',
           error_reason = 'handoff_redacted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where he.workspace_id = v_workspace_id
       and he.id = v_exp.id
    returning * into v_exp;

    return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
    return;
  end if;

  if p_result_status = 'ready' then
    select *
      into v_auth2
      from private.check_handoff_export_requester_auth_in_tx(
        v_workspace_id,
        v_exp.requested_by_participant_id,
        v_exp.requested_by_credential_id,
        v_exp.requested_by_connection_id,
        false
      );

    if not coalesce(v_auth2.is_active, false)
       or not coalesce(v_auth2.can_read_handoffs, false)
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
         and ct.status = 'active' and ct.revoked_at is null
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
      and coalesce(v_auth2.can_read_messages, false)
      and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
    v_live_can_read_artefacts := v_exp.requester_can_read_artefacts
      and coalesce(v_auth2.can_read_artefacts, false)
      and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));
    v_live_can_read_memories := v_exp.requester_can_read_memories
      and coalesce(v_auth2.can_read_memories, false)
      and v_requester.kind <> 'external_contact'
      and v_requester.revoked_at is null;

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

    if v_pin_count > 0 then
      if p_visible_memory_item_ids is null then
        if v_exp.attempt < 5 then
          update public.handoff_exports he
             set status = 'pending',
                 error_reason = 'memory_pins_need_current_worker',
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
               error_reason = 'memory_pins_need_current_worker',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id
        returning * into v_exp;

        return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;

      if v_live_can_read_memories then
        select coalesce(pg_catalog.array_agg(hm.id order by hm.id::text asc), '{}'::uuid[])
          into v_visible_ids
          from public.handoff_memories hm
         where hm.workspace_id = v_workspace_id
           and hm.handoff_id = v_exp.handoff_id
           and (
             hm.memory_scope = 'workspace'
             or (
               hm.memory_scope = 'conversation'
               and exists (
                 select 1
                   from public.conversation_members cm
                  where cm.workspace_id = v_workspace_id
                    and cm.conversation_id = hm.memory_anchor_id
                    and cm.participant_id = v_exp.requested_by_participant_id
                    and cm.revoked_at is null
               )
             )
           );
      else
        v_visible_ids := '{}'::uuid[];
      end if;

      if exists (
        select 1
          from pg_catalog.unnest(v_worker_visible_ids) as wid
         where not (wid = any(v_visible_ids))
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

      if exists (
        select 1
          from pg_catalog.unnest(v_visible_ids) as vid
         where not (vid = any(v_worker_visible_ids))
      ) then
        if v_exp.attempt < 5 then
          update public.handoff_exports he
             set status = 'pending',
                 error_reason = 'memory_visibility_changed',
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
               error_reason = 'memory_visibility_changed',
               lease_token = null,
               lease_expires_at = null,
               completed_at = v_now,
               updated_at = v_now
         where he.workspace_id = v_workspace_id
           and he.id = v_exp.id
        returning * into v_exp;

        return query select 'committed'::text, v_exp.status, v_exp.attempt, null::uuid, null::uuid;
        return;
      end if;
    end if;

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
alter table public.workspace_retention_settings enable row level security;
alter table public.workspace_retention_settings force row level security;
alter table public.workspace_exports enable row level security;
alter table public.workspace_exports force row level security;
alter table private.compliance_operations enable row level security;
alter table private.compliance_operations force row level security;
alter table private.workspace_deletion_receipts enable row level security;
alter table private.workspace_deletion_receipts force row level security;

drop policy if exists workspace_retention_settings_compliance_writer on public.workspace_retention_settings;
create policy workspace_retention_settings_compliance_writer on public.workspace_retention_settings for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspace_exports_compliance_writer on public.workspace_exports;
create policy workspace_exports_compliance_writer on public.workspace_exports for all to nech_compliance_writer using (true) with check (true);
drop policy if exists compliance_operations_compliance_writer on private.compliance_operations;
create policy compliance_operations_compliance_writer on private.compliance_operations for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspace_deletion_receipts_compliance_writer on private.workspace_deletion_receipts;
create policy workspace_deletion_receipts_compliance_writer on private.workspace_deletion_receipts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspace_retention_settings_billing_writer on public.workspace_retention_settings;
create policy workspace_retention_settings_billing_writer on public.workspace_retention_settings for all to nech_billing_writer using (true) with check (true);

drop policy if exists adapter_credentials_compliance_writer on private.adapter_credentials;
create policy adapter_credentials_compliance_writer on private.adapter_credentials for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapter_delivery_attempts_compliance_writer on private.adapter_delivery_attempts;
create policy adapter_delivery_attempts_compliance_writer on private.adapter_delivery_attempts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapter_link_codes_compliance_writer on private.adapter_link_codes;
create policy adapter_link_codes_compliance_writer on private.adapter_link_codes for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapter_replays_compliance_writer on private.adapter_replays;
create policy adapter_replays_compliance_writer on private.adapter_replays for all to nech_compliance_writer using (true) with check (true);
drop policy if exists ai_usage_events_compliance_writer on private.ai_usage_events;
create policy ai_usage_events_compliance_writer on private.ai_usage_events for all to nech_compliance_writer using (true) with check (true);
drop policy if exists billing_retired_subscriptions_compliance_writer on private.billing_retired_subscriptions;
create policy billing_retired_subscriptions_compliance_writer on private.billing_retired_subscriptions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists billing_webhook_events_compliance_writer on private.billing_webhook_events;
create policy billing_webhook_events_compliance_writer on private.billing_webhook_events for all to nech_compliance_writer using (true) with check (true);
drop policy if exists connection_secrets_compliance_writer on private.connection_secrets;
create policy connection_secrets_compliance_writer on private.connection_secrets for all to nech_compliance_writer using (true) with check (true);
drop policy if exists contact_history_selections_compliance_writer on private.contact_history_selections;
create policy contact_history_selections_compliance_writer on private.contact_history_selections for all to nech_compliance_writer using (true) with check (true);
drop policy if exists contact_rate_limits_compliance_writer on private.contact_rate_limits;
create policy contact_rate_limits_compliance_writer on private.contact_rate_limits for all to nech_compliance_writer using (true) with check (true);
drop policy if exists credentials_compliance_writer on private.credentials;
create policy credentials_compliance_writer on private.credentials for all to nech_compliance_writer using (true) with check (true);
drop policy if exists delivery_attempts_compliance_writer on private.delivery_attempts;
create policy delivery_attempts_compliance_writer on private.delivery_attempts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists held_wakes_compliance_writer on private.held_wakes;
create policy held_wakes_compliance_writer on private.held_wakes for all to nech_compliance_writer using (true) with check (true);
drop policy if exists message_artefact_refs_compliance_writer on private.message_artefact_refs;
create policy message_artefact_refs_compliance_writer on private.message_artefact_refs for all to nech_compliance_writer using (true) with check (true);
drop policy if exists oauth_authorization_codes_compliance_writer on private.oauth_authorization_codes;
create policy oauth_authorization_codes_compliance_writer on private.oauth_authorization_codes for all to nech_compliance_writer using (true) with check (true);
drop policy if exists oauth_refresh_tokens_compliance_writer on private.oauth_refresh_tokens;
create policy oauth_refresh_tokens_compliance_writer on private.oauth_refresh_tokens for all to nech_compliance_writer using (true) with check (true);
drop policy if exists policy_buckets_compliance_writer on private.policy_buckets;
create policy policy_buckets_compliance_writer on private.policy_buckets for all to nech_compliance_writer using (true) with check (true);
drop policy if exists stream_tickets_compliance_writer on private.stream_tickets;
create policy stream_tickets_compliance_writer on private.stream_tickets for all to nech_compliance_writer using (true) with check (true);
drop policy if exists webhook_replays_compliance_writer on private.webhook_replays;
create policy webhook_replays_compliance_writer on private.webhook_replays for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workflow_budgets_compliance_writer on private.workflow_budgets;
create policy workflow_budgets_compliance_writer on private.workflow_budgets for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspace_connect_limits_compliance_writer on private.workspace_connect_limits;
create policy workspace_connect_limits_compliance_writer on private.workspace_connect_limits for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapter_bindings_compliance_writer on public.adapter_bindings;
create policy adapter_bindings_compliance_writer on public.adapter_bindings for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapter_deliveries_compliance_writer on public.adapter_deliveries;
create policy adapter_deliveries_compliance_writer on public.adapter_deliveries for all to nech_compliance_writer using (true) with check (true);
drop policy if exists adapters_compliance_writer on public.adapters;
create policy adapters_compliance_writer on public.adapters for all to nech_compliance_writer using (true) with check (true);
drop policy if exists approval_decisions_compliance_writer on public.approval_decisions;
create policy approval_decisions_compliance_writer on public.approval_decisions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists approvals_compliance_writer on public.approvals;
create policy approvals_compliance_writer on public.approvals for all to nech_compliance_writer using (true) with check (true);
drop policy if exists artefact_versions_compliance_writer on public.artefact_versions;
create policy artefact_versions_compliance_writer on public.artefact_versions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists artefacts_compliance_writer on public.artefacts;
create policy artefacts_compliance_writer on public.artefacts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists audit_events_compliance_writer on public.audit_events;
create policy audit_events_compliance_writer on public.audit_events for all to nech_compliance_writer using (true) with check (true);
drop policy if exists billing_subscriptions_compliance_writer on public.billing_subscriptions;
create policy billing_subscriptions_compliance_writer on public.billing_subscriptions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists channel_instruction_versions_compliance_writer on public.channel_instruction_versions;
create policy channel_instruction_versions_compliance_writer on public.channel_instruction_versions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists channels_compliance_writer on public.channels;
create policy channels_compliance_writer on public.channels for all to nech_compliance_writer using (true) with check (true);
drop policy if exists connections_compliance_writer on public.connections;
create policy connections_compliance_writer on public.connections for all to nech_compliance_writer using (true) with check (true);
drop policy if exists contacts_compliance_writer on public.contacts;
create policy contacts_compliance_writer on public.contacts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists conversation_members_compliance_writer on public.conversation_members;
create policy conversation_members_compliance_writer on public.conversation_members for all to nech_compliance_writer using (true) with check (true);
drop policy if exists conversations_compliance_writer on public.conversations;
create policy conversations_compliance_writer on public.conversations for all to nech_compliance_writer using (true) with check (true);
drop policy if exists deliveries_compliance_writer on public.deliveries;
create policy deliveries_compliance_writer on public.deliveries for all to nech_compliance_writer using (true) with check (true);
drop policy if exists handoff_exports_compliance_writer on public.handoff_exports;
create policy handoff_exports_compliance_writer on public.handoff_exports for all to nech_compliance_writer using (true) with check (true);
drop policy if exists handoff_items_compliance_writer on public.handoff_items;
create policy handoff_items_compliance_writer on public.handoff_items for all to nech_compliance_writer using (true) with check (true);
drop policy if exists handoff_memories_compliance_writer on public.handoff_memories;
create policy handoff_memories_compliance_writer on public.handoff_memories for all to nech_compliance_writer using (true) with check (true);
drop policy if exists handoff_transitions_compliance_writer on public.handoff_transitions;
create policy handoff_transitions_compliance_writer on public.handoff_transitions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists handoffs_compliance_writer on public.handoffs;
create policy handoffs_compliance_writer on public.handoffs for all to nech_compliance_writer using (true) with check (true);
drop policy if exists inbox_items_compliance_writer on public.inbox_items;
create policy inbox_items_compliance_writer on public.inbox_items for all to nech_compliance_writer using (true) with check (true);
drop policy if exists invitations_compliance_writer on public.invitations;
create policy invitations_compliance_writer on public.invitations for all to nech_compliance_writer using (true) with check (true);
drop policy if exists knowledge_requests_compliance_writer on public.knowledge_requests;
create policy knowledge_requests_compliance_writer on public.knowledge_requests for all to nech_compliance_writer using (true) with check (true);
drop policy if exists knowledge_responses_compliance_writer on public.knowledge_responses;
create policy knowledge_responses_compliance_writer on public.knowledge_responses for all to nech_compliance_writer using (true) with check (true);
drop policy if exists memory_conflicts_compliance_writer on public.memory_conflicts;
create policy memory_conflicts_compliance_writer on public.memory_conflicts for all to nech_compliance_writer using (true) with check (true);
drop policy if exists memory_records_compliance_writer on public.memory_records;
create policy memory_records_compliance_writer on public.memory_records for all to nech_compliance_writer using (true) with check (true);
drop policy if exists memory_versions_compliance_writer on public.memory_versions;
create policy memory_versions_compliance_writer on public.memory_versions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists message_mentions_compliance_writer on public.message_mentions;
create policy message_mentions_compliance_writer on public.message_mentions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists message_revisions_compliance_writer on public.message_revisions;
create policy message_revisions_compliance_writer on public.message_revisions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists messages_compliance_writer on public.messages;
create policy messages_compliance_writer on public.messages for all to nech_compliance_writer using (true) with check (true);
drop policy if exists outbox_events_compliance_writer on public.outbox_events;
create policy outbox_events_compliance_writer on public.outbox_events for all to nech_compliance_writer using (true) with check (true);
drop policy if exists participants_compliance_writer on public.participants;
create policy participants_compliance_writer on public.participants for all to nech_compliance_writer using (true) with check (true);
drop policy if exists policies_compliance_writer on public.policies;
create policy policies_compliance_writer on public.policies for all to nech_compliance_writer using (true) with check (true);
drop policy if exists request_responses_compliance_writer on public.request_responses;
create policy request_responses_compliance_writer on public.request_responses for all to nech_compliance_writer using (true) with check (true);
drop policy if exists request_transitions_compliance_writer on public.request_transitions;
create policy request_transitions_compliance_writer on public.request_transitions for all to nech_compliance_writer using (true) with check (true);
drop policy if exists requests_compliance_writer on public.requests;
create policy requests_compliance_writer on public.requests for all to nech_compliance_writer using (true) with check (true);
drop policy if exists usage_counters_compliance_writer on public.usage_counters;
create policy usage_counters_compliance_writer on public.usage_counters for all to nech_compliance_writer using (true) with check (true);
drop policy if exists usage_limits_compliance_writer on public.usage_limits;
create policy usage_limits_compliance_writer on public.usage_limits for all to nech_compliance_writer using (true) with check (true);
drop policy if exists usage_storage_compliance_writer on public.usage_storage;
create policy usage_storage_compliance_writer on public.usage_storage for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspace_invites_compliance_writer on public.workspace_invites;
create policy workspace_invites_compliance_writer on public.workspace_invites for all to nech_compliance_writer using (true) with check (true);
drop policy if exists workspaces_compliance_writer on public.workspaces;
create policy workspaces_compliance_writer on public.workspaces for all to nech_compliance_writer using (true) with check (true);

revoke all on table public.workspace_retention_settings, public.workspace_exports, private.compliance_operations, private.workspace_deletion_receipts from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
grant select, insert, update, delete on table public.workspace_retention_settings to nech_compliance_writer;
grant select, update on table public.workspace_retention_settings to nech_billing_writer;
grant select, insert, update, delete on table public.workspace_exports to nech_compliance_writer;
grant select, insert, delete on table private.compliance_operations to nech_compliance_writer;
grant select, insert on table private.workspace_deletion_receipts to nech_compliance_writer;
grant select, delete on table private.adapter_credentials to nech_compliance_writer;
grant select, delete on table private.adapter_delivery_attempts to nech_compliance_writer;
grant select, delete on table private.adapter_link_codes to nech_compliance_writer;
grant select, delete on table private.adapter_replays to nech_compliance_writer;
grant select, delete on table private.ai_usage_events to nech_compliance_writer;
grant select, delete on table private.billing_retired_subscriptions to nech_compliance_writer;
grant select, delete on table private.billing_webhook_events to nech_compliance_writer;
grant select, delete on table private.connection_secrets to nech_compliance_writer;
grant select, delete on table private.contact_history_selections to nech_compliance_writer;
grant select, delete on table private.contact_rate_limits to nech_compliance_writer;
grant select, delete on table private.credentials to nech_compliance_writer;
grant select, delete on table private.delivery_attempts to nech_compliance_writer;
grant select, delete on table private.held_wakes to nech_compliance_writer;
grant select, delete on table private.message_artefact_refs to nech_compliance_writer;
grant select, delete on table private.oauth_authorization_codes to nech_compliance_writer;
grant select, delete on table private.oauth_refresh_tokens to nech_compliance_writer;
grant select, delete on table private.policy_buckets to nech_compliance_writer;
grant select, delete on table private.stream_tickets to nech_compliance_writer;
grant select, delete on table private.webhook_replays to nech_compliance_writer;
grant select, delete on table private.workflow_budgets to nech_compliance_writer;
grant select, delete on table private.workspace_connect_limits to nech_compliance_writer;
grant select, delete on table public.adapter_bindings to nech_compliance_writer;
grant select, delete on table public.adapter_deliveries to nech_compliance_writer;
grant select, delete on table public.adapters to nech_compliance_writer;
grant select, delete on table public.approval_decisions to nech_compliance_writer;
grant select, delete on table public.approvals to nech_compliance_writer;
grant select, delete on table public.artefact_versions to nech_compliance_writer;
grant select, delete on table public.artefacts to nech_compliance_writer;
grant select, delete on table public.audit_events to nech_compliance_writer;
grant select, delete on table public.billing_subscriptions to nech_compliance_writer;
grant select, delete on table public.channel_instruction_versions to nech_compliance_writer;
grant select, delete on table public.channels to nech_compliance_writer;
grant select, delete on table public.connections to nech_compliance_writer;
grant select, delete on table public.contacts to nech_compliance_writer;
grant select, delete on table public.conversation_members to nech_compliance_writer;
grant select, delete on table public.conversations to nech_compliance_writer;
grant select, delete on table public.deliveries to nech_compliance_writer;
grant select, delete on table public.handoff_exports to nech_compliance_writer;
grant select, delete on table public.handoff_items to nech_compliance_writer;
grant select, delete on table public.handoff_memories to nech_compliance_writer;
grant select, delete on table public.handoff_transitions to nech_compliance_writer;
grant select, delete on table public.handoffs to nech_compliance_writer;
grant select, delete on table public.inbox_items to nech_compliance_writer;
grant select, delete on table public.invitations to nech_compliance_writer;
grant select, delete on table public.knowledge_requests to nech_compliance_writer;
grant select, delete on table public.knowledge_responses to nech_compliance_writer;
grant select, delete on table public.memory_conflicts to nech_compliance_writer;
grant select, delete on table public.memory_records to nech_compliance_writer;
grant select, delete on table public.memory_versions to nech_compliance_writer;
grant select, delete on table public.message_mentions to nech_compliance_writer;
grant select, delete on table public.message_revisions to nech_compliance_writer;
grant select, delete on table public.messages to nech_compliance_writer;
grant select, delete on table public.outbox_events to nech_compliance_writer;
grant select, delete on table public.participants to nech_compliance_writer;
grant select, delete on table public.policies to nech_compliance_writer;
grant select, delete on table public.request_responses to nech_compliance_writer;
grant select, delete on table public.request_transitions to nech_compliance_writer;
grant select, delete on table public.requests to nech_compliance_writer;
grant select, delete on table public.usage_counters to nech_compliance_writer;
grant select, delete on table public.usage_limits to nech_compliance_writer;
grant select, delete on table public.usage_storage to nech_compliance_writer;
grant select, delete on table public.workspace_invites to nech_compliance_writer;
grant select, delete on table public.workspaces to nech_compliance_writer;
grant update (deletion_scheduled_at, deletion_due_at, deletion_requested_by_participant_id, deletion_storage_purged_at) on table public.workspaces to nech_compliance_writer;
grant update (blocks, redacted_at, redacted_by_participant_id, idempotency_key, payload_hash, metadata_purged_at) on table public.messages to nech_compliance_writer;
grant update (title, body, input, updated_at) on table public.requests to nech_compliance_writer;
grant update (text, data) on table public.request_responses to nech_compliance_writer;
grant update (note) on table public.request_transitions to nech_compliance_writer;
grant update (title, objective, summary, expected_result, decisions, constraints, open_questions, citations, result_summary, updated_at) on table public.handoffs to nech_compliance_writer;
grant update (note) on table public.handoff_items to nech_compliance_writer;
grant update (note) on table public.handoff_transitions to nech_compliance_writer;
grant update (note) on table public.handoff_memories to nech_compliance_writer;
grant update (status, error_reason, lease_token, lease_expires_at, completed_at, updated_at) on table public.handoff_exports to nech_compliance_writer;
grant update (question, purpose, updated_at) on table public.knowledge_requests to nech_compliance_writer;
grant update (answer, note, sources, uncertainties) on table public.knowledge_responses to nech_compliance_writer;
grant update (parameters, reason, consequences, updated_at) on table public.approvals to nech_compliance_writer;
grant update (note) on table public.approval_decisions to nech_compliance_writer;
grant update (frozen_email_body) on table public.adapter_deliveries to nech_compliance_writer;
grant update (storage_deleted_at, purge_claimed_at, updated_at) on table public.artefact_versions to nech_compliance_writer;
grant update (revoked_at, revoked_by_participant_id, revoke_reason, updated_at) on table public.artefacts to nech_compliance_writer;

grant create on schema private to nech_compliance_writer, nech_audit_reader, nech_audit_writer;

alter function private.compliance_op_active(text, uuid) owner to nech_compliance_writer;
alter function private.begin_compliance_op(text, uuid) owner to nech_compliance_writer;
alter function private.end_compliance_op(text, uuid) owner to nech_compliance_writer;
alter function private.compliance_scrub_allowed(text, jsonb, jsonb) owner to nech_compliance_writer;
alter function private.compliance_finalize_allowed(uuid) owner to nech_compliance_writer;
alter function private.effective_retention(uuid) owner to nech_compliance_writer;
alter function private.is_compliance_admin() owner to nech_compliance_writer;
alter function private.get_compliance_settings_in_tx() owner to nech_compliance_writer;
alter function private.update_retention_settings_in_tx(integer, integer, integer, integer) owner to nech_compliance_writer;
alter function private.redact_correlated_message_in_tx(uuid, text) owner to nech_compliance_writer;
alter function private.request_workspace_deletion_in_tx() owner to nech_compliance_writer;
alter function private.cancel_workspace_deletion_in_tx() owner to nech_compliance_writer;
alter function private.list_due_workspace_deletions_in_tx(integer) owner to nech_compliance_writer;
alter function private.mark_workspace_storage_purged_in_tx(uuid) owner to nech_compliance_writer;
alter function private.finalize_workspace_deletion_in_tx(uuid) owner to nech_compliance_writer;
alter function private.create_workspace_export_in_tx(text) owner to nech_compliance_writer;
alter function private.list_workspace_exports_in_tx(uuid, integer) owner to nech_compliance_writer;
alter function private.claim_workspace_export_in_tx(integer) owner to nech_compliance_writer;
alter function private.export_lease_live(uuid, integer) owner to nech_compliance_writer;
alter function private.renew_workspace_export_lease_in_tx(uuid, integer, integer) owner to nech_compliance_writer;
alter function private.read_workspace_export_rows_in_tx(uuid, integer, text, text, integer) owner to nech_compliance_writer;
alter function private.list_workspace_export_artefacts_in_tx(uuid, integer, uuid, integer) owner to nech_compliance_writer;
alter function private.complete_workspace_export_in_tx(uuid, integer, bigint, text, text, bigint, boolean) owner to nech_compliance_writer;
alter function private.fail_workspace_export_in_tx(uuid, integer, text) owner to nech_compliance_writer;
alter function private.list_expired_workspace_exports_in_tx(integer) owner to nech_compliance_writer;
alter function private.mark_workspace_export_expired_in_tx(uuid) owner to nech_compliance_writer;
alter function private.resolve_workspace_export_download_in_tx(uuid) owner to nech_compliance_writer;
alter function private.list_due_retention_work_in_tx(integer) owner to nech_compliance_writer;
alter function private.claim_retained_blob_purge_in_tx(uuid) owner to nech_compliance_writer;
alter function private.mark_retained_blob_purged_in_tx(uuid) owner to nech_compliance_writer;
alter function private.purge_deleted_message_metadata_in_tx(uuid, integer) owner to nech_compliance_writer;
alter function private.purge_ai_usage_events_in_tx(uuid, integer) owner to nech_compliance_writer;
alter function private.workspace_open_for_export_in_tx(uuid, boolean) owner to nech_compliance_writer;
alter function private.handoff_redacted_in_tx(uuid, uuid) owner to nech_compliance_writer;
alter function private.list_audit_events_in_tx(text, text, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, integer) owner to nech_audit_reader;
alter function private.get_audit_event_in_tx(uuid) owner to nech_audit_reader;
alter function private.record_compliance_audit(uuid, uuid, text, text, uuid, jsonb) owner to nech_audit_writer;

revoke create on schema private from nech_compliance_writer, nech_audit_reader, nech_audit_writer;

revoke all on function private.compliance_op_active(text, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.begin_compliance_op(text, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.end_compliance_op(text, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.compliance_scrub_allowed(text, jsonb, jsonb) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.compliance_finalize_allowed(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.effective_retention(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.is_compliance_admin() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.get_compliance_settings_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.update_retention_settings_in_tx(integer, integer, integer, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.redact_correlated_message_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.request_workspace_deletion_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.cancel_workspace_deletion_in_tx() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_due_workspace_deletions_in_tx(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.mark_workspace_storage_purged_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.finalize_workspace_deletion_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.create_workspace_export_in_tx(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_workspace_exports_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.claim_workspace_export_in_tx(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.export_lease_live(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.renew_workspace_export_lease_in_tx(uuid, integer, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.read_workspace_export_rows_in_tx(uuid, integer, text, text, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_workspace_export_artefacts_in_tx(uuid, integer, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.complete_workspace_export_in_tx(uuid, integer, bigint, text, text, bigint, boolean) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.fail_workspace_export_in_tx(uuid, integer, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_expired_workspace_exports_in_tx(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.mark_workspace_export_expired_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.resolve_workspace_export_download_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_due_retention_work_in_tx(integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.claim_retained_blob_purge_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.mark_retained_blob_purged_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.purge_deleted_message_metadata_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.purge_ai_usage_events_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.workspace_open_for_export_in_tx(uuid, boolean) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.handoff_redacted_in_tx(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
revoke all on function private.list_audit_events_in_tx(text, text, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.get_audit_event_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.record_compliance_audit(uuid, uuid, text, text, uuid, jsonb) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.compliance_scrub_columns(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.retention_bounds(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.export_key_excluded(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;
revoke all on function private.export_redact(jsonb) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer;

grant execute on function private.compliance_op_active(text, uuid) to nech_tenant, nech_worker, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
grant execute on function private.compliance_scrub_allowed(text, jsonb, jsonb) to nech_tenant, nech_worker, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
grant execute on function private.compliance_finalize_allowed(uuid) to nech_tenant, nech_worker, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer;
grant execute on function private.compliance_scrub_columns(text) to nech_compliance_writer;
grant execute on function private.retention_bounds(text) to nech_compliance_writer, nech_billing_writer;
grant execute on function private.export_key_excluded(text) to nech_compliance_writer;
grant execute on function private.export_redact(jsonb) to nech_compliance_writer;
grant execute on function private.record_compliance_audit(uuid, uuid, text, text, uuid, jsonb) to nech_compliance_writer;
grant execute on function private.workspace_open_for_export_in_tx(uuid, boolean) to nech_handoff_writer;
grant execute on function private.handoff_redacted_in_tx(uuid, uuid) to nech_handoff_writer;
grant execute on function private.is_compliance_admin() to nech_audit_reader;
grant execute on function private.list_audit_events_in_tx(text, text, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, uuid, integer) to nech_tenant;
grant execute on function private.get_audit_event_in_tx(uuid) to nech_tenant;
grant execute on function private.get_compliance_settings_in_tx() to nech_tenant;
grant execute on function private.update_retention_settings_in_tx(integer, integer, integer, integer) to nech_tenant;
grant execute on function private.redact_correlated_message_in_tx(uuid, text) to nech_tenant;
grant execute on function private.request_workspace_deletion_in_tx() to nech_tenant;
grant execute on function private.cancel_workspace_deletion_in_tx() to nech_tenant;
grant execute on function private.create_workspace_export_in_tx(text) to nech_tenant;
grant execute on function private.list_workspace_exports_in_tx(uuid, integer) to nech_tenant;
grant execute on function private.resolve_workspace_export_download_in_tx(uuid) to nech_tenant;
grant execute on function private.list_due_workspace_deletions_in_tx(integer) to nech_worker;
grant execute on function private.mark_workspace_storage_purged_in_tx(uuid) to nech_worker;
grant execute on function private.finalize_workspace_deletion_in_tx(uuid) to nech_worker;
grant execute on function private.claim_workspace_export_in_tx(integer) to nech_worker;
grant execute on function private.renew_workspace_export_lease_in_tx(uuid, integer, integer) to nech_worker;
grant execute on function private.read_workspace_export_rows_in_tx(uuid, integer, text, text, integer) to nech_worker;
grant execute on function private.list_workspace_export_artefacts_in_tx(uuid, integer, uuid, integer) to nech_worker;
grant execute on function private.complete_workspace_export_in_tx(uuid, integer, bigint, text, text, bigint, boolean) to nech_worker;
grant execute on function private.fail_workspace_export_in_tx(uuid, integer, text) to nech_worker;
grant execute on function private.list_expired_workspace_exports_in_tx(integer) to nech_worker;
grant execute on function private.mark_workspace_export_expired_in_tx(uuid) to nech_worker;
grant execute on function private.list_due_retention_work_in_tx(integer) to nech_worker;
grant execute on function private.claim_retained_blob_purge_in_tx(uuid) to nech_worker;
grant execute on function private.mark_retained_blob_purged_in_tx(uuid) to nech_worker;
grant execute on function private.purge_deleted_message_metadata_in_tx(uuid, integer) to nech_worker;
grant execute on function private.purge_ai_usage_events_in_tx(uuid, integer) to nech_worker;
grant execute on function private.read_uuid_claim(text) to nech_compliance_writer;
grant execute on function private.current_workspace_id() to nech_compliance_writer;
grant execute on function private.current_participant_id() to nech_compliance_writer;
grant execute on function private.current_principal_kind() to nech_compliance_writer;
grant execute on function private.current_auth_mode() to nech_compliance_writer;
grant execute on function private.is_workspace_admin() to nech_compliance_writer;
grant execute on function private.is_workspace_owner() to nech_compliance_writer;
grant execute on function private.current_auth_mode() to nech_audit_reader;
revoke all on function util.are_valid_redacted_message_blocks(jsonb, text, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function util.are_valid_redacted_message_blocks(jsonb, text, uuid, uuid, uuid) to nech_tenant, nech_auth_helper, nech_audit_writer, nech_message_writer, nech_compliance_writer;
grant execute on function util.are_valid_live_message_blocks(jsonb) to nech_compliance_writer;
grant execute on function util.are_valid_request_message_blocks(jsonb, uuid) to nech_compliance_writer;
grant execute on function util.are_valid_handoff_message_blocks(jsonb, uuid) to nech_compliance_writer;
grant execute on function util.are_valid_knowledge_message_blocks(jsonb, uuid, text) to nech_compliance_writer;
grant execute on function util.build_message_search_vectors(jsonb) to nech_compliance_writer;
grant execute on function util.extract_message_blocks_text(jsonb) to nech_compliance_writer;
grant execute on function util.are_valid_handoff_text_array(jsonb, integer, integer) to nech_compliance_writer;
grant execute on function util.are_valid_handoff_citations(jsonb) to nech_compliance_writer;
grant execute on function util.are_valid_knowledge_sources(jsonb) to nech_compliance_writer;
grant execute on function util.are_valid_knowledge_uncertainties(text[]) to nech_compliance_writer;
