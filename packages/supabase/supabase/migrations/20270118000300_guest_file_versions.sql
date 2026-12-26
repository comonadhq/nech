set lock_timeout = '5s';

create or replace function private.files_of_guest(p_ws uuid, p_guest uuid, p_artefact_id uuid)
returns table (artefact_id uuid, version_id uuid, version_number integer, is_shown boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  with place as materialized (
    select cm.conversation_id, cm.history_mode, cm.history_floor_sequence, cm.pinned_thread_root_id
      from public.conversation_members cm
     where cm.workspace_id = p_ws
       and cm.participant_id = p_guest
       and cm.role = 'guest'
       and cm.revoked_at is null
  ), selection as materialized (
    select s.conversation_id, s.root_message_id
      from private.contact_history_selections s
     where s.workspace_id = p_ws
       and s.participant_id = p_guest
  ), file as materialized (
    select a.id, a.request_id, a.source_message_id, a.restricted_to_participant_id, a.created_by_participant_id, place.history_mode
      from place
      join public.artefacts a
        on a.workspace_id = p_ws
       and a.conversation_id = place.conversation_id
     where (p_artefact_id is null or a.id = p_artefact_id)
       and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = p_guest)
  ), ref as materialized (
    select r.artefact_id, r.message_id
      from place
      join private.message_artefact_refs r
        on r.workspace_id = p_ws
       and r.conversation_id = place.conversation_id
     where p_artefact_id is null or r.artefact_id = p_artefact_id
  ), task as materialized (
    select file.id as artefact_id, m.id as message_id, maker.kind in ('agent', 'service') as is_file_of_ai
      from file
      join public.messages m
        on m.workspace_id = p_ws
       and m.request_id = file.request_id
       and m.kind = 'request'
      join public.participants maker
        on maker.workspace_id = p_ws
       and maker.id = file.created_by_participant_id
  ), handoff as materialized (
    select hi.artefact_version_id as version_id, h.origin_message_id as message_id
      from place
      join public.handoffs h
        on h.workspace_id = p_ws
       and h.conversation_id = place.conversation_id
      join public.handoff_items hi
        on hi.workspace_id = h.workspace_id
       and hi.handoff_id = h.id
     where hi.artefact_version_id is not null
       and h.sender_participant_id <> p_guest
       and (p_artefact_id is null or hi.artefact_id = p_artefact_id)
  ), answer as materialized (
    select v.id as version_id, kr.message_id
      from place
      join public.knowledge_responses kr
        on kr.workspace_id = p_ws
       and kr.conversation_id = place.conversation_id
      cross join lateral pg_catalog.jsonb_array_elements(kr.sources) as source
      join public.artefact_versions v
        on v.workspace_id = p_ws
       and v.id = (source.value ->> 'artefactVersionId')::uuid
     where kr.sources @> '[{"kind": "artefact_version"}]'::jsonb
       and source.value ->> 'kind' = 'artefact_version'
       and kr.responder_participant_id <> p_guest
       and (p_artefact_id is null or v.artefact_id = p_artefact_id)
  ), wanted as materialized (
    select ref.message_id as id from ref
    union select task.message_id from task
    union select handoff.message_id from handoff
    union select answer.message_id from answer
    union select file.source_message_id from file where file.source_message_id is not null
  ), found as materialized (
    select m.id, m.conversation_id, m.kind, m.thread_root_message_id, m.request_id, m.causation_id, m.approval_id, m.blocks, m.deleted_at, m.sender_participant_id
      from wanted
      join public.messages m
        on m.workspace_id = p_ws
       and m.id = wanted.id
  ), in_window as materialized (
    select m.id, m.conversation_id, m.approval_id, m.blocks, m.deleted_at, m.sender_participant_id
      from found as m
      join place
        on place.conversation_id = m.conversation_id
      join public.messages root
        on root.workspace_id = p_ws
       and root.id = coalesce(m.thread_root_message_id, m.id)
      left join public.messages request
        on request.workspace_id = p_ws
       and request.request_id = m.request_id
       and request.kind = 'request'
      left join public.messages request_root
        on request_root.workspace_id = p_ws
       and request_root.id = coalesce(request.thread_root_message_id, request.id)
      left join public.messages cause
        on cause.workspace_id = p_ws
       and cause.id = m.causation_id
       and m.kind in ('knowledge_request', 'knowledge_response')
      left join public.messages cause_root
        on cause_root.workspace_id = p_ws
       and cause_root.id = coalesce(cause.thread_root_message_id, cause.id)
     where (m.request_id is null or request.id is not null)
       and not exists (
         select 1
           from (values (root.id, root.sequence), (request_root.id, request_root.sequence), (cause_root.id, cause_root.sequence)) as needed(id, sequence)
          where needed.id is not null
            and not case
              when place.history_mode = 'thread_only' then needed.id = place.pinned_thread_root_id
              else needed.sequence > place.history_floor_sequence
                or (place.conversation_id, needed.id) in (
                  select selection.conversation_id, selection.root_message_id from selection)
            end)
  ), opened as materialized (
    select in_window.id, in_window.blocks, in_window.deleted_at, in_window.sender_participant_id
      from in_window
     where in_window.approval_id is null
        or private.is_message_in_member_window(p_ws, in_window.conversation_id, p_guest, in_window.id)
  ), readable as materialized (
    select file.id, file.restricted_to_participant_id
      from file
     where file.history_mode = 'authorised'
        or file.id in (
          select ref.artefact_id from ref where ref.message_id in (select opened.id from opened))
        or file.id in (
          select task.artefact_id from task where task.message_id in (select opened.id from opened))
        or file.source_message_id in (select opened.id from opened)
        or file.history_mode <> 'thread_only'
          and (file.restricted_to_participant_id = p_guest or file.created_by_participant_id = p_guest)
        or file.created_by_participant_id = p_guest
          and file.source_message_id is null
          and file.request_id is null
          and file.id not in (
            select ref.artefact_id from ref where ref.message_id not in (select opened.id from opened))
  ), shown as materialized (
    select (block.value ->> 'versionId')::uuid as version_id
      from opened
      cross join lateral pg_catalog.jsonb_array_elements(opened.blocks) as block
     where opened.deleted_at is null
       and opened.sender_participant_id <> p_guest
       and block.value ->> 'type' = 'artefact_ref'
    union
    select handoff.version_id from handoff where handoff.message_id in (select opened.id from opened)
    union
    select answer.version_id from answer where answer.message_id in (select opened.id from opened)
  )
  select readable.id, v.id, v.version_number,
      maker.kind not in ('agent', 'service')
        or coalesce(readable.restricted_to_participant_id = p_guest, false)
        or readable.id in (
          select task.artefact_id from task
           where task.is_file_of_ai and task.message_id in (select opened.id from opened))
        or v.id in (select shown.version_id from shown)
    from readable
    join public.artefact_versions v
      on v.workspace_id = p_ws
     and v.artefact_id = readable.id
    join public.participants maker
      on maker.workspace_id = v.workspace_id
     and maker.id = v.uploaded_by_participant_id
