set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table public.knowledge_responses, public.memory_records, public.memory_versions, public.messages
        in access exclusive mode;
      lock table public.memory_conflicts in share mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table public.memory_records
  add column if not exists ends_at timestamptz,
  add column if not exists answer_message_id uuid,
  add column if not exists stands_on_message_ids uuid[],
  add column if not exists answer_key text;

alter table public.memory_records
  drop constraint if exists memory_records_answer_check,
  drop constraint if exists memory_records_answer_message_fkey;
alter table public.memory_records
  add constraint memory_records_answer_check check (
    (answer_message_id is null or answer_key is not null)
    and (answer_key is null or (scope = 'conversation' and kind = 'fact' and answer_key ~ '^[0-9a-f]{64}$'))
    and (stands_on_message_ids is null or answer_key is not null)
  ) not valid,
  add constraint memory_records_answer_message_fkey foreign key (workspace_id, conversation_id, answer_message_id)
    references public.messages (workspace_id, conversation_id, id) not valid;

create index if not exists memory_records_answer_message_idx
  on public.memory_records (workspace_id, conversation_id, answer_message_id)
  where answer_message_id is not null;
create index if not exists memory_records_stands_on_idx
  on public.memory_records (workspace_id, ends_at)
  where stands_on_message_ids is not null;
create index if not exists memory_records_answer_key_idx
  on public.memory_records (workspace_id, conversation_id, answer_key)
  where answer_key is not null and status = 'active';
create index if not exists memory_conflicts_open_other_idx
  on public.memory_conflicts (workspace_id, conflicting_memory_id)
  where status = 'open' and conflicting_memory_id is not null;

alter table public.memory_versions drop constraint if exists memory_versions_edge_check;
alter table public.memory_versions add constraint memory_versions_edge_check check (
  (from_status is null and (
    (action = 'create' and status in ('proposed', 'active')) or (action = 'extract' and status = 'proposed')))
  or (from_status is not distinct from 'proposed' and (
    (action = 'update' and status = 'proposed') or (action = 'confirm' and status = 'active')
    or (action = 'reject' and status = 'archived')))
  or (from_status is not distinct from 'active' and (
    (action = 'update' and status = 'active') or (action = 'confirm' and status = 'active')
    or (action = 'dispute' and status = 'disputed') or (action = 'supersede' and status = 'superseded')
    or (action = 'archive' and status = 'archived')))
  or (from_status is not distinct from 'disputed' and (
    (action = 'resolve' and status = 'active') or (action = 'supersede' and status = 'superseded')
    or (action = 'archive' and status = 'archived')))
) not valid;

create or replace function private.lost_its_sources(p_workspace_id uuid, p_message_ids uuid[])
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_message_ids is not null and not exists (
    select 1 from public.messages m
     where m.workspace_id = p_workspace_id
       and m.id = any(p_message_ids)
       and m.deleted_at is null
       and m.redacted_at is null
  )
$$;

create or replace function private.guard_memory_record_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if pg_catalog.current_setting('nech.compliance_op', true) = 'redact'
     and private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.scope is distinct from old.scope
     or new.conversation_id is distinct from old.conversation_id
     or new.owner_participant_id is distinct from old.owner_participant_id
     or new.anchor_id is distinct from old.anchor_id
     or new.kind is distinct from old.kind
     or new.origin is distinct from old.origin
     or new.replaces_memory_id is distinct from old.replaces_memory_id
     or new.answer_key is distinct from old.answer_key
     or new.answer_message_id is distinct from old.answer_message_id
     or new.created_at is distinct from old.created_at then
    raise exception 'immutable memory_record column cannot change' using errcode = '42501';
  end if;

  if new.current_version = old.current_version
     and pg_catalog.to_jsonb(new) - array['ends_at', 'stands_on_message_ids']
       = pg_catalog.to_jsonb(old) - array['ends_at', 'stands_on_message_ids']
     and (new.ends_at is not distinct from old.ends_at or new.ends_at <= pg_catalog.clock_timestamp()) then
    return new;
  end if;

  if old.terminal_at is not null then
    raise exception 'terminal memory_record is immutable' using errcode = '42501';
  end if;

  if new.current_version is distinct from old.current_version + 1 then
    raise exception 'memory_record current_version must increment by 1' using errcode = '42501';
  end if;

  if old.answer_key is not null and new.status not in ('superseded', 'archived')
     and (old.body = '[redacted]' or (new.confirmed_at is distinct from old.confirmed_at
       and private.lost_its_sources(old.workspace_id, old.stands_on_message_ids))) then
    raise exception 'this_fact_lost_its_source' using errcode = 'NB406';
  end if;

  if new.confirmed_at is distinct from old.confirmed_at and new.confirmed_by_participant_id is not null then
    new.ends_at := null;
  end if;
  if old.kind = 'fact' and old.confirmed_at is not null and new.confirmed_at is not distinct from old.confirmed_at
     and private.current_principal_kind() = 'human'
     and (new.title, new.summary, new.body) is distinct from (old.title, old.summary, old.body) then
    new.confirmed_by_participant_id := private.current_participant_id();
    new.confirmed_at := new.updated_at;
  end if;
  return new;
end;
$$;

create or replace function private.prevent_memory_version_mutation()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and pg_catalog.current_setting('nech.compliance_op', true) = 'redact'
     and private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
    return new;
  end if;
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if private.current_workspace_id() is not null
     and private.current_workspace_id() is distinct from old.workspace_id then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  if exists (
    select 1
      from public.memory_records r
     where r.workspace_id = old.workspace_id
       and r.id = old.memory_id
  ) then
    raise exception 'memory_versions is append-only' using errcode = '42501';
  end if;

  return old;
end;
$$;

create or replace function private.guard_memory_conflict_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_catalog.current_setting('nech.compliance_op', true) = 'finalize' then
    if private.compliance_finalize_allowed(old.workspace_id) then
      return old;
    end if;
  end if;
  if tg_op = 'DELETE' then
    if private.current_workspace_id() is not null
       and private.current_workspace_id() is distinct from old.workspace_id then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    if exists (
      select 1
        from public.memory_records r
       where r.workspace_id = old.workspace_id
         and r.id = old.memory_id
    ) then
      raise exception 'memory_conflicts cannot be deleted directly' using errcode = '42501';
    end if;

    return old;
  end if;

  if pg_catalog.current_setting('nech.compliance_op', true) = 'redact'
     and private.compliance_scrub_allowed(tg_table_name, pg_catalog.to_jsonb(old), pg_catalog.to_jsonb(new)) then
    return new;
  end if;

  if old.status <> 'open'
     or new.status not in ('resolved_kept', 'resolved_updated', 'resolved_superseded', 'resolved_archived')
     or new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.memory_id is distinct from old.memory_id
     or new.scope is distinct from old.scope
     or new.anchor_id is distinct from old.anchor_id
     or new.kind is distinct from old.kind
     or new.conflicting_memory_id is distinct from old.conflicting_memory_id
     or new.reason is distinct from old.reason
     or new.claim is distinct from old.claim
     or new.opened_version is distinct from old.opened_version
     or new.opened_action is distinct from old.opened_action
     or new.raised_by_participant_id is distinct from old.raised_by_participant_id
     or new.created_at is distinct from old.created_at
     or new.resolution_version is null
     or new.resolution_action is null
     or new.resolved_by_participant_id is null
     or new.resolved_at is null then
    raise exception 'memory_conflict update violates immutability' using errcode = '42501';
  end if;

  return new;
end;
$$;

create or replace function private.billing_guard_write()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_class text := private.billing_caller_class();
  v_ws uuid;
  v_old jsonb;
  v_new jsonb;
  v_changed text[];
  v_limits record;
  v_count bigint;
  v_starts_work boolean;
  v_participant uuid;
  v_revoked timestamptz;
