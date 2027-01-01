set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout','100ms',true);
  for attempt in 1..60 loop
    begin
      lock table private.credentials,
        public.conversations,
        public.channels,
        public.contacts,
        public.conversation_members,
        public.channel_instruction_versions,
        public.messages,
        public.message_mentions,
        public.message_revisions,
        public.message_reactions,
        public.thread_labels,
        public.thread_inbox_preferences,
        public.inbox_items,
        public.requests,
        public.request_dependencies,
        public.request_responses,
        public.request_transitions,
        public.artefacts,
        public.artefact_versions,
        public.knowledge_requests,
        public.knowledge_responses,
        public.memory_records,
        public.memory_versions,
        public.memory_conflicts,
        public.scheduled_messages,
        public.approvals,
        public.handoffs,
        public.handoff_exports,
        public.handoff_items,
        public.handoff_transitions,
        public.handoff_memories,
        public.invitations,
        private.message_artefact_refs,
        private.upload_addresses,
        private.pending_answers,
        private.mcp_event_subscriptions,
        private.stream_tickets in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout','5s',true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode='55P03';
end $$;

alter table private.credentials
  add column if not exists allowed_conversation_ids uuid[],
  add column if not exists sandbox_label text;

create or replace function private.sandbox_allowed_scopes()
returns text[] language sql immutable set search_path = '' as $$
  select array['messages:read','messages:send','requests:read','requests:write',
    'artefacts:read','artefacts:write','knowledge:read','knowledge:write','memory:read','memory:write']::text[]
$$;

alter table private.credentials
  drop constraint if exists credentials_token_prefix_check,
  drop constraint if exists credentials_sandbox_check,
  drop constraint if exists credentials_sandbox_label_check;
alter table private.credentials add constraint credentials_token_prefix_check
  check (token_prefix is null or token_prefix in ('nech_pat_', 'nech_mcp_', 'nech_ext_', 'nech_sbx_')) not valid;
alter table private.credentials add constraint credentials_sandbox_check check (
  (allowed_conversation_ids is not null) = (token_prefix is not distinct from 'nech_sbx_')
  and (allowed_conversation_ids is null or (
    cardinality(allowed_conversation_ids) between 1 and 20
    and array_position(allowed_conversation_ids,null) is null
    and expires_at is not null and principal_kind = 'machine' and connection_id is not null
    and usage = 'bearer' and rotated_from_credential_id is null
    and cardinality(scopes) between 1 and 10 and scopes <@ private.sandbox_allowed_scopes()
  ))
) not valid;
alter table private.credentials add constraint credentials_sandbox_label_check check (
  sandbox_label is null or (allowed_conversation_ids is not null
    and char_length(sandbox_label) between 1 and 80 and sandbox_label ~ '[^[:space:]]'
    and sandbox_label !~ '[[:cntrl:]]')
) not valid;

create or replace function private.lookup_credential_v2(p_token_hash text)
returns table (credential_id uuid, workspace_id uuid, participant_id uuid, connection_id uuid,
  contact_id uuid, principal_kind text, scopes text[], revoked_at timestamptz, expires_at timestamptz,
  contact_status text, allowed_conversation_ids uuid[], sandbox_label text)
language sql volatile security definer set search_path = '' as $$
  select l.*, c.allowed_conversation_ids, c.sandbox_label
    from private.lookup_credential(p_token_hash) l
    join private.credentials c on c.id = l.credential_id and c.workspace_id = l.workspace_id
$$;

create or replace function private.is_sandbox_credential()
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  credential uuid := private.current_credential_id();
begin
  if credential is null then return false; end if;
  return exists (select 1 from private.credentials c
    where c.id = credential and c.allowed_conversation_ids is not null);
end $$;