$$;

create or replace function private.is_guest_of_chat(p_ws uuid, p_conv uuid, p_member uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = p_ws
       and cm.conversation_id = p_conv
       and cm.participant_id = p_member
       and cm.role = 'guest'
       and cm.revoked_at is null
  )
$$;

create or replace function private.is_open_to_member(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.artefacts a
      join public.conversation_members cm
        on cm.workspace_id = a.workspace_id
       and cm.conversation_id = a.conversation_id
     where a.workspace_id = p_ws
       and a.conversation_id = p_conv
       and a.id = p_id
       and cm.participant_id = p_member
       and cm.role <> 'guest'
       and cm.revoked_at is null
       and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = p_member)
  )
$$;

create or replace function private.is_file_in_member_window(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select case when private.is_guest_of_chat(p_ws, p_conv, p_member)
    then exists (select 1 from private.files_of_guest(p_ws, p_member, p_id))
    else private.is_open_to_member(p_ws, p_conv, p_member, p_id) end
$$;

create or replace function private.is_artefact_in_member_window(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select case when private.is_guest_of_chat(p_ws, p_conv, p_member)
    then exists (select 1 from private.files_of_guest(p_ws, p_member, p_id) f where f.is_shown)
    else private.is_open_to_member(p_ws, p_conv, p_member, p_id) end
$$;

create or replace function private.is_version_in_member_window(p_ws uuid, p_conv uuid, p_member uuid, p_version_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.artefact_versions v
     where v.workspace_id = p_ws
       and v.conversation_id = p_conv
       and v.id = p_version_id
       and case when private.is_guest_of_chat(p_ws, p_conv, p_member)
         then exists (
           select 1
             from private.files_of_guest(p_ws, p_member, v.artefact_id) f
            where f.is_shown
              and f.version_id = v.id)
         else private.is_open_to_member(p_ws, p_conv, p_member, v.artefact_id) end
  )
$$;

create or replace function private.is_file_named_to_member(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.artefact_versions v
     where v.workspace_id = p_ws
       and v.artefact_id = p_id
       and v.version_number = 1
       and private.is_version_in_member_window(p_ws, p_conv, p_member, v.id)
  )
$$;

create or replace function private.is_version_visible_to_principal(p_ws uuid, p_conv uuid, p_version_id uuid)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select private.is_conversation_member(p_ws, p_conv)
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_version_in_member_window(p_ws, p_conv, private.current_participant_id(), p_version_id))
$$;

create or replace function private.versions_shown_to_guest()
returns table (artefact_id uuid, version_id uuid)
language sql
volatile
security definer
set search_path = ''
as $$
  select f.artefact_id, f.version_id
    from private.files_of_guest(
      (select private.current_workspace_id()), (select private.current_participant_id()), null) f
   where f.is_shown
     and (select private.current_principal_kind()) = 'external-contact'
     and (select private.is_active_principal())
     and (select private.has_scope('artefacts:read'))
$$;

create or replace function private.is_approval_in_member_window(
  p_workspace_id uuid,
  p_participant_id uuid,
  p_approval_id uuid
)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.approvals a
      join public.conversation_members cm on cm.workspace_id = a.workspace_id and cm.conversation_id = a.conversation_id
       and cm.participant_id = p_participant_id and cm.revoked_at is null
     where a.workspace_id = p_workspace_id and a.id = p_approval_id
       and not exists (
         select 1 from (values
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.approval_id = a.id and m.kind = 'approval_request'), true),
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.request_id = a.request_id and m.kind = 'request'), a.request_id is not null),
           ((select h.origin_message_id from public.handoffs h where h.workspace_id = a.workspace_id and h.id = a.handoff_id), a.handoff_id is not null)
         ) as anchor(id, required)
         where anchor.required and not exists (
           select 1 from public.messages origin
             join public.messages root on root.workspace_id = origin.workspace_id and root.conversation_id = origin.conversation_id
              and root.id = coalesce(origin.thread_root_message_id, origin.id)
            where origin.workspace_id = a.workspace_id and origin.conversation_id = a.conversation_id and origin.id = anchor.id
              and (
                case when cm.history_mode = 'thread_only' then
                  root.id = cm.pinned_thread_root_id
                else
                  (root.sequence > cm.history_floor_sequence or exists (
                    select 1 from private.contact_history_selections s where s.workspace_id = a.workspace_id
                      and s.conversation_id = a.conversation_id and s.participant_id = p_participant_id and s.root_message_id = root.id))
                end
              )))
       and (a.artefact_version_id is null or exists (
         select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
          where v.workspace_id = a.workspace_id and v.id = a.artefact_version_id and ar.conversation_id = a.conversation_id
            and private.is_file_in_member_window(p_workspace_id, a.conversation_id, p_participant_id, v.artefact_id))))
