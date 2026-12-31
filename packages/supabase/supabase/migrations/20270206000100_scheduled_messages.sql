set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.workspaces, public.participants, public.conversations, public.messages in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create table if not exists public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  sender_participant_id uuid not null,
  source_connection_id uuid,
  thread_root_message_id uuid,
  broadcast_to_channel boolean not null default false,
  blocks jsonb not null check (util.are_valid_client_text_blocks(blocks)),
  mention_participant_ids uuid[] not null default '{}'::uuid[],
  sender_harness text,
  send_at timestamptz not null,
  idempotency_key text not null check (length(idempotency_key) between 1 and 256 and idempotency_key ~ '[^[:space:]]'),
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending' check (status in ('pending','sent','held','cancelled','failed')),
  sent_message_id uuid,
  sent_at timestamptz,
  held_pending_answer_id uuid,
  held_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by_participant_id uuid,
  failed_at timestamptz,
  failure_reason text check (failure_reason in ('sender_revoked','connection_revoked','scope_revoked','membership_ended',
    'conversation_archived','thread_deleted','workspace_locked','policy_blocked','invalid_mentions')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id) references public.workspaces(id) on delete cascade,
  unique (workspace_id, sender_participant_id, idempotency_key),
  foreign key (workspace_id, conversation_id) references public.conversations(workspace_id, id) on delete cascade,
  foreign key (workspace_id, sender_participant_id) references public.participants(workspace_id, id) on delete cascade,
  foreign key (workspace_id, conversation_id, thread_root_message_id) references public.messages(workspace_id, conversation_id, id) on delete cascade,
  check (not broadcast_to_channel or thread_root_message_id is not null),
  check (cardinality(mention_participant_ids) <= 50 and array_position(mention_participant_ids, null) is null),
  check ((status = 'sent') = (sent_message_id is not null) and (status = 'sent') = (sent_at is not null)),
  check ((status = 'held') = (held_pending_answer_id is not null) and (status = 'held') = (held_at is not null)),
  check ((status = 'cancelled') = (cancelled_by_participant_id is not null) and (status = 'cancelled') = (cancelled_at is not null)),
  check ((status = 'failed') = (failure_reason is not null) and (status = 'failed') = (failed_at is not null))
);
create index if not exists scheduled_messages_due_idx on public.scheduled_messages(send_at,id) where status = 'pending';
create index if not exists scheduled_messages_sender_idx on public.scheduled_messages(workspace_id,sender_participant_id,status,send_at);
create index if not exists scheduled_messages_conversation_idx on public.scheduled_messages(workspace_id,conversation_id,status,send_at);

alter table public.scheduled_messages enable row level security;
alter table public.scheduled_messages force row level security;
revoke all on table public.scheduled_messages from public, anon, authenticated, service_role;
grant select on table public.scheduled_messages to nech_tenant;
grant select, insert, update on table public.scheduled_messages to nech_message_writer;
grant select, delete on table public.scheduled_messages to nech_compliance_writer;
create or replace trigger scheduled_messages_billing_guard after insert on public.scheduled_messages
  for each row execute function private.billing_guard_write();

drop policy if exists scheduled_messages_private on public.scheduled_messages;
create policy scheduled_messages_private on public.scheduled_messages for select to nech_tenant using (
  workspace_id = (select private.current_workspace_id() as current_workspace_id)
  and (select private.has_scope('messages:read') as has_scope)
  and (select private.current_principal_kind() as current_principal_kind) = any (array['human','machine'])
  and (sender_participant_id = (select private.current_participant_id() as current_participant_id) or (
    (select private.current_principal_kind() as current_principal_kind) = 'human' and exists (
      select 1 from public.participants p where p.workspace_id = scheduled_messages.workspace_id
        and p.id = scheduled_messages.sender_participant_id and p.kind = 'agent'
        and private.may_act_as_participant((select private.current_participant_id() as current_participant_id),null::text,p.kind,p.owner_participant_id)
    )
  ))
);
drop policy if exists scheduled_messages_writer on public.scheduled_messages;
create policy scheduled_messages_writer on public.scheduled_messages for all to nech_message_writer
  using (true) with check (workspace_id = private.current_workspace_id());
drop policy if exists scheduled_messages_compliance on public.scheduled_messages;
create policy scheduled_messages_compliance on public.scheduled_messages for all to nech_compliance_writer
  using (workspace_id = private.current_workspace_id());

grant execute on function private.may_act_as_participant(uuid,text,text,uuid) to nech_message_writer;
grant execute on function private.is_workspace_writable(uuid) to nech_message_writer;
grant execute on function private.append_or_hold_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,uuid,text,uuid[],uuid,uuid,text) to nech_message_writer;

