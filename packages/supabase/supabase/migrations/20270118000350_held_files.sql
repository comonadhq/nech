set lock_timeout = '5s';

create or replace function private.versions_of_held_text(p_pending_answer_id uuid)
returns table (place bigint, version_id uuid, conversation_id uuid)
language sql
volatile
security definer
rows 10
set search_path = ''
as $$
  select named.place, named.version_id, pa.conversation_id
    from public.participants viewer
    join private.pending_answers pa
      on pa.workspace_id = viewer.workspace_id
     and pa.id = p_pending_answer_id
     and pa.status = 'waiting'
    join public.participants ai
      on ai.workspace_id = pa.workspace_id
     and ai.id = pa.agent_participant_id
     and ai.kind in ('agent', 'service')
     and ai.revoked_at is null
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
    join public.conversation_members its_place
      on its_place.workspace_id = pa.workspace_id
     and its_place.conversation_id = pa.conversation_id
     and its_place.participant_id = ai.id
     and its_place.revoked_at is null
    left join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
    cross join lateral (
      select f.place, f.version_id
        from pg_catalog.unnest(pa.artefact_version_ids) with ordinality as f(version_id, place)
      union all
      select src.place, (src.item ->> 'artefactVersionId')::uuid
        from pg_catalog.jsonb_array_elements(pa.sources) with ordinality as src(item, place)
       where src.item ->> 'kind' = 'artefact_version'
    ) as named
   where viewer.workspace_id = private.current_workspace_id()
     and viewer.id = private.current_participant_id()
     and private.current_principal_kind() = 'human'
     and private.current_auth_mode() = 'jwt'
     and private.is_active_principal()
     and case when pa.knowledge_request_id is null
       then pa.expires_at > pg_catalog.clock_timestamp()
       else kr.status = 'open' and kr.expires_at > pg_catalog.clock_timestamp() end
$$;

create or replace function private.record_held_files_audit(
  p_workspace_id uuid,
  p_actor_participant_id uuid,
  p_event_type text,
  p_pending_answer_id uuid,
  p_metadata jsonb
)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.audit_events (workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata)
  values (p_workspace_id, 'participant', p_actor_participant_id, p_event_type, 'held_text', p_pending_answer_id, p_metadata)
$$;

create or replace function private.files_of_held_text(p_pending_answer_id uuid)
returns table (
  place bigint,
  version_id uuid,
  artefact_id uuid,
  version_number integer,
  filename text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  picture_width integer,
  picture_height integer,
  scan_status text,
  scan_verdict text,
  is_revoked boolean,
  closed_because text
)
language sql
volatile
security definer
rows 10
set search_path = ''
as $$
  select held.place, av.id, a.id, av.version_number, av.filename, av.detected_mime_type, av.size_bytes, av.sha256,
      av.picture_width, av.picture_height, av.scan_status, av.scan_verdict, now_is.gone,
      case
        when a.conversation_id = held.conversation_id and a.restricted_to_participant_id is null then null
        when now_is.gone then 'gone'
        when a.conversation_id <> held.conversation_id then 'other_chat'
        else 'one_person'
      end
    from private.versions_of_held_text(p_pending_answer_id) held
    join public.artefact_versions av
      on av.workspace_id = private.current_workspace_id()
     and av.id = held.version_id
    join public.artefacts a
      on a.workspace_id = av.workspace_id
     and a.id = av.artefact_id
    cross join lateral (
      select a.revoked_at is not null or av.revoked_at is not null or av.storage_deleted_at is not null as gone
    ) as now_is
   where private.has_scope('artefacts:read')
   order by held.place
$$;

