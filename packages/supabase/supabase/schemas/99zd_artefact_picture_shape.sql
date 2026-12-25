set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.contact_rate_limits, public.artefact_versions, public.artefacts in access exclusive mode;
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
         or (private.is_conversation_member(workspace_id, conversation_id)
             and private.has_scope('artefacts:read')
             and (private.current_principal_kind() is distinct from 'external-contact'
                  or private.is_artefact_visible_to_principal(workspace_id, conversation_id, id))))
  );

alter table public.artefact_versions add column if not exists picture_width integer;
alter table public.artefact_versions add column if not exists picture_height integer;
alter table public.artefact_versions drop constraint if exists artefact_versions_picture_shape_check;
alter table public.artefact_versions add constraint artefact_versions_picture_shape_check check (
  (picture_width is null) = (picture_height is null)
  and (picture_width is null or picture_width between 1 and 50000000)
  and (picture_height is null or picture_height between 1 and 50000000)
) not valid;

grant select (picture_width, picture_height) on table public.artefact_versions to nech_tenant;
grant update (picture_width, picture_height) on table public.artefact_versions to nech_artefact_writer;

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

  if (new.picture_width is distinct from old.picture_width or new.picture_height is distinct from old.picture_height)
     and (old.picture_width is not null or old.picture_height is not null or old.scan_status <> 'pending') then
    raise exception 'artefact picture shape is immutable' using errcode = '42501';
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

create or replace function private.record_artefact_picture_shape_in_tx(
  p_version_id uuid,
  p_width integer,
  p_height integer
)
returns table (outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
begin
  if v_workspace_id is null
     or v_participant_id is null
     or p_version_id is null
     or p_width is null
     or p_height is null
     or p_width not between 1 and 50000000
     or p_height not between 1 and 50000000 then
    return query select 'invalid_input'::text;
    return;
  end if;

  if private.has_scope('artefacts:write') is not true then
    return query select 'artefact_unavailable'::text;
    return;
  end if;

  update public.artefact_versions av
     set picture_width = p_width,
         picture_height = p_height
   where av.workspace_id = v_workspace_id
     and av.id = p_version_id
     and av.uploaded_by_participant_id = v_participant_id
     and av.scan_status = 'pending'
     and av.picture_width is null;

  if not found then
    return query select 'artefact_unavailable'::text;
    return;
  end if;

  return query select 'ok'::text;
end;
$$;

grant create on schema private to nech_artefact_writer;
alter function private.record_artefact_picture_shape_in_tx(uuid, integer, integer) owner to nech_artefact_writer;
revoke create on schema private from nech_artefact_writer;

revoke all on function private.record_artefact_picture_shape_in_tx(uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function private.record_artefact_picture_shape_in_tx(uuid, integer, integer) to nech_tenant;

drop policy if exists artefact_versions_select_member on public.artefact_versions;
create policy artefact_versions_select_member on public.artefact_versions for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and conversation_id in (select private.member_conversation_ids() as conversation_id)
    and (select private.has_scope('artefacts:read') as can_read)
    and exists (
      select 1
        from public.artefacts a
       where a.workspace_id = artefact_versions.workspace_id
         and a.id = artefact_versions.artefact_id
         and (a.restricted_to_participant_id is null
              or a.restricted_to_participant_id = (select private.current_participant_id() as participant_id))
    )
    and (conversation_id in (select private.member_conversation_ids_without_window('artefacts:read') as conversation_id)
         or (private.is_conversation_member(workspace_id, conversation_id)
             and private.has_scope('artefacts:read')
             and (private.current_principal_kind() is distinct from 'external-contact'
                  or private.is_artefact_visible_to_principal(workspace_id, conversation_id, artefact_id))))
  );

alter table private.contact_rate_limits drop constraint if exists contact_rate_limits_bucket_check;
alter table private.contact_rate_limits add constraint contact_rate_limits_bucket_check
  check (bucket in ('request', 'message', 'picture')) not valid;

create or replace function private.consume_contact_rate(
  p_workspace_id uuid, p_contact_id uuid, p_bucket text, p_now timestamptz)
returns table (allowed boolean, retry_after_ms bigint)
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_limit integer; v_window interval := interval '60 seconds'; v_t interval;
  v_tat timestamptz; v_next timestamptz;
begin
  if p_bucket = 'request' then v_limit := 60;
  elsif p_bucket = 'message' then v_limit := 30;
  elsif p_bucket = 'picture' then v_limit := 300;
  else raise exception 'unknown bucket' using errcode = '22023';
  end if;
  v_t := v_window / v_limit;
  perform pg_catalog.set_config('nech.workspace_id', p_workspace_id::text, true);
  insert into private.contact_rate_limits (workspace_id, contact_id, bucket, tat)
    values (p_workspace_id, p_contact_id, p_bucket, p_now)
    on conflict (contact_id, bucket) do nothing;
  select l.tat into v_tat from private.contact_rate_limits l
   where l.workspace_id = p_workspace_id and l.contact_id = p_contact_id and l.bucket = p_bucket for update;
  if not found then raise exception 'unknown contact' using errcode = '22023'; end if;
  v_next := greatest(v_tat, p_now) + v_t;
  if v_next - p_now <= v_window then
    update private.contact_rate_limits set tat = v_next
     where contact_id = p_contact_id and bucket = p_bucket;
    return query select true, 0::bigint;
  else
    return query select false,
      (extract(epoch from (v_next - v_window - p_now)) * 1000)::bigint;
  end if;
end $$;

reset lock_timeout;