$$;

create or replace function private.describe_artefact_versions(
  p_version_ids uuid[],
  p_reader_participant_ids uuid[]
)
returns table (version_id uuid, filename text, is_hidden boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  select av.id, av.filename, exists (
      select 1 from pg_catalog.unnest(p_reader_participant_ids) as reader(id)
       where not private.is_file_in_member_window(a.workspace_id, a.conversation_id, reader.id, a.id)
    )
    from public.artefact_versions av
    join public.artefacts a
      on a.workspace_id = av.workspace_id
     and a.id = av.artefact_id
   where av.workspace_id = private.current_workspace_id()
     and av.id = any(p_version_ids)
     and a.revoked_at is null
     and av.revoked_at is null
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
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id));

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
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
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

  v_target_version := coalesce(p_version_number, case when v_principal_kind = 'external-contact' then (
      select pg_catalog.max(f.version_number)
        from private.files_of_guest(v_workspace_id, v_caller_id, v_art.id) f
       where f.is_shown
    ) else v_art.latest_version_number end);

  select *
    into v_ver
    from public.artefact_versions av
   where av.workspace_id = v_workspace_id
     and av.artefact_id = v_art.id
     and av.version_number = v_target_version
     and (v_principal_kind is distinct from 'external-contact' or exists (
       select 1
         from private.files_of_guest(v_workspace_id, v_caller_id, v_art.id) f
        where f.is_shown
          and f.version_id = av.id))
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
     and (p_required_conversation_id is null or a.conversation_id = p_required_conversation_id)
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_version_visible_to_principal(v_workspace_id, a.conversation_id, av.id));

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

