do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_oversight_reader') then
    create role nech_oversight_reader nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

revoke nech_oversight_reader from nech_runtime;
revoke nech_oversight_reader from nech_worker_runtime;
grant nech_oversight_reader to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_oversight_reader;

alter table public.participants
  add column if not exists owner_participant_id uuid null;

alter table public.participants drop constraint if exists participants_owner_kind_check;
alter table public.participants add constraint participants_owner_kind_check check (
  owner_participant_id is null
  or (kind in ('agent', 'service') and owner_participant_id <> id)
) not valid;
alter table public.participants validate constraint participants_owner_kind_check;

alter table public.participants drop constraint if exists participants_owner_participant_fkey;
alter table public.participants add constraint participants_owner_participant_fkey
  foreign key (workspace_id, owner_participant_id)
  references public.participants (workspace_id, id) on delete no action not valid;
alter table public.participants validate constraint participants_owner_participant_fkey;

create index if not exists participants_workspace_owner_active_idx
  on public.participants (workspace_id, owner_participant_id, id)
  where owner_participant_id is not null and revoked_at is null;

create or replace function private.participants_assert_human_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_owner_kind text;
  v_owner_revoked_at timestamptz;
begin
  if new.owner_participant_id is null then
    return new;
  end if;
  if new.kind not in ('agent', 'service') or new.owner_participant_id = new.id then
    raise exception 'owner_participant_id requires an agent or service owned by a distinct human'
      using errcode = '23514';
  end if;
  select p.kind, p.revoked_at
    into v_owner_kind, v_owner_revoked_at
    from public.participants p
   where p.workspace_id = new.workspace_id
     and p.id = new.owner_participant_id;
  if v_owner_kind is distinct from 'human' then
    raise exception 'owner_participant_id must reference a same-workspace human participant'
      using errcode = '23514';
  end if;
  if (tg_op = 'INSERT' or new.owner_participant_id is distinct from old.owner_participant_id)
     and v_owner_revoked_at is not null then
    raise exception 'owner_participant_id must reference an active same-workspace human participant'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists participants_assert_human_owner on public.participants;
create trigger participants_assert_human_owner
  before insert or update of owner_participant_id, kind on public.participants
  for each row execute function private.participants_assert_human_owner();

update public.participants p
   set owner_participant_id = coalesce(
     (
       select ac.approved_by_participant_id
         from private.oauth_authorization_codes ac
         join public.connections c
           on c.workspace_id = ac.workspace_id
          and c.id = ac.connection_id
         join public.participants owner_p
           on owner_p.workspace_id = ac.workspace_id
          and owner_p.id = ac.approved_by_participant_id
          and owner_p.kind = 'human'
          and owner_p.revoked_at is null
        where ac.workspace_id = p.workspace_id
          and c.participant_id = p.id
        order by ac.created_at desc, ac.code_hash asc
        limit 1
     ),
     (
       select c.created_by_participant_id
         from public.connections c
         join public.participants owner_p
           on owner_p.workspace_id = c.workspace_id
          and owner_p.id = c.created_by_participant_id
          and owner_p.kind = 'human'
          and owner_p.revoked_at is null
        where c.workspace_id = p.workspace_id
          and c.participant_id = p.id
          and c.created_by_participant_id is not null
        order by c.created_at asc, c.id asc
        limit 1
     )
   )
 where p.kind in ('agent', 'service')
   and p.owner_participant_id is null;

create or replace function private.record_participant_owner_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_workspace text;
  v_raw_actor text;
  v_workspace_id uuid;
  v_actor_id uuid;
begin
  if new.owner_participant_id is not distinct from old.owner_participant_id then
    return new;
  end if;
  v_raw_workspace := nullif(pg_catalog.current_setting('nech.workspace_id', true), '');
  v_raw_actor := nullif(pg_catalog.current_setting('nech.participant_id', true), '');
  if v_raw_workspace is null or v_raw_actor is null then
    return new;
  end if;
  begin
    v_workspace_id := v_raw_workspace::uuid;
    v_actor_id := v_raw_actor::uuid;
  exception
    when invalid_text_representation then
      return new;
  end;
  if v_workspace_id is distinct from new.workspace_id then
    return new;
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
    v_actor_id,
    'participant.owner_updated',
    'participant',
    new.id,
    pg_catalog.jsonb_build_object(
      'previousOwnerParticipantId', old.owner_participant_id,
      'ownerParticipantId', new.owner_participant_id
    )
  );
  return new;
end;
$$;

drop trigger if exists participants_record_owner_audit on public.participants;
create trigger participants_record_owner_audit
  after update of owner_participant_id on public.participants
  for each row execute function private.record_participant_owner_audit();

alter table private.stream_tickets
  add column if not exists include_oversight boolean not null default false;

alter table private.stream_tickets drop constraint if exists stream_tickets_oversight_scope_check;
alter table private.stream_tickets add constraint stream_tickets_oversight_scope_check check (
  not (include_oversight and conversation_id is not null)
) not valid;
alter table private.stream_tickets validate constraint stream_tickets_oversight_scope_check;

create table if not exists private.oversight_read_receipts (
  workspace_id uuid not null,
  viewer_participant_id uuid not null,
  conversation_id uuid not null,
  last_audited_at timestamptz not null,
  constraint oversight_read_receipts_pkey primary key (workspace_id, viewer_participant_id, conversation_id),
  constraint oversight_read_receipts_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint oversight_read_receipts_viewer_fkey foreign key (workspace_id, viewer_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint oversight_read_receipts_conversation_fkey foreign key (workspace_id, conversation_id)
    references public.conversations (workspace_id, id) on delete cascade
);

alter table private.oversight_read_receipts enable row level security;
alter table private.oversight_read_receipts force row level security;

revoke all on table private.oversight_read_receipts from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;

grant select, insert, update on table private.oversight_read_receipts to nech_oversight_reader;
grant select, delete on table private.oversight_read_receipts to nech_compliance_writer;

drop policy if exists oversight_read_receipts_reader_select on private.oversight_read_receipts;
create policy oversight_read_receipts_reader_select on private.oversight_read_receipts
  for select to nech_oversight_reader
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
    and viewer_participant_id = private.current_participant_id()
  );

drop policy if exists oversight_read_receipts_reader_insert on private.oversight_read_receipts;
create policy oversight_read_receipts_reader_insert on private.oversight_read_receipts
  for insert to nech_oversight_reader
  with check (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
    and viewer_participant_id = private.current_participant_id()
  );

drop policy if exists oversight_read_receipts_reader_update on private.oversight_read_receipts;
create policy oversight_read_receipts_reader_update on private.oversight_read_receipts
  for update to nech_oversight_reader
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
    and viewer_participant_id = private.current_participant_id()
  )
  with check (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
    and viewer_participant_id = private.current_participant_id()
  );

drop policy if exists oversight_read_receipts_compliance_select on private.oversight_read_receipts;
create policy oversight_read_receipts_compliance_select on private.oversight_read_receipts
  for select to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists oversight_read_receipts_compliance_delete on private.oversight_read_receipts;
create policy oversight_read_receipts_compliance_delete on private.oversight_read_receipts
  for delete to nech_compliance_writer
  using (
    workspace_id = private.current_workspace_id()
    and private.compliance_finalize_allowed(workspace_id)
  );

grant select on table public.participants to nech_oversight_reader;
grant select on table public.conversations to nech_oversight_reader;
grant select on table public.channels to nech_oversight_reader;
grant select on table public.channel_instruction_versions to nech_oversight_reader;
grant select on table public.conversation_members to nech_oversight_reader;
grant select on table public.messages to nech_oversight_reader;
grant select on table public.message_mentions to nech_oversight_reader;
grant select on table public.message_revisions to nech_oversight_reader;
grant select on table public.requests to nech_oversight_reader;
grant select on table public.handoffs to nech_oversight_reader;
grant select on table public.approvals to nech_oversight_reader;
grant select on table public.knowledge_requests to nech_oversight_reader;
grant select on table public.knowledge_responses to nech_oversight_reader;
grant select on table public.memory_records to nech_oversight_reader;
grant select on table public.artefacts to nech_oversight_reader;
grant select on table public.artefact_versions to nech_oversight_reader;

grant update (owner_participant_id) on table public.participants to nech_knowledge_writer;

drop policy if exists participants_oversight_reader_select on public.participants;
create policy participants_oversight_reader_select on public.participants
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists conversations_oversight_reader_select on public.conversations;
create policy conversations_oversight_reader_select on public.conversations
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists channels_oversight_reader_select on public.channels;
create policy channels_oversight_reader_select on public.channels
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists channel_instruction_versions_oversight_reader_select on public.channel_instruction_versions;
create policy channel_instruction_versions_oversight_reader_select on public.channel_instruction_versions
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists conversation_members_oversight_reader_select on public.conversation_members;
create policy conversation_members_oversight_reader_select on public.conversation_members
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists messages_oversight_reader_select on public.messages;
create policy messages_oversight_reader_select on public.messages
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists message_mentions_oversight_reader_select on public.message_mentions;
create policy message_mentions_oversight_reader_select on public.message_mentions
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists message_revisions_oversight_reader_select on public.message_revisions;
create policy message_revisions_oversight_reader_select on public.message_revisions
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists requests_oversight_reader_select on public.requests;
create policy requests_oversight_reader_select on public.requests
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists handoffs_oversight_reader_select on public.handoffs;
create policy handoffs_oversight_reader_select on public.handoffs
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists approvals_oversight_reader_select on public.approvals;
create policy approvals_oversight_reader_select on public.approvals
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists knowledge_requests_oversight_reader_select on public.knowledge_requests;
create policy knowledge_requests_oversight_reader_select on public.knowledge_requests
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists knowledge_responses_oversight_reader_select on public.knowledge_responses;
create policy knowledge_responses_oversight_reader_select on public.knowledge_responses
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists memory_records_oversight_reader_select on public.memory_records;
create policy memory_records_oversight_reader_select on public.memory_records
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists artefacts_oversight_reader_select on public.artefacts;
create policy artefacts_oversight_reader_select on public.artefacts
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

drop policy if exists artefact_versions_oversight_reader_select on public.artefact_versions;
create policy artefact_versions_oversight_reader_select on public.artefact_versions
  for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

grant execute on function private.current_auth_mode() to nech_oversight_reader;
grant execute on function private.current_auth_mode() to nech_connection_writer;
grant execute on function private.current_auth_mode() to nech_oauth_writer;

grant execute on function private.read_uuid_claim(text) to nech_oversight_reader;
grant execute on function private.current_workspace_id() to nech_oversight_reader;
grant execute on function private.current_participant_id() to nech_oversight_reader;
grant execute on function private.current_principal_kind() to nech_oversight_reader;
grant execute on function private.is_active_principal() to nech_oversight_reader, nech_connection_writer, nech_oauth_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_oversight_reader;
grant execute on function private.record_compliance_audit(uuid, uuid, text, text, uuid, jsonb) to nech_oversight_reader;
grant execute on function util.extract_message_blocks_text(jsonb) to nech_oversight_reader;
grant execute on function util.project_message_search_overflow(tsvector, tsvector[], tsquery) to nech_oversight_reader;

drop function if exists private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer);