create or replace function private.is_conversation_allowed_for_credential(p_workspace_id uuid,p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.current_credential_id() is null or exists (
    select 1 from private.credentials c
     where c.id = private.current_credential_id() and c.workspace_id = p_workspace_id
       and (c.allowed_conversation_ids is null or p_conversation_id = any(c.allowed_conversation_ids)))
$$;

create or replace function private.member_conversation_ids()
returns setof uuid language sql volatile security definer set search_path = '' as $$
  select cm.conversation_id
    from public.conversation_members cm
   where (select private.is_active_principal())
     and cm.workspace_id = (select private.current_workspace_id())
     and cm.participant_id = (select private.current_participant_id())
     and cm.revoked_at is null
     and ((select not private.is_sandbox_credential()) or
       (cm.role <> 'guest' and private.is_conversation_allowed_for_credential(cm.workspace_id,cm.conversation_id)))
$$;

create or replace function private.is_conversation_member(p_workspace_id uuid,p_conversation_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select p_workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.is_conversation_allowed_for_credential(p_workspace_id,p_conversation_id)
    and private.is_active_member_of(p_workspace_id,p_conversation_id,private.current_participant_id())
$$;

create or replace function private.lock_sandbox_channels(w uuid, p uuid, ids uuid[])
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  perform 1 from public.conversations c where c.workspace_id=w and c.id=any(ids)
    and c.archived_at is null order by c.id for share;
  get diagnostics n = row_count;
  if n <> cardinality(ids) then return false; end if;
  perform 1 from public.conversation_members m where m.workspace_id=w and m.participant_id=p
    and m.conversation_id=any(ids) and m.revoked_at is null and m.role <> 'guest'
    order by m.conversation_id for share;
  get diagnostics n = row_count;
  return n = cardinality(ids);
end $$;

grant execute on function private.current_connection_id() to nech_connection_writer;
grant execute on function private.lock_active_credential(uuid,uuid) to nech_connection_writer;
grant execute on function private.is_workspace_writable(uuid) to nech_connection_writer;

create or replace function private.can_manage_sandbox(c uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_active_principal() and not private.is_sandbox_credential() and exists (
    select 1 from public.connections conn
    join public.participants target on target.workspace_id=conn.workspace_id and target.id=conn.participant_id
    join public.participants actor on actor.workspace_id=conn.workspace_id and actor.id=private.current_participant_id()
    where conn.workspace_id=private.current_workspace_id() and conn.id=c
      and conn.status='active' and conn.revoked_at is null and conn.contact_id is null
      and target.kind in ('agent','service') and target.revoked_at is null
      and ((private.current_principal_kind()='machine' and c=private.current_connection_id() and actor.id=target.id)
        or (private.current_principal_kind()='human' and private.current_auth_mode()='jwt'
          and private.may_act_as_participant(actor.id,actor.role,target.kind,target.owner_participant_id))))
$$;

create or replace function private.create_sandbox_token(
  p_connection_id uuid, ids uuid[], requested text[], ttl integer, label text, digest text)
returns table(outcome text, credential_id uuid, connection_id uuid, participant_id uuid,
  expires_at timestamptz, created_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  c uuid := coalesce(p_connection_id,private.current_connection_id());
  machine boolean := private.current_principal_kind()='machine';
  source private.credentials%rowtype;
  n integer;
begin
  outcome := 'forbidden';
  if private.can_manage_sandbox(c) is not true or not private.is_workspace_writable(w)
     or (requested <@ private.sandbox_allowed_scopes()) is not true then return next; return; end if;
  if cardinality(ids) not between 1 and 20 or ids is null
     or cardinality(ids) <> (select count(distinct i) from unnest(ids) i)
     or cardinality(requested) not between 1 and 10
     or cardinality(requested) <> (select count(distinct s) from unnest(requested) s)
     or ttl is null or ttl not between 300 and 86400
     or (label is not null and (length(label)>80 or label !~ '[^[:space:]]' or label ~ '[[:cntrl:]]'))
     or digest is null or digest !~ '^[0-9a-f]{64}$' then
    outcome := 'invalid_input'; return next; return;
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then return next; return; end if;
  perform pg_catalog.pg_advisory_xact_lock(9260,pg_catalog.hashtext(w::text));
  select k.* into source from private.credentials k
    where k.workspace_id=w and k.connection_id=c and k.usage='bearer' and k.principal_kind='machine'
      and k.allowed_conversation_ids is null and k.revoked_at is null
      and (not machine or k.id=private.current_credential_id()) and requested <@ k.scopes
      and (k.expires_at is null or k.expires_at>clock_timestamp())
    order by k.expires_at desc,k.id limit 1 for share;
  if not found then return next; return; end if;
  perform 1 from public.connections x where x.workspace_id=w and x.id=c
    and x.participant_id=source.participant_id for share;
  if not found then return next; return; end if;
  perform 1 from public.participants x where x.workspace_id=w and x.id in (actor,source.participant_id)
    order by x.id for share;
  if private.can_manage_sandbox(c) is not true or not private.lock_sandbox_channels(w,source.participant_id,ids)
    then return next; return; end if;
  created_at := clock_timestamp();
  if source.expires_at <= created_at then return next; return; end if;
  select count(*) filter (where k.connection_id=c) into n from private.credentials k
    where k.workspace_id=w and k.allowed_conversation_ids is not null and k.revoked_at is null
      and k.expires_at>create_sandbox_token.created_at having count(*)<50;
  if n is null or n>=20 then outcome := 'conflict'; return next; return; end if;
  connection_id := c;
  participant_id := source.participant_id;
  expires_at := least(created_at+make_interval(secs=>ttl),source.expires_at);
  insert into private.credentials as k(workspace_id,participant_id,connection_id,principal_kind,
    token_prefix,token_hash,scopes,expires_at,created_at,created_by_participant_id,allowed_conversation_ids,sandbox_label)
    values(w,source.participant_id,c,'machine','nech_sbx_',digest,requested,expires_at,created_at,actor,ids,label)
    returning k.id into credential_id;
  outcome := 'ok'; return next;
end $$;

create or replace function private.list_sandbox_tokens(p_connection_id uuid,include_inactive boolean)
returns table(outcome text, credential_id uuid, connection_id uuid, participant_id uuid, label text,
  scopes text[], allowed_conversation_ids uuid[], expires_at timestamptz, revoked_at timestamptz, created_at timestamptz,active boolean)
language plpgsql security definer set search_path = '' as $$
declare c uuid := coalesce(p_connection_id,private.current_connection_id());
begin
  if private.current_principal_kind() not in ('human','machine') or private.is_sandbox_credential()
     or not private.is_active_principal() or (c is not null and not private.can_manage_sandbox(c)) then
    outcome := 'forbidden'; return next; return;
  end if;
  return query select 'ok'::text,k.id,k.connection_id,k.participant_id,k.sandbox_label,k.scopes,
      k.allowed_conversation_ids,k.expires_at,k.revoked_at,k.created_at,
      k.revoked_at is null and k.expires_at>statement_timestamp()
    from private.credentials k
   where k.workspace_id=private.current_workspace_id() and k.allowed_conversation_ids is not null
     and (c is null or k.connection_id=c) and private.can_manage_sandbox(k.connection_id)
     and (include_inactive or (k.revoked_at is null and k.expires_at>statement_timestamp()))
   order by k.created_at desc,k.id;
end $$;

create or replace function private.revoke_sandbox_token(p_id uuid)
returns table(outcome text) language plpgsql security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  c uuid;
  p uuid;
begin
  outcome := 'forbidden';
  if private.is_sandbox_credential() or private.current_principal_kind() not in ('human','machine')
     or not private.is_active_principal() then return next; return; end if;
  if private.current_principal_kind()='machine' and not private.lock_active_credential(w,private.current_credential_id())
    then return next; return; end if;
  select k.connection_id,k.participant_id into c,p from private.credentials k
    where k.workspace_id=w and k.id=p_id and k.allowed_conversation_ids is not null for no key update;
  if not found then return next; return; end if;
  perform 1 from public.connections x where x.workspace_id=w and x.id=c for share;
  perform 1 from public.participants x where x.workspace_id=w and x.id in (p,private.current_participant_id())
    order by x.id for share;
  if private.can_manage_sandbox(c) is not true then return next; return; end if;
  update private.credentials k set revoked_at=clock_timestamp(),revoked_by_participant_id=private.current_participant_id()
    where k.id=p_id and k.workspace_id=w and k.revoked_at is null;
  outcome := 'ok'; return next;
end $$;

grant create on schema private to nech_auth_helper;
alter function private.sandbox_allowed_scopes() owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.sandbox_allowed_scopes() from public, anon, authenticated, service_role;
grant execute on function private.sandbox_allowed_scopes() to nech_adapter_writer, nech_artefact_writer, nech_audit_reader, nech_audit_writer, nech_auth_helper, nech_billing_writer, nech_bootstrap_writer, nech_compliance_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_governance_writer, nech_handoff_writer, nech_knowledge_writer, nech_mcp_events_writer, nech_memory_writer, nech_message_writer, nech_oauth_writer, nech_oversight_reader, nech_request_writer, nech_tenant, nech_ticket_writer, nech_worker;

grant create on schema private to nech_auth_helper;
alter function private.lookup_credential_v2(text) owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.lookup_credential_v2(text) from public, anon, authenticated, service_role;
grant execute on function private.lookup_credential_v2(text) to nech_runtime;

grant create on schema private to nech_auth_helper;
alter function private.is_sandbox_credential() owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.is_sandbox_credential() from public, anon, authenticated, service_role;
grant execute on function private.is_sandbox_credential() to nech_adapter_writer, nech_artefact_writer, nech_audit_reader, nech_audit_writer, nech_auth_helper, nech_billing_writer, nech_bootstrap_writer, nech_compliance_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_governance_writer, nech_handoff_writer, nech_knowledge_writer, nech_mcp_events_writer, nech_memory_writer, nech_message_writer, nech_oauth_writer, nech_oversight_reader, nech_request_writer, nech_tenant, nech_ticket_writer, nech_worker;

grant create on schema private to nech_auth_helper;
alter function private.is_conversation_allowed_for_credential(uuid,uuid) owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.is_conversation_allowed_for_credential(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.is_conversation_allowed_for_credential(uuid,uuid) to nech_adapter_writer, nech_artefact_writer, nech_audit_reader, nech_audit_writer, nech_auth_helper, nech_billing_writer, nech_bootstrap_writer, nech_compliance_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_governance_writer, nech_handoff_writer, nech_knowledge_writer, nech_mcp_events_writer, nech_memory_writer, nech_message_writer, nech_oauth_writer, nech_oversight_reader, nech_request_writer, nech_tenant, nech_ticket_writer, nech_worker;

grant create on schema private to nech_message_writer;
alter function private.lock_sandbox_channels(uuid,uuid,uuid[]) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.lock_sandbox_channels(uuid,uuid,uuid[]) from public, anon, authenticated, service_role;
grant execute on function private.lock_sandbox_channels(uuid,uuid,uuid[]) to nech_connection_writer;

grant create on schema private to nech_connection_writer;
alter function private.can_manage_sandbox(uuid) owner to nech_connection_writer;
revoke create on schema private from nech_connection_writer;
revoke all on function private.can_manage_sandbox(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_manage_sandbox(uuid) to nech_connection_writer;

grant create on schema private to nech_connection_writer;
alter function private.create_sandbox_token(uuid,uuid[],text[],integer,text,text) owner to nech_connection_writer;
revoke create on schema private from nech_connection_writer;
revoke all on function private.create_sandbox_token(uuid,uuid[],text[],integer,text,text) from public, anon, authenticated, service_role;
grant execute on function private.create_sandbox_token(uuid,uuid[],text[],integer,text,text) to nech_tenant;

grant create on schema private to nech_connection_writer;
alter function private.list_sandbox_tokens(uuid,boolean) owner to nech_connection_writer;
revoke create on schema private from nech_connection_writer;
revoke all on function private.list_sandbox_tokens(uuid,boolean) from public, anon, authenticated, service_role;
grant execute on function private.list_sandbox_tokens(uuid,boolean) to nech_tenant;

grant create on schema private to nech_connection_writer;
alter function private.revoke_sandbox_token(uuid) owner to nech_connection_writer;
revoke create on schema private from nech_connection_writer;
revoke all on function private.revoke_sandbox_token(uuid) from public, anon, authenticated, service_role;
grant execute on function private.revoke_sandbox_token(uuid) to nech_tenant;

grant execute on function private.current_credential_id() to nech_compliance_writer;
create or replace function private.sandbox_conversation_ids()
returns setof uuid language sql volatile security definer set search_path = '' as $$
  select private.member_conversation_ids() where private.is_sandbox_credential()
$$;

grant create on schema private to nech_auth_helper;
alter function private.sandbox_conversation_ids() owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.sandbox_conversation_ids() from public, anon, authenticated, service_role;
grant execute on function private.sandbox_conversation_ids() to nech_adapter_writer, nech_artefact_writer, nech_audit_reader, nech_audit_writer, nech_auth_helper, nech_billing_writer, nech_bootstrap_writer, nech_compliance_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_governance_writer, nech_handoff_writer, nech_knowledge_writer, nech_mcp_events_writer, nech_memory_writer, nech_message_writer, nech_oauth_writer, nech_oversight_reader, nech_request_writer, nech_tenant, nech_ticket_writer, nech_worker;

drop policy if exists sandbox_access on public.conversations;
create policy sandbox_access on public.conversations as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.channels;
create policy sandbox_access on public.channels as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.contacts;
create policy sandbox_access on public.contacts as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.conversation_members;
create policy sandbox_access on public.conversation_members as restrictive for all to nech_adapter_writer, nech_artefact_writer, nech_audit_reader, nech_audit_writer, nech_billing_writer, nech_bootstrap_writer, nech_compliance_writer, nech_connect_writer, nech_connection_writer, nech_delivery_writer, nech_governance_writer, nech_handoff_writer, nech_knowledge_writer, nech_mcp_events_writer, nech_memory_writer, nech_message_writer, nech_oauth_writer, nech_oversight_reader, nech_request_writer, nech_tenant, nech_ticket_writer, nech_worker
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.channel_instruction_versions;
create policy sandbox_access on public.channel_instruction_versions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.messages;
create policy sandbox_access on public.messages as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.message_mentions;
create policy sandbox_access on public.message_mentions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.message_revisions;
create policy sandbox_access on public.message_revisions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.message_reactions;
create policy sandbox_access on public.message_reactions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.thread_labels;
create policy sandbox_access on public.thread_labels as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.thread_inbox_preferences;
create policy sandbox_access on public.thread_inbox_preferences as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.inbox_items;
create policy sandbox_access on public.inbox_items as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.requests;
create policy sandbox_access on public.requests as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.request_dependencies;
create policy sandbox_access on public.request_dependencies as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.request_responses;
create policy sandbox_access on public.request_responses as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.request_transitions;
create policy sandbox_access on public.request_transitions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.artefacts;
create policy sandbox_access on public.artefacts as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.artefact_versions;
create policy sandbox_access on public.artefact_versions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.knowledge_requests;
create policy sandbox_access on public.knowledge_requests as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.knowledge_responses;
create policy sandbox_access on public.knowledge_responses as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.memory_records;
create policy sandbox_access on public.memory_records as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.memory_versions;
create policy sandbox_access on public.memory_versions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or memory_id in (select memory_records.id from public.memory_records));

drop policy if exists sandbox_access on public.memory_conflicts;
create policy sandbox_access on public.memory_conflicts as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or memory_id in (select memory_records.id from public.memory_records));

drop policy if exists sandbox_access on public.scheduled_messages;
create policy sandbox_access on public.scheduled_messages as restrictive for all to public
  using ((select not private.is_sandbox_credential()) );

drop policy if exists sandbox_access on public.approvals;
create policy sandbox_access on public.approvals as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.handoffs;
create policy sandbox_access on public.handoffs as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.handoff_exports;
create policy sandbox_access on public.handoff_exports as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.handoff_items;
create policy sandbox_access on public.handoff_items as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.handoff_transitions;
create policy sandbox_access on public.handoff_transitions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.handoff_memories;
create policy sandbox_access on public.handoff_memories as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on public.invitations;
create policy sandbox_access on public.invitations as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on private.message_artefact_refs;
create policy sandbox_access on private.message_artefact_refs as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on private.upload_addresses;
create policy sandbox_access on private.upload_addresses as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on private.pending_answers;
create policy sandbox_access on private.pending_answers as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_access on private.mcp_event_subscriptions;
create policy sandbox_access on private.mcp_event_subscriptions as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or (credential_id = private.current_credential_id() and conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids)));

drop policy if exists sandbox_access on private.stream_tickets;
create policy sandbox_access on private.stream_tickets as restrictive for all to public
  using ((select not private.is_sandbox_credential()) or conversation_id in (select private.sandbox_conversation_ids() as sandbox_conversation_ids));

drop policy if exists sandbox_membership on public.conversation_members;
create policy sandbox_membership on public.conversation_members as restrictive for all to nech_auth_helper
  using ((select not private.is_sandbox_credential()) or
    private.is_conversation_allowed_for_credential(workspace_id,conversation_id));

create or replace function private.lock_scheduled_connection(w uuid,p uuid,c uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  token_id uuid;
  allowed boolean;
begin
  select a.id, 'messages:send'=any(a.scopes) into token_id,allowed from private.credentials a
    where a.workspace_id=w and a.connection_id=c and a.participant_id=p and a.principal_kind='machine'
      and a.allowed_conversation_ids is null and a.revoked_at is null and (a.expires_at is null or a.expires_at>clock_timestamp())
    order by a.created_at desc,a.id limit 1 for share;
  if not private.lock_active_connection(w,c) or token_id is null then return 'connection_revoked'; end if;
  if allowed is not true then return 'scope_revoked'; end if;
  perform pg_catalog.set_config('nech.credential_id',token_id::text,true);
  return null;
end $$;

create or replace function private.schedule_message_in_tx(
  c uuid, request_key text, content_hash text, body jsonb, root uuid, broadcast boolean,
  mentions uuid[], harness text, deadline timestamptz, received_at timestamptz default statement_timestamp()
)
returns table(outcome text,scheduled_message_id uuid,status text,replayed boolean)
language plpgsql security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  source_id uuid := case when private.current_principal_kind() = 'machine' then private.current_connection_id() end;
  prior public.scheduled_messages%rowtype;
  problem text;
  checked_at timestamptz;
begin
  outcome := 'forbidden';
  if private.is_sandbox_credential() or private.lock_scheduling_caller() is not true then return next; return; end if;
  if not util.are_valid_client_text_blocks(body) or deadline is null or broadcast is null or mentions is null
     or cardinality(mentions) > 50 or request_key is null or length(request_key) > 256 or request_key !~ '[^[:space:]]'
     or content_hash is null or content_hash !~ '^[a-f0-9]{64}$'
     or (harness is not null and (source_id is null or not private.is_valid_sender_harness(harness))) then
    outcome := 'invalid_input'; return next; return;
  end if;
  problem := private.check_scheduled_target(c,root,broadcast,mentions);
  if problem is not null then
    if problem in ('invalid_mentions','policy_blocked','thread_deleted') then outcome := 'invalid_input'; end if;
    return next; return;
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(w::text,84));
  select * into prior from public.scheduled_messages s where s.workspace_id=w and s.sender_participant_id=p and s.idempotency_key=request_key;
  if found then
    if (prior.conversation_id,prior.payload_hash,prior.send_at,prior.source_connection_id) is distinct from
       (c,content_hash,deadline,source_id) then outcome := 'conflict'; return next; return; end if;
    return query select 'ok',prior.id,prior.status,true; return;
  end if;
  checked_at := clock_timestamp();
  if received_at is null or deadline < received_at + interval '50 seconds' or deadline > received_at + interval '720 hours'
     or deadline < checked_at + interval '45 seconds' or deadline > checked_at + interval '720 hours' then
    outcome := 'invalid_input'; return next; return;
  end if;
  if (select count(*) >= 250 or count(*) filter (where s.sender_participant_id=p) >= 50
      from public.scheduled_messages s where s.workspace_id=w and s.status='pending') then
    outcome := 'limit'; return next; return;
  end if;
  insert into public.scheduled_messages(workspace_id,conversation_id,sender_participant_id,source_connection_id,
    thread_root_message_id,broadcast_to_channel,blocks,mention_participant_ids,sender_harness,send_at,idempotency_key,payload_hash)
    values(w,c,p,source_id,root,broadcast,body,mentions,harness,deadline,request_key,content_hash)
    returning id into scheduled_message_id;
  return query select 'ok',scheduled_message_id,'pending',false;
end $$;

create or replace function private.rotate_credential_in_tx(
  p_credential_id uuid,
  p_token_hash text,
  p_token_hint text,
  p_overlap_seconds integer
)
returns table (
  outcome text,
  new_credential_id uuid,
  old_credential_id uuid,
  connection_id uuid,
  participant_id uuid,
  token_prefix text,
  token_hint text,
  scopes text[],
  old_expires_at timestamptz,
  old_revoked_at timestamptz,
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
  v_now timestamptz;
  v_old private.credentials%rowtype;
  v_pred private.credentials%rowtype;
  v_conn public.connections%rowtype;
  v_new private.credentials%rowtype;
  v_caller public.participants%rowtype;
  v_caller_found boolean := false;
  v_target public.participants%rowtype;
  v_target_found boolean := false;
  v_has_successor boolean;
  v_scope text;
  v_clean_scopes text[] := '{}'::text[];
  v_allowed_scopes text[] := private.participant_scopes();
  v_pred_id uuid;
  v_pred_revoked boolean := false;
  v_new_expires_at timestamptz;
  v_old_expires_at timestamptz;
  v_old_revoked_at timestamptz;
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_caller_id is null then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if p_credential_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_hint is null
     or p_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_overlap_seconds is null
     or p_overlap_seconds < 0
     or p_overlap_seconds > 604800 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select c.rotated_from_credential_id
    into v_pred_id
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_pred_id is not null then
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = any(array[p_credential_id, v_pred_id])
     order by c.id asc
       for no key update;
  else
    perform 1
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = p_credential_id
       for no key update;
  end if;

  select *
    into v_old
    from private.credentials c
   where c.workspace_id = v_workspace_id
     and c.id = p_credential_id;

  if v_old.id is not null and v_old.connection_id is not null then
    select *
      into v_conn
      from public.connections c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.connection_id
       for share;
  end if;

  if v_old.id is not null then
    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = any(array[v_caller_id, v_old.participant_id])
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
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.id is null then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select *
    into v_target
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_old.participant_id;
  v_target_found := found;

  if not v_target_found
     or not private.may_act_as_participant(v_caller_id, v_caller.role, v_target.kind, v_target.owner_participant_id) then
    return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_caller.role = 'member' then
    if v_old.principal_kind <> 'machine'
       or v_old.usage <> 'bearer'
       or v_old.contact_id is not null
       or v_old.connection_id is null
       or v_conn.id is null
       or v_conn.contact_id is not null
       or v_target.revoked_at is not null then
      return query select 'forbidden'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
  end if;

  if v_old.principal_kind <> 'machine'
     or v_old.usage <> 'bearer'
     or v_old.allowed_conversation_ids is not null
     or v_old.token_prefix = 'nech_mcp_'
     or v_old.connection_id is null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_conn.id is null
     or v_conn.status <> 'active'
     or v_conn.revoked_at is not null
     or not v_target_found
     or v_target.revoked_at is not null then
    return query select 'connection_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  select exists (
    select 1
      from private.credentials s
     where s.workspace_id = v_workspace_id
       and s.rotated_from_credential_id = v_old.id
  )
    into v_has_successor;

  if v_has_successor then
    return query select 'already_rotated'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.revoked_at is not null
     or (v_old.expires_at is not null and v_old.expires_at <= v_now) then
    return query select 'credential_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  if v_old.scopes is null
     or pg_catalog.cardinality(v_old.scopes) < 1
     or pg_catalog.cardinality(v_old.scopes) > pg_catalog.cardinality(v_allowed_scopes) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
    return;
  end if;

  foreach v_scope in array v_old.scopes loop
    if v_scope is null
       or not (v_scope = any(v_allowed_scopes))
       or v_scope = any(v_clean_scopes) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text[], null::timestamptz, null::timestamptz, null::timestamptz;
      return;
    end if;
    v_clean_scopes := pg_catalog.array_append(v_clean_scopes, v_scope);
  end loop;

  if v_old.rotated_from_credential_id is not null then
    select *
      into v_pred
      from private.credentials c
     where c.workspace_id = v_workspace_id
       and c.id = v_old.rotated_from_credential_id;

    if v_pred.id is not null and v_pred.revoked_at is null then
      update private.credentials c
         set revoked_at = v_now,
             revoked_by_participant_id = v_caller_id,
             revoke_reason = 'superseded_by_rotation'
       where c.workspace_id = v_workspace_id
         and c.id = v_pred.id;
      v_pred_revoked := true;
    end if;
  end if;

  v_new_expires_at := case
    when v_old.expires_at is null then null
    when v_old.expires_at > v_old.created_at then
      greatest(v_old.expires_at, v_now + (v_old.expires_at - v_old.created_at))
    else v_old.expires_at
  end;

  insert into private.credentials (
    workspace_id,
    participant_id,
    connection_id,
    contact_id,
    principal_kind,
    usage,
    token_prefix,
    token_hash,
    token_hint,
    scopes,
    expires_at,
    created_by_participant_id,
    rotated_from_credential_id,
    created_at,
    updated_at
  ) values (
    v_workspace_id,
    v_old.participant_id,
    v_old.connection_id,
    null,
    'machine',
    'bearer',
    'nech_pat_',
    p_token_hash,
    p_token_hint,
    v_clean_scopes,
    v_new_expires_at,
    v_caller_id,
    v_old.id,
    v_now,
    v_now
  )
  returning * into v_new;

  if p_overlap_seconds = 0 then
    v_old_expires_at := v_old.expires_at;
    v_old_revoked_at := v_now;
    update private.credentials c
       set revoked_at = v_now,
           rotated_at = v_now,
           revoked_by_participant_id = v_caller_id,
           revoke_reason = 'rotated_immediate'
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  else
    v_old_expires_at := least(
      coalesce(v_old.expires_at, 'infinity'::timestamptz),
      v_now + pg_catalog.make_interval(secs => p_overlap_seconds)
    );
    v_old_revoked_at := null;
    update private.credentials c
       set expires_at = v_old_expires_at,
           rotated_at = v_now
     where c.workspace_id = v_workspace_id
       and c.id = v_old.id;
  end if;

  perform private.record_connection_audit(
    v_workspace_id,
    v_caller_id,
    'credential.rotated',
    'credential',
    v_new.id,
    pg_catalog.jsonb_build_object(
      'connectionId', v_old.connection_id,
      'participantId', v_target.id,
      'ownerParticipantId', v_target.owner_participant_id,
      'rotatedFromCredentialId', v_old.id,
      'overlapSeconds', p_overlap_seconds,
      'predecessorRevoked', v_pred_revoked
    )
  );

  return query
    select
      'ok'::text,
      v_new.id,
      v_old.id,
      v_new.connection_id,
      v_new.participant_id,
      v_new.token_prefix,
      v_new.token_hint,
      v_new.scopes,
      v_old_expires_at,
      v_old_revoked_at,
      v_new.created_at;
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
    and c.usage = 'bearer' and c.allowed_conversation_ids is null
    and (
      private.is_workspace_admin()
      or (
        c.principal_kind = 'machine'
        and c.contact_id is null
        and conn.contact_id is null
        and p.kind = 'agent'
        and p.owner_participant_id = private.current_participant_id()
        and p.revoked_at is null
      )
    )
  order by c.created_at desc, c.id asc
$$;

create or replace function private.prepare_mcp_event_subscription_in_tx_v2(
  p_id text,
  p_owner_key text,
  p_event_name text,
  p_conversation_id uuid,
  p_bound_scopes text[],
  p_thread_root_message_id uuid,
  p_roots_only boolean
)
returns table (
  outcome text,
  resolved_payload_mode text,
  existing_secret_sha256 text,
  existing_secret_key_id text,
  existing_secret_iv bytea,
  existing_secret_ciphertext bytea,
  existing_secret_auth_tag bytea
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_kind text := private.current_principal_kind();
  v_conn uuid := private.current_connection_id();
  v_contact uuid := private.current_contact_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_req_scope text;
  v_payload_mode text := 'full';
  v_conn_mode text;
  v_active_count integer := 0;
  v_existing private.mcp_event_subscriptions%rowtype;
begin
  if v_ws is null
     or not private.is_conversation_allowed_for_credential(v_ws,p_conversation_id)
     or v_actor is null
     or v_kind not in ('human', 'machine', 'external-contact')
     or private.current_auth_mode() = 'adapter'
     or not private.is_active_principal() then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if (v_kind <> 'human' and not private.lock_active_credential(v_ws, private.current_credential_id()))
     or (v_kind = 'machine' and not private.lock_active_connection(v_ws, v_conn)) then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if not private.is_workspace_writable(v_ws) then
    return query select 'workspace_read_only'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  p_bound_scopes := private.mcp_subscription_scopes(v_ws,
    case when v_kind <> 'human' then private.current_credential_id() end, p_bound_scopes);
  v_req_scope := private.mcp_event_scope(p_event_name);
  if v_req_scope is null or p_bound_scopes is null or (v_req_scope = any(p_bound_scopes)) is not true then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_ws
       and p.id = v_actor
       and p.revoked_at is null
  ) then
    return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  if v_kind = 'machine' then
    select c.delivery_payload_mode
      into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws
       and c.id = v_conn
       and c.participant_id = v_actor
       and c.status = 'active'
       and c.revoked_at is null;
    if not found then
      return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
    if v_conn_mode = 'pointer' then
      v_payload_mode := 'pointer';
    end if;
  elsif v_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_ws
         and ct.id = v_contact
         and ct.participant_id = v_actor
         and ct.status = 'active'
         and ct.revoked_at is null
         and v_req_scope = any(ct.scopes)
    ) then
      return query select 'forbidden'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
    v_payload_mode := 'pointer';
  end if;

  if p_conversation_id is not null then
    if not exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_ws
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = v_actor
         and cm.revoked_at is null
    ) then
      return query select 'conversation_unavailable'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
      return;
    end if;
  end if;

  if (p_event_name not in ('message.created', 'message.mentioned') and (p_roots_only or p_thread_root_message_id is not null))
     or (p_thread_root_message_id is not null and (p_roots_only or not exists (
       select 1 from public.messages m
        where m.workspace_id = v_ws and m.conversation_id = p_conversation_id
          and m.id = p_thread_root_message_id and m.thread_root_message_id is null
          and m.deleted_at is null and m.redacted_at is null
          and private.mcp_event_message_accessible(v_ws, p_conversation_id, v_actor, m.id,
            v_kind, v_contact, p_bound_scopes, p_event_name)
     ))) then
    return query select 'conversation_unavailable'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9250, pg_catalog.hashtext(v_ws::text || ':' || p_owner_key));

  select count(*)::integer
    into v_active_count
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.owner_key = p_owner_key
     and s.id <> p_id
     and s.revoked_at is null
     and s.expires_at > v_now
     and private.subscription_access_continues(s.workspace_id, s.credential_id);

  if v_active_count >= 32 then
    return query select 'cap_reached'::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea;
    return;
  end if;

  select *
    into v_existing
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = p_id
     and s.owner_key = p_owner_key
   for update;

  if found then
    return query select
      'ok'::text,
      v_payload_mode,
      v_existing.secret_sha256,
      v_existing.secret_key_id,
      v_existing.secret_iv,
      v_existing.secret_ciphertext,
      v_existing.secret_auth_tag;
    return;
  end if;

  return query select 'ok'::text, v_payload_mode, null::text, null::text, null::bytea, null::bytea, null::bytea;
end;
$$;

reset lock_timeout;