create or replace function private.lock_and_verify_citable_artefact_versions_in_tx(
  p_version_ids uuid[],
  p_reader_participant_id uuid
)
returns table (
  version_id uuid,
  artefact_id uuid,
  conversation_id uuid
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
begin
  if v_workspace_id is null
     or p_reader_participant_id is null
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

  return query
    select av.id, av.artefact_id, a.conversation_id
      from public.artefact_versions av
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
     where av.workspace_id = v_workspace_id
       and av.id = any(v_unique_ids)
       and a.revoked_at is null
       and av.revoked_at is null
       and av.scan_status = 'clean'
       and av.storage_deleted_at is null
       and exists (select 1 from public.participants p
         where p.workspace_id = a.workspace_id and p.id = p_reader_participant_id
           and (p.kind <> 'external_contact' or private.is_version_in_member_window(
             a.workspace_id, a.conversation_id, p_reader_participant_id, av.id)))
       and (
         a.restricted_to_participant_id is null
         or a.restricted_to_participant_id = p_reader_participant_id
       )
     order by av.id::text asc;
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
  return_conversation_json jsonb,
  memories_json jsonb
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
  v_can_read_memories boolean := false;
  v_return_conv_json jsonb;
  v_handoff_json jsonb;
  v_transitions_json jsonb := '[]'::jsonb;
  v_items_json jsonb := '[]'::jsonb;
  v_pins jsonb := '[]'::jsonb;
  v_memories_json jsonb := '[]'::jsonb;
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
    return query select 'forbidden'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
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
    return query select 'stale_lease'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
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
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  select p.id, p.kind, p.display_name, p.revoked_at
    into v_requester
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_exp.requested_by_participant_id;

  if not found or v_requester.revoked_at is not null then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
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
      return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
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
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
    return;
  end if;

  v_can_read_messages := v_exp.requester_can_read_messages
    and coalesce(v_auth.can_read_messages, false)
    and (v_contact_scopes is null or 'messages:read' = any(v_contact_scopes));
  v_can_read_artefacts := v_exp.requester_can_read_artefacts
    and coalesce(v_auth.can_read_artefacts, false)
    and (v_contact_scopes is null or 'artefacts:read' = any(v_contact_scopes));
  v_can_read_memories := v_exp.requester_can_read_memories
    and coalesce(v_auth.can_read_memories, false)
    and v_requester.kind <> 'external_contact';

  select *
    into v_handoff
    from public.handoffs h
   where h.workspace_id = v_workspace_id
     and h.id = v_exp.handoff_id;

  if not found then
    return query select 'requester_access_lost'::text, null::jsonb, null::jsonb, null::jsonb, null::jsonb, null::jsonb;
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
      if not v_is_source_member or not v_can_read_messages
         or (v_requester.kind = 'external_contact' and not private.is_message_in_member_window(
           v_workspace_id, v_item.source_conversation_id, v_requester.id, v_item.message_id)) then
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
      if not v_is_source_member or not v_can_read_artefacts
         or (v_requester.kind = 'external_contact' and not private.is_version_in_member_window(
           v_workspace_id, v_item.source_conversation_id, v_requester.id, v_item.artefact_version_id)) then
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
            'title', case when v_requester.kind <> 'external_contact' or private.is_file_named_to_member(
              v_workspace_id, v_item.source_conversation_id, v_requester.id, v_av.artefact_id)
              then v_av.title else pg_catalog.left(v_av.filename, 200) end,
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

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'memoryItemId', hm.id,
        'position', hm.position,
        'memoryId', hm.memory_id,
        'memoryScope', hm.memory_scope,
        'memoryAnchorId', hm.memory_anchor_id,
        'pinnedVersion', hm.pinned_version,
        'note', hm.note
      )
      order by hm.position asc
    ),
    '[]'::jsonb
  )
    into v_pins
    from public.handoff_memories hm
   where hm.workspace_id = v_workspace_id
     and hm.handoff_id = v_handoff.id;

  if pg_catalog.jsonb_array_length(v_pins) > 0 then
    v_memories_json := private.load_pinned_memories_in_tx(
      v_pins,
      v_exp.requested_by_participant_id,
      v_can_read_memories
    );
  end if;

  return query
    select
      'ok'::text,
      v_handoff_json,
      v_items_json,
      v_transitions_json,
      v_return_conv_json,
      v_memories_json;