create or replace function private.update_participant_profile_in_tx(
  p_set_handle boolean,
  p_handle text,
  p_set_description boolean,
  p_description text,
  p_set_capabilities boolean,
  p_capabilities text[],
  p_set_knowledge_domains boolean,
  p_knowledge_domains text[],
  p_expected_revision integer default null
)
returns table (
  outcome text,
  participant_id uuid,
  handle text,
  display_name text,
  kind text,
  role text,
  owner_participant_id uuid,
  description text,
  capabilities text[],
  knowledge_domains text[],
  profile_revision integer,
  active boolean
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
  v_target public.participants%rowtype;
  v_next_handle text;
  v_next_description text;
  v_next_caps text[];
  v_next_domains text[];
  v_tag text;
  v_now timestamptz;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_set_handle is null
     or p_set_description is null
     or p_set_capabilities is null
     or p_set_knowledge_domains is null
     or (not p_set_handle and not p_set_description and not p_set_capabilities and not p_set_knowledge_domains)
     or (p_expected_revision is not null and p_expected_revision < 0) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle then
    if p_handle is null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    v_next_handle := pg_catalog.lower(pg_catalog.btrim(p_handle, E' \t\r\n'));
    if pg_catalog.left(v_next_handle, 1) = '@' then
      v_next_handle := pg_catalog.substr(v_next_handle, 2);
    end if;
    if pg_catalog.char_length(v_next_handle) < 2
       or pg_catalog.char_length(v_next_handle) > 32
       or v_next_handle !~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
       or v_next_handle in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_description then
    if p_description is null then
      v_next_description := null;
    else
      v_next_description := pg_catalog.btrim(p_description, E' \t\r\n');
      if pg_catalog.char_length(v_next_description) < 1 or pg_catalog.char_length(v_next_description) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end if;
  end if;

  if p_set_capabilities then
    if p_capabilities is null or pg_catalog.array_position(p_capabilities, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_capabilities
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_capabilities) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_caps) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_knowledge_domains then
    if p_knowledge_domains is null or pg_catalog.array_position(p_knowledge_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_knowledge_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_knowledge_domains) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_domains) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    return query select 'forbidden_actor'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if not private.has_scope('knowledge:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
   for no key update;

  if not found or v_target.revoked_at is not null then
    return query select 'forbidden_participant'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_target.kind = 'external_contact' then
    return query select 'forbidden_actor'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle and v_target.kind <> 'human' then
    return query select 'forbidden_field'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_expected_revision is not null and v_target.profile_revision <> p_expected_revision then
    return query select 'stale_revision'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_handle and v_next_handle is distinct from v_target.handle then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_workspace_id::text));
    if exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.handle = v_next_handle
         and p.id <> v_target.id
    ) then
      return query select 'handle_taken'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.participants p
     set handle = case when p_set_handle then v_next_handle else p.handle end,
         description = case when p_set_description then v_next_description else p.description end,
         capabilities = case when p_set_capabilities then v_next_caps else p.capabilities end,
         knowledge_domains = case when p_set_knowledge_domains then v_next_domains else p.knowledge_domains end,
         profile_revision = p.profile_revision + 1,
         updated_at = v_now
   where p.workspace_id = v_workspace_id
     and p.id = v_target.id
  returning * into v_target;

  return query
    select
      'ok'::text,
      v_target.id,
      v_target.handle,
      v_target.display_name,
      v_target.kind,
      v_target.role,
      v_target.owner_participant_id,
      v_target.description,
      v_target.capabilities,
      v_target.knowledge_domains,
      v_target.profile_revision,
      v_target.revoked_at is null;
end;
$$;

drop function if exists private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer);
drop function if exists private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer, boolean, uuid);

create or replace function private.admin_update_participant_profile_in_tx(
  p_target_participant_id uuid,
  p_set_handle boolean,
  p_handle text,
  p_set_description boolean,
  p_description text,
  p_set_capabilities boolean,
  p_capabilities text[],
  p_set_knowledge_domains boolean,
  p_knowledge_domains text[],
  p_expected_revision integer default null,
  p_set_owner_participant_id boolean default false,
  p_owner_participant_id uuid default null
)
returns table (
  outcome text,
  participant_id uuid,
  handle text,
  display_name text,
  kind text,
  role text,
  owner_participant_id uuid,
  description text,
  capabilities text[],
  knowledge_domains text[],
  profile_revision integer,
  active boolean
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
  v_lock_ids uuid[];
  v_pid uuid;
  v_row public.participants%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_new_owner public.participants%rowtype;
  v_target_found boolean := false;
  v_caller_found boolean := false;
  v_new_owner_found boolean := false;
  v_next_handle text;
  v_next_description text;
  v_next_caps text[];
  v_next_domains text[];
  v_tag text;
  v_now timestamptz;
begin
  if private.current_auth_mode() is distinct from 'jwt' then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_principal_kind is distinct from 'human' then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_workspace_id is null
     or v_caller_id is null
     or p_target_participant_id is null
     or p_set_handle is null
     or p_set_description is null
     or p_set_capabilities is null
     or p_set_knowledge_domains is null
     or p_set_owner_participant_id is null
     or (not p_set_handle and not p_set_description and not p_set_capabilities and not p_set_knowledge_domains and not p_set_owner_participant_id)
     or (p_expected_revision is not null and p_expected_revision < 0) then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if p_set_handle then
    if p_handle is null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    v_next_handle := pg_catalog.lower(pg_catalog.btrim(p_handle, E' \t\r\n'));
    if pg_catalog.left(v_next_handle, 1) = '@' then
      v_next_handle := pg_catalog.substr(v_next_handle, 2);
    end if;
    if pg_catalog.char_length(v_next_handle) < 2
       or pg_catalog.char_length(v_next_handle) > 32
       or v_next_handle !~ '^[a-z0-9]([a-z0-9_-]{0,30}[a-z0-9])?$'
       or v_next_handle in ('all', 'channel', 'everyone', 'here', 'nech', 'system') then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_description then
    if p_description is null then
      v_next_description := null;
    else
      v_next_description := pg_catalog.btrim(p_description, E' \t\r\n');
      if pg_catalog.char_length(v_next_description) < 1 or pg_catalog.char_length(v_next_description) > 2000 then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end if;
  end if;

  if p_set_capabilities then
    if p_capabilities is null or pg_catalog.array_position(p_capabilities, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_capabilities
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_capabilities) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_caps) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  if p_set_knowledge_domains then
    if p_knowledge_domains is null or pg_catalog.array_position(p_knowledge_domains, null::text) is not null then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
    foreach v_tag in array p_knowledge_domains
    loop
      v_tag := pg_catalog.lower(pg_catalog.btrim(v_tag, E' \t\r\n'));
      if v_tag !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
        return;
      end if;
    end loop;
    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_next_domains
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(p_knowledge_domains) as raw_c
      ) norm;
    if pg_catalog.cardinality(v_next_domains) > 32 then
      return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_ids
    from pg_catalog.unnest(
      array[
        v_caller_id,
        p_target_participant_id,
        case when p_set_owner_participant_id then p_owner_participant_id else null end
      ]
    ) as pid
   where pid is not null;

  foreach v_pid in array v_lock_ids
  loop
    if v_pid = p_target_participant_id then
      select *
        into v_row
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for no key update;
    else
      select *
        into v_row
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_pid
       for share;
    end if;
    if found then
      if v_pid = p_target_participant_id then
        v_target := v_row;
        v_target_found := true;
      end if;
      if v_pid = v_caller_id then
        v_caller := v_row;
        v_caller_found := true;
      end if;
      if p_set_owner_participant_id and p_owner_participant_id is not null and v_pid = p_owner_participant_id then
        v_new_owner := v_row;
        v_new_owner_found := true;
      end if;
    end if;
  end loop;

  if not v_caller_found
     or v_caller.kind <> 'human'
     or v_caller.role not in ('owner', 'admin')
     or v_caller.revoked_at is not null then
    return query select 'forbidden_admin'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if not v_target_found or v_target.revoked_at is not null then
    return query select 'participant_unavailable'::text, null::uuid, null::text, null::text, null::text, null::text, null::uuid, null::text, '{}'::text[], '{}'::text[], 0, false;
    return;
  end if;

  if v_target.kind not in ('agent', 'service') then
    return query select 'forbidden_target'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_owner_participant_id and p_owner_participant_id is not null then
    if not v_new_owner_found or v_new_owner.revoked_at is not null then
      return query select 'owner_unavailable'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
    if v_new_owner.kind <> 'human' or v_new_owner.id = v_target.id then
      return query select 'invalid_owner'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  if p_expected_revision is not null and v_target.profile_revision <> p_expected_revision then
    return query select 'stale_revision'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
    return;
  end if;

  if p_set_handle and v_next_handle is distinct from v_target.handle then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_workspace_id::text));
    if exists (
      select 1
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.handle = v_next_handle
         and p.id <> v_target.id
    ) then
      return query select 'handle_taken'::text, v_target.id, v_target.handle, v_target.display_name, v_target.kind, v_target.role, v_target.owner_participant_id, v_target.description, v_target.capabilities, v_target.knowledge_domains, v_target.profile_revision, true;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.participants p
     set handle = case when p_set_handle then v_next_handle else p.handle end,
         description = case when p_set_description then v_next_description else p.description end,
         capabilities = case when p_set_capabilities then v_next_caps else p.capabilities end,
         knowledge_domains = case when p_set_knowledge_domains then v_next_domains else p.knowledge_domains end,
         owner_participant_id = case when p_set_owner_participant_id then p_owner_participant_id else p.owner_participant_id end,
         profile_revision = p.profile_revision + 1,
         updated_at = v_now
   where p.workspace_id = v_workspace_id
     and p.id = v_target.id
  returning * into v_target;

  return query
    select
      'ok'::text,
      v_target.id,
      v_target.handle,
      v_target.display_name,
      v_target.kind,
      v_target.role,
      v_target.owner_participant_id,
      v_target.description,
      v_target.capabilities,
      v_target.knowledge_domains,
      v_target.profile_revision,
      v_target.revoked_at is null;
end;
$$;

drop function if exists private.create_connection_in_tx(uuid, text, text, text, text, text, text, text);

