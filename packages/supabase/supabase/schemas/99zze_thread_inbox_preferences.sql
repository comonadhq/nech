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

create table if not exists public.thread_inbox_preferences (
  workspace_id uuid not null,
  conversation_id uuid not null,
  thread_root_message_id uuid not null,
  participant_id uuid not null,
  following boolean not null default true,
  snoozed_until timestamptz,
  snoozed_at_sequence bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, thread_root_message_id, participant_id),
  constraint thread_inbox_preferences_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint thread_inbox_preferences_message_fkey foreign key (workspace_id, conversation_id, thread_root_message_id)
    references public.messages (workspace_id, conversation_id, id) on delete cascade,
  constraint thread_inbox_preferences_participant_fkey foreign key (workspace_id, participant_id)
    references public.participants (workspace_id, id) on delete cascade,
  constraint thread_preference_pair check ((snoozed_until is null) = (snoozed_at_sequence is null)),
  constraint thread_preference_sequence check (snoozed_at_sequence is null or snoozed_at_sequence >= 1)
);
create index if not exists thread_inbox_expiry_idx
  on public.thread_inbox_preferences (workspace_id, participant_id, snoozed_until)
  where snoozed_until is not null;

alter table public.thread_inbox_preferences enable row level security;
alter table public.thread_inbox_preferences force row level security;
revoke all on table public.thread_inbox_preferences from public, anon, authenticated, service_role;
grant select on table public.thread_inbox_preferences to nech_tenant;
grant select, insert, update on table public.thread_inbox_preferences to nech_message_writer;

drop trigger if exists thread_inbox_preferences_billing_guard on public.thread_inbox_preferences;
create trigger thread_inbox_preferences_billing_guard after insert or update on public.thread_inbox_preferences
  for each row execute function private.billing_guard_write();

drop policy if exists thread_inbox_preferences_select_member on public.thread_inbox_preferences;
create policy thread_inbox_preferences_select_member on public.thread_inbox_preferences for select to nech_tenant
  using (
    workspace_id = (select private.current_workspace_id() as current_workspace_id)
    and participant_id = (select private.current_participant_id() as current_participant_id)
    and conversation_id in (select private.member_conversation_ids() as member_conversation_ids)
    and exists (
      select 1 from public.messages m
       where m.workspace_id = thread_inbox_preferences.workspace_id and m.id = thread_inbox_preferences.thread_root_message_id
         and m.thread_root_message_id is null and m.deleted_at is null and m.blocks -> 0 ->> 'type' <> 'redacted'
         and (not (m.blocks @> '[{"type": "artefact_ref"}]'::jsonb)
              or private.reaction_files_visible(m.conversation_id, m.id)))
  );

drop policy if exists thread_preferences_writer on public.thread_inbox_preferences;
create policy thread_preferences_writer on public.thread_inbox_preferences for all to nech_message_writer
  using (workspace_id = private.current_workspace_id() and participant_id = private.current_participant_id())
  with check (workspace_id = private.current_workspace_id() and participant_id = private.current_participant_id());

drop policy if exists thread_preferences_reply_select on public.thread_inbox_preferences;
create policy thread_preferences_reply_select on public.thread_inbox_preferences for select to nech_message_writer
  using (
    workspace_id = private.current_workspace_id() and pg_trigger_depth() > 0
    and exists (
      select 1 from public.participants agent
       where agent.workspace_id = thread_inbox_preferences.workspace_id
         and agent.id = thread_inbox_preferences.participant_id
         and agent.kind = 'agent' and agent.owner_participant_id = private.current_participant_id()
    )
  );

drop policy if exists thread_preferences_reply_update on public.thread_inbox_preferences;
create policy thread_preferences_reply_update on public.thread_inbox_preferences for update to nech_message_writer
  using (workspace_id = private.current_workspace_id() and pg_trigger_depth() > 0 and not following)
  with check (workspace_id = private.current_workspace_id() and pg_trigger_depth() > 0 and following);

create or replace function private.active_thread_snooze(pref thread_inbox_preferences)
returns timestamptz language sql stable security invoker set search_path = '' as $$
  select case when pref.snoozed_until > now() and not exists (
    select 1 from public.messages reply
     where reply.workspace_id = pref.workspace_id and reply.conversation_id = pref.conversation_id
       and reply.thread_root_message_id = pref.thread_root_message_id
       and reply.sequence > pref.snoozed_at_sequence
       and reply.sender_participant_id <> pref.participant_id
       and reply.deleted_at is null and reply.blocks -> 0 ->> 'type' <> 'redacted'
       and private.reaction_files_visible(reply.conversation_id, reply.id)
  ) then pref.snoozed_until end
$$;

create or replace function private.follow_on_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.thread_inbox_preferences
     set following = true, updated_at = pg_catalog.clock_timestamp()
   where workspace_id = new.workspace_id and thread_root_message_id = new.thread_root_message_id
     and participant_id = new.sender_participant_id and not following;
  return new;
end $$;
create or replace trigger messages_follow_on_reply after insert on public.messages
  for each row when ((new.thread_root_message_id is not null)) execute function private.follow_on_reply();

