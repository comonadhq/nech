set lock_timeout = '5s';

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
  if not private.is_workspace_owner() then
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
  if not private.is_workspace_owner() then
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
  if not private.is_workspace_owner() then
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

reset lock_timeout;