create or replace function private.create_connection_in_tx(
  p_participant_id uuid,
  p_display_name text,
  p_participant_kind text,
  p_transport text,
  p_provider text,
  p_destination_url text,
  p_destination_host text,
  p_delivery_payload_mode text default 'full'
)
returns table (
  outcome text,
  connection_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
  transport text,
  provider text,
  status text,
  destination_url text,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_is_admin boolean := false;
  v_contact_id uuid;
  v_target_participant public.participants%rowtype;
  v_created_conn public.connections%rowtype;
  v_trimmed_name text := case when p_display_name is null then null else pg_catalog.btrim(p_display_name) end;
  v_trimmed_provider text := case when p_provider is null then null else pg_catalog.lower(pg_catalog.btrim(p_provider)) end;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_delivery_payload_mode is null or p_delivery_payload_mode not in ('full', 'pointer')
     or p_transport is null
     or p_transport not in ('mcp', 'webhook', 'rest', 'a2a')
     or v_trimmed_provider is null
     or v_trimmed_provider !~ '^[a-z0-9][a-z0-9_-]{0,63}$' then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if (p_destination_url is null) <> (p_destination_host is null)
     or (
       p_destination_url is not null
       and (
         pg_catalog.char_length(p_destination_url) > 2048
         or p_destination_url !~ '^https://'
         or p_destination_host !~ '^[a-z0-9.-]{1,253}$'
       )
     ) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is not null
     and (p_display_name is not null or p_participant_kind is not null) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
    return;
  end if;

  if p_participant_id is null then
    if v_trimmed_name is null
       or pg_catalog.char_length(v_trimmed_name) < 1
       or pg_catalog.char_length(v_trimmed_name) > 120
       or p_participant_kind is null
       or p_participant_kind not in ('agent', 'service') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null
       for share;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and (
      p_participant_kind <> 'agent'
      or p_transport <> 'mcp'
      or p_destination_url is not null
      or p_delivery_payload_mode <> 'full'
    ) then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    insert into public.participants (
      workspace_id,
      kind,
      role,
      user_id,
      display_name,
      owner_participant_id
    ) values (
      v_workspace_id,
      p_participant_kind,
      'member',
      null,
      v_trimmed_name,
      v_caller_id
    )
    returning * into v_target_participant;
  else
    if p_transport = 'webhook' then
      v_contact_id := private.contact_webhook_target(v_workspace_id, p_participant_id);
    end if;
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, p_participant_id])
     order by p.id asc
       for share;

    select *
      into v_caller
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.kind = 'human'
       and p.revoked_at is null;
    v_caller_found := found;

    if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    v_is_admin := v_caller.role in ('owner', 'admin');
    if not v_is_admin and (
      p_transport <> 'mcp'
      or v_contact_id is not null
      or p_destination_url is not null
      or p_delivery_payload_mode <> 'full'
    ) then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    select *
      into v_target_participant
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_participant_id
       and p.revoked_at is null;

    if v_target_participant.id is null then
      return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
      return;
    end if;

    if not v_is_admin then
      if v_target_participant.kind <> 'agent'
         or v_target_participant.owner_participant_id is distinct from v_caller_id then
        return query select 'forbidden'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    else
      if v_target_participant.kind not in ('agent', 'service')
         and not (v_target_participant.kind = 'external_contact' and v_contact_id is not null) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and p_destination_url is null then
        return query select 'destination_required'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
      if v_contact_id is not null and exists (
        select 1 from public.connections c where c.workspace_id = v_workspace_id
          and c.contact_id = v_contact_id and c.status = 'active'
      ) then
        return query select 'participant_unavailable'::text, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz;
        return;
      end if;
    end if;
  end if;

  insert into public.connections (
    workspace_id,
    participant_id,
    transport,
    provider,
    status,
    destination_url,
    contact_id,
    delivery_payload_mode,
    created_by_participant_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_target_participant.id,
    p_transport,
    v_trimmed_provider,
    'active',
    p_destination_url,
    v_contact_id,
    case when v_contact_id is null then p_delivery_payload_mode else 'pointer' end,
    v_caller_id,
    v_now,
    v_now
  )
  returning * into v_created_conn;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.created',
    'connection',
    v_created_conn.id,
    pg_catalog.jsonb_build_object(
      'participantId', v_target_participant.id,
      'participantKind', v_target_participant.kind,
      'ownerParticipantId', v_target_participant.owner_participant_id,
      'transport', v_created_conn.transport,
      'provider', v_created_conn.provider,
      'destinationHost', p_destination_host
    )
  );

  return query
    select
      'ok'::text,
      v_created_conn.id,
      v_target_participant.id,
      v_target_participant.display_name,
      v_target_participant.kind,
      v_target_participant.owner_participant_id,
      v_created_conn.transport,
      v_created_conn.provider,
      v_created_conn.status,
      v_created_conn.destination_url,
      v_created_conn.created_at;
end;
$$;

drop function if exists private.list_workspace_connections();

create or replace function private.list_workspace_connections()
returns table (
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.participant_id,
    p.display_name,
    p.kind,
    p.owner_participant_id,
    c.transport,
    c.provider,
    c.status,
    c.destination_url,
    c.revoked_at,
    c.revoke_reason,
    c.created_at,
    c.updated_at,
    case
      when private.is_workspace_admin() then (
        select count(*)::integer
          from private.connection_secrets s
         where s.workspace_id = c.workspace_id
           and s.connection_id = c.id
           and s.purpose = 'inbound_verify'
           and s.revoked_at is null
           and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
      )
      else 0
    end as active_inbound_secret_count,
    case
      when private.is_workspace_admin() then (
        select count(*)::integer
          from private.connection_secrets s
         where s.workspace_id = c.workspace_id
           and s.connection_id = c.id
           and s.purpose = 'outbound_sign'
           and s.revoked_at is null
           and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp())
      )
      else 0
    end as active_outbound_secret_count,
    c.contact_id,
    c.delivery_payload_mode
  from public.connections c
  join public.participants p
    on p.workspace_id = c.workspace_id
   and p.id = c.participant_id
  where private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and c.workspace_id = private.current_workspace_id()
    and (
      private.is_workspace_admin()
      or (
        p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
        and c.transport = 'mcp'
        and c.contact_id is null
        and c.destination_url is null
        and c.delivery_payload_mode = 'full'
      )
    )
  order by c.created_at desc, c.id asc
$$;

drop function if exists private.get_workspace_connection(uuid);

create or replace function private.get_workspace_connection(
  p_connection_id uuid
)
returns table (
  outcome text,
  connection_id uuid,
  workspace_id uuid,
  participant_id uuid,
  participant_display_name text,
  participant_kind text,
  owner_participant_id uuid,
  transport text,
  provider text,
  status text,
  destination_url text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz,
  updated_at timestamptz,
  active_inbound_secret_count integer,
  active_outbound_secret_count integer,
  contact_id uuid,
  delivery_payload_mode text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_is_admin boolean := false;
  v_conn public.connections%rowtype;
  v_target public.participants%rowtype;
  v_in_count integer := 0;
  v_out_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  if p_connection_id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  v_is_admin := private.is_workspace_admin();

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id;

  if not found then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
    return;
  end if;

  if not v_is_admin then
    if v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full' then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::text, null::text, null::uuid, null::text, null::text, null::text, null::text, null::timestamptz, null::text, null::timestamptz, null::timestamptz, 0, 0, null::uuid, null::text;
      return;
    end if;
  else
    select count(*)::integer
      into v_in_count
      from private.connection_secrets s
     where s.workspace_id = v_conn.workspace_id
       and s.connection_id = v_conn.id
       and s.purpose = 'inbound_verify'
       and s.revoked_at is null
       and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp());

    select count(*)::integer
      into v_out_count
      from private.connection_secrets s
     where s.workspace_id = v_conn.workspace_id
       and s.connection_id = v_conn.id
       and s.purpose = 'outbound_sign'
       and s.revoked_at is null
       and (s.not_after is null or s.not_after > pg_catalog.clock_timestamp());
  end if;

  return query
    select
      'ok'::text,
      v_conn.id,
      v_conn.workspace_id,
      v_conn.participant_id,
      v_target.display_name,
      v_target.kind,
      v_target.owner_participant_id,
      v_conn.transport,
      v_conn.provider,
      v_conn.status,
      v_conn.destination_url,
      v_conn.revoked_at,
      v_conn.revoke_reason,
      v_conn.created_at,
      v_conn.updated_at,
      v_in_count,
      v_out_count,
      v_conn.contact_id,
      v_conn.delivery_payload_mode;
end;
$$;