begin
  v_new := pg_catalog.to_jsonb(new);
  v_ws := (v_new ->> 'workspace_id')::uuid;

  if tg_op = 'INSERT' and tg_table_name in ('connections', 'credentials') and v_new ->> 'participant_id' is not null then
    v_participant := (v_new ->> 'participant_id')::uuid;
    select p.revoked_at into v_revoked from public.participants p
     where p.workspace_id = v_ws and p.id = v_participant and p.kind in ('agent', 'service') for share;
    if v_revoked is not null then
      raise exception 'participant_revoked:%', v_participant using errcode = '42501';
    end if;
  end if;

  if v_class = 'operator' then
    if tg_op = 'INSERT' and tg_table_name = 'messages' then
      insert into public.usage_counters as u (workspace_id, period_start, operator_messages)
        values (v_ws, private.billing_period_of(coalesce((v_new ->> 'posted_at')::timestamptz, pg_catalog.now())), 1)
        on conflict (workspace_id, period_start) do update
          set operator_messages = u.operator_messages + 1, updated_at = pg_catalog.clock_timestamp();
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    v_old := pg_catalog.to_jsonb(old);
    if tg_table_name = 'artefact_versions' then
      if v_old ->> 'storage_deleted_at' is null and v_new ->> 'storage_deleted_at' is not null then
        update public.usage_storage u set used_bytes = greatest(u.used_bytes - (v_old ->> 'size_bytes')::bigint, 0),
          updated_at = pg_catalog.clock_timestamp() where u.workspace_id = v_ws;
      end if;
    end if;
    if v_class = 'worker' then
      return new;
    end if;
    if pg_catalog.current_setting('nech.compliance_op', true) = 'redact' then
      if private.compliance_op_active('redact', v_ws) then
        return new;
      end if;
    end if;
    select coalesce(pg_catalog.array_agg(n.key), '{}') into v_changed
      from pg_catalog.jsonb_each(v_new) n
     where n.key <> 'updated_at' and n.value is distinct from v_old -> n.key;
    if pg_catalog.cardinality(v_changed) = 0
       or (tg_table_name = 'conversations' and v_changed = array['last_sequence']
           and (v_new ->> 'last_sequence')::bigint = (v_old ->> 'last_sequence')::bigint + 1)
       or (tg_table_name = 'conversations' and v_changed = array['archived_at'] and v_old ->> 'archived_at' is null)
       or (tg_table_name = 'conversation_members' and v_changed = array['last_read_sequence'])
       or (tg_table_name = 'messages' and v_changed <@ array['blocks', 'deleted_at', 'deleted_by_participant_id']
           and v_old ->> 'deleted_at' is null and v_new ->> 'deleted_at' is not null
           and v_new -> 'blocks' = '[]'::jsonb)
       or (tg_table_name = 'credentials' and v_changed = array['expires_at'] and v_new ->> 'expires_at' is not null
           and (v_old ->> 'expires_at' is null
                or (v_new ->> 'expires_at')::timestamptz <= (v_old ->> 'expires_at')::timestamptz))
       or (tg_table_name = 'memory_records' and v_changed = array['ends_at'] and v_new ->> 'ends_at' is not null
           and (v_old ->> 'ends_at' is null
                or (v_new ->> 'ends_at')::timestamptz <= (v_old ->> 'ends_at')::timestamptz))
       or (tg_table_name = 'oauth_authorization_codes'
           and v_changed <@ array['consumed_at', 'exchanged_family_id']
           and v_old ->> 'consumed_at' is null and v_new ->> 'consumed_at' is not null)
       or (v_changed <@ private.billing_terminal_columns(tg_table_name)
           and ((v_old ? 'revoked_at' and v_old ->> 'revoked_at' is null and v_new ->> 'revoked_at' is not null)
                or (v_old ? 'status' and v_new ->> 'status' is distinct from v_old ->> 'status'
                    and v_new ->> 'status' in ('revoked', 'blocked', 'cancelled', 'expired', 'declined', 'failed',
                      'archived', 'disabled')))) then
      return new;
    end if;
    perform private.assert_workspace_writable(v_ws);
    return new;
  end if;

  if tg_table_name = 'messages' then
    v_starts_work := v_new ->> 'kind' in ('message', 'request', 'approval_request')
      or (v_new ->> 'kind' in ('handoff', 'knowledge_request') and v_new ->> 'causation_id' is null);
    if v_starts_work and v_class = 'tenant' then
      perform private.assert_workspace_writable(v_ws);
    end if;
    insert into public.usage_counters as u (workspace_id, period_start, messages_count)
      values (v_ws, private.billing_period_of(coalesce((v_new ->> 'posted_at')::timestamptz, pg_catalog.now())), 1)
      on conflict (workspace_id, period_start) do update
        set messages_count = u.messages_count + 1, updated_at = pg_catalog.clock_timestamp()
      returning u.messages_count into v_count;
    select * into v_limits from private.billing_limits(v_ws);
    if v_starts_work and v_class = 'tenant' and v_count > v_limits.max_monthly_messages then
      perform private.raise_quota_exceeded('monthly_messages', v_count, v_limits.max_monthly_messages);
    end if;
    return new;
  end if;

  if tg_table_name = 'credentials' and v_new ->> 'oauth_resource' is not null then
    return new;
  end if;

  if v_class = 'tenant' then
    perform private.assert_workspace_writable(v_ws);
  end if;
  select * into v_limits from private.billing_limits(v_ws);

  if tg_table_name = 'participants' and v_new ->> 'kind' in ('agent', 'service') then
    perform pg_catalog.pg_advisory_xact_lock(9092, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.participants p
     where p.workspace_id = v_ws and p.kind in ('agent', 'service') and p.revoked_at is null;
    if v_count >= v_limits.max_active_agents then
      perform private.raise_quota_exceeded('active_agents', v_count + 1, v_limits.max_active_agents);
    end if;
  elsif tg_table_name = 'contacts' then
    perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.contacts c
     where c.workspace_id = v_ws and c.status <> 'revoked';
    if v_count >= v_limits.max_contacts then
      perform private.raise_quota_exceeded('contacts', v_count + 1, v_limits.max_contacts);
    end if;
  elsif tg_table_name = 'invitations' then
    perform pg_catalog.pg_advisory_xact_lock(9170, pg_catalog.hashtext(v_ws::text));
    select pg_catalog.count(*) into v_count from public.invitations i
     where i.workspace_id = v_ws and i.revoked_at is null and i.redeemed_at is null
       and i.expires_at > pg_catalog.clock_timestamp();
    if v_count >= v_limits.max_live_invitations then
      perform private.raise_quota_exceeded('live_invitations', v_count + 1, v_limits.max_live_invitations);
    end if;
  elsif tg_table_name = 'artefact_versions' then
    insert into public.usage_storage as u (workspace_id, used_bytes) values (v_ws, (v_new ->> 'size_bytes')::bigint)
      on conflict (workspace_id) do update
        set used_bytes = u.used_bytes + excluded.used_bytes, updated_at = pg_catalog.clock_timestamp()
      returning u.used_bytes into v_count;
    if v_class = 'tenant' and v_count > v_limits.max_storage_bytes then
      perform private.raise_quota_exceeded('storage', v_count, v_limits.max_storage_bytes);
    end if;
  elsif tg_table_name = 'handoff_exports' then
    select coalesce((select u.used_bytes from public.usage_storage u where u.workspace_id = v_ws), 0) into v_count;
    if v_count >= v_limits.max_storage_bytes then
      perform private.raise_quota_exceeded('storage', v_count, v_limits.max_storage_bytes);
    end if;
  end if;
  return new;
end $$;

create or replace function private.lock_and_verify_attachable_memories_in_tx(
  p_memory_ids uuid[],
  p_sender_participant_id uuid,
  p_recipient_participant_id uuid
)
returns table (
  memory_id uuid,
  scope text,
  anchor_id uuid,
  current_version integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_unique_ids uuid[];
begin
  if v_workspace_id is null
     or p_sender_participant_id is null
     or p_recipient_participant_id is null
     or p_memory_ids is null
     or coalesce(pg_catalog.array_length(p_memory_ids, 1), 0) = 0 then
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_sender_participant_id
       and p.revoked_at is null
       and p.kind <> 'external_contact'
  ) or not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = p_recipient_participant_id
       and p.revoked_at is null
       and p.kind <> 'external_contact'
  ) then
    return;
  end if;

  select coalesce(pg_catalog.array_agg(d.mid order by d.mid::text asc), '{}'::uuid[])
    into v_unique_ids
    from (
      select distinct mid
        from pg_catalog.unnest(p_memory_ids) as mid
       where mid is not null
    ) as d;

  perform 1
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and r.id = any(v_unique_ids)
     and r.scope in ('conversation', 'workspace')
   order by r.id::text asc
   for share;

  return query
    select r.id, r.scope, r.anchor_id, r.current_version
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.id = any(v_unique_ids)
       and r.scope in ('conversation', 'workspace')
       and r.status = 'active'
       and (r.ends_at is null or r.ends_at > pg_catalog.clock_timestamp())
       and (
         r.scope = 'workspace'
         or (
           exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = r.conversation_id
                and cm.participant_id = p_sender_participant_id
                and cm.revoked_at is null
           )
           and exists (
             select 1
               from public.conversation_members cm
              where cm.workspace_id = v_workspace_id
                and cm.conversation_id = r.conversation_id
                and cm.participant_id = p_recipient_participant_id
                and cm.revoked_at is null
           )
         )
       )
     order by r.id::text asc;