create or replace function private.lock_scheduling_caller()
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
begin
  if private.current_principal_kind() not in ('human','machine') or private.is_active_principal() is not true
    or (private.current_principal_kind() = 'machine' and (
      private.lock_active_credential(w,private.current_credential_id()) is not true
      or private.lock_active_connection(w,private.current_connection_id()) is not true)) then
    return false;
  end if;
  perform 1 from public.participants where workspace_id = w and id = private.current_participant_id()
    and kind <> 'external_contact' and revoked_at is null for share;
  return found and private.has_scope('messages:send');
end $$;

create or replace function private.check_scheduled_target(
  c uuid, root uuid, broadcast boolean, mentions uuid[]
)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  chat_kind text;
begin
  perform 1 from public.contacts ct where ct.workspace_id = w and ct.participant_id = any(mentions) order by ct.id for share;
  perform 1 from public.participants a where a.workspace_id = w and a.id = any(mentions) order by a.id for share;
  select v.kind into chat_kind from public.conversations v where v.workspace_id = w and v.id = c and v.archived_at is null for no key update;
  if not found then return 'conversation_archived'; end if;
  if broadcast and (root is null or chat_kind not in ('public_channel','private_channel')) then return 'policy_blocked'; end if;
  perform 1 from public.conversation_members m where m.workspace_id = w and m.conversation_id = c
    and (m.participant_id = p or m.participant_id = any(mentions) or chat_kind = 'dm') order by m.participant_id for share;
  if not exists (select 1 from public.conversation_members m where m.workspace_id = w and m.conversation_id = c
      and m.participant_id = p and m.revoked_at is null and m.role <> 'guest')
     or (chat_kind = 'dm' and not exists (
      select 1 from public.conversation_members m join public.participants a on a.workspace_id = w and a.id = m.participant_id
      where m.workspace_id = w and m.conversation_id = c and m.participant_id <> p and m.revoked_at is null and a.revoked_at is null
     )) then return 'membership_ended'; end if;
  if root is not null then
    perform 1 from public.messages m where m.workspace_id = w and m.conversation_id = c and m.id = root
      and m.thread_root_message_id is null and m.deleted_at is null and m.redacted_at is null for share;
    if not found or not private.is_message_visible_to_principal(w,c,root)
       or not private.reaction_files_visible(c,root) then return 'thread_deleted'; end if;
  end if;
  if exists (select 1 from pg_catalog.unnest(mentions) t where not exists (
    select 1 from public.conversation_members m join public.participants a on a.workspace_id = w and a.id = m.participant_id
     where m.workspace_id = w and m.conversation_id = c and m.participant_id = t
       and m.revoked_at is null and a.revoked_at is null and (a.kind <> 'external_contact' or exists (
         select 1 from public.contacts ct where ct.workspace_id = w and ct.participant_id = t and ct.status = 'active' and ct.revoked_at is null
       ))
  )) then return 'invalid_mentions'; end if;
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
  if private.lock_scheduling_caller() is not true then return next; return; end if;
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

create or replace function private.cancel_scheduled_message_in_tx(p_scheduled_message_id uuid)
returns table(outcome text) language plpgsql security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  entry public.scheduled_messages%rowtype;
begin
  outcome := 'forbidden';
  if private.lock_scheduling_caller() is not true then return next; return; end if;
  select s.* into entry from public.scheduled_messages s where s.workspace_id=w and s.id=p_scheduled_message_id for update;
  if not found then return next; return; end if;
  if entry.sender_participant_id <> p then
    perform 1 from public.participants a where a.workspace_id=w and a.id=entry.sender_participant_id and a.kind='agent'
      and private.current_principal_kind()='human' and private.may_act_as_participant(p,null,a.kind,a.owner_participant_id) for share;
    if not found then return next; return; end if;
  end if;
  if entry.status='pending' then
    update public.scheduled_messages set status='cancelled', cancelled_at=clock_timestamp(), cancelled_by_participant_id=p,
      updated_at=clock_timestamp() where id=entry.id and status='pending';
  end if;
  return query select case when entry.status in ('pending','cancelled') then 'ok' else 'conflict' end;
end $$;