create or replace function private.list_connection_credentials(
  p_connection_id uuid
)
returns table (
  credential_id uuid,
  workspace_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  rotated_from_credential_id uuid,
  rotated_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select
    c.id,
    c.workspace_id,
    c.connection_id,
    c.participant_id,
    c.token_prefix,
    c.token_hint,
    c.scopes,
    c.rotated_from_credential_id,
    c.rotated_at,
    c.expires_at,
    c.revoked_at,
    c.revoke_reason,
    c.created_at
  from private.credentials c
  join public.connections conn
    on conn.workspace_id = c.workspace_id
   and conn.id = c.connection_id
  join public.participants p
    on p.workspace_id = conn.workspace_id
   and p.id = conn.participant_id
  where private.current_principal_kind() = 'human'
    and private.current_auth_mode() is not distinct from 'jwt'
    and private.is_active_principal()
    and c.workspace_id = private.current_workspace_id()
    and c.connection_id = p_connection_id
    and c.usage = 'bearer'
    and (
      private.is_workspace_admin()
      or (
        c.token_prefix = 'nech_mcp_'
        and c.principal_kind = 'machine'
        and c.contact_id is null
        and conn.transport = 'mcp'
        and conn.contact_id is null
        and conn.destination_url is null
        and conn.delivery_payload_mode = 'full'
        and p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
      )
    )
  order by c.created_at desc, c.id asc
$$;

create or replace function private.revoke_connection_in_tx(
  p_connection_id uuid,
  p_reason text
)
returns table (
  outcome text,
  connection_id uuid,
  revoked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_conn public.connections%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_connection_id is null
     or (v_trimmed_reason is not null and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_conn
    from public.connections c
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id
     for no key update;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_conn.id is null then
    return query select 'connection_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full' then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  if v_conn.status = 'revoked' and v_conn.revoked_at is not null then
    return query select 'ok'::text, v_conn.id, v_conn.revoked_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update public.connections c
     set status = 'revoked',
         revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_trimmed_reason
   where c.workspace_id = v_workspace_id
     and c.id = p_connection_id;

  perform 1
    from private.connection_secrets s
   where s.workspace_id = v_workspace_id
     and s.connection_id = p_connection_id
     and s.revoked_at is null
   order by s.id asc
     for no key update;

  update private.connection_secrets s
     set revoked_at = v_now
   where s.workspace_id = v_workspace_id
     and s.connection_id = p_connection_id
     and s.revoked_at is null;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'connection.revoked',
    'connection',
    v_conn.id,
    pg_catalog.jsonb_build_object('reason', v_trimmed_reason)
  );

  return query select 'ok'::text, v_conn.id, v_now;
end;
$$;

create or replace function private.revoke_credential_in_tx(
  p_credential_id uuid,
  p_reason text
)
returns table (
  outcome text,
  credential_id uuid,
  revoked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_cred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or (v_trimmed_reason is not null and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_cred
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id
     for no key update;

  if v_cred.id is not null and v_cred.connection_id is not null then
    select *
      into v_conn
      from public.connections conn
     where conn.workspace_id = v_workspace_id
       and conn.id = v_cred.connection_id
       for share;
  end if;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_cred.id is null
     or v_cred.principal_kind <> 'machine'
     or v_cred.connection_id is null
     or v_cred.usage <> 'bearer' then
    return query select 'credential_unavailable'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if v_cred.token_prefix is distinct from 'nech_mcp_'
       or v_cred.contact_id is not null
       or v_conn.id is null
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full'
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  if v_cred.revoked_at is not null then
    return query select 'ok'::text, v_cred.id, v_cred.revoked_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.credentials c
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = v_trimmed_reason
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.revoked',
    'credential',
    v_cred.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_cred.connection_id,
      'reason', v_trimmed_reason
    )
  );

  return query select 'ok'::text, v_cred.id, v_now;
end;
$$;

create or replace function private.issue_oauth_authorization_code_in_tx(
  p_code_hash text,
  p_client_id uuid,
  p_connection_id uuid,
  p_redirect_uri text,
  p_resource text,
  p_code_challenge text,
  p_scopes text[]
)
returns table (
  outcome text,
  workspace_id uuid,
  connection_id uuid,
  scopes text[],
  expires_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_expires_at timestamptz;
  v_client private.oauth_clients%rowtype;
  v_conn public.connections%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if p_code_hash is null
     or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_client_id is null
     or p_connection_id is null
     or p_redirect_uri is null
     or pg_catalog.char_length(p_redirect_uri) < 1
     or pg_catalog.char_length(p_redirect_uri) > 2048
     or p_redirect_uri !~ '^https?://'
     or p_resource is null
     or pg_catalog.char_length(p_resource) < 1
     or pg_catalog.char_length(p_resource) > 2048
     or p_resource !~ '^https?://'
     or p_code_challenge is null
     or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_scopes is null
     or pg_catalog.cardinality(p_scopes) < 1
     or pg_catalog.cardinality(p_scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  foreach v_scope in array p_scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  select *
    into v_client
    from private.oauth_clients oc
   where oc.id = p_client_id
     for share;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = p_connection_id
     for share;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_client.id is null or v_client.revoked_at is not null then
    return query select 'invalid_client'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if not (v_clean_scopes <@ v_client.scopes) then
    return query select 'invalid_scope'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_conn.participant_id
     and p.revoked_at is null;
  v_target_found := found;

  if v_caller.role = 'member' then
    if not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full' then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
  else
    if v_conn.transport <> 'mcp'
       or not v_target_found
       or v_target.kind not in ('agent', 'service') then
      return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::text[], null::timestamptz;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_expires_at := v_now + interval '60 seconds';

  insert into private.oauth_authorization_codes (
    code_hash,
    client_id,
    workspace_id,
    connection_id,
    approved_by_participant_id,
    redirect_uri,
    resource,
    code_challenge,
    code_challenge_method,
    scopes,
    created_at,
    expires_at
  ) values (
    p_code_hash,
    v_client.id,
    v_workspace_id,
    v_conn.id,
    v_caller_id,
    p_redirect_uri,
    p_resource,
    p_code_challenge,
    'S256',
    v_clean_scopes,
    v_now,
    v_expires_at
  );

  perform private.record_oauth_audit(
    v_workspace_id,
    v_caller_id,
    'oauth.authorization_granted',
    'connection',
    v_conn.id,
    pg_catalog.jsonb_build_object(
      'clientId', v_client.id,
      'scopes', v_clean_scopes
    )
  );

  return query
    select
      'ok'::text,
      v_workspace_id,
      v_conn.id,
      v_clean_scopes,
      v_expires_at;
end;
$$;

create or replace function private.revoke_oauth_family_for_credential_in_tx(
  p_credential_id uuid,
  p_reason text
)
returns table (
  outcome text,
  family_id uuid,
  revoked_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_trimmed_reason text := case when p_reason is null then null else pg_catalog.btrim(p_reason) end;
  v_now timestamptz;
  v_family_id uuid;
  v_connection_id uuid;
  v_client_id uuid;
  v_conn public.connections%rowtype;
  v_cred private.credentials%rowtype;
  v_caller public.participants%rowtype;
  v_target public.participants%rowtype;
  v_caller_found boolean := false;
  v_target_found boolean := false;
  v_revoked_rt_count integer := 0;
  v_revoked_cred_count integer := 0;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or (
       v_trimmed_reason is not null
       and (pg_catalog.char_length(v_trimmed_reason) < 1 or pg_catalog.char_length(v_trimmed_reason) > 240)
     ) then
    return query select 'invalid_input'::text, null::uuid, null::timestamptz;
    return;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_cred
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = p_credential_id;

    if v_cred.id is null then
      return query select 'not_oauth'::text, null::uuid, null::timestamptz;
      return;
    end if;

    if v_cred.connection_id is not null then
      select *
        into v_conn
        from public.connections conn
       where conn.workspace_id = v_workspace_id
         and conn.id = v_cred.connection_id;
    end if;

    if v_conn.id is not null then
      select *
        into v_target
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.id = v_conn.participant_id;
      v_target_found := found;
    end if;

    if v_cred.token_prefix is distinct from 'nech_mcp_'
       or v_cred.principal_kind <> 'machine'
       or v_cred.contact_id is not null
       or v_conn.id is null
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full'
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  select r.family_id, r.connection_id, r.client_id
    into v_family_id, v_connection_id, v_client_id
    from private.oauth_refresh_tokens r
   where r.workspace_id = v_workspace_id
     and r.access_credential_id = p_credential_id;

  if v_family_id is null then
    return query select 'not_oauth'::text, null::uuid, null::timestamptz;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(v_family_id::text));

  perform 1
    from private.oauth_refresh_tokens r
   where r.family_id = v_family_id
   order by r.id asc
     for no key update;

  perform 1
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
   order by c.id asc
     for no key update;

  select *
    into v_cred
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  select *
    into v_conn
    from public.connections conn
   where conn.workspace_id = v_workspace_id
     and conn.id = v_connection_id
     for share;

  if v_conn.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_conn.participant_id])
     order by p.id asc
       for share;
  else
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       for share;
  end if;

  select *
    into v_caller
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.kind = 'human'
     and p.revoked_at is null;
  v_caller_found := found;

  if not v_caller_found or v_caller.role not in ('owner', 'admin', 'member') then
    return query select 'forbidden'::text, null::uuid, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    select *
      into v_target
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_conn.participant_id;
    v_target_found := found;
    if v_cred.id is null
       or v_cred.token_prefix is distinct from 'nech_mcp_'
       or v_cred.principal_kind <> 'machine'
       or v_cred.contact_id is not null
       or v_conn.id is null
       or v_conn.transport <> 'mcp'
       or v_conn.contact_id is not null
       or v_conn.destination_url is not null
       or v_conn.delivery_payload_mode <> 'full'
       or not v_target_found
       or v_target.kind <> 'agent'
       or v_target.owner_participant_id is distinct from v_caller_id
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::timestamptz;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();

  update private.oauth_refresh_tokens r
     set revoked_at = v_now,
         revocation_reason = coalesce(r.revocation_reason, 'credential_revoked')
   where r.family_id = v_family_id
     and r.revoked_at is null;
  get diagnostics v_revoked_rt_count = row_count;

  update private.credentials c
     set revoked_at = v_now,
         revoked_by_participant_id = v_caller_id,
         revoke_reason = coalesce(v_trimmed_reason, 'oauth_credential_revoked')
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.access_credential_id
         from private.oauth_refresh_tokens r
        where r.family_id = v_family_id
     )
     and c.revoked_at is null;
  get diagnostics v_revoked_cred_count = row_count;

  if v_revoked_rt_count > 0 or v_revoked_cred_count > 0 then
    perform private.record_oauth_audit(
      v_workspace_id,
      v_caller_id,
      'oauth.token_revoked',
      'oauth_session',
      v_family_id,
      pg_catalog.jsonb_build_object(
        'clientId', v_client_id,
        'connectionId', v_connection_id,
        'credentialId', p_credential_id,
        'reason', coalesce(v_trimmed_reason, 'credential_revoked')
      )
    );
  end if;

  return query select 'revoked'::text, v_family_id, v_now;
end;
$$;

drop function if exists private.issue_stream_ticket(text, uuid, timestamptz);
drop function if exists private.issue_stream_ticket(text, uuid, timestamptz, boolean);

create or replace function private.issue_stream_ticket(
  p_token_hash text,
  p_conversation_id uuid,
  p_stream_expires_at timestamptz,
  p_include_oversight boolean default false
)
returns table (
  outcome text,
  expires_at timestamptz,
  stream_expires_at timestamptz,
  include_oversight boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_participant_id uuid := private.current_participant_id();
  v_user_id uuid := private.current_user_id();
  v_include_oversight boolean := coalesce(p_include_oversight, false);
  v_now timestamptz;
  v_expires_at timestamptz;
  v_max_stream_expires timestamptz;
  v_stream_expires_at timestamptz;
begin
  if private.current_auth_mode() is distinct from 'jwt' then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or (v_include_oversight and p_conversation_id is not null) then
    return query select 'invalid_input'::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if private.current_principal_kind() is distinct from 'human'
     or v_workspace_id is null
     or v_participant_id is null
     or v_user_id is null
     or not private.is_active_principal()
     or not private.has_scope('messages:read') then
    return query select 'forbidden'::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  if p_conversation_id is not null
     and not private.is_conversation_member(v_workspace_id, p_conversation_id) then
    return query select 'conversation_unavailable'::text, null::timestamptz, null::timestamptz, false;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_max_stream_expires := v_now + interval '15 minutes';

  if p_stream_expires_at is null then
    v_stream_expires_at := v_max_stream_expires;
  elsif p_stream_expires_at <= v_now then
    return query select 'expired'::text, null::timestamptz, null::timestamptz, false;
    return;
  else
    v_stream_expires_at := least(v_max_stream_expires, p_stream_expires_at);
  end if;

  v_expires_at := least(v_now + interval '60 seconds', v_stream_expires_at);

  delete from private.stream_tickets
   where token_hash in (
     select st.token_hash
       from private.stream_tickets st
      where st.expires_at < v_now - interval '5 minutes'
      order by st.expires_at asc, st.token_hash asc
      limit 100
      for update skip locked
   );

  insert into private.stream_tickets (
    token_hash,
    workspace_id,
    participant_id,
    user_id,
    conversation_id,
    include_oversight,
    created_at,
    expires_at,
    stream_expires_at
  ) values (
    p_token_hash,
    v_workspace_id,
    v_participant_id,
    v_user_id,
    p_conversation_id,
    v_include_oversight,
    v_now,
    v_expires_at,
    v_stream_expires_at
  );

  return query select 'ok'::text, v_expires_at, v_stream_expires_at, v_include_oversight;
end;
$$;

drop function if exists private.consume_stream_ticket(text, uuid);

create or replace function private.consume_stream_ticket(
  p_token_hash text,
  p_workspace_id uuid
)
returns table (
  workspace_id uuid,
  participant_id uuid,
  user_id uuid,
  conversation_id uuid,
  stream_expires_at timestamptz,
  include_oversight boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  if p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_workspace_id is null then
    return;
  end if;

  return query
  with consumed as (
    update private.stream_tickets st
       set consumed_at = v_now
     where st.token_hash = p_token_hash
       and st.workspace_id = p_workspace_id
       and st.consumed_at is null
       and st.expires_at > v_now
       and st.stream_expires_at > v_now
       and not (st.include_oversight and st.conversation_id is not null)
       and exists (
         select 1
           from public.participants p
          where p.workspace_id = st.workspace_id
            and p.id = st.participant_id
            and p.kind = 'human'
            and p.user_id = st.user_id
            and p.revoked_at is null
       )
       and (
         st.conversation_id is null
         or exists (
           select 1
             from public.conversation_members cm
            where cm.workspace_id = st.workspace_id
              and cm.conversation_id = st.conversation_id
              and cm.participant_id = st.participant_id
              and cm.revoked_at is null
         )
       )
    returning
      st.workspace_id,
      st.participant_id,
      st.user_id,
      st.conversation_id,
      st.stream_expires_at,
      st.include_oversight
  )
  select
    c.workspace_id,
    c.participant_id,
    c.user_id,
    c.conversation_id,
    c.stream_expires_at,
    c.include_oversight
    from consumed c;
end;
$$;

create or replace function private.notify_realtime_row()
returns trigger
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_table text := tg_table_schema || '.' || tg_table_name;
  v_payload jsonb;
  v_root_message_id uuid;
  v_deleted_at timestamptz;
  v_sequence bigint;
begin
  if v_table = 'public.messages' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.created',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.id,
          'r', new.thread_root_message_id,
          's', new.sequence::text
        )
      );
    elsif tg_op = 'UPDATE' then
      if old.deleted_at is null and new.deleted_at is not null then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.deleted',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id,
            's', new.sequence::text
          )
        );
      elsif new.blocks is distinct from old.blocks then
        v_payload := pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            't', 'message.updated',
            'w', new.workspace_id,
            'c', new.conversation_id,
            'm', new.id,
            'r', new.thread_root_message_id,
            's', new.sequence::text
          )
        );
      else
        return null;
      end if;
    else
      return null;
    end if;
  elsif v_table = 'public.message_mentions' then
    if tg_op = 'INSERT' then
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
        from public.messages m
       where m.workspace_id = new.workspace_id
         and m.conversation_id = new.conversation_id
         and m.id = new.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'm', new.message_id,
          'r', v_root_message_id,
          's', v_sequence::text
        )
      );
    elsif tg_op = 'DELETE' then
      select m.thread_root_message_id, m.deleted_at, m.sequence
        into v_root_message_id, v_deleted_at, v_sequence
        from public.messages m
       where m.workspace_id = old.workspace_id
         and m.conversation_id = old.conversation_id
         and m.id = old.message_id;
      if not found or v_deleted_at is not null then
        return null;
      end if;
      v_payload := pg_catalog.jsonb_strip_nulls(
        pg_catalog.jsonb_build_object(
          't', 'message.updated',
          'w', old.workspace_id,
          'c', old.conversation_id,
          'm', old.message_id,
          'r', v_root_message_id,
          's', v_sequence::text
        )
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversation_members' then
    if tg_name = 'conversation_members_notify_realtime_read_cursor' then
      if tg_op = 'UPDATE' and new.last_read_sequence is distinct from old.last_read_sequence then
        v_payload := pg_catalog.jsonb_build_object(
          't', 'read_cursor.updated',
          'w', new.workspace_id,
          'c', new.conversation_id,
          'p', new.participant_id
        );
      else
        return null;
      end if;
    elsif tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', old.workspace_id,
        'c', old.conversation_id,
        'p', old.participant_id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.role is distinct from old.role) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'membership.changed',
        'w', new.workspace_id,
        'c', new.conversation_id,
        'p', new.participant_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.conversations' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', old.workspace_id,
        'c', old.id
      );
    elsif tg_op = 'UPDATE' and new.archived_at is distinct from old.archived_at then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'conversation.updated',
        'w', new.workspace_id,
        'c', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channels' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    elsif tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', old.workspace_id,
        'c', old.conversation_id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.slug is distinct from old.slug
        or new.name is distinct from old.name
        or new.purpose is distinct from old.purpose
        or new.instruction_version is distinct from old.instruction_version
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.channel_instruction_versions' then
    if tg_op = 'INSERT' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'channel.updated',
        'w', new.workspace_id,
        'c', new.conversation_id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.participants' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', old.workspace_id,
        'p', old.id
      );
    elsif tg_op = 'UPDATE' and (
      new.revoked_at is distinct from old.revoked_at
      or new.role is distinct from old.role
      or new.owner_participant_id is distinct from old.owner_participant_id
    ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.participant',
        'w', new.workspace_id,
        'p', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.connections' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.status is distinct from old.status or new.revoked_at is distinct from old.revoked_at) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.connection',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'public.contacts' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE' and (new.revoked_at is distinct from old.revoked_at or new.scopes is distinct from old.scopes or new.status is distinct from old.status) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.contact',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  elsif v_table = 'private.credentials' then
    if tg_op = 'DELETE' then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', old.workspace_id,
        'p', old.participant_id,
        'k', old.id
      );
    elsif tg_op = 'UPDATE'
      and (
        new.revoked_at is distinct from old.revoked_at
        or new.expires_at is distinct from old.expires_at
        or new.scopes is distinct from old.scopes
      ) then
      v_payload := pg_catalog.jsonb_build_object(
        't', 'auth.credential',
        'w', new.workspace_id,
        'p', new.participant_id,
        'k', new.id
      );
    else
      return null;
    end if;
  else
    raise exception 'unexpected realtime trigger table: %', v_table;
  end if;

  perform pg_catalog.pg_notify('nech_realtime', v_payload::text);
  return null;