end;
$$;

create or replace function private.request_approval_in_tx(
  p_conversation_id uuid, p_required_approver_participant_id uuid, p_action text, p_parameters jsonb,
  p_parameters_sha256 text, p_reason text, p_consequences text, p_idempotency_key text,
  p_artefact_version_id uuid default null, p_artefact_sha256 text default null,
  p_request_id uuid default null, p_handoff_id uuid default null, p_expires_in_seconds integer default null)
returns table (outcome text, approval_id uuid, status text, expires_at timestamptz, message_id uuid, outbox_id uuid, replayed boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  approver uuid := p_required_approver_participant_id;
  conv uuid := p_conversation_id;
  prior public.approvals%rowtype;
  payload text;
  ttl integer;
  ceiling integer;
  blocked text[];
  t timestamptz;
  art uuid;
  request_expiry timestamptz;
begin
  if private.current_auth_mode() = 'adapter' then
    outcome := 'forbidden'; return next; return;
  end if;
  replayed := false;
  if not private.lock_governance_principal(approver) or not private.has_scope('approvals:write') then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_expires_in_seconds not between 300 and 604800 or p_action is null or p_action !~ '^[a-z][a-z0-9_.:-]{0,63}$'
     or jsonb_typeof(p_parameters) is distinct from 'object' or octet_length(p_parameters::text) > 32768
     or p_parameters_sha256 is null or p_parameters_sha256 !~ '^[0-9a-f]{64}$'
     or char_length(coalesce(p_reason,'')) not between 1 and 2000 or char_length(coalesce(p_consequences,'')) not between 1 and 2000
     or nullif(p_idempotency_key,'') is null or (p_artefact_version_id is null) <> (p_artefact_sha256 is null)
     or (p_request_id is not null and p_handoff_id is not null) then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = conv and c.archived_at is null for no key update;
  if not found then outcome := 'approval_unavailable'; return next; return; end if;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = conv
    and cm.participant_id in (actor,approver) order by cm.participant_id for share;
  if actor = approver or not private.is_conversation_member(w,conv) or not exists (
    select 1 from public.participants p join public.conversation_members cm on cm.workspace_id = p.workspace_id and cm.participant_id = p.id
      where p.workspace_id = w and p.id = approver and p.kind = 'human' and p.revoked_at is null
        and cm.conversation_id = conv and cm.revoked_at is null) then
    outcome := 'approval_unavailable'; return next; return;
  end if;
  payload := encode(sha256(convert_to(jsonb_build_array(approver,p_action,p_parameters,p_parameters_sha256,p_reason,
    p_consequences,p_artefact_version_id,p_artefact_sha256,p_request_id,p_handoff_id,p_expires_in_seconds)::text,'UTF8')),'hex');
  select a.* into prior from public.approvals a where a.workspace_id = w and a.conversation_id = conv
    and a.requester_participant_id = actor and a.create_idempotency_key = p_idempotency_key;
  if found then
    if not private.is_approval_visible_to_principal(w,prior.id) then outcome := 'approval_unavailable'; return next; return; end if;
    if prior.create_payload_hash <> payload then outcome := 'idempotency_conflict'; return next; return; end if;
    select m.id into strict message_id from public.messages m where m.workspace_id = w and m.approval_id = prior.id and m.kind = 'approval_request';
    outcome := 'ok'; approval_id := prior.id; status := prior.status; expires_at := prior.expires_at; replayed := true; return next; return;
  end if;
  if p_request_id is not null then
    select r.expires_at into request_expiry from public.requests r where r.workspace_id = w and r.conversation_id = conv
      and r.id = p_request_id and r.terminal_at is null and private.has_scope('requests:read')
      and private.is_request_visible_to_principal(w,conv,r.id) for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  if p_artefact_version_id is not null then
    select ar.id into art from public.artefacts ar join public.artefact_versions v on v.workspace_id = ar.workspace_id and v.artefact_id = ar.id
      where ar.workspace_id = w and ar.conversation_id = conv and v.id = p_artefact_version_id and ar.revoked_at is null
        and ar.restricted_to_participant_id is null
        and private.has_scope('artefacts:read') and private.is_version_visible_to_principal(w,conv,v.id) for share of ar;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
    perform 1 from public.artefact_versions v where v.workspace_id = w and v.conversation_id = conv and v.id = p_artefact_version_id
      and v.artefact_id = art and v.revoked_at is null and v.scan_status = 'clean' and v.sha256 = p_artefact_sha256 for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  if p_handoff_id is not null then
    perform 1 from public.handoffs h where h.workspace_id = w and h.conversation_id = conv and h.id = p_handoff_id
      and h.closed_at is null and private.has_scope('handoffs:read') and private.is_handoff_visible_to_principal(w,conv,h.id) for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  select r.max_approval_ttl_seconds, r.blocked_actions into strict ceiling, blocked from private.resolve_effective_policy(w,conv,actor,
    private.collect_chain_request_ids(w,conv,null,p_request_id,null)) r;
  if p_action = any(blocked) then outcome := 'forbidden'; return next; return; end if;
  ttl := coalesce(p_expires_in_seconds,least(86400,ceiling));
  if ttl > ceiling then outcome := 'invalid_input'; return next; return; end if;
  t := clock_timestamp();
  if request_expiry <= t then outcome := 'approval_unavailable'; return next; return; end if;
  expires_at := t + make_interval(secs => ttl);
  insert into public.approvals(workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,action,
    parameters,parameters_sha256,artefact_version_id,artefact_sha256,request_id,handoff_id,reason,consequences,expires_at,
    create_idempotency_key,create_payload_hash,created_at,updated_at)
  values(w,conv,actor,approver,p_action,p_parameters,p_parameters_sha256,p_artefact_version_id,p_artefact_sha256,
    p_request_id,p_handoff_id,p_reason,p_consequences,expires_at,p_idempotency_key,payload,t,t) returning id into approval_id;
  select m.message_id,m.outbox_id into strict message_id,outbox_id from private.append_message_core_with_refs_in_tx(
    conv,actor,gen_random_uuid(),'approval-request:' || approval_id,payload,
    jsonb_build_array(jsonb_build_object('type','text','text',p_reason)),
    'approval_request',null,null,approval_id,null,null,false,array[approver],null,'{}',approval_id,p_request_id) m;
  outcome := 'ok'; status := 'pending'; return next;
end $$;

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
     and a.id = p_artefact_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id));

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
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_artefact_visible_to_principal(v_workspace_id, a.conversation_id, a.id))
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
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_version_visible_to_principal(v_workspace_id, av.conversation_id, av.id))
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