create or replace function private.lock_scheduled_connection(w uuid,p uuid,c uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  token_id uuid;
  allowed boolean;
begin
  select a.id, 'messages:send'=any(a.scopes) into token_id,allowed from private.credentials a
    where a.workspace_id=w and a.connection_id=c and a.participant_id=p and a.principal_kind='machine'
      and a.revoked_at is null and (a.expires_at is null or a.expires_at>clock_timestamp())
    order by a.created_at desc,a.id limit 1 for share;
  if not private.lock_active_connection(w,c) or token_id is null then return 'connection_revoked'; end if;
  if allowed is not true then return 'scope_revoked'; end if;
  perform pg_catalog.set_config('nech.credential_id',token_id::text,true);
  return null;
end $$;

create or replace function private.scheduled_pending_answer(c uuid,k text)
returns uuid language sql volatile security definer set search_path = '' as $$
  select a.id from private.pending_answers a
   where a.workspace_id=private.current_workspace_id() and a.agent_participant_id=private.current_participant_id()
     and a.conversation_id=c and a.status='waiting' and k=any(a.more_keys || a.idempotency_key)
   order by a.created_at desc limit 1
$$;

create or replace function private.process_scheduled_message_in_tx(p_scheduled_message_id uuid)
returns table(outcome text, workspace_id uuid, outbox_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  s public.scheduled_messages%rowtype;
  sender public.participants%rowtype;
  problem text;
  k text := 'scheduled:' || p_scheduled_message_id;
  result record;
  held_id uuid;
begin
  select a.* into s from public.scheduled_messages a
    where a.id=p_scheduled_message_id and a.status='pending' and a.send_at<=now() for update skip locked;
  if not found then return; end if;
  workspace_id := s.workspace_id;
  perform pg_catalog.set_config('nech.workspace_id',s.workspace_id::text,true),
    pg_catalog.set_config('nech.participant_id',s.sender_participant_id::text,true),
    pg_catalog.set_config('nech.principal_kind',case when s.source_connection_id is null then 'human' else 'machine' end,true),
    pg_catalog.set_config('nech.connection_id',coalesce(s.source_connection_id::text,''),true),
    pg_catalog.set_config('nech.user_id','',true),pg_catalog.set_config('nech.credential_id','',true),
    pg_catalog.set_config('nech.auth_mode','supabase-jwt',true);
  if s.source_connection_id is not null then
    problem := private.lock_scheduled_connection(s.workspace_id,s.sender_participant_id,s.source_connection_id);
  end if;
  select a.* into sender from public.participants a where a.workspace_id=s.workspace_id and a.id=s.sender_participant_id
    and a.revoked_at is null for share;
  if not found or sender.kind='external_contact' or (sender.kind='human')<>(s.source_connection_id is null) then
    problem := 'sender_revoked';
  elsif private.is_workspace_writable(s.workspace_id) is not true then
    problem := 'workspace_locked';
  elsif problem is null then
    perform pg_catalog.set_config('nech.user_id',coalesce(sender.user_id::text,''),true);
    if private.has_scope('messages:send') is not true then
      problem := 'scope_revoked';
    else
      problem := private.check_scheduled_target(s.conversation_id,s.thread_root_message_id,s.broadcast_to_channel,s.mention_participant_ids);
    end if;
  end if;
  if problem is null then
    begin
      select * into result from private.append_or_hold_message_in_tx(
        s.conversation_id,k,s.payload_hash,s.blocks,s.thread_root_message_id,s.broadcast_to_channel,
        s.mention_participant_ids,null,null,null,null,null,null,s.sender_harness);
      if result.outcome='ok' and result.message_id is not null then
        update public.scheduled_messages set status='sent',sent_at=result.posted_at,sent_message_id=result.message_id,
          updated_at=clock_timestamp() where id=s.id and status='pending';
        return query select 'sent',s.workspace_id,result.outbox_id; return;
      elsif result.outcome='waits_for_person' then
        held_id := private.scheduled_pending_answer(s.conversation_id,k);
        if held_id is null then raise exception 'Missing pending answer'; end if;
        update public.scheduled_messages set status='held',held_at=clock_timestamp(),held_pending_answer_id=held_id,
          updated_at=clock_timestamp() where id=s.id and status='pending';
        return query select 'held',s.workspace_id,null::uuid; return;
      end if;
      problem := case result.outcome
        when 'invalid_mention_target' then 'invalid_mentions'
        when 'forbidden_membership' then 'membership_ended'
        when 'forbidden_participant' then 'sender_revoked'
        when 'forbidden_connection' then 'connection_revoked'
        when 'forbidden_credential' then 'connection_revoked'
        when 'forbidden_scope' then 'scope_revoked'
        when 'deleted_thread_root' then 'thread_deleted'
        when 'conversation_archived' then 'conversation_archived'
        else 'policy_blocked' end;
      raise exception using errcode='NS409';
    exception
      when sqlstate 'NS409' then null;
      when sqlstate 'NB409' then problem := 'policy_blocked';
      when sqlstate 'NB402' then problem := 'workspace_locked';
    end;
  end if;
  update public.scheduled_messages set status='failed',failed_at=clock_timestamp(),failure_reason=problem,
    updated_at=clock_timestamp() where id=s.id and status='pending';
  return query select 'failed',s.workspace_id,null::uuid;
end $$;

create or replace function private.sweep_due_scheduled_messages_in_tx(p_limit integer)
returns table(outcome text,workspace_id uuid,outbox_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
begin
  for target in select s.id from public.scheduled_messages s
    where s.status='pending' and s.send_at<=now()
    order by s.send_at,s.id limit least(50,greatest(1,p_limit)) for update skip locked
  loop
    begin
      return query select * from private.process_scheduled_message_in_tx(target);
    exception when others then
      return query select 'retry',null::uuid,null::uuid;
    end;
  end loop;
end $$;

grant create on schema private to nech_message_writer;
alter function private.lock_scheduling_caller() owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.lock_scheduling_caller() from public, anon, authenticated, service_role;

grant create on schema private to nech_message_writer;
alter function private.check_scheduled_target(uuid,uuid,boolean,uuid[]) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.check_scheduled_target(uuid,uuid,boolean,uuid[]) from public, anon, authenticated, service_role;

grant create on schema private to nech_message_writer;
alter function private.schedule_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,timestamptz,timestamptz) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.schedule_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,timestamptz,timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.schedule_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,timestamptz,timestamptz) to nech_tenant;

grant create on schema private to nech_message_writer;
alter function private.cancel_scheduled_message_in_tx(uuid) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.cancel_scheduled_message_in_tx(uuid) from public, anon, authenticated, service_role;
grant execute on function private.cancel_scheduled_message_in_tx(uuid) to nech_tenant;

grant create on schema private to nech_auth_helper;
alter function private.lock_scheduled_connection(uuid,uuid,uuid) owner to nech_auth_helper;
revoke create on schema private from nech_auth_helper;
revoke all on function private.lock_scheduled_connection(uuid,uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function private.lock_scheduled_connection(uuid,uuid,uuid) to nech_message_writer;

grant create on schema private to nech_knowledge_writer;
alter function private.scheduled_pending_answer(uuid,text) owner to nech_knowledge_writer;
revoke create on schema private from nech_knowledge_writer;
revoke all on function private.scheduled_pending_answer(uuid,text) from public, anon, authenticated, service_role;
grant execute on function private.scheduled_pending_answer(uuid,text) to nech_message_writer;

grant create on schema private to nech_message_writer;
alter function private.process_scheduled_message_in_tx(uuid) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.process_scheduled_message_in_tx(uuid) from public, anon, authenticated, service_role;
grant execute on function private.process_scheduled_message_in_tx(uuid) to nech_worker;

grant create on schema private to nech_message_writer;
alter function private.sweep_due_scheduled_messages_in_tx(integer) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.sweep_due_scheduled_messages_in_tx(integer) from public, anon, authenticated, service_role;
grant execute on function private.sweep_due_scheduled_messages_in_tx(integer) to nech_worker;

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
    'public.scheduled_messages', 'private.upload_addresses',
    'private.pending_answers', 'private.answer_permissions', 'private.oversight_read_receipts',
    'private.mcp_event_deliveries', 'private.mcp_event_subscriptions',
    'private.ai_usage_events', 'public.handoff_memories', 'public.memory_conflicts', 'public.memory_versions',
    'public.memory_records', 'public.knowledge_responses', 'private.adapter_delivery_attempts', 'private.adapter_replays',
    'public.handoff_transitions', 'public.handoff_items', 'public.handoff_exports', 'private.adapter_link_codes',
    'private.adapter_credentials', 'public.request_transitions', 'public.request_responses', 'public.usage_storage',
    'public.usage_counters', 'public.usage_limits', 'private.oauth_refresh_tokens', 'public.billing_subscriptions',
    'private.oauth_authorization_codes', 'private.connection_secrets', 'private.billing_retired_subscriptions',
    'public.adapter_deliveries', 'private.billing_webhook_events', 'private.delivery_attempts', 'public.deliveries',
    'public.adapter_bindings', 'private.stream_tickets', 'public.inbox_items', 'public.adapters', 'public.outbox_events',
    'public.request_dependencies', 'public.thread_inbox_preferences', 'public.thread_labels', 'public.message_reactions', 'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
    'public.message_mentions', 'private.webhook_replays', 'public.audit_events', 'public.approval_decisions',
    'private.message_artefact_refs', 'private.contact_history_selections', 'public.conversation_members',
    'private.policy_buckets', 'private.workflow_budgets', 'private.held_wakes',
    'private.credentials', 'public.connections', 'private.contact_rate_limits', 'public.contacts', 'public.invitations',
    'public.approvals', 'public.messages',
    'public.handoffs', 'public.knowledge_requests', 'public.artefact_versions', 'public.artefacts',
    'private.workspace_connect_limits', 'public.policies', 'public.channels', 'public.requests',
    'public.workspace_exports', 'public.workspace_retention_settings', 'public.conversations', 'public.participants'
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

reset lock_timeout;