end;
$$;

drop trigger if exists participants_notify_realtime on public.participants;
create trigger participants_notify_realtime
  after delete or update of revoked_at, role, owner_participant_id on public.participants
  for each row execute function private.notify_realtime_row();

create or replace function private.oversight_list_conversations_in_tx(
  p_kind text default null,
  p_agent_participant_id uuid default null,
  p_include_member boolean default false,
  p_cursor_activity_at timestamptz default null,
  p_cursor_id uuid default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_include_member boolean := coalesce(p_include_member, false);
  v_rows jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_cursor jsonb := null;
  v_count integer := 0;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::jsonb;
    return;
  end if;

  if p_kind is not null and p_kind not in ('public_channel', 'private_channel', 'dm', 'group_dm') then
    return query select 'invalid_input'::text, null::jsonb;
    return;
  end if;

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if p_agent_participant_id is not null and not exists (
      select 1
        from public.participants a
       where a.workspace_id = v_workspace_id
         and a.id = p_agent_participant_id
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    with owned_agents as (
      select p.id
        from public.participants p
       where p.workspace_id = v_workspace_id
         and p.kind in ('agent', 'service')
         and p.owner_participant_id = v_viewer_id
         and p.revoked_at is null
         and (p_agent_participant_id is null or p.id = p_agent_participant_id)
    ),
    candidate_conversations as (
      select
        c.id,
        c.workspace_id,
        c.kind,
        ch.slug,
        ch.name,
        ch.purpose,
        c.archived_at,
        c.last_sequence,
        c.created_at,
        c.updated_at,
        lm.id as latest_message_id,
        lm.sender_participant_id as latest_sender_id,
        lp.display_name as latest_sender_display_name,
        lp.handle as latest_sender_handle,
        lm.sequence as latest_sequence,
        lm.blocks as latest_blocks,
        lm.posted_at as last_message_at,
        coalesce(lm.posted_at, c.created_at) as activity_at,
        exists (
          select 1
            from public.conversation_members vm
           where vm.workspace_id = v_workspace_id
             and vm.conversation_id = c.id
             and vm.participant_id = v_viewer_id
             and vm.revoked_at is null
        ) as viewer_is_member,
        coalesce(
          (
            select pg_catalog.array_agg(cm.participant_id order by cm.participant_id asc)
              from public.conversation_members cm
              join owned_agents oa on oa.id = cm.participant_id
             where cm.workspace_id = v_workspace_id
               and cm.conversation_id = c.id
               and cm.revoked_at is null
          ),
          '{}'::uuid[]
        ) as owned_agent_ids
      from public.conversations c
      left join public.channels ch
        on ch.workspace_id = c.workspace_id
       and ch.conversation_id = c.id
      left join lateral (
        select m.id, m.sender_participant_id, m.sequence, m.blocks, m.posted_at
          from public.messages m
         where m.workspace_id = c.workspace_id
           and m.conversation_id = c.id
           and m.deleted_at is null
         order by m.sequence desc
         limit 1
      ) lm on true
      left join public.participants lp
        on lp.workspace_id = c.workspace_id
       and lp.id = lm.sender_participant_id
      where c.workspace_id = v_workspace_id
        and (p_kind is null or c.kind = p_kind)
        and exists (
          select 1
            from public.conversation_members cm
            join owned_agents oa on oa.id = cm.participant_id
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = c.id
             and cm.revoked_at is null
        )
    ),
    filtered as (
      select cc.*
        from candidate_conversations cc
       where (v_include_member or not cc.viewer_is_member)
         and (
           p_cursor_activity_at is null
           or p_cursor_id is null
           or cc.activity_at < p_cursor_activity_at
           or (cc.activity_at = p_cursor_activity_at and cc.id > p_cursor_id)
         )
       order by cc.activity_at desc, cc.id asc
       limit v_limit + 1
    ),
    numbered as (
      select f.*, pg_catalog.row_number() over (order by f.activity_at desc, f.id asc) as rn
        from filtered f
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'conversationId', pr.id,
              'workspaceId', pr.workspace_id,
              'kind', pr.kind,
              'slug', pr.slug,
              'name', pr.name,
              'purpose', pr.purpose,
              'archivedAt', pr.archived_at,
              'lastSequence', pr.last_sequence::text,
              'lastMessageAt', pr.last_message_at,
              'createdAt', pr.created_at,
              'updatedAt', pr.updated_at,
              'accessScope', case when pr.viewer_is_member then 'member' else 'agent_owner' end,
              'ownedAgentParticipantIds', pg_catalog.to_jsonb(pr.owned_agent_ids),
              'members', coalesce(
                (
                  select pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                      'participantId', mp.id,
                      'handle', mp.handle,
                      'displayName', mp.display_name,
                      'kind', mp.kind,
                      'workspaceRole', mp.role,
                      'conversationRole', mcm.role,
                      'ownerParticipantId', mp.owner_participant_id,
                      'active', mp.revoked_at is null
                    )
                    order by mp.handle asc, mp.id asc
                  )
                  from public.conversation_members mcm
                  join public.participants mp
                    on mp.workspace_id = mcm.workspace_id
                   and mp.id = mcm.participant_id
                  where mcm.workspace_id = pr.workspace_id
                    and mcm.conversation_id = pr.id
                    and mcm.revoked_at is null
                ),
                '[]'::jsonb
              ),
              'latestMessagePreview', case
                when pr.latest_message_id is null then null
                else pg_catalog.jsonb_build_object(
                  'messageId', pr.latest_message_id,
                  'senderParticipantId', pr.latest_sender_id,
                  'senderDisplayName', coalesce(pr.latest_sender_display_name, 'Participant'),
                  'senderHandle', pr.latest_sender_handle,
                  'sequence', pr.latest_sequence::text,
                  'snippet', pg_catalog.left(pg_catalog.btrim(util.extract_message_blocks_text(pr.latest_blocks)), 200),
                  'postedAt', pr.last_message_at
                )
              end
            )
            order by pr.rn asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      ),
      (
        select pg_catalog.jsonb_build_object(
          'activityAt', pr.activity_at,
          'id', pr.id
        )
        from page_rows pr
        order by pr.rn desc
        limit 1
      ),
      (select count(*)::integer from page_rows)
      into v_has_more, v_rows, v_next_cursor, v_count;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, pg_catalog.jsonb_build_object(
    'conversations', v_rows,
    'hasMore', v_has_more,
    'nextCursor', case when v_has_more then v_next_cursor else null end
  );
end;
$$;

create or replace function private.oversight_get_conversation_in_tx(
  p_conversation_id uuid
)
returns table (
  outcome text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_owned_agent_ids uuid[] := '{}'::uuid[];
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_conv jsonb;
  v_instructions jsonb := null;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    select coalesce(pg_catalog.array_agg(cm.participant_id order by cm.participant_id asc), '{}'::uuid[])
      into v_owned_agent_ids
      from public.conversation_members cm
      join public.participants a
        on a.workspace_id = cm.workspace_id
       and a.id = cm.participant_id
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.revoked_at is null
       and a.kind in ('agent', 'service')
       and a.owner_participant_id = v_viewer_id
       and a.revoked_at is null;

    if not v_is_member and pg_catalog.cardinality(v_owned_agent_ids) = 0 then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    select pg_catalog.jsonb_build_object(
      'conversationId', c.id,
      'workspaceId', c.workspace_id,
      'kind', c.kind,
      'slug', ch.slug,
      'name', ch.name,
      'purpose', ch.purpose,
      'archivedAt', c.archived_at,
      'lastSequence', c.last_sequence::text,
      'lastMessageAt', lm.posted_at,
      'createdAt', c.created_at,
      'updatedAt', c.updated_at,
      'accessScope', v_access_scope,
      'ownedAgentParticipantIds', pg_catalog.to_jsonb(v_owned_agent_ids),
      'members', coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'participantId', mp.id,
              'handle', mp.handle,
              'displayName', mp.display_name,
              'kind', mp.kind,
              'workspaceRole', mp.role,
              'conversationRole', mcm.role,
              'ownerParticipantId', mp.owner_participant_id,
              'active', mp.revoked_at is null
            )
            order by mp.handle asc, mp.id asc
          )
          from public.conversation_members mcm
          join public.participants mp
            on mp.workspace_id = mcm.workspace_id
           and mp.id = mcm.participant_id
          where mcm.workspace_id = c.workspace_id
            and mcm.conversation_id = c.id
            and mcm.revoked_at is null
        ),
        '[]'::jsonb
      ),
      'latestMessagePreview', case
        when lm.id is null then null
        else pg_catalog.jsonb_build_object(
          'messageId', lm.id,
          'senderParticipantId', lm.sender_participant_id,
          'senderDisplayName', coalesce(lp.display_name, 'Participant'),
          'senderHandle', lp.handle,
          'sequence', lm.sequence::text,
          'snippet', pg_catalog.left(pg_catalog.btrim(util.extract_message_blocks_text(lm.blocks)), 200),
          'postedAt', lm.posted_at
        )
      end
    )
    into v_conv
    from public.conversations c
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
    left join lateral (
      select m.id, m.sender_participant_id, m.sequence, m.blocks, m.posted_at
        from public.messages m
       where m.workspace_id = c.workspace_id
         and m.conversation_id = c.id
         and m.deleted_at is null
       order by m.sequence desc
       limit 1
    ) lm on true
    left join public.participants lp
      on lp.workspace_id = c.workspace_id
     and lp.id = lm.sender_participant_id
    where c.workspace_id = v_workspace_id
      and c.id = p_conversation_id;

    if v_conv is null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    if (v_conv ->> 'kind') in ('public_channel', 'private_channel') then
      select pg_catalog.jsonb_build_object(
        'conversationId', p_conversation_id,
        'latest', (
          select pg_catalog.jsonb_build_object(
            'id', iv.id,
            'conversationId', iv.conversation_id,
            'version', iv.version,
            'body', iv.body,
            'authorParticipantId', iv.author_participant_id,
            'authorDisplayName', coalesce(ap.display_name, 'Participant'),
            'createdAt', iv.created_at
          )
          from public.channel_instruction_versions iv
          left join public.participants ap
            on ap.workspace_id = iv.workspace_id
           and ap.id = iv.author_participant_id
          where iv.workspace_id = v_workspace_id
            and iv.conversation_id = p_conversation_id
          order by iv.version desc
          limit 1
        ),
        'versions', coalesce(
          (
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'id', iv.id,
                'conversationId', iv.conversation_id,
                'version', iv.version,
                'body', iv.body,
                'authorParticipantId', iv.author_participant_id,
                'authorDisplayName', coalesce(ap.display_name, 'Participant'),
                'createdAt', iv.created_at
              )
              order by iv.version desc
            )
            from public.channel_instruction_versions iv
            left join public.participants ap
              on ap.workspace_id = iv.workspace_id
             and ap.id = iv.author_participant_id
            where iv.workspace_id = v_workspace_id
              and iv.conversation_id = p_conversation_id
          ),
          '[]'::jsonb
        )
      )
      into v_instructions
      from public.channels ch
      where ch.workspace_id = v_workspace_id
        and ch.conversation_id = p_conversation_id;
    end if;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, pg_catalog.jsonb_build_object(
    'conversation', v_conv,
    'instructions', v_instructions
  );