end;
$$;

create or replace function private.compliance_scrub_columns(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_table
    when 'requests' then array['title', 'body', 'input', 'updated_at']
    when 'request_responses' then array['text', 'data']
    when 'request_transitions' then array['note']
    when 'handoffs' then array['title', 'objective', 'summary', 'expected_result', 'decisions', 'constraints',
      'open_questions', 'citations', 'result_summary', 'updated_at']
    when 'handoff_items' then array['note']
    when 'handoff_transitions' then array['note']
    when 'handoff_memories' then array['note']
    when 'knowledge_requests' then array['question', 'purpose', 'updated_at']
    when 'knowledge_responses' then array['answer', 'note', 'sources', 'uncertainties']
    when 'approvals' then array['parameters', 'reason', 'consequences', 'updated_at']
    when 'approval_decisions' then array['note']
    when 'memory_records' then array['title', 'summary', 'body', 'tags', 'knowledge_domains', 'search_vector',
      'ends_at', 'answer_key', 'stands_on_message_ids']
    when 'memory_versions' then array['title', 'summary', 'body', 'tags', 'knowledge_domains', 'sources', 'change_reason']
    when 'memory_conflicts' then array['reason', 'claim', 'resolution_note']
    else array[]::text[]
  end
$$;

create or replace function private.refuse_change_of_confirmed_fact()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if new.version = 1 or new.action not in ('update', 'resolve', 'supersede', 'archive') then
    return new;
  end if;
  if new.author_kind = 'human' then
    select r.confirmed_by_participant_id, r.confirmed_at
      into new.confirmed_by_participant_id, new.confirmed_at
      from public.memory_records r
     where r.workspace_id = new.workspace_id
       and r.id = new.memory_id;
    return new;
  end if;
  if exists (
    select 1 from public.memory_records r
     where r.workspace_id = new.workspace_id
       and r.id = new.memory_id
       and r.confirmed_by_participant_id is not null
  ) or (new.action in ('resolve', 'supersede') and exists (
    select 1
      from public.memory_conflicts c
      join public.memory_records o
        on o.workspace_id = c.workspace_id
       and o.id = c.conflicting_memory_id
       and o.confirmed_by_participant_id is not null
       and o.id is distinct from new.related_memory_id
     where c.workspace_id = new.workspace_id
       and c.memory_id = new.memory_id
       and (c.status = 'open' or c.resolution_version = new.version)
  )) then
    raise exception 'a_person_confirmed_this_fact' using errcode = 'NB405';
  end if;
  return new;
end;
$$;

create or replace function private.save_kept_answer_in_tx(
  p_conversation_id uuid,
  p_author_participant_id uuid,
  p_author_kind text,
  p_knowledge_request_id uuid,
  p_answer_message_id uuid,
  p_question text,
  p_answer text,
  p_domains text[],
  p_sources jsonb,
  p_stands_on_message_ids uuid[],
  p_is_only_outside boolean,
  p_ends_at timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_id uuid := pg_catalog.gen_random_uuid();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_question text := pg_catalog.btrim(pg_catalog.regexp_replace(p_question, '\s+', ' ', 'g'));
  v_title text;
  v_status text := case when p_is_only_outside then 'proposed' else 'active' end;
  v_domains text[] := case when util.are_valid_memory_labels(p_domains, 8) then p_domains else '{}'::text[] end;
  v_sources jsonb;
  v_key text;
  v_old public.memory_records%rowtype;
begin
  if p_ends_at <= v_now then
    return null;
  end if;

  v_title := case when pg_catalog.char_length(v_question) <= 200 then v_question
    else pg_catalog.left(v_question, 199) || U&'\2026' end;
  v_sources := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'kind', 'knowledge_request', 'knowledgeRequestId', p_knowledge_request_id))
    || coalesce((
      select pg_catalog.jsonb_agg(s.value order by s.ordinality)
        from pg_catalog.jsonb_array_elements(p_sources) with ordinality s
       where s.ordinality <= 19
    ), '[]'::jsonb);
  v_key := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    p_author_participant_id::text || ':' || pg_catalog.lower(v_question), 'UTF8')), 'hex');

  if v_status = 'active' then
    select * into v_old
      from public.memory_records r
     where r.workspace_id = v_workspace_id
       and r.conversation_id = p_conversation_id
       and r.answer_key = v_key
       and r.status = 'active'
       and r.confirmed_by_participant_id is null
       and p_author_participant_id = (select t.author_participant_id from private.author_of_text(r.id) t)
     order by r.created_at desc
     limit 1
     for no key update skip locked;
  end if;

  insert into public.memory_records (
    id, workspace_id, scope, conversation_id, anchor_id, kind, status, origin, current_version,
    title, body, tags, knowledge_domains, created_at, updated_at,
    ends_at, answer_message_id, stands_on_message_ids, answer_key
  ) values (
    v_id, v_workspace_id, 'conversation', p_conversation_id, p_conversation_id, 'fact', v_status, 'direct', 1,
    v_title, p_answer, '{}'::text[], v_domains, v_now, v_now,
    p_ends_at, p_answer_message_id, p_stands_on_message_ids, v_key
  );
  insert into public.memory_versions (
    workspace_id, memory_id, scope, anchor_id, kind, version, action, status,
    title, body, tags, knowledge_domains, sources, author_participant_id, author_kind, created_at
  ) values (
    v_workspace_id, v_id, 'conversation', p_conversation_id, 'fact', 1, 'create', v_status,
    v_title, p_answer, '{}'::text[], v_domains, v_sources, p_author_participant_id, p_author_kind, v_now
  );
  perform private.record_memory_audit(
    v_workspace_id, 'participant', p_author_participant_id, 'memory.created', 'memory_record', v_id,
    pg_catalog.jsonb_build_object('scope', 'conversation', 'conversation_id', p_conversation_id,
      'kind', 'fact', 'version', 1, 'status', v_status));

  if v_old.id is not null then
    update public.memory_records r
       set status = 'superseded', superseded_by_memory_id = v_id, current_version = r.current_version + 1,
           updated_at = v_now, terminal_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_old.id;
    insert into public.memory_versions (
      workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status,
      title, summary, body, tags, knowledge_domains, sources, author_participant_id, author_kind,
      related_memory_id, created_at
    )
    select v.workspace_id, v.memory_id, v.scope, v.anchor_id, v.kind, v.version + 1, 'active', 'supersede', 'superseded',
        v.title, v.summary, v.body, v.tags, v.knowledge_domains, v.sources, p_author_participant_id, p_author_kind,
        v_id, v_now
      from public.memory_versions v
     where v.workspace_id = v_workspace_id
       and v.memory_id = v_old.id
       and v.version = v_old.current_version;
    perform private.record_memory_audit(
      v_workspace_id, 'participant', p_author_participant_id, 'memory.superseded', 'memory_record', v_old.id,
      pg_catalog.jsonb_build_object('scope', 'conversation', 'conversation_id', p_conversation_id,
        'kind', 'fact', 'version', v_old.current_version + 1, 'status', 'superseded'));
  end if;
  return v_id;
