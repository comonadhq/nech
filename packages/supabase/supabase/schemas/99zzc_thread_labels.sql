set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.workspaces, public.participants, public.messages in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create table if not exists public.thread_labels (
  workspace_id uuid not null,
  conversation_id uuid not null,
  thread_root_message_id uuid not null,
  label_key text not null,
  label_value text not null,
  updated_by_participant_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, thread_root_message_id, label_key),
  constraint thread_labels_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint thread_labels_message_fkey foreign key (workspace_id, conversation_id, thread_root_message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint thread_labels_participant_fkey foreign key (workspace_id, updated_by_participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint thread_labels_key check (label_key ~ '^[a-z0-9][a-z0-9._-]{0,31}$' and label_key not like 'nech.%'),
  constraint thread_labels_value check (char_length(label_value) between 1 and 64
    and label_value !~ U&'[\0001-\001f\007f-\009f\2028\2029]'
    and label_value = btrim(label_value, U&' \00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff'))
);
create index if not exists thread_labels_filter_idx
  on public.thread_labels (workspace_id, conversation_id, label_key, label_value);

alter table public.thread_labels enable row level security;
alter table public.thread_labels force row level security;
revoke all on table public.thread_labels from public, anon, authenticated, service_role;
grant select on table public.thread_labels to nech_tenant;
grant select, insert, update, delete on table public.thread_labels to nech_message_writer;

drop trigger if exists thread_labels_billing_guard on public.thread_labels;
create trigger thread_labels_billing_guard after insert or update on public.thread_labels
  for each row execute function private.billing_guard_write();

drop policy if exists thread_labels_select_member on public.thread_labels;
create policy thread_labels_select_member on public.thread_labels for select to nech_tenant
  using (
    workspace_id = (select private.current_workspace_id() as current_workspace_id)
    and conversation_id in (select private.member_conversation_ids() as member_conversation_ids)
    and exists (
      select 1 from public.messages m
       where m.workspace_id = thread_labels.workspace_id and m.id = thread_labels.thread_root_message_id
         and m.thread_root_message_id is null and m.deleted_at is null and m.blocks -> 0 ->> 'type' <> 'redacted'
         and (not (m.blocks @> '[{"type": "artefact_ref"}]'::jsonb)
              or private.reaction_files_visible(m.conversation_id, m.id)))
  );

drop policy if exists thread_labels_writer on public.thread_labels;
create policy thread_labels_writer on public.thread_labels for all to nech_message_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id() and updated_by_participant_id = private.current_participant_id());

create or replace function private.change_thread_label_in_tx(
  p_message_id uuid, p_key text, p_value text, p_expected_value text, p_if_unset boolean, p_remove boolean
)
returns table(outcome text, changed boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  c uuid;
  root uuid;
  previous text;
  v text;
begin
  if p_key is null or p_key !~ '^[a-z0-9][a-z0-9._-]{0,31}$' or p_key like 'nech.%'
     or (not p_remove and p_value is null) or (p_if_unset and p_expected_value is not null) then
    return query select 'invalid_input', false;
    return;
  end if;
  foreach v in array array[p_value, p_expected_value] loop
    if char_length(v) not between 1 and 64 or v ~ U&'[\0001-\001f\007f-\009f\2028\2029]'
       or v <> btrim(v, U&' \00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\202f\205f\3000\feff') then
      return query select 'invalid_input', false;
      return;
    end if;
  end loop;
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
  if not found or private.is_active_principal() is not true or private.is_message_visible_to_principal(w,c,p_message_id) is not true
     or private.has_scope('messages:send') is not true
     or private.reaction_files_visible(c,p_message_id) is not true then
    return query select 'forbidden', false;
    return;
  end if;

  if root is not null then
    return query select 'invalid_target', false;
    return;
  end if;

  select label_value into previous from public.thread_labels
   where workspace_id = w and thread_root_message_id = p_message_id and label_key = p_key;
  if (p_if_unset and previous is not null)
     or (p_expected_value is not null and previous is distinct from p_expected_value) then
    return query select 'conflict', false;
    return;
  end if;
  if previous is not distinct from p_value then
    return query select 'ok', false;
    return;
  end if;
  if p_remove then
    delete from public.thread_labels
     where workspace_id = w and thread_root_message_id = p_message_id and label_key = p_key;
  else
    if previous is null and (select count(*) from public.thread_labels
         where workspace_id = w and thread_root_message_id = p_message_id) >= 20 then
      return query select 'limit', false;
      return;
    end if;
    insert into public.thread_labels(workspace_id, conversation_id, thread_root_message_id, label_key, label_value, updated_by_participant_id)
      values(w, c, p_message_id, p_key, p_value, p)
      on conflict (workspace_id, thread_root_message_id, label_key) do update
        set label_value = excluded.label_value, updated_by_participant_id = p, updated_at = pg_catalog.clock_timestamp();
  end if;
  perform pg_catalog.pg_notify('nech_realtime', pg_catalog.jsonb_build_object(
    't','message.updated','w',w,'c',c,'m',p_message_id)::text);
  return query select 'ok', true;
end $$;

create or replace function private.set_thread_label_in_tx(
  p_message_id uuid, p_key text, p_value text, p_expected_value text default null, p_if_unset boolean default false
)
returns table(outcome text, changed boolean)
language sql volatile security definer set search_path = '' as $$
  select * from private.change_thread_label_in_tx(p_message_id,p_key,p_value,p_expected_value,p_if_unset,false)
$$;

create or replace function private.remove_thread_label_in_tx(
  p_message_id uuid, p_key text, p_expected_value text default null
)
returns table(outcome text, removed boolean)
language sql volatile security definer set search_path = '' as $$
  select * from private.change_thread_label_in_tx(p_message_id,p_key,null,p_expected_value,false,true)
$$;

grant create on schema private to nech_message_writer;
alter function private.change_thread_label_in_tx(uuid,text,text,text,boolean,boolean) owner to nech_message_writer;
alter function private.set_thread_label_in_tx(uuid,text,text,text,boolean) owner to nech_message_writer;
alter function private.remove_thread_label_in_tx(uuid,text,text) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.change_thread_label_in_tx(uuid,text,text,text,boolean,boolean) from public, anon, authenticated, service_role;
revoke all on function private.set_thread_label_in_tx(uuid,text,text,text,boolean) from public, anon, authenticated, service_role;
revoke all on function private.remove_thread_label_in_tx(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function private.set_thread_label_in_tx(uuid,text,text,text,boolean) to nech_tenant;
grant execute on function private.remove_thread_label_in_tx(uuid,text,text) to nech_tenant;

grant select, delete on table public.thread_labels to nech_compliance_writer;
drop policy if exists thread_labels_compliance_writer on public.thread_labels;
create policy thread_labels_compliance_writer on public.thread_labels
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
    'public.thread_labels', 'public.message_reactions', 'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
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
