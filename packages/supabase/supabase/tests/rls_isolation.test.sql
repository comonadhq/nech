begin;

select plan(1413);
select ok(not has_table_privilege('nech_tenant','private.channel_sync_credentials','SELECT'),'[control:sync-rls] tenants cannot read keys');
select ok(not has_table_privilege('nech_tenant','public.channel_sync_deliveries','UPDATE'),'only a decision may release a held delivery');
select ok(not has_function_privilege('nech_worker_runtime','private.approve_channel_sync_delivery_in_tx(uuid)','EXECUTE'),'workers cannot approve');


savepoint sandbox;
grant usage on schema extensions to nech_tenant;
insert into public.workspaces(id,slug,name) values ('75000000-0000-4000-8000-000000000001','sandbox-test','Sandbox');
insert into public.participants(id,workspace_id,kind,role,display_name) values
  ('75000000-0000-4000-8000-000000000002','75000000-0000-4000-8000-000000000001','service','member','Invoices');
insert into public.connections(id,workspace_id,participant_id,transport,provider) values
  ('75000000-0000-4000-8000-000000000003','75000000-0000-4000-8000-000000000001','75000000-0000-4000-8000-000000000002','rest','test');
insert into public.conversations(id,workspace_id,kind) values
  ('75000000-0000-4000-8000-000000000004','75000000-0000-4000-8000-000000000001','private_channel'),
  ('75000000-0000-4000-8000-000000000005','75000000-0000-4000-8000-000000000001','public_channel');
insert into public.channels(workspace_id,conversation_id,slug,name)
  select workspace_id,id,'room-'||id,'Invoices' from public.conversations where workspace_id='75000000-0000-4000-8000-000000000001';
select is((select count(*) from public.channels where workspace_id='75000000-0000-4000-8000-000000000001' and group_path is null),2::bigint,'existing channels are ungrouped');
select throws_ok($$update public.channels set group_path='ops//billing' where workspace_id='75000000-0000-4000-8000-000000000001'$$,'23514',null,'empty segment');
update public.channels set group_path='ops/billing' where workspace_id='75000000-0000-4000-8000-000000000001';
insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
  select workspace_id,id,'75000000-0000-4000-8000-000000000002','member' from public.conversations where workspace_id='75000000-0000-4000-8000-000000000001';
insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_prefix,token_hash,scopes,allowed_conversation_ids,expires_at)
  select '75000000-0000-4000-8000-000000000006',workspace_id,participant_id,id,'machine','nech_sbx_',repeat('b',64),
    array['messages:read'],'{75000000-0000-4000-8000-000000000004}',now()+interval '1 hour'
  from public.connections where id='75000000-0000-4000-8000-000000000003';
set local role nech_tenant;
set local nech.workspace_id='75000000-0000-4000-8000-000000000001';
set local nech.participant_id='75000000-0000-4000-8000-000000000002';
set local nech.connection_id='75000000-0000-4000-8000-000000000003';
set local nech.credential_id='75000000-0000-4000-8000-000000000006';
set local nech.principal_kind='machine';
set local nech.allowed_conversation_ids='75000000-0000-4000-8000-000000000005';
select is((select count(*) from public.channels where util.channel_group_matches_prefix(group_path,'ops/')),1::bigint,'[control:group-rls] same group does not extend sandbox');
select is((select count(*) from private.list_discoverable_public_channels_v2()),0::bigint,'sandbox discovery excludes other channels');
select ok(not util.channel_group_matches_prefix('ops-legacy','ops'),'whole segments');
select ok(not util.channel_group_matches_prefix('ops/billing','%'),'no wildcards');
select is((select count(*) from public.channels),1::bigint,'[control:sandbox-rls] a public Channel stays hidden even with a different hint');
select is((select count(*) from public.conversations),1::bigint,'[control:sandbox-rls] one Conversation');
select is((select count(*) from public.conversation_members),1::bigint,'[control:sandbox-rls] one membership');
select is((select outcome from private.revoke_sandbox_token(private.current_credential_id())),'forbidden','[control:sandbox-rls] no token management');
rollback to sandbox;



select is(
  (
    select count(*)::integer
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private')
      and c.relkind = 'r'
      and c.relrowsecurity = true
      and c.relforcerowsecurity = true
  ),
  84,
  '[control:pgtap-workspace-isolation] [control:b06-sql-rls] [control:b07-sql-rls] [control:b08-sql-rls] [control:b09-sql-roles] [control:b10-sql-roles] [control:b11-sql-roles] [control:b12-sql-roles] [control:b13-sql-roles] [control:b14-sql-roles] [control:b15-sql-roles] all 84 tables enable and force RLS'
);

select is(
  (
    select count(*)::integer
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'channel_members'
  ),
  0,
  'no channel_members table exists'
);

select is(
  (
    select count(*)::integer
    from pg_roles
    where rolname in ('nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer', 'nech_connect_writer', 'nech_governance_writer', 'nech_adapter_writer', 'nech_billing_writer', 'nech_compliance_writer', 'nech_mcp_events_writer', 'nech_oversight_reader')
      and rolsuper = false
      and rolbypassrls = false
      and rolinherit = false
  ),
  25,
  'all 25 restricted roles lack superuser, bypassrls, and inherit'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_ticket_writer'
  ),
  false,
  'nech_ticket_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_connection_writer'
  ),
  false,
  'nech_connection_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_delivery_writer'
  ),
  false,
  'nech_delivery_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_oauth_writer'
  ),
  false,
  'nech_oauth_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_request_writer'
  ),
  false,
  'nech_request_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_artefact_writer'
  ),
  false,
  'nech_artefact_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_handoff_writer'
  ),
  false,
  'nech_handoff_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_knowledge_writer'
  ),
  false,
  'nech_knowledge_writer cannot log in directly'
);

select is(
  (
    select rolcanlogin
    from pg_roles
    where rolname = 'nech_memory_writer'
  ),
  false,
  'nech_memory_writer cannot log in directly'
);

select is(
  (
    select count(*)::integer
    from pg_tables
    where schemaname in ('public', 'private')
      and tableowner in ('nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer', 'nech_connect_writer', 'nech_governance_writer', 'nech_adapter_writer', 'nech_billing_writer', 'nech_compliance_writer', 'nech_mcp_events_writer', 'nech_oversight_reader')
  ),
  0,
  'restricted roles own zero tables'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.prosecdef = true
      and pg_get_userbyid(p.proowner) not in ('nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer', 'nech_connect_writer', 'nech_governance_writer', 'nech_adapter_writer', 'nech_billing_writer', 'nech_compliance_writer', 'nech_mcp_events_writer', 'nech_oversight_reader', 'nech_audit_reader')
  ),
  0,
  'every private SECURITY DEFINER function is owned by an allowed nech writer/helper role'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'anon'
      and table_schema in ('public', 'private')
  ),
  0,
  'anon holds zero privileges on public and private tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'authenticated'
      and table_schema in ('public', 'private')
  ),
  0,
  'authenticated holds zero privileges on public and private tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_runtime'
      and table_schema in ('public', 'private')
  ),
  0,
  'unbound nech_runtime holds zero privileges on public and private tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'audit_events'
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer', 'nech_connect_writer', 'nech_governance_writer', 'nech_adapter_writer', 'nech_oversight_reader')
  ),
  0,
  'ordinary and runtime roles hold zero privileges on audit_events'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-000000000001', 'pgtap-ws-a', 'Workspace A'),
  ('10000000-0000-4000-8000-000000000002', 'pgtap-ws-b', 'Workspace B');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'human', 'owner', '30000000-0000-4000-8000-000000000001', 'Alice'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'agent', 'member', null, 'Agent A'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'external_contact', 'contact', null, 'Guest A'),
  ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000002', 'human', 'owner', '30000000-0000-4000-8000-000000000002', 'Bob');

update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-000000000001'
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and id = '20000000-0000-4000-8000-000000000002';

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'mcp', 'chatgpt');

insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'guest@external.test', array['messages:send', 'messages:read']);

insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', null, 'machine', '1111111111111111111111111111111111111111111111111111111111111111', array['messages:send', 'messages:read']),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', null, '50000000-0000-4000-8000-000000000001', 'external-contact', '2222222222222222222222222222222222222222222222222222222222222222', array['messages:send', 'messages:read']);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'public_channel', 1),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'private_channel', 1),
  ('70000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'public_channel', 1);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'general', 'General'),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'private-a', 'Private A'),
  ('70000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'general', 'General B');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'owner', 'authorised', 0),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'guest', 'authorised', 0),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'owner', 'authorised', 0),
  ('10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004', 'owner', 'authorised', 0);

insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
  ('80000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 1, 'k-a1', 'h-a1', '[{"type":"text","text":"hello a1"}]'::jsonb),
  ('80000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 1, 'k-a2', 'h-a2', '[{"type":"text","text":"secret a2"}]'::jsonb),
  ('80000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004', 1, 'k-b1', 'h-b1', '[{"type":"text","text":"secret b1"}]'::jsonb);

insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status) values
  ('90000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'message.appended', 'pending'),
  ('90000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', 'message.appended', 'pending'),
  ('90000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '80000000-0000-4000-8000-000000000003', 'message.appended', 'pending');

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_id in (
      '80000000-0000-4000-8000-000000000001',
      '80000000-0000-4000-8000-000000000002',
      '80000000-0000-4000-8000-000000000003'
    )
  ),
  3,
  'messages trigger records audit_events rows atomically'
);

select throws_ok(
  $$insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 'member')$$,
  '23503',
  null,
  'workspace-qualified FK rejects cross-workspace conversation membership'
);

select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 2, 'bad-fk', 'h', '[{"type":"text","text":"bad-fk"}]'::jsonb)$$,
  '23503',
  null,
  'workspace-qualified FK rejects cross-workspace message sender'
);

select throws_ok(
  $$insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002')$$,
  '23503',
  null,
  'composite message FK rejects inbox_items pairing another conversation message'
);

select throws_ok(
  $$insert into public.outbox_events (workspace_id, conversation_id, message_id, event_type)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'message.appended')$$,
  '23503',
  null,
  'composite message FK rejects outbox_events pairing another conversation message'
);

select throws_ok(
  $$insert into public.deliveries (workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, expires_at)
    values ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', now() + interval '24 hours')$$,
  '23503',
  null,
  'composite outbox FK rejects deliveries pairing mismatched outbox and message'
);

select throws_ok(
  $$update public.audit_events set event_type = 'tampered' where entity_id = '80000000-0000-4000-8000-000000000001'$$,
  '42501',
  'audit_events is append-only',
  'append-only trigger blocks UPDATE on audit_events even for privileged role'
);

select throws_ok(
  $$delete from public.audit_events where entity_id = '80000000-0000-4000-8000-000000000001'$$,
  '42501',
  'audit_events is append-only',
  'append-only trigger blocks DELETE on audit_events even for privileged role'
);

grant usage on schema extensions to nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_delivery_writer;

savepoint b17_controls;
grant usage on schema extensions to nech_connect_writer, nech_connection_writer;

select is((select rolcanlogin from pg_roles where rolname = 'nech_connect_writer'),false,
  '[control:b17-sql-roles] the connect writer cannot log in');
select is((select count(*)::integer from pg_proc p
    join (values
      ('lookup_credential','nech_auth_helper','nech_runtime'),
      ('load_delivery_payload_in_tx','nech_delivery_writer','nech_worker'),
      ('create_connection_in_tx','nech_connection_writer','nech_tenant'),
      ('list_workspace_connections','nech_connection_writer','nech_tenant'),
      ('get_workspace_connection','nech_connection_writer','nech_tenant')
    ) e(fn,owner_name,grantee) on e.fn = p.proname
   where p.pronamespace = 'private'::regnamespace and p.prosecdef
     and pg_get_userbyid(p.proowner) = e.owner_name
     and p.proacl::text = format('{%s=X/%s,%s=X/%s}',e.owner_name,e.owner_name,e.grantee,e.owner_name)),5,
  '[control:b17-recreated-function-acl] the five recreated functions keep exact owners and execute grants');
select is((select p.proacl::text from pg_proc p
   where p.oid = 'private.lock_active_guest_contact(uuid,uuid)'::regprocedure
     and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_connect_writer'),
  '{nech_connect_writer=X/nech_connect_writer,nech_tenant=X/nech_connect_writer,nech_governance_writer=X/nech_connect_writer}',
  'only the tenant, governance writer and owner execute lock_active_guest_contact');
select is((select p.proacl::text from pg_proc p
   where p.oid = 'private.contact_history_mode(uuid,uuid)'::regprocedure
     and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_connect_writer'),
  '{nech_connect_writer=X/nech_connect_writer,nech_tenant=X/nech_connect_writer}',
  'only the tenant and the owner execute contact_history_mode');
select is((select p.proacl::text from pg_proc p
   where p.oid = 'private.can_replace_contact_credential(uuid,uuid)'::regprocedure
     and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_connect_writer'),
  '{nech_connect_writer=X/nech_connect_writer,nech_tenant=X/nech_connect_writer}',
  '[control:guest-token-managers] only the tenant and the owner execute can_replace_contact_credential');
select is((select p.provolatile::text from pg_proc p where p.oid = 'private.member_conversation_ids()'::regprocedure), 'v',
  'member_conversation_ids reads the memberships of the moment when a statement asks');
select is((select p.provolatile::text from pg_proc p where p.oid = 'private.member_conversation_ids_without_window(text)'::regprocedure), 'v',
  'member_conversation_ids_without_window reads the caller of the moment when a statement asks');
select is((select count(*)::integer from pg_roles r where (r.rolname ~ '^nech_' or r.rolname in ('anon', 'authenticated', 'authenticator'))
    and has_database_privilege(r.oid, current_database(), 'TEMPORARY')), 0,
  '[control:temporary-objects] no role of the application can make temporary objects');
select is(has_function_privilege('nech_runtime','private.create_connection_in_tx(uuid,text,text,text,text,text,text,text)','execute'),false,
  'runtime cannot execute the defaulted connection RPC');
select is((select count(*)::integer from pg_proc p where p.pronamespace = 'private'::regnamespace
  and exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    where acl.grantee = 0 and acl.privilege_type = 'EXECUTE')),0,
  'no private function grants public execute');

select set_config('nech.workspace_id','10000000-0000-4000-8000-000000000001',true);
set local role nech_connect_writer;
select is(private.current_workspace_id(),'10000000-0000-4000-8000-000000000001'::uuid,
  'connect writer reads claims');
select is((select count(*)::integer from (select id from public.participants
  where id = '20000000-0000-4000-8000-000000000001' for share) p),1,
  'issuer participant locks for share');
select is((select count(*)::integer from (select id from public.conversations
  where id = '70000000-0000-4000-8000-000000000001' for no key update) c),1,
  'activation locks the conversation head');
select is((select count(*)::integer from (select participant_id from public.conversation_members
  where participant_id = '20000000-0000-4000-8000-000000000001'
    and conversation_id = '70000000-0000-4000-8000-000000000001' for share) cm),1,
  'issuer membership locks for share');
select is(private.is_workspace_admin() or private.can_manage_channel(private.current_workspace_id(),
  '70000000-0000-4000-8000-000000000001'),false,
  'a workspace claim alone gives no management rights');
select throws_ok($$select * from public.connections$$,'42501',null,
  'the connect writer cannot read connections');
select throws_ok($$update private.workspace_connect_limits set ceiling_contacts = 30$$,'42501',null,
  'the connect writer cannot change the billing ceiling');
select throws_ok($$select slug from public.workspaces$$,'42501',null,
  'the connect writer cannot read workspace slugs');
select throws_ok($$select blocks from public.messages$$,'42501',null,
  '[control:b17-sql-grant-matrix] pointer projection cannot read message bodies');
select throws_ok($$select 1 from public.channels for share$$,'42501',null,
  'connect writer cannot lock channels');
select throws_ok($$select * from private.connection_secrets$$,'42501',null,
  'connect writer cannot read secrets');
reset role;
set local role nech_connection_writer;
select is(private.current_contact_id(),null::uuid,
  'the connection writer can check its missing contact claim');
reset role;
set local role nech_delivery_writer;
select throws_ok($$select * from public.contacts$$,'42501',null,
  'delivery writer has no direct contact access');
select is((select ptr->>'sequence' from private.load_pointer_wake_in_tx(private.current_workspace_id(),
  '70000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001') ptr),'1',
  'delivery writer gets the pointer sequence');
select is((select count(*)::integer from private.load_pointer_wake_in_tx(private.current_workspace_id(),
  '70000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000001')),0,
  'a mismatched conversation gets no pointer');
reset role;

select set_config('nech.principal_kind','human',true);
select set_config('nech.user_id','30000000-0000-4000-8000-000000000001',true);
select set_config('nech.participant_id','20000000-0000-4000-8000-000000000001',true);
set local role nech_tenant;
select throws_ok($$select token_hash from public.invitations$$,'42501',null,
  'managers cannot read invitation hashes');
select throws_ok($$select redeem_idempotency_key from public.invitations$$,'42501',null,
  'managers cannot read redemption keys');
select throws_ok($$select redeem_payload_hash from public.invitations$$,'42501',null,
  'managers cannot read redemption hashes');
select throws_ok($$select destination_url from public.connections$$,'42501',null,
  'tenants cannot read webhook destinations');
select is((select outcome from private.create_invitation_in_tx('70000000-0000-4000-8000-000000000001',
  repeat('a',64),array['messages:read'],'none','{}',false,null,3600,null)),'created',
  'manager creates a guest grant');
select is((select outcome from private.create_invitation_in_tx('70000000-0000-4000-8000-000000000001',
  repeat('b',64),array['messages:read'],'selected',array['80000000-0000-4000-8000-000000000001']::uuid[],false,null,3600,null)),'created',
  'manager selects a root');
select is((select count(*)::integer from public.invitations),2,'manager sees both grants');
select set_config('nech.test_invitation',invitation_id::text,true)
  from private.create_invitation_in_tx('70000000-0000-4000-8000-000000000002',
    repeat('c',64),array['messages:read'],'none','{}',true,null,3600,null);
select is((select count(*)::integer from public.invitations),3,
  'the private channel manager reads the grant');
reset role;
update public.conversation_members set revoked_at=now(),removal_reason='admin_removed'
  where conversation_id='70000000-0000-4000-8000-000000000002' and participant_id='20000000-0000-4000-8000-000000000001';
set local role nech_tenant;
select is((select count(*)::integer from public.invitations),2,
  'an admin outside the private channel cannot see its grants');
select is((select outcome from private.create_invitation_in_tx('70000000-0000-4000-8000-000000000002',
  repeat('1',64),array['messages:read'],'none','{}',true,null,3600,null)),'forbidden',
  'an admin outside the private channel cannot issue grants');
select is((select outcome from private.revoke_invitation_in_tx(current_setting('nech.test_invitation')::uuid)),'forbidden',
  'an admin outside the private channel cannot revoke grants');
reset role;
select set_config('nech.principal_kind','',true);
select set_config('nech.participant_id','',true);
select set_config('nech.user_id','',true);
select set_config('nech.workspace_id','',true);
set local role nech_runtime;
select is((select workspace_name from private.preview_invitation(repeat('a',64))),'Workspace A',
  'preview binds the workspace after token lookup');
select is((select handle from private.redeem_invitation_in_tx(repeat('a',64),'b17-pgtap-key-0001',repeat('d',64),
  'Support Bot',null,'external-1',null,null,null,repeat('e',64),'Ab12')),'support-bot',
  'runtime redeems without a handle');
select is((select handle from private.redeem_invitation_in_tx(repeat('b',64),'b17-pgtap-key-0002',repeat('d',64),
  'Support Bot','alice','external-2',null,null,null,repeat('f',64),'Ab13')),'support-bot-2',
  'taken handle uses the next free value');
select set_config('nech.contact_id',contact_id::text,true),set_config('nech.participant_id',participant_id::text,true),
  set_config('nech.credential_id',credential_id::text,true) from private.lookup_credential(repeat('e',64));
select is((select allowed from private.consume_contact_rate('10000000-0000-4000-8000-000000000001',
  current_setting('nech.contact_id')::uuid,'request',now())),true,'runtime charges a request');
reset role;
select set_config('nech.principal_kind','external-contact',true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages),0,'[control:b17-sql-window] none hides the old root');
select is((select outcome from private.set_contact_webhook_in_tx(gen_random_uuid(),'https://hooks.acme-agent.dev/events',
  'hooks.acme-agent.dev',gen_random_uuid(),'test',decode(repeat('ab',12),'hex'),decode(repeat('cd',32),'hex'),decode(repeat('ef',16),'hex'))),
  'created','contact can install a webhook');
select is((select destination_host from private.get_contact_webhook_in_tx()),'hooks.acme-agent.dev',
  'contact reads the host');
select is((select array_agg(id) from public.contacts),array[private.current_contact_id()],
  '[control:b17-sql-rls-tighten] the contact sees only itself');
select is((select array_agg(participant_id) from public.connections),array[private.current_participant_id()],
  'the contact sees only its webhook');
select is((select count(*)::integer from public.invitations),0,'contacts cannot list grants');
reset role;
set local role nech_runtime;
select set_config('nech.contact_id',contact_id::text,true),set_config('nech.participant_id',participant_id::text,true),
  set_config('nech.credential_id',credential_id::text,true) from private.lookup_credential(repeat('f',64));
reset role;
set local role nech_tenant;
select is((select count(*)::integer from public.messages),1,'selected includes the old root');
reset role;
update public.conversation_members set revoked_at = now() where participant_id = '20000000-0000-4000-8000-000000000002';
select set_config('nech.principal_kind','machine',true);
select set_config('nech.participant_id','20000000-0000-4000-8000-000000000002',true);
select set_config('nech.credential_id','60000000-0000-4000-8000-000000000001',true);
select set_config('nech.connection_id','40000000-0000-4000-8000-000000000001',true);
select set_config('nech.contact_id','',true);
set local role nech_tenant;
select is((select can_join from private.list_discoverable_public_channels() where slug = 'general'),false,
  '[control:b17-sql-discoverable] a legacy null removal reason gives false');
reset role;
update public.conversation_members set removal_reason = 'voluntary_leave'
  where participant_id = '20000000-0000-4000-8000-000000000002';
set local role nech_tenant;
select is((select can_join from private.list_discoverable_public_channels() where slug = 'general'),true,
  'a voluntary leave allows rejoining');
reset role;
rollback to savepoint b17_controls;

select is(
  pg_has_role('nech_runtime', 'nech_worker', 'member'),
  false,
  'nech_runtime is not a member of nech_worker'
);
select is(
  pg_has_role('nech_runtime', 'nech_audit_reader', 'member'),
  false,
  'nech_runtime is not a member of nech_audit_reader'
);
select is(
  pg_has_role('nech_runtime', 'nech_auth_helper', 'member'),
  false,
  'nech_runtime is not a member of nech_auth_helper'
);
select is(
  pg_has_role('nech_runtime', 'nech_audit_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_audit_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_message_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_message_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_ticket_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_ticket_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_connection_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_connection_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_delivery_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_delivery_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_oauth_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_oauth_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_request_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_request_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_artefact_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_artefact_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_handoff_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_handoff_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_knowledge_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_knowledge_writer'
);
select is(
  pg_has_role('nech_runtime', 'nech_memory_writer', 'member'),
  false,
  'nech_runtime is not a member of nech_memory_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_tenant', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_tenant'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_audit_reader', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_audit_reader'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_auth_helper', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_auth_helper'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_audit_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_audit_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_message_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_message_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_ticket_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_ticket_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_connection_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_connection_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_delivery_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_delivery_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_oauth_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_oauth_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_request_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_request_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_artefact_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_artefact_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_handoff_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_handoff_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_knowledge_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_knowledge_writer'
);
select is(
  pg_has_role('nech_worker_runtime', 'nech_memory_writer', 'member'),
  false,
  'nech_worker_runtime is not a member of nech_memory_writer'
);

set local role nech_runtime;
select throws_ok(
  $$select * from public.workspaces$$,
  '42501',
  null,
  'unbound nech_runtime fails SELECT on workspaces'
);
select throws_ok(
  $$select * from private.lookup_outbox_for_worker('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_runtime cannot execute lookup_outbox_for_worker'
);
select is(
  (select count(*)::integer from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')),
  1,
  'nech_runtime lists active human workspaces for Alice'
);
select is(
  (select workspace_slug from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')),
  'pgtap-ws-a',
  '[control:workspace-discovery-sql] list_human_workspaces returns expected workspace slug for Alice'
);
select is(
  (select count(*)::integer from private.list_human_workspaces('30000000-0000-4000-8000-000000000099')),
  0,
  'list_human_workspaces returns 0 rows for unknown user'
);
reset role;

set local role nech_worker_runtime;
select throws_ok(
  $$select * from public.outbox_events$$,
  '42501',
  null,
  'unbound nech_worker_runtime fails SELECT on outbox_events'
);
select throws_ok(
  $$select * from private.lookup_credential('1111111111111111111111111111111111111111111111111111111111111111')$$,
  '42501',
  null,
  'nech_worker_runtime cannot execute lookup_credential'
);
select throws_ok(
  $$select * from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_worker_runtime cannot execute list_human_workspaces'
);
reset role;

set local role nech_tenant;
select is((select count(*)::integer from public.workspaces), 0, 'unbound nech_tenant sees 0 workspaces');
select is((select count(*)::integer from public.messages), 0, 'unbound nech_tenant sees 0 messages');
select is(
  private.lock_active_participant('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
  false,
  'unbound nech_tenant cannot lock participant with NULL claims'
);
select is(
  private.lock_active_membership('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
  false,
  'unbound nech_tenant cannot lock membership with NULL claims'
);
select is(
  private.lock_active_credential('10000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001'),
  false,
  'unbound nech_tenant cannot lock credential with NULL claims'
);
select is(
  private.lock_active_connection('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001'),
  false,
  'unbound nech_tenant cannot lock connection with NULL claims'
);
select is(
  private.lock_active_contact('10000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001'),
  false,
  'unbound nech_tenant cannot lock contact with NULL claims'
);
select is(
  private.is_active_member_of('10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004'),
  false,
  'unbound nech_tenant cannot probe membership via is_active_member_of'
);
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 99, 'unbound', 'h', '[]'::jsonb)$$,
  '42501',
  null,
  'unbound nech_tenant fails INSERT on messages'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.outbox_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;

select is((select count(*)::integer from public.workspaces), 1, 'human Alice sees only Workspace A');
select is((select count(*)::integer from public.messages where workspace_id = '10000000-0000-4000-8000-000000000002'), 0, 'human Alice sees 0 messages in Workspace B');
select is((select count(*)::integer from public.messages), 2, 'human Alice sees both messages in Workspace A');
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-000000000001','invoice','pending')), 'ok', 'The owner sets a label');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',clock_timestamp()+interval '56 seconds')), 'ok', 'A minute survives two seconds to the API and two more to the database');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',clock_timestamp()+interval '48 seconds')), 'ok', 'A deadline accepted with 50 seconds left survives two more seconds');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',clock_timestamp()+interval '44 seconds')), 'invalid_input', 'A snooze needs at least 45 seconds at the database');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',clock_timestamp()+interval '31 days')), 'invalid_input', 'A snooze cannot exceed 30 days');
select is((select outcome from private.schedule_message_in_tx('70000000-0000-4000-8000-000000000001','early',repeat('a',64),'[{"type":"text","text":"Check the order"}]',null,false,'{}',null,clock_timestamp()+interval '44 seconds',clock_timestamp()-interval '7 seconds')), 'invalid_input', 'A post needs 45 seconds left');
select is((select outcome from private.schedule_message_in_tx('70000000-0000-4000-8000-000000000001','late',repeat('a',64),'[{"type":"text","text":"Check the order"}]',null,false,'{}',null,clock_timestamp()+interval '31 days')), 'invalid_input', 'A post cannot be more than 30 days ahead');
select is((select outcome from private.schedule_message_in_tx('70000000-0000-4000-8000-000000000001','human',repeat('a',64),'[{"type":"text","text":"Check the order"}]',null,false,'{}',null,clock_timestamp()+interval '48 seconds',clock_timestamp()-interval '3 seconds')), 'ok', 'An owner can schedule after transit');
select is((select count(*)::integer from public.scheduled_messages), 1, 'An author sees their own schedule');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',now()+interval '1 hour')), 'ok', 'An owner snoozes a thread');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','snooze',now()+interval '10 seconds')), 'invalid_input', 'A short snooze is refused');
select is((select count(*)::integer from public.thread_inbox_preferences), 1, 'An owner sees one preference');
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-000000000001','invoice','paid','pending',true)), 'invalid_input', 'SQL refuses two label conditions');
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004', 2, 'xws', 'h', '[]'::jsonb)$$,
  '42501',
  null,
  'human Alice cannot insert into Workspace B'
);
select throws_ok(
  $$select * from public.audit_events$$,
  '42501',
  null,
  'ordinary nech_tenant cannot read audit_events'
);
select throws_ok(
  $$insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id)
    values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'forged', 'message', '80000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'ordinary nech_tenant cannot insert directly into audit_events'
);
select throws_ok(
  $$select * from private.credentials$$,
  '42501',
  null,
  'nech_tenant cannot read private.credentials'
);
select throws_ok(
  $$select * from private.webhook_replays$$,
  '42501',
  null,
  'nech_tenant cannot read private.webhook_replays'
);
select throws_ok(
  $$insert into private.webhook_replays (workspace_id, connection_id, provider, event_id, conversation_id)
    values ('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'chatgpt', 'pgtap_direct', '70000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_tenant cannot insert directly into private.webhook_replays'
);
select is(
  private.claim_webhook_event(
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'chatgpt',
    'pgtap_human_evt',
    '70000000-0000-4000-8000-000000000001'
  ),
  'forbidden',
  'human principal cannot claim webhook events'
);
select throws_ok(
  $$select * from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_tenant cannot execute list_human_workspaces'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'participant-token', true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 1, 'machine Agent A sees only its member channel message');
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-000000000001','invoice','paid','pending')), 'ok', 'An AI updates a visible label');
select is((select count(*)::integer from public.scheduled_messages), 0, 'An agent cannot read a human schedule');
select is((select outcome from private.schedule_message_in_tx('70000000-0000-4000-8000-000000000001','agent',repeat('a',64),'[{"type":"text","text":"Check the order"}]',null,false,'{}',null,clock_timestamp()+interval '1 hour')), 'ok', 'An agent can schedule');
select is((select count(*)::integer from public.scheduled_messages), 1, 'An agent sees its schedule');
select set_config('nech_test.agent_schedule', (select id::text from public.scheduled_messages), true);
select is((select count(*)::integer from public.thread_inbox_preferences), 0, 'An AI cannot see the owner preference');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','unfollow',null)), 'ok', 'An AI can mute a thread');
select is((select count(*)::integer from public.thread_inbox_preferences), 1, 'An AI sees only its own preference');
select is((select label_value from public.thread_labels), 'paid', 'An AI sees the new label');
select is(
  private.is_active_member_of('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001'),
  false,
  'machine Agent A cannot probe membership of private channel it does not belong to'
);
select is(
  private.claim_webhook_event(
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'chatgpt',
    'pgtap_evt_1',
    '70000000-0000-4000-8000-000000000001'
  ),
  'claimed',
  'machine connection claims a new webhook event once'
);
select is(
  private.claim_webhook_event(
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000001',
    'chatgpt',
    'pgtap_evt_1',
    '70000000-0000-4000-8000-000000000001'
  ),
  'duplicate',
  'machine connection rejects duplicate webhook event'
);
select is(
  private.claim_webhook_event(
    '10000000-0000-4000-8000-000000000001',
    '40000000-0000-4000-8000-000000000099',
    'chatgpt',
    'pgtap_evt_2',
    '70000000-0000-4000-8000-000000000001'
  ),
  'forbidden',
  'machine connection cannot forge another connection id in claim_webhook_event'
);
reset role;

update public.connections set status = 'revoked', revoked_at = now() where id = '40000000-0000-4000-8000-000000000001';
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 0, 'revoked machine connection immediately sees 0 messages');
reset role;
update public.connections set status = 'active', revoked_at = null where id = '40000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
select set_config('nech.auth_mode', 'external-contact-token', true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 1, 'external contact Guest A sees only its member channel message');
reset role;

update public.contacts set scopes = array['messages:send'] where id = '50000000-0000-4000-8000-000000000001';
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 0, 'send-only external contact without messages:read sees 0 messages');
reset role;

update public.contacts set scopes = array['messages:read'] where id = '50000000-0000-4000-8000-000000000001';
set local role nech_tenant;
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 99, 'no-send-scope', 'h', '[]'::jsonb)$$,
  '42501',
  null,
  'read-only external contact without messages:send fails INSERT on messages'
);
reset role;
update public.contacts set scopes = array['messages:send', 'messages:read'] where id = '50000000-0000-4000-8000-000000000001';

update private.credentials set revoked_at = now() where id = '60000000-0000-4000-8000-000000000001';
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 0, 'revoked machine credential immediately sees 0 messages');
reset role;

savepoint contact_revoke;
update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001';
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 0, 'revoked external contact immediately sees 0 messages');
reset role;
rollback to savepoint contact_revoke;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.outbox_id', '90000000-0000-4000-8000-000000000001', true);
set local role nech_worker;
select is((select count(*)::integer from public.outbox_events), 1, 'nech_worker sees only its one bound outbox row');
select is((select count(*)::integer from public.messages), 1, 'nech_worker sees only the message for its bound outbox row');
select throws_ok(
  $$select * from public.workspaces$$,
  '42501',
  null,
  'nech_worker cannot read workspaces'
);
select throws_ok(
  $$select * from public.audit_events$$,
  '42501',
  null,
  'nech_worker cannot read audit_events'
);
select throws_ok(
  $$select private.claim_webhook_event('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'chatgpt', 'pgtap_worker_evt', '70000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_worker cannot execute claim_webhook_event'
);
select throws_ok(
  $$select * from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_worker cannot execute list_human_workspaces'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
set local role nech_audit_reader;
select is((select count(*)::integer from public.audit_events), 0, 'nech_audit_reader sees 0 rows without audit-reader principal_kind');
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'audit-reader', true);
set local role nech_audit_reader;
select is((select count(*)::integer from public.audit_events), 2, 'nech_audit_reader sees only bound workspace audit_events');
select throws_ok(
  $$delete from public.audit_events$$,
  '42501',
  null,
  'nech_audit_reader cannot delete audit_events'
);
reset role;

update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001';
set local role nech_runtime;
select is((select count(*)::integer from private.lookup_credential('1111111111111111111111111111111111111111111111111111111111111111')), 0, 'lookup_credential excludes revoked credentials');
select is((select count(*)::integer from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')), 0, 'list_human_workspaces excludes revoked human participants');
reset role;

update public.participants set revoked_at = null where id = '20000000-0000-4000-8000-000000000001';
update private.credentials set revoked_at = null where id = '60000000-0000-4000-8000-000000000001';

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-000000000005', 'Charlie Hidden'),
  ('20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'human', 'admin', '30000000-0000-4000-8000-000000000006', 'Dana Admin');

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 'public_channel', 0);

insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
  ('70000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', 'discoverable', 'Discoverable', 'Public room');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 'owner');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
select set_config('nech.auth_mode', 'external-contact-token', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from public.participants where id = '20000000-0000-4000-8000-000000000005'),
  0,
  '[control:external-contact-isolation] external contact cannot see non-shared workspace participant Charlie'
);
select is(
  (select count(*)::integer from public.participants),
  3,
  'external contact sees only its 3 shared #general co-members'
);
select is(
  (select count(*)::integer from private.list_discoverable_public_channels()),
  0,
  'external contact sees 0 discoverable public channels'
);
select is(
  private.can_join_public_channel('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000004'),
  false,
  'external contact cannot self-join discoverable public channel'
);
select is(
  (select count(*)::integer from public.channels where conversation_id = '70000000-0000-4000-8000-000000000001'),
  1,
  'external contact retains explicit #general guest channel membership'
);
select is(
  private.is_conversation_open('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002'),
  false,
  'external contact cannot probe non-member private channel via is_conversation_open'
);
reset role;

update public.contacts set scopes = array['messages:read'] where id = '50000000-0000-4000-8000-000000000001';
set local role nech_runtime;
select is(
  (select scopes from private.lookup_credential('2222222222222222222222222222222222222222222222222222222222222222')),
  array['messages:read']::text[],
  'lookup_credential intersects external contact scopes with credential scopes'
);
reset role;
update public.contacts set scopes = array['messages:send', 'messages:read'] where id = '50000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000005', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000005', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'human-jwt', true);
set local role nech_tenant;
select is((select count(*)::integer from public.scheduled_messages), 0, 'The member sees no schedules');
select is((select outcome from private.cancel_scheduled_message_in_tx(current_setting('nech_test.agent_schedule')::uuid)),
  'forbidden', 'The member cannot cancel the AI schedule');
select is(
  (select count(*)::integer from private.list_discoverable_public_channels()),
  2,
  'internal human non-member sees both discoverable public channels'
);
select is(
  (select count(*)::integer from public.channels),
  0,
  'base channels table RLS stays strictly membership-only for unjoined internal human'
);
select throws_ok(
  $$insert into public.workspace_invites (workspace_id, token_hash, role, created_by_participant_id, expires_at)
    values ('10000000-0000-4000-8000-000000000001', 'member_forged_hash', 'member', '20000000-0000-4000-8000-000000000005', now() + interval '1 day')$$,
  '42501',
  null,
  'workspace member cannot issue workspace invite'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000006', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000006', true);
set local role nech_tenant;
select is((select count(*)::integer from public.scheduled_messages), 0, 'The admin sees no schedules');
select is((select outcome from private.cancel_scheduled_message_in_tx(current_setting('nech_test.agent_schedule')::uuid)),
  'forbidden', 'The admin cannot cancel the AI schedule');
select throws_ok(
  $$insert into public.workspace_invites (workspace_id, token_hash, role, created_by_participant_id, expires_at)
    values ('10000000-0000-4000-8000-000000000001', 'admin_escalated_hash', 'admin', '20000000-0000-4000-8000-000000000006', now() + interval '1 day')$$,
  '42501',
  null,
  'workspace admin cannot issue admin-role invite'
);
select lives_ok(
  $$insert into public.workspace_invites (workspace_id, token_hash, role, created_by_participant_id, expires_at)
    values ('10000000-0000-4000-8000-000000000001', 'admin_member_hash', 'member', '20000000-0000-4000-8000-000000000006', now() + interval '1 day')$$,
  'workspace admin can issue member-role invite'
);
select is(
  (select count(*)::integer from public.channels where conversation_id = '70000000-0000-4000-8000-000000000002'),
  0,
  'non-member workspace admin sees 0 private channel rows under RLS'
);
update public.channels set name = 'Hijacked' where conversation_id = '70000000-0000-4000-8000-000000000002';
reset role;

select is(
  (select name from public.channels where conversation_id = '70000000-0000-4000-8000-000000000002'),
  'Private A',
  'private channel remains untouched by non-member workspace admin'
);

set local role nech_runtime;
select is(
  (select count(*)::integer from private.preview_workspace_invite('admin_member_hash')),
  1,
  '[control:workspace-invite-single-use] preview_workspace_invite returns active invite without consuming it'
);
select is(
  (select outcome from private.redeem_workspace_invite('30000000-0000-4000-8000-000000000005', 'admin_member_hash', 'Charlie')),
  'already_member',
  'active workspace member gets already_member without consuming invite'
);
select is(
  (select count(*)::integer from private.preview_workspace_invite('admin_member_hash')),
  1,
  'invite remains active after already_member rejection'
);
reset role;

update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000005';
set local role nech_runtime;
select is(
  (select outcome from private.redeem_workspace_invite('30000000-0000-4000-8000-000000000005', 'admin_member_hash', 'Charlie')),
  'revoked_member',
  'revoked human participant gets revoked_member fail-closed without consuming invite'
);
select is(
  (select outcome from private.redeem_workspace_invite('30000000-0000-4000-8000-000000000099', 'admin_member_hash', 'Eve New')),
  'redeemed',
  'eligible new human redeems invite once'
);
select is(
  (select outcome from private.redeem_workspace_invite('30000000-0000-4000-8000-000000000098', 'admin_member_hash', 'Frank Late')),
  'unavailable',
  'second redemption of consumed invite fails as unavailable'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is((select count(*)::integer from public.scheduled_messages), 2, 'The Agent Owner sees both schedules');
select is((select outcome from private.cancel_scheduled_message_in_tx(current_setting('nech_test.agent_schedule')::uuid)),
  'ok', 'The Agent Owner can cancel the AI schedule');
select throws_ok(
  $$insert into public.channel_instruction_versions (id, workspace_id, conversation_id, version, body, author_participant_id)
    values ('a0000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 1, 'Unallocated version.', '20000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'direct channel_instruction_versions insert without allocated channels.instruction_version is rejected'
);
update public.channels
   set instruction_version = instruction_version + 1
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000001';
select lives_ok(
  $$insert into public.channel_instruction_versions (id, workspace_id, conversation_id, version, body, author_participant_id)
    values ('a0000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', 1, 'Cite primary sources.', '20000000-0000-4000-8000-000000000001')$$,
  '[control:channel-instructions-immutable] active human owner inserts channel instruction version 1 after allocating version'
);
select throws_ok(
  $$update public.channels
       set instruction_version = instruction_version + 1
     where workspace_id = '10000000-0000-4000-8000-000000000001'
       and conversation_id = '70000000-0000-4000-8000-000000000001';
    set constraints all immediate$$,
  '23514',
  null,
  'standalone channels.instruction_version increment without matching history row is rejected'
);
select throws_ok(
  $$insert into public.conversations (id, workspace_id, kind, last_sequence, created_by_participant_id)
    values ('70000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000001', 'public_channel', 5, '20000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'nech_tenant cannot insert conversation with non-zero last_sequence'
);
insert into public.conversations (id, workspace_id, kind, last_sequence, created_by_participant_id)
  values ('70000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001', 'public_channel', 0, '20000000-0000-4000-8000-000000000001');
select throws_ok(
  $$insert into public.channels (conversation_id, workspace_id, slug, name, purpose, instruction_version)
    values ('70000000-0000-4000-8000-000000000011', '10000000-0000-4000-8000-000000000001', 'forged-version', 'Forged Version', 'Counter bypass attempt', 3)$$,
  '42501',
  null,
  'nech_tenant cannot insert channel with non-zero instruction_version'
);
select throws_ok(
  $$insert into public.workspace_invites (workspace_id, token_hash, role, created_by_participant_id, redeemed_by_participant_id, redeemed_at, expires_at)
    values ('10000000-0000-4000-8000-000000000001', 'forged_preredeemed_hash', 'member', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', now(), now() + interval '1 day')$$,
  '42501',
  null,
  'nech_tenant cannot insert pre-redeemed workspace invite'
);
select throws_ok(
  $$update public.channel_instruction_versions set body = 'Tampered' where id = 'a0000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_tenant cannot update channel_instruction_versions'
);
select throws_ok(
  $$update public.conversations set archived_at = now() where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'default #general channel cannot be archived'
);
select lives_ok(
  $$update public.conversations set archived_at = now() where id = '70000000-0000-4000-8000-000000000004'$$,
  'non-general channel can be archived by channel owner'
);
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', 1, 'archived-send', 'h', '[{"type":"text","text":"nope"}]'::jsonb)$$,
  '42501',
  null,
  'archived channel rejects new message inserts under RLS'
);
select throws_ok(
  $$insert into public.channel_instruction_versions (id, workspace_id, conversation_id, version, body, author_participant_id)
    values ('a0000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000004', 1, 'Late instruction', '20000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  'archived channel rejects new channel instruction inserts under RLS'
);
insert into public.workspace_invites (workspace_id, token_hash, role, created_by_participant_id, expires_at)
  values ('10000000-0000-4000-8000-000000000001', 'revoke_lock_hash', 'member', '20000000-0000-4000-8000-000000000001', now() + interval '1 day');
update public.workspace_invites set revoked_at = now() where token_hash = 'revoke_lock_hash';
update public.workspace_invites set revoked_at = null where token_hash = 'revoke_lock_hash';
select is(
  (select revoked_at is not null from public.workspace_invites where token_hash = 'revoke_lock_hash'),
  true,
  'revoked workspace invite cannot be un-revoked by nech_tenant'
);
reset role;

insert into public.conversations (id, workspace_id, kind, last_sequence, dm_pair_key) values
  ('70000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', 'dm', 0, '20000000-0000-4000-8000-000000000001:20000000-0000-4000-8000-000000000005');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000005', 'member');
set local role nech_tenant;
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', 1, 'dm-revoked-peer', 'h', '[{"type":"text","text":"nope"}]'::jsonb)$$,
  '42501',
  null,
  '1-to-1 DM rejects message insert under RLS when peer participant is revoked'
);
select throws_ok(
  $$update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-000000000001'
      and participant_id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'sole active channel owner cannot leave directly under SQL trigger guard'
);
select throws_ok(
  $$update public.conversation_members set role = 'member'
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-000000000001'
      and participant_id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'sole active channel owner cannot demote self directly under SQL trigger guard'
);
select throws_ok(
  $$update public.conversation_members set role = 'owner'
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-000000000001'
      and participant_id = '20000000-0000-4000-8000-000000000003'$$,
  '42501',
  null,
  'external_contact cannot be promoted to owner directly under SQL trigger guard'
);
reset role;

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-000000000007', 'Grace Member');
insert into public.conversations (id, workspace_id, kind, last_sequence, created_by_participant_id) values
  ('70000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'public_channel', 0, '20000000-0000-4000-8000-000000000001'),
  ('70000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000001', 'group_dm', 0, '20000000-0000-4000-8000-000000000007');
insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
  ('70000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000001', 'moderated-room', 'Moderated Room', 'Public moderated channel');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, revoked_at, removal_reason) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', 'owner', null, null),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000007', 'member', now(), 'admin_removed'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000007', 'owner', now(), 'voluntary_leave'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000001', 'member', null, null),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000006', 'member', null, null);

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000007', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000007', true);
set local role nech_tenant;
select throws_ok(
  $$update public.conversation_members set removal_reason = 'voluntary_leave'
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-000000000006'
      and participant_id = '20000000-0000-4000-8000-000000000007'$$,
  '42501',
  null,
  'admin-removed member cannot rewrite removal_reason to bypass rejoin block'
);
select throws_ok(
  $$insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000002', 'owner')$$,
  '42501',
  null,
  'departed group_dm creator cannot insert new members after leaving'
);
reset role;

select throws_ok(
  $$delete from public.channel_instruction_versions where id = 'a0000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'even superuser delete is blocked by append-only channel_instruction_versions trigger'
);
select throws_ok(
  $$insert into public.conversations (id, workspace_id, kind, last_sequence, dm_pair_key)
    values ('70000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001', 'dm', 0, '20000000-0000-4000-8000-000000000001:20000000-0000-4000-8000-000000000001')$$,
  '23514',
  null,
  'dm_pair_key constraint rejects self-pair key'
);
select throws_ok(
  $$insert into public.conversations (id, workspace_id, kind, last_sequence, dm_pair_key)
    values ('70000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', 'dm', 0, '20000000-0000-4000-8000-000000000006:20000000-0000-4000-8000-000000000001')$$,
  '23514',
  null,
  'dm_pair_key constraint rejects unsorted pair key'
);

select ok(
  exists (
    select 1
      from pg_indexes
     where schemaname = 'public'
       and tablename = 'messages'
       and indexname = 'messages_search_vector_live_gin_idx'
       and indexdef ilike '%using gin%'
       and indexdef ilike '%deleted_at is null%'
  ),
  'partial GIN search index exists on live public.messages'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select throws_ok(
  $$select payload_hash from public.messages limit 1$$,
  '42501',
  null,
  '[control:soft-delete-redaction-sql] nech_tenant cannot select payload_hash from messages'
);
select ok(
  not has_function_privilege(
    'nech_tenant',
    'private.lookup_idempotent_message(uuid, uuid, text)',
    'EXECUTE'
  ),
  'nech_tenant lacks execute privilege on private.lookup_idempotent_message'
);
select throws_ok(
  $$select * from private.lookup_idempotent_message(
    '10000000-0000-4000-8000-000000000001'::uuid,
    '70000000-0000-4000-8000-000000000001'::uuid,
    'seed-1'
  )$$,
  '42501',
  null,
  'nech_tenant cannot read payload_hash via lookup_idempotent_message'
);
select ok(
  not has_column_privilege(
    'nech_message_writer',
    'public.messages',
    'search_vector',
    'UPDATE'
  ),
  'nech_message_writer lacks direct UPDATE privilege on messages.search_vector'
);
select ok(
  not has_column_privilege(
    'nech_message_writer',
    'public.messages',
    'search_vector_overflow',
    'UPDATE'
  ),
  'nech_message_writer lacks direct UPDATE privilege on messages.search_vector_overflow'
);
select is(
  util.are_valid_live_message_blocks('[{"a":1,"b":2}]'::jsonb),
  false,
  'are_valid_live_message_blocks rejects two-key object missing type and text'
);
select is(
  util.are_valid_live_message_blocks('[{"type":"text","other":"x"}]'::jsonb),
  false,
  'are_valid_live_message_blocks rejects object missing text key'
);
select is(
  util.are_valid_live_message_blocks('[{"other":"text","text":"hi"}]'::jsonb),
  false,
  'are_valid_live_message_blocks rejects object missing type key'
);
select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 99, 'direct-tenant-insert', 'h', '[{"type":"text","text":"forged"}]'::jsonb)$$,
  '42501',
  null,
  '[control:message-sql-envelope] nech_tenant cannot directly insert into public.messages'
);
select throws_ok(
  $$update public.conversations set last_sequence = 99 where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_tenant cannot directly mutate conversations.last_sequence'
);
select throws_ok(
  $$update public.conversation_members set last_read_sequence = 1
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-000000000001'
      and participant_id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  '[control:unread-cursor-auth-sql] nech_tenant cannot directly mutate conversation_members.last_read_sequence'
);
select throws_ok(
  $$insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id, read_at)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', now())$$,
  '42501',
  null,
  '[control:inbox-sql-integrity] nech_tenant cannot directly insert into public.inbox_items'
);
select throws_ok(
  $$update public.inbox_items set read_at = now() where workspace_id = '10000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_tenant cannot directly update public.inbox_items'
);
select throws_ok(
  $$insert into public.message_mentions (workspace_id, conversation_id, message_id, mentioned_participant_id)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  '[control:mention-sql-integrity] nech_tenant cannot directly insert into public.message_mentions'
);
select throws_ok(
  $$insert into public.message_revisions (workspace_id, conversation_id, message_id, revision_number, previous_blocks, edited_by_participant_id)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 1, '[{"type":"text","text":"fake"}]'::jsonb, '20000000-0000-4000-8000-000000000001')$$,
  '42501',
  null,
  '[control:revision-append-only] nech_tenant cannot directly insert into public.message_revisions'
);
select throws_ok(
  $$insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, last_read_sequence)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000006', 'member', 5)$$,
  '42501',
  null,
  'nech_tenant cannot insert conversation_members with non-zero last_read_sequence'
);

select is(
  (
    select outcome
      from private.append_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        'pgtap-b06-root-1',
        'pgtap-b06-root-hash-1',
        '[{"type":"text","text":"Original root sentinel alpha"}]'::jsonb,
        null::uuid,
        false,
        array['20000000-0000-4000-8000-000000000002'::uuid],
        null::text,
        null::uuid,
        null::text
      )
  ),
  'ok',
  'append_message_in_tx succeeds with validated co-member mention'
);
select is(
  (
    select outcome
      from private.append_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        'pgtap-b06-bad-mention',
        'pgtap-b06-bad-mention-hash',
        '[{"type":"text","text":"Invalid mention target"}]'::jsonb,
        null::uuid,
        false,
        array['20000000-0000-4000-8000-000000000004'::uuid],
        null::text,
        null::uuid,
        null::text
      )
  ),
  'invalid_mention_target',
  'append_message_in_tx rejects cross-workspace mention target'
);
select is(
  (
    select outcome
      from private.append_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        'pgtap-b06-bad-broadcast',
        'pgtap-b06-bad-broadcast-hash',
        '[{"type":"text","text":"Top-level broadcast"}]'::jsonb,
        null::uuid,
        true,
        '{}'::uuid[],
        null::text,
        null::uuid,
        null::text
      )
  ),
  'invalid_broadcast',
  '[control:thread-single-level-sql] append_message_in_tx rejects broadcast on top-level message'
);

reset role;
create temporary table pgtap_b06_ids (
  root_id uuid not null,
  reply_id uuid not null
) on commit drop;
grant select, insert on pgtap_b06_ids to nech_tenant;
set local role nech_tenant;

insert into pgtap_b06_ids (root_id, reply_id)
select
  r.id,
  (
    select a.message_id
      from private.append_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        'pgtap-b06-reply-1',
        'pgtap-b06-reply-hash-1',
        '[{"type":"text","text":"Single level broadcast reply"}]'::jsonb,
        r.id,
        true,
        '{}'::uuid[],
        null::text,
        null::uuid,
        null::text
      ) a
  )
from (
  select m.id
    from public.messages m
   where m.workspace_id = '10000000-0000-4000-8000-000000000001'
     and m.conversation_id = '70000000-0000-4000-8000-000000000001'
   order by m.sequence desc
   limit 1
) r;

select ok(
  (select reply_id is not null from pgtap_b06_ids),
  'single-level broadcast reply succeeds in channel'
);
select is(
  (
    select a.outcome
      from pgtap_b06_ids ids,
      lateral private.append_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        'pgtap-b06-nested-reply',
        'pgtap-b06-nested-hash',
        '[{"type":"text","text":"Nested reply forbidden"}]'::jsonb,
        ids.reply_id,
        false,
        '{}'::uuid[],
        null::text,
        null::uuid,
        null::text
      ) a
  ),
  'nested_thread_forbidden',
  'nested reply to a thread reply is rejected'
);
select is(
  (
    select e.outcome || ':' || e.revision_count::text
      from pgtap_b06_ids ids,
      lateral private.edit_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id,
        '[{"type":"text","text":"Edited root sentinel beta"}]'::jsonb,
        false,
        '{}'::uuid[],
        0
      ) e
  ),
  'ok:1',
  'author edit increments revision_count and snapshots old blocks'
);
select is(
  (
    select (previous_blocks->0->>'text')
      from public.message_revisions mr
      join pgtap_b06_ids ids on ids.root_id = mr.message_id
     where mr.revision_number = 1
  ),
  'Original root sentinel alpha',
  'message_revisions captures exact old blocks via trigger'
);
select is(
  (
    select e.outcome || ':' || e.revision_count::text
      from pgtap_b06_ids ids,
      lateral private.edit_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id,
        '[{"type":"text","text":"Edited root sentinel beta"}]'::jsonb,
        false,
        '{}'::uuid[],
        1
      ) e
  ),
  'ok:1',
  'identical body edit creates no extra revision'
);
select is(
  (
    select e.outcome
      from pgtap_b06_ids ids,
      lateral private.edit_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id,
        '[{"type":"text","text":"Stale edit attempt"}]'::jsonb,
        false,
        '{}'::uuid[],
        0
      ) e
  ),
  'stale_revision',
  'stale expected_revision is rejected'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select e.outcome
      from pgtap_b06_ids ids,
      lateral private.edit_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id,
        '[{"type":"text","text":"Non author edit"}]'::jsonb,
        false,
        '{}'::uuid[],
        null::integer
      ) e
  ),
  'forbidden_author',
  '[control:message-edit-auth-sql] non-author cannot edit another participant message'
);
select is(
  (
    select d.outcome
      from pgtap_b06_ids ids,
      lateral private.delete_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id
      ) d
  ),
  'forbidden_moderator',
  '[control:soft-delete-auth-sql] regular non-author member cannot soft-delete another message'
);
select is(
  (
    select r.outcome
      from private.mark_conversation_read_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        999999::bigint
      ) r
  ),
  'invalid_sequence',
  '[control:unread-cursor-sync-sql] mark_conversation_read_in_tx rejects target above last_sequence'
);
select is(
  (
    select r.outcome || ':' || r.unread_count::text
      from private.mark_conversation_read_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        null::bigint
      ) r
  ),
  'ok:0',
  'mark_conversation_read_in_tx advances cursor and clears unread inbox items'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select d.outcome || ':' || d.already_deleted::text
      from pgtap_b06_ids ids,
      lateral private.delete_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id
      ) d
  ),
  'ok:false',
  'author soft-deletes own live message'
);
select is(
  (
    select d.outcome || ':' || d.already_deleted::text
      from pgtap_b06_ids ids,
      lateral private.delete_message_in_tx(
        '70000000-0000-4000-8000-000000000001'::uuid,
        ids.root_id
      ) d
  ),
  'ok:true',
  'repeat authorized soft-delete is idempotent'
);
select is(
  (
    select count(*)::integer
      from public.message_revisions mr
      join pgtap_b06_ids ids on ids.root_id = mr.message_id
  ),
  0,
  'soft-deleted message revisions are hidden from nech_tenant'
);
select is(
  (
    select r.outcome
      from private.mark_conversation_read_in_tx(
        '70000000-0000-4000-8000-000000000004'::uuid,
        0::bigint
      ) r
  ),
  'ok',
  'mark_conversation_read_in_tx works on archived channel'
);
select is(
  (
    select r.outcome
      from private.mark_conversation_read_in_tx(
        '70000000-0000-4000-8000-000000000005'::uuid,
        0::bigint
      ) r
  ),
  'ok',
  'mark_conversation_read_in_tx works on DM with revoked peer'
);

reset role;
select throws_ok(
  $$update public.message_revisions set previous_blocks = '[{"type":"text","text":"tamper"}]'::jsonb$$,
  '42501',
  null,
  'even superuser update on message_revisions is blocked'
);
select throws_ok(
  $$delete from public.message_revisions$$,
  '42501',
  null,
  'even superuser delete on message_revisions is blocked'
);

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-000000000008', 'Hidden Deleted Author');
insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, deleted_at, deleted_by_participant_id) values
  ('80000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000008', 99, 'deleted-only-author', 'h-del', '[]'::jsonb, now(), '20000000-0000-4000-8000-000000000008');
update public.conversations set last_sequence = 99 where id = '70000000-0000-4000-8000-000000000001';

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is(
  private.shares_conversation_with(
    '10000000-0000-4000-8000-000000000001'::uuid,
    '20000000-0000-4000-8000-000000000008'::uuid
  ),
  false,
  '[control:external-author-privacy] deleted-only author does not satisfy shares_conversation_with for external contact'
);
reset role;

insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000099', '20000000-0000-4000-8000-000000000003');
select throws_ok(
  $$
    update public.conversation_members
       set last_read_sequence = 99
     where workspace_id = '10000000-0000-4000-8000-000000000001'
       and conversation_id = '70000000-0000-4000-8000-000000000001'
       and participant_id = '20000000-0000-4000-8000-000000000003';
    set constraints conversation_members_verify_inbox_read_sync immediate;
  $$,
  '23514',
  null,
  'deferred trigger rejects advancing last_read_sequence with unread inbox_items behind cursor'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'private'
      and table_name = 'stream_tickets'
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer', 'nech_connect_writer', 'nech_governance_writer')
  ),
  0,
  '[control:b07-ticket-writer-sql] only nech_ticket_writer holds privileges on private.stream_tickets'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_ticket_writer'
      and (table_schema, table_name) not in (
        ('private', 'stream_tickets'),
        ('public', 'participants'),
        ('public', 'conversation_members')
      )
  ),
  0,
  'nech_ticket_writer holds zero privileges outside stream_tickets, participants, and conversation_members'
);

select is(
  (
    select count(*)::integer
    from (
      select unnest(array['public', 'anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer']) as role_name
    ) r
    where (
      (r.role_name = 'public' and (has_function_privilege('public', 'private.notify_realtime_row()', 'EXECUTE') or has_function_privilege('public', 'private.notify_realtime_truncate()', 'EXECUTE') or has_function_privilege('public', 'private.notify_realtime_m4_row()', 'EXECUTE')))
      or (r.role_name <> 'public' and (has_function_privilege(r.role_name, 'private.notify_realtime_row()', 'EXECUTE') or has_function_privilege(r.role_name, 'private.notify_realtime_truncate()', 'EXECUTE') or has_function_privilege(r.role_name, 'private.notify_realtime_m4_row()', 'EXECUTE')))
    )
  ),
  0,
  'realtime trigger functions revoke EXECUTE from all 21 audited roles'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (select outcome from private.issue_stream_ticket('not-hex', null::uuid, null::timestamptz)),
  'invalid_input',
  'issue_stream_ticket rejects malformed token hash'
);

select is(
  (select outcome from private.issue_stream_ticket(repeat('a', 64), '70000000-0000-4000-8000-000000000003'::uuid, null::timestamptz)),
  'conversation_unavailable',
  'issue_stream_ticket rejects conversation outside participant membership'
);

select is(
  (
    select outcome || ':' || ((expires_at <= clock_timestamp() + interval '61 seconds') and (stream_expires_at <= clock_timestamp() + interval '15 minutes 1 second'))::text
    from private.issue_stream_ticket(repeat('1', 64), '70000000-0000-4000-8000-000000000001'::uuid, clock_timestamp() + interval '30 minutes')
  ),
  'ok:true',
  'issue_stream_ticket succeeds for active human and caps TTL at 60s and stream lifetime at 15m'
);

select is(
  (select outcome from private.issue_stream_ticket(repeat('b', 64), null::uuid, clock_timestamp() - interval '1 second')),
  'expired',
  'issue_stream_ticket returns expired when p_stream_expires_at is in the past'
);

select is(
  (
    select outcome || ':' || (expires_at <= stream_expires_at)::text
    from private.issue_stream_ticket(repeat('c', 64), null::uuid, clock_timestamp() + interval '20 seconds')
  ),
  'ok:true',
  'issue_stream_ticket clamps expires_at to stream_expires_at when credential expires within 60 seconds'
);

select throws_ok(
  $$select * from private.consume_stream_ticket(repeat('1', 64), '10000000-0000-4000-8000-000000000001'::uuid)$$,
  '42501',
  null,
  'nech_tenant cannot execute consume_stream_ticket'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (select outcome from private.issue_stream_ticket(repeat('2', 64), null::uuid, null::timestamptz)),
  'forbidden',
  'issue_stream_ticket rejects machine principal'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.issue_stream_ticket(repeat('3', 64), null::uuid, null::timestamptz)),
  'forbidden',
  'issue_stream_ticket rejects external-contact principal'
);

reset role;
set local role nech_runtime;

select throws_ok(
  $$select * from private.stream_tickets$$,
  '42501',
  null,
  'nech_runtime cannot directly read private.stream_tickets'
);

select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('1', 64), '10000000-0000-4000-8000-000000000002'::uuid)),
  0,
  'consume_stream_ticket returns 0 rows on wrong workspace without consuming ticket'
);

select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('1', 64), '10000000-0000-4000-8000-000000000001'::uuid)),
  1,
  'consume_stream_ticket atomically consumes valid ticket once'
);

select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('1', 64), '10000000-0000-4000-8000-000000000001'::uuid)),
  0,
  'consume_stream_ticket rejects replayed ticket'
);

reset role;
select throws_ok(
  $$update private.stream_tickets set expires_at = created_at + interval '40 seconds', stream_expires_at = created_at + interval '20 seconds' where token_hash = repeat('c', 64)$$,
  '23514',
  null,
  'stream_tickets enforces expires_at <= stream_expires_at check constraint'
);

update private.stream_tickets
   set created_at = clock_timestamp() - interval '30 seconds',
       expires_at = clock_timestamp() - interval '5 seconds',
       stream_expires_at = clock_timestamp() - interval '5 seconds'
 where token_hash = repeat('c', 64);

set local role nech_runtime;
select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('c', 64), '10000000-0000-4000-8000-000000000001'::uuid)),
  0,
  'consume_stream_ticket rejects ticket with expired stream_expires_at'
);

reset role;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;
select private.issue_stream_ticket(repeat('4', 64), '70000000-0000-4000-8000-000000000001'::uuid, null::timestamptz);
select private.issue_stream_ticket(repeat('5', 64), null::uuid, null::timestamptz);
reset role;

update public.conversation_members
   set revoked_at = clock_timestamp()
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000001'
   and participant_id = '20000000-0000-4000-8000-000000000001';

set local role nech_runtime;
select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('4', 64), '10000000-0000-4000-8000-000000000001'::uuid)),
  0,
  'consume_stream_ticket rejects ticket after scoped conversation membership revocation'
);
reset role;

update public.participants
   set revoked_at = clock_timestamp()
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and id = '20000000-0000-4000-8000-000000000001';

set local role nech_runtime;
select is(
  (select count(*)::integer from private.consume_stream_ticket(repeat('5', 64), '10000000-0000-4000-8000-000000000001'::uuid)),
  0,
  'consume_stream_ticket rejects ticket after participant revocation'
);
reset role;

select cmp_ok(
  octet_length(
    jsonb_strip_nulls(
      jsonb_build_object(
        't', 'message.created',
        'w', '10000000-0000-4000-8000-000000000001'::uuid,
        'c', '70000000-0000-4000-8000-000000000001'::uuid,
        'm', '80000000-0000-4000-8000-000000000001'::uuid,
        'r', '80000000-0000-4000-8000-000000000002'::uuid,
        's', '9223372036854775807'
      )
    )::text
  ),
  '<=',
  300,
  '[control:realtime-payload-bounds-sql] largest realtime pg_notify payload stays within 300 octets'
);

update public.participants
   set revoked_at = null
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and id = '20000000-0000-4000-8000-000000000001';

update public.conversation_members
   set revoked_at = null
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000001'
   and participant_id = '20000000-0000-4000-8000-000000000001';

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'private'
      and table_name = 'connection_secrets'
      and grantee in ('nech_connect_writer', 'anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  '[control:b08-connection-writer-sql] only nech_connection_writer holds privileges on private.connection_secrets'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_connection_writer'
      and (table_schema, table_name) not in (
        ('public', 'participants'),
        ('public', 'connections'),
        ('private', 'credentials'),
        ('private', 'connection_secrets')
      )
  ),
  0,
  'nech_connection_writer holds zero privileges outside participants, connections, credentials, and connection_secrets'
);

select is(
  has_table_privilege('nech_tenant', 'public.connections', 'SELECT'),
  false,
  'nech_tenant lacks table-wide SELECT on public.connections'
);

select is(
  has_column_privilege('nech_tenant', 'public.connections', 'destination_url', 'SELECT'),
  false,
  'nech_tenant lacks column SELECT on public.connections.destination_url'
);

select is(
  has_table_privilege('nech_tenant', 'public.conversation_members', 'SELECT'),
  false,
  '[control:b08-cursor-auth-sql] nech_tenant lacks table-wide SELECT on public.conversation_members'
);

select is(
  has_column_privilege('nech_tenant', 'public.conversation_members', 'last_read_sequence', 'SELECT'),
  false,
  'nech_tenant lacks column SELECT on public.conversation_members.last_read_sequence'
);

select is(
  has_column_privilege('nech_tenant', 'public.conversation_members', 'updated_at', 'SELECT'),
  false,
  'nech_tenant lacks column SELECT on public.conversation_members.updated_at'
);

update public.conversation_members
   set last_read_sequence = 1
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000001'
   and participant_id = '20000000-0000-4000-8000-000000000001';

update public.conversation_members
   set last_read_sequence = 0
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000001'
   and participant_id = '20000000-0000-4000-8000-000000000002';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select throws_ok(
  $$select destination_url from public.connections$$,
  '42501',
  null,
  'nech_tenant direct SELECT on public.connections.destination_url fails with 42501'
);

select throws_ok(
  $$select last_read_sequence from public.conversation_members$$,
  '42501',
  null,
  'nech_tenant direct SELECT on public.conversation_members.last_read_sequence fails with 42501'
);

select throws_ok(
  $$select updated_at from public.conversation_members$$,
  '42501',
  null,
  'nech_tenant direct SELECT on public.conversation_members.updated_at fails with 42501'
);

select is(
  (
    select count(*)::text || ':' || coalesce(max(last_read_sequence)::text, 'none')
    from private.list_own_read_cursors()
  ),
  '1:0',
  'private.list_own_read_cursors returns only machine agent own cursor'
);

reset role;
update private.credentials
   set scopes = array['messages:send']::text[]
 where id = '60000000-0000-4000-8000-000000000001';
set local role nech_tenant;

select is(
  (select count(*)::integer from private.list_own_read_cursors()),
  0,
  'private.list_own_read_cursors returns 0 rows when principal lacks messages:read scope'
);

select throws_ok(
  $$select * from private.lookup_webhook_binding('40000000-0000-4000-8000-000000000001'::uuid, 'chatgpt')$$,
  '42501',
  null,
  '[control:b08-rpc-privileges] nech_tenant cannot execute private.lookup_webhook_binding'
);

select throws_ok(
  $$select private.record_connection_audit('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'connection.created', 'connection', '40000000-0000-4000-8000-000000000001'::uuid, '{}'::jsonb)$$,
  '42501',
  null,
  'nech_tenant cannot execute private.record_connection_audit'
);

reset role;
update private.credentials
   set scopes = array['messages:send', 'messages:read']::text[]
 where id = '60000000-0000-4000-8000-000000000001';

set local role nech_runtime;
select throws_ok(
  $$select * from private.create_connection_in_tx(null::uuid, 'Bot', 'agent', 'webhook', 'chatgpt', null, null)$$,
  '42501',
  null,
  'nech_runtime cannot execute private.create_connection_in_tx'
);
select throws_ok(
  $$select * from private.list_own_read_cursors()$$,
  '42501',
  null,
  'nech_runtime cannot execute private.list_own_read_cursors'
);
reset role;

set local role nech_worker_runtime;
select throws_ok(
  $$select * from private.lookup_webhook_binding('40000000-0000-4000-8000-000000000001'::uuid, 'chatgpt')$$,
  '42501',
  null,
  'nech_worker_runtime cannot execute private.lookup_webhook_binding'
);
reset role;

select throws_ok(
  $$insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
    values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 'machine', 'not-64-hex', array['messages:read'])$$,
  '23514',
  null,
  'private.credentials enforces 64-hex token_hash format constraint'
);

select throws_ok(
  $$update public.connections set status = 'revoked', revoked_at = null where id = '40000000-0000-4000-8000-000000000001'$$,
  '23514',
  null,
  'public.connections enforces status/revoked_at parity check constraint'
);

select throws_ok(
  $$insert into private.connection_secrets (workspace_id, connection_id, credential_id, purpose, version, key_id, iv, ciphertext, auth_tag)
    values ('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', null, 'outbound_sign', 1, 'k1', decode('001122', 'hex'), decode(repeat('ab', 32), 'hex'), decode(repeat('cd', 16), 'hex'))$$,
  '23514',
  null,
  'private.connection_secrets enforces 12-byte IV check constraint'
);

select throws_ok(
  $$insert into private.connection_secrets (workspace_id, connection_id, credential_id, purpose, version, key_id, iv, ciphertext, auth_tag)
    values ('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', null, 'inbound_verify', 1, 'k1', decode(repeat('aa', 12), 'hex'), decode(repeat('ab', 32), 'hex'), decode(repeat('cd', 16), 'hex'))$$,
  '23514',
  null,
  'private.connection_secrets enforces purpose/credential_id coupling constraint'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome
    from private.set_connection_secret_in_tx(
      '40000000-0000-4000-8000-000000000001'::uuid,
      'inbound_verify',
      '88000000-0000-4000-8000-000000000001'::uuid,
      'k1',
      decode(repeat('aa', 12), 'hex'),
      decode(repeat('ab', 32), 'hex'),
      decode(repeat('cd', 16), 'hex'),
      86400,
      repeat('e', 64)
    )
  ),
  'ok',
  'set_connection_secret_in_tx creates hidden webhook_binding credential'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.principal_kind', '', true);
select set_config('nech.user_id', '', true);
set local role nech_runtime;

select is(
  (select count(*)::integer from private.lookup_credential(repeat('e', 64))),
  0,
  'lookup_credential excludes webhook_binding credentials'
);

select is(
  (select count(*)::integer from private.lookup_webhook_binding('40000000-0000-4000-8000-000000000001'::uuid, 'chatgpt')),
  1,
  'lookup_webhook_binding returns bound active secret for nech_runtime'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is(
  (select outcome from private.revoke_connection_in_tx('40000000-0000-4000-8000-000000000001'::uuid, 'pgtap revoke')),
  'ok',
  'revoke_connection_in_tx succeeds for workspace owner'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.principal_kind', '', true);
select set_config('nech.user_id', '', true);
set local role nech_runtime;

select is(
  (select count(*)::integer from private.lookup_webhook_binding('40000000-0000-4000-8000-000000000001'::uuid, 'chatgpt')),
  0,
  'lookup_webhook_binding returns 0 rows after connection revoke'
);
reset role;

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_delivery_writer'
      and (table_schema, table_name) not in (
        ('public', 'outbox_events'),
        ('public', 'deliveries'),
        ('private', 'delivery_attempts'),
        ('private', 'held_wakes'),
        ('public', 'connections'),
        ('public', 'participants'),
        ('public', 'conversation_members'),
        ('public', 'messages'),
        ('public', 'message_mentions'),
        ('public', 'conversations'),
        ('public', 'channels')
      )
  ),
  0,
  'nech_delivery_writer holds zero privileges outside its 11 scoped tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_delivery_writer'
      and table_schema = 'private'
      and table_name = 'connection_secrets'
  ),
  0,
  'nech_delivery_writer holds zero privileges on private.connection_secrets'
);

select is(
  has_table_privilege('nech_worker', 'public.deliveries', 'INSERT')
  or has_table_privilege('nech_worker', 'public.deliveries', 'UPDATE')
  or has_table_privilege('nech_worker', 'public.outbox_events', 'UPDATE'),
  false,
  'nech_worker lacks table INSERT/UPDATE on deliveries and UPDATE on outbox_events'
);

select is(
  has_column_privilege('nech_worker', 'public.outbox_events', 'status', 'UPDATE')
  or has_column_privilege('nech_worker', 'public.outbox_events', 'attempts', 'UPDATE')
  or has_column_privilege('nech_worker', 'public.outbox_events', 'updated_at', 'UPDATE')
  or has_column_privilege('nech_worker', 'public.deliveries', 'status', 'UPDATE')
  or has_column_privilege('nech_worker', 'public.deliveries', 'attempt', 'UPDATE')
  or has_column_privilege('nech_worker', 'public.deliveries', 'updated_at', 'UPDATE'),
  false,
  'nech_worker lacks legacy column UPDATE grants on outbox_events and deliveries'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'private'
      and table_name = 'delivery_attempts'
      and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  '[control:b09-attempt-immutability] no audited role holds UPDATE, DELETE, or TRUNCATE on private.delivery_attempts'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'private'
      and table_name = 'delivery_attempts'
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  'only nech_delivery_writer holds privileges on private.delivery_attempts'
);

insert into public.deliveries (
  id,
  workspace_id,
  outbox_id,
  message_id,
  recipient_participant_id,
  connection_id,
  status,
  attempt,
  lease_token,
  lease_expires_at,
  next_attempt_at,
  expires_at,
  redrive_generation,
  last_failure_code,
  dead_letter_reason
) values (
  '95000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '90000000-0000-4000-8000-000000000001',
  '80000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002',
  '40000000-0000-4000-8000-000000000001',
  'dead_letter',
  1,
  1,
  null,
  now(),
  now() + interval '24 hours',
  0,
  'TARGET_REVOKED',
  'TARGET_REVOKED'
);

insert into private.delivery_attempts (
  id,
  workspace_id,
  delivery_id,
  lease_token,
  attempt_number,
  redrive_generation,
  outcome,
  failure_code,
  http_status,
  started_at
) values (
  '96000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000001',
  '95000000-0000-4000-8000-000000000001',
  1,
  1,
  0,
  'dead_letter',
  'TARGET_REVOKED',
  null,
  now()
);

select throws_ok(
  $$update private.delivery_attempts set outcome = 'sent' where id = '96000000-0000-4000-8000-000000000001'$$,
  '42501',
  'delivery_attempts is append-only',
  'append-only trigger blocks UPDATE on private.delivery_attempts even for privileged role'
);

select throws_ok(
  $$delete from private.delivery_attempts where id = '96000000-0000-4000-8000-000000000001'$$,
  '42501',
  'delivery_attempts is append-only',
  'append-only trigger blocks DELETE on private.delivery_attempts even for privileged role'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
set local role nech_delivery_writer;
select throws_ok(
  $$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_delivery_writer cannot UPDATE public.participants despite lock-only WITH CHECK (false) policy'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.outbox_id', '90000000-0000-4000-8000-000000000002', true);
set local role nech_worker;

select throws_ok(
  $$insert into public.deliveries (workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, expires_at)
    values ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', now() + interval '24 hours')$$,
  '42501',
  null,
  'nech_worker direct INSERT on public.deliveries fails with 42501'
);

select throws_ok(
  $$update public.outbox_events set status = 'delivered' where id = '90000000-0000-4000-8000-000000000002'$$,
  '42501',
  null,
  'nech_worker direct UPDATE on public.outbox_events fails with 42501'
);

select is(
  (select outcome from private.expand_outbox_in_tx('90000000-0000-4000-8000-000000000001'::uuid)),
  'forbidden',
  '[control:b09-worker-scope] expand_outbox_in_tx refuses worker bound to another outbox'
);

select is(
  (select outcome from private.claim_delivery_in_tx('90000000-0000-4000-8000-000000000001'::uuid)),
  'forbidden',
  'claim_delivery_in_tx refuses worker bound to another outbox'
);

select is(
  (select count(*)::integer from private.load_delivery_payload_in_tx('95000000-0000-4000-8000-000000000001'::uuid, 1)),
  0,
  'load_delivery_payload_in_tx returns 0 rows for delivery outside bound outbox'
);

select is(
  (select outcome from private.complete_delivery_in_tx('95000000-0000-4000-8000-000000000001'::uuid, 1, 'sent', null, 200, null, now())),
  'stale_lease',
  'complete_delivery_in_tx returns stale_lease for delivery outside bound outbox'
);

select throws_ok(
  $$select * from private.list_due_outbox_for_worker(10)$$,
  '42501',
  null,
  'nech_worker cannot execute list_due_outbox_for_worker'
);

select throws_ok(
  $$select * from private.list_deliveries_in_tx(null, null, null, 10)$$,
  '42501',
  null,
  'nech_worker cannot execute list_deliveries_in_tx'
);

select throws_ok(
  $$select * from private.redrive_deliveries_in_tx('95000000-0000-4000-8000-000000000001'::uuid, null, null)$$,
  '42501',
  null,
  'nech_worker cannot execute redrive_deliveries_in_tx'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
select set_config('nech.outbox_id', '', true);
set local role nech_runtime;
select throws_ok(
  $$select * from private.list_due_outbox_for_worker(10)$$,
  '42501',
  null,
  'nech_runtime cannot execute list_due_outbox_for_worker'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000005', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000005', true);
set local role nech_tenant;

select throws_ok(
  $$select * from private.expand_outbox_in_tx('90000000-0000-4000-8000-000000000001'::uuid)$$,
  '42501',
  null,
  'nech_tenant cannot execute expand_outbox_in_tx'
);

select throws_ok(
  $$select * from private.list_due_outbox_for_worker(10)$$,
  '42501',
  null,
  'nech_tenant cannot execute list_due_outbox_for_worker'
);

select throws_ok(
  $$select * from private.read_outbound_sign_envelopes('10000000-0000-4000-8000-000000000001'::uuid, '40000000-0000-4000-8000-000000000001'::uuid)$$,
  '42501',
  null,
  'nech_tenant cannot execute read_outbound_sign_envelopes'
);

select throws_ok(
  $$select private.record_delivery_audit('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'delivery.redriven', 'delivery', '95000000-0000-4000-8000-000000000001'::uuid, '{}'::jsonb)$$,
  '42501',
  null,
  'nech_tenant cannot execute record_delivery_audit'
);

select is(
  (select outcome from private.list_deliveries_in_tx(null, null, null, 10)),
  'forbidden',
  'list_deliveries_in_tx refuses non-admin human member'
);

select is(
  (select outcome from private.redrive_deliveries_in_tx('95000000-0000-4000-8000-000000000001'::uuid, null, null)),
  'forbidden',
  'redrive_deliveries_in_tx refuses non-admin human member'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000099', true);
set local role nech_tenant;
select is(
  (select outcome from private.redrive_deliveries_in_tx('95000000-0000-4000-8000-000000000001'::uuid, null, null)),
  'forbidden',
  'redrive_deliveries_in_tx refuses human admin participant with mismatched nech.user_id'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is(
  (select outcome from private.redrive_deliveries_in_tx('95000000-0000-4000-8000-000000000001'::uuid, null, null)),
  'target_inactive',
  'redrive_deliveries_in_tx refuses revoked connection target with target_inactive'
);
reset role;

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'read_outbound_sign_envelopes',
        'list_due_outbox_for_worker',
        'load_delivery_payload_in_tx',
        'list_deliveries_in_tx'
      )
      and p.provolatile = 'v'
  ),
  4,
  'clock-reading and admin-checking B09 delivery RPCs are declared volatile'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'private'
      and table_name in ('oauth_clients', 'oauth_authorization_codes', 'oauth_refresh_tokens')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  '[control:b10-oauth-rls-context] only nech_oauth_writer holds privileges on private OAuth tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_oauth_writer'
      and (table_schema, table_name) not in (
        ('private', 'oauth_clients'),
        ('private', 'oauth_authorization_codes'),
        ('private', 'oauth_refresh_tokens'),
        ('private', 'credentials'),
        ('public', 'connections'),
        ('public', 'participants')
      )
  ),
  0,
  'nech_oauth_writer holds zero privileges outside OAuth tables, credentials, connections, and participants'
);

select is(
  (
    select count(*)::integer
    from unnest(array['token_hash', 'scopes', 'token_prefix', 'usage', 'oauth_resource', 'workspace_id', 'connection_id', 'contact_id', 'principal_kind']) as col
    where has_column_privilege('nech_oauth_writer', 'private.credentials', col, 'UPDATE')
  ),
  0,
  'nech_oauth_writer lacks UPDATE privilege on private.credentials identity columns'
);

grant usage on schema extensions to nech_oauth_writer;

set local role nech_oauth_writer;
select set_config('nech.workspace_id', '', true);

select is(
  (select count(*)::integer from private.credentials where token_prefix is distinct from 'nech_mcp_'),
  0,
  'nech_oauth_writer RLS hides nech_pat_ and NULL-prefix external-contact rows in private.credentials'
);

select throws_ok(
  $$insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, usage, token_prefix, token_hash, token_hint, scopes)
    values ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', 'machine', 'bearer', 'nech_pat_', repeat('a', 64), 'abcd', array['messages:read'])$$,
  '42501',
  null,
  'nech_oauth_writer RLS blocks inserting nech_pat_ rows into private.credentials'
);

select throws_ok(
  $$update public.connections set revoked_at = now() where id = '40000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_oauth_writer lock-only policy blocks updating public.connections'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000005', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000005', true);
set local role nech_tenant;

select throws_ok(
  $$select * from private.lookup_oauth_access_credential(repeat('b', 64), 'http://127.0.0.1:3701/mcp')$$,
  '42501',
  null,
  'nech_tenant cannot execute lookup_oauth_access_credential'
);

select throws_ok(
  $$select * from private.register_oauth_client('Test', array['http://127.0.0.1:8787/cb'], array['authorization_code'], array['code'], array['messages:read'])$$,
  '42501',
  null,
  'nech_tenant cannot execute register_oauth_client'
);

select throws_ok(
  $$select * from private.exchange_oauth_code_in_tx(repeat('c', 64), gen_random_uuid(), 'http://127.0.0.1:8787/cb', 'http://127.0.0.1:3701/mcp', repeat('A', 43), repeat('d', 64), 'abcd', repeat('e', 64))$$,
  '42501',
  null,
  'nech_tenant cannot execute exchange_oauth_code_in_tx'
);

select throws_ok(
  $$select * from private.refresh_oauth_token_in_tx(repeat('e', 64), gen_random_uuid(), 'http://127.0.0.1:3701/mcp', null, repeat('f', 64), 'efgh', repeat('1', 64))$$,
  '42501',
  null,
  'nech_tenant cannot execute refresh_oauth_token_in_tx'
);

select throws_ok(
  $$select * from private.revoke_oauth_token_in_tx(repeat('e', 64), gen_random_uuid())$$,
  '42501',
  null,
  'nech_tenant cannot execute revoke_oauth_token_in_tx'
);

select throws_ok(
  $$select private.record_oauth_audit('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'oauth.token_revoked', 'oauth_session', gen_random_uuid(), '{}'::jsonb)$$,
  '42501',
  null,
  'nech_tenant cannot execute record_oauth_audit'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;

select throws_ok(
  $$select private.record_oauth_audit('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'oauth.token_revoked', 'oauth_session', gen_random_uuid(), '{}'::jsonb)$$,
  '42501',
  null,
  'nech_runtime cannot execute record_oauth_audit'
);

select throws_ok(
  $$select * from private.issue_oauth_authorization_code_in_tx(repeat('c', 64), gen_random_uuid(), '40000000-0000-4000-8000-000000000001'::uuid, 'http://127.0.0.1:8787/cb', 'http://127.0.0.1:3701/mcp', repeat('A', 43), array['messages:read'])$$,
  '42501',
  null,
  'nech_runtime cannot execute issue_oauth_authorization_code_in_tx'
);

select throws_ok(
  $$select * from private.list_connection_signing_secrets('40000000-0000-4000-8000-000000000001'::uuid)$$,
  '42501',
  null,
  'nech_runtime cannot execute list_connection_signing_secrets'
);
reset role;

set local role nech_worker;
select throws_ok(
  $$select * from private.lookup_oauth_access_credential(repeat('b', 64), 'http://127.0.0.1:3701/mcp')$$,
  '42501',
  null,
  'nech_worker cannot execute lookup_oauth_access_credential'
);
reset role;

update public.connections
   set status = 'active',
       revoked_at = null,
       revoke_reason = null,
       revoked_by_participant_id = null
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and id = '40000000-0000-4000-8000-000000000001';

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'webhook', 'custom');

insert into private.connection_secrets (id, workspace_id, connection_id, purpose, version, key_id, iv, ciphertext, auth_tag, not_after, revoked_at) values
  ('55000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000099', 'outbound_sign', 3, 'k1', decode('000102030405060708090a0b', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), null, null),
  ('55000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000099', 'outbound_sign', 2, 'k1', decode('000102030405060708090a0b', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), now() + interval '1 hour', null),
  ('55000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000099', 'outbound_sign', 1, 'k1', decode('000102030405060708090a0b', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), now() - interval '1 hour', now() - interval '30 minutes');

set local role nech_runtime;
select set_config(
  'pgtap.b10_client_id',
  (
    select client_id::text
    from private.register_oauth_client(
      'pgTAP MCP Client',
      array['http://127.0.0.1:8787/callback'],
      array['authorization_code', 'refresh_token'],
      array['code'],
      array['messages:read', 'messages:send']
    )
    where outcome = 'ok'
  ),
  true
);

select is(
  current_setting('pgtap.b10_client_id', true) is not null
    and length(current_setting('pgtap.b10_client_id', true)) = 36,
  true,
  'register_oauth_client succeeds as nech_runtime'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000005', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000005', true);
set local role nech_tenant;

select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('c', 64),
    current_setting('pgtap.b10_client_id')::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    'http://127.0.0.1:8787/callback',
    'http://127.0.0.1:3701/mcp',
    repeat('A', 43),
    array['messages:read']
  )),
  'forbidden',
  'issue_oauth_authorization_code_in_tx rejects non-admin member'
);

select is(
  (select count(*)::integer from private.list_connection_signing_secrets('40000000-0000-4000-8000-000000000099'::uuid)),
  0,
  'list_connection_signing_secrets returns empty for non-admin human member'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('c', 64),
    current_setting('pgtap.b10_client_id')::uuid,
    '40000000-0000-4000-8000-000000000099'::uuid,
    'http://127.0.0.1:8787/callback',
    'http://127.0.0.1:3701/mcp',
    repeat('A', 43),
    array['messages:read']
  )),
  'connection_unavailable',
  'issue_oauth_authorization_code_in_tx rejects non-mcp webhook connection'
);

reset role;
insert into public.participants (id, workspace_id, kind, role, display_name)
values ('20000000-0000-4000-8000-0000000e0a01', '10000000-0000-4000-8000-000000000001', 'agent', 'member', 'Owner rule');
insert into public.connections (id, workspace_id, participant_id, transport, provider)
values ('40000000-0000-4000-8000-0000000e0a01', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-0000000e0a01', 'mcp', 'codex');
set local role nech_tenant;
select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('c', 64),
    current_setting('pgtap.b10_client_id')::uuid,
    '40000000-0000-4000-8000-0000000e0a01'::uuid,
    'http://127.0.0.1:8787/callback',
    'http://127.0.0.1:3701/mcp',
    repeat('A', 43),
    array['messages:read']
  )),
  'forbidden',
  '[control:consent-no-owner-sql] issue_oauth_authorization_code_in_tx rejects an admin on an agent with no Agent Owner'
);
reset role;
update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-000000000006'
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and id = '20000000-0000-4000-8000-0000000e0a01';
set local role nech_tenant;
select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('c', 64),
    current_setting('pgtap.b10_client_id')::uuid,
    '40000000-0000-4000-8000-0000000e0a01'::uuid,
    'http://127.0.0.1:8787/callback',
    'http://127.0.0.1:3701/mcp',
    repeat('A', 43),
    array['messages:read']
  )),
  'forbidden',
  '[control:consent-foreign-owner-sql] issue_oauth_authorization_code_in_tx rejects an admin on an agent with a different Agent Owner'
);
select throws_ok(
  $$select private.end_agent_access('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-0000000e0a01', null, 'agent_owner_changed', true)$$,
  '42501', null, '[control:owner-change-sql-private] a tenant session cannot end the access of an AI directly'
);
select throws_ok(
  $$select * from private.list_agent_access('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-0000000e0a01')$$,
  '42501', null, '[control:owner-change-sql-private] a tenant session cannot list who made the access of an AI'
);
reset role;
delete from public.connections where id = '40000000-0000-4000-8000-0000000e0a01';
delete from public.participants where id = '20000000-0000-4000-8000-0000000e0a01';
set local role nech_tenant;
select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('c', 64),
    current_setting('pgtap.b10_client_id')::uuid,
    '40000000-0000-4000-8000-000000000001'::uuid,
    'http://127.0.0.1:8787/callback',
    'http://127.0.0.1:3701/mcp',
    repeat('A', 43),
    array['messages:read']
  )),
  'ok',
  '[control:consent-own-agent-sql] issue_oauth_authorization_code_in_tx succeeds for an admin who is the Agent Owner'
);

select is(
  (select array_agg(status order by version desc) from private.list_connection_signing_secrets('40000000-0000-4000-8000-000000000099'::uuid)),
  array['active', 'overlapping', 'revoked']::text[],
  '[control:b10-signing-secret-meta] list_connection_signing_secrets returns metadata statuses for admin'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;

select set_config(
  'pgtap.b10_cred_id',
  (
    select credential_id::text
    from private.exchange_oauth_code_in_tx(
      repeat('c', 64),
      current_setting('pgtap.b10_client_id')::uuid,
      'http://127.0.0.1:8787/callback',
      'http://127.0.0.1:3701/mcp',
      repeat('A', 43),
      repeat('d', 64),
      'mcph',
      repeat('e', 64)
    )
    where outcome = 'ok'
  ),
  true
);

select is(
  current_setting('pgtap.b10_cred_id', true) is not null
    and length(current_setting('pgtap.b10_cred_id', true)) = 36,
  true,
  'exchange_oauth_code_in_tx mints nech_mcp_ credential and refresh token'
);

select is(
  (select count(*)::integer from private.lookup_credential('2222222222222222222222222222222222222222222222222222222222222222')),
  1,
  'lookup_credential keeps resolving NULL-prefix external-contact rows'
);

select is(
  (select count(*)::integer from private.lookup_credential(repeat('d', 64))),
  0,
  '[control:b10-oauth-audience] lookup_credential excludes nech_mcp_ tokens from non-MCP doors'
);

select is(
  (select count(*)::integer from private.lookup_oauth_access_credential(repeat('d', 64), 'http://127.0.0.1:3701/mcp')),
  1,
  'lookup_oauth_access_credential resolves active nech_mcp_ token for matching resource'
);

select is(
  (select count(*)::integer from private.lookup_oauth_access_credential(repeat('d', 64), 'http://127.0.0.1:3701/other')),
  0,
  'lookup_oauth_access_credential rejects mismatched resource'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.rotate_credential_in_tx(
    current_setting('pgtap.b10_cred_id')::uuid,
    repeat('f', 64),
    'rot1',
    3600
  )),
  'invalid_input',
  '[control:b10-mcp-rotate-guard] rotate_credential_in_tx rejects rotating a nech_mcp_ credential'
);
reset role;

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'lookup_oauth_access_credential',
        'list_connection_signing_secrets',
        'register_oauth_client',
        'lookup_oauth_client',
        'issue_oauth_authorization_code_in_tx',
        'exchange_oauth_code_in_tx',
        'refresh_oauth_token_in_tx',
        'revoke_oauth_token_in_tx',
        'revoke_oauth_family_for_credential_in_tx'
      )
      and p.provolatile = 'v'
  ),
  9,
  'all B10 OAuth and signing-secret RPCs are declared volatile'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('requests', 'request_responses', 'request_transitions')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer')
  ),
  0,
  '[control:b11-request-writer-grants] only nech_tenant and nech_request_writer hold privileges on request tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_request_writer'
      and (table_schema, table_name) not in (
        ('public', 'request_dependencies'),
        ('public', 'requests'),
        ('public', 'request_responses'),
        ('public', 'request_transitions'),
        ('public', 'participants'),
        ('public', 'contacts'),
        ('public', 'conversations'),
        ('public', 'conversation_members'),
        ('public', 'messages')
      )
  ),
  0,
  'nech_request_writer holds zero privileges outside request tables, participants, contacts, conversations, conversation_members, and messages'
);

select is(
  (
    select count(*)::integer
    from unnest(array['id', 'workspace_id', 'conversation_id', 'requester_participant_id', 'claimable', 'required_capabilities', 'title', 'body', 'input', 'requires_review', 'correlation_id', 'create_idempotency_key', 'create_payload_hash', 'created_at']) as col
    where has_column_privilege('nech_request_writer', 'public.requests', col, 'UPDATE')
  ),
  0,
  'nech_request_writer lacks UPDATE privilege on public.requests immutable columns'
);

select is(
  (
    select count(*)::integer
    from (
      select 'public.requests' as tbl, unnest(array['create_idempotency_key', 'create_payload_hash']) as col
      union all
      select 'public.request_transitions' as tbl, unnest(array['idempotency_key', 'payload_hash']) as col
    ) c
    where has_column_privilege('nech_tenant', c.tbl, c.col, 'SELECT')
  ),
  0,
  'nech_tenant lacks SELECT privilege on request idempotency keys and payload hashes'
);

select is(
  (
    select count(*)::integer
    from unnest(array['kind', 'request_id', 'correlation_id', 'causation_id']) as col
    where has_column_privilege('nech_tenant', 'public.messages', col, 'SELECT')
  ),
  4,
  'nech_tenant holds SELECT on new message correlation columns'
);

select is(
  (
    select count(*)::integer
    from unnest(array['kind', 'request_id', 'correlation_id', 'causation_id']) as col
    where has_column_privilege('nech_delivery_writer', 'public.messages', col, 'SELECT')
  ),
  4,
  'nech_delivery_writer holds SELECT on new message correlation columns'
);

grant usage on schema extensions to nech_request_writer;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
set local role nech_request_writer;

select throws_ok(
  $$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_request_writer lock-only policy blocks updating public.participants'
);

select throws_ok(
  $$update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_request_writer lock-only policy blocks updating public.contacts'
);

select throws_ok(
  $$update public.conversations set updated_at = now() where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_request_writer lock-only policy blocks updating public.conversations'
);

select throws_ok(
  $$update public.conversation_members set revoked_at = now() where conversation_id = '70000000-0000-4000-8000-000000000001' and participant_id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_request_writer lock-only policy blocks updating public.conversation_members'
);

select throws_ok(
  $$update public.messages set edited_at = now() where id = '80000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_request_writer lock-only policy blocks updating public.messages'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select throws_ok(
  $$select * from private.append_message_core_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid(), 'k', repeat('a', 64), '[{"type":"text","text":"x"}]'::jsonb, 'message', null, null, null, null, false, '{}'::uuid[])$$,
  '42501',
  null,
  'nech_tenant cannot execute append_message_core_in_tx'
);

select throws_ok(
  $$select * from private.expire_request_in_tx(gen_random_uuid())$$,
  '42501',
  null,
  'nech_tenant cannot execute expire_request_in_tx'
);

select throws_ok(
  $$select * from private.list_due_requests_for_worker(null, null, 10)$$,
  '42501',
  null,
  'nech_tenant cannot execute list_due_requests_for_worker'
);

select throws_ok(
  $$select * from private.lookup_request_for_worker('10000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid())$$,
  '42501',
  null,
  'nech_tenant cannot execute lookup_request_for_worker'
);

select throws_ok(
  $$select private.record_request_audit()$$,
  '42501',
  null,
  'nech_tenant cannot execute record_request_audit'
);

select throws_ok(
  $$select private.participant_scopes()$$,
  '42501',
  null,
  'nech_tenant cannot execute participant_scopes'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;

select throws_ok(
  $$select * from private.create_request_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, 'T', 'B', '{}'::jsonb, false, 3600, null, null, 'k1')$$,
  '42501',
  null,
  'nech_runtime cannot execute create_request_in_tx'
);

select throws_ok(
  $$select * from private.transition_request_in_tx(gen_random_uuid(), 'accept', 'k1', null, null, null, null)$$,
  '42501',
  null,
  'nech_runtime cannot execute transition_request_in_tx'
);

select throws_ok(
  $$select * from private.admin_cancel_request_in_tx(gen_random_uuid(), null, 'k1')$$,
  '42501',
  null,
  'nech_runtime cannot execute admin_cancel_request_in_tx'
);

select throws_ok(
  $$select * from private.expire_request_in_tx(gen_random_uuid())$$,
  '42501',
  null,
  'nech_runtime cannot execute expire_request_in_tx'
);

select throws_ok(
  $$select * from private.list_due_requests_for_worker(null, null, 10)$$,
  '42501',
  null,
  'nech_runtime cannot execute list_due_requests_for_worker'
);

select throws_ok(
  $$select * from private.lookup_request_for_worker('10000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid())$$,
  '42501',
  null,
  'nech_runtime cannot execute lookup_request_for_worker'
);
reset role;

set local role nech_worker;
select throws_ok(
  $$select * from private.create_request_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, 'T', 'B', '{}'::jsonb, false, 3600, null, null, 'k1')$$,
  '42501',
  null,
  'nech_worker cannot execute create_request_in_tx'
);

select throws_ok(
  $$select * from private.transition_request_in_tx(gen_random_uuid(), 'accept', 'k1', null, null, null, null)$$,
  '42501',
  null,
  'nech_worker cannot execute transition_request_in_tx'
);

select throws_ok(
  $$select * from private.admin_cancel_request_in_tx(gen_random_uuid(), null, 'k1')$$,
  '42501',
  null,
  'nech_worker cannot execute admin_cancel_request_in_tx'
);

select throws_ok(
  $$select * from private.list_due_requests_for_worker(null, null, 10)$$,
  '42501',
  null,
  'nech_worker cannot execute list_due_requests_for_worker'
);
reset role;

select throws_ok(
  $$insert into public.audit_events (workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata)
    values ('10000000-0000-4000-8000-000000000001', 'participant', null, 'request.created', 'request', gen_random_uuid(), '{}'::jsonb)$$,
  '23514',
  null,
  '[control:b11-audit-null-actor] audit_events CHECK rejects participant actor_kind with null actor_participant_id'
);

select throws_ok(
  $$insert into public.audit_events (workspace_id, actor_kind, actor_participant_id, event_type, entity_type, entity_id, metadata)
    values ('10000000-0000-4000-8000-000000000001', 'system_worker', '20000000-0000-4000-8000-000000000001', 'request.expired', 'request', gen_random_uuid(), '{}'::jsonb)$$,
  '23514',
  null,
  'audit_events CHECK rejects system_worker actor_kind with non-null actor_participant_id'
);

select throws_ok(
  $$insert into public.requests (workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, correlation_id, expires_at, create_idempotency_key, create_payload_hash)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Self', 'Body', gen_random_uuid(), now() + interval '1 hour', 'k-self', repeat('a', 64))$$,
  '23514',
  null,
  'requests_not_self_check rejects self-assigned request'
);

select throws_ok(
  $$insert into public.requests (workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, status, awaiting, correlation_id, expires_at, create_idempotency_key, create_payload_hash)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Bad await', 'Body', 'accepted', 'requester', gen_random_uuid(), now() + interval '1 hour', 'k-await', repeat('a', 64))$$,
  '23514',
  null,
  'requests_awaiting_check rejects awaiting on non-needs_input status'
);

select throws_ok(
  $$insert into public.requests (workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, requires_review, status, correlation_id, expires_at, create_idempotency_key, create_payload_hash)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Bad sub', 'Body', false, 'submitted', gen_random_uuid(), now() + interval '1 hour', 'k-sub', repeat('a', 64))$$,
  '23514',
  null,
  'requests_submitted_review_check rejects submitted without requires_review'
);

select throws_ok(
  $$insert into public.requests (workspace_id, conversation_id, requester_participant_id, assignee_participant_id, title, body, status, terminal_at, correlation_id, expires_at, create_idempotency_key, create_payload_hash)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Bad term', 'Body', 'completed', null, gen_random_uuid(), now() + interval '1 hour', 'k-term', repeat('a', 64))$$,
  '23514',
  null,
  'requests_terminal_pair_check rejects terminal status with null terminal_at'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b11_req_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Audit release checklist',
      'Verify every production gate before shipping.',
      '{"env":"prod"}'::jsonb,
      true,
      3600,
      null,
      null,
      'pgtap-req-1'
    )
    where outcome = 'ok'
  ),
  true
);
reset role;

select set_config(
  'pgtap.b11_req_msg_id',
  (
    select id::text
    from public.messages
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and request_id = current_setting('pgtap.b11_req_id')::uuid
      and kind = 'request'
  ),
  true
);

select throws_ok(
  $$insert into public.request_transitions (workspace_id, conversation_id, request_id, seq, action, from_status, to_status, actor_kind, actor_participant_id, via_admin, expiry_trigger, occurred_at)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', current_setting('pgtap.b11_req_id')::uuid, 99, 'expire', 'requested', 'expired', 'system_worker', null, false, null, now())$$,
  '23514',
  null,
  'request_transitions_expiry_trigger_check rejects expire transition without expiry_trigger'
);

select throws_ok(
  $$insert into public.request_transitions (workspace_id, conversation_id, request_id, seq, action, from_status, to_status, actor_kind, actor_participant_id, via_admin, message_id, occurred_at)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', current_setting('pgtap.b11_req_id')::uuid, 98, 'accept', 'requested', 'accepted', 'participant', '20000000-0000-4000-8000-000000000002', false, null, now())$$,
  '23514',
  null,
  'request_transitions_actor_check rejects non-admin participant transition without message_id'
);

select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, kind, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 901, 'bad-forge-ref', 'h', 'message', jsonb_build_array(jsonb_build_object('type','text','text','hi'), jsonb_build_object('type','request_ref','requestId',current_setting('pgtap.b11_req_id'),'action','create','status','requested')))$$,
  '23514',
  null,
  'messages_blocks_live_or_tombstone_check rejects kind=message with request_ref block'
);

select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, kind, request_id, correlation_id, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 902, 'bad-mismatch-ref', 'h', 'event', current_setting('pgtap.b11_req_id')::uuid, current_setting('pgtap.b11_req_id')::uuid, jsonb_build_array(jsonb_build_object('type','text','text','hi'), jsonb_build_object('type','request_ref','requestId','00000000-0000-4000-8000-000000000001','action','accept','status','accepted')))$$,
  '23514',
  null,
  'messages_blocks_live_or_tombstone_check rejects kind=event with mismatched requestId'
);

select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, kind, request_id, correlation_id, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 903, 'bad-missing-corr', 'h', 'event', current_setting('pgtap.b11_req_id')::uuid, null, jsonb_build_array(jsonb_build_object('type','text','text','hi'), jsonb_build_object('type','request_ref','requestId',current_setting('pgtap.b11_req_id'),'action','accept','status','accepted')))$$,
  '23514',
  null,
  'messages_kind_request_pair_check rejects request-linked message with null correlation_id'
);

select throws_ok(
  $$insert into public.messages (workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, kind, request_id, correlation_id, blocks)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 904, 'bad-msg-with-req', 'h', 'message', current_setting('pgtap.b11_req_id')::uuid, current_setting('pgtap.b11_req_id')::uuid, '[{"type":"text","text":"hi"}]'::jsonb)$$,
  '23514',
  null,
  'messages_kind_request_pair_check rejects kind=message with non-null request_id'
);

select is(
  (
    select
      (select count(*)::integer from public.requests where id = current_setting('pgtap.b11_req_id')::uuid) = 1
      and (select kind from public.messages where id = current_setting('pgtap.b11_req_msg_id')::uuid) = 'request'
      and (select count(*)::integer from public.request_transitions where request_id = current_setting('pgtap.b11_req_id')::uuid and seq = 0 and action = 'create') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'request' and entity_id = current_setting('pgtap.b11_req_id')::uuid and event_type = 'request.created' and actor_kind = 'participant') = 1
  ),
  true,
  'create_request_in_tx creates request, origin message with kind=request, seq 0 transition, and request.created audit row'
);

set local role nech_tenant;
select is(
  (
    select outcome
    from private.edit_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      current_setting('pgtap.b11_req_msg_id')::uuid,
      '[{"type":"text","text":"tampered"}]'::jsonb,
      false,
      null,
      null
    )
  ),
  'message_immutable',
  'edit_message_in_tx returns message_immutable for request origin message'
);

select is(
  (
    select outcome
    from private.delete_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      current_setting('pgtap.b11_req_msg_id')::uuid
    )
  ),
  'message_immutable',
  'delete_message_in_tx returns message_immutable for request origin message'
);
reset role;

select throws_ok(
  $$update public.requests set title = 'Tampered' where id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'immutable request column cannot change',
  'requests_guard_update blocks updating immutable title column'
);

select throws_ok(
  $$update public.requests set created_at = now() - interval '1 day' where id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'immutable request column cannot change',
  'requests_guard_update blocks updating immutable created_at column'
);

select throws_ok(
  $$update public.request_transitions set note = 'tampered' where request_id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'request_transitions is append-only',
  'request_transitions_prevent_mutation blocks direct UPDATE'
);

select throws_ok(
  $$delete from public.request_transitions where request_id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'request_transitions is append-only',
  'request_transitions_prevent_mutation blocks direct DELETE'
);

update private.credentials
   set scopes = array['messages:send', 'messages:read', 'requests:read', 'requests:write']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select private.transition_request_in_tx(
  current_setting('pgtap.b11_req_id')::uuid,
  'respond',
  'pgtap-resp-1',
  null,
  'All gates verified.',
  '{"passed":true}'::jsonb,
  null
);
reset role;

select throws_ok(
  $$update public.request_responses set text = 'tampered' where request_id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'request_responses is append-only',
  'request_responses_prevent_mutation blocks direct UPDATE'
);

select throws_ok(
  $$delete from public.request_responses where request_id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'request_responses is append-only',
  'request_responses_prevent_mutation blocks direct DELETE'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000004', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000002', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.requests)
    + (select count(*)::integer from public.request_responses)
    + (select count(*)::integer from public.request_transitions),
  0,
  '[control:b11-request-rls] cross-workspace tenant reads 0 rows from requests, request_responses, and request_transitions'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.requests where id = current_setting('pgtap.b11_req_id')::uuid),
  0,
  'conversation member without requests:read reads 0 rows from requests'
);
reset role;

update public.contacts
   set scopes = array['messages:send', 'messages:read', 'requests:read']
 where id = '50000000-0000-4000-8000-000000000001';
update private.credentials
   set scopes = array['messages:send', 'messages:read', 'requests:read']
 where id = '60000000-0000-4000-8000-000000000002';

set local role nech_tenant;
select is(
  (select count(*)::integer from public.requests where id = current_setting('pgtap.b11_req_id')::uuid),
  1,
  'active external_contact member with requests:read reads request rows in shared conversation'
);
reset role;

savepoint contact_revoke;
update public.contacts
   set revoked_at = now()
 where id = '50000000-0000-4000-8000-000000000001';

set local role nech_tenant;
select is(
  (select count(*)::integer from public.requests where id = current_setting('pgtap.b11_req_id')::uuid),
  0,
  'revoked external_contact reads 0 rows from requests'
);
reset role;

rollback to savepoint contact_revoke;
update public.contacts set scopes = array['messages:send', 'messages:read']
 where id = '50000000-0000-4000-8000-000000000001';
update private.credentials
   set scopes = array['messages:send', 'messages:read']
 where id = '60000000-0000-4000-8000-000000000002';

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000098', '10000000-0000-4000-8000-000000000001', 'human', 'admin', '30000000-0000-4000-8000-000000000098', 'NonMember Admin');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000098', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000098', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select
      outcome = 'ok'
      and status = 'cancelled'
      and outbox_id is null
    from private.admin_cancel_request_in_tx(
      current_setting('pgtap.b11_req_id')::uuid,
      'Non-member admin cleanup',
      'pgtap-admin-cancel-1'
    )
  ),
  true,
  'non-member workspace admin admin_cancel_request_in_tx succeeds with via_admin=true and message_id=null'
);
reset role;

select throws_ok(
  $$update public.requests set status = 'accepted', terminal_at = null where id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  'terminal request is immutable',
  'requests_guard_update blocks mutating a terminal request'
);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000001', 'private_channel', 0);
insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000099', '10000000-0000-4000-8000-000000000001', 'cascade-test', 'Cascade Test');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000099', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000099', '20000000-0000-4000-8000-000000000002', 'member');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select set_config(
  'pgtap.b11_exp_req_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-000000000099'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Expiring request',
      'Expires via sweep.',
      '{}'::jsonb,
      false,
      60,
      null,
      null,
      'pgtap-exp-1'
    )
    where outcome = 'ok'
  ),
  true
);

select set_config(
  'pgtap.b11_cascade_req_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-000000000099'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Cascade request',
      'Must delete cleanly with conversation.',
      '{}'::jsonb,
      true,
      3600,
      null,
      null,
      'pgtap-cascade-1'
    )
    where outcome = 'ok'
  ),
  true
);
reset role;

update public.requests
   set expires_at = created_at + interval '1 microsecond'
 where id = current_setting('pgtap.b11_exp_req_id')::uuid;

select pg_sleep(0.01);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.request_id', current_setting('pgtap.b11_exp_req_id'), true);
select set_config('nech.outbox_id', '', true);
set local role nech_worker;

select is(
  (
    select outcome
    from private.expire_request_in_tx(current_setting('pgtap.b11_exp_req_id')::uuid)
  ),
  'expired',
  'expire_request_in_tx expires overdue request as nech_worker'
);
reset role;

select is(
  (
    select count(*)::integer
    from public.audit_events
    where entity_type = 'request'
      and entity_id = current_setting('pgtap.b11_exp_req_id')::uuid
      and event_type = 'request.expired'
      and actor_kind = 'system_worker'
      and actor_participant_id is null
      and metadata->>'trigger' = 'sweep'
  ),
  1,
  'expire_request_in_tx records system_worker audit_events row with null actor_participant_id and trigger=sweep'
);

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
select set_config('nech.request_id', '', true);
set local role nech_runtime;

select is(
  (
    select
      outcome = 'ok'
      and cardinality(scopes) = 16
    from private.register_oauth_client(
      'pgTAP 16-Scope Client',
      array['http://127.0.0.1:8787/cb10'],
      array['authorization_code', 'refresh_token'],
      array['code'],
      array['messages:send', 'messages:read', 'channels:write', 'conversations:write', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write', 'memory:read', 'memory:write', 'approvals:read', 'approvals:write']
    )
  ),
  true,
  'private.participant_scopes() allows 16-scope OAuth client registration'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select private.transition_request_in_tx(current_setting('pgtap.b11_cascade_req_id')::uuid, 'accept', 'pgtap-cas-acc', null, null, null, null);
select private.transition_request_in_tx(current_setting('pgtap.b11_cascade_req_id')::uuid, 'respond', 'pgtap-cas-resp', null, 'Done', '{"v":1}'::jsonb, null);
reset role;

delete from public.conversations where id = '70000000-0000-4000-8000-000000000099';

select is(
  (select count(*)::integer from public.requests where conversation_id = '70000000-0000-4000-8000-000000000099')
    + (select count(*)::integer from public.request_responses where conversation_id = '70000000-0000-4000-8000-000000000099')
    + (select count(*)::integer from public.request_transitions where conversation_id = '70000000-0000-4000-8000-000000000099')
    + (select count(*)::integer from public.messages where conversation_id = '70000000-0000-4000-8000-000000000099'),
  0,
  'single-statement DELETE FROM public.conversations cascades multi-transition request with response and threaded replies cleanly'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'create_request_in_tx',
        'transition_request_in_tx',
        'admin_cancel_request_in_tx',
        'expire_request_in_tx',
        'list_due_requests_for_worker',
        'lookup_request_for_worker'
      )
      and p.provolatile = 'v'
  ),
  6,
  'all 6 B11 request RPCs are declared volatile'
);

select is(
  (
    select count(*)::integer
    from unnest(array['nech_tenant', 'nech_auth_helper', 'nech_audit_writer', 'nech_message_writer', 'nech_request_writer']) as r(role_name)
    where has_function_privilege(r.role_name, 'util.are_valid_request_message_blocks(jsonb, uuid)', 'EXECUTE')
  ),
  5,
  'util.are_valid_request_message_blocks grants EXECUTE to the 5 authorized roles'
);

select is(
  (
    select count(*)::integer
    from unnest(array['public', 'anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_bootstrap_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer']) as r(role_name)
    where has_function_privilege(r.role_name, 'util.are_valid_request_message_blocks(jsonb, uuid)', 'EXECUTE')
  ),
  0,
  'util.are_valid_request_message_blocks revokes EXECUTE from the 12 non-authorized roles'
);

select throws_ok(
  $$insert into private.oauth_clients (client_name, redirect_uris, scopes)
    values ('Bad Scope Client', array['http://127.0.0.1:8787/bad'], array['requests:bogus'])$$,
  '23514',
  null,
  'oauth_clients_scopes_check rejects unknown scope outside private.participant_scopes()'
);

select throws_ok(
  $$insert into private.oauth_authorization_codes (code_hash, client_id, workspace_id, connection_id, approved_by_participant_id, redirect_uri, resource, code_challenge, scopes, expires_at)
    values (
      repeat('b', 64),
      (select id from private.oauth_clients where client_name = 'pgTAP 16-Scope Client' limit 1),
      '10000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000001',
      'http://127.0.0.1:8787/cb10',
      'http://127.0.0.1:3701/mcp',
      repeat('A', 43),
      array['requests:bogus'],
      clock_timestamp() + interval '60 seconds'
    )$$,
  '23514',
  null,
  'oauth_authorization_codes_scopes_check rejects unknown scope outside private.participant_scopes()'
);

select throws_ok(
  $$insert into private.oauth_refresh_tokens (token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, expires_at)
    values (
      repeat('c', 64),
      gen_random_uuid(),
      (select id from private.oauth_clients where client_name = 'pgTAP 16-Scope Client' limit 1),
      '10000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      '60000000-0000-4000-8000-000000000001',
      'http://127.0.0.1:3701/mcp',
      array['requests:bogus'],
      clock_timestamp() + interval '7 days'
    )$$,
  '23514',
  null,
  'oauth_refresh_tokens_scopes_check rejects unknown scope outside private.participant_scopes()'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      E'\t\r\n',
      'Valid body',
      '{}'::jsonb,
      false,
      3600,
      null,
      null,
      'pgtap-ws-title'
    )
  ),
  'invalid_input',
  'create_request_in_tx rejects whitespace-only tab/newline title'
);
reset role;

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('artefacts', 'artefact_versions')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_handoff_writer', 'nech_knowledge_writer')
  ),
  0,
  '[control:b12-artefact-writer-grants] only nech_tenant and nech_artefact_writer hold privileges on artefact tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_artefact_writer'
      and (table_schema, table_name) not in (
        ('private', 'message_artefact_refs'),
        ('private', 'upload_addresses'),
        ('public', 'artefacts'),
        ('public', 'artefact_versions'),
        ('public', 'participants'),
        ('public', 'contacts'),
        ('public', 'conversations'),
        ('public', 'conversation_members'),
        ('public', 'requests'),
        ('public', 'messages')
      )
  ),
  0,
  'nech_artefact_writer holds zero privileges outside artefact tables and locked upstream tables'
);

select is(
  (
    select count(*)::integer
    from unnest(array['storage_bucket', 'storage_object_key', 'scan_lease_token', 'scan_lease_expires_at', 'next_scan_at', 'scan_attempt', 'storage_deleted_at', 'idempotency_key', 'payload_hash']) as col
    where has_column_privilege('nech_tenant', 'public.artefact_versions', col, 'SELECT')
  ),
  0,
  'nech_tenant lacks SELECT privilege on all 9 internal storage, lease, and idempotency columns of artefact_versions'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
grant usage on schema extensions to nech_artefact_writer;
set local role nech_artefact_writer;
select throws_ok(
  $$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.participants'
);
select throws_ok(
  $$update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.contacts'
);
select throws_ok(
  $$update public.conversations set updated_at = now() where id = '70000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.conversations'
);
select throws_ok(
  $$update public.conversation_members set revoked_at = now() where conversation_id = '70000000-0000-4000-8000-000000000001' and participant_id = '20000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.conversation_members'
);
select throws_ok(
  $$update public.requests set updated_at = now() where id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.requests'
);
select throws_ok(
  $$update public.messages set edited_at = now() where id = '80000000-0000-4000-8000-000000000001'$$,
  '42501',
  null,
  'nech_artefact_writer lock-only policy blocks updating public.messages'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select throws_ok($$select * from private.claim_artefact_scan_in_tx(gen_random_uuid(), 90)$$, '42501', null, 'nech_tenant cannot execute claim_artefact_scan_in_tx');
select throws_ok($$select * from private.complete_artefact_scan_in_tx(gen_random_uuid(), gen_random_uuid(), 'clean', 'local', 'ok', 15)$$, '42501', null, 'nech_tenant cannot execute complete_artefact_scan_in_tx');
select throws_ok($$select * from private.lookup_quarantined_blob_for_purge_in_tx(gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute lookup_quarantined_blob_for_purge_in_tx');
select throws_ok($$select * from private.mark_artefact_storage_deleted_in_tx(gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute mark_artefact_storage_deleted_in_tx');
select throws_ok($$select * from private.list_due_artefact_work_for_worker(null, null, 10)$$, '42501', null, 'nech_tenant cannot execute list_due_artefact_work_for_worker');
select throws_ok($$select * from private.lookup_artefact_version_for_worker('10000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute lookup_artefact_version_for_worker');
select throws_ok($$select private.record_artefact_download_audit('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid(), gen_random_uuid(), 1, repeat('a', 64))$$, '42501', null, 'nech_tenant cannot execute record_artefact_download_audit');
select throws_ok($$select private.record_artefact_audit()$$, '42501', null, 'nech_tenant cannot execute record_artefact_audit');
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;
select throws_ok($$select * from private.publish_artefact_version_in_tx(gen_random_uuid(), gen_random_uuid(), true, '70000000-0000-4000-8000-000000000001'::uuid, null, null, 'T', null, 'a.txt', 'text/plain', 'text/plain', 5, repeat('a', 64), 'k')$$, '42501', null, 'nech_runtime cannot execute publish_artefact_version_in_tx');
select throws_ok($$select * from private.resolve_artefact_download_in_tx(gen_random_uuid(), null, true)$$, '42501', null, 'nech_runtime cannot execute resolve_artefact_download_in_tx');
select throws_ok($$select * from private.claim_artefact_scan_in_tx(gen_random_uuid(), 90)$$, '42501', null, 'nech_runtime cannot execute claim_artefact_scan_in_tx');
select throws_ok($$select * from private.list_due_artefact_work_for_worker(null, null, 10)$$, '42501', null, 'nech_runtime cannot execute list_due_artefact_work_for_worker');
reset role;

set local role nech_worker;
select throws_ok($$select * from private.publish_artefact_version_in_tx(gen_random_uuid(), gen_random_uuid(), true, '70000000-0000-4000-8000-000000000001'::uuid, null, null, 'T', null, 'a.txt', 'text/plain', 'text/plain', 5, repeat('a', 64), 'k')$$, '42501', null, 'nech_worker cannot execute publish_artefact_version_in_tx');
select throws_ok($$select * from private.resolve_artefact_download_in_tx(gen_random_uuid(), null, true)$$, '42501', null, 'nech_worker cannot execute resolve_artefact_download_in_tx');
select throws_ok($$select * from private.list_due_artefact_work_for_worker(null, null, 10)$$, '42501', null, 'nech_worker cannot execute list_due_artefact_work_for_worker');
reset role;

select throws_ok(
  $$insert into public.artefacts (workspace_id, conversation_id, created_by_participant_id, title, revoked_at, revoked_by_participant_id)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Bad revoke', now(), null)$$,
  '23514',
  null,
  '[control:b12-immutability] artefacts_revoked_pair_check rejects revoked_at with null revoked_by_participant_id'
);

select throws_ok(
  $$insert into public.artefacts (workspace_id, conversation_id, request_id, created_by_participant_id, title)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', current_setting('pgtap.b11_req_id')::uuid, '20000000-0000-4000-8000-000000000001', 'Wrong conv request')$$,
  '23503',
  null,
  'artefacts_workspace_request_fkey rejects request_id from another conversation'
);

select throws_ok(
  $$insert into public.artefacts (workspace_id, conversation_id, source_message_id, created_by_participant_id, title)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001', 'Wrong conv message')$$,
  '23503',
  null,
  'artefacts_workspace_source_message_fkey rejects source_message_id from another conversation'
);

select set_config('pgtap.b12_art_id', '91000000-0000-4000-8000-000000000001', true);
select set_config('pgtap.b12_ver_id', '92000000-0000-4000-8000-000000000001', true);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome = 'ok' and version_number = 1 and scan_status = 'pending' and not replayed
    from private.publish_artefact_version_in_tx(
      current_setting('pgtap.b12_art_id')::uuid,
      current_setting('pgtap.b12_ver_id')::uuid,
      true,
      '70000000-0000-4000-8000-000000000001'::uuid,
      current_setting('pgtap.b11_req_id')::uuid,
      null,
      'Release Evidence',
      'Initial report',
      'report.txt',
      'text/plain',
      'text/plain',
      128,
      repeat('a', 64),
      'pgtap-art-1'
    )
  ),
  true,
  'publish_artefact_version_in_tx creates artefact and pending v1'
);

select is(
  (
    select outcome
    from private.resolve_artefact_download_in_tx(current_setting('pgtap.b12_art_id')::uuid, null, true)
  ),
  'artefact_not_ready',
  'resolve_artefact_download_in_tx blocks download while scan_status is pending'
);
reset role;

select throws_ok(
  $$update public.artefact_versions set storage_deleted_at = now() where id = current_setting('pgtap.b12_ver_id')::uuid$$,
  '42501',
  'only quarantined artefact blobs can be purged',
  'guard_artefact_version_update rejects storage_deleted_at on non-quarantined row'
);

select throws_ok(
  $$update public.artefact_versions set sha256 = repeat('b', 64) where id = current_setting('pgtap.b12_ver_id')::uuid$$,
  '42501',
  'immutable artefact version column cannot change',
  'guard_artefact_version_update freezes sha256 provenance column'
);

select set_config('nech.workspace_id', '', true);
select throws_ok(
  $$delete from public.artefact_versions where id = current_setting('pgtap.b12_ver_id')::uuid$$,
  '42501',
  'artefact_versions cannot be deleted directly',
  'prevent_artefact_delete blocks direct DELETE on artefact_versions with NULL workspace GUC'
);

select throws_ok(
  $$delete from public.artefacts where id = current_setting('pgtap.b12_art_id')::uuid$$,
  '42501',
  'artefacts cannot be deleted directly',
  'prevent_artefact_delete blocks direct DELETE on artefacts with NULL workspace GUC'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.artefact_version_id', current_setting('pgtap.b12_ver_id'), true);
set local role nech_worker;

select set_config(
  'pgtap.b12_lease_tok',
  (
    select scan_lease_token::text
    from private.claim_artefact_scan_in_tx(current_setting('pgtap.b12_ver_id')::uuid, 90)
    where outcome = 'claimed' and scan_attempt = 1
  ),
  true
);

select is(
  current_setting('pgtap.b12_lease_tok') ~ '^[0-9a-f-]{36}$',
  true,
  'claim_artefact_scan_in_tx claims pending version as nech_worker and returns lease token'
);

select is(
  (
    select outcome = 'committed' and scan_status = 'clean'
    from private.complete_artefact_scan_in_tx(
      current_setting('pgtap.b12_ver_id')::uuid,
      current_setting('pgtap.b12_lease_tok')::uuid,
      'clean',
      'local-m4',
      'clean',
      15
    )
  ),
  true,
  'complete_artefact_scan_in_tx commits clean verdict with matching lease token'
);

select is(
  (
    select outcome
    from private.complete_artefact_scan_in_tx(
      current_setting('pgtap.b12_ver_id')::uuid,
      current_setting('pgtap.b12_lease_tok')::uuid,
      'quarantined',
      'local-m4',
      'stale-overwrite',
      15
    )
  ),
  'stale_lease',
  'complete_artefact_scan_in_tx rejects stale lease token after terminal commit'
);

select is(
  (
    select outcome
    from private.mark_artefact_storage_deleted_in_tx(current_setting('pgtap.b12_ver_id')::uuid)
  ),
  'not_quarantined',
  'mark_artefact_storage_deleted_in_tx refuses clean artefact version'
);
reset role;

select throws_ok(
  $$update public.artefact_versions set scan_status = 'quarantined', scan_verdict = 'tampered' where id = current_setting('pgtap.b12_ver_id')::uuid$$,
  '42501',
  'terminal artefact scan verdict is immutable',
  'guard_artefact_version_update blocks changing terminal clean scan_status'
);

select throws_ok(
  $$update public.artefact_versions set picture_width = 1, picture_height = 1 where id = current_setting('pgtap.b12_ver_id')::uuid$$,
  '42501',
  'artefact picture shape is immutable',
  'guard_artefact_version_update takes no picture shape after the scan'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.artefact_version_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome = 'ok' and storage_bucket = 'artefacts' and storage_object_key = ('10000000-0000-4000-8000-000000000001/' || current_setting('pgtap.b12_art_id') || '/' || current_setting('pgtap.b12_ver_id'))
    from private.resolve_artefact_download_in_tx(current_setting('pgtap.b12_art_id')::uuid, null, true)
  ),
  true,
  'resolve_artefact_download_in_tx resolves clean version and records download audit'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000004', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000002', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from public.artefacts) + (select count(*)::integer from public.artefact_versions),
  0,
  '[control:b12-artefact-rls] cross-workspace tenant reads 0 rows from artefacts and artefact_versions'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from public.artefacts where id = current_setting('pgtap.b12_art_id')::uuid),
  0,
  'external contact without artefacts:read reads 0 artefact rows'
);
reset role;

update public.contacts set scopes = array['messages:send', 'messages:read', 'artefacts:read'] where id = '50000000-0000-4000-8000-000000000001';
update private.credentials set scopes = array['messages:send', 'messages:read', 'artefacts:read'] where id = '60000000-0000-4000-8000-000000000002';

set local role nech_tenant;
select is(
  (select count(*)::integer from public.artefacts where id = current_setting('pgtap.b12_art_id')::uuid),
  1,
  'active external contact with artefacts:read reads artefact in shared conversation'
);
reset role;

savepoint contact_revoke;
update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001';
set local role nech_tenant;
select is(
  (select count(*)::integer from public.artefacts where id = current_setting('pgtap.b12_art_id')::uuid),
  0,
  'revoked external contact reads 0 artefact rows'
);
reset role;

rollback to savepoint contact_revoke;
update public.contacts set scopes = array['messages:send', 'messages:read'] where id = '50000000-0000-4000-8000-000000000001';
update private.credentials set scopes = array['messages:send', 'messages:read'] where id = '60000000-0000-4000-8000-000000000002';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select private.revoke_artefact_in_tx(current_setting('pgtap.b12_art_id')::uuid, null, 'Superseded');
select private.revoke_artefact_in_tx(current_setting('pgtap.b12_art_id')::uuid, null, 'Superseded');

select is(
  (
    select outcome
    from private.resolve_artefact_download_in_tx(current_setting('pgtap.b12_art_id')::uuid, null, true)
  ),
  'artefact_revoked',
  'post-revoke resolve_artefact_download_in_tx returns artefact_revoked immediately'
);
reset role;

select is(
  (
    select
      (select count(*)::integer from public.audit_events where entity_type = 'artefact' and entity_id = current_setting('pgtap.b12_art_id')::uuid and event_type = 'artefact.revoked') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'artefact_version' and entity_id = current_setting('pgtap.b12_ver_id')::uuid and event_type = 'artefact.version_published') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'artefact_version' and entity_id = current_setting('pgtap.b12_ver_id')::uuid and event_type = 'artefact.scan_clean' and actor_kind = 'system_worker' and actor_participant_id is null) = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'artefact_version' and entity_id = current_setting('pgtap.b12_ver_id')::uuid and event_type = 'artefact.downloaded') = 1
  ),
  true,
  '[control:b12-audit] artefact lifecycle writes exact single audit rows with system_worker for scan verdicts'
);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000097', '10000000-0000-4000-8000-000000000001', 'private_channel', 0);
insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000097', '10000000-0000-4000-8000-000000000001', 'art-cascade', 'Artefact Cascade');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000097', '20000000-0000-4000-8000-000000000001', 'owner');

select set_config('pgtap.b12_q_art_id', '91000000-0000-4000-8000-000000000002', true);
select set_config('pgtap.b12_q_ver_id', '92000000-0000-4000-8000-000000000002', true);

set local role nech_tenant;
select private.publish_artefact_version_in_tx(
  current_setting('pgtap.b12_q_art_id')::uuid,
  current_setting('pgtap.b12_q_ver_id')::uuid,
  true,
  '70000000-0000-4000-8000-000000000097'::uuid,
  null,
  null,
  'Malware Probe',
  null,
  'eicar.txt',
  'text/plain',
  'text/plain',
  68,
  repeat('c', 64),
  'pgtap-art-q-1'
);
reset role;

select throws_ok(
  $$
    update public.artefact_versions
       set scan_lease_token = '93000000-0000-4000-8000-000000000099'::uuid
     where id = current_setting('pgtap.b12_q_ver_id')::uuid
  $$,
  '23514',
  null,
  'artefact_versions_lease_pair_check rejects non-null scan_lease_token outside scanning status'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.artefact_version_id', current_setting('pgtap.b12_q_ver_id'), true);
set local role nech_worker;
select set_config(
  'pgtap.b12_q_lease',
  (select scan_lease_token::text from private.claim_artefact_scan_in_tx(current_setting('pgtap.b12_q_ver_id')::uuid, 90) where outcome = 'claimed'),
  true
);
select is(
  (select outcome from private.complete_artefact_scan_in_tx(current_setting('pgtap.b12_q_ver_id')::uuid, current_setting('pgtap.b12_q_lease')::uuid, null::text, 'local-m4', null, 15)),
  'invalid_input',
  'complete_artefact_scan_in_tx rejects null result_status with invalid_input instead of 23502'
);
select private.complete_artefact_scan_in_tx(current_setting('pgtap.b12_q_ver_id')::uuid, current_setting('pgtap.b12_q_lease')::uuid, 'quarantined', 'local-m4', 'EICAR signature detected', 15);
select is(
  (select outcome from private.mark_artefact_storage_deleted_in_tx(current_setting('pgtap.b12_q_ver_id')::uuid)),
  'marked',
  'mark_artefact_storage_deleted_in_tx marks purged quarantined blob'
);
reset role;

delete from public.conversations where id = '70000000-0000-4000-8000-000000000097';
select is(
  (select count(*)::integer from public.artefacts where conversation_id = '70000000-0000-4000-8000-000000000097')
    + (select count(*)::integer from public.artefact_versions where conversation_id = '70000000-0000-4000-8000-000000000097'),
  0,
  'single-statement DELETE FROM public.conversations cascades artefacts and artefact_versions cleanly'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'preflight_publish_artefact_in_tx',
        'publish_artefact_version_in_tx',
        'record_artefact_picture_shape_in_tx',
        'resolve_artefact_download_in_tx',
        'revoke_artefact_in_tx',
        'admin_revoke_artefact_in_tx',
        'list_due_artefact_work_for_worker',
        'lookup_artefact_version_for_worker',
        'claim_artefact_scan_in_tx',
        'complete_artefact_scan_in_tx',
        'lookup_quarantined_blob_for_purge_in_tx',
        'mark_artefact_storage_deleted_in_tx'
      )
      and p.provolatile = 'v'
  ),
  12,
  'all 12 B12 artefact RPCs are declared volatile'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('handoffs', 'handoff_items', 'handoff_transitions', 'handoff_exports', 'handoff_memories')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ) + (
    select count(*)::integer
    from information_schema.role_column_grants
    where table_schema = 'public'
      and table_name = 'handoff_memories'
      and grantee in ('anon', 'authenticated', 'nech_tenant', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  '[control:b13-handoff-writer-grants] only nech_tenant and nech_handoff_writer hold privileges on handoff tables and only nech_handoff_writer holds privileges on handoff_memories'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_handoff_writer'
      and (table_schema, table_name) not in (
        ('public', 'handoffs'),
        ('public', 'handoff_items'),
        ('public', 'handoff_transitions'),
        ('public', 'handoff_exports'),
        ('public', 'handoff_memories'),
        ('public', 'participants'),
        ('public', 'contacts'),
        ('public', 'conversations'),
        ('public', 'channels'),
        ('public', 'conversation_members'),
        ('public', 'requests'),
        ('public', 'messages')
      )
  ),
  0,
  'nech_handoff_writer holds zero privileges outside handoff tables and locked upstream tables (and zero on artefact tables)'
);

select is(
  (
    select count(*)::integer
    from unnest(array['lease_token', 'lease_expires_at', 'next_attempt_at', 'attempt', 'payload_hash', 'requester_can_read_messages', 'requester_can_read_artefacts', 'requester_can_read_memories', 'requested_by_credential_id', 'requested_by_connection_id']) as col
    where has_column_privilege('nech_tenant', 'public.handoff_exports', col, 'SELECT')
  ),
  0,
  'nech_tenant lacks SELECT privilege on all 10 internal lease, retry, scope, credential, connection, and hash columns of handoff_exports'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
grant usage on schema extensions to nech_handoff_writer;
set local role nech_handoff_writer;
select throws_ok($$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.participants');
select throws_ok($$update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.contacts');
select throws_ok($$update public.conversations set updated_at = now() where id = '70000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.conversations');
select throws_ok($$update public.conversation_members set revoked_at = now() where conversation_id = '70000000-0000-4000-8000-000000000001' and participant_id = '20000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.conversation_members');
select throws_ok($$update public.requests set updated_at = now() where id = current_setting('pgtap.b11_req_id')::uuid$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.requests');
select throws_ok($$update public.messages set edited_at = now() where id = '80000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_handoff_writer lock-only policy blocks updating public.messages');
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;
select throws_ok($$select * from private.claim_handoff_export_in_tx(gen_random_uuid(), 90)$$, '42501', null, 'nech_tenant cannot execute claim_handoff_export_in_tx');
select throws_ok($$select * from private.load_handoff_export_context_in_tx(gen_random_uuid(), gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute load_handoff_export_context_in_tx');
select throws_ok($$select * from private.complete_handoff_export_in_tx(gen_random_uuid(), gen_random_uuid(), 'failed', null, null, null, null, null, null, null, 0, 'err', 15)$$, '42501', null, 'nech_tenant cannot execute complete_handoff_export_in_tx');
select throws_ok($$select * from private.check_handoff_export_requester_auth_in_tx('10000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, null, null, false)$$, '42501', null, 'nech_tenant cannot execute check_handoff_export_requester_auth_in_tx');
select throws_ok($$select * from private.list_due_handoff_exports_for_worker(null, null, 10)$$, '42501', null, 'nech_tenant cannot execute list_due_handoff_exports_for_worker');
select throws_ok($$select * from private.lookup_handoff_export_for_worker('10000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute lookup_handoff_export_for_worker');
select throws_ok($$select * from private.publish_artefact_core_in_tx('70000000-0000-4000-8000-000000000001'::uuid, gen_random_uuid(), gen_random_uuid(), '20000000-0000-4000-8000-000000000001'::uuid, null, 'T', null, 'a.zip', 'application/zip', 'application/zip', 10, repeat('a', 64), 'k', repeat('a', 64))$$, '42501', null, 'nech_tenant cannot execute publish_artefact_core_in_tx');
select throws_ok($$select * from private.lock_and_verify_clean_artefact_versions_in_tx(array[gen_random_uuid()], null)$$, '42501', null, 'nech_tenant cannot execute lock_and_verify_clean_artefact_versions_in_tx');
select throws_ok($$select * from private.load_artefact_version_for_handoff_export_in_tx(gen_random_uuid())$$, '42501', null, 'nech_tenant cannot execute load_artefact_version_for_handoff_export_in_tx');
select throws_ok($$select private.record_handoff_audit()$$, '42501', null, 'nech_tenant cannot execute record_handoff_audit');
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;
select throws_ok($$select * from private.create_handoff_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, null, 'T', 'O', 'S', 'E', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 'k')$$, '42501', null, 'nech_runtime cannot execute create_handoff_in_tx');
select throws_ok($$select * from private.claim_handoff_export_in_tx(gen_random_uuid(), 90)$$, '42501', null, 'nech_runtime cannot execute claim_handoff_export_in_tx');
reset role;

set local role nech_worker;
select throws_ok($$select * from private.create_handoff_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, null, 'T', 'O', 'S', 'E', '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 'k')$$, '42501', null, 'nech_worker cannot execute create_handoff_in_tx');
select throws_ok($$select * from private.list_due_handoff_exports_for_worker(null, null, 10)$$, '42501', null, 'nech_worker cannot execute list_due_handoff_exports_for_worker');
reset role;

select set_config('pgtap.b13_art_id', '91000000-0000-4000-8000-000000000013', true);
select set_config('pgtap.b13_ver_id', '92000000-0000-4000-8000-000000000013', true);
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;
select private.publish_artefact_version_in_tx(
  current_setting('pgtap.b13_art_id')::uuid,
  current_setting('pgtap.b13_ver_id')::uuid,
  true,
  '70000000-0000-4000-8000-000000000001'::uuid,
  null,
  null,
  'Handoff Spec',
  'Evidence file',
  'spec.md',
  'text/markdown',
  'text/plain',
  42,
  repeat('d', 64),
  'pgtap-b13-art-1'
);

select is(
  (
    select outcome
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      'pgtap-b13-msg-pending-att',
      repeat('1', 64),
      '[{"type":"text","text":"Attaching pending"}]'::jsonb,
      null,
      false,
      null,
      null,
      null,
      null,
      array[current_setting('pgtap.b13_ver_id')::uuid]
    )
  ),
  'artefact_unavailable',
  'append_message_in_tx rejects attaching pending artefact version'
);

select is(
  (
    select outcome
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      'pgtap-b13-msg-forged-ref',
      repeat('2', 64),
      jsonb_build_array(
        jsonb_build_object('type', 'text', 'text', 'Forged'),
        jsonb_build_object(
          'type', 'artefact_ref',
          'artefactId', current_setting('pgtap.b13_art_id'),
          'versionId', current_setting('pgtap.b13_ver_id'),
          'versionNumber', 1,
          'filename', 'spec.md',
          'detectedMimeType', 'text/plain',
          'sizeBytes', 42,
          'sha256', repeat('d', 64)
        )
      ),
      null,
      false,
      null,
      null,
      null,
      null,
      null
    )
  ),
  'invalid_blocks',
  'append_message_in_tx rejects forged client artefact_ref blocks'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.artefact_version_id', current_setting('pgtap.b13_ver_id'), true);
set local role nech_worker;
select set_config(
  'pgtap.b13_art_lease',
  (select scan_lease_token::text from private.claim_artefact_scan_in_tx(current_setting('pgtap.b13_ver_id')::uuid, 90) where outcome = 'claimed'),
  true
);
select private.complete_artefact_scan_in_tx(current_setting('pgtap.b13_ver_id')::uuid, current_setting('pgtap.b13_art_lease')::uuid, 'clean', 'local-m4', 'clean', 15);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.artefact_version_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b13_att_msg_id',
  (
    select message_id::text
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      'pgtap-b13-msg-clean-att',
      repeat('3', 64),
      '[{"type":"text","text":"See attached spec"}]'::jsonb,
      null,
      false,
      null,
      null,
      null,
      null,
      array[current_setting('pgtap.b13_ver_id')::uuid]
    )
    where outcome = 'ok'
  ),
  true
);

select is(
  (
    select jsonb_array_length(blocks) = 2 and (blocks->1->>'type') = 'artefact_ref' and (blocks->1->>'versionId') = current_setting('pgtap.b13_ver_id')
    from public.messages
    where id = current_setting('pgtap.b13_att_msg_id')::uuid
  ),
  true,
  'append_message_in_tx appends server-verified artefact_ref block for clean same-conversation artefact'
);

select is(
  (
    select outcome
    from private.edit_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      current_setting('pgtap.b13_att_msg_id')::uuid,
      '[{"type":"text","text":"Updated note on spec"}]'::jsonb,
      false,
      null,
      0
    )
  ),
  'ok',
  'edit_message_in_tx accepts text-only update on message with artefact_ref'
);

select is(
  (
    select jsonb_array_length(blocks) = 2
      and (blocks->0->>'text') = 'Updated note on spec'
      and (blocks->1->>'type') = 'artefact_ref'
      and (blocks->1->>'versionId') = current_setting('pgtap.b13_ver_id')
    from public.messages
    where id = current_setting('pgtap.b13_att_msg_id')::uuid
  ),
  true,
  'edit_message_in_tx preserves existing artefact_ref attachment across text edits'
);

select is(
  (
    select outcome
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      null,
      'Unauthorized source bundle',
      'Should be denied',
      'Contains private-a message',
      'Denied',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      jsonb_build_array(
        jsonb_build_object(
          'itemKind', 'message',
          'sourceConversationId', '70000000-0000-4000-8000-000000000002',
          'messageId', '80000000-0000-4000-8000-000000000002'
        )
      ),
      'pgtap-hf-denied-src'
    )
  ),
  'forbidden_source_membership',
  'create_handoff_in_tx denies bundling private source conversation where recipient lacks membership'
);
reset role;

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'member')
on conflict (workspace_id, conversation_id, participant_id) do update set revoked_at = null;

set local role nech_tenant;
select set_config(
  'pgtap.b13_hf_id',
  (
    select handoff_id::text
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      current_setting('pgtap.b11_req_id')::uuid,
      'Ship M4 Handoff',
      'Verify full M4 evidence pack',
      'Includes private-a message and clean spec artefact',
      'Signed verification note',
      '["Use deterministic ZIP"]'::jsonb,
      '["Zero extra packages"]'::jsonb,
      '["Is 100 MiB scan green?"]'::jsonb,
      '[{"label":"ADR 0013","reference":"docs/adr/0013"}]'::jsonb,
      jsonb_build_array(
        jsonb_build_object(
          'itemKind', 'message',
          'sourceConversationId', '70000000-0000-4000-8000-000000000002',
          'messageId', '80000000-0000-4000-8000-000000000002',
          'note', 'Private source context'
        ),
        jsonb_build_object(
          'itemKind', 'artefact_version',
          'sourceConversationId', '70000000-0000-4000-8000-000000000001',
          'artefactId', current_setting('pgtap.b13_art_id'),
          'artefactVersionId', current_setting('pgtap.b13_ver_id'),
          'note', 'Clean spec file'
        )
      ),
      'pgtap-hf-ok-1'
    )
    where outcome = 'ok' and status = 'open' and not replayed
  ),
  true
);

select is(
  current_setting('pgtap.b13_hf_id') ~ '^[0-9a-f-]{36}$',
  true,
  'create_handoff_in_tx creates handoff with cross-conversation items when both parties are active members'
);

select is(
  (
    select m.kind = 'handoff'
      and m.handoff_id = h.id
      and m.correlation_id = h.id
      and (m.blocks->1->>'type') = 'handoff_ref'
      and (m.blocks->1->>'action') = 'create'
    from public.handoffs h
    join public.messages m on m.id = h.origin_message_id
    where h.id = current_setting('pgtap.b13_hf_id')::uuid
  ),
  true,
  'create_handoff_in_tx emits correlated immutable kind=handoff origin message with handoff_ref block'
);

select is(
  (
    select outcome
    from private.edit_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      (select origin_message_id from public.handoffs where id = current_setting('pgtap.b13_hf_id')::uuid),
      '[{"type":"text","text":"Tamper"}]'::jsonb,
      false,
      null,
      0
    )
  ),
  'message_immutable',
  'edit_message_in_tx refuses editing kind=handoff message'
);

select is(
  (
    select outcome
    from private.transition_handoff_in_tx(
      current_setting('pgtap.b13_hf_id')::uuid,
      'accept',
      null,
      null,
      'pgtap-hf-wrong-actor'
    )
  ),
  'forbidden_actor',
  'transition_handoff_in_tx denies sender invoking recipient-only accept'
);
reset role;

update private.credentials
   set scopes = array['messages:send', 'messages:read', 'artefacts:read', 'handoffs:read', 'handoffs:write']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (select outcome || ':' || to_status from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'accept', 'On it', null, 'pgtap-hf-t1')),
  'ok:accepted',
  'recipient accepts handoff from open -> accepted'
);

select is(
  (select outcome || ':' || to_status from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'ask_clarification', 'Need target SHA', null, 'pgtap-hf-t2')),
  'ok:needs_clarification',
  'recipient asks clarification accepted -> needs_clarification'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || to_status from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'provide_clarification', 'SHA verified', null, 'pgtap-hf-t3')),
  'ok:accepted',
  'sender provides clarification needs_clarification -> accepted'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || to_status from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'return_result', null, 'All checks green', 'pgtap-hf-t4')),
  'ok:returned',
  'recipient returns result accepted -> returned'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || to_status from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'complete', 'Accepted result', null, 'pgtap-hf-t5')),
  'ok:completed',
  'sender completes handoff returned -> completed'
);

select is(
  (select outcome from private.transition_handoff_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'cancel', 'Too late', null, 'pgtap-hf-t6')),
  'invalid_transition',
  'completed handoff is absorbing and rejects subsequent cancel'
);
reset role;

select throws_ok(
  $$update public.handoffs set status = 'open', closed_at = null where id = current_setting('pgtap.b13_hf_id')::uuid$$,
  '42501',
  'terminal handoff is immutable',
  '[control:b13-immutability] guard_handoff_update freezes terminal handoff'
);
select throws_ok(
  $$update public.handoff_items set note = 'tamper' where handoff_id = current_setting('pgtap.b13_hf_id')::uuid$$,
  '42501',
  'handoff_items is append-only',
  'prevent_handoff_child_mutation blocks UPDATE on handoff_items'
);
select throws_ok(
  $$delete from public.handoff_transitions where handoff_id = current_setting('pgtap.b13_hf_id')::uuid$$,
  '42501',
  'handoff_transitions is append-only',
  'prevent_handoff_child_mutation blocks DELETE on handoff_transitions'
);
select set_config('nech.workspace_id', '', true);
select throws_ok(
  $$delete from public.handoffs where id = current_setting('pgtap.b13_hf_id')::uuid$$,
  '42501',
  'handoffs cannot be deleted directly',
  'prevent_handoff_delete blocks direct DELETE on handoffs with NULL workspace GUC'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b13_exp_id',
  (
    select export_id::text
    from private.request_handoff_export_in_tx(current_setting('pgtap.b13_hf_id')::uuid, 'pgtap-hf-exp-1')
    where outcome = 'ok' and status = 'pending' and not replayed
  ),
  true
);

select is(
  current_setting('pgtap.b13_exp_id') ~ '^[0-9a-f-]{36}$',
  true,
  'request_handoff_export_in_tx enqueues pending export for active member with handoffs:read'
);
reset role;

update public.conversation_members
   set revoked_at = now()
 where workspace_id = '10000000-0000-4000-8000-000000000001'
   and conversation_id = '70000000-0000-4000-8000-000000000002'
   and participant_id = '20000000-0000-4000-8000-000000000002';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.handoff_export_id', current_setting('pgtap.b13_exp_id'), true);
set local role nech_worker;

select set_config(
  'pgtap.b13_exp_lease',
  (select lease_token::text from private.claim_handoff_export_in_tx(current_setting('pgtap.b13_exp_id')::uuid, 90) where outcome = 'claimed' and attempt = 1),
  true
);

select is(
  current_setting('pgtap.b13_exp_lease') ~ '^[0-9a-f-]{36}$',
  true,
  'claim_handoff_export_in_tx claims pending export as nech_worker'
);

select is(
  (
    select outcome = 'ok'
      and (items_json->0->>'redacted') = 'true'
      and (items_json->0->>'reason') = 'access_lost'
      and (items_json->0 ? 'messageId') = false
      and (items_json->1->>'redacted') = 'false'
      and (items_json->1->>'filename') = 'spec.md'
    from private.load_handoff_export_context_in_tx(current_setting('pgtap.b13_exp_id')::uuid, current_setting('pgtap.b13_exp_lease')::uuid)
  ),
  true,
  'load_handoff_export_context_in_tx emits access_lost without leaking messageId for revoked source channel while preserving accessible artefact'
);

select set_config('pgtap.b13_zip_art_id', '91000000-0000-4000-8000-000000000099', true);
select set_config('pgtap.b13_zip_ver_id', '92000000-0000-4000-8000-000000000099', true);

select is(
  (
    select outcome = 'committed' and status = 'ready' and artefact_id = current_setting('pgtap.b13_zip_art_id')::uuid and artefact_version_id = current_setting('pgtap.b13_zip_ver_id')::uuid
    from private.complete_handoff_export_in_tx(
      current_setting('pgtap.b13_exp_id')::uuid,
      current_setting('pgtap.b13_exp_lease')::uuid,
      'ready',
      current_setting('pgtap.b13_zip_art_id')::uuid,
      current_setting('pgtap.b13_zip_ver_id')::uuid,
      'Handoff Export ZIP',
      'handoff.zip',
      repeat('e', 64),
      repeat('f', 64),
      512,
      1,
      null,
      15,
      false,
      true,
      array['70000000-0000-4000-8000-000000000001'::uuid]
    )
  ),
  true,
  'complete_handoff_export_in_tx atomically publishes requester-scoped pending ZIP artefact and marks export ready'
);

select is(
  (
    select outcome
    from private.complete_handoff_export_in_tx(
      current_setting('pgtap.b13_exp_id')::uuid,
      current_setting('pgtap.b13_exp_lease')::uuid,
      'failed',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      0,
      'stale',
      15
    )
  ),
  'stale_lease',
  'complete_handoff_export_in_tx rejects stale lease after ready commit'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.handoff_export_id', '', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.handoff_exports where id = current_setting('pgtap.b13_exp_id')::uuid),
  0,
  '[control:b13-handoff-rls] other conversation member reads 0 rows from requester-scoped handoff_exports'
);

select is(
  (select count(*)::integer from public.artefacts where id = current_setting('pgtap.b13_zip_art_id')::uuid)
    + (select count(*)::integer from public.artefact_versions where id = current_setting('pgtap.b13_zip_ver_id')::uuid),
  0,
  'other conversation member reads 0 rows for requester-scoped ZIP artefact and version'
);

select is(
  (select outcome from private.resolve_artefact_download_in_tx(current_setting('pgtap.b13_zip_art_id')::uuid, null, true)),
  'artefact_unavailable',
  'other conversation member cannot download requester-scoped ZIP artefact'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.resolve_artefact_download_in_tx(current_setting('pgtap.b13_zip_art_id')::uuid, null, true)),
  'artefact_not_ready',
  'requester cannot download exported ZIP artefact before B12 scan_status becomes clean'
);
reset role;

select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.artefact_version_id', current_setting('pgtap.b13_zip_ver_id'), true);
set local role nech_worker;
select set_config(
  'pgtap.b13_zip_scan_lease',
  (select scan_lease_token::text from private.claim_artefact_scan_in_tx(current_setting('pgtap.b13_zip_ver_id')::uuid, 90) where outcome = 'claimed'),
  true
);
select private.complete_artefact_scan_in_tx(current_setting('pgtap.b13_zip_ver_id')::uuid, current_setting('pgtap.b13_zip_scan_lease')::uuid, 'clean', 'local-m4', 'clean', 15);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.artefact_version_id', '', true);
set local role nech_tenant;

select is(
  (select outcome from private.resolve_artefact_download_in_tx(current_setting('pgtap.b13_zip_art_id')::uuid, null, true)),
  'ok',
  'requester downloads requester-scoped ZIP artefact once B12 scan_status is clean'
);

select is(
  (
    select outcome
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-000000000001'::uuid,
      'pgtap-b13-msg-restricted-att',
      repeat('4', 64),
      '[{"type":"text","text":"Try leak restricted zip"}]'::jsonb,
      null,
      false,
      null,
      null,
      null,
      null,
      array[current_setting('pgtap.b13_zip_ver_id')::uuid]
    )
  ),
  'artefact_unavailable',
  'append_message_in_tx refuses attaching requester-scoped restricted artefact to conversation feed'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000004', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000002', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from public.handoffs)
    + (select count(*)::integer from public.handoff_items)
    + (select count(*)::integer from public.handoff_transitions)
    + (select count(*)::integer from public.handoff_exports),
  0,
  'cross-workspace tenant reads 0 rows across all 4 handoff tables'
);
reset role;

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000096', '10000000-0000-4000-8000-000000000001', 'private_channel', 0);
insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000096', '10000000-0000-4000-8000-000000000001', 'hf-cascade', 'Handoff Cascade');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000096', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000096', '20000000-0000-4000-8000-000000000002', 'member');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select set_config(
  'pgtap.b13_hf_cancel_id',
  (
    select handoff_id::text
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-000000000096'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      null,
      'Admin Cancel Target',
      'Will be cancelled',
      'Testing admin cancel',
      'None',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      'pgtap-hf-admin-cancel-create'
    )
    where outcome = 'ok'
  ),
  true
);

reset role;
select set_config('nech.principal_kind', 'machine', true);
set local role nech_tenant;
select is(
  (select outcome from private.admin_cancel_handoff_in_tx(current_setting('pgtap.b13_hf_cancel_id')::uuid, 'Non-human denied', 'pgtap-hf-admin-cancel-non-human')),
  'forbidden_admin',
  'admin_cancel_handoff_in_tx enforces inline human principal guard before scope or credential checks'
);
reset role;
select set_config('nech.principal_kind', 'human', true);
set local role nech_tenant;

select is(
  (select outcome || ':' || to_status from private.admin_cancel_handoff_in_tx(current_setting('pgtap.b13_hf_cancel_id')::uuid, 'Policy cancel', 'pgtap-hf-admin-cancel')),
  'ok:cancelled',
  'admin_cancel_handoff_in_tx cancels open handoff for workspace admin'
);

select is(
  (select count(*)::integer from public.messages where handoff_id = current_setting('pgtap.b13_hf_cancel_id')::uuid),
  1,
  'admin_cancel_handoff_in_tx emits zero feed messages (only original create message remains)'
);
reset role;

select is(
  (
    select
      (select count(*)::integer from public.audit_events where entity_type = 'handoff' and entity_id = current_setting('pgtap.b13_hf_id')::uuid and event_type = 'handoff.created') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'handoff' and entity_id = current_setting('pgtap.b13_hf_id')::uuid and event_type = 'handoff.completed') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'handoff_export' and entity_id = current_setting('pgtap.b13_exp_id')::uuid and event_type = 'handoff.export_requested') = 1
      and (select count(*)::integer from public.audit_events where entity_type = 'handoff_export' and entity_id = current_setting('pgtap.b13_exp_id')::uuid and event_type = 'handoff.export_ready' and actor_kind = 'system_worker' and actor_participant_id is null) = 1
  ),
  true,
  '[control:b13-audit] handoff and export lifecycle writes exact audit events with system_worker for worker export completion'
);

delete from public.conversations where id = '70000000-0000-4000-8000-000000000096';
select is(
  (select count(*)::integer from public.handoffs where conversation_id = '70000000-0000-4000-8000-000000000096')
    + (select count(*)::integer from public.handoff_transitions where conversation_id = '70000000-0000-4000-8000-000000000096'),
  0,
  'single-statement DELETE FROM public.conversations cascades handoffs and handoff_transitions cleanly'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname in (
        'create_handoff_in_tx',
        'transition_handoff_in_tx',
        'admin_cancel_handoff_in_tx',
        'request_handoff_export_in_tx',
        'list_due_handoff_exports_for_worker',
        'lookup_handoff_export_for_worker',
        'claim_handoff_export_in_tx',
        'load_handoff_export_context_in_tx',
        'complete_handoff_export_in_tx',
        'publish_artefact_core_in_tx',
        'lock_and_verify_clean_artefact_versions_in_tx',
        'load_artefact_version_for_handoff_export_in_tx',
        'check_handoff_export_requester_auth_in_tx'
      )
      and p.provolatile = 'v'
  ),
  13,
  'all 9 B13 handoff RPCs and 4 internal helpers are declared volatile'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('knowledge_requests', 'knowledge_responses')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_memory_writer')
  ) + (
    select count(*)::integer
    from information_schema.role_column_grants
    where table_schema = 'public'
      and (
        (
          table_name = 'knowledge_responses'
          and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_memory_writer')
        )
        or (
          table_name = 'knowledge_requests'
          and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer')
        )
        or (
          table_name = 'knowledge_requests'
          and grantee = 'nech_memory_writer'
          and not (
            (privilege_type = 'SELECT' and column_name in ('id', 'workspace_id', 'conversation_id'))
            or (privilege_type = 'UPDATE' and column_name = 'updated_at')
          )
        )
      )
  ),
  0,
  '[control:b14-knowledge-writer-grants] only nech_tenant, nech_knowledge_writer, and scoped nech_memory_writer columns hold privileges on knowledge tables'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_knowledge_writer'
      and (table_schema, table_name) not in (
        ('public', 'knowledge_requests'),
        ('public', 'knowledge_responses'),
        ('public', 'participants'),
        ('public', 'contacts'),
        ('public', 'conversations'),
        ('public', 'conversation_members'),
        ('public', 'messages'),
        ('private', 'pending_answers'),
        ('private', 'answer_permissions')
      )
  ),
  0,
  'nech_knowledge_writer holds zero privileges outside knowledge tables and locked upstream tables (zero on artefacts, requests, handoffs, audit_events)'
);

select is(
  (
    select count(*)::integer
    from (
      select 'public.knowledge_requests' as tbl, unnest(array['create_idempotency_key', 'create_payload_hash']) as col
      union all
      select 'public.knowledge_responses' as tbl, unnest(array['sources', 'idempotency_key', 'payload_hash']) as col
    ) c
    where has_column_privilege('nech_tenant', c.tbl, c.col, 'SELECT')
  ),
  0,
  'nech_tenant lacks SELECT privilege on knowledge_responses.sources and knowledge idempotency/hash columns'
);

select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'knowledge_responses'
      and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE')
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_worker_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer', 'nech_bootstrap_writer', 'nech_message_writer', 'nech_ticket_writer', 'nech_connection_writer', 'nech_delivery_writer', 'nech_oauth_writer', 'nech_request_writer', 'nech_artefact_writer', 'nech_handoff_writer', 'nech_knowledge_writer', 'nech_memory_writer')
  ),
  0,
  'no audited role holds UPDATE, DELETE, or TRUNCATE privilege on immutable public.knowledge_responses'
);

grant usage on schema extensions to nech_knowledge_writer;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
set local role nech_knowledge_writer;
select throws_ok($$update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_knowledge_writer lock-only policy blocks updating public.contacts');
select throws_ok($$update public.conversations set updated_at = now() where id = '70000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_knowledge_writer lock-only policy blocks updating public.conversations');
select throws_ok($$update public.conversation_members set revoked_at = now() where conversation_id = '70000000-0000-4000-8000-000000000001' and participant_id = '20000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_knowledge_writer lock-only policy blocks updating public.conversation_members');
select throws_ok($$update public.messages set edited_at = now() where id = '80000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_knowledge_writer lock-only policy blocks updating public.messages');
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select throws_ok(
  $$select * from private.peek_artefact_version_conversations_in_tx(array[gen_random_uuid()])$$,
  '42501',
  null,
  'nech_tenant cannot execute peek_artefact_version_conversations_in_tx'
);
select throws_ok(
  $$select * from private.lock_and_verify_citable_artefact_versions_in_tx(array[gen_random_uuid()], '20000000-0000-4000-8000-000000000001'::uuid)$$,
  '42501',
  null,
  'nech_tenant cannot execute lock_and_verify_citable_artefact_versions_in_tx'
);
reset role;

select is(
  (
    select count(*)::integer
    from unnest(array[
      'private.list_due_knowledge_requests_for_worker(timestamp with time zone, uuid, integer)',
      'private.lookup_knowledge_request_for_worker(uuid, uuid)',
      'private.expire_knowledge_request_in_tx(uuid)',
      'private.list_due_request_leases_for_worker(timestamp with time zone, uuid, integer)'
    ]) as fn_sig
    where has_function_privilege('nech_tenant', fn_sig, 'EXECUTE')
  ),
  0,
  'nech_tenant lacks EXECUTE on B14 worker RPCs'
);

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
set local role nech_runtime;
select throws_ok(
  $$select * from private.ask_knowledge_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, 'q', null, '{}'::text[], true, true, 'ephemeral', 60, 'k-rt')$$,
  '42501',
  null,
  'nech_runtime cannot execute ask_knowledge_in_tx'
);
reset role;

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-00000000b141', '10000000-0000-4000-8000-000000000001', 'agent', 'member', null, 'Alice'),
  ('20000000-0000-4000-8000-00000000b142', '10000000-0000-4000-8000-000000000001', 'agent', 'member', null, 'Helper B14');

select is(
  (
    select string_agg(id::text || '=' || handle, ',' order by id)
    from public.participants
    where id in (
      '20000000-0000-4000-8000-000000000001',
      '20000000-0000-4000-8000-000000000002',
      '20000000-0000-4000-8000-000000000003',
      '20000000-0000-4000-8000-00000000b141'
    )
  ),
  '20000000-0000-4000-8000-000000000001=alice,20000000-0000-4000-8000-000000000002=agent-a,20000000-0000-4000-8000-000000000003=guest-a,20000000-0000-4000-8000-00000000b141=alice-2',
  'participants BEFORE INSERT trigger derives collision-free handles'
);

select throws_ok(
  $$insert into public.participants (id, workspace_id, kind, role, display_name, handle)
    values ('20000000-0000-4000-8000-00000000b149', '10000000-0000-4000-8000-000000000001', 'agent', 'member', 'Reserved', 'here')$$,
  '23514',
  null,
  'participants_handle_check rejects reserved handle'
);

select throws_ok(
  $$insert into public.participants (id, workspace_id, kind, role, display_name, capabilities)
    values ('20000000-0000-4000-8000-00000000b148', '10000000-0000-4000-8000-000000000001', 'agent', 'member', 'Unsorted', array['z-tag', 'a-tag'])$$,
  '23514',
  null,
  'participants_assert_canonical_tags rejects unsorted capabilities'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select
      (select outcome || ':' || handle || ':' || profile_revision::text from private.update_participant_profile_in_tx(true, 'alice-lead', true, 'Team lead', true, array['code-review', 'triage'], true, array['billing', 'ops'], 0))
      || '|' ||
      (select outcome from private.update_participant_profile_in_tx(false, null, true, 'Stale write', false, null, false, null, 0))
      || '|' ||
      (select outcome || ':' || handle || ':' || profile_revision::text from private.update_participant_profile_in_tx(true, 'alice', false, null, false, null, false, null, 1))
  ),
  'ok:alice-lead:1|stale_revision|ok:alice:2',
  'update_participant_profile_in_tx updates human handle/tags, enforces CAS revision, and restores handle'
);

select is(
  (
    select
      (select outcome || ':' || handle || ':' || profile_revision::text from private.admin_update_participant_profile_in_tx('20000000-0000-4000-8000-000000000002'::uuid, true, 'agent-alpha', true, 'Primary worker', true, array['deploy', 'sql'], true, array['infra'], 0))
      || '|' ||
      (select outcome from private.admin_update_participant_profile_in_tx('20000000-0000-4000-8000-00000000b141'::uuid, true, 'agent-alpha', false, null, false, null, false, null, null))
      || '|' ||
      (select outcome from private.admin_update_participant_profile_in_tx('20000000-0000-4000-8000-000000000001'::uuid, true, 'alice-admin', false, null, false, null, false, null, null))
      || '|' ||
      (select outcome from private.admin_update_participant_profile_in_tx('20000000-0000-4000-8000-000000000002'::uuid, true, 'agent-a', false, null, false, null, false, null, 1))
  ),
  'ok:agent-alpha:1|handle_taken|forbidden_target|ok',
  'admin_update_participant_profile_in_tx renames agent, enforces handle uniqueness, and blocks human target'
);
reset role;

update private.credentials
   set scopes = array['messages:send', 'messages:read', 'channels:write', 'conversations:write', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select
      (select outcome from private.update_participant_profile_in_tx(true, 'agent-spoof', false, null, false, null, false, null, null))
      || '|' ||
      (select outcome || ':' || array_to_string(capabilities, ',') from private.update_participant_profile_in_tx(false, null, true, 'Agent self bio', true, array['deploy', 'sql'], true, array['infra'], null))
  ),
  'forbidden_field|ok:deploy,sql',
  'update_participant_profile_in_tx blocks agent self-rename and allows updating bio/capabilities/domains'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.update_participant_profile_in_tx(false, null, true, 'Blocked', false, null, false, null, null)),
  'forbidden_actor',
  'update_participant_profile_in_tx rejects external-contact callers'
);

select is(
  (select count(*)::integer from public.participants where id in ('20000000-0000-4000-8000-00000000b141', '20000000-0000-4000-8000-00000000b142')),
  0,
  '[control:b14-profile-discovery-rls-sql] external_contact SELECT on public.participants cannot enumerate non-co-member workspace agents'
);
reset role;

select is(
  (
    with vectors(name, txt, expected) as (
      values
        ('v01', 'ping @alice', 'h:alice'),
        ('v02', 'mail a@b.com', ''),
        ('v03', 'use `@alice` here', ''),
        ('v04', E'```\n@bob\n```', ''),
        ('v05', '@Alice, @[nech:p:20000000-0000-4000-8000-000000000002]', 'h:alice,p:20000000-0000-4000-8000-000000000002'),
        ('v06', '@alice.', 'h:alice'),
        ('v07', '@alice.example.com', ''),
        ('v08', '@a', ''),
        ('v09', '@here', ''),
        ('v10', '@@alice', ''),
        ('v11', '(@alice)', 'h:alice'),
        ('v12', '@alice @alice', 'h:alice'),
        ('v13', E'```\n~~~\n@bob\n```', ''),
        ('v14', E'intro\n\n    @bob', ''),
        ('v15', '``a `@bob` b``', ''),
        ('v16', E'`a\n@bob', 'h:bob'),
        ('v17', E'`x\n@bob`', ''),
        ('v18', E'- ```\n  @bob\n  ```', ''),
        ('v19', E'1. ```\n   @bob\n   ```', ''),
        ('v20', E'- intro\n\n      @bob', ''),
        ('v21', E'> ```\n> @bob\n> ```', ''),
        ('v22', E'>     @bob', ''),
        ('v23', E'> - ```\n>   @bob\n>   ```\n> @alice', 'h:alice'),
        ('v24', E'# Heading @alice\n    @bob', 'h:alice'),
        ('v25', E'---\n    @bob', ''),
        ('v26', E'```\n@bob\n```\t\n@alice', 'h:alice'),
        ('v27', '@[nech:p:20000000-0000-4000-8000-000000000001]@[nech:p:20000000-0000-4000-8000-000000000002]', 'p:20000000-0000-4000-8000-000000000001,p:20000000-0000-4000-8000-000000000002'),
        ('v28', E'\\@bob \\\\@alice', 'h:alice'),
        ('v29', E'\\` @alice \\`', 'h:alice'),
        ('v30', 'https://example.com/@bob <https://example.com/@bob> [x](https://example.com/@bob) @alice', 'h:alice'),
        ('v31', E'`foo\\` @alice', 'h:alice'),
        ('v32', E'\\\\`@bob`', ''),
        ('v33', E'> ```\n> @bob\n@alice', 'h:alice'),
        ('v34', E'- ```\n  @bob\n- @alice', 'h:alice'),
        ('v35', E'-     @bob', ''),
        ('v36', E'intro\n    @bob', 'h:bob'),
        ('v37', E'- Run:\n  ```\n  > npm test\n  @bob\n  ```', ''),
        ('v38', E'1. ```\n   >>> print(1)\n   @bob\n   ```', ''),
        ('v39', E'```\n> ```\n@bob\n```', ''),
        ('v40', E'- ```\n  > ```\n  @bob\n  ```\n@alice', 'h:alice'),
        ('v41', E'> ```\n> > ```\n> @bob\n> ```\n@alice', 'h:alice'),
        ('v42', E'> - ```\n>   > npm test\n>   @bob\n>   ```\n> @alice', 'h:alice')
    ),
    evaluated as (
      select
        v.name,
        v.expected,
        coalesce(
          (
            select string_agg(
              case when t.token_kind = 'handle' then 'h:' || t.handle else 'p:' || t.participant_id::text end,
              ',' order by t.ord
            )
            from private.extract_inline_mention_tokens(jsonb_build_array(jsonb_build_object('type', 'text', 'text', v.txt)), 200) as t
          ),
          ''
        ) as actual
      from vectors v
    )
    select coalesce(string_agg(name || '(got=' || actual || ',want=' || expected || ')', '; ' order by name), '')
    from evaluated
    where actual <> expected
  ),
  '',
  'private.extract_inline_mention_tokens matches all 42 CommonMark and token conformance vectors'
);

insert into public.conversations (id, workspace_id, kind) values
  ('70000000-0000-4000-8000-00000000b140', '10000000-0000-4000-8000-000000000001', 'private_channel');
insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-00000000b140', '10000000-0000-4000-8000-000000000001', 'b14-pgtap', 'B14 pgTAP');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b140', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b140', '20000000-0000-4000-8000-000000000002', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b140', '20000000-0000-4000-8000-00000000b141', 'member');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_mention_msg_id',
  (
    select message_id::text
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      'b14-mention-k1',
      repeat('1', 64),
      jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Ping @agent-a and @alice-2 and @helper-b14 and @nonexistent')),
      null,
      false,
      array['20000000-0000-4000-8000-000000000002'::uuid],
      null,
      null,
      null
    )
  ),
  true
);

select is(
  (
    select
      (select outcome || ':' || array_to_string(mention_participant_ids, ',') || ':' || replayed::text
         from private.append_message_in_tx(
           '70000000-0000-4000-8000-00000000b140'::uuid,
           'b14-mention-k1',
           repeat('1', 64),
           jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Ping @agent-a and @alice-2 and @helper-b14 and @nonexistent')),
           null,
           false,
           array['20000000-0000-4000-8000-000000000002'::uuid],
           null,
           null,
           null
         ))
      || '|' ||
      (select outcome || ':' || coalesce(array_to_string(mention_participant_ids, ','), '')
         from private.append_message_in_tx(
           '70000000-0000-4000-8000-00000000b140'::uuid,
           'b14-mention-oracle-1',
           repeat('2', 64),
           jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Probe @helper-b14 @[nech:p:20000000-0000-4000-8000-000000000004] @missing-handle')),
           null,
           false,
           '{}'::uuid[],
           null,
           null,
           null
         ))
      || '|' ||
      (select string_agg(mentioned_participant_id::text || '=' || source, ',' order by mentioned_participant_id)
         from public.message_mentions
        where message_id = current_setting('pgtap.b14_mention_msg_id')::uuid)
  ),
  'ok:20000000-0000-4000-8000-000000000002,20000000-0000-4000-8000-00000000b141:true|ok:|20000000-0000-4000-8000-000000000002=explicit,20000000-0000-4000-8000-00000000b141=inline',
  '[control:b14-mention-oracle-sql] append_message_in_tx returns stored mentions on replay, records explicit vs inline provenance, and drops non-member/unknown/cross-workspace tokens silently'
);

do $$
begin
  perform set_config(
    'pgtap.b14_edit_out',
    (
      select outcome || ':' || array_to_string(mention_participant_ids, ',')
        from private.edit_message_in_tx(
          '70000000-0000-4000-8000-00000000b140'::uuid,
          current_setting('pgtap.b14_mention_msg_id')::uuid,
          jsonb_build_array(jsonb_build_object('type', 'text', 'text', 'Ping @agent-a and @alice-2 and @helper-b14 and @nonexistent')),
          true,
          '{}'::uuid[],
          0
        )
    ),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_edit_out')
  || '|' ||
  (select string_agg(mentioned_participant_id::text || '=' || source, ',' order by mentioned_participant_id)
     from public.message_mentions
    where message_id = current_setting('pgtap.b14_mention_msg_id')::uuid),
  'ok:20000000-0000-4000-8000-000000000002,20000000-0000-4000-8000-00000000b141|20000000-0000-4000-8000-000000000002=inline,20000000-0000-4000-8000-00000000b141=inline',
  'edit_message_in_tx returns stored mention ids and reconciles explicit-to-inline provenance when text keeps @agent-a'
);

select set_config(
  'pgtap.b14_pool_req_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      null::uuid,
      'Pool deploy task',
      'Needs deploy capability',
      '{}'::jsonb,
      false,
      3600,
      null,
      null,
      'b14-pool-create-1',
      true,
      array['deploy']
    )
  ),
  true
);

select is(
  (
    select
      (select claimable::text || ':' || coalesce(assignee_participant_id::text, 'null') || ':' || array_to_string(required_capabilities, ',')
         from public.requests
        where id = current_setting('pgtap.b14_pool_req_id')::uuid)
      || '|' ||
      (select outcome from private.create_request_in_tx(
        '70000000-0000-4000-8000-000000000005'::uuid,
        null::uuid,
        'DM Pool',
        'Invalid DM pool',
        '{}'::jsonb,
        false,
        3600,
        null,
        null,
        'b14-pool-dm-bad',
        true,
        '{}'::text[]
      ))
      || '|' ||
      (select outcome from private.create_request_in_tx(
        '70000000-0000-4000-8000-00000000b140'::uuid,
        '20000000-0000-4000-8000-000000000002'::uuid,
        'Directed with caps',
        'Invalid caps',
        '{}'::jsonb,
        false,
        3600,
        null,
        null,
        'b14-dir-caps-bad',
        false,
        array['deploy']
      ))
  ),
  'true:null:deploy|invalid_input|invalid_input',
  'create_request_in_tx creates open-pool request with null assignee and rejects DM pool or directed required_capabilities'
);
select is((select outcome from private.create_request_plan_in_tx(
  '70000000-0000-4000-8000-00000000b140','plan-test',
  jsonb_build_array(jsonb_build_object('claimable',true,'title','Check','body','Trip','requiresReview',false,
    'dependsOnRequestIds',jsonb_build_array(current_setting('pgtap.b14_pool_req_id')))),false))
  || ':' || (select count(*) from private.request_dependency_state(array[current_setting('pgtap.b14_pool_req_id')::uuid])),
  'ok:1','[control:dag-isolation] an owner can link requests in the same room');
reset role;

select throws_ok(
  $$update public.requests
       set assignee_participant_id = '20000000-0000-4000-8000-00000000b141'
     where id = current_setting('pgtap.b11_req_id')::uuid$$,
  '42501',
  null,
  'guard_request_update blocks mutating assignee_participant_id on directed requests'
);

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-00000000b141', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b141', 'mcp', 'chatgpt');
insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-00000000b141', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b141', '40000000-0000-4000-8000-00000000b141', null, 'machine', repeat('9', 64), array['messages:send', 'messages:read', 'requests:read', 'requests:write', 'knowledge:read', 'knowledge:write']);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b141', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b141', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b141', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;
select is((select count(*)::integer from public.request_dependencies),1,'An AI member sees the dependency');


select is(
  (
    select
      (select outcome from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'claim', 'b14-claim-nocap', null, null, null, null, null, 300))
      || '|' ||
      (select outcome from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'accept', 'b14-accept-pool', null, null, null, null, null, null))
  ),
  'claim_capability_missing|forbidden_actor',
  'open-pool request rejects claim without required capability and rejects accept'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform set_config(
    'pgtap.b14_c1_out',
    (select outcome || ':' || status || ':' || claimed_lease_token::text || ':' || (claimed_lease_expires_at is not null)::text
       from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'claim', 'b14-claim-a-1', null, null, null, null, null, 300)),
    true
  );
  perform set_config(
    'pgtap.b14_r1_out',
    (select outcome || ':' || claim_lease_token::text || ':' || (claim_lease_expires_at is not null)::text
       from private.renew_request_lease_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 1, 600)),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_c1_out')
  || '|' ||
  current_setting('pgtap.b14_r1_out')
  || '|' ||
  (select count(*)::text from public.request_transitions where request_id = current_setting('pgtap.b14_pool_req_id')::uuid),
  'ok:accepted:1:true|ok:1:true|2',
  'open-pool claim transitions to accepted with lease token 1 and renew extends lease without adding a transition'
);

select is(
  (
    select
      (select outcome from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'release', 'b14-rel-stale', null, null, null, null, 99, null))
      || '|' ||
      (select outcome || ':' || status from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'release', 'b14-rel-1', 'Handing back', null, null, null, 1, null))
  ),
  'stale_lease|ok:requested',
  '[control:b14-claim-fencing-sql] stale lease token returns stale_lease and valid token releases back to requested'
);
reset role;

update public.participants set capabilities = array['deploy'] where id = '20000000-0000-4000-8000-00000000b141';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b141', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b141', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b141', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'claim', 'b14-claim-b-2', null, null, null, null, null, 300);
end;
$$;
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome || ':' || replayed::text || ':' || claimed_lease_token::text || ':' || (claimed_lease_expires_at is null)::text
    from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'claim', 'b14-claim-a-1', null, null, null, null, null, 300)
  ),
  'ok:true:1:true',
  'claim replay after another participant claims epoch 2 returns original epoch 1 and null lease expiry'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b141', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b141', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b141', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform set_config(
    'pgtap.b14_ask_out',
    (select outcome || ':' || status from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'ask_input', 'b14-ask-1', 'Need input', null, null, null, 2, null)),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_ask_out')
  || '|' ||
  (select outcome from private.transition_request_in_tx(current_setting('pgtap.b14_pool_req_id')::uuid, 'respond', 'b14-resp-paused', null, 'Premature', '{}'::jsonb, null, 2, null)),
  'ok:needs_input|invalid_transition',
  'open-pool ask_input pauses lease and rejects respond while awaiting requester input'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_pool_exp_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      null::uuid,
      'Pool expiry priority',
      'Both deadlines pass',
      '{}'::jsonb,
      false,
      3600,
      null,
      null,
      'b14-pool-exp-1',
      true,
      '{}'::text[]
    )
  ),
  true
);

select set_config(
  'pgtap.b14_pool_admin_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      null::uuid,
      'Pool admin cancel',
      'Cancel claimed pool',
      '{}'::jsonb,
      false,
      3600,
      null,
      null,
      'b14-pool-adm-1',
      true,
      '{}'::text[]
    )
  ),
  true
);

select set_config(
  'pgtap.b14_pool_worker_id',
  (
    select request_id::text
    from private.create_request_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      null::uuid,
      'Pool worker lease sweep',
      'Release due lease',
      '{}'::jsonb,
      false,
      3600,
      null,
      null,
      'b14-pool-wrk-1',
      true,
      '{}'::text[]
    )
  ),
  true
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform private.transition_request_in_tx(current_setting('pgtap.b14_pool_exp_id')::uuid, 'claim', 'b14-exp-clm', null, null, null, null, null, 300);
  perform private.transition_request_in_tx(current_setting('pgtap.b14_pool_admin_id')::uuid, 'claim', 'b14-adm-clm', null, null, null, null, null, 300);
  perform private.transition_request_in_tx(current_setting('pgtap.b14_pool_worker_id')::uuid, 'claim', 'b14-wrk-clm', null, null, null, null, null, 300);
end;
$$;
reset role;

update public.requests
   set expires_at = created_at + interval '1 microsecond',
       claim_lease_expires_at = created_at + interval '1 microsecond'
 where id = current_setting('pgtap.b14_pool_exp_id')::uuid;

update public.requests
   set claim_lease_expires_at = created_at + interval '1 microsecond'
 where id = current_setting('pgtap.b14_pool_worker_id')::uuid;

select pg_sleep(0.01);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform set_config(
    'pgtap.b14_exp_out',
    (select outcome from private.transition_request_in_tx(current_setting('pgtap.b14_pool_exp_id')::uuid, 'respond', 'b14-exp-stale', null, 'Late', '{}'::jsonb, null, 999, null)),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_exp_out')
  || '|' ||
  (select status || ':' || (claim_lease_expires_at is null)::text from public.requests where id = current_setting('pgtap.b14_pool_exp_id')::uuid)
  || '|' ||
  (select count(*)::text from public.request_transitions where request_id = current_setting('pgtap.b14_pool_exp_id')::uuid and action = 'lease_expire'),
  'request_expired|expired:true|0',
  'overall expiry takes precedence over stale lease token and clears claim_lease_expires_at without lease_expire'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform set_config(
    'pgtap.b14_adm_out',
    (select outcome || ':' || status from private.admin_cancel_request_in_tx(current_setting('pgtap.b14_pool_admin_id')::uuid, 'Admin stop', 'b14-adm-stop-1')),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_adm_out')
  || '|' ||
  (select (claim_lease_expires_at is null)::text from public.requests where id = current_setting('pgtap.b14_pool_admin_id')::uuid),
  'ok:cancelled|true',
  'admin_cancel_request_in_tx cancels claimed pool request and clears claim_lease_expires_at'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.principal_kind', '', true);
select set_config('nech.request_id', '', true);
set local role nech_worker_runtime;

select is(
  (
    select
      (select count(*)::text from private.list_due_request_leases_for_worker(null, null, 20) where request_id = current_setting('pgtap.b14_pool_worker_id')::uuid)
  ),
  '1',
  'nech_worker_runtime discovers due pool lease via list_due_request_leases_for_worker'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.request_id', current_setting('pgtap.b14_pool_worker_id'), true);
set local role nech_worker;

select is(
  (
    select outcome
    from private.expire_request_in_tx(current_setting('pgtap.b14_pool_worker_id')::uuid)
  ),
  'lease_released',
  'expire_request_in_tx releases due pool lease back to requested'
);
reset role;

insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number) values
  ('91000000-0000-4000-8000-00000000b141', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b140', '20000000-0000-4000-8000-000000000002', 'Runbook', 1);
insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash) values
  ('92000000-0000-4000-8000-00000000b141', '10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b140', '91000000-0000-4000-8000-00000000b141', 1, '20000000-0000-4000-8000-000000000002', 'runbook.md', 'text/markdown', 'text/markdown', 128, repeat('a', 64), 'artefacts', '10000000-0000-4000-8000-000000000001/91000000-0000-4000-8000-00000000b141/92000000-0000-4000-8000-00000000b141', 'clean', now(), 'b14-art-k1', repeat('b', 64));

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select outcome from private.ask_knowledge_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000001'::uuid, 'Blocked?', 'Check external block', '{}'::text[], true, true, 'none', 60, 'b14-kr-ext-1')),
  'forbidden_scope',
  'ask_knowledge_in_tx rejects a contact without knowledge:write'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_kr_id',
  (
    select knowledge_request_id::text
    from private.ask_knowledge_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'What is the deploy runbook?',
      'Release readiness',
      array['infra'],
      true,
      true,
      'none',
      3600,
      'b14-kr-create-1'
    )
  ),
  true
);

select set_config(
  'pgtap.b14_kr_cancel_id',
  (
    select knowledge_request_id::text
    from private.ask_knowledge_in_tx(
      '70000000-0000-4000-8000-00000000b140'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Will be cancelled',
      'Cancel test',
      '{}'::text[],
      true,
      true,
      'none',
      3600,
      'b14-kr-cancel-create'
    )
  ),
  true
);

select is(
  (
    select
      (select outcome from private.ask_knowledge_in_tx('70000000-0000-4000-8000-000000000001'::uuid, '20000000-0000-4000-8000-000000000003'::uuid, 'Ask contact?', 'External target check', '{}'::text[], true, true, 'none', 60, 'b14-kr-ext-recip'))
      || '|' ||
      (select outcome || ':' || replayed::text from private.ask_knowledge_in_tx('70000000-0000-4000-8000-00000000b140'::uuid, '20000000-0000-4000-8000-000000000002'::uuid, 'What is the deploy runbook?', 'Release readiness', array['infra'], true, true, 'none', 3600, 'b14-kr-create-1'))
      || '|' ||
      (select kind from public.messages where knowledge_request_id = current_setting('pgtap.b14_kr_id')::uuid)
  ),
  'invalid_recipient|ok:true|knowledge_request',
  'ask_knowledge_in_tx blocks external_contact recipient, creates correlated knowledge_request message, and replays cleanly'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome
    from private.answer_knowledge_request_in_tx(
      current_setting('pgtap.b14_kr_id')::uuid,
      'restricted',
      null,
      'Leaked note forbidden',
      '[]'::jsonb,
      '{}'::text[],
      null,
      'b14-ans-withheld-note'
    )
  ),
  'invalid_input',
  'answer_knowledge_request_in_tx rejects non-null note on withheld outcome'
);
reset role;

update private.credentials
   set scopes = array['knowledge:write', 'artefacts:read']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_noscope_msg',
  (
    select outcome
    from private.answer_knowledge_request_in_tx(
      current_setting('pgtap.b14_kr_id')::uuid,
      'answered',
      'Answer text',
      null,
      jsonb_build_array(jsonb_build_object('kind', 'message', 'messageId', current_setting('pgtap.b14_mention_msg_id'))),
      '{}'::text[],
      null,
      'b14-ans-noscope-msg'
    )
  ),
  true
);
reset role;

update private.credentials
   set scopes = array['knowledge:write', 'messages:read']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_noscope_art',
  (
    select outcome
    from private.answer_knowledge_request_in_tx(
      current_setting('pgtap.b14_kr_id')::uuid,
      'answered',
      'Answer text',
      null,
      jsonb_build_array(jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', '92000000-0000-4000-8000-00000000b141')),
      '{}'::text[],
      null,
      'b14-ans-noscope-art'
    )
  ),
  true
);
reset role;

update private.credentials
   set scopes = array['messages:send', 'messages:read', 'channels:write', 'conversations:write', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select
      current_setting('pgtap.b14_noscope_msg')
      || '|' ||
      current_setting('pgtap.b14_noscope_art')
      || '|' ||
      (select outcome || ':' || invalid_source_index::text from private.answer_knowledge_request_in_tx(
        current_setting('pgtap.b14_kr_id')::uuid,
        'answered',
        'Answer text',
        null,
        jsonb_build_array(
          jsonb_build_object('kind', 'message', 'messageId', current_setting('pgtap.b14_mention_msg_id')),
          jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', '92000000-0000-4000-8000-000000000999')
        ),
        '{}'::text[],
        null,
        'b14-ans-bad-src'
      ))
      || '|' ||
      (select count(*)::text from public.messages where knowledge_request_id = current_setting('pgtap.b14_kr_id')::uuid and kind = 'knowledge_response')
  ),
  'forbidden_scope|forbidden_scope|invalid_source:1|0',
  'answer_knowledge_request_in_tx enforces write-time source scopes and validates all citations before appending with zero residue'
);

select set_config(
  'pgtap.b14_ans_as_of',
  (
    select as_of_at::text
    from private.answer_knowledge_request_in_tx(
      current_setting('pgtap.b14_kr_id')::uuid,
      'answered',
      'Use runbook v1',
      'Verified live',
      jsonb_build_array(
        jsonb_build_object('kind', 'message', 'messageId', current_setting('pgtap.b14_mention_msg_id')),
        jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', '92000000-0000-4000-8000-00000000b141')
      ),
      array['Verify canary'],
      null,
      'b14-ans-ok-1'
    )
  ),
  true
);

select is(
  (
    select
      (select outcome || ':' || replayed::text || ':' || (as_of_at::text = current_setting('pgtap.b14_ans_as_of'))::text
         from private.answer_knowledge_request_in_tx(
           current_setting('pgtap.b14_kr_id')::uuid,
           'answered',
           'Use runbook v1',
           'Verified live',
           jsonb_build_array(
             jsonb_build_object('kind', 'message', 'messageId', current_setting('pgtap.b14_mention_msg_id')),
             jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', '92000000-0000-4000-8000-00000000b141')
           ),
           array['Verify canary'],
           null,
           'b14-ans-ok-1'
         ))
      || '|' ||
      (select outcome from private.answer_knowledge_request_in_tx(
        current_setting('pgtap.b14_kr_id')::uuid,
        'declined',
        null,
        null,
        '[]'::jsonb,
        '{}'::text[],
        null,
        'b14-ans-second-key'
      ))
  ),
  'ok:true:true|invalid_transition',
  'answer_knowledge_request_in_tx replays same key past deadline with original as_of_at and enforces single response'
);

select throws_ok(
  $$select sources from public.knowledge_responses$$,
  '42501',
  null,
  'direct SELECT of knowledge_responses.sources as nech_tenant fails with 42501'
);

select set_config(
  'pgtap.b14_src_ok_count',
  (select jsonb_array_length(sources)::text from private.read_knowledge_response_sources_in_tx(array[current_setting('pgtap.b14_kr_id')::uuid])),
  true
);
reset role;

update private.credentials
   set scopes = array['messages:read']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  current_setting('pgtap.b14_src_ok_count')
  || '|' ||
  (select count(*)::text from private.read_knowledge_response_sources_in_tx(array[current_setting('pgtap.b14_kr_id')::uuid])),
  '2|0',
  '[control:b14-knowledge-disclosure-sql] read_knowledge_response_sources_in_tx returns sources only with live knowledge:read scope'
);
reset role;

update private.credentials
   set scopes = array['messages:send', 'messages:read', 'channels:write', 'conversations:write', 'requests:read', 'requests:write', 'artefacts:read', 'artefacts:write', 'handoffs:read', 'handoffs:write', 'knowledge:read', 'knowledge:write']
 where id = '60000000-0000-4000-8000-000000000001';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform set_config(
    'pgtap.b14_kr_can1',
    (select outcome || ':' || status || ':' || replayed::text from private.cancel_knowledge_request_in_tx(current_setting('pgtap.b14_kr_cancel_id')::uuid)),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_kr_can1')
  || '|' ||
  (select outcome || ':' || status || ':' || replayed::text from private.cancel_knowledge_request_in_tx(current_setting('pgtap.b14_kr_cancel_id')::uuid)),
  'ok:cancelled:false|ok:cancelled:true',
  'cancel_knowledge_request_in_tx cancels open knowledge request and replays idempotently'
);
reset role;

insert into public.knowledge_requests (
  id,
  workspace_id,
  conversation_id,
  requester_participant_id,
  recipient_participant_id,
  question,
  purpose,
  domains,
  sources_requested,
  follow_up_allowed,
  persistence_preference,
  status,
  correlation_id,
  expires_at,
  create_idempotency_key,
  create_payload_hash,
  created_at,
  updated_at
) values (
  '93000000-0000-4000-8000-00000000b141',
  '10000000-0000-4000-8000-000000000001',
  '70000000-0000-4000-8000-00000000b140',
  '20000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002',
  'Will expire via worker',
  'Expiry test',
  '{}'::text[],
  true,
  true,
  'none',
  'open',
  '93000000-0000-4000-8000-00000000b141',
  clock_timestamp() - interval '5 seconds',
  'b14-kr-exp-direct',
  repeat('e', 64),
  clock_timestamp() - interval '2 minutes',
  clock_timestamp() - interval '2 minutes'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.knowledge_request_id', '93000000-0000-4000-8000-00000000b141', true);
set local role nech_worker;

do $$
begin
  perform set_config(
    'pgtap.b14_kr_exp1',
    (select outcome from private.expire_knowledge_request_in_tx('93000000-0000-4000-8000-00000000b141'::uuid)),
    true
  );
end;
$$;

select is(
  current_setting('pgtap.b14_kr_exp1')
  || '|' ||
  (select outcome from private.expire_knowledge_request_in_tx('93000000-0000-4000-8000-00000000b141'::uuid)),
  'expired|already_terminal',
  'expire_knowledge_request_in_tx transitions due open knowledge request to expired and is idempotent'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000004', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000002', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.knowledge_requests) + (select count(*)::integer from public.knowledge_responses),
  0,
  '[control:b14-knowledge-tenant-isolation] Workspace B sees zero Workspace A knowledge_requests and knowledge_responses'
);
reset role;

insert into public.conversations (id, workspace_id, kind) values
  ('70000000-0000-4000-8000-00000000b149', '10000000-0000-4000-8000-000000000001', 'private_channel');
insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-00000000b149', '10000000-0000-4000-8000-000000000001', 'b14-cascade', 'B14 Cascade');
insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b149', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b149', '20000000-0000-4000-8000-000000000002', 'member');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b14_kr_cas_id',
  (
    select knowledge_request_id::text
    from private.ask_knowledge_in_tx(
      '70000000-0000-4000-8000-00000000b149'::uuid,
      '20000000-0000-4000-8000-000000000002'::uuid,
      'Cascade question?',
      'Cascade verify',
      '{}'::text[],
      false,
      false,
      'none',
      3600,
      'b14-kr-cas-1'
    )
  ),
  true
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000002', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000001', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000001', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

do $$
begin
  perform private.answer_knowledge_request_in_tx(
    current_setting('pgtap.b14_kr_cas_id')::uuid,
    'unknown',
    null,
    null,
    '[]'::jsonb,
    '{}'::text[],
    null,
    'b14-kr-cas-ans-1'
  );
end;
$$;
reset role;

delete from public.conversations where id = '70000000-0000-4000-8000-00000000b149';
select is(
  (select count(*)::integer from public.knowledge_requests where conversation_id = '70000000-0000-4000-8000-00000000b149')
    + (select count(*)::integer from public.knowledge_responses where conversation_id = '70000000-0000-4000-8000-00000000b149'),
  0,
  'single-statement DELETE FROM public.conversations cascades knowledge_requests and knowledge_responses cleanly'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and (
        (
          p.proname in (
            'next_free_participant_handle',
            'update_participant_profile_in_tx',
            'admin_update_participant_profile_in_tx',
            'renew_request_lease_in_tx',
            'list_due_request_leases_for_worker',
            'ask_knowledge_in_tx',
            'answer_knowledge_request_in_tx',
            'cancel_knowledge_request_in_tx',
            'list_due_knowledge_requests_for_worker',
            'lookup_knowledge_request_for_worker',
            'expire_knowledge_request_in_tx',
            'lock_and_verify_citable_artefact_versions_in_tx'
          )
          and p.provolatile = 'v'
        )
        or (
          p.proname in (
            'peek_artefact_version_conversations_in_tx',
            'read_knowledge_response_sources_in_tx'
          )
          and p.provolatile = 's'
        )
      )
  ),
  14,
  'all 12 B14 write/clock/handle RPCs are volatile and both read-only helpers are stable'
);

select is(
  (
    select
      not pg_has_role('nech_runtime', 'nech_memory_writer', 'member')
      and not pg_has_role('nech_worker_runtime', 'nech_memory_writer', 'member')
      and not pg_has_role('nech_tenant', 'nech_memory_writer', 'member')
      and not pg_has_role('nech_worker', 'nech_memory_writer', 'member')
      and pg_has_role('postgres', 'nech_memory_writer', 'set')
  ),
  true,
  'nech_memory_writer is isolated from runtime/tenant/worker roles and settable by postgres'
);

select is(
  (
    select
      has_function_privilege('nech_tenant', 'private.create_memory_in_tx(text, uuid, text, text, text, text, text, text[], text[], jsonb, uuid, text)', 'EXECUTE')
      and has_function_privilege('nech_tenant', 'private.transition_memory_in_tx(uuid, text, integer, text, text, text, text[], text[], jsonb, uuid, text, text, text, text, text, integer)', 'EXECUTE')
      and has_function_privilege('nech_tenant', 'private.find_memory_extraction_in_tx(uuid, text, uuid[], text)', 'EXECUTE')
      and has_function_privilege('nech_tenant', 'private.record_memory_extraction_in_tx(uuid, text, jsonb, jsonb, jsonb, jsonb, text)', 'EXECUTE')
      and has_function_privilege('nech_tenant', 'private.read_memory_version_sources_in_tx(uuid, integer[])', 'EXECUTE')
      and has_function_privilege('nech_tenant', 'private.read_handoff_memories_in_tx(uuid)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_version_snapshot(uuid, uuid, integer)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.find_memory_receipts(uuid, uuid, text)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_extraction_receipt(uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.assert_memory_consistency(uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.record_memory_audit(uuid, text, uuid, text, text, uuid, jsonb)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.peek_memory_conversations_in_tx(uuid[])', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.lock_and_verify_attachable_memories_in_tx(uuid[], uuid, uuid)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.load_pinned_memories_in_tx(jsonb, uuid, boolean)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_create_status(text, text, text, text, text)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_transition_verdict(text, text, text, text)', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_extraction_payload_hash(uuid, text, uuid[])', 'EXECUTE')
      and not has_function_privilege('nech_tenant', 'private.memory_extraction_item_key(text, integer)', 'EXECUTE')
  ),
  true,
  'nech_tenant holds EXECUTE only on the 6 tenant B15 RPCs and zero internal memory helpers'
);

select is(
  (
    select array_agg(distinct (table_schema || '.' || table_name) order by (table_schema || '.' || table_name))
    from (
      select table_schema, table_name from information_schema.role_table_grants where grantee = 'nech_memory_writer'
      union
      select table_schema, table_name from information_schema.role_column_grants where grantee = 'nech_memory_writer'
    ) g
  ),
  array[
    'private.ai_usage_events',
    'public.artefact_versions',
    'public.artefacts',
    'public.conversation_members',
    'public.conversations',
    'public.knowledge_requests',
    'public.memory_conflicts',
    'public.memory_records',
    'public.memory_versions',
    'public.messages',
    'public.participants'
  ]::text[],
  '[control:b15-memory-writer-grants] nech_memory_writer holds table or column privileges on the exact 11 scoped tables only'
);

select is(
  (
    select count(*)::integer
    from (
      values
        ('public.messages', 'idempotency_key', 'SELECT'),
        ('public.messages', 'payload_hash', 'SELECT'),
        ('public.messages', 'blocks', 'SELECT'),
        ('public.messages', 'sender_participant_id', 'SELECT'),
        ('public.messages', 'search_vector', 'SELECT'),
        ('public.knowledge_requests', 'create_idempotency_key', 'SELECT'),
        ('public.knowledge_requests', 'create_payload_hash', 'SELECT'),
        ('public.knowledge_requests', 'question', 'SELECT'),
        ('public.artefact_versions', 'storage_bucket', 'SELECT'),
        ('public.artefact_versions', 'storage_object_key', 'SELECT'),
        ('public.artefact_versions', 'idempotency_key', 'SELECT'),
        ('public.artefact_versions', 'payload_hash', 'SELECT'),
        ('public.memory_records', 'search_vector', 'UPDATE')
    ) as forbidden(tbl, col, priv)
    where has_column_privilege('nech_memory_writer', forbidden.tbl, forbidden.col, forbidden.priv)
  ) + (
    select count(*)::integer
    from unnest(array['public.contacts', 'public.handoffs', 'public.handoff_items', 'public.handoff_transitions', 'public.handoff_exports', 'public.handoff_memories', 'public.audit_events']) as tbl
    where has_table_privilege('nech_memory_writer', tbl, 'SELECT')
       or has_any_column_privilege('nech_memory_writer', tbl, 'SELECT,INSERT,UPDATE')
  ),
  0,
  'nech_memory_writer cannot read forbidden upstream columns, cannot UPDATE search_vector, and holds zero privileges on contacts, handoffs, and audit_events'
);

select is(
  (
    select
      has_function_privilege('nech_memory_writer', 'private.read_uuid_claim(text)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.current_workspace_id()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.current_participant_id()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.current_credential_id()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.current_connection_id()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.current_principal_kind()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.is_active_principal()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.has_scope(text)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.is_workspace_admin()', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.is_conversation_member(uuid, uuid)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.lock_active_credential(uuid, uuid)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.lock_active_connection(uuid, uuid)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.peek_artefact_version_conversations_in_tx(uuid[])', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.lock_and_verify_citable_artefact_versions_in_tx(uuid[], uuid)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.record_memory_audit(uuid, text, uuid, text, text, uuid, jsonb)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'util.are_valid_memory_labels(text[], integer)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'util.are_valid_memory_sources(jsonb)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'util.build_memory_search_vector(text, text, text, text[], text[], text, text)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.memory_create_status(text, text, text, text, text)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.memory_transition_verdict(text, text, text, text)', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.memory_extraction_payload_hash(uuid, text, uuid[])', 'EXECUTE')
      and has_function_privilege('nech_memory_writer', 'private.memory_extraction_item_key(text, integer)', 'EXECUTE')
      and not has_function_privilege('nech_memory_writer', 'private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb)', 'EXECUTE')
      and not has_function_privilege('nech_memory_writer', 'private.create_handoff_in_tx(uuid, uuid, uuid, text, text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb, text, jsonb)', 'EXECUTE')
      and not has_function_privilege('nech_memory_writer', 'private.read_handoff_memories_in_tx(uuid)', 'EXECUTE')
  ),
  true,
  'nech_memory_writer holds exact 22 helper EXECUTE grants and zero connection-audit or handoff EXECUTE grants'
);

select is(
  (
    select count(*)::integer
    from unnest(array['sources', 'idempotency_key', 'payload_hash']) as col
    where has_column_privilege('nech_tenant', 'public.memory_versions', col, 'SELECT')
  ) + (
    select count(*)::integer
    from unnest(array['public.handoff_memories', 'private.ai_usage_events']) as tbl
    where has_table_privilege('nech_tenant', tbl, 'SELECT')
       or has_any_column_privilege('nech_tenant', tbl, 'SELECT,INSERT,UPDATE')
  ),
  0,
  'nech_tenant lacks SELECT on memory_versions.sources/idempotency_key/payload_hash and holds zero privileges on handoff_memories and private.ai_usage_events'
);

grant usage on schema extensions to nech_memory_writer;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
set local role nech_memory_writer;
select throws_ok($$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_memory_writer lock-only policy blocks updating public.participants');
select throws_ok($$update public.conversations set updated_at = now() where id = '70000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_memory_writer lock-only policy blocks updating public.conversations');
select throws_ok($$update public.conversation_members set revoked_at = now() where conversation_id = '70000000-0000-4000-8000-000000000001' and participant_id = '20000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_memory_writer lock-only policy blocks updating public.conversation_members');
select throws_ok($$update public.messages set edited_at = now() where id = '80000000-0000-4000-8000-000000000001'$$, '42501', null, 'nech_memory_writer lock-only policy blocks updating public.messages');
reset role;

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-00000000b151', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-00000000b151', 'B15 Member'),
  ('20000000-0000-4000-8000-00000000b152', '10000000-0000-4000-8000-000000000001', 'agent', 'member', null, 'B15 Agent'),
  ('20000000-0000-4000-8000-00000000b156', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-00000000b156', 'B15 Erasure Owner');

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-00000000b152', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', 'mcp', 'chatgpt'),
  ('40000000-0000-4000-8000-00000000b159', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', 'mcp', 'chatgpt');

update public.connections
   set status = 'revoked', revoked_at = now()
 where id = '40000000-0000-4000-8000-00000000b159';

insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes, revoked_at, expires_at) values
  ('60000000-0000-4000-8000-00000000b152', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', '40000000-0000-4000-8000-00000000b152', null, 'machine', repeat('b', 60) || '1502', array['messages:read', 'artefacts:read', 'knowledge:read', 'handoffs:read', 'handoffs:write', 'memory:read', 'memory:write'], null, null),
  ('60000000-0000-4000-8000-00000000b153', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', '40000000-0000-4000-8000-00000000b152', null, 'machine', repeat('b', 60) || '1503', array['memory:write'], null, null),
  ('60000000-0000-4000-8000-00000000b154', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', '40000000-0000-4000-8000-00000000b152', null, 'machine', repeat('b', 60) || '1504', array['memory:read', 'memory:write'], now(), null),
  ('60000000-0000-4000-8000-00000000b155', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-00000000b152', '40000000-0000-4000-8000-00000000b152', null, 'machine', repeat('b', 60) || '1505', array['memory:read', 'memory:write'], null, now() - interval '1 minute');

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-00000000b151', '10000000-0000-4000-8000-000000000001', 'public_channel', 0),
  ('70000000-0000-4000-8000-00000000b152', '10000000-0000-4000-8000-000000000001', 'private_channel', 0);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-00000000b151', '10000000-0000-4000-8000-000000000001', 'b15-shared', 'B15 Shared'),
  ('70000000-0000-4000-8000-00000000b152', '10000000-0000-4000-8000-000000000001', 'b15-private', 'B15 Private');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b151', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b151', '20000000-0000-4000-8000-00000000b151', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b151', '20000000-0000-4000-8000-00000000b152', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b151', '20000000-0000-4000-8000-000000000003', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b152', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b152', '20000000-0000-4000-8000-00000000b152', 'member');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config(
  'pgtap.b15_priv_msg_id',
  (
    select message_id::text
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-00000000b152'::uuid,
      'pgtap-b15-priv-msg-1',
      repeat('1', 64),
      '[{"type":"text","text":"Private ledger decision note"}]'::jsonb,
      null,
      false,
      null,
      null,
      null,
      null,
      null
    )
    where outcome = 'ok'
  ),
  true
);

select set_config('pgtap.b15_art_id', '91000000-0000-4000-8000-00000000b152', true);
select set_config('pgtap.b15_art_ver_id', '92000000-0000-4000-8000-00000000b152', true);

select private.publish_artefact_version_in_tx(
  current_setting('pgtap.b15_art_id')::uuid,
  current_setting('pgtap.b15_art_ver_id')::uuid,
  true,
  '70000000-0000-4000-8000-00000000b152'::uuid,
  null,
  null,
  'B15 Clean Spec',
  null,
  'spec.md',
  'text/markdown',
  'text/markdown',
  68,
  repeat('d', 64),
  'pgtap-b15-art-1'
);

select set_config(
  'pgtap.b15_kr_id',
  (
    select knowledge_request_id::text
    from private.ask_knowledge_in_tx(
      '70000000-0000-4000-8000-00000000b152'::uuid,
      '20000000-0000-4000-8000-00000000b152'::uuid,
      'Which Postgres version?',
      'Architecture record',
      array['infra']::text[],
      false,
      false,
      'shared',
      3600,
      'pgtap-b15-kr-1'
    )
    where outcome = 'ok'
  ),
  true
);
reset role;

select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.artefact_version_id', current_setting('pgtap.b15_art_ver_id'), true);
set local role nech_worker;
select set_config(
  'pgtap.b15_art_lease',
  (select scan_lease_token::text from private.claim_artefact_scan_in_tx(current_setting('pgtap.b15_art_ver_id')::uuid, 90) where outcome = 'claimed'),
  true
);
select private.complete_artefact_scan_in_tx(current_setting('pgtap.b15_art_ver_id')::uuid, current_setting('pgtap.b15_art_lease')::uuid, 'clean', 'local-m4', 'clean', 15);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b152', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b154', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b152', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.artefact_version_id', '', true);
set local role nech_tenant;

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Revoked cred', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-auth-revoked')),
  'forbidden_credential',
  '[control:b15-conditional-auth-locks] revoked machine credential fails with forbidden_credential'
);

reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b155', true);
set local role nech_tenant;

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Expired cred', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-auth-expired')),
  'forbidden_credential',
  'expired machine credential fails with forbidden_credential'
);

reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b152', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b159', true);
set local role nech_tenant;

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Revoked conn', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-auth-revoked-conn')),
  'forbidden_connection',
  'revoked machine connection fails with forbidden_connection'
);

reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b153', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b152', true);
set local role nech_tenant;

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Write only', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-write-only')),
  'forbidden_scope',
  'memory:write without memory:read fails with forbidden_scope'
);

reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b152', true);
set local role nech_tenant;

select is(
  (select outcome from private.create_memory_in_tx('personal', null, 'decision', 'active', 'Agent self rule', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-agent-pers-dec')),
  'human_confirmation_required',
  '[control:b15-governance-sql] agent cannot create personal decision'
);

select is(
  (select outcome from private.create_memory_in_tx('personal', null, 'fact', 'proposed', 'Agent proposed personal', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-agent-pers-prop')),
  'human_confirmation_required',
  'agent cannot create proposed personal fact'
);

select set_config(
  'pgtap.b15_agent_pers_id',
  (
    select record_json->>'id'
    from private.create_memory_in_tx('personal', null, 'fact', 'active', 'Agent personal fact', 'Private scratch', null, array['scratch']::text[], '{}'::text[], '[]'::jsonb, null, 'b15-agent-pers-fact')
    where outcome = 'ok' and (record_json->>'status') = 'active'
  ),
  true
);

select is(
  current_setting('pgtap.b15_agent_pers_id') ~ '^[0-9a-f-]{36}$',
  true,
  'active machine credential creates active personal fact'
);

reset role;
select set_config('nech.workspace_id', '', true);
set local role nech_memory_writer;
select is(
  (select count(*)::integer from (select id from public.memory_records where id = current_setting('pgtap.b15_agent_pers_id')::uuid for update) s),
  0,
  'nech_memory_writer cannot lock active participant memory_records FOR UPDATE with empty workspace claim'
);
reset role;

insert into public.participants (id, workspace_id, kind, role, user_id, display_name, revoked_at)
values ('20000000-0000-4000-8000-00000000b157', '10000000-0000-4000-8000-000000000001', 'human', 'member', '30000000-0000-4000-8000-00000000b157', 'B15 Revoked Lock Probe', now());
insert into public.memory_records (id, workspace_id, scope, owner_participant_id, anchor_id, kind, status, origin, current_version, title)
values ('95000000-0000-4000-8000-00000000b157', '10000000-0000-4000-8000-000000000001', 'personal', '20000000-0000-4000-8000-00000000b157', '20000000-0000-4000-8000-00000000b157', 'fact', 'active', 'direct', 1, 'Revoked lock probe');
insert into public.memory_versions (workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status, title, author_participant_id, author_kind)
values ('10000000-0000-4000-8000-000000000001', '95000000-0000-4000-8000-00000000b157', 'personal', '20000000-0000-4000-8000-00000000b157', 'fact', 1, null, 'create', 'active', 'Revoked lock probe', '20000000-0000-4000-8000-00000000b157', 'human');

select set_config('nech.workspace_id', '', true);
set local role nech_memory_writer;
select is(
  (select count(*)::integer from (select id from public.memory_records where id = '95000000-0000-4000-8000-00000000b157'::uuid for update) s),
  1,
  'nech_memory_writer can lock revoked participant personal memory_records FOR UPDATE with empty workspace claim'
);
select throws_ok(
  $$update public.memory_records set title = 'Tampered' where id = '95000000-0000-4000-8000-00000000b157'::uuid$$,
  '42501',
  null,
  'memory_records_update_erasure_lock_memory_writer blocks claim-less UPDATE on revoked participant memory_records'
);
delete from public.memory_records where id = '95000000-0000-4000-8000-00000000b157'::uuid;
reset role;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b152', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b152', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b152', true);
set local role nech_tenant;

select set_config(
  'pgtap.b15_ws_dec_id',
  (
    select record_json->>'id'
    from private.create_memory_in_tx('workspace', null, 'decision', 'active', 'Use Postgres 17 for ledger', 'Agreed in sync', 'Body text', array['ledger']::text[], array['infra']::text[], '[]'::jsonb, null, 'b15-agent-ws-dec')
    where outcome = 'ok' and (record_json->>'status') = 'proposed'
  ),
  true
);

select is(
  current_setting('pgtap.b15_ws_dec_id') ~ '^[0-9a-f-]{36}$',
  true,
  'agent creating workspace decision with requestedStatus active lands as proposed'
);

select is(
  (select outcome from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-agent-confirm', null)),
  'human_confirmation_required',
  'machine cannot confirm proposed memory'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b151', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b151', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
set local role nech_tenant;

select is(
  (select outcome from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-member-confirm-ws', null)),
  'forbidden_authority',
  'non-admin human cannot confirm workspace decision'
);

select is(
  (select outcome from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'reject', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-member-reject-ws', null)),
  'forbidden_authority',
  'non-admin human cannot reject workspace decision'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (
    select count(*)::integer
    from public.memory_records
    where id = current_setting('pgtap.b15_agent_pers_id')::uuid
  ) + (
    select count(*)::integer
    from public.memory_versions
    where memory_id = current_setting('pgtap.b15_agent_pers_id')::uuid
  ) + (
    select count(*)::integer
    from private.read_memory_version_sources_in_tx(current_setting('pgtap.b15_agent_pers_id')::uuid, array[1])
  ),
  0,
  '[control:b15-personal-isolation-sql] workspace owner reads 0 rows of another participant personal memory across records, versions, and sources'
);

select is(
  (select outcome from private.transition_memory_in_tx(current_setting('pgtap.b15_agent_pers_id')::uuid, 'archive', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-owner-touch-agent-pers', null)),
  'memory_unavailable',
  'workspace owner transitioning another participant personal memory gets uniform memory_unavailable'
);

select is(
  (
    select outcome = 'ok' and (record_json->>'status') = 'active' and (record_json->>'version')::integer = 2 and (record_json->>'confirmedByParticipantId') = '20000000-0000-4000-8000-000000000001'
    from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, 'Approved', 'b15-admin-confirm-ws', null)
  ),
  true,
  'human workspace owner confirms workspace decision to active v2'
);

select is(
  (
    select outcome = 'memory_version_conflict'
       and conflict_memory_id = current_setting('pgtap.b15_ws_dec_id')::uuid
       and conflict_current_version = 2
    from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'update', 1, 'Stale edit', null, null, '{}'::text[], '{}'::text[], null, null, null, null, null, null, 'b15-stale-cas', null)
  ),
  true,
  '[control:b15-version-cas-sql] stale expectedVersion returns memory_version_conflict with memoryId and currentVersion'
);

select set_config(
  'pgtap.b15_ws_dec_v2_prop_id',
  (
    select record_json->>'id'
    from private.create_memory_in_tx('workspace', null, 'decision', 'proposed', 'Use Postgres 17.12 for ledger', 'Updated target', null, array['ledger']::text[], array['infra']::text[], '[]'::jsonb, current_setting('pgtap.b15_ws_dec_id')::uuid, 'b15-ws-dec-prop-rep')
    where outcome = 'ok' and (record_json->>'status') = 'proposed'
  ),
  true
);

select is(
  (
    select outcome = 'ok' and (record_json->>'status') = 'disputed' and (record_json->>'version')::integer = 3
    from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_id')::uuid, 'dispute', 2, null, null, null, null, null, null, null, null, 'Need patch version', 'Pin 17.12', null, 'b15-dispute-ws-dec', null)
  ),
  true,
  '[control:b15-conflicts-sql] dispute opens conflict and advances version to 3'
);

select is(
  (
    select outcome = 'memory_version_conflict'
       and conflict_memory_id = current_setting('pgtap.b15_ws_dec_id')::uuid
       and conflict_current_version = 3
    from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-swap-stale-target', 2)
  ),
  true,
  'confirm swap with stale expectedReplacedVersion returns memory_version_conflict naming replaced record'
);

select is(
  (
    select outcome = 'ok'
       and (record_json->>'status') = 'active'
       and (record_json->>'version')::integer = 2
       and (replaced_json->>'id') = current_setting('pgtap.b15_ws_dec_id')
       and (replaced_json->>'status') = 'superseded'
       and (replaced_json->>'version')::integer = 4
       and (replaced_json->>'supersededByMemoryId') = current_setting('pgtap.b15_ws_dec_v2_prop_id')
    from private.transition_memory_in_tx(current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, 'Swap approved', 'b15-swap-ok', 3)
  ),
  true,
  'confirm swap atomically activates proposal, supersedes disputed target, and closes open conflict'
);

select is(
  (
    select status || ':' || resolution_action || ':' || resolution_version::text
    from public.memory_conflicts
    where memory_id = current_setting('pgtap.b15_ws_dec_id')::uuid
  ),
  'resolved_superseded:supersede:4',
  'confirm swap closes disputed target conflict with resolved_superseded at resolution_version 4'
);

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'decision', 'proposed', 'Against terminal', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, current_setting('pgtap.b15_ws_dec_id')::uuid, 'b15-prop-terminal')),
  'replacement_unavailable',
  'new proposal cannot target superseded memory'
);

select set_config(
  'pgtap.b15_b3_target_id',
  (
    select record_json->>'id'
    from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'B3 target fact', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-b3-target')
    where outcome = 'ok'
  ),
  true
);

select set_config(
  'pgtap.b15_b3_prop_id',
  (
    select record_json->>'id'
    from private.create_memory_in_tx('workspace', null, 'fact', 'proposed', 'B3 proposal fact', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, current_setting('pgtap.b15_b3_target_id')::uuid, 'b15-b3-prop')
    where outcome = 'ok'
  ),
  true
);

select private.transition_memory_in_tx(current_setting('pgtap.b15_b3_target_id')::uuid, 'archive', 1, null, null, null, null, null, null, null, null, null, null, 'Archived first', 'b15-b3-archive', null);

select is(
  (select outcome from private.transition_memory_in_tx(current_setting('pgtap.b15_b3_prop_id')::uuid, 'confirm', 1, null, null, null, null, null, null, null, null, null, null, null, 'b15-b3-confirm-archived', 2)),
  'invalid_transition',
  'confirm swap against archived target fails with invalid_transition and writes nothing'
);

select is(
  (select outcome from private.create_memory_in_tx('conversation', '70000000-0000-4000-8000-00000000b152'::uuid, 'fact', 'active', 'Cited memory', 'Summary', null, '{}'::text[], '{}'::text[], jsonb_build_array(jsonb_build_object('kind', 'message', 'messageId', current_setting('pgtap.b15_priv_msg_id')), jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', current_setting('pgtap.b15_art_ver_id')), jsonb_build_object('kind', 'knowledge_request', 'knowledgeRequestId', current_setting('pgtap.b15_kr_id')), jsonb_build_object('kind', 'url', 'url', 'https://example.com/spec')), null, 'b15-src-ok')),
  'ok',
  'create_memory_in_tx verifies message, clean artefact, knowledge request, and https URL sources'
);

select set_config(
  'pgtap.b15_src_mem_id',
  (
    select id::text
    from public.memory_records
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and conversation_id = '70000000-0000-4000-8000-00000000b152'
      and title = 'Cited memory'
    limit 1
  ),
  true
);

select is(
  (
    select outcome || ':' || coalesce(invalid_source_index::text, 'null')
    from private.create_memory_in_tx('conversation', '70000000-0000-4000-8000-00000000b152'::uuid, 'fact', 'active', 'Bad src', null, null, '{}'::text[], '{}'::text[], jsonb_build_array(jsonb_build_object('kind', 'url', 'url', 'https://example.com/ok'), jsonb_build_object('kind', 'message', 'messageId', '80000000-0000-4000-8000-00000000ffff')), null, 'b15-src-bad')
  ),
  'invalid_source:1',
  'create_memory_in_tx returns invalid_source with exact failing index'
);

select is(
  (
    select (sources->0->>'redacted')::boolean = false
       and (sources->0->>'kind') = 'message'
       and (sources->1->>'redacted')::boolean = false
       and (sources->1->>'kind') = 'artefact_version'
       and (sources->2->>'redacted')::boolean = false
       and (sources->2->>'kind') = 'knowledge_request'
       and (sources->3->>'redacted')::boolean = false
       and (sources->3->>'kind') = 'url'
    from private.read_memory_version_sources_in_tx(current_setting('pgtap.b15_src_mem_id')::uuid, array[1])
  ),
  true,
  '[control:b15-sources-redaction] read_memory_version_sources_in_tx returns all 4 visible sources for active member'
);

reset role;
update private.credentials
   set scopes = array['memory:read']::text[]
 where id = '60000000-0000-4000-8000-00000000b152';

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b152', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000b152', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000b152', true);
set local role nech_tenant;

select is(
  (
    select (sources->0) = '{"index":0,"redacted":true,"reason":"access_lost"}'::jsonb
       and (sources->1) = '{"index":1,"redacted":true,"reason":"access_lost"}'::jsonb
       and (sources->2) = '{"index":2,"redacted":true,"reason":"access_lost"}'::jsonb
       and (sources->3->>'kind') = 'url'
    from private.read_memory_version_sources_in_tx(current_setting('pgtap.b15_src_mem_id')::uuid, array[1])
  ),
  true,
  'read_memory_version_sources_in_tx redacts message, artefact, and knowledge sources to access_lost without IDs when source scopes are missing'
);

reset role;
update private.credentials
   set scopes = array['messages:read', 'artefacts:read', 'knowledge:read', 'handoffs:read', 'handoffs:write', 'memory:read', 'memory:write']::text[]
 where id = '60000000-0000-4000-8000-00000000b152';

update public.messages set blocks = '[]'::jsonb, deleted_at = now(), deleted_by_participant_id = '20000000-0000-4000-8000-000000000001' where id = current_setting('pgtap.b15_priv_msg_id')::uuid;
update public.artefacts set revoked_at = now(), revoked_by_participant_id = '20000000-0000-4000-8000-000000000001' where id = current_setting('pgtap.b15_art_id')::uuid;

set local role nech_tenant;
select is(
  (
    select (sources->0) = '{"index":0,"redacted":true,"reason":"deleted"}'::jsonb
       and (sources->1) = '{"index":1,"redacted":true,"reason":"revoked"}'::jsonb
    from private.read_memory_version_sources_in_tx(current_setting('pgtap.b15_src_mem_id')::uuid, array[1])
  ),
  true,
  'read_memory_version_sources_in_tx reports deleted and revoked when caller retains source access'
);

reset role;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000004', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000002', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.memory_records)
    + (select count(*)::integer from public.memory_versions)
    + (select count(*)::integer from public.memory_conflicts),
  0,
  '[control:b15-memory-tenant-isolation] cross-workspace tenant reads 0 rows across memory_records, memory_versions, and memory_conflicts'
);

reset role;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.memory_records)
    + (select count(*)::integer from private.read_memory_version_sources_in_tx(current_setting('pgtap.b15_src_mem_id')::uuid, array[1])),
  0,
  'external-contact reads 0 memory records and 0 source rows'
);

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'External denied', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-ext-create')),
  'forbidden_actor',
  'external-contact fails with forbidden_actor on create_memory_in_tx'
);

reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b156', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b156', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select set_config('pgtap.b15_er_m1', (select record_json->>'id' from private.create_memory_in_tx('personal', null, 'fact', 'active', 'Erase chain 1', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-er-1') where outcome = 'ok'), true);
select set_config('pgtap.b15_er_m2', (select record_json->>'id' from private.create_memory_in_tx('personal', null, 'fact', 'active', 'Erase chain 2', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-er-2') where outcome = 'ok'), true);
select set_config('pgtap.b15_er_m3', (select record_json->>'id' from private.create_memory_in_tx('personal', null, 'fact', 'proposed', 'Erase chain 3', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, current_setting('pgtap.b15_er_m2')::uuid, 'b15-er-3') where outcome = 'ok'), true);
select private.transition_memory_in_tx(current_setting('pgtap.b15_er_m1')::uuid, 'supersede', 1, null, null, null, null, null, null, current_setting('pgtap.b15_er_m2')::uuid, null, null, null, 'Superseded', 'b15-er-sup', null);
select private.transition_memory_in_tx(current_setting('pgtap.b15_er_m2')::uuid, 'dispute', 1, null, null, null, null, null, null, current_setting('pgtap.b15_er_m3')::uuid, null, 'Disputed', null, null, 'b15-er-disp', null);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
select throws_ok(
  $$update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-00000000b156'$$,
  '42501',
  null,
  '[control:b15-personal-erasure-sql] revoking participant under foreign workspace claim fails with 42501'
);

select set_config('nech.workspace_id', '', true);
update public.participants set revoked_at = now() where id = '20000000-0000-4000-8000-00000000b156';

select is(
  (select count(*)::integer from public.memory_records where owner_participant_id = '20000000-0000-4000-8000-00000000b156')
    + (select count(*)::integer from public.memory_versions where memory_id in (current_setting('pgtap.b15_er_m1')::uuid, current_setting('pgtap.b15_er_m2')::uuid, current_setting('pgtap.b15_er_m3')::uuid))
    + (select count(*)::integer from public.memory_conflicts where memory_id in (current_setting('pgtap.b15_er_m1')::uuid, current_setting('pgtap.b15_er_m2')::uuid, current_setting('pgtap.b15_er_m3')::uuid)),
  0,
  'revoking participant erases linked personal supersession chain, disputes, proposals, and versions to 0'
);

select is(
  (
    select count(*)::integer
    from public.audit_events
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and actor_kind = 'system_worker'
      and actor_participant_id is null
      and event_type = 'memory.personal_erased'
      and entity_type = 'participant'
      and entity_id = '20000000-0000-4000-8000-00000000b156'
      and metadata = '{}'::jsonb
  ),
  1,
  'participant revocation records one memory.personal_erased system_worker audit event with empty metadata'
);

select is(
  (select count(*)::integer from public.memory_records where id = current_setting('pgtap.b15_agent_pers_id')::uuid),
  1,
  'participant revocation leaves other owners personal memories untouched'
);

select throws_ok(
  $$
    insert into public.memory_versions (workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status, title, author_participant_id, author_kind)
    values ('10000000-0000-4000-8000-000000000001', current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid, 'workspace', '10000000-0000-4000-8000-000000000001', 'decision', 99, 'proposed', 'confirm', 'active', 'Forged machine confirm', '20000000-0000-4000-8000-00000000b152', 'agent')
  $$,
  '23514',
  null,
  '[control:b15-structural-governance] memory_versions_review_author_check rejects machine confirm'
);

select throws_ok(
  $$
    insert into public.memory_versions (workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status, title, author_participant_id, author_kind)
    values ('10000000-0000-4000-8000-000000000001', current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid, 'workspace', '10000000-0000-4000-8000-000000000001', 'decision', 99, 'proposed', 'confirm', 'active', 'Forged author_kind', '20000000-0000-4000-8000-00000000b152', 'human')
  $$,
  '23503',
  null,
  'memory_versions_author_fkey rejects forged human author_kind for an agent participant'
);

select throws_ok(
  $$
    insert into public.memory_versions (workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status, title, author_participant_id, author_kind, idempotency_key, payload_hash)
    values ('10000000-0000-4000-8000-000000000001', current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid, 'workspace', '10000000-0000-4000-8000-000000000001', 'decision', 99, 'active', 'update', 'active', 'Reserved prefix', '20000000-0000-4000-8000-000000000001', 'human', 'extract:' || repeat('0', 64) || ':1', repeat('0', 64))
  $$,
  '23514',
  null,
  'memory_versions_key_prefix_check rejects extract: prefix on non-extract action'
);

select throws_ok(
  $$
    update public.memory_records
       set title = 'Skip version', current_version = current_version + 2
     where id = current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid
  $$,
  '42501',
  null,
  'guard_memory_record_update rejects version increment other than +1'
);

select throws_ok(
  $$
    do $blk$
    begin
      perform set_config('nech.workspace_id', '', true);
      update public.memory_records set status = 'disputed', current_version = 3, updated_at = now() where id = current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid;
      set constraints all immediate;
    end;
    $blk$;
  $$,
  '23514',
  null,
  'deferred assert_memory_consistency rejects head update without matching version under NULL workspace claim'
);

select throws_ok(
  $$
    do $blk$
    begin
      perform set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
      update public.memory_records set status = 'disputed', current_version = 3, updated_at = now() where id = current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid;
      set constraints all immediate;
    end;
    $blk$;
  $$,
  '23514',
  null,
  'deferred assert_memory_consistency rejects head update without matching version under matching workspace claim'
);

select throws_ok(
  $$
    do $blk$
    begin
      perform set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000002', true);
      update public.memory_records set status = 'disputed', current_version = 3, updated_at = now() where id = current_setting('pgtap.b15_ws_dec_v2_prop_id')::uuid;
      set constraints all immediate;
    end;
    $blk$;
  $$,
  '23514',
  null,
  'deferred assert_memory_consistency rejects foreign workspace claim instead of masking inconsistency'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
set local role nech_tenant;

select is(
  (
    select outcome
    from private.create_memory_in_tx(
      'workspace',
      null,
      'fact',
      'active',
      'Maximal probe ' || repeat('t', 180),
      'Summary ' || repeat('s', 1980),
      (select string_agg('tok' || i::text, ' ') from generate_series(1, 1800) as i) || ' 汉字 🚀',
      (select array_agg('tag-' || lpad(i::text, 2, '0') || '-' || repeat('a', 55)) from generate_series(1, 16) as i),
      (select array_agg('dom-' || lpad(i::text, 2, '0') || '-' || repeat('b', 55)) from generate_series(1, 8) as i),
      '[]'::jsonb,
      null,
      'b15-fts-max'
    )
  ),
  'ok',
  'maximal 19,736-code-point memory record inserts without program_limit_exceeded'
);

select is(
  (
    select count(*)::integer
    from public.memory_records
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and search_vector @@ websearch_to_tsquery('english', 'tok1799')
  ),
  1,
  'maximal memory record search_vector matches probe token'
);

select is(
  (
    select outcome
    from private.create_memory_in_tx(
      'workspace',
      null,
      'fact',
      'active',
      'Long Han body',
      null,
      repeat('汉', 16000),
      '{}'::text[],
      '{}'::text[],
      '[]'::jsonb,
      null,
      'b15-fts-han-16k'
    )
  ),
  'ok',
  '16,000-character unspaced Han body stores without error'
);

select is(
  (
    select count(*)::integer
    from public.memory_records
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and title = 'Long Han body'
      and search_vector @@ websearch_to_tsquery('english', repeat('汉', 10))
  ),
  0,
  'unspaced 16,000-character Han word exceeds 2,048-byte parser limit and drops silently without error'
);

select private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Zephyr title hit', 'Plain summary', 'Plain body', '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-rank-a');
select private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Plain title B', 'Zephyr summary hit', 'Plain body', '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-rank-b');
select private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Plain title C', 'Plain summary', 'Zephyr body hit', '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-rank-c');
select private.create_memory_in_tx('workspace', null, 'decision', 'active', 'Quasar pure marker', 'No kind word here', 'No kind word here', '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-rank-d');

select is(
  (
    select array_agg(title order by ts_rank_cd('{0.1, 0.2, 0.4, 1.0}'::real[], search_vector, websearch_to_tsquery('english', 'zephyr')) desc)
    from public.memory_records
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and search_vector @@ websearch_to_tsquery('english', 'zephyr')
  ),
  array['Zephyr title hit', 'Plain title B', 'Plain title C']::text[],
  'weighted FTS ranks title (A) above summary (B) above body (C)'
);

select is(
  (
    select count(*)::integer
    from public.memory_records
    where workspace_id = '10000000-0000-4000-8000-000000000001'
      and title = 'Quasar pure marker'
      and search_vector @@ websearch_to_tsquery('english', 'decision')
  ),
  1,
  'weight D indexes kind so querying decision finds a decision record whose text fields omit that word'
);

select throws_ok(
  $$select * from public.handoff_memories$$,
  '42501',
  null,
  '[control:b15-handoff-memories-sql] direct tenant SELECT on public.handoff_memories fails with 42501'
);

select set_config(
  'pgtap.b15_hf_id',
  (
    select handoff_id::text
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      '20000000-0000-4000-8000-00000000b152'::uuid,
      null,
      'B15 Pinned Handoff',
      'Transfer context',
      'Summary with pinned memories',
      'Expected result',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      'b15-hf-mem-1',
      jsonb_build_array(
        jsonb_build_object('memoryId', current_setting('pgtap.b15_ws_dec_v2_prop_id'), 'expectedVersion', 2, 'note', 'Binding workspace decision'),
        jsonb_build_object('memoryId', current_setting('pgtap.b15_src_mem_id'), 'expectedVersion', 1, 'note', 'Private channel memory')
      )
    )
    where outcome = 'ok'
  ),
  true
);

select is(
  current_setting('pgtap.b15_hf_id') ~ '^[0-9a-f-]{36}$',
  true,
  'create_handoff_in_tx pins shared active workspace and conversation memories'
);

select is(
  (
    select outcome || ':' || coalesce(conflict_memory_id::text, 'null') || ':' || coalesce(conflict_current_version::text, 'null')
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      '20000000-0000-4000-8000-00000000b152'::uuid,
      null,
      'Stale Pin',
      'Obj',
      'Sum',
      'Exp',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      'b15-hf-mem-stale',
      jsonb_build_array(jsonb_build_object('memoryId', current_setting('pgtap.b15_ws_dec_v2_prop_id'), 'expectedVersion', 1))
    )
  ),
  'memory_version_conflict:' || current_setting('pgtap.b15_ws_dec_v2_prop_id') || ':2',
  'create_handoff_in_tx returns memory_version_conflict with memoryId and currentVersion on stale expectedVersion'
);

select is(
  (
    select outcome
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      '20000000-0000-4000-8000-00000000b152'::uuid,
      null,
      'Personal Pin Denied',
      'Obj',
      'Sum',
      'Exp',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      'b15-hf-mem-pers',
      jsonb_build_array(jsonb_build_object('memoryId', current_setting('pgtap.b15_agent_pers_id')))
    )
  ),
  'memory_unavailable',
  'create_handoff_in_tx refuses personal memory with uniform memory_unavailable'
);

select is(
  (
    select jsonb_array_length(m) = 2
       and (m->0->>'redacted')::boolean = false
       and (m->1->>'redacted')::boolean = false
    from (select private.read_handoff_memories_in_tx(current_setting('pgtap.b15_hf_id')::uuid) as m) s
  ),
  true,
  'read_handoff_memories_in_tx returns both visible pins for member with access'
);

reset role;
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b151', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b151', true);
set local role nech_tenant;

select is(
  (
    select (m->0->>'redacted')::boolean = false
       and (m->1->>'redacted')::boolean = true
       and (m->1->>'reason') = 'access_lost'
       and (select array_agg(k order by k) from jsonb_object_keys(m->1) as k) = array['memoryItemId', 'position', 'reason', 'redacted']::text[]
    from (select private.read_handoff_memories_in_tx(current_setting('pgtap.b15_hf_id')::uuid) as m) s
  ),
  true,
  'read_handoff_memories_in_tx returns exact 4-key access_lost view for non-member of memory conversation'
);

reset role;
update public.contacts set scopes = array['messages:read', 'handoffs:read', 'handoffs:write', 'memory:read'] where id = '50000000-0000-4000-8000-000000000001';
update private.credentials set scopes = array['messages:read', 'handoffs:read', 'handoffs:write', 'memory:read'] where id = '60000000-0000-4000-8000-000000000002';

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;

select is(private.has_scope('memory:read'),true,'the contact holds the memory scope');
select is((select count(*)::integer from public.memory_records),0,
  '[control:b17-sql-memory-closed] contact cannot read memory even with the scope');

select is(
  (
    select outcome
    from private.create_handoff_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      '20000000-0000-4000-8000-000000000001'::uuid,
      null,
      'Ext Contact Memory Pin',
      'Obj',
      'Sum',
      'Exp',
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      '[]'::jsonb,
      'b15-ext-hf-mem',
      jsonb_build_array(jsonb_build_object('memoryId', current_setting('pgtap.b15_ws_dec_v2_prop_id')))
    )
  ),
  'forbidden_scope',
  'external contact holding memory:read in contacts and credentials still fails with forbidden_scope when attaching a workspace memory'
);

select is(
  (
    select (m->0->>'redacted')::boolean = true
       and (m->0->>'reason') = 'access_lost'
       and (select array_agg(k order by k) from jsonb_object_keys(m->0) as k) = array['memoryItemId', 'position', 'reason', 'redacted']::text[]
       and (m->1->>'redacted')::boolean = true
       and (select array_agg(k order by k) from jsonb_object_keys(m->1) as k) = array['memoryItemId', 'position', 'reason', 'redacted']::text[]
    from (select private.read_handoff_memories_in_tx(current_setting('pgtap.b15_hf_id')::uuid) as m) s
  ),
  true,
  'external contact reading handoff memories gets exact 4-key access_lost on every pin'
);

reset role;
update public.contacts set scopes = array['messages:send', 'messages:read'] where id = '50000000-0000-4000-8000-000000000001';
update private.credentials set scopes = array['messages:send', 'messages:read'] where id = '60000000-0000-4000-8000-000000000002';

select throws_ok(
  $$
    insert into public.handoff_memories (workspace_id, conversation_id, handoff_id, position, memory_id, memory_scope, memory_anchor_id, pinned_version)
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-00000000b151', current_setting('pgtap.b15_hf_id')::uuid, 3, current_setting('pgtap.b15_agent_pers_id')::uuid, 'personal', '20000000-0000-4000-8000-00000000b152', 1)
  $$,
  '23514',
  null,
  'handoff_memories_scope_check structurally forbids personal memory attachment'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'worker', true);
select set_config('nech.handoff_export_id', '94000000-0000-4000-8000-00000000b151', true);
set local role nech_worker;

select is(
  (
    select outcome
    from private.complete_handoff_export_in_tx(
      '94000000-0000-4000-8000-00000000b151'::uuid,
      gen_random_uuid(),
      'ready',
      gen_random_uuid(),
      gen_random_uuid(),
      'Export',
      'handoff.zip',
      repeat('e', 64),
      repeat('f', 64),
      512,
      0,
      null,
      15,
      false,
      false,
      null::uuid[],
      '{}'::uuid[]
    )
  ),
  'invalid_input',
  'complete_handoff_export_in_tx rejects ready commit with NULL p_used_source_conversation_ids'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000001', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000001', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000001', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.handoff_export_id', '', true);
set local role nech_tenant;

select throws_ok(
  $$select * from private.ai_usage_events$$,
  '42501',
  null,
  '[control:b15-ai-usage-sql] direct tenant SELECT on private.ai_usage_events fails with 42501'
);

select set_config(
  'pgtap.b15_ext_msg_id',
  (
    select message_id::text
    from private.append_message_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      'pgtap-b15-ext-msg-1',
      repeat('2', 64),
      '[{"type":"text","text":"Decision: Always run daily backups"}]'::jsonb,
      null,
      false,
      null,
      null,
      null,
      null,
      null
    )
    where outcome = 'ok'
  ),
  true
);

select is(
  (
    select outcome = 'ok'
       and not replayed
       and jsonb_array_length(receipt_json->'records') = 1
       and (receipt_json->'records'->0->>'status') = 'proposed'
       and (receipt_json->'records'->0->>'origin') = 'ai_extracted'
    from private.record_memory_extraction_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      'conversation',
      jsonb_build_array(jsonb_build_object('messageId', current_setting('pgtap.b15_ext_msg_id'), 'revision', 0)),
      jsonb_build_object('promptVersion', 1, 'promptSha256', repeat('a', 64), 'provider', 'offline', 'model', 'deterministic-v1', 'status', 'ok', 'errorCode', null, 'inputTokens', 12, 'outputTokens', 20, 'latencyMs', 5),
      jsonb_build_object('promptVersion', 1, 'promptSha256', repeat('b', 64), 'provider', 'offline', 'model', 'deterministic-v1', 'status', 'ok', 'errorCode', null, 'inputTokens', 15, 'outputTokens', 4, 'latencyMs', 3, 'outputItemCount', 0),
      jsonb_build_array(jsonb_build_object('kind', 'instruction', 'title', 'Always run daily backups', 'summary', null, 'body', 'Always run daily backups', 'tags', '[]'::jsonb, 'knowledgeDomains', '[]'::jsonb, 'sourceMessageIds', jsonb_build_array(current_setting('pgtap.b15_ext_msg_id')), 'replacesMemoryId', null)),
      'b15-ext-key-1'
    )
  ),
  true,
  'record_memory_extraction_in_tx writes proposed ai_extracted record and both ai_usage_events rows atomically'
);

select is(
  (select outcome from private.create_memory_in_tx('workspace', null, 'fact', 'active', 'Cross store collision', null, null, '{}'::text[], '{}'::text[], '[]'::jsonb, null, 'b15-ext-key-1')),
  'idempotency_conflict',
  'create_memory_in_tx rejects caller key already used by extraction in private.ai_usage_events'
);

select is(
  (
    select outcome
    from private.record_memory_extraction_in_tx(
      '70000000-0000-4000-8000-00000000b151'::uuid,
      'conversation',
      jsonb_build_array(jsonb_build_object('messageId', current_setting('pgtap.b15_ext_msg_id'), 'revision', 99)),
      jsonb_build_object('promptVersion', 1, 'promptSha256', repeat('a', 64), 'provider', 'offline', 'model', 'deterministic-v1', 'status', 'ok', 'errorCode', null, 'inputTokens', 12, 'outputTokens', 20, 'latencyMs', 5),
      null,
      '[]'::jsonb,
      'b15-ext-key-stale-rev'
    )
  ),
  'messages_changed',
  'record_memory_extraction_in_tx returns messages_changed when captured message revision disagrees'
);
reset role;

select throws_ok(
  $$update private.ai_usage_events set latency_ms = 999$$,
  '42501',
  null,
  'prevent_ai_usage_event_mutation blocks UPDATE on private.ai_usage_events'
);

select throws_ok(
  $$delete from private.ai_usage_events$$,
  '42501',
  null,
  'prevent_ai_usage_event_mutation blocks DELETE on private.ai_usage_events'
);

select throws_ok(
  $$
    insert into private.ai_usage_events (workspace_id, actor_participant_id, operation, receipt_event_id, prompt_id, prompt_version, prompt_sha256, provider, model, status, fallback_used, error_code, input_tokens, output_tokens, latency_ms, output_item_count, created_memory_ids, idempotency_key_sha256, payload_hash)
    select workspace_id, actor_participant_id, 'memory.detect_conflicts', id, 'memory.detect_conflicts', 1, repeat('b', 64), 'offline', 'v1', 'ok', false, null, 1, 1, 1, 51, null, null, null
    from private.ai_usage_events
    where operation = 'memory.extract_candidates'
    limit 1
  $$,
  '23514',
  null,
  'ai_usage_events_counts_check rejects output_item_count 51'
);

select is(
  (
    select count(*)::integer
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and (
        (
          p.proname in (
            'create_memory_in_tx',
            'transition_memory_in_tx',
            'record_memory_extraction_in_tx',
            'lock_and_verify_attachable_memories_in_tx'
          )
          and p.provolatile = 'v'
        )
        or (
          p.proname in (
            'find_memory_extraction_in_tx',
            'read_memory_version_sources_in_tx',
            'peek_memory_conversations_in_tx',
            'load_pinned_memories_in_tx',
            'read_handoff_memories_in_tx'
          )
          and p.provolatile = 's'
        )
      )
  ),
  9,
  'all 4 B15 write/lock RPCs are volatile and all 5 read-only RPCs/helpers are stable'
);

reset role;
select ok((select not rolcanlogin and not rolcreatedb and not rolcreaterole
  and not pg_has_role('nech_runtime',oid,'member') and not pg_has_role('nech_worker_runtime',oid,'member')
  from pg_roles where rolname='nech_adapter_writer'),'adapter writer has no login, creation rights or runtime membership');
grant usage on schema extensions to nech_governance_writer;
select is((select count(distinct proowner)::integer from pg_proc where pronamespace = 'private'::regnamespace and prosecdef),21,
  'exactly 21 roles own private definer functions');
select ok((select not rolcanlogin and not rolcreatedb and not rolcreaterole
  and not pg_has_role('nech_runtime',oid,'member') and not pg_has_role('nech_worker_runtime',oid,'member')
  from pg_roles where rolname='nech_governance_writer'),'governance writer has no login, creation rights or runtime membership');
select is(has_any_column_privilege('nech_governance_writer','private.credentials','SELECT, INSERT, UPDATE, REFERENCES'),false,
  'the governance writer cannot read or change credential columns');
select is(has_function_privilege('nech_tenant','private.enforce_send_policy(uuid,uuid,uuid,uuid,text,uuid,uuid,uuid,timestamptz)','execute'),false,
  'tenants cannot charge a workflow directly');
select is(has_function_privilege('nech_worker','private.decide_approval_in_tx(uuid,text,text,text)','execute'),false,
  'workers cannot decide approvals');
select is(has_column_privilege('nech_tenant','public.adapter_deliveries','frozen_email_body','SELECT'),false,
  'tenants cannot read frozen email payloads on adapter_deliveries');

select ok(pg_get_userbyid(p.proowner) = expected.owner_name and p.prosecdef = expected.definer
    and p.proconfig = array['search_path=""']
    and p.proacl::text = (select array_agg(format('%s=X/%s',r,expected.owner_name))::text from unnest(expected.roles) r),
    'exact owner, execution rights and search path for ' || expected.signature::text)
  from (values
    ('private.lock_channel_sync_actor(uuid,uuid)'::regprocedure,'nech_message_writer',true,'{nech_message_writer,nech_adapter_writer}'::text[]),
    ('private.can_decide_channel_sync(uuid,uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer}'::text[]),
    ('private.configure_channel_sync_in_tx(text,jsonb)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.channel_sync_post_flag()'::regprocedure,'nech_knowledge_writer',true,'{nech_knowledge_writer}'::text[]),
    ('private.enqueue_channel_syncs()'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer}'::text[]),
    ('private.list_channel_sync_deliveries_in_tx(jsonb)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.decide_channel_sync_delivery(uuid,boolean)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer}'::text[]),
    ('private.approve_channel_sync_delivery_in_tx(uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.reject_channel_sync_delivery_in_tx(uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.channel_sync_workspace(uuid)'::regprocedure,'nech_auth_helper',true,'{nech_auth_helper,nech_adapter_writer}'::text[]),
    ('private.channel_sync_envelope(uuid,text)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer}'::text[]),
    ('private.channel_sync_intake(uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.channel_sync_service(uuid,text)'::regprocedure,'nech_connection_writer',true,'{nech_connection_writer,nech_adapter_writer}'::text[]),
    ('private.apply_channel_sync_event(uuid,uuid,jsonb)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.due_channel_sync_deliveries()'::regprocedure,'nech_auth_helper',true,'{nech_auth_helper,nech_worker_runtime}'::text[]),
    ('private.lease_channel_sync_delivery(uuid,uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_worker_runtime}'::text[]),
    ('private.lock_channel_sync_message(uuid)'::regprocedure,'nech_message_writer',true,'{nech_message_writer,nech_adapter_writer}'::text[]),
    ('private.read_channel_sync_delivery(uuid,uuid,uuid)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_worker_runtime}'::text[]),
    ('private.finish_channel_sync_delivery(uuid,uuid,uuid,jsonb)'::regprocedure,'nech_adapter_writer',true,'{nech_adapter_writer,nech_worker_runtime}'::text[]),
    ('private.create_request_plan_in_tx(uuid,text,jsonb,boolean)'::regprocedure,'nech_request_writer',true,'{nech_request_writer,nech_tenant}'::text[]),
    ('private.request_dependency_state(uuid[])'::regprocedure,'nech_request_writer',true,'{nech_request_writer,nech_tenant}'::text[]),
    ('private.hold_requests_after_edit()'::regprocedure,'nech_request_writer',true,'{nech_request_writer}'::text[]),
    ('private.follow_on_reply()'::regprocedure, 'nech_message_writer', true, '{nech_message_writer}'::text[]),
    ('private.lock_scheduling_caller()'::regprocedure, 'nech_message_writer', false, '{nech_message_writer}'::text[]),
    ('private.check_scheduled_target(uuid,uuid,boolean,uuid[])'::regprocedure, 'nech_message_writer', false, '{nech_message_writer}'::text[]),
    ('private.schedule_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,timestamptz,timestamptz)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.cancel_scheduled_message_in_tx(uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.lock_scheduled_connection(uuid,uuid,uuid)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_message_writer}'::text[]),
    ('private.scheduled_pending_answer(uuid,text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_message_writer}'::text[]),
    ('private.process_scheduled_message_in_tx(uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_worker}'::text[]),
    ('private.sweep_due_scheduled_messages_in_tx(integer)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_worker}'::text[]),
    ('private.active_thread_snooze(public.thread_inbox_preferences)'::regprocedure, 'nech_message_writer', false, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.change_thread_preference_in_tx(uuid,text,timestamptz)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.change_thread_label_in_tx(uuid,text,text,text,boolean,boolean)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer}'::text[]),
    ('private.set_thread_label_in_tx(uuid,text,text,text,boolean)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.remove_thread_label_in_tx(uuid,text,text)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.guard_latest_message()'::regprocedure, 'nech_message_writer', true, '{nech_message_writer}'::text[]),
    ('private.change_message_reaction_in_tx(uuid,text,boolean)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.reaction_files_visible(uuid,uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.append_guarded_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,uuid,text,uuid[],uuid,uuid,text,uuid)'::regprocedure, 'nech_message_writer', false, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.claim_mcp_event_delivery_in_tx_v2(uuid, integer, boolean)'::regprocedure, 'nech_mcp_events_writer', true, '{nech_mcp_events_writer,nech_worker}'::text[]),
    ('private.commit_mcp_event_subscription_in_tx_v2(text, text, text[], text, text, uuid, text, text, text, text, text, bytea, bytea, bytea, boolean, text, text, bytea, bytea, bytea, timestamptz, timestamptz, timestamptz, uuid, boolean)'::regprocedure, 'nech_mcp_events_writer', true, '{nech_mcp_events_writer,nech_tenant}'::text[]),
    ('private.prepare_mcp_event_subscription_in_tx_v2(text, text, text, uuid, text[], uuid, boolean)'::regprocedure, 'nech_mcp_events_writer', true, '{nech_mcp_events_writer,nech_tenant}'::text[]),
    ('private.mcp_approval_event_target(uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_mcp_events_writer}'::text[]),
    ('private.mcp_knowledge_event_target(uuid, uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_mcp_events_writer}'::text[]),
    ('private.mcp_subscription_scopes(uuid, uuid, text[])'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer,nech_mcp_events_writer}'::text[]),
    ('private.mcp_event_scope(text)'::regprocedure, 'nech_mcp_events_writer', false, '{nech_mcp_events_writer}'::text[]),
    ('private.adapter_binding_is_active(uuid,uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_auth_helper}'::text[]),
    ('private.bind_adapter_email_in_tx(uuid,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.claim_adapter_delivery_in_tx(uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker}'::text[]),
    ('private.claim_adapter_replay_in_tx(uuid,uuid,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.complete_adapter_delivery_in_tx(uuid,bigint,text,text,integer,integer,timestamp with time zone,text,bigint)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker}'::text[]),
    ('private.consume_adapter_link_code(uuid,text,bigint,bigint,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.create_adapter_link_code_in_tx(uuid,text,integer)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.current_adapter_delivery_id()'::regprocedure, 'postgres', false, '{postgres,nech_tenant,nech_worker,nech_audit_reader,nech_auth_helper,nech_adapter_writer}'::text[]),
    ('private.current_auth_mode()'::regprocedure, 'postgres', false, '{postgres,nech_ticket_writer,nech_message_writer,nech_governance_writer,nech_tenant,nech_worker,nech_auth_helper,nech_adapter_writer,nech_knowledge_writer,nech_compliance_writer,nech_audit_reader,nech_mcp_events_writer,nech_oversight_reader,nech_connection_writer,nech_oauth_writer,nech_connect_writer,nech_delivery_writer,nech_memory_writer}'::text[]),
    ('private.expand_adapter_outbox_in_tx(uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker}'::text[]),
    ('private.freeze_adapter_email_payload_in_tx(uuid,bigint,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker}'::text[]),
    ('private.has_idempotent_message_in_tx(uuid,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.list_due_adapter_deliveries_for_worker(timestamptz,uuid,integer)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker_runtime}'::text[]),
    ('private.lookup_adapter_delivery_for_worker(uuid,uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_worker_runtime}'::text[]),
    ('private.lookup_adapter_intake(uuid,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.lookup_adapter_reply_target(uuid,uuid,bigint,text)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.read_adapter_credential_for_reseal(uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.reseal_adapter_credential_in_tx(uuid,text,text,bytea,bytea,bytea)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.resolve_adapter_sender(uuid,text,bigint)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_runtime}'::text[]),
    ('private.revoke_adapter_binding_in_tx(uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.set_adapter_credential_in_tx(uuid,text,uuid,text,bytea,bytea,bytea)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.set_adapter_in_tx(uuid,text,integer,jsonb)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.read_telegram_bot_in_tx(uuid)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.set_telegram_bot_in_tx(uuid,text,text,uuid,text,uuid,text,bytea,bytea,bytea,uuid,text,bytea,bytea,bytea)'::regprocedure, 'nech_adapter_writer', true, '{nech_adapter_writer,nech_tenant}'::text[]),
    ('private.lock_latest_adapter_secret(uuid,uuid,text)'::regprocedure, 'nech_adapter_writer', false, '{nech_adapter_writer}'::text[]),
    ('private.adapter_has_live_link(uuid,uuid)'::regprocedure, 'nech_adapter_writer', false, '{nech_adapter_writer}'::text[]),
    ('private.save_adapter_secret(uuid,uuid,text,integer,uuid,text,bytea,bytea,bytea,text)'::regprocedure, 'nech_adapter_writer', false, '{nech_adapter_writer}'::text[]),
    ('private.record_adapter_audit()'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer}'::text[]),
    ('private.current_approval_id()'::regprocedure, 'postgres', false, '{postgres,nech_tenant,nech_worker,nech_audit_reader,nech_auth_helper,nech_governance_writer}'::text[]),
    ('private.current_held_wake_id()'::regprocedure, 'postgres', false, '{postgres,nech_tenant,nech_worker,nech_audit_reader,nech_auth_helper,nech_delivery_writer}'::text[]),
    ('private.guard_message_update()'::regprocedure, 'postgres', false, '{postgres}'::text[]),
    ('private.participant_scopes()'::regprocedure, 'postgres', false, '{postgres,nech_oauth_writer,nech_connection_writer,nech_request_writer,nech_governance_writer,nech_billing_writer}'::text[]),
    ('private.contact_scopes()'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_audit_writer,nech_bootstrap_writer,nech_message_writer,nech_ticket_writer,nech_connection_writer,nech_delivery_writer,nech_oauth_writer,nech_request_writer,nech_artefact_writer,nech_handoff_writer,nech_knowledge_writer,nech_memory_writer,nech_connect_writer,nech_governance_writer}'::text[]),
    ('private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer,nech_tenant}'::text[]),
    ('private.guard_approval_update()'::regprocedure, 'postgres', false, '{postgres}'::text[]),
    ('private.approval_decisions_prevent_mutation()'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer}'::text[]),
    ('private.record_governance_audit()'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer}'::text[]),
    ('private.notify_realtime_governance_row()'::regprocedure, 'postgres', false, '{postgres}'::text[]),
    ('private.is_approval_in_member_window(uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer,nech_delivery_writer,nech_connect_writer,nech_tenant}'::text[]),
    ('private.is_approval_visible_to_principal(uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant,nech_compliance_writer}'::text[]),
    ('private.principal_can_read_message_approval(uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant,nech_message_writer,nech_request_writer}'::text[]),
    ('private.contact_scopes_allow_message(uuid, uuid, uuid, uuid, text[], text[])'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_connect_writer,nech_delivery_writer,nech_mcp_events_writer}'::text[]),
    ('private.contact_has_message_scopes(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer,nech_knowledge_writer}'::text[]),
    ('private.member_conversation_ids()'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_tenant}'::text[]),
    ('private.member_conversation_ids_without_window(text)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_tenant,nech_artefact_writer,nech_compliance_writer,nech_request_writer}'::text[]),
    ('private.is_message_in_member_window(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant,nech_request_writer,nech_artefact_writer,nech_handoff_writer,nech_knowledge_writer,nech_connect_writer,nech_governance_writer,nech_mcp_events_writer,nech_compliance_writer}'::text[]),
    ('private.files_of_guest(uuid, uuid, uuid)'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_artefact_writer}'::text[]),
    ('private.is_guest_of_chat(uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer}'::text[]),
    ('private.is_open_to_member(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer}'::text[]),
    ('private.is_file_in_member_window(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_governance_writer}'::text[]),
    ('private.is_version_in_member_window(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_handoff_writer,nech_message_writer}'::text[]),
    ('private.is_file_named_to_member(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_handoff_writer}'::text[]),
    ('private.is_version_visible_to_principal(uuid, uuid, uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant,nech_governance_writer}'::text[]),
    ('private.versions_shown_to_guest()'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.versions_of_held_text(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_artefact_writer}'::text[]),
    ('private.record_held_files_audit(uuid, uuid, text, uuid, jsonb)'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer,nech_artefact_writer}'::text[]),
    ('private.files_of_held_text(uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer}'::text[]),
    ('private.redact_files_of_handoff()'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer}'::text[]),
    ('private.empty_facts(uuid,uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer}'::text[]),
    ('private.empty_facts_of_redacted_sources(uuid,uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_memory_writer}'::text[]),
    ('private.find_facts_of_messages(uuid,uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_memory_writer}'::text[]),
    ('private.empty_changed_fact()'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer}'::text[]),
    ('private.leave_as_contact_in_tx(text)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer,nech_runtime}'::text[]),
    ('private.end_access_of_contact(uuid,uuid,uuid,uuid,text)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer}'::text[]),
    ('private.lock_chats_of_guest(uuid,uuid,uuid)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer}'::text[]),
    ('private.find_key_of_contact(text)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_connect_writer}'::text[]),
    ('private.end_questions_of_guest(uuid,uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_connect_writer}'::text[]),
    ('private.lost_its_asker(uuid,uuid,text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_text_after_question(uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.read_held_message_extras(uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.list_held_files_in_tx(uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.resolve_held_file_in_tx(uuid, uuid, integer, boolean)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.is_message_visible_to_principal(uuid, uuid, uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant,nech_auth_helper,nech_request_writer,nech_artefact_writer,nech_handoff_writer,nech_knowledge_writer,nech_governance_writer}'::text[]),
    ('private.contact_can_receive_wake(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer,nech_delivery_writer,nech_governance_writer}'::text[]),
    ('private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer,nech_delivery_writer,nech_adapter_writer,nech_mcp_events_writer}'::text[]),
    ('private.resolve_effective_policy(uuid, uuid, uuid, uuid[])'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer,nech_delivery_writer,nech_adapter_writer,nech_mcp_events_writer}'::text[]),
    ('private.in_quiet_window(integer, integer, timestamptz)'::regprocedure, 'nech_governance_writer', false, '{nech_governance_writer,nech_delivery_writer,nech_adapter_writer}'::text[]),
    ('private.message_wakes_participant(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_delivery_writer,nech_adapter_writer}'::text[]),
    ('private.consume_policy_bucket(uuid, text, uuid, uuid, integer, timestamptz)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer,nech_delivery_writer}'::text[]),
    ('private.enforce_send_policy(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, timestamptz)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_message_writer}'::text[]),
    ('private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid, text)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_request_writer,nech_handoff_writer,nech_knowledge_writer,nech_governance_writer,nech_adapter_writer}'::text[]),
    ('private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[])'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_request_writer}'::text[]),
    ('private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant,nech_knowledge_writer}'::text[]),
    ('private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[])'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.live_credential_in_tx(uuid, uuid)'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer,nech_auth_helper,nech_artefact_writer}'::text[]),
    ('private.upload_address_refusal(uuid, uuid, boolean, bigint, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer}'::text[]),
    ('private.app_upload_bytes_today(uuid, uuid)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_artefact_writer}'::text[]),
    ('private.upload_refusal(uuid, uuid, boolean, text, uuid, bigint, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer}'::text[]),
    ('private.start_app_upload_in_tx(text, text, uuid, text, text, text, text, bigint, integer, integer, integer, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.close_app_upload_in_tx(uuid, text)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.find_upload_address(text, integer)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_runtime}'::text[]),
    ('private.create_upload_address_in_tx(text, uuid, text, text, text, integer, integer, integer, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.take_upload_try_in_tx(uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.begin_upload_try_in_tx(uuid, uuid, bigint, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.finish_upload_in_tx(uuid, uuid, bigint, bigint, bigint)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.export_space_in_tx(uuid, bigint, bigint, bigint)'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer,nech_worker}'::text[]),
    ('private.upload_address_owners(uuid[])'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.read_upload_address(text, integer)'::regprocedure, 'nech_auth_helper', true, '{nech_auth_helper,nech_runtime}'::text[]),
    ('private.stored_bytes_of_all_workspaces()'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer}'::text[]),
    ('private.check_storage_limit_in_tx(bigint)'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer,nech_tenant,nech_worker}'::text[]),
    ('private.has_storage_for_in_tx(bigint, bigint)'::regprocedure, 'nech_billing_writer', true, '{nech_billing_writer,nech_tenant,nech_worker,nech_artefact_writer}'::text[]),
    ('private.artefact_ids_in_use(uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_tenant}'::text[]),
    ('private.list_ended_upload_addresses_in_tx(integer, uuid, integer)'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_worker}'::text[]),
    ('private.close_upload_address_in_tx(uuid, integer)'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_worker}'::text[]),
    ('private.record_artefact_picture_shape_in_tx(uuid, integer, integer)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_tenant}'::text[]),
    ('private.read_message_sender_harnesses_in_tx(uuid, uuid[])'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[])'::regprocedure, 'nech_request_writer', true, '{nech_request_writer,nech_tenant}'::text[]),
    ('private.lock_governance_principal(uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer}'::text[]),
    ('private.set_policy_in_tx(text, uuid, uuid, uuid, integer, jsonb)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.list_policies_in_tx(text, uuid, uuid, integer)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.get_effective_policy_in_tx(uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.wake_gate(uuid, uuid, boolean, jsonb, integer, timestamptz)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_mcp_events_writer}'::text[]),
    ('private.expand_outbox_in_tx(uuid)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_worker}'::text[]),
    ('private.load_delivery_payload_in_tx(uuid, bigint)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_worker}'::text[]),
    ('private.release_held_wake(uuid, boolean)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer}'::text[]),
    ('private.release_held_wake_in_tx(uuid)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_worker}'::text[]),
    ('private.release_held_wake_admin_in_tx(uuid, uuid)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_tenant}'::text[]),
    ('private.list_held_wakes_in_tx(uuid, uuid, integer)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_tenant}'::text[]),
    ('private.request_approval_in_tx(uuid, uuid, text, jsonb, text, text, text, text, uuid, text, uuid, uuid, integer)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.decide_approval_in_tx(uuid, text, text, text)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.consume_approval_in_tx(uuid, text, text, uuid, text, text)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.cancel_approval_in_tx(uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_tenant}'::text[]),
    ('private.expire_approval_in_tx(uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_worker}'::text[]),
    ('private.list_due_approvals_for_worker(timestamptz, uuid, integer)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_worker_runtime}'::text[]),
    ('private.lookup_approval_for_worker(uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_worker_runtime}'::text[]),
    ('private.list_due_held_wakes_for_worker(timestamptz, uuid, integer)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_worker_runtime}'::text[]),
    ('private.participant_side(uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.answer_audience(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.unpermitted_answer_audience(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.pending_answer_seen_key(uuid, text, boolean, uuid[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.publish_knowledge_answer_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, text, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.decide_pending_answer_in_tx(uuid, text, text, text, text, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.describe_pending_answer_sources(uuid, uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.pending_answer_blocker(uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.list_pending_answers_in_tx(integer)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.list_answer_permissions_in_tx(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.end_answer_permission_in_tx(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.end_pending_answer_with_question()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.end_pending_answers_of_agent()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.refuse_message_in_place_of_answer()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.notify_answer_waits()'::regprocedure, 'postgres', false, '{postgres}'::text[]),
    ('private.describe_artefact_versions(uuid[], uuid[])'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_knowledge_writer}'::text[]),
    ('private.record_pending_answer_audit()'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer}'::text[]),
    ('private.record_answer_permission_audit()'::regprocedure, 'nech_audit_writer', true, '{nech_audit_writer}'::text[]),
    ('private.guests_in_chat(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.remember_removed_mention()'::regprocedure, 'postgres', false, '{postgres}'::text[]),
    ('private.is_share_notice(uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.can_guest_read_place(uuid, uuid, uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_knowledge_writer}'::text[]),
    ('private.guests_who_read(uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.is_reader_permitted(uuid, uuid, text, uuid, boolean)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.message_audience(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.unpermitted_message_audience(uuid, uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_outsiders_of_message(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.text_of_message(jsonb)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer,nech_tenant,nech_oversight_reader}'::text[]),
    ('private.answer_or_replace_in_tx(uuid, text, text, text, jsonb, text[], timestamp with time zone, text, boolean)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.share_notices_in_thread(uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant,nech_oversight_reader}'::text[]),
    ('private.find_replaced_reply(uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.end_waiting_reply(uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.side_of(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.early_reply_at(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.has_refused_words(uuid, text[], uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.hash_words(text)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.hash_words_of_pending_answer()'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.words_of_card(text, jsonb, uuid, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.title_of_card(uuid, uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_knowledge_writer}'::text[]),
    ('private.consequences_of_card(uuid)'::regprocedure, 'nech_governance_writer', true, '{nech_governance_writer,nech_knowledge_writer}'::text[]),
    ('private.has_open_no(uuid, uuid, text, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.did_words_go_out(private.pending_answers, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.other_hashes_of(text, text, text[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.other_words_of(text, text, text[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.find_waiting_words(uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.is_text_about(private.pending_answers, uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.questions_that_hold(uuid, uuid, uuid[], uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.people_reached(uuid, uuid, uuid, bigint, uuid, uuid, uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_open_question(uuid, uuid, uuid, uuid, uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.last_word_of_talk(uuid, uuid, bigint, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.was_share_notice(uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_unpermitted_outsider(uuid, uuid, uuid, bigint, uuid, uuid, boolean, uuid[], text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_held_file(uuid, uuid, uuid[])'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.does_wait(private.pending_answers)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.was_replaced(uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.side_in_chat(uuid, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.text_of_kept_answer(uuid, uuid)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.is_decision_of(private.pending_answers, uuid[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.hashes_of(text[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.was_refused(uuid, uuid, text, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.came_as_reply(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.did_replace_reply(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.hash_message_text(jsonb)'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.append_or_hold_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant,nech_message_writer}'::text[]),
    ('private.end_due_pending_messages_for_worker(integer)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_worker_runtime}'::text[]),
    ('private.let_ais_answer_guest_in_tx(uuid)'::regprocedure, 'nech_connect_writer', true, '{nech_connect_writer,nech_tenant}'::text[]),
    ('private.permit_ais_for_new_guest()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.notify_pending_message()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.end_messages_below_removed_data()'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.find_inline_mentions(uuid, jsonb)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.pending_message_blocker(uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.list_pending_messages_with_blocks_in_tx(integer)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.clear_structured_message_copies()'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer}'::text[]),
    ('private.list_pending_messages_in_tx(integer)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.decide_pending_message_in_tx(uuid, text, text, text, text, text)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.list_held_texts_in_tx(integer)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_tenant}'::text[]),
    ('private.hash_message_content(jsonb, uuid[])'::regprocedure, 'nech_knowledge_writer', false, '{nech_knowledge_writer}'::text[]),
    ('private.lock_files_of_message_in_tx(uuid, uuid)'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_message_writer}'::text[]),
    ('private.find_file_fates(uuid, uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_message_writer}'::text[]),
    ('private.close_files_of_message_in_tx(uuid, uuid[], text, uuid[])'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer,nech_message_writer}'::text[]),
    ('private.delete_message_with_files_in_tx(uuid, uuid, boolean, uuid[])'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.preview_message_deletion_in_tx(uuid, uuid)'::regprocedure, 'nech_message_writer', true, '{nech_message_writer,nech_tenant}'::text[]),
    ('private.refuse_change_of_confirmed_fact()'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer}'::text[]),
    ('private.uploader_of_file(uuid)'::regprocedure, 'nech_artefact_writer', true, '{nech_artefact_writer,nech_knowledge_writer}'::text[]),
    ('private.save_kept_answer_in_tx(uuid, uuid, text, uuid, uuid, text, text, text[], jsonb, uuid[], boolean, timestamptz)'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer,nech_knowledge_writer}'::text[]),
    ('private.keep_answer_in_tx(uuid, uuid, text, jsonb, timestamptz)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer}'::text[]),
    ('private.confirm_fact_in_tx(uuid, integer, text)'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer,nech_tenant}'::text[]),
    ('private.find_similar_facts(uuid[], text[], integer)'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer,nech_tenant}'::text[]),
    ('private.lost_its_sources(uuid, uuid[])'::regprocedure, 'postgres', false, '{postgres,nech_memory_writer,nech_compliance_writer}'::text[]),
    ('private.sources_that_count(jsonb, uuid)'::regprocedure, 'nech_knowledge_writer', true, '{nech_knowledge_writer,nech_memory_writer}'::text[]),
    ('private.lock_sources_in_tx(uuid, jsonb)'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer,nech_tenant}'::text[]),
    ('private.move_sources_of_fact()'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer}'::text[]),
    ('private.lock_facts_on_messages(uuid[])'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer,nech_compliance_writer}'::text[]),
    ('private.end_facts_without_source()'::regprocedure, 'nech_memory_writer', true, '{nech_memory_writer}'::text[]),
    ('private.redact_facts_of_answer()'::regprocedure, 'nech_compliance_writer', true, '{nech_compliance_writer}'::text[]),
    ('private.lookup_held_wake_for_worker(uuid, uuid)'::regprocedure, 'nech_delivery_writer', true, '{nech_delivery_writer,nech_worker_runtime}'::text[])
  ) expected(signature,owner_name,definer,roles) join pg_proc p on p.oid = expected.signature;

select ok(not p.prosecdef and p.proconfig is null and p.provolatile = 's'
    and p.proacl::text = '{postgres=X/postgres,nech_tenant=X/postgres,nech_oversight_reader=X/postgres,nech_knowledge_writer=X/postgres}',
    'find_reply_to_question reads with the rights of the caller, and PostgreSQL can put it into a query')
  from pg_proc p where p.oid = 'private.find_reply_to_question(uuid, uuid, uuid, uuid, timestamptz)'::regprocedure;

select ok(not p.prosecdef and p.proconfig is null and p.provolatile = 's' and pg_get_userbyid(p.proowner) = 'postgres'
    and p.proacl::text = expected.rights,
    p.proname || ' reads with the rights of the caller, and PostgreSQL can put it into a query')
  from (values
    ('private.describe_facts(uuid[])'::regprocedure, '{postgres=X/postgres,nech_tenant=X/postgres}'),
    ('private.open_disagreement(uuid)'::regprocedure, '{postgres=X/postgres,nech_tenant=X/postgres}'),
    ('private.author_of_text(uuid)'::regprocedure, '{postgres=X/postgres,nech_tenant=X/postgres,nech_memory_writer=X/postgres}')
  ) expected(signature,rights) join pg_proc p on p.oid = expected.signature;

select ok(c.relrowsecurity and c.relforcerowsecurity and exists (select 1 from pg_policy p where p.polrelid = c.oid),
  'forced row security on ' || c.oid::regclass::text)
  from pg_class c where c.oid in ('public.policies'::regclass,'public.approvals'::regclass,'public.approval_decisions'::regclass,
    'public.adapters'::regclass,'public.adapter_bindings'::regclass,'public.adapter_deliveries'::regclass,
    'private.adapter_credentials'::regclass,'private.adapter_link_codes'::regclass,'private.adapter_replays'::regclass,
    'private.adapter_delivery_attempts'::regclass,'private.held_wakes'::regclass,'private.workflow_budgets'::regclass,'private.policy_buckets'::regclass);

select set_config('nech.workspace_id','10000000-0000-4000-8000-000000000001',true);
select set_config('nech.participant_id','20000000-0000-4000-8000-000000000001',true);
select set_config('nech.principal_kind','human',true);
select set_config('nech.user_id','30000000-0000-4000-8000-000000000001',true);
select set_config('nech.credential_id','',true);
select set_config('nech.connection_id','',true);
select set_config('nech.contact_id','',true);

set local role nech_governance_writer;
select is((select count(*)::integer from (select workspace_id from public.conversations limit 1 for share) locked),1,
  'the governance writer can lock a conversations row');
select throws_ok($$update public.conversations set updated_at=now()$$,'42501',null,'the governance writer cannot update conversations');
select is((select count(*)::integer from (select workspace_id from public.conversation_members limit 1 for share) locked),1,
  'the governance writer can lock a conversation_members row');
select throws_ok($$update public.conversation_members set updated_at=now()$$,'42501',null,'the governance writer cannot update conversation_members');
select is((select count(*)::integer from (select workspace_id from public.requests limit 1 for share) locked),1,
  'the governance writer can lock a requests row');
select throws_ok($$update public.requests set updated_at=now()$$,'42501',null,'the governance writer cannot update requests');
select is((select count(*)::integer from (select workspace_id from public.artefacts limit 1 for share) locked),1,
  'the governance writer can lock a artefacts row');
select throws_ok($$update public.artefacts set updated_at=now()$$,'42501',null,'the governance writer cannot update artefacts');
select is((select count(*)::integer from (select workspace_id from public.artefact_versions limit 1 for share) locked),1,
  'the governance writer can lock a artefact_versions row');
select throws_ok($$update public.artefact_versions set updated_at=now()$$,'42501',null,'the governance writer cannot update artefact_versions');
select is((select count(*)::integer from (select workspace_id from public.handoffs limit 1 for share) locked),1,
  'the governance writer can lock a handoffs row');
select throws_ok($$update public.handoffs set updated_at=now()$$,'42501',null,'the governance writer cannot update handoffs');
select is((select count(*)::integer from (select workspace_id from public.participants limit 1 for share) locked),1,
  'the governance writer can lock a participants row');
select throws_ok($$update public.participants set updated_at=now()$$,'42501',null,'the governance writer cannot update participants');
select is((select count(*)::integer from (select workspace_id from public.connections limit 1 for share) locked),1,
  'the governance writer can lock a connections row');
select throws_ok($$update public.connections set updated_at=now()$$,'42501',null,'the governance writer cannot update connections');
select is((select count(*)::integer from (select workspace_id from public.contacts limit 1 for share) locked),1,
  'the governance writer can lock a contacts row');
select throws_ok($$update public.contacts set updated_at=now()$$,'42501',null,'the governance writer cannot update contacts');
reset role;
set local role nech_delivery_writer;
select is((select count(*)::integer from (select id from public.connections limit 1 for share) locked),1,'delivery can lock connections');
select throws_ok($$update public.connections set updated_at=now()$$,'42501',null,'delivery cannot update connections');
reset role;

set local role nech_tenant;
select throws_ok($$select * from private.held_wakes$$,'42501',null,'tenants cannot read held wakes');
select throws_ok($$select * from private.workflow_budgets$$,'42501',null,'tenants cannot read budgets');
select throws_ok($$select * from private.policy_buckets$$,'42501',null,'tenants cannot read buckets');
select is((select outcome from private.set_policy_in_tx('workspace',null,null,null,0,'{"maxHopDepth":2}')),'ok','the owner sets a policy');
select is((select outcome from private.request_approval_in_tx('70000000-0000-4000-8000-00000000b151',
  '20000000-0000-4000-8000-00000000b151','publish','{}',repeat('a',64),'Review','Publish','b19-approval')),'ok','Alice requests approval');
select set_config('nech.participant_id','20000000-0000-4000-8000-00000000b151',true);
select set_config('nech.user_id','30000000-0000-4000-8000-00000000b151',true);
select is((select outcome from private.decide_approval_in_tx((select id from public.approvals),'approve',null,'b19-decision')),
  'ok','the required human decides');
select is((select count(*)::integer from public.policies),1,'members read their workspace policy');
select is((select count(*)::integer from public.approvals),1,'members read their approval');
select is((select count(*)::integer from public.approval_decisions),1,'members read their decision');
select set_config('nech.workspace_id','10000000-0000-4000-8000-000000000002',true);
select set_config('nech.participant_id','20000000-0000-4000-8000-000000000004',true);
select set_config('nech.user_id','30000000-0000-4000-8000-000000000002',true);
select is((select count(*)::integer from public.policies),0,'Bob cannot read another workspace policy');
select is((select count(*)::integer from public.approvals),0,'Bob cannot read another workspace approval');
select is((select count(*)::integer from public.approval_decisions),0,'Bob cannot read another workspace decision');
reset role;
select throws_ok($$update public.approval_decisions set note='forged'$$,'42501',null,'decisions reject changes');
select throws_ok($$delete from public.approval_decisions$$,'42501',null,'decisions reject deletes');
select throws_ok($$update public.approvals set action='forged'$$,'42501',null,'approval binding is immutable');

insert into private.workflow_budgets(workspace_id,correlation_key,automatic_count)
  values('10000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-00000000b190',1);
insert into private.policy_buckets(workspace_id,bucket,subject_id,conversation_key,tat)
  values('10000000-0000-4000-8000-000000000001','burst','90000000-0000-4000-8000-00000000b190',
    '70000000-0000-4000-8000-00000000b151',now());
insert into private.held_wakes(id,workspace_id,connection_id,conversation_id,latest_message_id,latest_sequence,
    held_count,hold_reason,first_held_at,last_held_at)
  select '90000000-0000-4000-8000-00000000b190',m.workspace_id,c.id,m.conversation_id,m.id,m.sequence,1,'paused',now(),now()
    from public.messages m join public.connections c on c.workspace_id=m.workspace_id
   where m.workspace_id='10000000-0000-4000-8000-000000000001' and m.kind='approval_request' limit 1;

set local role nech_governance_writer;
select is((select count(*)::int from private.workflow_budgets where correlation_key='90000000-0000-4000-8000-00000000b190'),0,
  'a writer cannot read a budget in another workspace');
select is((select count(*)::int from private.policy_buckets where subject_id='90000000-0000-4000-8000-00000000b190'),0,
  'a writer cannot read a bucket in another workspace');
reset role;
set local role nech_delivery_writer;
select is((select count(*)::int from private.held_wakes where id='90000000-0000-4000-8000-00000000b190'),0,
  'a writer cannot read a held wake in another workspace');
select set_config('nech.workspace_id','10000000-0000-4000-8000-000000000001',true);
select is((select count(*)::int from private.held_wakes where id='90000000-0000-4000-8000-00000000b190'),1,
  'a writer can read a held wake in its workspace');
reset role;
set local role nech_governance_writer;
select is((select count(*)::int from private.workflow_budgets where correlation_key='90000000-0000-4000-8000-00000000b190'),1,
  'a writer can read a budget in its workspace');
select is((select count(*)::int from private.policy_buckets where subject_id='90000000-0000-4000-8000-00000000b190'),1,
  'a writer can read a bucket in its workspace');
reset role;

select ok((select not rolcanlogin and not rolcreatedb and not rolcreaterole
  and not pg_has_role('nech_runtime',oid,'member') and not pg_has_role('nech_worker_runtime',oid,'member')
  from pg_roles where rolname='nech_billing_writer'),'billing writer has no login, creation rights or runtime membership');

select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid=name::regclass),name || ' forces RLS')
from unnest(array['public.billing_subscriptions','public.usage_limits','public.usage_counters','public.usage_storage',
  'private.billing_webhook_events','private.billing_retired_subscriptions']) name;

select ok(has_table_privilege('nech_tenant',name,'select'),name || ' allows tenant reads')
from unnest(array['public.billing_subscriptions','public.usage_limits','public.usage_counters','public.usage_storage']) name;

select ok(not has_table_privilege('nech_tenant',name,'insert,update,delete,truncate'),name || ' refuses tenant writes')
from unnest(array['public.billing_subscriptions','public.usage_limits','public.usage_counters','public.usage_storage']) name;

select ok(not has_table_privilege('nech_tenant',name,'select,insert,update,delete,truncate'),name || ' hides the ledger')
from unnest(array['private.billing_webhook_events','private.billing_retired_subscriptions']) name;

select is((select count(*)::int from pg_trigger where tgfoid='private.billing_guard_write()'::regprocedure and tgenabled='O'),36,'all billing guards are active');
select is((select count(*)::int from private.billing_plan_catalog()),4,'catalog contains beta and three paid plans');

select is((select has_function_privilege(actor,p.oid,'execute') from pg_proc p
  where p.pronamespace='private'::regnamespace and p.proname=fn),allowed,actor || ' access to ' || fn)
from (values
  ('nech_tenant','is_workspace_writable',false),
  ('nech_tenant','apply_billing_webhook_event_in_tx',false),
  ('nech_tenant','sweep_billing_subscriptions_in_tx',false),
  ('nech_tenant','reconcile_workspace_usage_counters',false),
  ('nech_tenant','revoke_agent_participant_in_tx',true),
  ('nech_runtime','apply_billing_webhook_event_in_tx',true),
  ('nech_worker','sweep_billing_subscriptions_in_tx',true),
  ('nech_worker','reconcile_workspace_usage_counters',true)
) grants(actor,fn,allowed);

insert into public.workspaces(id,slug,name) values ('90000000-0000-4000-8000-00000000b220','billing-beta','Billing');
set constraints public.workspaces_billing_provision immediate;
select is((select status from public.billing_subscriptions where workspace_id='90000000-0000-4000-8000-00000000b220'),'beta_active','fallback starts beta');
select is((select max_active_agents from public.usage_limits where workspace_id='90000000-0000-4000-8000-00000000b220'),10,'beta allows ten agents');
select is((select used_bytes from public.usage_storage where workspace_id='90000000-0000-4000-8000-00000000b220'),0::bigint,'storage starts empty');
select ok(private.is_workspace_writable('90000000-0000-4000-8000-00000000b220'),'beta allows writes');
update public.billing_subscriptions set plan='personal',status='trialing',trial_ends_at=now()-interval '1 second' where workspace_id='90000000-0000-4000-8000-00000000b220';
select ok(not private.is_workspace_writable('90000000-0000-4000-8000-00000000b220'),'trial expiry locks writes before sweep');
select is((select status from public.billing_subscriptions where workspace_id='90000000-0000-4000-8000-00000000b220'),'trialing','lazy expiry does not write');

select set_config('nech.workspace_id','10000000-0000-4000-8000-000000000001',true);
select set_config('nech.participant_id','20000000-0000-4000-8000-000000000001',true);
select set_config('nech.user_id','30000000-0000-4000-8000-000000000001',true);
select set_config('nech.principal_kind','human',true);
select set_config('nech.auth_mode','human-jwt',true);
set local role nech_tenant;
select is((select outcome from private.list_audit_events_in_tx(null,null,null,null,null,null,null,null,null,1)), 'ok', '[control:b23-audit-read-sql] owner reads audit history');
select is((select outcome from private.list_audit_events_in_tx(null,null,null,null,null,null,null,null,null,201)), 'invalid_input', 'audit limit has an upper bound');
select is((select outcome from private.get_audit_event_in_tx(null)), 'invalid_input', 'audit lookup requires an id');
select is((select outcome from private.get_audit_event_in_tx(gen_random_uuid())), 'not_found', 'audit lookup hides absent events');
select is((select outcome from private.get_audit_event_in_tx((select audit_event_id from private.list_audit_events_in_tx(null,null,null,null,null,null,null,null,null,1)))), 'ok', 'audit lookup accepts the listed event');
select is((select outcome from private.list_audit_events_in_tx(null,null,null,null,null,null,null,now(),null,1)), 'invalid_input', 'audit cursor requires both fields');
select set_config('nech.auth_mode','adapter',true);
select is((select outcome from private.get_audit_event_in_tx(gen_random_uuid())), 'forbidden', 'adapter cannot read an audit event');
select is((select outcome from private.list_audit_events_in_tx(null,null,null,null,null,null,null,null,null,1)), 'forbidden', 'adapter cannot list audit events');
select ok((not has_table_privilege(current_user,'public.audit_events','select')), 'tenant cannot select the audit table');
select set_config('nech.auth_mode','human-jwt',true);
select is((select outcome from private.get_compliance_settings_in_tx()), 'ok', 'owner reads effective retention');
select is((select outcome from private.update_retention_settings_in_tx(0,30,90,365)), 'out_of_bounds', 'zero blob window is refused');
select is((select outcome from private.update_retention_settings_in_tx(30,30,90,365)), 'updated', 'valid retention settings persist');
reset role;
update public.billing_subscriptions set plan='team',status='active' where workspace_id=private.current_workspace_id();
set local role nech_tenant;
select * from private.update_retention_settings_in_tx(1,1,365,2555);
reset role;
update public.billing_subscriptions set plan='personal' where workspace_id=private.current_workspace_id();
select is((select array[revoked_blob_retention_days,deleted_message_retention_days,ai_usage_retention_days,audit_retention_days]
  from private.get_compliance_settings_in_tx()),array[7,7,90,365],'personal plan clamps all four team settings');
select set_config('pgtap.b23_request_message',(select id::text from public.messages where request_id=current_setting('pgtap.b11_req_id')::uuid order by id limit 1),true);
select set_config('pgtap.b23_handoff_message',(select origin_message_id::text from public.handoffs where id=current_setting('pgtap.b13_hf_id')::uuid),true);
set local role nech_tenant;
select is((select outcome from private.redact_correlated_message_in_tx(null,'other')), 'invalid_input', 'redaction requires an id');
select is((select outcome from private.redact_correlated_message_in_tx(gen_random_uuid(),'other')), 'not_found', 'redaction hides absent messages');
select is((select outcome from private.redact_correlated_message_in_tx(current_setting('pgtap.b23_request_message')::uuid,'bad')), 'invalid_input', 'redaction checks the reason');
select is((select outcome from private.redact_correlated_message_in_tx(current_setting('pgtap.b23_request_message')::uuid,'personal_data')), 'redacted', '[control:b23-redaction-scrub] owner redacts a request');
select is((select outcome from private.redact_correlated_message_in_tx(current_setting('pgtap.b23_request_message')::uuid,'other')), 'already_redacted', 'redaction repeats without another event');
reset role;
select ok((select count(*)>1 and bool_and(redacted_at is not null and blocks->0->>'type'='redacted') from public.messages where request_id=current_setting('pgtap.b11_req_id')::uuid), 'redaction scrubs every sibling message');
select ok((select bool_and(search_vector=''::tsvector and cardinality(search_vector_overflow)=0) from public.messages where request_id=current_setting('pgtap.b11_req_id')::uuid), 'redaction clears the sibling search index');
select ok((select title='[redacted]' and body='[redacted]' and input='{}' from public.requests where id=current_setting('pgtap.b11_req_id')::uuid), 'redaction scrubs request content');
select ok((select bool_and(text='[redacted]' and data='{}') from public.request_responses where request_id=current_setting('pgtap.b11_req_id')::uuid), 'redaction scrubs response content');
select ok((select bool_and(note is null) from public.request_transitions where request_id=current_setting('pgtap.b11_req_id')::uuid), 'redaction clears transition notes');
select is((select count(*)::int from public.audit_events where event_type='message.correlated_redacted' and entity_id=current_setting('pgtap.b23_request_message')::uuid), 1, 'redaction records one audit event');
select is((select outcome from private.redact_correlated_message_in_tx(current_setting('pgtap.b23_handoff_message')::uuid,'confidential')), 'redacted', 'handoff redaction succeeds');
select ok((select title='[redacted]' and objective='[redacted]' from public.handoffs where id=current_setting('pgtap.b13_hf_id')::uuid), 'handoff text is scrubbed');
select ok((select count(*)>0 and bool_and(a.revoked_at is not null) from public.handoff_exports x join public.artefacts a on x.artefact_id=a.id where x.handoff_id=current_setting('pgtap.b13_hf_id')::uuid), 'redaction leaves no live handoff archive');
select set_config('nech.compliance_op','redact',true);
select throws_ok($$update public.handoff_items set note='forged' where handoff_id=current_setting('pgtap.b13_hf_id')::uuid$$,'42501',null,'a session setting cannot open the scrub guard');
select is((select outcome from private.mark_retained_blob_purged_in_tx(current_setting('pgtap.b12_ver_id')::uuid)), 'not_claimed', 'unclaimed clean storage stays intact');
select is((select outcome from private.claim_retained_blob_purge_in_tx(current_setting('pgtap.b12_ver_id')::uuid)), 'not_due', 'recent clean revocation stays intact');
update public.artefact_versions set revoked_at=now()-interval '31 days', revoked_by_participant_id=private.current_participant_id(), revoke_reason='retention test' where id=current_setting('pgtap.b12_ver_id')::uuid;
select is((select outcome from private.claim_retained_blob_purge_in_tx(current_setting('pgtap.b12_ver_id')::uuid)), 'claimed', 'old revoked storage gets a durable claim');
select is((select outcome from private.mark_retained_blob_purged_in_tx(current_setting('pgtap.b12_ver_id')::uuid)), 'marked', 'claimed storage gets a deletion time');
select is((select outcome from private.mark_retained_blob_purged_in_tx(current_setting('pgtap.b12_ver_id')::uuid)), 'already_deleted', 'storage purge repeats without a second mark');
update public.messages set deleted_at=now()-interval '31 days' where id=(select id from public.messages where workspace_id=private.current_workspace_id() and deleted_at is not null order by id limit 1);
select is((select outcome from private.purge_deleted_message_metadata_in_tx(private.current_workspace_id(),100)), 'purged', 'old deleted message metadata is purged');
select ok((exists(select 1 from public.messages where workspace_id=private.current_workspace_id() and metadata_purged_at is not null and idempotency_key='purged:'||id)), 'purged metadata has a stable key');
select is((select outcome from private.purge_deleted_message_metadata_in_tx(private.current_workspace_id(),100)), 'idle', 'metadata purge repeats without changes');
insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,
  fallback_used,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash,created_at)
values(private.current_workspace_id(),private.current_participant_id(),'memory.extract_candidates','memory.extract_candidates',1,repeat('a',64),
  'fixture','fixture','ok',false,0,'{}',repeat('d',64),repeat('e',64),now()-interval '91 days');
select is((select purged_rows from private.purge_ai_usage_events_in_tx(private.current_workspace_id(),100)),1,'usage purge removes the old receipt');
select is((select outcome from private.create_workspace_export_in_tx('b23-export')), 'created', 'owner creates a workspace export');
select is((select outcome from private.create_workspace_export_in_tx('b23-export')), 'replayed', 'export creation replays');
select is((select outcome from private.create_workspace_export_in_tx('b23-second')), 'busy', 'only one export can run');
select set_config('pgtap.b23_export',(select export_id::text from private.list_workspace_exports_in_tx(null,1)),true);
select is((select outcome from private.resolve_workspace_export_download_in_tx(current_setting('pgtap.b23_export')::uuid)), 'not_ready', 'pending export has no download');
update public.participants set role='admin' where id=private.current_participant_id();
select is(array[
  (select outcome from private.create_workspace_export_in_tx('b23-export')),
  (select outcome from private.list_workspace_exports_in_tx(null,1)),
  (select outcome from private.resolve_workspace_export_download_in_tx(current_setting('pgtap.b23_export')::uuid))
], array['forbidden','forbidden','forbidden'], '[control:export-owner-only] an admin gets no export, also not the own one from before');
update public.participants set role='owner' where id=private.current_participant_id();
select is((select outcome from private.fail_workspace_export_in_tx(current_setting('pgtap.b23_export')::uuid,null,'internal_error')), 'stale', 'null token cannot fail an export');
select is((select outcome from private.complete_workspace_export_in_tx(current_setting('pgtap.b23_export')::uuid,null,22,repeat('a',64),repeat('b',64),0,false)), 'stale', 'null token cannot publish an export');
select is((select private.export_redact('{"token":"hidden","name":"retained"}')), '{"name":"retained"}'::jsonb, 'export removes secret fields');
update public.workspace_exports set status='exporting',attempt=1,lease_token=1,lease_expires_at=now()+interval '1 hour'
where id=current_setting('pgtap.b23_export')::uuid;
select count(*) from private.create_memory_in_tx('personal',null,'fact','active','B23 requester memory',null,null,'{}','{}','[]',null,'b23-private');
select ok((select count(*) filter(where row_json->>'title'='B23 requester memory')=1
  and bool_and(row_json->>'owner_participant_id'=private.current_participant_id()::text)
  from private.read_workspace_export_rows_in_tx(current_setting('pgtap.b23_export')::uuid,1,'memory_records',null,500)
  where row_json->>'scope'='personal'),'export includes only the requester personal memory');
select is((select outcome from private.finalize_workspace_deletion_in_tx(private.current_workspace_id())), 'not_scheduled', 'unscheduled workspace survives finalization');
select is((select outcome from private.request_workspace_deletion_in_tx()), 'scheduled', 'owner schedules workspace deletion');
select is((select outcome from private.request_workspace_deletion_in_tx()), 'already_scheduled', 'deletion scheduling replays');
select ok((not private.is_workspace_writable(private.current_workspace_id())), 'deletion grace locks writes');
select is((select outcome from private.mark_workspace_storage_purged_in_tx(private.current_workspace_id())), 'not_due', 'storage mark waits for grace');
select is((select outcome from private.cancel_workspace_deletion_in_tx()), 'canceled', 'owner cancels during grace');
select is((select outcome from private.request_workspace_deletion_in_tx()), 'scheduled', 'owner schedules deletion again');
update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=private.current_workspace_id();
select is((select outcome from private.cancel_workspace_deletion_in_tx()), 'too_late', 'late cancellation leaves deletion scheduled');
select is((select outcome from private.mark_workspace_storage_purged_in_tx(private.current_workspace_id())), 'busy', 'storage mark waits for active workspace exports');
select is((select outcome from private.finalize_workspace_deletion_in_tx(private.current_workspace_id())), 'busy', 'row deletion waits for active workspace exports');
select is((select outcome from private.complete_workspace_export_in_tx(current_setting('pgtap.b23_export')::uuid,1,22,repeat('a',64),repeat('b',64),0,false)), 'stale', 'due deletion fences late workspace export completion');
select is((select outcome from private.finalize_workspace_deletion_in_tx(private.current_workspace_id())), 'storage_pending', 'row deletion waits for storage');
select is((select outcome from private.mark_workspace_storage_purged_in_tx(private.current_workspace_id())), 'marked', 'worker marks storage after grace');
select set_config('nech.compliance_op','finalize',true);
select throws_ok($$delete from public.audit_events where workspace_id=private.current_workspace_id()$$,'42501','audit_events is append-only','a session setting cannot permit audit deletion');
select is(
  (select rolcanlogin from pg_roles where rolname = 'nech_mcp_events_writer'),
  false,
  'nech_mcp_events_writer cannot log in directly'
);
select ok(
  not pg_has_role('nech_runtime', 'nech_mcp_events_writer', 'member')
  and not pg_has_role('nech_worker_runtime', 'nech_mcp_events_writer', 'member'),
  'runtime login roles are not members of nech_mcp_events_writer'
);
select is(
  (select array_agg(pg_get_userbyid(a.grantee) order by pg_get_userbyid(a.grantee))::text[]
     from pg_proc p cross join lateral aclexplode(p.proacl) a
    where p.oid = 'private.subscription_access_continues(uuid, uuid)'::regprocedure and a.privilege_type = 'EXECUTE'),
  array['nech_billing_writer', 'nech_mcp_events_writer'],
  '[control:event-access-sql-private] only the event writer asks if an access continues'
);
select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_connection_writer'
      and table_schema in ('public', 'private')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
  ),
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_connection_writer'
      and (table_schema, table_name) in (
        ('public', 'participants'),
        ('public', 'connections'),
        ('private', 'credentials'),
        ('private', 'connection_secrets')
      )
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE')
  ),
  'nech_connection_writer write privileges stay pinned to its 4 tables'
);
select set_config('nech.auth_mode', 'adapter', true);
select is(
  (select outcome from private.prepare_mcp_event_subscription_in_tx('sub_' || repeat('a', 32), 'human:' || private.current_participant_id()::text, 'message.mentioned', null, array['messages:read'])),
  'forbidden',
  'adapter auth mode cannot subscribe to MCP Events'
);
select set_config('nech.auth_mode', 'supabase-jwt', true);
select is(
  (select outcome from private.prepare_mcp_event_subscription_in_tx('sub_' || repeat('a', 32), 'human:' || private.current_participant_id()::text, 'message.mentioned', null, array['messages:read'])),
  'workspace_read_only',
  'deletion-scheduled workspace rejects MCP Event subscribe'
);
insert into private.mcp_event_subscriptions (
  id, workspace_id, owner_key, owner_participant_id, principal_kind,
  connection_id, contact_id, bound_scopes, payload_mode, event_name,
  conversation_id, canonical_arguments_json, callback_url, callback_host,
  generation, secret_sha256, secret_key_id, secret_iv, secret_ciphertext, secret_auth_tag,
  expires_at, refresh_before
) values (
  'sub_' || repeat('b', 32), private.current_workspace_id(), 'human:' || private.current_participant_id()::text,
  private.current_participant_id(), 'human', null, null, array['messages:read'], 'full', 'message.mentioned',
  null, '{}', 'https://hooks.openai.com/mcp-events', 'hooks.openai.com',
  1, repeat('1', 64), 'k1', decode(repeat('01', 12), 'hex'), decode(repeat('02', 32), 'hex'), decode(repeat('03', 16), 'hex'),
  now() + interval '1 hour', now() + interval '50 minutes'
);
select is(
  (select outcome from private.unsubscribe_mcp_event_in_tx('sub_' || repeat('b', 32), 'human:' || private.current_participant_id()::text)),
  'ok',
  'deletion-scheduled workspace still allows MCP Event unsubscribe'
);
insert into private.mcp_event_deliveries (
  event_id, workspace_id, outbox_event_id, subscription_id, subscription_generation,
  conversation_id, message_id, event_name, expires_at
)
select
  'evt_' || gen_random_uuid()::text, oe.workspace_id, oe.id, 'sub_' || repeat('b', 32), 1,
  oe.conversation_id, oe.message_id, 'message.mentioned', now() + interval '1 hour'
from public.outbox_events oe
where oe.workspace_id = private.current_workspace_id()
limit 1;
select is((select outcome from private.finalize_workspace_deletion_in_tx(private.current_workspace_id())), 'finalized', 'worker finalizes a populated workspace');
select is(
  (select count(*)::integer from private.mcp_event_subscriptions where workspace_id = private.current_workspace_id()),
  0,
  'workspace deletion removes private.mcp_event_subscriptions rows'
);
select is(
  (select count(*)::integer from private.mcp_event_deliveries where workspace_id = private.current_workspace_id()),
  0,
  'workspace deletion removes private.mcp_event_deliveries rows'
);
set local role nech_tenant;
select throws_ok(
  $$select * from private.mcp_event_subscriptions$$,
  '42501',
  null,
  'direct read of private.mcp_event_subscriptions is denied for nech_tenant'
);
select throws_ok(
  $$select * from private.mcp_event_deliveries$$, '42501', null, 'nech_tenant cannot read private.mcp_event_deliveries'
);
select throws_ok(
  $$select private.subscription_access_continues('10000000-0000-4000-8000-000000000001', gen_random_uuid())$$,
  '42501', null, '[control:event-access-sql-private] a tenant session cannot ask if an access continues'
);
reset role;

select is(
  (select not rolcanlogin and not rolsuper and not rolbypassrls and not rolinherit and not pg_has_role('nech_runtime', oid, 'member') and not pg_has_role('nech_worker_runtime', oid, 'member') from pg_roles where rolname = 'nech_oversight_reader'),
  true,
  '[control:b02-sql-role] nech_oversight_reader has no login, bypass, inherit, or runtime membership'
);
select is(
  (select count(*)::integer from information_schema.role_table_grants where grantee = 'nech_oversight_reader' and (table_schema, table_name) in (('public', 'audit_events'), ('private', 'credentials'), ('private', 'connection_secrets'), ('private', 'oauth_refresh_tokens'), ('private', 'oauth_authorization_codes'))),
  0,
  'nech_oversight_reader holds zero grants on audit_events or secret tables'
);
select is(
  (select count(*)::integer from pg_proc p where p.pronamespace = 'private'::regnamespace and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_oversight_reader' and p.proacl::text = '{nech_oversight_reader=X/nech_oversight_reader,nech_tenant=X/nech_oversight_reader}'),
  9,
  'all 9 oversight SECURITY DEFINER functions grant execute exclusively to nech_tenant'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-00000000b021', 'pgtap-b02-a', 'B02 Workspace A'),
  ('10000000-0000-4000-8000-00000000b022', 'pgtap-b02-b', 'B02 Workspace B');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', 'human', 'owner', '30000000-0000-4000-8000-00000000b021', 'B02 Owner'),
  ('20000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', 'human', 'member', '30000000-0000-4000-8000-00000000b022', 'B02 Member'),
  ('20000000-0000-4000-8000-00000000b023', '10000000-0000-4000-8000-00000000b021', 'agent', 'member', null, 'B02 Owned Agent'),
  ('20000000-0000-4000-8000-00000000b024', '10000000-0000-4000-8000-00000000b021', 'agent', 'member', null, 'B02 Peer Agent'),
  ('20000000-0000-4000-8000-00000000b025', '10000000-0000-4000-8000-00000000b022', 'human', 'owner', '30000000-0000-4000-8000-00000000b025', 'B02 Foreign Owner');
insert into public.participants (id, workspace_id, kind, role, user_id, display_name, revoked_at) values
  ('20000000-0000-4000-8000-00000000b026', '10000000-0000-4000-8000-00000000b021', 'human', 'member', '30000000-0000-4000-8000-00000000b026', 'B02 Revoked Human', now());

update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-00000000b022'
 where id = '20000000-0000-4000-8000-00000000b023';

select throws_ok(
  $$update public.participants set owner_participant_id = '20000000-0000-4000-8000-00000000b024' where id = '20000000-0000-4000-8000-00000000b023'$$,
  '23514',
  null,
  '[control:b02-owner-fk] rejects non-human owner_participant_id via trigger'
);
select throws_ok(
  $$update public.participants set owner_participant_id = '20000000-0000-4000-8000-00000000b025' where id = '20000000-0000-4000-8000-00000000b023'$$,
  '23514',
  null,
  'rejects cross-workspace owner_participant_id'
);
select throws_ok(
  $$update public.participants set owner_participant_id = '20000000-0000-4000-8000-00000000b026' where id = '20000000-0000-4000-8000-00000000b023'$$,
  '23514',
  null,
  'rejects revoked human owner_participant_id via trigger'
);
select throws_ok(
  $$delete from public.participants where id = '20000000-0000-4000-8000-00000000b022'$$,
  '23503',
  null,
  'ON DELETE NO ACTION blocks single-row delete of a referenced human owner'
);

insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
  ('70000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', 'dm', '20000000-0000-4000-8000-00000000b023:20000000-0000-4000-8000-00000000b024'),
  ('70000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b022', 'public_channel', null),
  ('70000000-0000-4000-8000-00000000b023', '10000000-0000-4000-8000-00000000b021', 'public_channel', null);

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b023', 'member'),
  ('10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b024', 'member'),
  ('10000000-0000-4000-8000-00000000b022', '70000000-0000-4000-8000-00000000b022', '20000000-0000-4000-8000-00000000b025', 'owner'),
  ('10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b023', '20000000-0000-4000-8000-00000000b021', 'owner'),
  ('10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b023', '20000000-0000-4000-8000-00000000b022', 'member');

insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow, deleted_at, deleted_by_participant_id) values
  ('80000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b023', 1, 'b02-m1', repeat('a', 64), '[{"type":"text","text":"agent dm live oversight message"}]'::jsonb, to_tsvector('english', 'agent dm live oversight message'), '{}'::tsvector[], null, null),
  ('80000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b023', 2, 'b02-m2', repeat('b', 64), '[]'::jsonb, ''::tsvector, '{}'::tsvector[], now(), '20000000-0000-4000-8000-00000000b023');

insert into public.message_revisions (id, workspace_id, conversation_id, message_id, revision_number, previous_blocks, edited_by_participant_id) values
  ('81000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '80000000-0000-4000-8000-00000000b022', 1, '[{"type":"text","text":"deleted secret"}]'::jsonb, '20000000-0000-4000-8000-00000000b023');

insert into public.memory_records (id, workspace_id, scope, conversation_id, owner_participant_id, anchor_id, kind, status, title, summary, body, confirmed_by_participant_id, confirmed_at) values
  ('82000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', 'personal', null, '20000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b021', 'fact', 'active', 'Owner private note', 'Private', 'Do not leak', null, null),
  ('82000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', 'conversation', '70000000-0000-4000-8000-00000000b021', null, '70000000-0000-4000-8000-00000000b021', 'decision', 'active', 'Shared agent decision', 'Visible', 'In conv', '20000000-0000-4000-8000-00000000b023', now());

insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number, restricted_to_participant_id) values
  ('83000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b023', 'Restricted file', 1, '20000000-0000-4000-8000-00000000b021'),
  ('83000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b023', '20000000-0000-4000-8000-00000000b021', 'Owner-only member channel file', 1, '20000000-0000-4000-8000-00000000b021');

insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash) values
  ('84000000-0000-4000-8000-00000000b021', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b021', '83000000-0000-4000-8000-00000000b021', 1, '20000000-0000-4000-8000-00000000b023', 'secret.txt', 'text/plain', 'text/plain', 10, repeat('c', 64), 'artefacts', '10000000-0000-4000-8000-00000000b021/83000000-0000-4000-8000-00000000b021/84000000-0000-4000-8000-00000000b021', 'clean', now(), 'b02-av1', repeat('d', 64)),
  ('84000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b023', '83000000-0000-4000-8000-00000000b022', 1, '20000000-0000-4000-8000-00000000b021', 'member-hidden.txt', 'text/plain', 'text/plain', 10, repeat('e', 64), 'artefacts', '10000000-0000-4000-8000-00000000b021/83000000-0000-4000-8000-00000000b022/84000000-0000-4000-8000-00000000b022', 'clean', now(), 'b02-av2', repeat('f', 64));

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000b021', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b024', true);
insert into public.approvals (id, workspace_id, conversation_id, requester_participant_id, required_approver_participant_id, action, parameters, parameters_sha256, artefact_version_id, artefact_sha256, reason, consequences, status, expires_at, create_idempotency_key, create_payload_hash) values
  ('85000000-0000-4000-8000-00000000b022', '10000000-0000-4000-8000-00000000b021', '70000000-0000-4000-8000-00000000b023', '20000000-0000-4000-8000-00000000b024', '20000000-0000-4000-8000-00000000b021', 'export.restricted', '{}'::jsonb, repeat('a', 64), '84000000-0000-4000-8000-00000000b022', repeat('e', 64), 'Restricted export', 'Sends file', 'pending', now() + interval '1 hour', 'b02-app-res', repeat('b', 64));

insert into public.connections (id, workspace_id, participant_id, transport, provider, created_by_participant_id) values
  ('86000000-0000-4000-8000-00000000b024', '10000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b024', 'mcp', 'chatgpt', '20000000-0000-4000-8000-00000000b021');
insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values
  ('86100000-0000-4000-8000-00000000b024', 'B02 Peer Client', array['https://peer-client.example.com/cb'], array['messages:read']);
insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hint, token_hash, oauth_resource, scopes) values
  ('87000000-0000-4000-8000-00000000b024', '10000000-0000-4000-8000-00000000b021', '20000000-0000-4000-8000-00000000b024', '86000000-0000-4000-8000-00000000b024', 'machine', 'nech_mcp_', 'b024', repeat('7', 64), 'https://api.nech.ai/mcp', array['messages:read']);
insert into private.oauth_refresh_tokens (id, token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, expires_at) values
  ('88000000-0000-4000-8000-00000000b024', repeat('8', 64), '89000000-0000-4000-8000-00000000b024', '86100000-0000-4000-8000-00000000b024', '10000000-0000-4000-8000-00000000b021', '86000000-0000-4000-8000-00000000b024', '87000000-0000-4000-8000-00000000b024', 'https://api.nech.ai/mcp', array['messages:read'], now() + interval '7 days');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000b021', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b022', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
select set_config('nech.scopes', 'messages:read,artefacts:read', true);
set local role nech_tenant;

select is(
  (select count(*)::integer from public.messages where conversation_id = '70000000-0000-4000-8000-00000000b021'),
  0,
  '[control:b02-rls-isolation] nech_tenant stays strictly member-scoped for owned agent DM'
);
select throws_ok(
  $$select * from private.oversight_read_receipts$$,
  '42501',
  null,
  'nech_tenant cannot read private.oversight_read_receipts directly'
);
select is(
  (select outcome from private.oversight_get_conversation_in_tx('70000000-0000-4000-8000-00000000b021')),
  'ok',
  'active human JWT agent owner reads non-member owned agent DM via nech_oversight_reader'
);
select is(
  current_setting('nech.principal_kind', true),
  'human',
  '[control:ov-kind-and-tx] oversight_get_conversation_in_tx restores nech.principal_kind after success'
);
select is(
  (select outcome from private.oversight_get_conversation_in_tx('70000000-0000-4000-8000-00000000b022')),
  'conversation_unavailable',
  '[control:ov-cross-ws] cross-workspace oversight probe returns opaque conversation_unavailable'
);
select is(
  current_setting('nech.principal_kind', true),
  'human',
  'oversight_get_conversation_in_tx restores nech.principal_kind after opaque 404'
);
select is(
  (select outcome from private.oversight_list_revisions_in_tx('70000000-0000-4000-8000-00000000b021', '80000000-0000-4000-8000-00000000b022')),
  'message_unavailable',
  '[control:ov-deleted-rows] oversight_list_revisions_in_tx excludes soft-deleted message revisions'
);
select is(
  (select pg_catalog.jsonb_array_length(payload -> 'memories') from private.oversight_list_entities_in_tx('70000000-0000-4000-8000-00000000b021', 50)),
  1,
  'oversight_list_entities_in_tx excludes other participants personal memory records'
);
select is(
  (select (payload -> 'artefacts' -> 0 ->> 'restricted') || ':' || (payload -> 'artefacts' -> 0 ->> 'canDownload') from private.oversight_list_entities_in_tx('70000000-0000-4000-8000-00000000b021', 50)),
  'true:false',
  'oversight_list_entities_in_tx marks restricted artefacts and disables download for non-target viewer'
);
select is(
  (select outcome from private.resolve_oversight_artefact_download_in_tx('83000000-0000-4000-8000-00000000b021', null)),
  'forbidden_restricted',
  'resolve_oversight_artefact_download_in_tx returns forbidden_restricted for restricted artefact'
);
select is(
  (select pg_catalog.jsonb_array_length(payload -> 'artefacts') from private.oversight_list_entities_in_tx('70000000-0000-4000-8000-00000000b023', 50)),
  0,
  'member-scoped oversight_list_entities_in_tx hides another participants restricted artefacts'
);
select is(
  (select pg_catalog.jsonb_array_length(payload -> 'approvals') from private.oversight_list_entities_in_tx('70000000-0000-4000-8000-00000000b023', 50)),
  0,
  'member-scoped oversight_list_entities_in_tx hides approvals referencing another participants restricted artefacts'
);
select is(
  (select outcome from private.resolve_oversight_artefact_download_in_tx('83000000-0000-4000-8000-00000000b022', null)),
  'artefact_unavailable',
  'member-scoped resolve_oversight_artefact_download_in_tx returns opaque artefact_unavailable on another participants restricted artefact'
);
select is(
  (select pg_catalog.cardinality(visible_approval_ids) from private.verify_oversight_realtime_access_in_tx('{}'::uuid[], array['85000000-0000-4000-8000-00000000b022']::uuid[])),
  0,
  'verify_oversight_realtime_access_in_tx hides member-only restricted-artefact approvals'
);
select is(
  (select outcome from private.oversight_search_messages_in_tx('canary_secret_query_9917', null, null, null, 20)),
  'ok',
  'oversight_search_messages_in_tx executes for owned agent conversations'
);
select is(
  (select outcome || ':' || owner_participant_id::text from private.create_connection_in_tx(null, 'Member MCP Bot', 'agent', 'mcp', 'chatgpt', null, null, 'full')),
  'ok:20000000-0000-4000-8000-00000000b022',
  '[control:b02-member-mcp] active member creates owned agent mcp connection with owner_participant_id set'
);
select is(
  (select outcome from private.create_connection_in_tx(null, 'Member Service', 'service', 'mcp', 'chatgpt', null, null, 'full')),
  'forbidden',
  'member cannot create service connection'
);
select is(
  (select outcome || ':' || owner_participant_id::text from private.create_connection_in_tx(null, 'Member Webhook', 'agent', 'webhook', 'chatgpt', 'https://example.com/hook', 'example.com', 'full')),
  'ok:20000000-0000-4000-8000-00000000b022',
  'active member creates owned agent webhook connection with owner_participant_id set'
);
select is(
  (select outcome from private.create_connection_in_tx('20000000-0000-4000-8000-00000000b024', null, null, 'webhook', 'chatgpt', 'https://example.com/hook', 'example.com', 'full')),
  'forbidden',
  'member cannot create webhook connection for another humans agent'
);
select is(
  (select outcome from private.revoke_oauth_family_for_credential_in_tx('87000000-0000-4000-8000-00000000b024', null)),
  'forbidden',
  'member calling revoke_oauth_family_for_credential_in_tx on unowned OAuth credential receives forbidden'
);
select is(
  (select count(*)::integer from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and classid = 9091),
  0,
  'unauthorized member revoke_oauth_family_for_credential_in_tx acquires zero 9091 advisory locks'
);

select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'New nickname', 0)),
  'ok', 'agent owner can rename'
);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b024', 'New nickname', 0)),
  'forbidden', 'member cannot rename a peer'
);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b025', 'New nickname', 0)),
  'participant_unavailable', 'foreign participant stays hidden'
);
select is(
  (select outcome || ':' || description || ':' || array_to_string(knowledge_domains, ',') from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b023', ' A sentence. ', array['mail', 'calendar', 'mail'], 1)),
  'ok:A sentence.:calendar,mail', 'agent owner can describe the own agent'
);
select is(
  (select outcome from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b024', 'A sentence.', array['mail'], 0)),
  'forbidden', 'member cannot describe a peer agent'
);
select is(
  (select outcome from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b025', 'A sentence.', array['mail'], 0)),
  'participant_unavailable', 'foreign participant stays hidden from describe'
);
select set_config('nech.auth_mode', 'adapter', true);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'New nickname', 1)),
  'forbidden', 'adapter cannot rename'
);
select set_config('nech.auth_mode', 'supabase-jwt', true);
select set_config('nech.principal_kind', 'machine', true);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'New nickname', 1)),
  'forbidden', 'machine cannot rename'
);
select is(
  (select outcome from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'A sentence.', array['mail'], 2)),
  'forbidden', 'machine cannot describe'
);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.principal_kind', 'external-contact', true);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'New nickname', 1)),
  'forbidden', 'external-contact cannot rename'
);
select is(
  (select outcome from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'A sentence.', array['mail'], 2)),
  'forbidden', 'external-contact cannot describe'
);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b026', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b026', true);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b023', 'New nickname', 1)),
  'forbidden', 'revoked actor cannot rename'
);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000b021', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000b021', true);
select is(
  (select outcome from private.rename_agent_in_tx('20000000-0000-4000-8000-00000000b024', 'New nickname', 0)),
  'ok', 'workspace administrator can rename a peer'
);
select is(
  (select outcome from private.describe_agent_in_tx('20000000-0000-4000-8000-00000000b024', 'A sentence.', array['mail'], 1)),
  'ok', 'workspace administrator can describe a peer agent'
);
select is(
  (select outcome from private.oversight_get_conversation_in_tx('70000000-0000-4000-8000-00000000b021')),
  'conversation_unavailable',
  'non-owner workspace owner receives opaque conversation_unavailable on another members agent DM'
);
select is(
  (select outcome from private.oversight_search_messages_in_tx('x', null, null, '20000000-0000-4000-8000-00000000b023', 20)),
  'conversation_unavailable',
  'non-owner agentParticipantId search probe returns opaque conversation_unavailable'
);
select is(
  (select outcome from private.oversight_search_messages_in_tx('x', null, null, '20000000-0000-4000-8000-00000000b025', 20)),
  'conversation_unavailable',
  'foreign-workspace agentParticipantId search probe returns opaque conversation_unavailable'
);
select is(
  (select outcome from private.oversight_list_conversations_in_tx(null, '20000000-0000-4000-8000-00000000b023', false, null, null, 50)),
  'conversation_unavailable',
  'non-owner agentParticipantId listConversations probe returns opaque conversation_unavailable'
);
select is(
  (select outcome || ':' || pg_catalog.jsonb_array_length(payload -> 'hits')::text from private.oversight_search_messages_in_tx('oversight', null, null, null, 20)),
  'ok:0',
  'caller with zero owned agents sees zero hits on workspace oversight search'
);
select is(
  (select outcome || ':' || coalesce(owner_participant_id::text, 'null') from private.admin_update_participant_profile_in_tx('20000000-0000-4000-8000-00000000b023', false, null, false, null, false, null, false, null, null, true, '20000000-0000-4000-8000-00000000b021')),
  'ok:20000000-0000-4000-8000-00000000b021',
  'admin transfers agent ownership through admin_update_participant_profile_in_tx'
);
select is(
  (select outcome from private.oversight_get_conversation_in_tx('70000000-0000-4000-8000-00000000b021')),
  'ok',
  'new agent owner immediately reads agent DM after ownership transfer'
);

reset role;

select is(
  (select count(*)::integer from public.audit_events where workspace_id = '10000000-0000-4000-8000-00000000b021' and event_type = 'participant.owner_updated' and entity_id = '20000000-0000-4000-8000-00000000b023'),
  1,
  'owner transfer trigger logs participant.owner_updated without audit_events grant on knowledge writer'
);
select is(
  (select count(*)::integer from public.audit_events where workspace_id = '10000000-0000-4000-8000-00000000b021' and event_type = 'oversight.conversation_viewed' and actor_participant_id = '20000000-0000-4000-8000-00000000b022'),
  1,
  'multiple non-member oversight reads inside 15 minutes deduplicate to 1 oversight.conversation_viewed event'
);
select is(
  (select count(*)::integer from public.audit_events where workspace_id = '10000000-0000-4000-8000-00000000b021' and event_type = 'oversight.search_executed' and metadata::text like '%canary_secret_query_9917%'),
  0,
  'oversight.search_executed stores zero canary query text in audit metadata'
);
select is(
  (select count(*)::integer from public.audit_events where workspace_id = '10000000-0000-4000-8000-00000000b021' and event_type = 'oversight.search_executed'),
  1,
  'owned-agent oversight search writes exactly 1 oversight.search_executed event'
);
select is(
  (select count(*)::integer from public.audit_events where workspace_id = '10000000-0000-4000-8000-00000000b021' and event_type = 'oversight.search_executed' and actor_participant_id = '20000000-0000-4000-8000-00000000b021'),
  0,
  'non-owner search probes and zero-owned-agent searches write zero oversight.search_executed events'
);
select is(
  (select count(*)::integer from private.oversight_read_receipts where workspace_id = '10000000-0000-4000-8000-00000000b021' and conversation_id = '70000000-0000-4000-8000-00000000b022'),
  0,
  'cross-workspace probe writes zero oversight_read_receipts'
);

savepoint b02_mobile_agents_controls;

select is(
  (select p.proacl::text from pg_proc p
    where p.oid = 'private.enroll_owned_agent_channels_in_tx(uuid,boolean,uuid[])'::regprocedure
      and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_connect_writer'),
  '{nech_connect_writer=X/nech_connect_writer,nech_tenant=X/nech_connect_writer}',
  '[control:b02-sql-isolation] enroll_owned_agent_channels_in_tx is owned by nech_connect_writer with execute for nech_tenant only'
);
select is(
  (select p.proacl::text from pg_proc p
    where p.oid = 'private.can_member_access_credential_target(uuid,uuid,uuid)'::regprocedure
      and p.prosecdef and pg_get_userbyid(p.proowner) = 'nech_connection_writer'),
  '{nech_connection_writer=X/nech_connection_writer,nech_oauth_writer=X/nech_connection_writer}',
  'can_member_access_credential_target is owned by nech_connection_writer with execute for nech_oauth_writer only'
);
set local role nech_tenant;
select throws_ok(
  $$select private.can_member_access_credential_target(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())$$,
  '42501',
  null,
  'nech_tenant cannot execute can_member_access_credential_target'
);
reset role;
select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_connection_writer'
      and (table_schema, table_name) not in (
        ('public', 'participants'),
        ('public', 'connections'),
        ('private', 'credentials'),
        ('private', 'connection_secrets')
      )
  ),
  0,
  'Migration 22 preserves nech_connection_writer 4-table pin'
);
select is(
  (
    select count(*)::integer
    from information_schema.role_table_grants
    where grantee = 'nech_delivery_writer'
      and (table_schema, table_name) not in (
        ('public', 'outbox_events'),
        ('public', 'deliveries'),
        ('private', 'delivery_attempts'),
        ('private', 'held_wakes'),
        ('public', 'connections'),
        ('public', 'participants'),
        ('public', 'conversation_members'),
        ('public', 'messages'),
        ('public', 'message_mentions'),
        ('public', 'conversations'),
        ('public', 'channels')
      )
  ),
  0,
  'Migration 22 preserves nech_delivery_writer 11-table pin'
);
select is(
  has_table_privilege('nech_oversight_reader', 'public.connections', 'SELECT')
  or has_column_privilege('nech_oversight_reader', 'public.connections', 'destination_url', 'SELECT'),
  false,
  '[control:b02-oversight-privacy] nech_oversight_reader lacks table-wide SELECT and destination_url SELECT on public.connections'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-00000000c021', 'pgtap-m22-a', 'M22 Workspace A');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', 'human', 'owner', '30000000-0000-4000-8000-00000000c021', 'M22 Owner'),
  ('20000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', 'human', 'member', '30000000-0000-4000-8000-00000000c022', 'M22 Member'),
  ('20000000-0000-4000-8000-00000000c023', '10000000-0000-4000-8000-00000000c021', 'agent', 'member', null, 'M22 Owned Agent'),
  ('20000000-0000-4000-8000-00000000c024', '10000000-0000-4000-8000-00000000c021', 'agent', 'member', null, 'M22 Foreign Agent');

update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-00000000c022'
 where id = '20000000-0000-4000-8000-00000000c023';
update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-00000000c021'
 where id = '20000000-0000-4000-8000-00000000c024';

insert into public.conversations (id, workspace_id, kind, dm_pair_key, archived_at) values
  ('70000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', 'public_channel', null, null),
  ('70000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', 'public_channel', null, null),
  ('70000000-0000-4000-8000-00000000c023', '10000000-0000-4000-8000-00000000c021', 'private_channel', null, null),
  ('70000000-0000-4000-8000-00000000c024', '10000000-0000-4000-8000-00000000c021', 'private_channel', null, null),
  ('70000000-0000-4000-8000-00000000c025', '10000000-0000-4000-8000-00000000c021', 'public_channel', null, now()),
  ('70000000-0000-4000-8000-00000000c026', '10000000-0000-4000-8000-00000000c021', 'dm', '20000000-0000-4000-8000-00000000c022:20000000-0000-4000-8000-00000000c023', null),
  ('70000000-0000-4000-8000-00000000c027', '10000000-0000-4000-8000-00000000c021', 'dm', '20000000-0000-4000-8000-00000000c023:20000000-0000-4000-8000-00000000c024', null);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', 'general', 'General'),
  ('70000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', 'engineering', 'Engineering'),
  ('70000000-0000-4000-8000-00000000c023', '10000000-0000-4000-8000-00000000c021', 'member-priv', 'Member Private'),
  ('70000000-0000-4000-8000-00000000c024', '10000000-0000-4000-8000-00000000c021', 'owner-priv', 'Owner Private'),
  ('70000000-0000-4000-8000-00000000c025', '10000000-0000-4000-8000-00000000c021', 'old-room', 'Archived');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c021', 'owner'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c022', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c022', '20000000-0000-4000-8000-00000000c021', 'owner'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c022', '20000000-0000-4000-8000-00000000c022', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c023', '20000000-0000-4000-8000-00000000c022', 'owner'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c024', '20000000-0000-4000-8000-00000000c021', 'owner'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c025', '20000000-0000-4000-8000-00000000c022', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c026', '20000000-0000-4000-8000-00000000c022', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c026', '20000000-0000-4000-8000-00000000c023', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '20000000-0000-4000-8000-00000000c023', 'member'),
  ('10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '20000000-0000-4000-8000-00000000c024', 'member');

insert into public.connections (id, workspace_id, participant_id, transport, provider, status, destination_url, delivery_payload_mode, created_at, revoked_at) values
  ('40000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c023', 'webhook', 'claude', 'active', 'https://secret-member.example.test/hook', 'full', now() - interval '2 hours', null),
  ('40000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c023', 'mcp', 'claude-code', 'active', 'https://mcp-pointer.example.test/hook', 'pointer', now() - interval '1 hour', null),
  ('40000000-0000-4000-8000-00000000c023', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c023', 'rest', 'codex', 'revoked', null, 'full', now() - interval '10 minutes', now() - interval '5 minutes'),
  ('40000000-0000-4000-8000-00000000c024', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c024', 'webhook', 'muse', 'active', 'https://foreign.example.test/hook', 'full', now() - interval '1 hour', null);

insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow, thread_root_message_id) values
  ('80000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '20000000-0000-4000-8000-00000000c023', 1, 'm22-m1', repeat('1', 64), '[{"type":"text","text":"agent root"}]'::jsonb, to_tsvector('english', 'agent root'), '{}'::tsvector[], null),
  ('80000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '20000000-0000-4000-8000-00000000c021', 2, 'm22-m2', repeat('2', 64), '[{"type":"text","text":"human reply"}]'::jsonb, to_tsvector('english', 'human reply'), '{}'::tsvector[], '80000000-0000-4000-8000-00000000c021');

insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status) values
  ('90000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '80000000-0000-4000-8000-00000000c021', 'message.appended', 'pending');

insert into public.deliveries (id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, status, attempt, next_attempt_at, expires_at, last_failure_code, dead_letter_reason) values
  ('95000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '90000000-0000-4000-8000-00000000c021', '80000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c023', '40000000-0000-4000-8000-00000000c021', 'dead_letter', 1, now(), now() + interval '24 hours', 'TARGET_REVOKED', 'TARGET_REVOKED'),
  ('95000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', '90000000-0000-4000-8000-00000000c021', '80000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c024', '40000000-0000-4000-8000-00000000c024', 'sent', 1, now(), now() + interval '24 hours', null, null);

insert into private.held_wakes (id, workspace_id, connection_id, conversation_id, latest_message_id, latest_sequence, held_count, hold_reason, first_held_at, last_held_at) values
  ('96000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '40000000-0000-4000-8000-00000000c021', '70000000-0000-4000-8000-00000000c027', '80000000-0000-4000-8000-00000000c021', 1, 1, 'paused', now(), now()),
  ('96000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', '40000000-0000-4000-8000-00000000c024', '70000000-0000-4000-8000-00000000c027', '80000000-0000-4000-8000-00000000c021', 1, 1, 'paused', now(), now());

insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values
  ('86100000-0000-4000-8000-00000000c021', 'M22 Cursor Client', array['cursor://anysphere.cursor-mcp/oauth/callback'], array['messages:read']);
insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, usage, token_prefix, token_hint, token_hash, oauth_resource, scopes) values
  ('87000000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c024', '40000000-0000-4000-8000-00000000c024', 'machine', 'bearer', 'nech_pat_', 'fpat', repeat('9', 64), null, array['messages:read']),
  ('87000000-0000-4000-8000-00000000c022', '10000000-0000-4000-8000-00000000c021', '20000000-0000-4000-8000-00000000c023', '40000000-0000-4000-8000-00000000c022', 'machine', 'bearer', 'nech_mcp_', 'omcp', repeat('a', 64), 'https://api.nech.ai/mcp', array['messages:read']);
insert into private.oauth_refresh_tokens (id, token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, expires_at) values
  ('88000000-0000-4000-8000-00000000c022', repeat('b', 64), '89000000-0000-4000-8000-00000000c022', '86100000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '40000000-0000-4000-8000-00000000c022', '87000000-0000-4000-8000-00000000c022', 'https://api.nech.ai/mcp', array['messages:read'], now() + interval '7 days');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000c021', true);
select set_config('nech.principal_kind', 'oversight-reader', true);
select throws_ok(
  $$do $inner$ begin execute 'set local role nech_oversight_reader'; perform destination_url from public.connections; end $inner$;$$,
  '42501',
  null,
  'nech_oversight_reader direct SELECT on destination_url fails with 42501'
);
set local role nech_oversight_reader;
select set_config(
  'pgtap.m22_oversight_conn_count',
  (select count(*)::text from public.connections where workspace_id = '10000000-0000-4000-8000-00000000c021'),
  true
);
reset role;
select is(
  current_setting('pgtap.m22_oversight_conn_count')::integer,
  4,
  'nech_oversight_reader reads non-secret connection columns under oversight-reader context'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000c021', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c022', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;

select is(
  (select (payload -> 'messages' -> 0 ->> 'senderKind') || ':' || coalesce(payload -> 'messages' -> 0 ->> 'senderPrimaryProvider', 'null')
     from private.oversight_list_messages_in_tx('70000000-0000-4000-8000-00000000c027', null, 10)),
  'agent:claude-code',
  'oversight_list_messages_in_tx projects senderKind and newest active senderPrimaryProvider'
);
select is(
  (select (payload -> 'root' ->> 'senderKind') || ':' || coalesce(payload -> 'root' ->> 'senderPrimaryProvider', 'null')
       || '|' || (payload -> 'replies' -> 0 ->> 'senderKind') || ':' || coalesce(payload -> 'replies' -> 0 ->> 'senderPrimaryProvider', 'null')
     from private.oversight_list_thread_in_tx('70000000-0000-4000-8000-00000000c027', '80000000-0000-4000-8000-00000000c021', null, 10)),
  'agent:claude-code|human:null',
  'oversight_list_thread_in_tx projects senderKind and senderPrimaryProvider on root and null for human reply'
);

select is(
  (select outcome from private.create_connection_in_tx(null, 'Member REST Bot', 'agent', 'rest', 'codex', null, null, 'full')),
  'ok',
  'active JWT member creates owned agent REST connection'
);
select is(
  (select outcome from private.create_connection_in_tx(null, 'Member A2A Bot', 'agent', 'a2a', 'muse', 'https://a2a.example.test/agent', 'a2a.example.test', 'pointer')),
  'ok',
  'active JWT member creates owned agent A2A connection with destination and pointer mode'
);
select is(
  (select outcome from private.update_connection_destination_in_tx('40000000-0000-4000-8000-00000000c021', 'https://updated.example.test/hook', 'updated.example.test')),
  'ok',
  'active JWT member updates destination on owned webhook agent'
);
select is(
  (select outcome from private.set_connection_payload_mode_in_tx('40000000-0000-4000-8000-00000000c021', 'pointer')),
  'updated',
  'active JWT member updates delivery payload mode on owned webhook agent'
);
select set_config(
  'pgtap.m22_owned_pat',
  (select credential_id::text from private.issue_credential_in_tx('40000000-0000-4000-8000-00000000c021', repeat('c', 64), 'm22p', array['messages:read', 'messages:send'], null) where outcome = 'ok'),
  true
);
select is(
  current_setting('pgtap.m22_owned_pat', true) is not null and length(current_setting('pgtap.m22_owned_pat', true)) = 36,
  true,
  'active JWT member issues nech_pat_ credential on owned webhook agent'
);
select set_config(
  'pgtap.m22_rotated_pat',
  (select new_credential_id::text from private.rotate_credential_in_tx(current_setting('pgtap.m22_owned_pat')::uuid, repeat('d', 64), 'm22r', 300) where outcome = 'ok'),
  true
);
select is(
  current_setting('pgtap.m22_rotated_pat', true) is not null and length(current_setting('pgtap.m22_rotated_pat', true)) = 36,
  true,
  'active JWT member rotates nech_pat_ credential on owned webhook agent'
);
select is(
  (select outcome from private.set_connection_secret_in_tx('40000000-0000-4000-8000-00000000c021', 'outbound_sign', '55000000-0000-4000-8000-00000000c021', 'k1', decode('000102030405060708090a0b', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), decode('000102030405060708090a0b0c0d0e0f', 'hex'), 0, null)),
  'ok',
  'active JWT member sets outbound signing secret on owned webhook agent'
);
select is(
  (select active_outbound_secret_count from private.get_workspace_connection('40000000-0000-4000-8000-00000000c021')),
  1,
  'member reads real active_outbound_secret_count on owned agent connection'
);
select is(
  (select count(*)::integer from private.list_connection_signing_secrets('40000000-0000-4000-8000-00000000c021')),
  1,
  'member lists signing secret metadata on owned agent connection'
);
select is(
  (select count(*)::integer from private.list_connection_credentials('40000000-0000-4000-8000-00000000c021') where token_prefix = 'nech_pat_'),
  2,
  'member lists nech_pat_ credentials on owned webhook agent'
);
select is(
  (select outcome from private.revoke_connection_secret_in_tx('55000000-0000-4000-8000-00000000c021')),
  'ok',
  'active JWT member revokes signing secret on owned agent'
);

select set_config('nech.auth_mode', 'adapter', true);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx('20000000-0000-4000-8000-00000000c023', true, '{}'::uuid[])),
  'forbidden',
  'adapter auth_mode is rejected on enroll_owned_agent_channels_in_tx'
);
select is(
  (select outcome from private.update_connection_destination_in_tx('40000000-0000-4000-8000-00000000c021', null, null)),
  'forbidden',
  'adapter auth_mode is rejected on update_connection_destination_in_tx'
);
select is(
  (select outcome from private.issue_credential_in_tx('40000000-0000-4000-8000-00000000c021', repeat('e', 64), 'adpt', array['messages:read'], null)),
  'forbidden',
  'adapter auth_mode is rejected on issue_credential_in_tx'
);
select is(
  (select outcome from private.list_deliveries_in_tx(null, '40000000-0000-4000-8000-00000000c021', null, 10)),
  'forbidden',
  'adapter auth_mode is rejected on list_deliveries_in_tx'
);
select is(
  (select outcome from private.list_held_wakes_in_tx('40000000-0000-4000-8000-00000000c021', null, 10)),
  'forbidden',
  'adapter auth_mode is rejected on list_held_wakes_in_tx'
);
select set_config('nech.auth_mode', 'supabase-jwt', true);

select is(
  (select outcome || ':' || pg_catalog.cardinality(enrolled_channel_ids)::text
     from private.enroll_owned_agent_channels_in_tx(
       '20000000-0000-4000-8000-00000000c023',
       true,
       array['70000000-0000-4000-8000-00000000c022', '70000000-0000-4000-8000-00000000c023']::uuid[]
     )),
  'ok:3',
  'enroll_owned_agent_channels_in_tx enrolls owned agent into #general, member public channel, and owned private channel'
);
select is(
  (select outcome || ':' || pg_catalog.cardinality(enrolled_channel_ids)::text
     from private.enroll_owned_agent_channels_in_tx(
       '20000000-0000-4000-8000-00000000c023',
       true,
       array['70000000-0000-4000-8000-00000000c022']::uuid[]
     )),
  'ok:0',
  'enroll_owned_agent_channels_in_tx treats already-active memberships as no-ops'
);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c024']::uuid[]
  )),
  'channel_not_found',
  'enroll_owned_agent_channels_in_tx conceals unjoined private channel as channel_not_found'
);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c027']::uuid[]
  )),
  'channel_not_found',
  'enroll_owned_agent_channels_in_tx conceals foreign DM as channel_not_found'
);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c021', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c021', true);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c024',
    false,
    array['70000000-0000-4000-8000-00000000c023']::uuid[]
  )),
  'channel_not_found',
  'workspace owner cannot enroll agent into another human private channel'
);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c022', true);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c025']::uuid[]
  )),
  'channel_archived',
  'enroll_owned_agent_channels_in_tx rejects archived channel'
);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c026']::uuid[]
  )),
  'not_a_channel',
  'enroll_owned_agent_channels_in_tx rejects DM conversation'
);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array(select gen_random_uuid() from generate_series(1, 26))
  )),
  'invalid_input',
  'enroll_owned_agent_channels_in_tx rejects more than 25 channel IDs'
);

reset role;
update public.conversation_members
   set revoked_at = now(),
       removal_reason = 'admin_removed'
 where workspace_id = '10000000-0000-4000-8000-00000000c021'
   and conversation_id = '70000000-0000-4000-8000-00000000c022'
   and participant_id = '20000000-0000-4000-8000-00000000c023';
set local role nech_tenant;

select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c022']::uuid[]
  )),
  'admin_removed',
  'enroll_owned_agent_channels_in_tx denies admin_removed re-entry for non-manager member'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c021', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c021', true);
select is(
  (select outcome from private.enroll_owned_agent_channels_in_tx(
    '20000000-0000-4000-8000-00000000c023',
    false,
    array['70000000-0000-4000-8000-00000000c022']::uuid[]
  )),
  'ok',
  'workspace owner reinstates admin_removed agent via enroll_owned_agent_channels_in_tx'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c022', true);

select is(
  (select outcome from private.revoke_oauth_family_for_credential_in_tx('87000000-0000-4000-8000-00000000c021', null)),
  'forbidden',
  'dual-gate revoke_oauth_family_for_credential_in_tx returns forbidden on foreign nech_pat_'
);
select is(
  (select count(*)::integer from pg_locks where pid = pg_backend_pid() and locktype = 'advisory' and classid = 9091),
  0,
  'foreign nech_pat_ probe acquires zero 9091 advisory locks'
);
select is(
  (select outcome from private.revoke_oauth_family_for_credential_in_tx(current_setting('pgtap.m22_rotated_pat')::uuid, null)),
  'not_oauth',
  'dual-gate revoke_oauth_family_for_credential_in_tx returns not_oauth on owned nech_pat_'
);
select is(
  (select outcome from private.revoke_credential_in_tx(current_setting('pgtap.m22_rotated_pat')::uuid, 'rotated cleanup')),
  'ok',
  'member revokes owned nech_pat_ via revoke_credential_in_tx'
);
select is(
  (select outcome from private.revoke_oauth_family_for_credential_in_tx('87000000-0000-4000-8000-00000000c022', 'member revoke pointer mcp')),
  'revoked',
  'dual-gate revoke_oauth_family_for_credential_in_tx returns revoked on owned pointer-mode nech_mcp_'
);

select is(
  (select outcome from private.list_deliveries_in_tx(null, '40000000-0000-4000-8000-00000000c024', null, 10)),
  'forbidden',
  'list_deliveries_in_tx returns forbidden for member filtering by foreign connection_id'
);
select is(
  (select outcome from private.list_deliveries_in_tx(null, null, '95000000-0000-4000-8000-00000000c022', 10)),
  'not_found',
  'list_deliveries_in_tx returns not_found for member passing foreign p_before_id cursor'
);
select is(
  (select outcome from private.list_deliveries_in_tx(null, '40000000-0000-4000-8000-00000000c021', null, 10)),
  'ok',
  'list_deliveries_in_tx returns ok for member on owned agent connection'
);
select is(
  (select outcome from private.redrive_deliveries_in_tx('95000000-0000-4000-8000-00000000c022', null, null)),
  'forbidden',
  'redrive_deliveries_in_tx returns forbidden on foreign sent delivery before status check'
);
select is(
  (select outcome from private.redrive_deliveries_in_tx(null, '40000000-0000-4000-8000-00000000c024', 10)),
  'forbidden',
  'redrive_deliveries_in_tx returns forbidden on foreign batch connection_id'
);
select is(
  (select outcome from private.list_held_wakes_in_tx('40000000-0000-4000-8000-00000000c024', null, 10)),
  'forbidden',
  'list_held_wakes_in_tx returns forbidden on foreign connection_id'
);
select is(
  (select outcome from private.list_held_wakes_in_tx('40000000-0000-4000-8000-00000000c021', null, 10)),
  'ok',
  'list_held_wakes_in_tx returns ok on owned connection_id'
);
select is(
  (select outcome from private.release_held_wake_admin_in_tx('40000000-0000-4000-8000-00000000c024', '70000000-0000-4000-8000-00000000c027')),
  'forbidden',
  'release_held_wake_admin_in_tx returns forbidden on foreign connection_id'
);

reset role;
set local role nech_runtime;
select is(
  (select outcome from private.register_oauth_client('Cursor Native', array['cursor://anysphere.cursor-mcp/oauth/callback'], array['authorization_code', 'refresh_token'], array['code'], array['messages:read'])),
  'ok',
  'register_oauth_client accepts exact raw Cursor callback'
);
select is(
  (select outcome from private.register_oauth_client('Cursor Smuggled Query', array['cursor://anysphere.cursor-mcp/oauth/callback?x=1'], array['authorization_code'], array['code'], array['messages:read'])),
  'invalid_input',
  'register_oauth_client rejects Cursor callback with query string'
);
select is(
  (select outcome from private.register_oauth_client('Cursor Uppercase', array['CURSOR://anysphere.cursor-mcp/oauth/callback'], array['authorization_code'], array['code'], array['messages:read'])),
  'invalid_input',
  'register_oauth_client rejects uppercase Cursor callback scheme'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000c021', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000c022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000c022', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('f', 64),
    '86100000-0000-4000-8000-00000000c021',
    '40000000-0000-4000-8000-00000000c022',
    'cursor://anysphere.cursor-mcp/oauth/callback',
    'https://api.nech.ai/mcp',
    repeat('B', 43),
    array['messages:read']
  )),
  'ok',
  'issue_oauth_authorization_code_in_tx accepts exact Cursor callback on owned pointer MCP connection with destination_url'
);
select is(
  (select outcome from private.issue_oauth_authorization_code_in_tx(
    repeat('1', 64),
    '86100000-0000-4000-8000-00000000c021',
    '40000000-0000-4000-8000-00000000c021',
    'cursor://anysphere.cursor-mcp/oauth/callback',
    'https://api.nech.ai/mcp',
    repeat('B', 43),
    array['messages:read']
  )),
  'forbidden',
  'issue_oauth_authorization_code_in_tx keeps webhook connections non-OAuth for members'
);
reset role;

select throws_ok(
  $$insert into private.oauth_authorization_codes (code_hash, client_id, workspace_id, connection_id, approved_by_participant_id, redirect_uri, resource, code_challenge, code_challenge_method, scopes, expires_at)
    values (repeat('2', 64), '86100000-0000-4000-8000-00000000c021', '10000000-0000-4000-8000-00000000c021', '40000000-0000-4000-8000-00000000c022', '20000000-0000-4000-8000-00000000c022', 'cursor://anysphere.cursor-mcp/oauth/callback?a=1', 'https://api.nech.ai/mcp', repeat('B', 43), 'S256', array['messages:read'], now() + interval '60 seconds')$$,
  '23514',
  null,
  'oauth_authorization_codes_redirect_uri_check rejects smuggled Cursor callback query'
);

rollback to savepoint b02_mobile_agents_controls;

update public.workspaces
   set deletion_scheduled_at = date_trunc('second', now()) - interval '10 days',
       deletion_due_at = date_trunc('second', now()) - interval '3 days',
       deletion_requested_by_participant_id = '20000000-0000-4000-8000-00000000b021',
       deletion_storage_purged_at = now()
 where id = '10000000-0000-4000-8000-00000000b021';

set local role nech_worker;
select is(
  (select outcome from private.finalize_workspace_deletion_in_tx('10000000-0000-4000-8000-00000000b021')),
  'finalized',
  'finalize_workspace_deletion_in_tx deletes workspace containing owned agents and oversight_read_receipts'
);
reset role;

select is(
  (select cardinality(private.participant_scopes())),
  17,
  '[control:sl-sql-acl] participant_scopes includes invitations:write (17 scopes)'
);
select is(
  (select 'invitations:write' = any(private.participant_scopes())),
  true,
  '[control:sl-sql-acl] invitations:write is in participant_scopes'
);
select is(
  (select count(*)::integer from pg_proc p
     where p.oid in (
       'private.can_participant_manage_channel(uuid,uuid,uuid)'::regprocedure,
       'private.agent_can_manage_share_link(uuid,uuid,uuid,uuid)'::regprocedure,
       'private.prepare_invitation_in_tx(uuid,text,text[],text,uuid[],uuid,text,boolean,integer,integer,text)'::regprocedure,
       'private.create_invitation_in_tx(uuid,text,text[],text,uuid[],boolean,integer,integer,text,text,uuid)'::regprocedure
     )
       and p.prosecdef
       and pg_get_userbyid(p.proowner) = 'nech_connect_writer'
       and p.proacl::text = '{nech_connect_writer=X/nech_connect_writer,nech_tenant=X/nech_connect_writer}'),
  4,
  '[control:sl-sql-acl] four new share-link functions are owned by nech_connect_writer with execute for nech_tenant only'
);

insert into public.workspaces (id, slug, name)
values ('10000000-0000-4000-8000-00000000d029', 'share-links-ws', 'Share Links WS');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
values
  ('20000000-0000-4000-8000-00000000d021', '10000000-0000-4000-8000-00000000d029', 'human', 'owner', '30000000-0000-4000-8000-00000000d021', 'Admin Owner', 'sl-admin'),
  ('20000000-0000-4000-8000-00000000d022', '10000000-0000-4000-8000-00000000d029', 'human', 'member', '30000000-0000-4000-8000-00000000d022', 'Channel Owner', 'sl-member'),
  ('20000000-0000-4000-8000-00000000d023', '10000000-0000-4000-8000-00000000d029', 'human', 'member', '30000000-0000-4000-8000-00000000d023', 'Plain Member', 'sl-plain');

insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
values
  ('20000000-0000-4000-8000-00000000d024', '10000000-0000-4000-8000-00000000d029', 'agent', 'member', 'Owned Agent', 'sl-agent-a', '20000000-0000-4000-8000-00000000d022'),
  ('20000000-0000-4000-8000-00000000d025', '10000000-0000-4000-8000-00000000d029', 'agent', 'member', 'Other Agent', 'sl-agent-b', '20000000-0000-4000-8000-00000000d023');

insert into public.conversations (id, workspace_id, kind, last_sequence)
values
  ('70000000-0000-4000-8000-00000000d021', '10000000-0000-4000-8000-00000000d029', 'private_channel', 3),
  ('70000000-0000-4000-8000-00000000d022', '10000000-0000-4000-8000-00000000d029', 'public_channel', 1);

insert into public.channels (workspace_id, conversation_id, slug, name, purpose)
values
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', 'partner-thread', 'Partner Thread', 'External collaboration'),
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d022', 'general', 'General', 'General channel');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
values
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d022', 'owner', 'authorised', 0),
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d023', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d024', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d025', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d022', '20000000-0000-4000-8000-00000000d021', 'owner', 'authorised', 0);

insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, kind)
values
  ('80000000-0000-4000-8000-00000000d021', '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d022', 1, 'sl-root-1', repeat('1', 64), '[{"type":"text","text":"Old unrelated thread"}]'::jsonb, 'message'),
  ('80000000-0000-4000-8000-00000000d022', '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d022', 2, 'sl-root-2', repeat('2', 64), '[{"type":"text","text":"Pinned shared thread"}]'::jsonb, 'message'),
  ('80000000-0000-4000-8000-00000000d023', '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d022', 3, 'sl-root-3', repeat('3', 64), '[{"type":"text","text":"Future unrelated thread"}]'::jsonb, 'message');

insert into public.connections (id, workspace_id, participant_id, transport, provider, status, created_by_participant_id)
values
  ('40000000-0000-4000-8000-00000000d024', '10000000-0000-4000-8000-00000000d029', '20000000-0000-4000-8000-00000000d024', 'mcp', 'claude-code', 'active', '20000000-0000-4000-8000-00000000d022'),
  ('40000000-0000-4000-8000-00000000d025', '10000000-0000-4000-8000-00000000d029', '20000000-0000-4000-8000-00000000d025', 'mcp', 'codex', 'active', '20000000-0000-4000-8000-00000000d023');

insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, scopes, token_hash, token_prefix, token_hint, created_by_participant_id)
values
  ('50000000-0000-4000-8000-00000000d024', '10000000-0000-4000-8000-00000000d029', '20000000-0000-4000-8000-00000000d024', '40000000-0000-4000-8000-00000000d024', 'machine', array['messages:read','messages:send','invitations:write'], repeat('a', 64), 'nech_pat_', 'Ag01', '20000000-0000-4000-8000-00000000d022'),
  ('50000000-0000-4000-8000-00000000d025', '10000000-0000-4000-8000-00000000d029', '20000000-0000-4000-8000-00000000d025', '40000000-0000-4000-8000-00000000d025', 'machine', array['messages:read','messages:send','invitations:write'], repeat('b', 64), 'nech_pat_', 'Ag02', '20000000-0000-4000-8000-00000000d023');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000d029', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000d022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000d022', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);

set local role nech_tenant;
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('c', 64), array['messages:read','messages:send'],
    'none', '{}', true, null, 3600, 'Bad web view without ttl', 'web_view', null
  )),
  'invalid_input',
  '[control:sl-sql-ttl] web_view rejects null credential_ttl_seconds'
);
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('c', 64), array['messages:read','messages:send'],
    'none', '{}', true, 1800, 1800, 'Too short ttl', 'web_view', null
  )),
  'invalid_input',
  '[control:sl-sql-ttl] web_view rejects ttl below 3600 seconds'
);
select set_config('nech.sl_human_inv', invitation_id::text, true)
  from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('c', 64), array['messages:read','messages:send'],
    'thread_only', '{}', false, 3600, 3600, 'Human pinned link', 'web_view', '80000000-0000-4000-8000-00000000d022'
  );
select is(
  (select access_mode || ':' || history_mode from public.invitations where id = current_setting('nech.sl_human_inv')::uuid),
  'web_view:thread_only',
  '[control:sl-sql-ttl] human creates web_view thread_only invitation with 1h fixed deadline'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000d024', true);
select set_config('nech.user_id', '', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.auth_mode', 'oauth', true);
select set_config('nech.credential_id', '50000000-0000-4000-8000-00000000d024', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000d024', true);

set local role nech_tenant;
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('d', 64), array['messages:read','messages:send'],
    'thread_only', '{}', false, 7200, 7200, 'No approval', 'web_view', '80000000-0000-4000-8000-00000000d022'
  )),
  'agent_approval_required',
  '[control:sl-agent-sql] agent share link rejects require_approval=false'
);
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('d', 64), array['messages:read','messages:send'],
    'authorised', '{}', true, 7200, 7200, 'Authorised denied', 'web_view', null
  )),
  'invalid_input',
  '[control:sl-agent-sql] agent share link rejects authorised history mode'
);
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('d', 64), array['messages:read','messages:send'],
    'none', '{}', true, 7200, 7200, 'Api denied', 'api', null
  )),
  'forbidden',
  '[control:sl-agent-sql] agent share link rejects api access mode'
);
select set_config('nech.sl_agent_inv', invitation_id::text, true)
  from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('d', 64), array['messages:read','messages:send'],
    'thread_only', '{}', true, 7200, 7200, 'Agent pinned link', 'web_view', '80000000-0000-4000-8000-00000000d022'
  );
select is(
  (select count(*)::integer from public.invitations),
  1,
  '[control:sl-agent-sql] agent RLS lists only its own web_view share link and hides human link'
);
select is(
  (select authorized_by_participant_id from public.invitations where id = current_setting('nech.sl_agent_inv')::uuid),
  '20000000-0000-4000-8000-00000000d022'::uuid,
  '[control:sl-agent-sql] agent share link records Agent Owner as authorized_by_participant_id'
);
select is(
  (select outcome from private.revoke_invitation_in_tx(current_setting('nech.sl_human_inv')::uuid)),
  'forbidden',
  '[control:sl-agent-sql] agent cannot revoke human-created share link'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000d025', true);
select set_config('nech.credential_id', '50000000-0000-4000-8000-00000000d025', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000d025', true);
set local role nech_tenant;
select is(
  (select outcome from private.create_invitation_in_tx(
    '70000000-0000-4000-8000-00000000d021', repeat('e', 64), array['messages:read','messages:send'],
    'thread_only', '{}', true, 7200, 7200, 'Non-manager owner', 'web_view', '80000000-0000-4000-8000-00000000d022'
  )),
  'forbidden',
  '[control:sl-agent-sql] agent whose owner does not manage channel cannot create share link'
);
reset role;

select set_config('nech.principal_kind', '', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.workspace_id', '', true);
set local role nech_runtime;
select is(
  (select access_mode || ':' || history_mode || ':' || inviter_handle from private.preview_invitation(repeat('d', 64))),
  'web_view:thread_only:sl-member',
  '[control:sl-agent-sql] preview_invitation succeeds for agent-created link using authorized human owner'
);
select set_config('nech.sl_guest_contact', contact_id::text, true),
       set_config('nech.sl_guest_participant', participant_id::text, true)
  from private.redeem_invitation_in_tx(
    repeat('c', 64), 'sl-redeem-key-0001', repeat('1', 64),
    'Guest Partner', 'guest-partner', 'partner-ext-1', null, null, null, repeat('9', 64), 'Gs01'
  );
reset role;

select is(
  (select pinned_thread_root_id from public.conversation_members
    where workspace_id = '10000000-0000-4000-8000-00000000d029'
      and conversation_id = '70000000-0000-4000-8000-00000000d021'
      and participant_id = current_setting('nech.sl_guest_participant')::uuid),
  '80000000-0000-4000-8000-00000000d022'::uuid,
  '[control:sl-thread-only-sql] direct activation copies pinned_thread_root_id onto conversation_members'
);
select is(
  private.is_message_in_member_window(
    '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021',
    current_setting('nech.sl_guest_participant')::uuid, '80000000-0000-4000-8000-00000000d022'
  ),
  true,
  '[control:sl-thread-only-sql] thread_only contact sees pinned thread root'
);
select is(
  private.is_message_in_member_window(
    '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021',
    current_setting('nech.sl_guest_participant')::uuid, '80000000-0000-4000-8000-00000000d023'
  ),
  false,
  '[control:sl-thread-only-sql] thread_only contact cannot see newer unrelated thread'
);

insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, kind)
values ('80000000-0000-4000-8000-00000000d024', '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021', '20000000-0000-4000-8000-00000000d022', 4, 'sl-root-4', repeat('4', 64), '[{"type":"text","text":"Post-join unrelated thread"}]'::jsonb, 'message');
update public.conversations set last_sequence = 4 where id = '70000000-0000-4000-8000-00000000d021';

select is(
  private.is_message_in_member_window(
    '10000000-0000-4000-8000-00000000d029', '70000000-0000-4000-8000-00000000d021',
    current_setting('nech.sl_guest_participant')::uuid, '80000000-0000-4000-8000-00000000d024'
  ),
  false,
  '[control:sl-thread-only-sql] thread_only contact cannot see post-join unrelated thread above floor'
);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000d029', true);
select set_config('nech.participant_id', current_setting('nech.sl_guest_participant'), true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.contact_id', current_setting('nech.sl_guest_contact'), true);
select set_config('nech.credential_id', (select id::text from private.credentials where contact_id = current_setting('nech.sl_guest_contact')::uuid and revoked_at is null limit 1), true);
select set_config('nech.connection_id', '', true);
select set_config('nech.user_id', '', true);

set local role nech_tenant;
select is(
  (select outcome from private.append_message_in_tx(
    '70000000-0000-4000-8000-00000000d021', 'sl-guest-root-denied', repeat('5', 64),
    '[{"type":"text","text":"Root post blocked"}]'::jsonb, null, false, '{}', null, null, null, null, null, null
  )),
  'forbidden_membership',
  '[control:sl-thread-only-sql] thread_only contact cannot post top-level channel message'
);
select is(
  (select outcome from private.append_message_in_tx(
    '70000000-0000-4000-8000-00000000d021', 'sl-guest-wrong-thread', repeat('6', 64),
    '[{"type":"text","text":"Wrong thread blocked"}]'::jsonb, '80000000-0000-4000-8000-00000000d024', false, '{}', null, null, null, null, null, null
  )),
  'forbidden_membership',
  '[control:sl-thread-only-sql] thread_only contact cannot reply to another thread'
);
select is(
  (select outcome from private.append_message_in_tx(
    '70000000-0000-4000-8000-00000000d021', 'sl-guest-pinned-reply', repeat('7', 64),
    '[{"type":"text","text":"Pinned reply allowed"}]'::jsonb, '80000000-0000-4000-8000-00000000d022', false, '{}', null, null, null, null, null, null
  )),
  'ok',
  '[control:sl-thread-only-sql] thread_only contact replies inside pinned thread'
);
reset role;

select throws_ok(
  format(
    $$update public.contacts set hard_expires_at = now() + interval '30 days' where id = %L$$,
    current_setting('nech.sl_guest_contact')
  ),
  '23514',
  null,
  '[control:sl-sql-ttl] guard_contact_write keeps hard_expires_at immutable'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000d022', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000d022', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);

set local role nech_tenant;
select is(
  (select outcome from private.block_contact_in_tx(current_setting('nech.sl_guest_contact')::uuid, 'block test')),
  'forbidden',
  '[control:sl-revoke-sql] non-admin channel owner still cannot block contacts'
);
select is(
  (select outcome from private.revoke_contact_in_tx(current_setting('nech.sl_guest_contact')::uuid, 'channel owner kill switch')),
  'revoked',
  '[control:sl-revoke-sql] non-admin channel owner revokes contact on owned private channel'
);
reset role;

update public.participants
   set owner_participant_id = '20000000-0000-4000-8000-00000000d023'
 where id = '20000000-0000-4000-8000-00000000d024';

select set_config('nech.principal_kind', '', true);
select set_config('nech.participant_id', '', true);
select set_config('nech.user_id', '', true);
select set_config('nech.workspace_id', '', true);
set local role nech_runtime;
select is(
  (select count(*)::integer from private.preview_invitation(repeat('d', 64))),
  0,
  '[control:sl-agent-sql] preview_invitation fails closed after agent ownership transfer'
);
select is(
  (select outcome from private.redeem_invitation_in_tx(
    repeat('d', 64), 'sl-redeem-transferred-1', repeat('8', 64),
    'Blocked Partner', 'blocked-partner', 'partner-ext-2', null, null, null, repeat('8', 64), 'Gs02'
  )),
  'unavailable',
  '[control:sl-agent-sql] redeem_invitation_in_tx fails closed after agent ownership transfer'
);
reset role;

select is(
  (select count(*)::integer from pg_constraint c
     join pg_class t on t.oid = c.conrelid
     join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'private'
      and t.relname = 'oauth_clients'
      and c.conname in (
        'oauth_clients_logo_uri_check',
        'oauth_clients_client_uri_check',
        'oauth_clients_policy_uri_check',
        'oauth_clients_tos_uri_check'
      )
      and c.convalidated = true),
  4,
  '[control:mcp-client-metadata-sql] all four oauth_clients metadata CHECK constraints exist and are validated'
);

select is(
  (select count(*)::integer from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private'
      and p.proname = 'register_oauth_client'),
  1,
  '[control:mcp-client-metadata-sql] old 5-arg register_oauth_client overload is dropped leaving one 9-arg signature'
);

select is(
  (select count(*)::integer from pg_proc p
    where p.oid in (
      'private.register_oauth_client(text,text[],text[],text[],text[],text,text,text,text)'::regprocedure,
      'private.lookup_oauth_client(uuid)'::regprocedure
    )
      and p.prosecdef
      and pg_get_userbyid(p.proowner) = 'nech_oauth_writer'
      and p.proconfig && array['search_path=', 'search_path=""']
      and p.proacl::text = '{nech_oauth_writer=X/nech_oauth_writer,nech_runtime=X/nech_oauth_writer}'),
  2,
  '[control:mcp-client-metadata-sql] register_oauth_client and lookup_oauth_client preserve nech_oauth_writer owner, empty search_path, and nech_runtime execute ACL'
);

select is(
  (select count(*)::integer from pg_proc p
    where p.oid = 'private.is_valid_public_https_uri(text,boolean)'::regprocedure
      and not p.prosecdef
      and pg_get_userbyid(p.proowner) = 'nech_oauth_writer'
      and p.proconfig && array['search_path=', 'search_path=""']
      and p.proacl::text = '{nech_oauth_writer=X/nech_oauth_writer}'),
  1,
  '[control:mcp-client-metadata-sql] is_valid_public_https_uri is security invoker owned by nech_oauth_writer with empty search_path'
);

set local role nech_runtime;
select throws_ok(
  $$select private.is_valid_public_https_uri('https://example.com', true)$$,
  '42501',
  null,
  '[control:mcp-client-metadata-sql] nech_runtime cannot invoke private.is_valid_public_https_uri directly'
);

select set_config('nech.meta_legacy_client', client_id::text, true)
  from private.register_oauth_client(
    'Legacy 5-Arg Caller',
    array['http://127.0.0.1/cb'],
    array['authorization_code', 'refresh_token'],
    array['code'],
    array['messages:read']
  );

select is(
  (select (client_name = 'Legacy 5-Arg Caller' and logo_uri is null and client_uri is null and policy_uri is null and tos_uri is null)
     from private.lookup_oauth_client(current_setting('nech.meta_legacy_client')::uuid)),
  true,
  '[control:mcp-client-metadata-sql] legacy 5-arg register_oauth_client and lookup_oauth_client default metadata columns to null'
);

select is(
  (select client_name from (
     select client_id, client_name, redirect_uris, grant_types, response_types, token_endpoint_auth_method, scopes, created_at, revoked_at
       from private.lookup_oauth_client(current_setting('nech.meta_legacy_client')::uuid)
   ) legacy_proj),
  'Legacy 5-Arg Caller',
  '[control:mcp-client-metadata-sql] legacy 9-column explicit projection on lookup_oauth_client remains compatible'
);

select set_config('nech.meta_full_client', client_id::text, true)
  from private.register_oauth_client(
    'Metadata Full Client',
    array['cursor://anysphere.cursor-mcp/oauth/callback'],
    array['authorization_code', 'refresh_token'],
    array['code'],
    array['messages:read', 'messages:send'],
    'https://cdn.example.com/logo.png',
    'https://example.com/#about',
    'https://example.com/legal#privacy',
    'https://xn--bcher-kva.com:8443/terms#top'
  );

select is(
  (select (
     logo_uri = 'https://cdn.example.com/logo.png'
     and client_uri = 'https://example.com/#about'
     and policy_uri = 'https://example.com/legal#privacy'
     and tos_uri = 'https://xn--bcher-kva.com:8443/terms#top'
   )
     from private.lookup_oauth_client(current_setting('nech.meta_full_client')::uuid)),
  true,
  '[control:mcp-client-metadata-sql] 9-arg register_oauth_client persists validated HTTPS metadata alongside Cursor callback'
);

select is(
  (select outcome from private.register_oauth_client(
    'Logo Fragment', array['http://127.0.0.1/cb'], array['authorization_code'], array['code'], array['messages:read'],
    'https://example.com/logo.png#frag', null, null, null
  )),
  'invalid_input',
  '[control:mcp-client-metadata-sql] register_oauth_client rejects logo_uri fragment'
);

select is(
  (select bool_and(outcome = 'invalid_input') from (values
    ('http://example.com/a'),
    ('javascript:alert(1)'),
    ('data:image/png;base64,AAAA'),
    ('https://127.0.0.1/a'),
    ('https://[::1]/a'),
    ('https://0x7f.0x0.0x0.0x1/a'),
    ('https://service.local/a'),
    ('https://user:pass@example.com/a'),
    ('https://bücher.com/a'),
    ('https://example.com:0443/a'),
    ('https://example.com:65536/a'),
    ('https://example.com/<script>'),
    (U&'https://example.com/a\0085b')
  ) as bad(uri)
  cross join lateral private.register_oauth_client(
    'Hostile Client', array['http://127.0.0.1/cb'], array['authorization_code'], array['code'], array['messages:read'],
    null, bad.uri, null, null
  )),
  true,
  '[control:mcp-client-metadata-sql] register_oauth_client rejects every hostile scheme, IP, reserved host, Unicode, control, and bad port'
);
reset role;

select throws_ok(
  $$insert into private.oauth_clients (client_name, redirect_uris, scopes, logo_uri)
    values ('Bad Logo Check', array['http://127.0.0.1/cb'], array['messages:read'], 'https://example.com/logo.png#frag')$$,
  '23514',
  null,
  '[control:mcp-client-metadata-sql] oauth_clients_logo_uri_check blocks fragment on direct insert'
);

select throws_ok(
  $$insert into private.oauth_clients (client_name, redirect_uris, scopes, client_uri)
    values ('Bad Client Check', array['http://127.0.0.1/cb'], array['messages:read'], 'http://example.com')$$,
  '23514',
  null,
  '[control:mcp-client-metadata-sql] oauth_clients_client_uri_check blocks http:// on direct insert'
);

select throws_ok(
  $$insert into private.oauth_clients (client_name, redirect_uris, scopes, policy_uri)
    values ('Bad Policy Check', array['http://127.0.0.1/cb'], array['messages:read'], 'https://169.254.169.254/policy')$$,
  '23514',
  null,
  '[control:mcp-client-metadata-sql] oauth_clients_policy_uri_check blocks IP literal on direct insert'
);

select throws_ok(
  $$insert into private.oauth_clients (client_name, redirect_uris, scopes, tos_uri)
    values ('Bad Tos Check', array['http://127.0.0.1/cb'], array['messages:read'], 'https://service.local/tos')$$,
  '23514',
  null,
  '[control:mcp-client-metadata-sql] oauth_clients_tos_uri_check blocks reserved host on direct insert'
);

set local role nech_tenant;
select throws_ok(
  $$select * from private.register_oauth_client('Tenant Blocked', array['http://127.0.0.1/cb'], array['authorization_code'], array['code'], array['messages:read'], null, null, null, null)$$,
  '42501',
  null,
  '[control:mcp-client-metadata-sql] nech_tenant remains blocked from register_oauth_client'
);
reset role;

select is(
  (select count(*)::integer from pg_constraint
    where conrelid = 'private.oauth_clients'::regclass
      and conname in (
        'oauth_clients_client_id_uri_check',
        'oauth_clients_metadata_cache_mode_check',
        'oauth_clients_metadata_freshness_source_check',
        'oauth_clients_metadata_max_age_check',
        'oauth_clients_metadata_timestamps_check',
        'oauth_clients_metadata_validators_check'
      )
      and convalidated = true),
  6,
  '[control:cimd-sql-cache-and-isolation] all 6 CIMD check constraints on private.oauth_clients are validated'
);

select is(
  (select count(*)::integer from pg_proc p
    where p.oid in (
      'private.is_valid_cimd_client_id_uri(text)'::regprocedure,
      'private.cimd_oauth_client_row_version(private.oauth_clients)'::regprocedure
    )
      and not p.prosecdef
      and pg_get_userbyid(p.proowner) = 'nech_oauth_writer'
      and p.proconfig && array['search_path=', 'search_path=""']
      and p.proacl::text = '{nech_oauth_writer=X/nech_oauth_writer}'),
  2,
  '[control:cimd-sql-cache-and-isolation] is_valid_cimd_client_id_uri and cimd_oauth_client_row_version are security invoker owned by nech_oauth_writer with empty search_path'
);

select is(
  (select count(*)::integer from pg_proc p
    where p.oid in (
      'private.lookup_oauth_client_by_uri(text)'::regprocedure,
      'private.upsert_cimd_oauth_client(text,text,text[],text[],text[],text[],text,text,text,text,text,text,text,timestamp with time zone,timestamp with time zone,integer,text,text)'::regprocedure,
      'private.touch_cimd_oauth_client_cache(text,text,text,text,timestamp with time zone,timestamp with time zone,integer,text,text)'::regprocedure,
      'private.exchange_oauth_code_in_tx(text,uuid,text,text,text,text,text,text,text)'::regprocedure,
      'private.refresh_oauth_token_in_tx(text,uuid,text,text[],text,text,text,text)'::regprocedure,
      'private.revoke_oauth_token_in_tx(text,uuid,text)'::regprocedure
    )
      and p.prosecdef
      and pg_get_userbyid(p.proowner) = 'nech_oauth_writer'
      and p.proconfig && array['search_path=', 'search_path=""']
      and p.proacl::text = '{nech_oauth_writer=X/nech_oauth_writer,nech_runtime=X/nech_oauth_writer}'),
  6,
  '[control:cimd-sql-cache-and-isolation] CIMD and runtime OAuth functions preserve nech_oauth_writer owner, empty search_path, and nech_runtime execute ACL'
);

select is(
  (select count(*)::integer from pg_proc p
    where p.oid in (
      'private.issue_oauth_authorization_code_in_tx(text,uuid,uuid,text,text,text,text[],text,jsonb)'::regprocedure,
      'private.lock_cimd_oauth_client_in_tx(text,boolean)'::regprocedure
    )
      and p.prosecdef
      and pg_get_userbyid(p.proowner) = 'nech_oauth_writer'
      and p.proconfig && array['search_path=', 'search_path=""']
      and p.proacl::text = '{nech_oauth_writer=X/nech_oauth_writer,nech_tenant=X/nech_oauth_writer}'),
  2,
  '[control:cimd-sql-cache-and-isolation] issue_oauth_authorization_code_in_tx and lock_cimd_oauth_client_in_tx preserve nech_oauth_writer owner, empty search_path, and nech_tenant execute ACL'
);

select is(
  (select jsonb_build_object(
      'definer', p.prosecdef,
      'owner', pg_get_userbyid(p.proowner),
      'config', p.proconfig,
      'acl', p.proacl::text)
     from pg_proc p
    where p.oid = 'private.list_own_client_approvals_in_tx()'::regprocedure),
  jsonb_build_object(
    'definer', true,
    'owner', 'nech_oauth_writer',
    'config', array['search_path=""'],
    'acl', '{nech_oauth_writer=X/nech_oauth_writer,nech_tenant=X/nech_oauth_writer}'),
  '[control:b18-approvals-grants] list_own_client_approvals_in_tx is a definer owned by nech_oauth_writer with an empty search_path that only nech_tenant can execute'
);

set local role nech_runtime;
select throws_ok(
  $$select * from private.list_own_client_approvals_in_tx()$$,
  '42501',
  null,
  '[control:b18-approvals-grants] nech_runtime cannot read client approvals without the tenant role'
);
reset role;

select is(
  (select count(*)::integer
     from unnest(array['id', 'client_id_uri', 'created_at', 'revoked_at', 'token_endpoint_auth_method']) as col
    where has_column_privilege('nech_oauth_writer', 'private.oauth_clients', col, 'UPDATE')),
  0,
  '[control:cimd-sql-cache-and-isolation] nech_oauth_writer lacks UPDATE privilege on immutable oauth_clients columns'
);

set local role nech_oauth_writer;
select throws_ok(
  $$update private.oauth_clients set client_name = 'Tampered DCR' where id = current_setting('nech.meta_legacy_client')::uuid$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] oauth_clients_update_lock_oauth_writer blocks nech_oauth_writer updates on DCR rows'
);
reset role;

set local role nech_runtime;
select throws_ok(
  $$select private.is_valid_cimd_client_id_uri('https://agent.acme.dev/client.json')$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_runtime cannot invoke private.is_valid_cimd_client_id_uri directly'
);

select throws_ok(
  $$select private.cimd_oauth_client_row_version(null::private.oauth_clients)$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_runtime cannot invoke private.cimd_oauth_client_row_version directly'
);

select throws_ok(
  $$select private.lock_cimd_oauth_client_in_tx('https://agent.acme.dev/client.json', true)$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_runtime cannot invoke private.lock_cimd_oauth_client_in_tx directly'
);
reset role;

set local role nech_tenant;
select throws_ok(
  $$select * from private.upsert_cimd_oauth_client('https://agent.acme.dev/client.json', 'Tenant Blocked', array['http://127.0.0.1/cb'], array['authorization_code'], array['code'], array['messages:read'], null, null, null, null, 'cacheable', null, null, now(), now() + interval '5 minutes')$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_tenant cannot invoke upsert_cimd_oauth_client'
);

select throws_ok(
  $$select * from private.touch_cimd_oauth_client_cache('https://agent.acme.dev/client.json', 'cacheable', null, null, now(), now() + interval '5 minutes')$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_tenant cannot invoke touch_cimd_oauth_client_cache'
);

select throws_ok(
  $$select * from private.lookup_oauth_client_by_uri('https://agent.acme.dev/client.json')$$,
  '42501',
  null,
  '[control:cimd-sql-cache-and-isolation] nech_tenant cannot invoke lookup_oauth_client_by_uri'
);
reset role;

set local role nech_runtime;
select is(
  (select bool_and(outcome = 'invalid_input') from (values
    ('http://agent.acme.dev/client.json'),
    ('https://agent.acme.dev'),
    ('https://agent.acme.dev/'),
    ('https://agent.acme.dev//client.json'),
    ('https://agent.acme.dev/./client.json'),
    ('https://agent.acme.dev/a/../client.json'),
    ('https://agent.acme.dev/%2e/client.json'),
    ('https://agent.acme.dev/a%2fb'),
    ('https://agent.acme.dev/a%5cb'),
    ('https://agent.acme.dev/a%00b'),
    ('https://agent.acme.dev/client.json?v=1'),
    ('https://agent.acme.dev/client.json#frag'),
    ('https://Agent.Acme.dev/client.json'),
    ('https://agent.acme.dev:443/client.json'),
    ('https://user@agent.acme.dev/client.json'),
    ('https://127.0.0.1/client.json'),
    ('https://[::1]/client.json'),
    ('https://service.local/client.json'),
    ('https://metadata.internal/client.json')
  ) as bad(uri)
  cross join lateral private.upsert_cimd_oauth_client(
    bad.uri, 'Bad CIMD', array['http://127.0.0.1/cb'], array['authorization_code'], array['code'], array['messages:read'],
    null, null, null, null, 'cacheable', null, null, now(), now() + interval '5 minutes'
  )),
  true,
  '[control:cimd-sql-cache-and-isolation] upsert_cimd_oauth_client rejects every invalid CIMD URL vector'
);

select set_config('nech.cimd_surrogate_id', client_id::text, true)
  from private.upsert_cimd_oauth_client(
    'https://agent.acme.dev/oauth/client.json',
    'Acme CIMD Agent',
    array['http://127.0.0.1/cb'],
    array['authorization_code', 'refresh_token'],
    array['code'],
    array['messages:read', 'messages:send'],
    'https://agent.acme.dev/logo.png',
    'https://agent.acme.dev',
    null,
    null,
    'cacheable',
    '"etag-v1"',
    null,
    now(),
    now() + interval '10 minutes'
  )
 where outcome = 'ok';

select is(
  (select exists(
      select 1 from private.lookup_oauth_client_by_uri('https://agent.acme.dev/oauth/client.json')
       where client_id = current_setting('nech.cimd_surrogate_id')::uuid
         and client_name = 'Acme CIMD Agent'
         and metadata_cache_mode = 'cacheable'
         and metadata_etag = '"etag-v1"'
    ) and not exists(
      select 1 from private.lookup_oauth_client(current_setting('nech.cimd_surrogate_id')::uuid)
    )),
  true,
  '[control:cimd-sql-cache-and-isolation] lookup_oauth_client_by_uri finds CIMD row while DCR lookup_oauth_client returns zero rows for its surrogate UUID'
);

select is(
  (select (outcome = 'ok' and client_id = current_setting('nech.cimd_surrogate_id')::uuid and client_name = 'Acme CIMD Agent v2' and metadata_etag = '"etag-v2"')
     from private.upsert_cimd_oauth_client(
       'https://agent.acme.dev/oauth/client.json',
       'Acme CIMD Agent v2',
       array['http://127.0.0.1/cb'],
       array['authorization_code', 'refresh_token'],
       array['code'],
       array['messages:read'],
       null,
       'https://agent.acme.dev',
       null,
       null,
       'cacheable',
       '"etag-v2"',
       null,
       now(),
       now() + interval '20 minutes'
     )),
  true,
  '[control:cimd-sql-cache-and-isolation] upsert_cimd_oauth_client updates active CIMD row in place preserving surrogate client_id'
);

select is(
  (select (outcome = 'ok' and client_id = current_setting('nech.cimd_surrogate_id')::uuid and metadata_cache_mode = 'revalidate' and metadata_etag = '"etag-v3"')
     from private.touch_cimd_oauth_client_cache(
       'https://agent.acme.dev/oauth/client.json',
       'revalidate',
       '"etag-v3"',
       null,
       '2026-12-20T12:00:00Z'::timestamptz,
       '2026-12-20T12:00:00Z'::timestamptz
     )),
  true,
  '[control:cimd-sql-cache-and-isolation] touch_cimd_oauth_client_cache refreshes cache mode, validators, and timestamps on active CIMD row'
);
reset role;

update private.oauth_clients
   set revoked_at = now()
 where id = current_setting('nech.cimd_surrogate_id')::uuid;

set local role nech_runtime;
select is(
  (select outcome
     from private.upsert_cimd_oauth_client(
       'https://agent.acme.dev/oauth/client.json',
       'Resurrected Agent',
       array['http://127.0.0.1/cb'],
       array['authorization_code'],
       array['code'],
       array['messages:read'],
       null,
       null,
       null,
       null,
       'cacheable',
       null,
       null,
       now(),
       now() + interval '5 minutes'
     )),
  'revoked',
  '[control:cimd-sql-cache-and-isolation] upsert_cimd_oauth_client refuses revoked CIMD row and never resurrects it'
);

select is(
  (select outcome
     from private.touch_cimd_oauth_client_cache(
       'https://agent.acme.dev/oauth/client.json',
       'cacheable',
       '"etag-v4"',
       null,
       now(),
       now() + interval '5 minutes'
     )),
  'revoked',
  '[control:cimd-sql-cache-and-isolation] touch_cimd_oauth_client_cache refuses revoked CIMD row'
);
reset role;

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/', 'Root Path Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'cacheable', 'default', now(), now())$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_client_id_uri_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_client_id_uri_check blocks root-path CIMD URL on direct insert'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/nullmode.json', 'Null Mode Bad', array['http://127.0.0.1/cb'], array['messages:read'], null, 'default', now(), now())$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_cache_mode_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_cache_mode_check rejects null metadata_cache_mode on CIMD rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_etag, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/nostore.json', 'NoStore Validator Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'no_store', 'no_store', '"etag"', now(), now())$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_validators_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_validators_check blocks validators on no_store CIMD rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/reval.json', 'Reval Future Expiry Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'revalidate', 'default', now(), now() + interval '5 minutes')$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_timestamps_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_timestamps_check blocks future metadata_expires_at on revalidate rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values (null, 'DCR MaxAge Bad', array['http://127.0.0.1/cb'], array['messages:read'], null, null, 60, null, null)$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_max_age_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_max_age_check blocks metadata_cache_max_age_seconds on DCR rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/nostore-maxage.json', 'NoStore MaxAge Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'no_store', 'no_store', 60, now(), now())$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_freshness_source_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_freshness_source_check blocks metadata_cache_max_age_seconds on no_store CIMD rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/cacheable-zero-maxage.json', 'Cacheable Zero MaxAge Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'cacheable', 'revalidate_directive', 0, now(), now() + interval '5 minutes')$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_freshness_source_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_freshness_source_check blocks zero metadata_cache_max_age_seconds on cacheable CIMD rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/default-with-maxage.json', 'Default With MaxAge Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'cacheable', 'default', 300, now(), now() + interval '5 minutes')$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_freshness_source_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_freshness_source_check blocks non-null max_age on default freshness source'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/null-freshness-source.json', 'Null Freshness Source Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'cacheable', null, null, now(), now() + interval '5 minutes')$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_freshness_source_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_freshness_source_check blocks null freshness source on CIMD rows'
);

select throws_ok(
  $$insert into private.oauth_clients (client_id_uri, client_name, redirect_uris, scopes, metadata_cache_mode, metadata_cache_freshness_source, metadata_cache_max_age_seconds, metadata_cached_at, metadata_expires_at)
    values ('https://agent.acme.dev/revalidate-dir-null-maxage.json', 'Revalidate Directive Null MaxAge Bad', array['http://127.0.0.1/cb'], array['messages:read'], 'revalidate', 'revalidate_directive', null, now(), now())$$,
  '23514',
  'new row for relation "oauth_clients" violates check constraint "oauth_clients_metadata_freshness_source_check"',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_metadata_freshness_source_check blocks null max_age on revalidate_directive rows'
);

set local role nech_oauth_writer;
update private.oauth_clients
   set client_name = 'Writer Overwrite Revoked'
 where id = current_setting('nech.cimd_surrogate_id')::uuid;
reset role;

select is(
  (select client_name from private.oauth_clients where id = current_setting('nech.cimd_surrogate_id')::uuid),
  'Acme CIMD Agent v2',
  '[control:cimd-sql-cache-and-isolation] oauth_clients_update_cimd_oauth_writer prevents nech_oauth_writer from modifying revoked CIMD rows'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-000000000091', 'pgtap-rn-a', 'Rename Workspace A'),
  ('10000000-0000-4000-8000-000000000092', 'pgtap-rn-b', 'Rename Workspace B');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000090', '10000000-0000-4000-8000-000000000091', 'human', 'owner', '30000000-0000-4000-8000-000000000090', 'Owner A'),
  ('20000000-0000-4000-8000-000000000091', '10000000-0000-4000-8000-000000000091', 'human', 'admin', '30000000-0000-4000-8000-000000000091', 'Admin A'),
  ('20000000-0000-4000-8000-000000000092', '10000000-0000-4000-8000-000000000091', 'human', 'member', '30000000-0000-4000-8000-000000000092', 'Member A'),
  ('20000000-0000-4000-8000-000000000093', '10000000-0000-4000-8000-000000000091', 'agent', 'member', null, 'Agent A');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000091', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000090', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000090', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);

set local role nech_tenant;
select throws_ok(
  $$update public.workspaces set slug = 'direct-bypass' where id = '10000000-0000-4000-8000-000000000091'$$,
  '42501',
  null,
  '[control:workspace-rename-auth] nech_tenant cannot update public.workspaces directly'
);
reset role;

set local role nech_bootstrap_writer;
update public.workspaces
   set slug = 'hijack-ws-b'
 where id = '10000000-0000-4000-8000-000000000092';
reset role;

select is(
  (select slug from public.workspaces where id = '10000000-0000-4000-8000-000000000092'),
  'pgtap-rn-b',
  '[control:workspace-rename-auth] workspaces_update_bootstrap_writer blocks cross-workspace updates'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000091', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000091', true);
set local role nech_tenant;
select is(
  (select outcome from private.rename_workspace_in_tx('pgtap-admin-try', 'Admin Try')),
  'forbidden',
  '[control:workspace-rename-auth] rename_workspace_in_tx denies workspace admin'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000092', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000092', true);
set local role nech_tenant;
select is(
  (select outcome from private.rename_workspace_in_tx('pgtap-member-try', 'Member Try')),
  'forbidden',
  '[control:workspace-rename-auth] rename_workspace_in_tx denies workspace member'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000093', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.auth_mode', 'pat', true);
set local role nech_tenant;
select is(
  (select outcome from private.rename_workspace_in_tx('pgtap-agent-try', 'Agent Try')),
  'forbidden',
  '[control:workspace-rename-auth] rename_workspace_in_tx denies machine agent'
);
reset role;

select set_config('nech.workspace_id', '', true);
select set_config('nech.participant_id', '', true);
set local role nech_tenant;
select is(
  (select outcome from private.rename_workspace_in_tx('pgtap-noclaim-try', 'No Claim')),
  'forbidden',
  '[control:workspace-rename-auth] rename_workspace_in_tx denies absent claims'
);
reset role;

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000091', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000090', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000090', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || workspace_slug || ':' || workspace_name from private.rename_workspace_in_tx('pgtap-alex', 'Alex')),
  'renamed:pgtap-alex:Alex',
  '[control:workspace-rename-auth] rename_workspace_in_tx lets active human JWT owner rename workspace'
);
reset role;

select is(
  has_column_privilege('nech_tenant', 'public.messages', 'sender_harness', 'SELECT'),
  false,
  '[control:sh-sql-priv] nech_tenant lacks direct SELECT privilege on public.messages.sender_harness'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-000000000095', 'pgtap-sh-a', 'Sender Harness Workspace');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', 'human', 'owner', '30000000-0000-4000-8000-000000000095', 'SH Human'),
  ('20000000-0000-4000-8000-000000000096', '10000000-0000-4000-8000-000000000095', 'agent', 'member', null, 'SH Agent'),
  ('20000000-0000-4000-8000-000000000097', '10000000-0000-4000-8000-000000000095', 'external_contact', 'contact', null, 'SH Guest'),
  ('20000000-0000-4000-8000-000000000098', '10000000-0000-4000-8000-000000000095', 'human', 'member', '30000000-0000-4000-8000-000000000098', 'SH NonMember');

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000096', 'mcp', 'custom');

insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
  ('50000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000097', 'sh-guest@external.test', array['messages:send', 'messages:read']);

insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000096', '40000000-0000-4000-8000-000000000095', null, 'machine', repeat('a', 63) || '1', array['messages:send', 'messages:read']),
  ('60000000-0000-4000-8000-000000000096', '10000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000096', '40000000-0000-4000-8000-000000000095', null, 'machine', repeat('a', 63) || '2', array['messages:send']),
  ('60000000-0000-4000-8000-000000000097', '10000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000097', null, '50000000-0000-4000-8000-000000000095', 'external-contact', repeat('a', 63) || '3', array['messages:send', 'messages:read']);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', 'public_channel', 0);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000095', '10000000-0000-4000-8000-000000000095', 'sh-channel', 'Sender Harness');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000095', '70000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000095', 'owner'),
  ('10000000-0000-4000-8000-000000000095', '70000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000096', 'member'),
  ('10000000-0000-4000-8000-000000000095', '70000000-0000-4000-8000-000000000095', '20000000-0000-4000-8000-000000000097', 'member');

select is(private.is_valid_sender_harness('Google Antigravity'), true, '[control:sh-sql-check] is_valid_sender_harness accepts canonical label');
select is(private.is_valid_sender_harness(''), false, '[control:sh-sql-check] is_valid_sender_harness rejects empty string');
select is(private.is_valid_sender_harness('Claude  Code'), false, '[control:sh-sql-check] is_valid_sender_harness rejects double spaces');
select is(private.is_valid_sender_harness(repeat('a', 41)), false, '[control:sh-sql-check] is_valid_sender_harness rejects over 40 code points');
select is(private.is_valid_sender_harness(U&'Claude\200BCode'), false, '[control:sh-sql-check] is_valid_sender_harness rejects zero-width space');
select is(private.is_valid_sender_harness(U&'\FE0F\FE0E'), false, '[control:sh-sql-check] is_valid_sender_harness rejects variation-selector-only string');

select set_config('nech.workspace_id', '10000000-0000-4000-8000-000000000095', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000095', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000095', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);

set local role nech_tenant;
select throws_ok(
  $$select sender_harness from public.messages limit 1$$,
  '42501',
  null,
  '[control:sh-sql-priv] direct SELECT of public.messages.sender_harness throws 42501 for nech_tenant'
);
select is(
  (select outcome from private.append_message_in_tx(
    '70000000-0000-4000-8000-000000000095'::uuid, 'sh-human-reject', repeat('b', 64),
    '[{"type":"text","text":"hi"}]'::jsonb, null, false, '{}'::uuid[], null, null, null, '{}'::uuid[], null, null, 'Codex'
  )),
  'invalid_input',
  '[control:sh-sql-auth] human caller passing sender_harness returns invalid_input'
);
reset role;

select is(
  (select last_sequence from public.conversations where id = '70000000-0000-4000-8000-000000000095'),
  0::bigint,
  '[control:sh-sql-auth] rejected human sender_harness does not increment conversation sequence'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000097', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000097', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000095', true);
select set_config('nech.auth_mode', 'contact-token', true);
set local role nech_tenant;
select is(
  (select outcome from private.append_message_in_tx(
    '70000000-0000-4000-8000-000000000095'::uuid, 'sh-guest-reject', repeat('c', 64),
    '[{"type":"text","text":"guest"}]'::jsonb, null, false, '{}'::uuid[], null, null, null, '{}'::uuid[], null, null, 'Codex'
  )),
  'invalid_input',
  '[control:sh-sql-auth] external-contact passing sender_harness returns invalid_input'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000096', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000095', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-000000000095', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'pat', true);
set local role nech_tenant;
select set_config(
  'pgtap.sh_msg_id',
  (select message_id::text from private.append_message_in_tx(
    '70000000-0000-4000-8000-000000000095'::uuid, 'sh-agent-ok', repeat('d', 64),
    '[{"type":"text","text":"hello from antigravity"}]'::jsonb, null, false, '{}'::uuid[], null, null, null, '{}'::uuid[], null, null, 'Google Antigravity'
  )),
  true
);
select is(
  (select sender_harness from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  'Google Antigravity',
  '[control:sh-sql-read] active machine member with messages:read hydrates sender_harness'
);
reset role;

select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000096', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  0,
  '[control:sh-sql-read] messages:send-only machine token receives 0 rows from read_message_sender_harnesses_in_tx'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000095', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000095', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is(
  (select sender_harness from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  'Google Antigravity',
  '[control:sh-sql-read] active human member hydrates sender_harness'
);
select is(
  (select count(*)::integer from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000091'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  0,
  '[control:sh-sql-read] wrong workspace_id returns 0 rows from read_message_sender_harnesses_in_tx'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000098', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000098', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  0,
  '[control:sh-sql-read] non-member human returns 0 rows from read_message_sender_harnesses_in_tx'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000097', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000097', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000095', true);
select set_config('nech.auth_mode', 'contact-token', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  0,
  '[control:sh-sql-mask] external-contact receives 0 rows from read_message_sender_harnesses_in_tx'
);
reset role;

select throws_ok(
  $$do $inner$ begin
    set local role nech_message_writer;
    update public.messages set sender_harness = 'Codex' where id = current_setting('pgtap.sh_msg_id')::uuid;
  end $inner$ $$,
  '42501',
  null,
  '[control:sh-sql-immutable] guard_message_update blocks changing sender_harness'
);

select throws_ok(
  $$insert into public.messages (
      id, workspace_id, conversation_id, sender_participant_id, sender_harness,
      sequence, idempotency_key, payload_hash, blocks, kind
    ) values (
      '80000000-0000-4000-8000-000000000095',
      '10000000-0000-4000-8000-000000000095',
      '70000000-0000-4000-8000-000000000095',
      '20000000-0000-4000-8000-000000000096',
      'Codex', 99, 'sh-req-invalid', repeat('e', 64), '[]'::jsonb, 'request'
    )$$,
  '23514',
  null,
  '[control:sh-sql-check] messages_sender_harness_check rejects sender_harness on non-message kinds'
);

update public.messages
   set deleted_at = clock_timestamp() - interval '60 days',
       deleted_by_participant_id = '20000000-0000-4000-8000-000000000095',
       blocks = '[]'::jsonb
 where id = current_setting('pgtap.sh_msg_id')::uuid;

select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000095', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-000000000095', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from private.read_message_sender_harnesses_in_tx(
    '10000000-0000-4000-8000-000000000095'::uuid,
    array[current_setting('pgtap.sh_msg_id')::uuid]
  )),
  0,
  '[control:sh-sql-tombstone] soft-deleted message returns 0 rows from read_message_sender_harnesses_in_tx'
);
reset role;

select is(
  (select outcome from private.purge_deleted_message_metadata_in_tx('10000000-0000-4000-8000-000000000095'::uuid, 50)),
  'purged',
  '[control:sh-sql-purge] purge_deleted_message_metadata_in_tx purges expired deleted message'
);
select is(
  (select sender_harness is null from public.messages where id = current_setting('pgtap.sh_msg_id')::uuid),
  true,
  '[control:sh-sql-purge] purge_deleted_message_metadata_in_tx scrubs sender_harness to null'
);

select is(
  private.is_valid_sender_harness(U&'\FE00'),
  false,
  '[control:sh-sql-check] is_valid_sender_harness rejects standalone variation selector U+FE00'
);
select is(
  private.is_valid_sender_harness(U&'\+0E0100'),
  false,
  '[control:sh-sql-check] is_valid_sender_harness rejects standalone variation selector supplement U+E0100'
);
select is(
  private.is_valid_sender_harness(U&'\+0E0061'),
  false,
  '[control:sh-sql-check] is_valid_sender_harness rejects standalone Unicode tag U+E0061'
);
select is(
  private.is_valid_sender_harness(U&'\+01BCA0'),
  false,
  '[control:sh-sql-check] is_valid_sender_harness rejects standalone format control U+1BCA0'
);
select is(
  private.is_valid_sender_harness(U&'\2699\FE0F'),
  true,
  '[control:sh-sql-check] is_valid_sender_harness allows visible emoji with variation selector'
);

select is(
  (select count(*)::integer from pg_constraint where conrelid = 'public.messages'::regclass and conname in ('messages_sender_harness_check', 'messages_sender_harness_purged_check') and convalidated = true),
  2,
  '[control:sh-sql-validate] migration 31 validated both sender_harness constraints'
);

select is(
  (
    select pg_get_userbyid(p.proowner)::text = 'nech_audit_writer'
       and has_function_privilege('nech_connection_writer', 'private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb)', 'EXECUTE')
       and not has_function_privilege('nech_tenant', 'private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb)', 'EXECUTE')
       and not has_function_privilege('public', 'private.record_connection_audit(uuid, uuid, text, text, uuid, jsonb)', 'EXECUTE')
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and p.proname = 'record_connection_audit'
  ),
  true,
  '[control:ce-sql-priv] record_connection_audit keeps owner nech_audit_writer and execute only for nech_connection_writer'
);

select is(
  (
    select pg_get_userbyid(p.proowner)::text = 'nech_connection_writer'
       and has_function_privilege('nech_tenant', 'private.update_connection_provider_in_tx(uuid, text)', 'EXECUTE')
       and not has_function_privilege('nech_worker', 'private.update_connection_provider_in_tx(uuid, text)', 'EXECUTE')
       and not has_function_privilege('public', 'private.update_connection_provider_in_tx(uuid, text)', 'EXECUTE')
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and p.proname = 'update_connection_provider_in_tx'
  ),
  true,
  '[control:ce-sql-priv] update_connection_provider_in_tx is owned by nech_connection_writer and executable only by nech_tenant'
);

select is(
  has_column_privilege('nech_connection_writer', 'public.connections', 'provider', 'UPDATE')
  and not has_column_privilege('nech_tenant', 'public.connections', 'provider', 'UPDATE'),
  true,
  '[control:ce-sql-priv] nech_connection_writer has UPDATE(provider) while nech_tenant does not'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-00000000ce01', 'pgtap-ce-a', 'Chat Experience Workspace');

insert into public.participants (id, workspace_id, kind, role, user_id, handle, display_name, owner_participant_id, revoked_at) values
  ('20000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', 'human', 'owner', '30000000-0000-4000-8000-00000000ce01', 'ce-owner', 'CE Owner', null, null),
  ('20000000-0000-4000-8000-00000000ce02', '10000000-0000-4000-8000-00000000ce01', 'human', 'member', '30000000-0000-4000-8000-00000000ce02', 'ce-member', 'CE Member', null, null),
  ('20000000-0000-4000-8000-00000000ce03', '10000000-0000-4000-8000-00000000ce01', 'human', 'member', '30000000-0000-4000-8000-00000000ce03', 'ce-other', 'CE Other', null, null),
  ('20000000-0000-4000-8000-00000000ce04', '10000000-0000-4000-8000-00000000ce01', 'agent', 'member', null, 'ce-member-agent', 'CE Member Agent', '20000000-0000-4000-8000-00000000ce02', null),
  ('20000000-0000-4000-8000-00000000ce05', '10000000-0000-4000-8000-00000000ce01', 'agent', 'member', null, 'ce-revoked-agent', 'CE Revoked Agent', '20000000-0000-4000-8000-00000000ce01', null),
  ('20000000-0000-4000-8000-00000000ce06', '10000000-0000-4000-8000-00000000ce01', 'external_contact', 'contact', null, 'ce-guest', 'CE Guest', null, null),
  ('20000000-0000-4000-8000-00000000ce07', '10000000-0000-4000-8000-00000000ce01', 'agent', 'member', null, 'ce-owner-agent', 'CE Owner Agent', '20000000-0000-4000-8000-00000000ce01', null);

insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
  ('50000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce06', 'ce-guest@external.test', array['messages:send', 'messages:read']);

insert into public.connections (id, workspace_id, participant_id, contact_id, transport, provider, delivery_payload_mode, destination_url) values
  ('40000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce04', null, 'mcp', 'custom', 'full', null),
  ('40000000-0000-4000-8000-00000000ce02', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce05', null, 'mcp', 'custom', 'full', null),
  ('40000000-0000-4000-8000-00000000ce03', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce06', '50000000-0000-4000-8000-00000000ce01', 'webhook', 'custom', 'pointer', 'https://contact-hook.example.test/ce03'),
  ('40000000-0000-4000-8000-00000000ce04', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce07', null, 'webhook', 'cocode', 'full', null);

select set_config('nech.workspace_id', '10000000-0000-4000-8000-00000000ce01', true);

update public.participants
   set revoked_at = clock_timestamp()
 where id = '20000000-0000-4000-8000-00000000ce05';

insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce07', '40000000-0000-4000-8000-00000000ce04', null, 'machine', repeat('c', 63) || '1', array['messages:send', 'messages:read']);

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);

set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'cocode')),
  'forbidden',
  '[control:ce-sql-auth] a Workspace owner cannot update the provider of the agent of another person'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce02', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce02', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'cocode')),
  'ok:cocode',
  '[control:ce-sql-provider] the Agent Owner updates connection provider from custom to cocode'
);
reset role;

select is(
  (
    select count(*)::integer::text || ':' || coalesce(min(metadata ->> 'previousProvider'), '') || ':' || coalesce(min(metadata ->> 'provider'), '')
      from public.audit_events
     where workspace_id = '10000000-0000-4000-8000-00000000ce01'
       and entity_id = '40000000-0000-4000-8000-00000000ce01'
       and event_type = 'connection.provider_updated'
  ),
  '1:custom:cocode',
  '[control:ce-sql-audit] connection.provider_updated audit records previousProvider and provider'
);

do $$
begin
  set local role nech_tenant;
  perform set_config(
    'pgtap.ce_noop_result',
    (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'cocode')),
    true
  );
  reset role;
end $$;

select is(
  current_setting('pgtap.ce_noop_result')
  || ':' || (
    select count(*)::integer::text
      from public.audit_events
     where workspace_id = '10000000-0000-4000-8000-00000000ce01'
       and entity_id = '40000000-0000-4000-8000-00000000ce01'
       and event_type = 'connection.provider_updated'
  ),
  'ok:cocode:1',
  '[control:ce-sql-noop] no-op provider update returns ok with zero extra audit rows'
);

set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'Bad Slug!')),
  'invalid_input',
  '[control:ce-sql-provider] invalid provider slug returns invalid_input'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce03', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce03', true);
set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'cursor')),
  'forbidden',
  '[control:ce-sql-auth] non-owning member cannot update another member agent provider'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce02', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce02', true);
set local role nech_tenant;
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'claude-code')),
  'ok:claude-code',
  '[control:ce-sql-auth] agent-owning member updates owned agent provider'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.auth_mode', 'adapter', true);
set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce01', 'codex')),
  'forbidden',
  '[control:ce-sql-auth] adapter auth mode is rejected on update_connection_provider_in_tx'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce07', true);
select set_config('nech.user_id', '', true);
select set_config('nech.principal_kind', 'machine', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.connection_id', '40000000-0000-4000-8000-00000000ce04', true);
select set_config('nech.auth_mode', 'pat', true);
set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'codex')),
  'forbidden',
  '[control:ce-sql-auth] machine principal cannot call update_connection_provider_in_tx'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-00000000ce01', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);

set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce02', 'cocode')),
  'connection_unavailable',
  '[control:ce-sql-revoked] owner receives connection_unavailable when target participant is revoked'
);
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce03', 'cocode')),
  'contact_webhook_managed_by_contact',
  '[control:ce-sql-contact] contact-managed webhook connection rejects provider update'
);
reset role;

insert into private.connection_secrets (
  id, workspace_id, connection_id, credential_id, purpose, version, key_id, iv, ciphertext, auth_tag, not_after
) values (
  '55000000-0000-4000-8000-00000000ce01',
  '10000000-0000-4000-8000-00000000ce01',
  '40000000-0000-4000-8000-00000000ce04',
  '60000000-0000-4000-8000-00000000ce01',
  'inbound_verify',
  1,
  'k1',
  decode(repeat('11', 12), 'hex'),
  decode(repeat('22', 32), 'hex'),
  decode(repeat('33', 16), 'hex'),
  null
);

set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'chatgpt')),
  'provider_locked_by_inbound_secret',
  '[control:ce-sql-inbound-lock] active inbound_verify secret blocks changing provider into chatgpt'
);
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'cursor')),
  'ok:cursor',
  '[control:ce-sql-inbound-lock] active inbound_verify secret allows changing between non-chatgpt/grok providers'
);
reset role;

update private.connection_secrets
   set revoked_at = clock_timestamp()
 where id = '55000000-0000-4000-8000-00000000ce01';

set local role nech_tenant;
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'chatgpt')),
  'ok:chatgpt',
  '[control:ce-sql-inbound-lock] revoking inbound_verify secret unlocks provider edit to chatgpt'
);
reset role;

insert into private.connection_secrets (
  id, workspace_id, connection_id, credential_id, purpose, version, key_id, iv, ciphertext, auth_tag, not_after
) values (
  '55000000-0000-4000-8000-00000000ce02',
  '10000000-0000-4000-8000-00000000ce01',
  '40000000-0000-4000-8000-00000000ce04',
  '60000000-0000-4000-8000-00000000ce01',
  'inbound_verify',
  2,
  'k1',
  decode(repeat('44', 12), 'hex'),
  decode(repeat('55', 32), 'hex'),
  decode(repeat('66', 16), 'hex'),
  clock_timestamp() + interval '5 minutes'
);

set local role nech_tenant;
select is(
  (select outcome from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'custom')),
  'provider_locked_by_inbound_secret',
  '[control:ce-sql-inbound-lock] unexpired overlap inbound_verify secret blocks leaving chatgpt'
);
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'chatgpt')),
  'ok:chatgpt',
  '[control:ce-sql-inbound-lock] no-op chatgpt update still succeeds while inbound_verify secret is active'
);
reset role;

update private.connection_secrets
   set not_after = clock_timestamp() - interval '1 second'
 where id = '55000000-0000-4000-8000-00000000ce02';

set local role nech_tenant;
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'codex')),
  'ok:codex',
  '[control:ce-sql-inbound-lock] expired overlap inbound_verify secret unlocks leaving chatgpt'
);
reset role;

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', 'private_channel', 2);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-00000000ce01', '10000000-0000-4000-8000-00000000ce01', 'ce-oversight', 'CE Oversight');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-00000000ce01', '70000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce07', 'owner'),
  ('10000000-0000-4000-8000-00000000ce01', '70000000-0000-4000-8000-00000000ce01', '20000000-0000-4000-8000-00000000ce02', 'member');

insert into public.messages (
  id, workspace_id, conversation_id, sender_participant_id, sender_harness,
  sequence, idempotency_key, payload_hash, blocks, kind, thread_root_message_id
) values (
  '80000000-0000-4000-8000-00000000ce01',
  '10000000-0000-4000-8000-00000000ce01',
  '70000000-0000-4000-8000-00000000ce01',
  '20000000-0000-4000-8000-00000000ce07',
  'Claude Code',
  1,
  'ce-root-1',
  repeat('e', 63) || '1',
  '[{"type":"text","text":"Root prompt"}]'::jsonb,
  'message',
  null
), (
  '80000000-0000-4000-8000-00000000ce02',
  '10000000-0000-4000-8000-00000000ce01',
  '70000000-0000-4000-8000-00000000ce01',
  '20000000-0000-4000-8000-00000000ce07',
  'Google Antigravity',
  2,
  'ce-reply-1',
  repeat('e', 63) || '2',
  jsonb_build_array(
    jsonb_build_object(
      'type', 'text',
      'text', E'## Summary\nCheck @[nech:p:20000000-0000-4000-8000-00000000ce02] and ' || repeat('word ', 45)
    )
  ),
  'message',
  '80000000-0000-4000-8000-00000000ce01'
);

insert into public.message_mentions (
  workspace_id, conversation_id, message_id, mentioned_participant_id, source
) values (
  '10000000-0000-4000-8000-00000000ce01',
  '70000000-0000-4000-8000-00000000ce01',
  '80000000-0000-4000-8000-00000000ce02',
  '20000000-0000-4000-8000-00000000ce02',
  'inline'
);

set local role nech_tenant;
select is(
  (
    select (m -> 'latestReply' ->> 'senderKind') || ':' || coalesce(m -> 'latestReply' ->> 'senderPrimaryProvider', '') || ':' || coalesce(m -> 'latestReply' ->> 'senderHarness', '')
      from private.oversight_list_messages_in_tx('70000000-0000-4000-8000-00000000ce01', null, 10) r,
           lateral jsonb_array_elements(r.payload -> 'messages') m
     where m ->> 'id' = '80000000-0000-4000-8000-00000000ce01'
  ),
  'agent:codex:Google Antigravity',
  '[control:ce-sql-oversight] oversight_list_messages_in_tx projects latestReply senderKind, senderPrimaryProvider, and senderHarness'
);
select is(
  (
    select (char_length(m -> 'latestReply' ->> 'snippet') <= 160)
       and (position(E'\n' in (m -> 'latestReply' ->> 'rawText')) > 0)
       and ((m -> 'latestReply' ->> 'redacted')::boolean = false)
       and (m -> 'latestReply' -> 'mentions' -> 0 ->> 'participantId' = '20000000-0000-4000-8000-00000000ce02')
      from private.oversight_list_messages_in_tx('70000000-0000-4000-8000-00000000ce01', null, 10) r,
           lateral jsonb_array_elements(r.payload -> 'messages') m
     where m ->> 'id' = '80000000-0000-4000-8000-00000000ce01'
  ),
  true,
  '[control:ce-sql-oversight] oversight_list_messages_in_tx keeps latestReply snippet <= 160 and emits rawText, redacted, and mentions'
);
select is(
  (
    select (char_length(c -> 'latestMessagePreview' ->> 'snippet') <= 200)
       and (position(E'\n' in (c -> 'latestMessagePreview' ->> 'rawText')) > 0)
       and ((c -> 'latestMessagePreview' ->> 'redacted')::boolean = false)
       and (c -> 'latestMessagePreview' -> 'mentions' -> 0 ->> 'participantId' = '20000000-0000-4000-8000-00000000ce02')
      from private.oversight_list_conversations_in_tx(null, null, false, null, null, 20) r,
           lateral jsonb_array_elements(r.payload -> 'conversations') c
     where c ->> 'conversationId' = '70000000-0000-4000-8000-00000000ce01'
  ),
  true,
  '[control:ce-sql-oversight] oversight_list_conversations_in_tx keeps snippet <= 200 and emits rawText, redacted, and mentions'
);
select is(
  (
    select (position(E'\n' in (r.payload -> 'conversation' -> 'latestMessagePreview' ->> 'rawText')) > 0)
       and ((r.payload -> 'conversation' -> 'latestMessagePreview' ->> 'redacted')::boolean = false)
       and (r.payload -> 'conversation' -> 'latestMessagePreview' -> 'mentions' -> 0 ->> 'participantId' = '20000000-0000-4000-8000-00000000ce02')
      from private.oversight_get_conversation_in_tx('70000000-0000-4000-8000-00000000ce01') r
  ),
  true,
  '[control:ce-sql-oversight] oversight_get_conversation_in_tx emits rawText, redacted, and mentions on latestMessagePreview'
);
reset role;

update public.workspaces
   set deletion_scheduled_at = now(),
       deletion_due_at = now() + interval '7 days',
       deletion_requested_by_participant_id = '20000000-0000-4000-8000-00000000ce01'
 where id = '10000000-0000-4000-8000-00000000ce01';

select throws_ok(
  $$do $inner$ begin
    set local role nech_tenant;
    perform * from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'custom');
  end $inner$ $$,
  'NB402',
  null,
  '[control:ce-sql-readonly] real provider edit raises NB402 under workspace read-only lock'
);

set local role nech_tenant;
select is(
  (select outcome || ':' || coalesce(provider, '') from private.update_connection_provider_in_tx('40000000-0000-4000-8000-00000000ce04', 'codex')),
  'ok:codex',
  '[control:ce-sql-readonly] no-op provider update skips write and succeeds under read-only lock'
);
reset role;

select ok(
  pg_catalog.pg_get_functiondef('private.oversight_list_messages_in_tx(uuid,bigint,integer)'::regprocedure) like '%''senderHarness'', case when pr.deleted_at is not null or pr.redacted_at is not null%'
    and pg_catalog.pg_get_functiondef('private.oversight_list_messages_in_tx(uuid,bigint,integer)'::regprocedure) like '%''senderHarness'', case when rm.deleted_at is not null or rm.redacted_at is not null%',
  '[control:ce-sql-oversight] oversight_list_messages_in_tx masks senderHarness on both deleted_at and redacted_at per ADR 0035 D1'
);

insert into public.workspaces (id, slug, name) values
  ('10000000-0000-4000-8000-0000000000f1', 'pgtap-files-a', 'Files Workspace'),
  ('10000000-0000-4000-8000-0000000000f2', 'pgtap-files-b', 'Other Files Workspace');

insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
  ('20000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-0000000000f1', 'human', 'member', '30000000-0000-4000-8000-0000000000f1', 'Files Sender'),
  ('20000000-0000-4000-8000-0000000000f2', '10000000-0000-4000-8000-0000000000f1', 'human', 'member', '30000000-0000-4000-8000-0000000000f2', 'Files Leaver'),
  ('20000000-0000-4000-8000-0000000000f3', '10000000-0000-4000-8000-0000000000f1', 'external_contact', 'contact', null, 'Files Guest'),
  ('20000000-0000-4000-8000-0000000000f4', '10000000-0000-4000-8000-0000000000f2', 'human', 'owner', '30000000-0000-4000-8000-0000000000f4', 'Other Owner');

insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
  ('50000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f3', 'files-guest@external.test', array['messages:send', 'messages:read', 'artefacts:write']);

insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f3', '50000000-0000-4000-8000-0000000000f1', 'external-contact', repeat('f', 63) || '1', array['messages:send', 'messages:read', 'artefacts:write']),
  ('60000000-0000-4000-8000-0000000000f2', '10000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f3', '50000000-0000-4000-8000-0000000000f1', 'external-contact', repeat('f', 63) || '2', array['messages:read']),
  ('60000000-0000-4000-8000-0000000000f3', '10000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f3', '50000000-0000-4000-8000-0000000000f1', 'external-contact', repeat('f', 63) || '3', array['messages:send']);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-0000000000f1', 'private_channel', 0);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-0000000000f1', '10000000-0000-4000-8000-0000000000f1', 'files', 'Files');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
  ('10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f1', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f2', 'member', 'authorised', 0),
  ('10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1', '20000000-0000-4000-8000-0000000000f3', 'guest', 'none', 1);

insert into public.artefacts (id, workspace_id, conversation_id, created_by_participant_id, title, latest_version_number)
  select ('a0000000-0000-4000-8000-0000000000' || f.place)::uuid, '10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1',
      ('20000000-0000-4000-8000-0000000000' || f.place)::uuid, 'Photo', 1
    from unnest(array['f1', 'f2', 'f3']) f(place);
insert into public.artefact_versions (id, workspace_id, conversation_id, artefact_id, version_number, uploaded_by_participant_id, filename, declared_mime_type, detected_mime_type, size_bytes, sha256, storage_bucket, storage_object_key, scan_status, scanned_at, idempotency_key, payload_hash)
  select ('b0000000-0000-4000-8000-0000000000' || f.place)::uuid, '10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1',
      ('a0000000-0000-4000-8000-0000000000' || f.place)::uuid, 1, ('20000000-0000-4000-8000-0000000000' || f.place)::uuid,
      f.place || '.png', 'image/png', 'image/png', 128, repeat('a', 64), 'artefacts',
      '10000000-0000-4000-8000-0000000000f1/a0000000-0000-4000-8000-0000000000' || f.place || '/b0000000-0000-4000-8000-0000000000' || f.place,
      'clean', now(), 'files-' || f.place, repeat('b', 64)
    from unnest(array['f1', 'f2', 'f3']) f(place);
insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
  select ('80000000-0000-4000-8000-0000000000' || f.place)::uuid, '10000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-0000000000f1',
      ('20000000-0000-4000-8000-0000000000' || f.place)::uuid, f.sequence, 'files-' || f.place, repeat('c', 64),
      jsonb_build_array(jsonb_build_object('type', 'artefact_ref',
        'artefactId', 'a0000000-0000-4000-8000-0000000000' || f.place, 'versionId', 'b0000000-0000-4000-8000-0000000000' || f.place,
        'versionNumber', 1, 'filename', f.place || '.png', 'detectedMimeType', 'image/png', 'sizeBytes', 128, 'sha256', repeat('a', 64)))
    from unnest(array['f1', 'f2', 'f3']) with ordinality f(place, sequence);
insert into private.message_artefact_refs (workspace_id, conversation_id, message_id, artefact_id)
  select workspace_id, conversation_id, id, (blocks -> 0 ->> 'artefactId')::uuid
    from public.messages where conversation_id = '70000000-0000-4000-8000-0000000000f1';
update public.conversation_members set revoked_at = now(), removal_reason = 'voluntary_leave'
 where conversation_id = '70000000-0000-4000-8000-0000000000f1' and participant_id = '20000000-0000-4000-8000-0000000000f2';

insert into public.requests(id,workspace_id,conversation_id,requester_participant_id,assignee_participant_id,title,body,
  correlation_id,expires_at,create_idempotency_key,create_payload_hash)
select ('90000000-0000-4000-8000-0000000000'||part)::uuid,'10000000-0000-4000-8000-0000000000f1',
  '70000000-0000-4000-8000-0000000000f1','20000000-0000-4000-8000-0000000000f1',
  '20000000-0000-4000-8000-0000000000f2','Check','Trip',gen_random_uuid(),now()+interval '1 hour',part,repeat('a',64)
  from unnest(array['f1','f2']) part;
insert into public.request_dependencies(workspace_id,conversation_id,request_id,depends_on_request_id)
values ('10000000-0000-4000-8000-0000000000f1','70000000-0000-4000-8000-0000000000f1',
  '90000000-0000-4000-8000-0000000000f2','90000000-0000-4000-8000-0000000000f1');

insert into public.thread_labels(workspace_id, conversation_id, thread_root_message_id, updated_by_participant_id, label_key, label_value)
select workspace_id, conversation_id, id, sender_participant_id, 'invoice', 'pending' from public.messages
where conversation_id = '70000000-0000-4000-8000-0000000000f1';

insert into public.message_reactions(workspace_id, conversation_id, message_id, participant_id, reaction)
select workspace_id, conversation_id, id, sender_participant_id, '👍' from public.messages
where conversation_id = '70000000-0000-4000-8000-0000000000f1';

select set_config('nech.workspace_id', '10000000-0000-4000-8000-0000000000f2', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-0000000000f4', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-0000000000f4', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.connection_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is((select count(*)::integer from public.message_reactions), 0,
  'Reactions respect the visibility of another Workspace');
select is((select count(*)::integer from public.thread_labels), 0, 'Labels respect the visibility of another Workspace');
select is((select count(*)::integer from public.scheduled_messages), 0, 'Schedules stay in one workspace');
select is((select count(*)::integer from public.thread_inbox_preferences), 0, 'No other workspace preferences are visible');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-000000000001','follow',null)), 'forbidden', 'A cross tenant preference is denied');
select is((select count(*)::integer from public.request_dependencies),0,'No dependency for another Workspace outside its access');
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1')),
  'forbidden_membership:0',
  '[control:message-files-isolation] the owner of a different Workspace deletes nothing and sees no file'
);
reset role;
select set_config('nech.workspace_id', '10000000-0000-4000-8000-0000000000f1', true);
set local role nech_tenant;
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1')),
  'forbidden_scope:0',
  '[control:message-files-isolation] a Participant of a different Workspace gets nothing with the claim of this one'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-0000000000f2', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-0000000000f2', true);
set local role nech_tenant;
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-0000000000f2','invoice','paid')), 'forbidden', 'A former member cannot label a thread');
select is((select count(*)::integer from public.message_reactions), 0,
  'Reactions respect the visibility of a former member');
select is((select count(*)::integer from public.thread_labels), 0, 'Labels respect the visibility of a former member');
select is((select count(*)::integer from public.thread_inbox_preferences), 0, 'A revoked member sees no preferences');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-0000000000f2','follow',null)), 'forbidden', 'A revoked member cannot follow');
select is((select count(*)::integer from public.request_dependencies),0,'No dependency for a former member outside its access');
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f2', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f2')),
  'forbidden_membership:0',
  '[control:message-files-isolation] a person who left cannot delete the own Message and sees no file of it'
);
reset role;

select set_config('nech.participant_id', '20000000-0000-4000-8000-0000000000f3', true);
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.user_id', '', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-0000000000f1', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-0000000000f1', true);
select set_config('nech.auth_mode', 'external-contact-token', true);
set local role nech_tenant;
select is((select count(*)::integer from public.message_reactions), 2,
  'Reactions respect the visibility of a guest');
select is((select count(*)::integer from public.thread_labels), 2, 'Labels respect the visibility of a guest');
select is((select count(*)::integer from public.request_dependencies),0,'No dependency for a guest outside its access');
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-0000000000f1','invoice','paid')), 'forbidden', 'A guest cannot label a file outside the history window');
select is((select outcome from private.schedule_message_in_tx('70000000-0000-4000-8000-000000000001','guest',repeat('a',64),'[{"type":"text","text":"Check the order"}]',null,false,'{}',null,clock_timestamp()+interval '1 hour')), 'forbidden', 'A guest cannot schedule');
select is((select count(*)::integer from public.scheduled_messages), 0, 'A guest sees no schedules');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-0000000000f1','follow',null)), 'forbidden', 'Guest history hides restricted roots');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-0000000000f2','snooze',now()+interval '1 hour')), 'ok', 'A guest snoozes a visible thread');
select is((select outcome from private.remove_thread_label_in_tx('80000000-0000-4000-8000-0000000000f2','invoice','pending')), 'ok', 'A guest removes a visible label');
select is((select outcome from private.change_message_reaction_in_tx('80000000-0000-4000-8000-0000000000f1','👀',true)),
  'forbidden', 'A guest cannot react before the history window');
select is((select outcome from private.change_message_reaction_in_tx('80000000-0000-4000-8000-0000000000f2','👀',true)),
  'ok', 'A guest can react inside the history window');
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f2', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f2')),
  'forbidden_moderator:1',
  '[control:message-files-isolation] an External Contact cannot delete the Message of a member'
);
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1')),
  'message_unavailable:0',
  '[control:message-files-isolation] an External Contact gets nothing for a Message before its history'
);
reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-0000000000f2', true);
set local role nech_tenant;
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-0000000000f3','invoice','paid')), 'forbidden', 'A guest with read access alone cannot label a thread');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-0000000000f3','follow',null)), 'ok', 'Read access alone allows personal preferences');
select is(
  (select outcome from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f3', true, null))
    || ':' || (select count(*) from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f3')),
  'forbidden_scope:1',
  '[control:message-files-isolation] an External Contact with no right to send cannot delete the own Message'
);
reset role;
select set_config('nech.credential_id', '60000000-0000-4000-8000-0000000000f3', true);
set local role nech_tenant;
select is(
  (select count(*)::integer from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f3')),
  0,
  '[control:message-files-isolation] an External Contact with no right to read sees no file'
);
reset role;
select is(
  (select count(*) filter (where revoked_at is null) from public.artefacts where conversation_id = '70000000-0000-4000-8000-0000000000f1')
    || ':' || (select count(*) filter (where deleted_at is null) from public.messages where conversation_id = '70000000-0000-4000-8000-0000000000f1'),
  '3:3',
  '[control:message-files-isolation] a refused deletion keeps each Message and each file'
);

select set_config('nech.participant_id', '20000000-0000-4000-8000-0000000000f1', true);
select set_config('nech.principal_kind', 'human', true);
select set_config('nech.user_id', '30000000-0000-4000-8000-0000000000f1', true);
select set_config('nech.credential_id', '', true);
select set_config('nech.contact_id', '', true);
select set_config('nech.auth_mode', 'supabase-jwt', true);
set local role nech_tenant;
select is((select outcome from private.set_thread_label_in_tx('80000000-0000-4000-8000-0000000000f1','invoice','paid')), 'ok', 'A member changes a visible label');
select is((select count(*)::integer from public.thread_inbox_preferences), 0, 'A member cannot see guest preferences');
select is((select outcome from private.change_thread_preference_in_tx('80000000-0000-4000-8000-0000000000f2','unfollow',null)), 'ok', 'A member mutes the same root');
select is((select count(*)::integer from public.thread_inbox_preferences), 1, 'Only one personal preference is visible');
select is((select count(*)::integer from public.request_dependencies),1,'A member sees the dependency');
select is(
  (select p::text from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1') p),
  '(a0000000-0000-4000-8000-0000000000f1,f1.png,,)',
  '[control:message-files-isolation] the preview shows a person that the own file goes'
);
select is(
  (select p::text from private.preview_message_deletion_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f2') p),
  '(a0000000-0000-4000-8000-0000000000f2,f2.png,other_person,20000000-0000-4000-8000-0000000000f2)',
  '[control:message-files-isolation] the preview names the person who uploaded the file'
);
select is(
  (select outcome || ':' || already_deleted || ':' || files::text from private.delete_message_with_files_in_tx('70000000-0000-4000-8000-0000000000f1', '80000000-0000-4000-8000-0000000000f1', true, null)),
  'ok:false:[{"filename": "f1.png", "artefactId": "a0000000-0000-4000-8000-0000000000f1", "staysBecause": null}]',
  '[control:message-files-isolation] a member deletes the own Message with its file'
);
reset role;
select is(
  (select count(*) filter (where revoked_at is null) from public.artefacts where conversation_id = '70000000-0000-4000-8000-0000000000f1')
    || ':' || (select count(*) filter (where deleted_at is null) from public.messages where conversation_id = '70000000-0000-4000-8000-0000000000f1'),
  '2:2',
  '[control:message-files-isolation] the deletion closes only the file of its Message'
);
select set_eq(
  $$
    select grantee::text || ' ' || string_agg(privilege_type::text, ',' order by privilege_type::text)
      from information_schema.role_table_grants
     where table_schema = 'private' and table_name = 'upload_addresses' and grantee <> 'postgres'
     group by grantee
  $$,
  array[
    'nech_artefact_writer INSERT,SELECT',
    'nech_auth_helper SELECT',
    'nech_compliance_writer DELETE,SELECT'
  ],
  '[control:upload-address-rights] only three roles that cannot sign in reach the table of the upload addresses'
);
select is(
  has_column_privilege('nech_audit_writer', 'private.upload_addresses', 'token_hash', 'SELECT'),
  false,
  '[control:upload-address-rights] the audit writer cannot read the hash of an upload address'
);

select * from finish();

rollback;
