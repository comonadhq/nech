set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.workspaces, public.participants in share row exclusive mode;
      lock table public.messages, private.pending_answers in access exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create table if not exists public.message_reactions (
  workspace_id uuid not null,
  conversation_id uuid not null,
  message_id uuid not null,
  participant_id uuid not null,
  reaction text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, message_id, participant_id, reaction),
  constraint message_reactions_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint message_reactions_message_fkey foreign key (workspace_id, conversation_id, message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint message_reactions_participant_fkey foreign key (workspace_id, participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint message_reactions_token check (char_length(reaction) between 1 and 32
    and reaction !~ U&'[\0001-\0020\007f-\00a0\1680\2000-\200a\2028\2029\202f\205f\3000\feff]')
);

alter table public.message_reactions enable row level security;
alter table public.message_reactions force row level security;
revoke all on table public.message_reactions from public, anon, authenticated, service_role;
grant select on table public.message_reactions to nech_tenant;
grant select, insert, delete on table public.message_reactions to nech_message_writer;

drop trigger if exists message_reactions_billing_guard on public.message_reactions;
create trigger message_reactions_billing_guard after insert on public.message_reactions
  for each row execute function private.billing_guard_write();

grant execute on function private.is_version_in_member_window(uuid, uuid, uuid, uuid) to nech_message_writer;

create or replace function private.reaction_files_visible(p_conversation_id uuid, p_message_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_message_visible_to_principal(private.current_workspace_id(),p_conversation_id,p_message_id) and not exists (
    select 1 from public.messages m
      cross join lateral pg_catalog.jsonb_array_elements(m.blocks) b
     where m.workspace_id = private.current_workspace_id()
       and m.conversation_id = p_conversation_id and m.id = p_message_id
       and b->>'type' = 'artefact_ref'
       and not private.is_version_in_member_window(m.workspace_id, m.conversation_id,
         private.current_participant_id(), (b->>'versionId')::uuid)
  )
$$;

drop policy if exists message_reactions_select_member on public.message_reactions;
create policy message_reactions_select_member on public.message_reactions for select to nech_tenant
  using (
    workspace_id = (select private.current_workspace_id() as current_workspace_id)
    and conversation_id in (select private.member_conversation_ids() as member_conversation_ids)
    and exists (
      select 1 from public.messages m
       where m.workspace_id = message_reactions.workspace_id and m.id = message_reactions.message_id
         and m.deleted_at is null and m.blocks -> 0 ->> 'type' <> 'redacted'
         and (not (m.blocks @> '[{"type": "artefact_ref"}]'::jsonb)
              or private.reaction_files_visible(m.conversation_id, m.id)))
  );

drop policy if exists message_reactions_select_writer on public.message_reactions;
create policy message_reactions_select_writer on public.message_reactions for select to nech_message_writer
  using (workspace_id = private.current_workspace_id());
drop policy if exists message_reactions_insert_writer on public.message_reactions;
create policy message_reactions_insert_writer on public.message_reactions for insert to nech_message_writer
  with check (workspace_id = private.current_workspace_id() and participant_id = private.current_participant_id());
drop policy if exists message_reactions_delete_writer on public.message_reactions;
create policy message_reactions_delete_writer on public.message_reactions for delete to nech_message_writer
  using (workspace_id = private.current_workspace_id() and participant_id = private.current_participant_id());

create or replace function private.change_message_reaction_in_tx(p_message_id uuid, p_reaction text, p_add boolean)
returns table(outcome text, changed boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  c uuid;
  root uuid;
begin
  if p_reaction is null or p_add is null or char_length(p_reaction) not between 1 and 32
     or p_reaction ~ U&'[\0001-\0020\007f-\00a0\1680\2000-\200a\2028\2029\202f\205f\3000\feff]' then
    return query select 'invalid_input', false;
    return;
  end if;
  if private.is_active_principal() is not true or not private.has_scope('messages:send')
     or (private.current_credential_id() is not null and not private.lock_active_credential(w, private.current_credential_id()))
     or (private.current_principal_kind() = 'machine' and not private.lock_active_connection(w, private.current_connection_id()))
     or (private.current_principal_kind() = 'external-contact' and not private.lock_active_contact(w, private.current_contact_id())) then
    return query select 'forbidden', false;
    return;
  end if;
  perform 1 from public.participants where workspace_id = w and id = p and revoked_at is null for share;
  select conversation_id into c from public.messages where workspace_id = w and id = p_message_id;
  perform 1 from public.conversations where workspace_id = w and id = c and archived_at is null for share;
  if not found then
    return query select 'forbidden', false;
    return;
  end if;
  perform 1 from public.conversation_members
   where workspace_id = w and conversation_id = c and participant_id = p and revoked_at is null for share;
  if not found then
    return query select 'forbidden', false;
    return;
  end if;
  select thread_root_message_id into root from public.messages
   where workspace_id = w and conversation_id = c and id = p_message_id
     and deleted_at is null and redacted_at is null for no key update;
  if not found or private.is_message_visible_to_principal(w,c,p_message_id) is not true
     or private.has_scope('messages:send') is not true
     or private.reaction_files_visible(c,p_message_id) is not true then
    return query select 'forbidden', false;
    return;
  end if;

  if p_add then
    if (select count(*) from public.message_reactions
         where workspace_id = w and message_id = p_message_id and participant_id = p
           and reaction <> p_reaction) >= 20 then
      return query select 'limit', false;
      return;
    end if;
    insert into public.message_reactions(workspace_id, conversation_id, message_id, participant_id, reaction)
      values(w, c, p_message_id, p, p_reaction) on conflict do nothing;
  else
    delete from public.message_reactions
     where workspace_id = w and message_id = p_message_id and participant_id = p and reaction = p_reaction;
  end if;
  changed := found;
  if changed then
    perform pg_catalog.pg_notify('nech_realtime', pg_catalog.jsonb_strip_nulls(
      pg_catalog.jsonb_build_object('t','message.updated','w',w,'c',c,'m',p_message_id,'r',root))::text);
  end if;
  outcome := 'ok';
  return next;
end $$;

create or replace function private.guard_latest_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  expected uuid := nullif(pg_catalog.current_setting('nech.expected_latest', true), '')::uuid;
  root uuid;
  latest uuid;
begin
  if expected is null then return new; end if;
  root := nullif(pg_catalog.current_setting('nech.expected_root', true), '')::uuid;
  if tg_table_name = 'pending_answers' then
    perform 1 from public.conversations where workspace_id = new.workspace_id and id = new.conversation_id for no key update;
  end if;
  select m.id into latest from public.messages m
   where m.workspace_id = new.workspace_id and m.conversation_id = new.conversation_id
     and m.deleted_at is null and m.blocks -> 0 ->> 'type' <> 'redacted'
     and (case when root is null then m.thread_root_message_id is null
               else m.id = root or m.thread_root_message_id = root end)
     and private.is_message_visible_to_principal(m.workspace_id, m.conversation_id, m.id)
   order by m.sequence desc limit 1;
  if latest is distinct from expected then
    raise exception using errcode = 'NG409', message = coalesce(latest::text, '');
  end if;
  return new;
end $$;

drop trigger if exists messages_check_latest on public.messages;
create trigger messages_check_latest before insert on public.messages
  for each row execute function private.guard_latest_message();
drop trigger if exists pending_answers_check_latest on private.pending_answers;
create trigger pending_answers_check_latest before insert on private.pending_answers
  for each row execute function private.guard_latest_message();

create or replace function private.append_guarded_message_in_tx(
  p_conversation_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_webhook_provider text,
  p_webhook_connection_id uuid,
  p_webhook_event_id text,
  p_artefact_version_ids uuid[],
  p_causation_id uuid,
  p_correlation_id uuid,
  p_sender_harness text,
  p_expected_latest uuid
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer,
  replayed boolean,
  thread_root_message_id uuid,
  broadcast_to_channel boolean,
  mention_participant_ids uuid[]
)
language plpgsql
volatile security invoker set search_path = ''
as $$
begin
  perform pg_catalog.set_config('nech.expected_latest', p_expected_latest::text, true);
  perform pg_catalog.set_config('nech.expected_root', coalesce(p_thread_root_message_id::text,''), true);
  return query select a.* from private.append_or_hold_message_in_tx(
    p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
    p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
    p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
  perform pg_catalog.set_config('nech.expected_latest', '', true);
  perform pg_catalog.set_config('nech.expected_root', '', true);
exception when sqlstate 'NG409' then
  outcome := 'latest_changed';
  message_id := nullif(sqlerrm, '')::uuid;
  return next;
end $$;

grant create on schema private to nech_message_writer;
alter function private.append_guarded_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,uuid,text,uuid[],uuid,uuid,text,uuid) owner to nech_message_writer;
alter function private.change_message_reaction_in_tx(uuid,text,boolean) owner to nech_message_writer;
alter function private.reaction_files_visible(uuid,uuid) owner to nech_message_writer;
alter function private.guard_latest_message() owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.guard_latest_message() from public, anon, authenticated, service_role;
revoke all on function private.reaction_files_visible(uuid,uuid) from public, anon, authenticated, service_role;
revoke all on function private.change_message_reaction_in_tx(uuid,text,boolean) from public, anon, authenticated, service_role;
revoke all on function private.append_guarded_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,uuid,text,uuid[],uuid,uuid,text,uuid) from public, anon, authenticated, service_role;
grant execute on function private.reaction_files_visible(uuid,uuid) to nech_tenant;
grant execute on function private.change_message_reaction_in_tx(uuid,text,boolean) to nech_tenant;
grant execute on function private.append_guarded_message_in_tx(uuid,text,text,jsonb,uuid,boolean,uuid[],text,uuid,text,uuid[],uuid,uuid,text,uuid) to nech_tenant;

grant select, delete on table public.message_reactions to nech_compliance_writer;
drop policy if exists message_reactions_compliance_writer on public.message_reactions;
create policy message_reactions_compliance_writer on public.message_reactions
  for all to nech_compliance_writer
  using (workspace_id = (select private.current_workspace_id() as current_workspace_id))
  with check (workspace_id = (select private.current_workspace_id() as current_workspace_id));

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
    'private.upload_addresses',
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
    'public.message_reactions', 'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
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