end;
$$;

create or replace function private.oversight_list_messages_in_tx(
  p_conversation_id uuid,
  p_before_sequence bigint default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_has_more boolean := false;
  v_next_before bigint := null;
  v_messages jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    with matched as (
      select m.*, sp.display_name as sender_display_name, sp.handle as sender_handle
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and (m.thread_root_message_id is null or m.broadcast_to_channel)
         and (p_before_sequence is null or m.sequence < p_before_sequence)
       order by m.sequence desc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence desc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select min(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', coalesce((
                select count(*)::integer
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ), 0),
              'latestReplyAt', (
                select max(rm.posted_at)
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ),
              'latestReply', (
                select pg_catalog.jsonb_build_object(
                  'messageId', rm.id,
                  'senderParticipantId', rm.sender_participant_id,
                  'senderDisplayName', rp.display_name,
                  'senderHandle', rp.handle,
                  'snippet', pg_catalog.left(
                    pg_catalog.btrim(
                      pg_catalog.regexp_replace(util.extract_message_blocks_text(rm.blocks), '\s+', ' ', 'g')
                    ),
                    160
                  ),
                  'postedAt', rm.posted_at
                )
                from public.messages rm
                join public.participants rp
                  on rp.workspace_id = rm.workspace_id
                 and rp.id = rm.sender_participant_id
                where rm.workspace_id = pr.workspace_id
                  and rm.conversation_id = pr.conversation_id
                  and rm.thread_root_message_id = pr.id
                  and rm.deleted_at is null
                order by rm.sequence desc
                limit 1
              ),
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_before, v_messages;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'messages', v_messages,
    'hasMore', v_has_more,
    'nextBeforeSequence', case when v_has_more and v_next_before is not null then v_next_before::text else null end
  );
end;
$$;

create or replace function private.oversight_list_thread_in_tx(
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_after_sequence bigint default null,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_root jsonb;
  v_replies jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_after bigint := null;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null or p_thread_root_message_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    select pg_catalog.jsonb_build_object(
      'status', case when m.deleted_at is not null then 'deleted' when m.redacted_at is not null then 'redacted' else 'live' end,
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'senderHandle', sp.handle,
      'sequence', m.sequence::text,
      'kind', case when m.deleted_at is not null then 'message' else m.kind end,
      'requestId', case when m.deleted_at is not null then null else m.request_id end,
      'handoffId', case when m.deleted_at is not null then null else m.handoff_id end,
      'knowledgeRequestId', case when m.deleted_at is not null then null else m.knowledge_request_id end,
      'correlationId', case when m.deleted_at is not null then null else m.correlation_id end,
      'causationId', case when m.deleted_at is not null then null else m.causation_id end,
      'postedAt', m.posted_at,
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'replyCount', coalesce((
        select count(*)::integer
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ), 0),
      'latestReplyAt', (
        select max(rm.posted_at)
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ),
      'latestReply', null,
      'revisionCount', m.revision_count,
      'editedAt', m.edited_at,
      'deletedAt', m.deleted_at,
      'blocks', case when m.deleted_at is not null then '[]'::jsonb else m.blocks end,
      'mentions', case
        when m.deleted_at is not null then '[]'::jsonb
        else coalesce(
          (
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'participantId', mm.mentioned_participant_id,
                'handle', mp.handle,
                'displayName', mp.display_name,
                'source', mm.source
              )
              order by mm.mentioned_participant_id asc
            )
            from public.message_mentions mm
            join public.participants mp
              on mp.workspace_id = mm.workspace_id
             and mp.id = mm.mentioned_participant_id
            where mm.workspace_id = m.workspace_id
              and mm.conversation_id = m.conversation_id
              and mm.message_id = m.id
          ),
          '[]'::jsonb
        )
      end
    )
    into v_root
    from public.messages m
    join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
    where m.workspace_id = v_workspace_id
      and m.conversation_id = p_conversation_id
      and m.id = p_thread_root_message_id
      and m.thread_root_message_id is null;

    if v_root is null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'message_unavailable'::text, v_access_scope, null::jsonb;
      return;
    end if;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    with matched as (
      select m.*, sp.display_name as sender_display_name, sp.handle as sender_handle
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and m.thread_root_message_id = p_thread_root_message_id
         and (p_after_sequence is null or m.sequence > p_after_sequence)
       order by m.sequence asc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence asc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select max(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', 0,
              'latestReplyAt', null,
              'latestReply', null,
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_after, v_replies;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'root', v_root,
    'replies', v_replies,
    'hasMore', v_has_more,
    'nextAfterSequence', case when v_has_more and v_next_after is not null then v_next_after::text else null end
  );
end;
$$;

create or replace function private.oversight_list_revisions_in_tx(
  p_conversation_id uuid,
  p_message_id uuid
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_msg public.messages%rowtype;
  v_revisions jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null or p_message_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    select *
      into v_msg
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id;

    if not found or v_msg.deleted_at is not null or v_msg.redacted_at is not null or v_msg.kind <> 'message' then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'message_unavailable'::text, v_access_scope, null::jsonb;
      return;
    end if;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', r.id,
          'revisionNumber', r.revision_number,
          'previousBlocks', r.previous_blocks,
          'editedByParticipantId', r.edited_by_participant_id,
          'editedByDisplayName', ep.display_name,
          'createdAt', r.created_at
        )
        order by r.revision_number asc
      ),
      '[]'::jsonb
    )
    into v_revisions
    from public.message_revisions r
    join public.participants ep
      on ep.workspace_id = r.workspace_id
     and ep.id = r.edited_by_participant_id
    where r.workspace_id = v_workspace_id
      and r.conversation_id = p_conversation_id
      and r.message_id = p_message_id;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'messageId', v_msg.id,
    'conversationId', v_msg.conversation_id,
    'revisionCount', v_msg.revision_count,
    'currentBlocks', v_msg.blocks,
    'editedAt', v_msg.edited_at,
    'revisions', v_revisions
  );
end;
$$;