end;
$$;

create or replace function private.uploader_of_file(p_artefact_version_id uuid)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  select av.uploaded_by_participant_id
    from public.artefact_versions av
   where av.workspace_id = private.current_workspace_id()
     and av.id = p_artefact_version_id
$$;

create or replace function private.sources_that_count(p_sources jsonb, p_answer_message_id uuid)
returns table (total bigint, message_ids uuid[], is_outside boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  select count(*),
      case when coalesce(pg_catalog.bool_and(w.message_id is not null), true)
        then coalesce(pg_catalog.array_agg(w.message_id order by w.message_id), '{}'::uuid[]) end,
      coalesce(pg_catalog.bool_and(p.kind = 'external_contact') filter (where p.id is not null), false)
    from (
      select distinct coalesce((s.value ->> 'messageId')::uuid, answered.message_id) as message_id,
          (s.value ->> 'artefactVersionId')::uuid as artefact_version_id, s.value ->> 'url' as url
        from pg_catalog.jsonb_array_elements(p_sources) s
        left join public.knowledge_responses answered
          on answered.workspace_id = private.current_workspace_id()
         and answered.knowledge_request_id = (s.value ->> 'knowledgeRequestId')::uuid
    ) w
    left join public.messages m
      on m.workspace_id = private.current_workspace_id()
     and m.id = w.message_id
    left join public.participants p
      on p.workspace_id = private.current_workspace_id()
     and p.id = coalesce(m.sender_participant_id, private.uploader_of_file(w.artefact_version_id))
   where case
     when w.message_id is not null then m.id is not null and m.id is distinct from p_answer_message_id
       and m.deleted_at is null and m.redacted_at is null and not exists (
         select 1 from public.knowledge_responses kr
          where kr.workspace_id = m.workspace_id
            and kr.message_id = m.id
            and (kr.outcome not in ('answered', 'partial') or pg_catalog.jsonb_array_length(kr.sources) > 0)
       )
     else w.artefact_version_id is not null or w.url is not null
   end
$$;

create or replace function private.keep_answer_in_tx(
  p_knowledge_request_id uuid,
  p_answer_message_id uuid,
  p_answer text,
  p_sources jsonb,
  p_as_of_at timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_question record;
  v_source record;
begin
  select kr.question, kr.domains, kr.conversation_id, p.id as author_id, p.kind as author_kind into v_question
    from public.knowledge_requests kr
    join public.conversations c
      on c.workspace_id = kr.workspace_id
     and c.id = kr.conversation_id
     and c.kind in ('public_channel', 'private_channel')
    join public.participants p
      on p.workspace_id = kr.workspace_id
     and p.id = kr.recipient_participant_id
     and p.kind in ('human', 'agent', 'service')
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id
     and kr.persistence_preference <> 'none';
  if not found or coalesce(pg_catalog.jsonb_array_length(p_sources), 0) = 0 then
    return null;
  end if;

  select * into v_source from private.sources_that_count(p_sources, p_answer_message_id);
  if v_source.total = 0 then
    return null;
  end if;

  return private.save_kept_answer_in_tx(
    v_question.conversation_id, v_question.author_id, v_question.author_kind, p_knowledge_request_id,
    p_answer_message_id, v_question.question, p_answer, v_question.domains, p_sources,
    v_source.message_ids, v_source.is_outside,
    p_as_of_at + interval '30 days');
end;
$$;

create or replace function private.publish_knowledge_answer_in_tx(
  p_knowledge_request_id uuid,
  p_outcome text,
  p_answer text,
  p_note text,
  p_sources jsonb,
  p_uncertainties text[],
  p_as_of_at timestamptz,
  p_idempotency_key text,
  p_payload_hash text,
  p_decided_by_participant_id uuid,
  p_person_decision text
)
returns table (
  response_id uuid,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  inbox_count integer,
  as_of_at timestamptz,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_kreq public.knowledge_requests%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_thread_root_id uuid;
  v_mention_ids uuid[] := '{}'::uuid[];
  v_msg_text text;
  v_core record;
begin
  select * into strict v_kreq
    from public.knowledge_requests kr
   where kr.workspace_id = private.current_workspace_id()
     and kr.id = p_knowledge_request_id;

  select m.id into v_thread_root_id
    from public.messages m
   where m.workspace_id = v_kreq.workspace_id
     and m.conversation_id = v_kreq.conversation_id
     and m.id = v_kreq.origin_message_id
     and m.deleted_at is null
     and m.thread_root_message_id is null;

  if exists (
    select 1
      from public.conversation_members cm
      join public.participants p
        on p.workspace_id = cm.workspace_id
       and p.id = cm.participant_id
     where cm.workspace_id = v_kreq.workspace_id
       and cm.conversation_id = v_kreq.conversation_id
       and cm.participant_id = v_kreq.requester_participant_id
       and cm.revoked_at is null
       and p.revoked_at is null
  ) then
    v_mention_ids := array[v_kreq.requester_participant_id];
  end if;

  if p_outcome in ('unknown', 'restricted', 'declined') then
    v_msg_text := 'Knowledge answer: ' || p_outcome;
    as_of_at := null;
  else
    v_msg_text := pg_catalog.left('Knowledge answer (' || p_outcome || '): ' || p_answer, 16000);
    as_of_at := coalesce(p_as_of_at, v_now);
  end if;

  select * into strict v_core
    from private.append_message_core_with_refs_in_tx(
      v_kreq.conversation_id,
      v_kreq.recipient_participant_id,
      pg_catalog.gen_random_uuid(),
      'knowledge:answer:' || v_kreq.id::text,
      p_payload_hash,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
        pg_catalog.jsonb_build_object(
          'type', 'knowledge_ref',
          'knowledgeRequestId', v_kreq.id::text,
          'action', 'answer',
          'status', 'responded',
          'outcome', p_outcome
        )
      ),
      'knowledge_response',
      null,
      null,
      v_kreq.correlation_id,
      v_kreq.origin_message_id,
      v_thread_root_id,
      false,
      v_mention_ids,
      v_kreq.id,
      '{}'::uuid[]
    );

  response_id := pg_catalog.gen_random_uuid();
  insert into public.knowledge_responses (
    id, workspace_id, conversation_id, knowledge_request_id, responder_participant_id,
    outcome, answer, note, sources, uncertainties, as_of_at,
    message_id, idempotency_key, payload_hash, created_at,
    decided_by_participant_id, person_decision
  ) values (
    response_id, v_kreq.workspace_id, v_kreq.conversation_id, v_kreq.id, v_kreq.recipient_participant_id,
    p_outcome, p_answer, p_note, p_sources, p_uncertainties, as_of_at,
    v_core.message_id, p_idempotency_key, p_payload_hash, v_now,
    p_decided_by_participant_id, p_person_decision
  );

  update public.knowledge_requests kr
     set status = 'responded', terminal_at = v_now, updated_at = v_now
   where kr.workspace_id = v_kreq.workspace_id
     and kr.id = v_kreq.id;

  if p_outcome = 'answered' and p_person_decision is distinct from 'changed' then
    perform private.keep_answer_in_tx(
      v_kreq.id, v_core.message_id,
      pg_catalog.left(pg_catalog.concat_ws(E'\n\n', p_answer, p_note, nullif(pg_catalog.array_to_string(p_uncertainties, E'\n\n'), '')), 16000),
      p_sources, as_of_at);
  end if;

  message_id := v_core.message_id;
  sequence := v_core.sequence;
  outbox_id := v_core.outbox_id;
  inbox_count := v_core.inbox_count;
  created_at := v_now;
  return next;
end;
$$;

create or replace function private.confirm_fact_in_tx(
  p_memory_id uuid,
  p_expected_version integer,
  p_idempotency_key text
)
returns table (outcome text, record_json jsonb, replayed boolean, current_version integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_now timestamptz;
  v_fact public.memory_records%rowtype;
  v_earlier public.memory_versions%rowtype;
  v_hash text := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('v', 1, 'confirm', p_memory_id, 'version', p_expected_version)::text, 'UTF8')), 'hex');