create or replace function private.list_held_files_in_tx(p_pending_answer_id uuid)
returns table (
  version_id uuid,
  artefact_id uuid,
  version_number integer,
  filename text,
  detected_mime_type text,
  size_bytes bigint,
  sha256 text,
  picture_width integer,
  picture_height integer,
  scan_status text,
  scan_verdict text,
  is_revoked boolean,
  closed_because text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_version_ids uuid[];
begin
  if not private.lock_active_participant(private.current_workspace_id(), private.current_participant_id()) then
    return;
  end if;
  v_version_ids := array(
    select f.version_id from private.files_of_held_text(p_pending_answer_id) f where f.closed_because is null and not f.is_revoked);
  if pg_catalog.cardinality(v_version_ids) > 0 then
    perform private.record_held_files_audit(private.current_workspace_id(), private.current_participant_id(), 'held_text.files_opened', p_pending_answer_id,
      pg_catalog.jsonb_build_object('version_ids', v_version_ids));
  end if;
  return query
    select f.version_id, f.artefact_id, f.version_number, f.filename, f.detected_mime_type, f.size_bytes, f.sha256,
        f.picture_width, f.picture_height, f.scan_status, f.scan_verdict, f.is_revoked, f.closed_because
      from private.files_of_held_text(p_pending_answer_id) f;
end;
$$;

create or replace function private.resolve_held_file_in_tx(
  p_pending_answer_id uuid,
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
  sha256 text,
  picture_points double precision
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_file record;
  v_ver public.artefact_versions%rowtype;
begin
  if not private.lock_active_participant(v_workspace_id, private.current_participant_id()) then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;

  perform 1
    from public.artefacts a
   where a.workspace_id = v_workspace_id
     and a.id = p_artefact_id
   for share;

  select f.version_id, f.artefact_id, f.version_number, f.is_revoked
    into v_file
    from private.files_of_held_text(p_pending_answer_id) f
   where f.artefact_id = p_artefact_id
     and f.closed_because is null
     and (p_version_number is null or f.version_number = p_version_number)
   order by f.place
   limit 1;

  if not found then
    return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.id = v_file.version_id
   for share;

  if v_file.is_revoked or v_ver.revoked_at is not null then
    return query select 'artefact_revoked'::text, v_file.artefact_id, v_file.version_id, v_file.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;
  if v_ver.scan_status in ('pending', 'scanning') then
    return query select 'artefact_not_ready'::text, v_file.artefact_id, v_file.version_id, v_file.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;
  if v_ver.scan_status = 'quarantined' or v_ver.storage_deleted_at is not null then
    return query select 'artefact_quarantined'::text, v_file.artefact_id, v_file.version_id, v_file.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;
  if v_ver.scan_status = 'scan_failed' then
    return query select 'artefact_scan_failed'::text, v_file.artefact_id, v_file.version_id, v_file.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text, null::double precision;
    return;
  end if;

  if coalesce(p_record_audit, true) then
    perform private.record_held_files_audit(v_workspace_id, private.current_participant_id(), 'held_text.file_downloaded', p_pending_answer_id, pg_catalog.jsonb_build_object(
      'artefact_id', v_file.artefact_id, 'version_id', v_ver.id, 'version_number', v_ver.version_number, 'sha256', v_ver.sha256));
  end if;

  return query
    select 'ok'::text, v_file.artefact_id, v_ver.id, v_ver.version_number, v_ver.storage_bucket, v_ver.storage_object_key,
        v_ver.filename, v_ver.declared_mime_type, v_ver.detected_mime_type, v_ver.size_bytes, v_ver.sha256,
        v_ver.picture_width::double precision * v_ver.picture_height;
end;
$$;

grant create on schema private to nech_knowledge_writer, nech_audit_writer, nech_artefact_writer;
alter function private.versions_of_held_text(uuid) owner to nech_knowledge_writer;
alter function private.record_held_files_audit(uuid, uuid, text, uuid, jsonb) owner to nech_audit_writer;
alter function private.files_of_held_text(uuid) owner to nech_artefact_writer;
alter function private.list_held_files_in_tx(uuid) owner to nech_artefact_writer;
alter function private.resolve_held_file_in_tx(uuid, uuid, integer, boolean) owner to nech_artefact_writer;
revoke create on schema private from nech_knowledge_writer, nech_audit_writer, nech_artefact_writer;

revoke all on function
  private.versions_of_held_text(uuid),
  private.record_held_files_audit(uuid, uuid, text, uuid, jsonb),
  private.files_of_held_text(uuid),
  private.list_held_files_in_tx(uuid),
  private.resolve_held_file_in_tx(uuid, uuid, integer, boolean)
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function private.versions_of_held_text(uuid) to nech_artefact_writer;
grant execute on function private.record_held_files_audit(uuid, uuid, text, uuid, jsonb) to nech_artefact_writer;
grant execute on function private.list_held_files_in_tx(uuid) to nech_tenant;
grant execute on function private.resolve_held_file_in_tx(uuid, uuid, integer, boolean) to nech_tenant;

reset lock_timeout;