create or replace function private.oversight_list_entities_in_tx(
  p_conversation_id uuid,
  p_limit integer default 50
)
returns table (
  outcome text,
  access_scope text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_access_scope text;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_should_audit boolean := false;
  v_requests jsonb := '[]'::jsonb;
  v_handoffs jsonb := '[]'::jsonb;
  v_approvals jsonb := '[]'::jsonb;
  v_knowledge jsonb := '[]'::jsonb;
  v_memories jsonb := '[]'::jsonb;
  v_artefacts jsonb := '[]'::jsonb;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null then
    return query select 'conversation_unavailable'::text, null::text, null::jsonb;
    return;
  end if;

  v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::text, null::jsonb;
      return;
    end if;

    v_access_scope := case when v_is_member then 'member' else 'agent_owner' end;

    if v_access_scope = 'agent_owner' then
      insert into private.oversight_read_receipts (workspace_id, viewer_participant_id, conversation_id, last_audited_at)
      values (v_workspace_id, v_viewer_id, p_conversation_id, v_now)
      on conflict (workspace_id, viewer_participant_id, conversation_id) do update
        set last_audited_at = excluded.last_audited_at
        where private.oversight_read_receipts.last_audited_at <= excluded.last_audited_at - interval '15 minutes'
      returning true into v_should_audit;

      if coalesce(v_should_audit, false) then
        perform private.record_compliance_audit(
          v_workspace_id,
          v_viewer_id,
          'oversight.conversation_viewed',
          'conversation',
          p_conversation_id,
          pg_catalog.jsonb_build_object('accessScope', 'agent_owner')
        );
      end if;
    end if;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_requests
      from (
        select
          r.id,
          r.created_at,
          pg_catalog.jsonb_build_object(
            'id', r.id,
            'conversationId', r.conversation_id,
            'requesterParticipantId', r.requester_participant_id,
            'assigneeParticipantId', r.assignee_participant_id,
            'claimable', r.claimable,
            'requiredCapabilities', pg_catalog.to_jsonb(r.required_capabilities),
            'lease', case
              when r.claimable and r.assignee_participant_id is not null then pg_catalog.jsonb_build_object(
                'token', r.claim_lease_token,
                'expiresAt', r.claim_lease_expires_at
              )
              else null
            end,
            'title', r.title,
            'status', r.status,
            'awaiting', r.awaiting,
            'requiresReview', r.requires_review,
            'expiresAt', r.expires_at,
            'overdue', r.status in ('requested', 'accepted', 'needs_input') and r.expires_at <= v_now,
            'createdAt', r.created_at,
            'updatedAt', r.updated_at,
            'terminalAt', r.terminal_at,
            'correlationId', r.correlation_id,
            'transitionCount', r.transition_count
          ) as item
        from public.requests r
        where r.workspace_id = v_workspace_id
          and r.conversation_id = p_conversation_id
        order by r.created_at desc, r.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_handoffs
      from (
        select
          h.id,
          h.created_at,
          pg_catalog.jsonb_build_object(
            'id', h.id,
            'workspaceId', h.workspace_id,
            'conversationId', h.conversation_id,
            'requestId', h.request_id,
            'senderParticipantId', h.sender_participant_id,
            'senderDisplayName', sp.display_name,
            'recipientParticipantId', h.recipient_participant_id,
            'recipientDisplayName', rp.display_name,
            'status', h.status,
            'title', h.title,
            'objective', h.objective,
            'summary', h.summary,
            'expectedResult', h.expected_result,
            'decisions', h.decisions,
            'constraints', h.constraints,
            'openQuestions', h.open_questions,
            'citations', h.citations,
            'resultSummary', h.result_summary,
            'originMessageId', h.origin_message_id,
            'latestMessageId', h.latest_message_id,
            'closedAt', h.closed_at,
            'createdAt', h.created_at,
            'updatedAt', h.updated_at
          ) as item
        from public.handoffs h
        left join public.participants sp
          on sp.workspace_id = h.workspace_id
         and sp.id = h.sender_participant_id
        left join public.participants rp
          on rp.workspace_id = h.workspace_id
         and rp.id = h.recipient_participant_id
        where h.workspace_id = v_workspace_id
          and h.conversation_id = p_conversation_id
        order by h.created_at desc, h.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_approvals
      from (
        select
          a.id,
          a.created_at,
          pg_catalog.jsonb_build_object(
            'approvalId', a.id,
            'status', a.status,
            'action', a.action,
            'parameters', a.parameters,
            'parametersSha256', a.parameters_sha256,
            'conversationId', a.conversation_id,
            'requesterParticipantId', a.requester_participant_id,
            'requiredApproverParticipantId', a.required_approver_participant_id,
            'artefactVersionId', a.artefact_version_id,
            'artefactSha256', a.artefact_sha256,
            'requestId', a.request_id,
            'handoffId', a.handoff_id,
            'reason', a.reason,
            'consequences', a.consequences,
            'expiresAt', a.expires_at,
            'createdAt', a.created_at,
            'decidedAt', a.decided_at,
            'consumedAt', a.consumed_at,
            'terminalAt', a.terminal_at
          ) as item
        from public.approvals a
        where a.workspace_id = v_workspace_id
          and a.conversation_id = p_conversation_id
          and (
            v_access_scope = 'agent_owner'
            or a.artefact_version_id is null
            or exists (
              select 1
                from public.artefact_versions av
                join public.artefacts ar
                  on ar.workspace_id = av.workspace_id
                 and ar.id = av.artefact_id
               where av.workspace_id = a.workspace_id
                 and av.id = a.artefact_version_id
                 and ar.conversation_id = a.conversation_id
                 and (
                   ar.restricted_to_participant_id is null
                   or ar.restricted_to_participant_id = v_viewer_id
                 )
            )
          )
        order by a.created_at desc, a.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_knowledge
      from (
        select
          kr.id,
          kr.created_at,
          pg_catalog.jsonb_build_object(
            'id', kr.id,
            'conversationId', kr.conversation_id,
            'requesterParticipantId', kr.requester_participant_id,
            'recipientParticipantId', kr.recipient_participant_id,
            'question', kr.question,
            'purpose', kr.purpose,
            'domains', pg_catalog.to_jsonb(kr.domains),
            'sourcesRequested', kr.sources_requested,
            'followUpAllowed', kr.follow_up_allowed,
            'persistencePreference', kr.persistence_preference,
            'status', kr.status,
            'expiryTrigger', kr.expiry_trigger,
            'originMessageId', kr.origin_message_id,
            'correlationId', kr.correlation_id,
            'expiresAt', kr.expires_at,
            'overdue', kr.status = 'open' and kr.expires_at <= v_now,
            'createdAt', kr.created_at,
            'updatedAt', kr.updated_at,
            'terminalAt', kr.terminal_at,
            'responseOutcome', kresp.outcome
          ) as item
        from public.knowledge_requests kr
        left join public.knowledge_responses kresp
          on kresp.workspace_id = kr.workspace_id
         and kresp.knowledge_request_id = kr.id
        where kr.workspace_id = v_workspace_id
          and kr.conversation_id = p_conversation_id
        order by kr.created_at desc, kr.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by updated_at desc, id asc), '[]'::jsonb)
      into v_memories
      from (
        select
          mr.id,
          mr.updated_at,
          pg_catalog.jsonb_build_object(
            'id', mr.id,
            'workspaceId', mr.workspace_id,
            'scope', mr.scope,
            'conversationId', mr.conversation_id,
            'ownerParticipantId', mr.owner_participant_id,
            'kind', mr.kind,
            'status', mr.status,
            'origin', mr.origin,
            'currentVersion', mr.current_version,
            'title', mr.title,
            'summary', mr.summary,
            'body', mr.body,
            'tags', pg_catalog.to_jsonb(mr.tags),
            'knowledgeDomains', pg_catalog.to_jsonb(mr.knowledge_domains),
            'replacesMemoryId', mr.replaces_memory_id,
            'supersededByMemoryId', mr.superseded_by_memory_id,
            'confirmedByParticipantId', mr.confirmed_by_participant_id,
            'confirmedAt', mr.confirmed_at,
            'createdAt', mr.created_at,
            'updatedAt', mr.updated_at,
            'terminalAt', mr.terminal_at
          ) as item
        from public.memory_records mr
        where mr.workspace_id = v_workspace_id
          and (
            (mr.scope = 'conversation' and mr.conversation_id = p_conversation_id)
            or mr.scope = 'workspace'
          )
        order by mr.updated_at desc, mr.id asc
        limit v_limit
      ) sub;

    select coalesce(pg_catalog.jsonb_agg(item order by created_at desc, id asc), '[]'::jsonb)
      into v_artefacts
      from (
        select
          a.id,
          a.created_at,
          pg_catalog.jsonb_build_object(
            'id', a.id,
            'conversationId', a.conversation_id,
            'requestId', a.request_id,
            'sourceMessageId', a.source_message_id,
            'createdByParticipantId', a.created_by_participant_id,
            'title', a.title,
            'description', a.description,
            'latestVersionNumber', a.latest_version_number,
            'revokedAt', a.revoked_at,
            'revokedByParticipantId', a.revoked_by_participant_id,
            'revokeReason', a.revoke_reason,
            'isRestricted', a.restricted_to_participant_id is not null,
            'restricted', a.restricted_to_participant_id is not null,
            'restrictedToParticipantId', a.restricted_to_participant_id,
            'canDownload', (
              a.revoked_at is null
              and av.id is not null
              and av.revoked_at is null
              and av.scan_status = 'clean'
              and av.storage_deleted_at is null
              and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = v_viewer_id)
            ),
            'createdAt', a.created_at,
            'updatedAt', a.updated_at,
            'latestVersion', case
              when av.id is null then null
              else pg_catalog.jsonb_build_object(
                'id', av.id,
                'artefactId', av.artefact_id,
                'versionNumber', av.version_number,
                'uploadedByParticipantId', av.uploaded_by_participant_id,
                'filename', av.filename,
                'declaredMimeType', av.declared_mime_type,
                'detectedMimeType', av.detected_mime_type,
                'sizeBytes', av.size_bytes::integer,
                'sha256', av.sha256,
                'scanStatus', av.scan_status,
                'scanVerdict', av.scan_verdict,
                'scanEngine', av.scan_engine,
                'scannedAt', av.scanned_at,
                'revokedAt', av.revoked_at,
                'revokedByParticipantId', av.revoked_by_participant_id,
                'revokeReason', av.revoke_reason,
                'createdAt', av.created_at,
                'updatedAt', av.updated_at
              )
            end
          ) as item
        from public.artefacts a
        left join public.artefact_versions av
          on av.workspace_id = a.workspace_id
         and av.artefact_id = a.id
         and av.version_number = a.latest_version_number
        where a.workspace_id = v_workspace_id
          and a.conversation_id = p_conversation_id
          and (
            v_access_scope = 'agent_owner'
            or a.restricted_to_participant_id is null
            or a.restricted_to_participant_id = v_viewer_id
          )
        order by a.created_at desc, a.id asc
        limit v_limit
      ) sub;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'requests', v_requests,
    'handoffs', v_handoffs,
    'approvals', v_approvals,
    'knowledgeRequests', v_knowledge,
    'memories', v_memories,
    'artefacts', v_artefacts
  );
end;
$$;

create or replace function private.oversight_search_messages_in_tx(
  p_query text,
  p_conversation_id uuid default null,
  p_sender_participant_id uuid default null,
  p_agent_participant_id uuid default null,
  p_limit integer default 20
)
returns table (
  outcome text,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_trimmed text := case when p_query is null then '' else pg_catalog.btrim(p_query) end;
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_tsq tsquery;
  v_hits jsonb := '[]'::jsonb;
  v_hit_count integer := 0;
  v_is_member boolean := false;
  v_has_owned_agent boolean := false;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::jsonb;
    return;
  end if;

  if pg_catalog.char_length(v_trimmed) < 1 or pg_catalog.char_length(v_trimmed) > 256 then
    return query select 'invalid_input'::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is not null then
    v_is_member := private.is_conversation_member(v_workspace_id, p_conversation_id);
  end if;

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    if p_agent_participant_id is not null and not exists (
      select 1
        from public.participants a
       where a.workspace_id = v_workspace_id
         and a.id = p_agent_participant_id
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    if p_conversation_id is not null and not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
         and (p_agent_participant_id is null or a.id = p_agent_participant_id)
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'conversation_unavailable'::text, null::jsonb;
      return;
    end if;

    select exists (
      select 1
        from public.participants a
       where a.workspace_id = v_workspace_id
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
         and (p_agent_participant_id is null or a.id = p_agent_participant_id)
    ) into v_has_owned_agent;

    v_tsq := pg_catalog.websearch_to_tsquery('english', v_trimmed);
    if pg_catalog.numnode(v_tsq) > 0 and pg_catalog.querytree(v_tsq) not in ('', 'T') then
      with eligible_conversations as (
        select distinct cm.conversation_id
          from public.conversation_members cm
          join public.participants a
            on a.workspace_id = cm.workspace_id
           and a.id = cm.participant_id
         where cm.workspace_id = v_workspace_id
           and cm.revoked_at is null
           and a.kind in ('agent', 'service')
           and a.owner_participant_id = v_viewer_id
           and a.revoked_at is null
           and (p_agent_participant_id is null or a.id = p_agent_participant_id)
           and (p_conversation_id is null or cm.conversation_id = p_conversation_id)
        union
        select p_conversation_id as conversation_id
         where p_conversation_id is not null
           and v_is_member
           and p_agent_participant_id is null
      ),
      matched as (
        select
          m.id,
          m.conversation_id,
          c.kind as conversation_kind,
          ch.slug as channel_slug,
          ch.name as channel_name,
          m.sender_participant_id,
          sp.display_name as sender_display_name,
          m.sequence,
          m.kind,
          m.request_id,
          m.handoff_id,
          m.knowledge_request_id,
          m.correlation_id,
          m.causation_id,
          m.thread_root_message_id,
          m.broadcast_to_channel,
          m.posted_at,
          m.edited_at,
          m.blocks,
          pg_catalog.left(
            pg_catalog.btrim(
              pg_catalog.regexp_replace(util.extract_message_blocks_text(m.blocks), '\s+', ' ', 'g')
            ),
            240
          ) as snippet,
          pg_catalog.ts_rank_cd(
            case
              when pg_catalog.cardinality(m.search_vector_overflow) = 0 then m.search_vector
              else util.project_message_search_overflow(m.search_vector, m.search_vector_overflow, v_tsq)
            end,
            v_tsq
          ) as rank
        from public.messages m
        join eligible_conversations ec on ec.conversation_id = m.conversation_id
        join public.conversations c
          on c.workspace_id = m.workspace_id
         and c.id = m.conversation_id
        left join public.channels ch
          on ch.workspace_id = m.workspace_id
         and ch.conversation_id = m.conversation_id
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        where m.workspace_id = v_workspace_id
          and m.deleted_at is null
          and m.redacted_at is null
          and (p_sender_participant_id is null or m.sender_participant_id = p_sender_participant_id)
          and (
            (pg_catalog.cardinality(m.search_vector_overflow) = 0 and m.search_vector @@ v_tsq)
            or (
              pg_catalog.cardinality(m.search_vector_overflow) > 0
              and util.project_message_search_overflow(m.search_vector, m.search_vector_overflow, v_tsq) @@ v_tsq
            )
          )
        order by rank desc, m.posted_at desc, m.id asc
        limit v_limit
      )
      select
        coalesce(
          pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'messageId', m.id,
              'conversationId', m.conversation_id,
              'conversationKind', m.conversation_kind,
              'channelSlug', m.channel_slug,
              'channelName', m.channel_name,
              'senderParticipantId', m.sender_participant_id,
              'senderDisplayName', m.sender_display_name,
              'sequence', m.sequence::text,
              'kind', m.kind,
              'requestId', m.request_id,
              'handoffId', m.handoff_id,
              'knowledgeRequestId', m.knowledge_request_id,
              'correlationId', m.correlation_id,
              'causationId', m.causation_id,
              'threadRootMessageId', m.thread_root_message_id,
              'broadcastToChannel', m.broadcast_to_channel,
              'postedAt', m.posted_at,
              'editedAt', m.edited_at,
              'snippet', m.snippet,
              'blocks', m.blocks,
              'mentions', coalesce(
                (
                  select pg_catalog.jsonb_agg(
                    pg_catalog.jsonb_build_object(
                      'participantId', mm.mentioned_participant_id,
                      'handle', mp.handle,
                      'displayName', mp.display_name,
                      'source', mm.source
                    )
                    order by mm.mentioned_participant_id asc
                  )
                  from public.message_mentions mm
                  join public.participants mp
                    on mp.workspace_id = mm.workspace_id
                   and mp.id = mm.mentioned_participant_id
                  where mm.workspace_id = v_workspace_id
                    and mm.conversation_id = m.conversation_id
                    and mm.message_id = m.id
                ),
                '[]'::jsonb
              )
            )
            order by m.rank desc, m.posted_at desc, m.id asc
          ),
          '[]'::jsonb
        ),
        count(*)::integer
        into v_hits, v_hit_count
        from matched m;
    end if;

    if not (p_conversation_id is not null and v_is_member)
       and v_has_owned_agent then
      perform private.record_compliance_audit(
        v_workspace_id,
        v_viewer_id,
        'oversight.search_executed',
        'workspace',
        v_workspace_id,
        pg_catalog.jsonb_build_object(
          'accessScope', 'agent_owner',
          'conversationId', p_conversation_id,
          'agentParticipantId', p_agent_participant_id,
          'resultCount', v_hit_count
        )
      );
    end if;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, pg_catalog.jsonb_build_object(
    'query', v_trimmed,
    'hits', v_hits
  );
end;
$$;

create or replace function private.resolve_oversight_artefact_download_in_tx(
  p_artefact_id uuid,
  p_version_number integer default null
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
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_is_member boolean := false;
  v_art public.artefacts%rowtype;
  v_ver public.artefact_versions%rowtype;
  v_target_version integer;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  if p_artefact_id is null or (p_version_number is not null and p_version_number < 1) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
    return;
  end if;

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    select *
      into v_art
      from public.artefacts a
     where a.workspace_id = v_workspace_id
       and a.id = p_artefact_id;

    if not found then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    select exists (
      select 1
        from public.conversation_members vm
       where vm.workspace_id = v_workspace_id
         and vm.conversation_id = v_art.conversation_id
         and vm.participant_id = v_viewer_id
         and vm.revoked_at is null
    ) into v_is_member;

    if not v_is_member and not exists (
      select 1
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_art.conversation_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    ) then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if v_art.restricted_to_participant_id is not null
       and v_art.restricted_to_participant_id <> v_viewer_id then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      if v_is_member then
        return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      else
        return query select 'forbidden_restricted'::text, v_art.id, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      end if;
      return;
    end if;

    v_target_version := coalesce(p_version_number, v_art.latest_version_number);

    select *
      into v_ver
      from public.artefact_versions av
     where av.workspace_id = v_workspace_id
       and av.artefact_id = v_art.id
       and av.version_number = v_target_version;

    if not found then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_unavailable'::text, null::uuid, null::uuid, null::integer, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if v_art.revoked_at is not null or v_ver.revoked_at is not null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_revoked'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if v_ver.scan_status in ('pending', 'scanning') then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_not_ready'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if v_ver.scan_status = 'quarantined' or v_ver.storage_deleted_at is not null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_quarantined'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if v_ver.scan_status = 'scan_failed' then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'artefact_scan_failed'::text, v_art.id, v_ver.id, v_ver.version_number, null::text, null::text, null::text, null::text, null::text, null::bigint, null::text;
      return;
    end if;

    if not v_is_member then
      perform private.record_compliance_audit(
        v_workspace_id,
        v_viewer_id,
        'oversight.artefact_downloaded',
        'artefact',
        v_art.id,
        pg_catalog.jsonb_build_object(
          'accessScope', 'agent_owner',
          'conversationId', v_art.conversation_id,
          'versionId', v_ver.id,
          'versionNumber', v_ver.version_number,
          'sha256', v_ver.sha256
        )
      );
    end if;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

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

create or replace function private.verify_oversight_realtime_access_in_tx(
  p_conversation_ids uuid[] default '{}'::uuid[],
  p_approval_ids uuid[] default '{}'::uuid[]
)
returns table (
  outcome text,
  oversight_conversation_ids uuid[],
  visible_approval_ids uuid[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_viewer_id uuid := private.current_participant_id();
  v_prior_kind text := pg_catalog.current_setting('nech.principal_kind', true);
  v_oversight_convs uuid[] := '{}'::uuid[];
  v_visible_approvals uuid[] := '{}'::uuid[];
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, '{}'::uuid[], '{}'::uuid[];
    return;
  end if;

  begin
    perform pg_catalog.set_config('nech.principal_kind', 'oversight-reader', true);

    with owned_conversations as (
      select distinct cm.conversation_id
        from public.conversation_members cm
        join public.participants a
          on a.workspace_id = cm.workspace_id
         and a.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.revoked_at is null
         and a.kind in ('agent', 'service')
         and a.owner_participant_id = v_viewer_id
         and a.revoked_at is null
    )
    select coalesce(pg_catalog.array_agg(oc.conversation_id order by oc.conversation_id asc), '{}'::uuid[])
      into v_oversight_convs
      from owned_conversations oc
     where coalesce(pg_catalog.cardinality(p_conversation_ids), 0) = 0
        or oc.conversation_id = any(p_conversation_ids);

    if coalesce(pg_catalog.cardinality(p_approval_ids), 0) > 0 then
      select coalesce(pg_catalog.array_agg(distinct a.id order by a.id asc), '{}'::uuid[])
        into v_visible_approvals
        from public.approvals a
       where a.workspace_id = v_workspace_id
         and a.id = any(p_approval_ids)
         and not exists (
           select 1
             from public.conversation_members vm
            where vm.workspace_id = v_workspace_id
              and vm.conversation_id = a.conversation_id
              and vm.participant_id = v_viewer_id
              and vm.revoked_at is null
         )
         and exists (
           select 1
             from public.conversation_members cm
             join public.participants ag
               on ag.workspace_id = cm.workspace_id
              and ag.id = cm.participant_id
            where cm.workspace_id = v_workspace_id
              and cm.conversation_id = a.conversation_id
              and cm.revoked_at is null
              and ag.kind in ('agent', 'service')
              and ag.owner_participant_id = v_viewer_id
              and ag.revoked_at is null
         );
    end if;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_oversight_convs, v_visible_approvals;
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
    'private.oversight_read_receipts',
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

grant create on schema private to nech_oversight_reader, nech_audit_writer, nech_knowledge_writer, nech_connection_writer, nech_oauth_writer, nech_ticket_writer, nech_compliance_writer;

alter function private.record_participant_owner_audit() owner to nech_audit_writer;
alter function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) owner to nech_knowledge_writer;
alter function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer, boolean, uuid) owner to nech_knowledge_writer;
alter function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) owner to nech_connection_writer;
alter function private.list_workspace_connections() owner to nech_connection_writer;
alter function private.get_workspace_connection(uuid) owner to nech_connection_writer;
alter function private.list_connection_credentials(uuid) owner to nech_connection_writer;
alter function private.revoke_connection_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.revoke_credential_in_tx(uuid, text) owner to nech_connection_writer;
alter function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) owner to nech_oauth_writer;
alter function private.revoke_oauth_family_for_credential_in_tx(uuid, text) owner to nech_oauth_writer;
alter function private.issue_stream_ticket(text, uuid, timestamptz, boolean) owner to nech_ticket_writer;
alter function private.consume_stream_ticket(text, uuid) owner to nech_ticket_writer;
alter function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) owner to nech_oversight_reader;
alter function private.oversight_get_conversation_in_tx(uuid) owner to nech_oversight_reader;
alter function private.oversight_list_messages_in_tx(uuid, bigint, integer) owner to nech_oversight_reader;
alter function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) owner to nech_oversight_reader;
alter function private.oversight_list_revisions_in_tx(uuid, uuid) owner to nech_oversight_reader;
alter function private.oversight_list_entities_in_tx(uuid, integer) owner to nech_oversight_reader;
alter function private.oversight_search_messages_in_tx(text, uuid, uuid, uuid, integer) owner to nech_oversight_reader;
alter function private.resolve_oversight_artefact_download_in_tx(uuid, integer) owner to nech_oversight_reader;
alter function private.verify_oversight_realtime_access_in_tx(uuid[], uuid[]) owner to nech_oversight_reader;
alter function private.finalize_workspace_deletion_in_tx(uuid) owner to nech_compliance_writer;