begin
  replayed := false;
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    outcome := 'human_confirmation_required';
    return next;
    return;
  end if;
  if p_memory_id is null or p_expected_version is null or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) not between 1 and 256 or p_idempotency_key ~ '^extract:' then
    outcome := 'invalid_input';
    return next;
    return;
  end if;

  perform 1 from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_caller_id and p.revoked_at is null for share;
  select * into v_fact
    from public.memory_records r
   where r.workspace_id = v_workspace_id
     and r.id = p_memory_id
     and r.kind = 'fact'
     and case r.scope
       when 'conversation' then private.is_conversation_member(v_workspace_id, r.conversation_id)
       when 'personal' then r.owner_participant_id = v_caller_id
       else true
     end
   for no key update;
  if not found then
    outcome := 'memory_unavailable';
    return next;
    return;
  end if;
  current_version := v_fact.current_version;

  select * into v_earlier
    from public.memory_versions v
   where v.workspace_id = v_workspace_id
     and v.author_participant_id = v_caller_id
     and v.idempotency_key = p_idempotency_key;
  if found then
    outcome := case when v_earlier.payload_hash = v_hash then 'ok' else 'idempotency_conflict' end;
    replayed := outcome = 'ok';
    record_json := case when replayed then
      private.memory_version_snapshot(v_workspace_id, p_memory_id, v_earlier.version) end;
    return next;
    return;
  end if;

  if exists (
    select 1 from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = v_fact.conversation_id
       and c.archived_at is not null
  ) then
    outcome := 'conversation_archived';
    return next;
    return;
  end if;
  if v_fact.status not in ('active', 'proposed')
     or (v_fact.replaces_memory_id is not null and v_fact.status = 'proposed')
     or v_fact.body = '[redacted]'
     or private.lost_its_sources(v_workspace_id, v_fact.stands_on_message_ids) then
    outcome := 'invalid_transition';
    return next;
    return;
  end if;
  if v_fact.current_version <> p_expected_version then
    outcome := 'memory_version_conflict';
    return next;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  update public.memory_records r
     set status = 'active', current_version = r.current_version + 1, updated_at = v_now,
         confirmed_by_participant_id = v_caller_id, confirmed_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = p_memory_id;
  insert into public.memory_versions (
    workspace_id, memory_id, scope, anchor_id, kind, version, from_status, action, status,
    title, summary, body, tags, knowledge_domains, sources, confirmed_by_participant_id, confirmed_at,
    author_participant_id, author_kind, idempotency_key, payload_hash, created_at
  )
  select v.workspace_id, v.memory_id, v.scope, v.anchor_id, v.kind, v.version + 1, v.status, 'confirm', 'active',
      v.title, v.summary, v.body, v.tags, v.knowledge_domains, v.sources, v_caller_id, v_now,
      v_caller_id, 'human', p_idempotency_key, v_hash, v_now
    from public.memory_versions v
   where v.workspace_id = v_workspace_id
     and v.memory_id = p_memory_id
     and v.version = v_fact.current_version;
  if v_fact.scope <> 'personal' then
    perform private.record_memory_audit(
      v_workspace_id, 'participant', v_caller_id, 'memory.confirmed', 'memory_record', p_memory_id,
      pg_catalog.jsonb_build_object('scope', v_fact.scope, 'conversation_id', v_fact.conversation_id,
        'kind', 'fact', 'version', v_fact.current_version + 1, 'status', 'active'));
  end if;
  outcome := 'ok';
  current_version := v_fact.current_version + 1;
  record_json := private.memory_version_snapshot(v_workspace_id, p_memory_id, current_version);
  return next;
end;
$$;

create or replace function private.open_disagreement(p_memory_id uuid)
returns table (other_memory_id uuid, other_text text, reason text)
language sql
stable
set search_path = ''
as $$
  select o.id, coalesce(o.body, o.summary, o.title, c.claim), c.reason
    from public.memory_conflicts c
    left join public.memory_records o
      on o.workspace_id = c.workspace_id
     and o.id = case when c.memory_id = p_memory_id then c.conflicting_memory_id else c.memory_id end
     and o.status in ('proposed', 'active', 'disputed')
     and (o.ends_at is null or o.ends_at > pg_catalog.now())
   where c.workspace_id = private.current_workspace_id()
     and c.status = 'open'
     and (c.memory_id = p_memory_id or (c.conflicting_memory_id = p_memory_id and o.id is not null))
   order by c.created_at desc
   limit 1
$$;

create or replace function private.author_of_text(p_memory_id uuid)
returns table (author_participant_id uuid, is_first boolean)
language sql
stable
set search_path = ''
as $$
  select v.author_participant_id, v.version = 1
    from public.memory_versions v
    left join public.memory_versions b
      on b.workspace_id = v.workspace_id
     and b.memory_id = v.memory_id
     and b.version = v.version - 1
   where v.workspace_id = private.current_workspace_id()
     and v.memory_id = p_memory_id
     and (b.version is null or (v.title, v.summary, v.body) is distinct from (b.title, b.summary, b.body))
   order by v.version desc
   limit 1
$$;

create or replace function private.describe_facts(p_memory_ids uuid[])
returns table (
  memory_id uuid,
  ends_at timestamptz,
  answer_message_id uuid,
  said_by_participant_id uuid,
  confirmed_by_participant_id uuid,
  other_memory_id uuid,
  other_text text,
  reason text
)
language sql
stable
set search_path = ''
as $$
  select r.id, r.ends_at, case when t.is_first then r.answer_message_id end, t.author_participant_id,
      r.confirmed_by_participant_id, d.other_memory_id, d.other_text, d.reason
    from public.memory_records r
   cross join lateral private.author_of_text(r.id) t
    left join lateral private.open_disagreement(r.id) d on true
   where r.workspace_id = private.current_workspace_id()
     and r.id = any(p_memory_ids)
     and (r.kind = 'fact' or d.reason is not null)
$$;

