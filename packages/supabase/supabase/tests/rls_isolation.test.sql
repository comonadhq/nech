begin;

select plan(75);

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
  14,
  '[control:pgtap-workspace-isolation] all 14 M1 tables enable and force RLS'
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
    where rolname in ('nech_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer')
      and rolsuper = false
      and rolbypassrls = false
      and rolinherit = false
  ),
  6,
  'all 6 restricted roles lack superuser, bypassrls, and inherit'
);

select is(
  (
    select count(*)::integer
    from pg_tables
    where schemaname in ('public', 'private')
      and tableowner in ('nech_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader', 'nech_auth_helper', 'nech_audit_writer')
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
      and pg_get_userbyid(p.proowner) not in ('nech_auth_helper', 'nech_audit_writer')
  ),
  0,
  'every private SECURITY DEFINER function is owned by nech_auth_helper or nech_audit_writer'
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
      and grantee in ('anon', 'authenticated', 'nech_runtime', 'nech_tenant', 'nech_worker')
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

insert into public.connections (id, workspace_id, participant_id, transport, provider) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'mcp', 'chatgpt');

insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'guest@external.test', array['messages:send', 'messages:read']);

insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000001', null, 'machine', 'pgtap_agent_hash', array['messages:send', 'messages:read']),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', null, '50000000-0000-4000-8000-000000000001', 'external-contact', 'pgtap_guest_hash', array['messages:send', 'messages:read']);

insert into public.conversations (id, workspace_id, kind, last_sequence) values
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'public_channel', 1),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'private_channel', 1),
  ('70000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'public_channel', 1);

insert into public.channels (conversation_id, workspace_id, slug, name) values
  ('70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'general', 'General'),
  ('70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'private-a', 'Private A'),
  ('70000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'general', 'General B');

insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'member'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'guest'),
  ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'owner'),
  ('10000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000004', 'owner');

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
    values ('10000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 2, 'bad-fk', 'h', '[]'::jsonb)$$,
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
  $$insert into public.deliveries (workspace_id, outbox_id, message_id, recipient_participant_id)
    values ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002')$$,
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

grant usage on schema extensions to nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader;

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
  $$select * from private.lookup_credential('pgtap_agent_hash')$$,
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

update public.contacts set revoked_at = now() where id = '50000000-0000-4000-8000-000000000001';
select set_config('nech.principal_kind', 'external-contact', true);
select set_config('nech.participant_id', '20000000-0000-4000-8000-000000000003', true);
select set_config('nech.credential_id', '60000000-0000-4000-8000-000000000002', true);
select set_config('nech.contact_id', '50000000-0000-4000-8000-000000000001', true);
set local role nech_tenant;
select is((select count(*)::integer from public.messages), 0, 'revoked external contact immediately sees 0 messages');
reset role;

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
select is((select count(*)::integer from private.lookup_credential('pgtap_agent_hash')), 0, 'lookup_credential excludes revoked credentials');
select is((select count(*)::integer from private.list_human_workspaces('30000000-0000-4000-8000-000000000001')), 0, 'list_human_workspaces excludes revoked human participants');
reset role;

select * from finish();

rollback;