revoke create on schema private from nech_oversight_reader, nech_audit_writer, nech_knowledge_writer, nech_connection_writer, nech_oauth_writer, nech_ticket_writer, nech_compliance_writer;

revoke all on function private.participants_assert_human_owner() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.record_participant_owner_audit() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.notify_realtime_row() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer, boolean, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_workspace_connections() from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.get_workspace_connection(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.list_connection_credentials(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_connection_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_credential_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.issue_stream_ticket(text, uuid, timestamptz, boolean) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.consume_stream_ticket(text, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
revoke all on function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_get_conversation_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_list_messages_in_tx(uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_list_revisions_in_tx(uuid, uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_list_entities_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.oversight_search_messages_in_tx(text, uuid, uuid, uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.resolve_oversight_artefact_download_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.verify_oversight_realtime_access_in_tx(uuid[], uuid[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
revoke all on function private.finalize_workspace_deletion_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer, nech_oversight_reader;

grant execute on function private.update_participant_profile_in_tx(boolean, text, boolean, text, boolean, text[], boolean, text[], integer) to nech_tenant;
grant execute on function private.admin_update_participant_profile_in_tx(uuid, boolean, text, boolean, text, boolean, text[], boolean, text[], integer, boolean, uuid) to nech_tenant;
grant execute on function private.create_connection_in_tx(uuid, text, text, text, text, text, text, text) to nech_tenant;
grant execute on function private.list_workspace_connections() to nech_tenant;
grant execute on function private.get_workspace_connection(uuid) to nech_tenant;
grant execute on function private.list_connection_credentials(uuid) to nech_tenant;
grant execute on function private.revoke_connection_in_tx(uuid, text) to nech_tenant;
grant execute on function private.revoke_credential_in_tx(uuid, text) to nech_tenant;
grant execute on function private.issue_oauth_authorization_code_in_tx(text, uuid, uuid, text, text, text, text[]) to nech_tenant;
grant execute on function private.revoke_oauth_family_for_credential_in_tx(uuid, text) to nech_tenant;
grant execute on function private.issue_stream_ticket(text, uuid, timestamptz, boolean) to nech_tenant;
grant execute on function private.consume_stream_ticket(text, uuid) to nech_runtime;
grant execute on function private.oversight_list_conversations_in_tx(text, uuid, boolean, timestamptz, uuid, integer) to nech_tenant;
grant execute on function private.oversight_get_conversation_in_tx(uuid) to nech_tenant;
grant execute on function private.oversight_list_messages_in_tx(uuid, bigint, integer) to nech_tenant;
grant execute on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) to nech_tenant;
grant execute on function private.oversight_list_revisions_in_tx(uuid, uuid) to nech_tenant;
grant execute on function private.oversight_list_entities_in_tx(uuid, integer) to nech_tenant;
grant execute on function private.oversight_search_messages_in_tx(text, uuid, uuid, uuid, integer) to nech_tenant;
grant execute on function private.resolve_oversight_artefact_download_in_tx(uuid, integer) to nech_tenant;
grant execute on function private.verify_oversight_realtime_access_in_tx(uuid[], uuid[]) to nech_tenant;
grant execute on function private.finalize_workspace_deletion_in_tx(uuid) to nech_worker;