create or replace function private.find_similar_facts(p_conversation_ids uuid[], p_questions text[], p_limit integer)
returns table (
  place bigint,
  rank bigint,
  memory_id uuid,
  question text,
  answer text,
  said_by_participant_id uuid,
  answer_message_id uuid,
  kept_at timestamptz,
  ends_at timestamptz,
  confirmed_by_participant_id uuid,
  confirmed_at timestamptz,
  is_disputed boolean,
  is_said_to_be_wrong boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with asked as materialized (
    select q.place, q.conversation_id, pg_catalog.tsvector_to_array(pg_catalog.ts_filter(
        util.build_memory_search_vector(pg_catalog.left(q.question, 4000), null, null, null, null, null, null), '{a}')) as words
      from unnest(p_conversation_ids, p_questions) with ordinality as q(conversation_id, question, place)
     where q.place <= 10
  ), readable as materialized (
    select c.conversation_id
      from (select distinct a.conversation_id from asked a) c
     where private.current_principal_kind() in ('human', 'machine')
       and private.has_scope('memory:read')
       and private.is_conversation_member(private.current_workspace_id(), c.conversation_id)
  ), facts as materialized (
    select r.id, r.conversation_id, r.confirmed_at, r.created_at,
        pg_catalog.tsvector_to_array(pg_catalog.ts_filter(r.search_vector, '{a}')) as words
      from readable c
      join public.memory_records r
        on r.workspace_id = private.current_workspace_id()
       and r.conversation_id = c.conversation_id
     where r.scope = 'conversation'
       and r.kind = 'fact'
       and r.status in ('active', 'disputed')
       and (r.ends_at is null or r.ends_at > pg_catalog.now())
  ), shared as (
    select a.place, f.id, count(*) as common, min(f.confirmed_at) as confirmed_at, min(f.created_at) as created_at
      from (
        select x.place, x.conversation_id, pg_catalog.cardinality(x.words) as size, pg_catalog.unnest(x.words) as word
          from asked x
      ) a
      join (
        select x.id, x.conversation_id, x.confirmed_at, x.created_at,
            pg_catalog.cardinality(x.words) as size, pg_catalog.unnest(x.words) as word
          from facts x
      ) f on f.conversation_id = a.conversation_id and f.word = a.word
     group by a.place, f.id
    having count(*) >= 2 and count(*) * 2 >= min(least(f.size, a.size))
  ), ranked as (
    select s.place, s.id, pg_catalog.row_number() over (
        partition by s.place order by s.common desc, s.confirmed_at desc nulls last, s.created_at desc) as rank
      from shared s
  )
  select k.place, k.rank, r.id, r.title, coalesce(r.body, r.summary, r.title), t.author_participant_id,
      case when t.is_first then r.answer_message_id end, r.created_at, r.ends_at,
      r.confirmed_by_participant_id, r.confirmed_at, exists (
        select 1
          from public.memory_conflicts c
         where c.workspace_id = r.workspace_id
           and c.status = 'open'
           and (c.memory_id = r.id or c.conflicting_memory_id = r.id)
      ), r.status = 'disputed'
    from ranked k
    join public.memory_records r
      on r.workspace_id = private.current_workspace_id()
     and r.id = k.id
   cross join lateral private.author_of_text(r.id) t
   where k.rank <= least(greatest(coalesce(p_limit, 3), 1), 10)
$$;

create or replace function private.lock_facts_on_messages(p_message_ids uuid[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform 1
    from public.memory_records r
   where r.workspace_id = private.current_workspace_id()
     and (r.stands_on_message_ids && p_message_ids or r.answer_message_id = any(p_message_ids))
   order by r.id::text
   for no key update;
end;
$$;

create or replace function private.lock_files_of_message_in_tx(p_conversation_id uuid, p_message_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform private.lock_facts_on_messages(array[p_message_id]);
  perform 1
    from public.artefacts a
   where a.workspace_id = private.current_workspace_id()
     and a.id in (
       select r.artefact_id
         from private.message_artefact_refs r
        where r.workspace_id = private.current_workspace_id()
          and r.conversation_id = p_conversation_id
          and r.message_id = p_message_id
     )
   order by a.id::text asc
   for no key update;
end;
$$;

create or replace function private.redact_correlated_message_in_tx(p_message_id uuid, p_reason_code text)
returns table (
  outcome text,
  message_id uuid,
  kind text,
  entity_type text,
  entity_id uuid,
  redacted_message_count integer,
  redacted_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ws uuid := private.current_workspace_id();
  v_actor uuid := private.current_participant_id();
  v_msg public.messages%rowtype;
  v_entity_type text;
  v_entity_id uuid;
  v_ids uuid[];
  v_related uuid[];
  v_now timestamptz;
  v_count integer;
  v_placeholder constant text := '[redacted]';
  v_block constant jsonb := '{"type": "redacted", "reason": "correlated_redaction"}'::jsonb;
begin
  if not private.is_compliance_admin() then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if p_message_id is null
     or p_reason_code is null
     or p_reason_code not in ('personal_data', 'confidential', 'legal_request', 'other') then
    return query select 'invalid_input'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  if not found then
    return query select 'not_found'::text, null::uuid, null::text, null::text, null::uuid, null::integer, null::timestamptz;
    return;
  end if;
  if v_msg.kind = 'message' then
    return query select 'not_correlated'::text, v_msg.id, v_msg.kind, null::text, null::uuid, 0, null::timestamptz;
    return;
  end if;

  v_entity_type := case
    when v_msg.kind in ('request', 'response', 'event') then 'request'
    when v_msg.kind = 'handoff' then 'handoff'
    when v_msg.kind in ('knowledge_request', 'knowledge_response') then 'knowledge_request'
    else 'approval'
  end;
  v_entity_id := coalesce(v_msg.request_id, v_msg.handoff_id, v_msg.knowledge_request_id, v_msg.approval_id);

  v_related := array(
    select m2.id
      from public.messages m2
     where m2.workspace_id = v_ws
       and m2.kind <> 'message'
       and case v_entity_type
         when 'request' then m2.request_id
         when 'handoff' then m2.handoff_id
         when 'knowledge_request' then m2.knowledge_request_id
         else m2.approval_id
       end = v_entity_id
  );
  if v_entity_type = 'handoff' then
    perform private.lock_facts_on_messages(v_related);
  end if;

  if v_entity_type = 'approval' then
    perform 1 from public.approvals a where a.workspace_id = v_ws and a.id = v_entity_id for no key update;
  elsif v_entity_type = 'request' then
    perform 1 from public.requests r where r.workspace_id = v_ws and r.id = v_entity_id for no key update;
  elsif v_entity_type = 'knowledge_request' then
    perform 1 from public.knowledge_requests k where k.workspace_id = v_ws and k.id = v_entity_id for no key update;
  else
    perform 1
      from public.artefacts a
     where a.workspace_id = v_ws
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null)
     order by a.id
       for no key update;
    perform 1 from public.handoffs h where h.workspace_id = v_ws and h.id = v_entity_id for no key update;
    perform 1
      from public.handoff_exports x
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting')
     order by x.id
       for no key update;
  end if;

  if v_entity_type <> 'handoff' then
    perform private.lock_facts_on_messages(v_related);
  end if;

  select pg_catalog.array_agg(m.id order by m.id) into v_ids
    from (
      select m2.id
        from public.messages m2
       where m2.workspace_id = v_ws
         and m2.kind <> 'message'
         and m2.redacted_at is null
         and (
           (v_entity_type = 'request' and m2.request_id = v_entity_id)
           or (v_entity_type = 'handoff' and m2.handoff_id = v_entity_id)
           or (v_entity_type = 'knowledge_request' and m2.knowledge_request_id = v_entity_id)
           or (v_entity_type = 'approval' and m2.approval_id = v_entity_id)
         )
       order by m2.id
         for no key update
    ) m;

  select * into v_msg from public.messages m where m.workspace_id = v_ws and m.id = p_message_id;
  if v_msg.redacted_at is not null then
    return query select 'already_redacted'::text, v_msg.id, v_msg.kind, v_entity_type, v_entity_id, 0, v_msg.redacted_at;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();
  perform private.begin_compliance_op('redact', v_ws);

  if v_entity_type = 'request' then
    update public.requests r set title = v_placeholder, body = v_placeholder, input = '{}'::jsonb, updated_at = v_now
     where r.workspace_id = v_ws and r.id = v_entity_id;
    update public.request_responses rr set text = v_placeholder, data = '{}'::jsonb
     where rr.workspace_id = v_ws and rr.request_id = v_entity_id;
    update public.request_transitions rt set note = null
     where rt.workspace_id = v_ws and rt.request_id = v_entity_id and rt.note is not null;
  elsif v_entity_type = 'handoff' then
    update public.handoffs h
       set title = v_placeholder, objective = v_placeholder, summary = v_placeholder, expected_result = v_placeholder,
           decisions = '[]'::jsonb, constraints = '[]'::jsonb, open_questions = '[]'::jsonb, citations = '[]'::jsonb,
           result_summary = case when h.result_summary is null then null else v_placeholder end, updated_at = v_now
     where h.workspace_id = v_ws and h.id = v_entity_id;
    update public.handoff_items hi set note = null
     where hi.workspace_id = v_ws and hi.handoff_id = v_entity_id and hi.note is not null;
    update public.handoff_transitions ht set note = null
     where ht.workspace_id = v_ws and ht.handoff_id = v_entity_id and ht.note is not null;
    update public.handoff_memories hm set note = null
     where hm.workspace_id = v_ws and hm.handoff_id = v_entity_id and hm.note is not null;
    update public.artefacts a
       set revoked_at = v_now, revoked_by_participant_id = v_actor, revoke_reason = 'correlated redaction', updated_at = v_now
     where a.workspace_id = v_ws
       and a.revoked_at is null
       and a.id in (select x.artefact_id from public.handoff_exports x
                     where x.workspace_id = v_ws and x.handoff_id = v_entity_id and x.artefact_id is not null);
    update public.handoff_exports x
       set status = 'failed',
           error_reason = 'handoff_redacted',
           lease_token = null,
           lease_expires_at = null,
           completed_at = v_now,
           updated_at = v_now
     where x.workspace_id = v_ws
       and x.handoff_id = v_entity_id
       and x.status in ('pending', 'exporting');
  elsif v_entity_type = 'knowledge_request' then
    update public.knowledge_requests k set question = v_placeholder, purpose = v_placeholder, updated_at = v_now
     where k.workspace_id = v_ws and k.id = v_entity_id;
    update public.knowledge_responses kr
       set answer = case when kr.answer is null then null else v_placeholder end, note = null,
           sources = '[]'::jsonb, uncertainties = '{}'::text[]
     where kr.workspace_id = v_ws and kr.knowledge_request_id = v_entity_id;
  else
    update public.approvals a
       set parameters = '{}'::jsonb, reason = v_placeholder, consequences = v_placeholder, updated_at = v_now
     where a.workspace_id = v_ws and a.id = v_entity_id;
    update public.approval_decisions d set note = null
     where d.workspace_id = v_ws and d.approval_id = v_entity_id and d.note is not null;
  end if;

  update public.messages m
     set blocks = case
           when m.kind in ('approval_request', 'approval_response') then pg_catalog.jsonb_build_array(v_block)
           else pg_catalog.jsonb_build_array(v_block, m.blocks -> 1)
         end,
         redacted_at = v_now,
         redacted_by_participant_id = v_actor
   where m.workspace_id = v_ws and m.id = any (v_ids);
  get diagnostics v_count = row_count;

  delete from public.message_mentions mm where mm.workspace_id = v_ws and mm.message_id = any (v_ids);
  delete from private.message_artefact_refs r where r.workspace_id = v_ws and r.message_id = any (v_ids);
  update public.adapter_deliveries ad set frozen_email_body = null
   where ad.workspace_id = v_ws and ad.message_id = any (v_ids) and ad.frozen_email_body is not null;

  perform private.end_compliance_op('redact', v_ws);
  perform private.record_compliance_audit(v_ws, v_actor, 'message.correlated_redacted', 'message', p_message_id,
    pg_catalog.jsonb_build_object('conversation_id', v_msg.conversation_id, 'kind', v_msg.kind,
      'entity_type', v_entity_type, 'entity_id', v_entity_id, 'reason_code', p_reason_code,
      'message_count', v_count));
  return query select 'redacted'::text, p_message_id, v_msg.kind, v_entity_type, v_entity_id, v_count, v_now;
end;
$$;

create or replace function private.lock_sources_in_tx(p_memory_id uuid, p_sources jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_message_ids uuid[] := array(
    select (s.value ->> 'messageId')::uuid
      from pg_catalog.jsonb_array_elements(p_sources) s
     where s.value ->> 'kind' = 'message'
  );
  v_question_ids uuid[] := array(
    select (s.value ->> 'knowledgeRequestId')::uuid
      from pg_catalog.jsonb_array_elements(p_sources) s
     where s.value ->> 'kind' = 'knowledge_request'
  );
begin
  if private.current_principal_kind() = 'machine' then
    perform private.lock_active_connection(v_workspace_id, private.current_connection_id());
  end if;
  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = private.current_participant_id()
   for share;
  perform 1
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id in (
       select r.conversation_id from public.memory_records r
        where r.workspace_id = v_workspace_id and r.id = p_memory_id
       union
       select m.conversation_id from public.messages m
        where m.workspace_id = v_workspace_id and m.id = any(v_message_ids)
       union
       select kr.conversation_id from public.knowledge_requests kr
        where kr.workspace_id = v_workspace_id and kr.id = any(v_question_ids)
     )
   order by c.id::text
   for share;
  perform 1
    from public.knowledge_requests kr
   where kr.workspace_id = v_workspace_id
     and kr.id = any(v_question_ids)
   order by kr.id::text
   for share;
end;
$$;

create or replace function private.move_sources_of_fact()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_answer_message_id uuid;
  v_message_ids uuid[];
begin
  if new.version = 1 or new.action not in ('update', 'resolve') then
    return null;
  end if;
  select r.answer_message_id into v_answer_message_id
    from public.memory_records r
   where r.workspace_id = new.workspace_id
     and r.id = new.memory_id
     and r.answer_key is not null;
  if not found then
    return null;
  end if;
  select c.message_ids into v_message_ids from private.sources_that_count(new.sources, v_answer_message_id) c;
  update public.memory_records r
     set stands_on_message_ids = v_message_ids
   where r.workspace_id = new.workspace_id
     and r.id = new.memory_id
     and r.stands_on_message_ids is distinct from v_message_ids;
  return null;
end;
$$;

create or replace function private.end_facts_without_source()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_claim text := pg_catalog.current_setting('nech.workspace_id', true);
  v_facts uuid[];
begin
  if (old.deleted_at is not null or new.deleted_at is null) and (old.redacted_at is not null or new.redacted_at is null) then
    return null;
  end if;
  perform pg_catalog.set_config('nech.workspace_id', new.workspace_id::text, true);
  v_facts := array(
    select r.id
      from public.memory_records r
     where r.workspace_id = new.workspace_id
       and r.stands_on_message_ids is not null
       and new.id = any(r.stands_on_message_ids)
     order by r.id::text
     for no key update
  );
  update public.memory_records r
     set ends_at = pg_catalog.clock_timestamp()
   where r.workspace_id = new.workspace_id
     and r.id = any(v_facts)
     and (r.ends_at is null or r.ends_at > pg_catalog.clock_timestamp())
     and private.lost_its_sources(r.workspace_id, r.stands_on_message_ids);
  perform pg_catalog.set_config('nech.workspace_id', coalesce(v_workspace_claim, ''), true);
  return null;
end;
$$;

create or replace function private.redact_facts_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_facts uuid[];
  v_disputed uuid[];
begin
  if pg_catalog.current_setting('nech.compliance_op', true) is distinct from 'redact' then
    return null;
  end if;
  with emptied as (
    update public.memory_records r
       set title = '[redacted]', summary = null, body = '[redacted]', tags = '{}', knowledge_domains = '{}',
           ends_at = pg_catalog.clock_timestamp(), stands_on_message_ids = '{}',
           answer_key = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.gen_random_uuid()::text, 'UTF8')), 'hex')
     where r.workspace_id = new.workspace_id
       and r.conversation_id = new.conversation_id
       and r.answer_message_id = new.message_id
    returning r.id
  )
  select pg_catalog.array_agg(e.id) into v_facts from emptied e;
  if v_facts is null then
    return null;
  end if;
  select coalesce(pg_catalog.array_agg(distinct c.memory_id), '{}') into v_disputed
    from public.memory_conflicts c
   where c.workspace_id = new.workspace_id
     and (c.memory_id = any(v_facts) or c.conflicting_memory_id = any(v_facts));
  update public.memory_versions v
     set title = '[redacted]', summary = null, body = '[redacted]', tags = '{}', knowledge_domains = '{}',
         sources = '[]'::jsonb, change_reason = null
   where v.workspace_id = new.workspace_id
     and v.memory_id = any(v_facts);
  update public.memory_versions v
     set change_reason = null
    from public.memory_conflicts c
   where c.workspace_id = new.workspace_id
     and c.conflicting_memory_id = any(v_facts)
     and v.workspace_id = c.workspace_id
     and v.memory_id = c.memory_id
     and v.version in (c.opened_version, c.resolution_version)
     and v.change_reason is not null;
  update public.memory_versions v
     set change_reason = null
   where v.workspace_id = new.workspace_id
     and v.related_memory_id = any(v_facts)
     and v.change_reason is not null;
  update public.memory_versions v
     set change_reason = null
    from public.memory_records r
   where r.workspace_id = new.workspace_id
     and r.replaces_memory_id = any(v_facts || v_disputed)
     and v.workspace_id = r.workspace_id
     and v.memory_id = r.id
     and v.action = 'confirm'
     and v.change_reason is not null;
  update public.memory_conflicts c
     set reason = '[redacted]', claim = null, resolution_note = null
   where c.workspace_id = new.workspace_id
     and (c.memory_id = any(v_facts) or c.conflicting_memory_id = any(v_facts));
  return null;
end;
$$;

drop policy if exists memory_records_select_memory_writer on public.memory_records;
create policy memory_records_select_memory_writer on public.memory_records
  for select to nech_memory_writer
  using (
    (select private.current_workspace_id() as current_workspace_id) is null
    or workspace_id = (select private.current_workspace_id() as current_workspace_id)
  );
drop policy if exists memory_records_oversight_reader_select on public.memory_records;
create policy memory_records_oversight_reader_select on public.memory_records
  for select to nech_oversight_reader
  using (
    workspace_id = private.current_workspace_id()
    and private.current_principal_kind() = 'oversight-reader'
    and (ends_at is null or ends_at > now())
  );

grant create on schema private to nech_knowledge_writer, nech_memory_writer, nech_compliance_writer, nech_artefact_writer;
alter function private.uploader_of_file(uuid) owner to nech_artefact_writer;
alter function private.prevent_memory_version_mutation() owner to nech_memory_writer;
alter function private.refuse_change_of_confirmed_fact() owner to nech_memory_writer;
alter function private.save_kept_answer_in_tx(uuid, uuid, text, uuid, uuid, text, text, text[], jsonb, uuid[], boolean, timestamptz) owner to nech_memory_writer;
alter function private.keep_answer_in_tx(uuid, uuid, text, jsonb, timestamptz) owner to nech_knowledge_writer;
alter function private.publish_knowledge_answer_in_tx(uuid, text, text, text, jsonb, text[], timestamptz, text, text, uuid, text) owner to nech_knowledge_writer;
alter function private.confirm_fact_in_tx(uuid, integer, text) owner to nech_memory_writer;
alter function private.find_similar_facts(uuid[], text[], integer) owner to nech_memory_writer;
alter function private.sources_that_count(jsonb, uuid) owner to nech_knowledge_writer;
alter function private.lock_sources_in_tx(uuid, jsonb) owner to nech_memory_writer;
alter function private.lock_facts_on_messages(uuid[]) owner to nech_memory_writer;
alter function private.move_sources_of_fact() owner to nech_memory_writer;
alter function private.end_facts_without_source() owner to nech_memory_writer;
alter function private.redact_facts_of_answer() owner to nech_compliance_writer;
revoke create on schema private from nech_knowledge_writer, nech_memory_writer, nech_compliance_writer, nech_artefact_writer;

revoke all on function
  private.refuse_change_of_confirmed_fact(),
  private.uploader_of_file(uuid),
  private.save_kept_answer_in_tx(uuid, uuid, text, uuid, uuid, text, text, text[], jsonb, uuid[], boolean, timestamptz),
  private.keep_answer_in_tx(uuid, uuid, text, jsonb, timestamptz),
  private.confirm_fact_in_tx(uuid, integer, text),
  private.find_similar_facts(uuid[], text[], integer),
  private.lost_its_sources(uuid, uuid[]),
  private.open_disagreement(uuid),
  private.author_of_text(uuid),
  private.describe_facts(uuid[]),
  private.sources_that_count(jsonb, uuid),
  private.lock_sources_in_tx(uuid, jsonb),
  private.lock_facts_on_messages(uuid[]),
  private.move_sources_of_fact(),
  private.end_facts_without_source(),
  private.redact_facts_of_answer()
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

drop trigger if exists memory_versions_refuse_change_of_confirmed on public.memory_versions;
create trigger memory_versions_refuse_change_of_confirmed
  before insert on public.memory_versions
  for each row
  execute function private.refuse_change_of_confirmed_fact();

drop trigger if exists memory_versions_move_sources on public.memory_versions;
create trigger memory_versions_move_sources
  after insert on public.memory_versions
  for each row
  execute function private.move_sources_of_fact();

drop trigger if exists messages_end_facts on public.messages;
create trigger messages_end_facts
  after update of deleted_at, redacted_at on public.messages
  for each row
  execute function private.end_facts_without_source();

drop trigger if exists knowledge_responses_redact_facts on public.knowledge_responses;
create trigger knowledge_responses_redact_facts
  after update on public.knowledge_responses
  for each row
  execute function private.redact_facts_of_answer();

grant select (ends_at, answer_message_id) on table public.memory_records to nech_tenant;
grant execute on function private.current_auth_mode() to nech_memory_writer;
grant execute on function util.build_memory_search_vector(text, text, text, text[], text[], text, text) to nech_compliance_writer;
grant execute on function util.are_valid_memory_labels(text[], integer) to nech_compliance_writer;
grant execute on function util.are_valid_memory_sources(jsonb) to nech_compliance_writer;
grant update (ends_at, stands_on_message_ids) on table public.memory_records to nech_memory_writer;
grant update (title, summary, body, tags, knowledge_domains, ends_at, answer_key, stands_on_message_ids) on table public.memory_records to nech_compliance_writer;
grant update (title, summary, body, tags, knowledge_domains, sources, change_reason) on table public.memory_versions to nech_compliance_writer;
grant update (reason, claim, resolution_note) on table public.memory_conflicts to nech_compliance_writer;
grant execute on function private.uploader_of_file(uuid) to nech_knowledge_writer;
grant execute on function private.save_kept_answer_in_tx(uuid, uuid, text, uuid, uuid, text, text, text[], jsonb, uuid[], boolean, timestamptz) to nech_knowledge_writer;
grant execute on function private.confirm_fact_in_tx(uuid, integer, text) to nech_tenant;
grant execute on function private.lock_sources_in_tx(uuid, jsonb) to nech_tenant;
grant execute on function private.lock_facts_on_messages(uuid[]) to nech_compliance_writer;
grant execute on function private.find_similar_facts(uuid[], text[], integer) to nech_tenant;
grant execute on function private.open_disagreement(uuid) to nech_tenant;
grant execute on function private.author_of_text(uuid) to nech_tenant, nech_memory_writer;
grant execute on function private.lost_its_sources(uuid, uuid[]) to nech_memory_writer;
grant execute on function private.sources_that_count(jsonb, uuid) to nech_memory_writer;
grant select (redacted_at) on table public.messages to nech_memory_writer;
grant execute on function private.describe_facts(uuid[]) to nech_tenant;

reset lock_timeout;