create or replace function private.find_file_fates(p_message_id uuid, p_version_ids uuid[])
returns table (
  place bigint,
  artefact_id uuid,
  filename text,
  stays_because text,
  uploaded_by_participant_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with attached as (
    select f.place, a.workspace_id, a.id as artefact_id, av.filename, a.request_id, own.version_ids, own.other_uploader_id,
        own.has_newer_version, a.revoked_at is not null or av.revoked_at is not null as is_closed
      from pg_catalog.unnest(p_version_ids) with ordinality as f(version_id, place)
      join public.artefact_versions av
        on av.workspace_id = private.current_workspace_id()
       and av.id = f.version_id
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
      cross join lateral (
        select pg_catalog.array_agg(v.id) as version_ids,
            (pg_catalog.array_agg(v.uploaded_by_participant_id order by v.id <> av.id, v.version_number desc)
              filter (where v.uploaded_by_participant_id <> private.current_participant_id()))[1] as other_uploader_id,
            pg_catalog.bool_or(v.version_number > av.version_number and v.revoked_at is null
              and v.id <> all(p_version_ids)) as has_newer_version
          from public.artefact_versions v
         where v.workspace_id = a.workspace_id
           and v.artefact_id = a.id
      ) own
  ), used as (
    select att.*, case
        when att.is_closed then 'closed'
        when att.other_uploader_id is not null then 'other_person'
        when att.request_id is not null then 'task'
        when exists (
          select 1 from private.message_artefact_refs r
           where r.workspace_id = att.workspace_id
             and r.artefact_id = att.artefact_id
             and r.message_id <> p_message_id
        ) then 'message'
        when exists (
          select 1 from public.approvals ap
           where ap.workspace_id = att.workspace_id
             and ap.artefact_version_id = any(att.version_ids)
             and ap.status in ('pending', 'clarification_requested', 'approved')
             and ap.expires_at > pg_catalog.clock_timestamp()
        ) then 'approval'
        when exists (
          select 1 from public.handoff_items hi
           where hi.workspace_id = att.workspace_id
             and hi.artefact_id = att.artefact_id
        ) or exists (
          select 1
            from pg_catalog.unnest(att.version_ids) as v(id)
            cross join lateral (
              select pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', v.id)) as source
            ) cited
           where exists (
             select 1 from public.knowledge_responses kr
              where kr.workspace_id = att.workspace_id
                and kr.sources @> cited.source
           ) or exists (
             select 1
               from public.memory_versions mv
               join public.memory_records mr
                 on mr.workspace_id = mv.workspace_id
                and mr.id = mv.memory_id
              where mv.workspace_id = att.workspace_id
                and mv.sources @> cited.source
                and ((mr.current_version = mv.version and mr.status in ('proposed', 'active', 'disputed'))
                  or exists (
                    select 1 from public.handoff_memories hm
                     where hm.workspace_id = mv.workspace_id
                       and hm.memory_id = mv.memory_id
                       and hm.pinned_version = mv.version
                  ))
           ) or exists (
             select 1 from private.pending_answers pa
              where pa.workspace_id = att.workspace_id
                and pa.status = 'waiting'
                and (v.id = any(pa.artefact_version_ids) or pa.sources @> cited.source)
           )
        ) then 'elsewhere'
        when att.has_newer_version then 'newer_version'
      end as reason
      from attached att
  )
  select u.place, u.artefact_id, u.filename,
      case when private.current_principal_kind() = 'external-contact' and u.reason in ('other_person', 'task', 'message', 'approval')
        then 'elsewhere' else u.reason end,
      case when u.reason = 'other_person' and private.current_principal_kind() is distinct from 'external-contact'
        then u.other_uploader_id end
    from used u
   order by u.place
$$;

grant create on schema private to nech_artefact_writer, nech_compliance_writer;
alter function private.files_of_guest(uuid, uuid, uuid) owner to nech_compliance_writer;
alter function private.is_guest_of_chat(uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.is_open_to_member(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.is_file_in_member_window(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.is_version_in_member_window(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.is_file_named_to_member(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.is_version_visible_to_principal(uuid, uuid, uuid) owner to nech_artefact_writer;
alter function private.versions_shown_to_guest() owner to nech_artefact_writer;
revoke create on schema private from nech_artefact_writer, nech_compliance_writer;

revoke all on function
  private.files_of_guest(uuid, uuid, uuid),
  private.is_guest_of_chat(uuid, uuid, uuid),
  private.is_open_to_member(uuid, uuid, uuid, uuid),
  private.is_file_in_member_window(uuid, uuid, uuid, uuid),
  private.is_version_in_member_window(uuid, uuid, uuid, uuid),
  private.is_file_named_to_member(uuid, uuid, uuid, uuid),
  private.is_version_visible_to_principal(uuid, uuid, uuid),
  private.versions_shown_to_guest()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) to nech_compliance_writer;
grant execute on function private.files_of_guest(uuid, uuid, uuid) to nech_artefact_writer;
grant execute on function private.is_file_in_member_window(uuid, uuid, uuid, uuid) to nech_governance_writer;
grant execute on function private.is_version_in_member_window(uuid, uuid, uuid, uuid) to nech_handoff_writer;
grant execute on function private.is_file_named_to_member(uuid, uuid, uuid, uuid) to nech_handoff_writer;
grant execute on function private.is_version_visible_to_principal(uuid, uuid, uuid) to nech_tenant, nech_governance_writer;
grant execute on function private.versions_shown_to_guest() to nech_tenant;

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.artefact_versions, public.artefacts in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

drop policy if exists artefacts_select_member on public.artefacts;
create policy artefacts_select_member on public.artefacts for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('artefacts:read') as can_read)
    and (restricted_to_participant_id is null
         or restricted_to_participant_id = (select private.current_participant_id() as participant_id))
    and (conversation_id in (select private.member_conversation_ids_without_window('artefacts:read') as conversation_id)
         or id in (select f.artefact_id from private.versions_shown_to_guest() f(artefact_id, version_id)))
  );

drop policy if exists artefact_versions_select_member on public.artefact_versions;
create policy artefact_versions_select_member on public.artefact_versions for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('artefacts:read') as can_read)
    and (conversation_id in (select private.member_conversation_ids_without_window('artefacts:read') as conversation_id)
           and exists (
             select 1
               from public.artefacts a
              where a.workspace_id = artefact_versions.workspace_id
                and a.id = artefact_versions.artefact_id
                and (a.restricted_to_participant_id is null
                     or a.restricted_to_participant_id = (select private.current_participant_id() as participant_id))
           )
         or id in (select f.version_id from private.versions_shown_to_guest() f(artefact_id, version_id)))
  );

reset lock_timeout;