create or replace function private.change_thread_preference_in_tx(
  p_message_id uuid, p_action text, p_until timestamptz
)
returns table(outcome text, following boolean, snoozed_until timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  p uuid := private.current_participant_id();
  c uuid;
  root uuid;
  latest_seq bigint;
  checked_at timestamptz;
begin
  if private.is_active_principal() is not true or not private.has_scope('messages:read')
     or (private.current_credential_id() is not null and not private.lock_active_credential(w, private.current_credential_id()))
     or (private.current_principal_kind() = 'machine' and not private.lock_active_connection(w, private.current_connection_id()))
     or (private.current_principal_kind() = 'external-contact' and not private.lock_active_contact(w, private.current_contact_id())) then
    return query select 'forbidden', null::boolean, null::timestamptz;
    return;
  end if;
  perform 1 from public.participants where workspace_id = w and id = p and revoked_at is null for share;
  select conversation_id into c from public.messages where workspace_id = w and id = p_message_id;
  perform 1 from public.conversations where workspace_id = w and id = c and archived_at is null for share;
  if not found then
    return query select 'forbidden', null::boolean, null::timestamptz;
    return;
  end if;
  perform 1 from public.conversation_members
   where workspace_id = w and conversation_id = c and participant_id = p and revoked_at is null for share;
  if not found then
    return query select 'forbidden', null::boolean, null::timestamptz;
    return;
  end if;
  select thread_root_message_id into root from public.messages
   where workspace_id = w and conversation_id = c and id = p_message_id
     and deleted_at is null and redacted_at is null for no key update;
  if not found or private.is_active_principal() is not true or private.is_message_visible_to_principal(w,c,p_message_id) is not true
     or private.has_scope('messages:read') is not true
     or private.reaction_files_visible(c,p_message_id) is not true then
    return query select 'forbidden', null::boolean, null::timestamptz;
    return;
  end if;

  if root is not null then
    return query select 'invalid_input', null::boolean, null::timestamptz;
    return;
  end if;

  checked_at := pg_catalog.clock_timestamp();
  if p_action is null or p_action not in ('snooze','unsnooze','follow','unfollow')
     or (p_action = 'snooze') <> (p_until is not null)
     or p_until < checked_at + interval '45 seconds' or p_until > checked_at + interval '720 hours' then
    return query select 'invalid_input', null::boolean, null::timestamptz;
    return;
  end if;
  if p_action = 'snooze' then
    select max(m.sequence) into latest_seq from public.messages m
     where m.workspace_id = w and m.conversation_id = c
       and (m.id = p_message_id or m.thread_root_message_id = p_message_id)
       and m.deleted_at is null and m.redacted_at is null
       and private.reaction_files_visible(c, m.id);
  end if;

  insert into public.thread_inbox_preferences as pref
    (workspace_id, conversation_id, thread_root_message_id, participant_id, following, snoozed_until, snoozed_at_sequence)
  values (w, c, p_message_id, p, p_action <> 'unfollow', p_until, latest_seq)
  on conflict (workspace_id, thread_root_message_id, participant_id) do update set
    following = case when p_action in ('follow','unfollow') then excluded.following else pref.following end,
    snoozed_until = case when p_action in ('snooze','unsnooze') then p_until else pref.snoozed_until end,
    snoozed_at_sequence = case when p_action in ('snooze','unsnooze') then latest_seq else pref.snoozed_at_sequence end,
    updated_at = checked_at
  where case when p_action in ('follow','unfollow') then pref.following <> excluded.following
             else (pref.snoozed_until, pref.snoozed_at_sequence) is distinct from (p_until, latest_seq) end;

  return query select 'ok'::text, pref.following, private.active_thread_snooze(pref)
    from public.thread_inbox_preferences pref
   where pref.workspace_id = w and pref.thread_root_message_id = p_message_id and pref.participant_id = p;
end $$;

grant create on schema private to nech_message_writer;
alter function private.follow_on_reply() owner to nech_message_writer;
alter function private.active_thread_snooze(thread_inbox_preferences) owner to nech_message_writer;
alter function private.change_thread_preference_in_tx(uuid,text,timestamptz) owner to nech_message_writer;
revoke create on schema private from nech_message_writer;
revoke all on function private.follow_on_reply() from public, anon, authenticated, service_role;
revoke all on function private.active_thread_snooze(thread_inbox_preferences) from public, anon, authenticated, service_role;
revoke all on function private.change_thread_preference_in_tx(uuid,text,timestamptz) from public, anon, authenticated, service_role;
grant execute on function private.active_thread_snooze(thread_inbox_preferences) to nech_tenant;
grant execute on function private.change_thread_preference_in_tx(uuid,text,timestamptz) to nech_tenant;

grant select, delete on table public.thread_inbox_preferences to nech_compliance_writer;
drop policy if exists thread_inbox_preferences_compliance_writer on public.thread_inbox_preferences;
create policy thread_inbox_preferences_compliance_writer on public.thread_inbox_preferences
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
