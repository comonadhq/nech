set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.mcp_event_subscriptions, private.mcp_event_deliveries,
        public.requests, public.request_transitions, public.messages in access exclusive mode;
      lock table public.workspaces in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

create table if not exists public.request_dependencies (
  workspace_id uuid not null,
  conversation_id uuid not null,
  request_id uuid not null,
  depends_on_request_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, request_id, depends_on_request_id),
  constraint request_dependencies_no_self check (request_id <> depends_on_request_id),
  constraint request_dependencies_workspace_fkey foreign key (workspace_id)
    references public.workspaces (id) on delete cascade,
  constraint request_dependencies_request_fkey foreign key (workspace_id, conversation_id, request_id)
    references public.requests (workspace_id, conversation_id, id) on delete cascade,
  constraint request_dependencies_prerequisite_fkey foreign key (workspace_id, conversation_id, depends_on_request_id)
    references public.requests (workspace_id, conversation_id, id) on delete cascade
);
create index if not exists request_dependencies_unblock_idx
  on public.request_dependencies (workspace_id, depends_on_request_id);

alter table public.request_dependencies enable row level security;
alter table public.request_dependencies force row level security;
revoke all on table public.request_dependencies from public, anon, authenticated, service_role;
grant select on table public.request_dependencies to nech_tenant;
grant select, insert on table public.request_dependencies to nech_request_writer;
grant select, delete on table public.request_dependencies to nech_compliance_writer;
drop policy if exists request_dependencies_member on public.request_dependencies;
create policy request_dependencies_member on public.request_dependencies for select to nech_tenant
  using (
    workspace_id = (select private.current_workspace_id() as current_workspace_id)
    and (conversation_id in (select private.member_conversation_ids_without_window('requests:read') as member_conversation_ids_without_window)
      or ((select private.current_principal_kind() as current_principal_kind) = 'external-contact'
        and (select private.has_scope('requests:read') as has_scope)
        and private.is_request_visible_to_principal(workspace_id, conversation_id, request_id)
        and private.is_request_visible_to_principal(workspace_id, conversation_id, depends_on_request_id)))
  );
drop policy if exists request_dependencies_writer on public.request_dependencies;
create policy request_dependencies_writer on public.request_dependencies for all to nech_request_writer, nech_compliance_writer
  using (workspace_id = private.current_workspace_id())
  with check (workspace_id = private.current_workspace_id());

alter table public.requests
  add column if not exists batch_payload_hash text,
  add column if not exists edit_held boolean not null default false,
  drop constraint if exists requests_pool_requested_check,
  add constraint requests_pool_requested_check check (
    (not edit_held or status in ('expired','cancelled') or (status = 'needs_input' and awaiting = 'requester' and (not claimable or assignee_participant_id is null)))
    and (not claimable or (status = 'requested' or edit_held) = (assignee_participant_id is null)
      or status in ('cancelled','expired'))
  ) not valid;
grant update (batch_payload_hash, edit_held) on table public.requests to nech_request_writer;
alter table public.request_transitions add column if not exists ready_request_ids uuid[];
grant execute on function private.is_request_visible_to_principal(uuid,uuid,uuid) to nech_request_writer;

create or replace function private.create_request_plan_in_tx(
  p_conversation_id uuid, p_key text, p_items jsonb, p_batch boolean
)
returns table (outcome text, receipts jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  step jsonb;
  step_ids jsonb := '{}';
  prior_ids uuid[];
  deps uuid[];
  participants uuid[];
  result record;
  ordinal integer := 0;
  fingerprint text;
  item_key text;
  refusal text := 'invalid_input';
begin
  if p_batch is null or p_key is null or char_length(p_key) not between 1 and 256
     or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20
     or (not p_batch and jsonb_array_length(p_items) <> 1) then
    return query select 'invalid_input', null::jsonb;
    return;
  end if;
  if p_batch then
    fingerprint := encode(sha256(convert_to(p_items::text, 'UTF8')), 'hex');
    if private.current_credential_id() is not null and not private.lock_active_credential(w,private.current_credential_id()) then
      return query select 'forbidden_credential', null::jsonb; return;
    end if;
    if private.current_principal_kind() = 'machine' and not private.lock_active_connection(w,private.current_connection_id()) then
      return query select 'forbidden_connection', null::jsonb; return;
    end if;
    participants := array[actor] || array(select (i->>'assigneeParticipantId')::uuid from jsonb_array_elements(p_items) i);
    perform 1 from public.contacts c where c.workspace_id = w and c.participant_id = any(participants) order by c.id for share;
    perform 1 from public.participants p where p.workspace_id = w and p.id = any(participants) order by p.id for share;
  end if;
  receipts := '[]';
  for step in select * from jsonb_array_elements(p_items) loop
    ordinal := ordinal + 1;
    refusal := 'invalid_input';
    if p_batch and (step->>'stepKey' is null or step->>'stepKey' !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$'
        or step_ids ? (step->>'stepKey')) then
      raise sqlstate 'N5001';
    end if;
    deps := array(select value::uuid from jsonb_array_elements_text(step->'dependsOnRequestIds'))
         || array(select (step_ids->>value)::uuid from jsonb_array_elements_text(step->'dependsOnStepKeys'));
    if cardinality(deps) > 20 or cardinality(deps) <> (select count(distinct id) from unnest(deps) id) then
      raise sqlstate 'N5001';
    end if;
    item_key := case when p_batch then 'plan:' || encode(sha256(convert_to(p_key,'UTF8')),'hex') || ':' || ordinal else p_key end;
    select * into strict result from private.create_request_in_tx(
      p_conversation_id, (step->>'assigneeParticipantId')::uuid, step->>'title', step->>'body',
      step->'input', (step->>'requiresReview')::boolean, (step->>'expiresInSeconds')::integer,
      (step->>'threadRootMessageId')::uuid, (step->>'causationMessageId')::uuid, item_key,
      coalesce((step->>'claimable')::boolean,false), array(select jsonb_array_elements_text(step->'requiredCapabilities'))
    );
    if result.outcome <> 'ok' then
      refusal := result.outcome;
      raise sqlstate 'N5001';
    end if;
    if result.replayed then
      select array(select d.depends_on_request_id from public.request_dependencies d
        where d.workspace_id = w and d.request_id = result.request_id order by 1) into prior_ids;
      if prior_ids <> array(select id from unnest(deps) id order by 1) or
         (select r.batch_payload_hash from public.requests r where r.workspace_id = w and r.id = result.request_id)
            is distinct from fingerprint then
        refusal := 'idempotency_conflict';
        raise sqlstate 'N5001';
      end if;
    elsif p_batch then
      update public.requests set batch_payload_hash = fingerprint where workspace_id = w and id = result.request_id;
    end if;
    if cardinality(deps) > 0 then
      if not private.has_scope('requests:read') then
        refusal := 'forbidden_dependency_scope'; raise sqlstate 'N5001';
      end if;
      if (select count(*) from public.requests r where r.workspace_id = w and r.conversation_id = p_conversation_id
           and r.id = any(deps) and r.id <> result.request_id
           and private.is_request_visible_to_principal(w, p_conversation_id, r.id)) <> cardinality(deps) then
        refusal := 'invalid_dependency'; raise sqlstate 'N5001';
      end if;
      if not result.replayed then
        insert into public.request_dependencies(workspace_id, conversation_id, request_id, depends_on_request_id)
          select w, p_conversation_id, result.request_id, id from unnest(deps) id;
      end if;
    end if;
    if p_batch then
      step_ids := step_ids || jsonb_build_object(step->>'stepKey', result.request_id);
    end if;
    receipts := receipts || jsonb_build_array(to_jsonb(result) || jsonb_build_object('sequence',result.sequence::text));
  end loop;
  outcome := 'ok';
  return next;
exception
  when sqlstate 'N5001' then return query select refusal, null::jsonb;
  when invalid_text_representation or numeric_value_out_of_range then return query select 'invalid_input', null::jsonb;
end;
$$;

create or replace function private.request_dependency_state(p_ids uuid[])
returns table(request_id uuid, prerequisites uuid[], waiting uuid[], ready boolean)
language sql volatile security definer set search_path = '' as $$
  with visible as materialized (
    select r.id, r.workspace_id, r.conversation_id, r.status
    from public.requests r
    where r.workspace_id = private.current_workspace_id() and r.id = any(p_ids)
      and (r.conversation_id in (select private.member_conversation_ids_without_window('requests:read'))
        or (private.is_request_visible_to_principal(r.workspace_id,r.conversation_id,r.id) and
            (private.has_scope('requests:read') or (private.has_scope('requests:write')
              and (private.current_participant_id() in (r.requester_participant_id,r.assignee_participant_id)
                or exists (select 1 from public.request_transitions t
                  where t.workspace_id = r.workspace_id and t.request_id = r.id
                    and t.actor_participant_id = private.current_participant_id()
                    and t.action = 'claim'))))))
  ), edges as materialized (
    select d.request_id, p.id, p.status,
      private.has_scope('requests:read') and (private.current_principal_kind() <> 'external-contact'
        or private.is_request_visible_to_principal(p.workspace_id,p.conversation_id,p.id)) as readable
    from visible r join public.request_dependencies d on d.workspace_id=r.workspace_id and d.request_id=r.id
    join public.requests p on p.workspace_id=d.workspace_id and p.id=d.depends_on_request_id
  )
  select r.id,
    coalesce(array_agg(e.id order by e.id) filter(where e.readable), '{}'),
    coalesce(array_agg(e.id order by e.id) filter(where e.readable and e.status <> 'completed'), '{}'),
    r.status = 'requested' and count(*) filter(where e.status <> 'completed') = 0
  from visible r left join edges e on e.request_id=r.id group by r.id,r.status
$$;

create or replace function private.hold_requests_after_edit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := private.current_participant_id();
  prior record;
begin
  if actor is null or new.workspace_id <> private.current_workspace_id() then return new; end if;
  for prior in
    select r.id,r.status,r.transition_count from public.requests r
      join public.messages m on m.workspace_id = r.workspace_id and m.request_id = r.id and m.kind = 'request'
      where r.workspace_id = new.workspace_id and r.conversation_id = new.conversation_id
        and (m.id = new.id or m.thread_root_message_id = new.id)
        and r.requester_participant_id <> actor and r.status in ('requested','accepted','submitted')
      order by r.id for no key update of r
  loop
    update public.requests set status = 'needs_input', awaiting = 'requester', edit_held = true,
        claim_lease_expires_at = null, assignee_participant_id = case when not claimable then assignee_participant_id end,
        transition_count = prior.transition_count + 1, updated_at = clock_timestamp()
      where workspace_id = new.workspace_id and id = prior.id and status = prior.status;
    insert into public.request_transitions(workspace_id,conversation_id,request_id,seq,action,from_status,to_status,
      awaiting_after,actor_kind,actor_participant_id,message_id,note,occurred_at)
    values(new.workspace_id,new.conversation_id,prior.id,prior.transition_count+1,'ask_input',prior.status,
      'needs_input','requester','participant',actor,new.id,'Held because another participant edited the task message.',clock_timestamp());
  end loop;
  return new;
end;
$$;
drop trigger if exists hold_requests_after_edit on public.messages;
create trigger hold_requests_after_edit after update of edited_at on public.messages
  for each row when (((new.revision_count > old.revision_count) and (new.deleted_at is null) and (new.redacted_at is null)))
  execute function private.hold_requests_after_edit();

grant create on schema private to nech_request_writer;
alter function private.create_request_plan_in_tx(uuid,text,jsonb,boolean) owner to nech_request_writer;
alter function private.request_dependency_state(uuid[]) owner to nech_request_writer;
alter function private.hold_requests_after_edit() owner to nech_request_writer;
revoke create on schema private from nech_request_writer;
revoke all on function private.create_request_plan_in_tx(uuid,text,jsonb,boolean) from public, anon, authenticated, service_role;
revoke all on function private.request_dependency_state(uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.hold_requests_after_edit() from public, anon, authenticated, service_role;
grant execute on function private.create_request_plan_in_tx(uuid,text,jsonb,boolean) to nech_tenant;
grant execute on function private.request_dependency_state(uuid[]) to nech_tenant;
grant execute on function private.member_conversation_ids_without_window(text) to nech_request_writer;

create or replace function private.transition_request_in_tx(
  p_request_id uuid,
  p_action text,
  p_idempotency_key text,
  p_note text,
  p_response_text text,
  p_response_data jsonb,
  p_expires_in_seconds integer,
  p_lease_token integer default null,
  p_lease_seconds integer default null
)
returns table (
  outcome text,
  request_id uuid,
  conversation_id uuid,
  requester_participant_id uuid,
  assignee_participant_id uuid,
  title text,
  status text,
  awaiting text,
  requires_review boolean,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  correlation_id uuid,
  transition_count integer,
  transition_seq integer,
  message_id uuid,
  outbox_id uuid,
  response_id uuid,
  replayed boolean,
  current_status text,
  claimable boolean,
  required_capabilities text[],
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz,
  claimed_lease_token integer,
  claimed_lease_expires_at timestamptz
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
  v_response_data jsonb;
  v_payload_obj jsonb;
  v_payload_hash text;
  v_req_meta record;
  v_lock_contact_pids uuid[];
  v_lock_participant_ids uuid[];
  v_caller_row record;
  v_conv record;
  v_req public.requests%rowtype;
  v_now timestamptz;
  v_existing_tr public.request_transitions%rowtype;
  v_actor_role text;
  v_counterpart_id uuid;
  v_prev_status text;
  v_prev_lease_token integer;
  v_next_seq integer;
  v_next record;
  v_new_expires_at timestamptz;
  v_new_assignee uuid;
  v_new_lease_token integer;
  v_new_lease_seconds integer;
  v_new_lease_expires_at timestamptz;
  v_tx_lease_token integer;
  v_counterpart_active boolean := false;
  v_mention_ids uuid[];
  v_origin record;
  v_last_msg_id uuid;
  v_causation_id uuid;
  v_candidate_root_id uuid;
  v_lock_message_ids uuid[];
  v_candidate_root record;
  v_thread_root_id uuid;
  v_attempt integer;
  v_response_id uuid := null;
  v_new_terminal_at timestamptz;
  v_transition_id uuid;
  v_free_text text;
  v_msg_text text;
  v_blocks jsonb;
  v_msg_key text;
  v_msg_hash text;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_request_id is null
     or p_action is null
     or p_idempotency_key is null
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256
     or p_action not in ('accept', 'decline', 'ask_input', 'provide_input', 'respond', 'complete', 'return', 'fail', 'cancel', 'claim', 'release') then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action <> 'return' and p_expires_in_seconds is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'return' and p_expires_in_seconds is not null and (p_expires_in_seconds < 60 or p_expires_in_seconds > 2592000) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action <> 'claim' and p_lease_seconds is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'claim' and p_lease_seconds is not null and (p_lease_seconds < 60 or p_lease_seconds > 3600) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_lease_token is not null and (p_lease_token < 1 or p_action not in ('respond', 'ask_input', 'fail', 'release')) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if p_action = 'respond' then
    v_response_data := coalesce(p_response_data, '{}'::jsonb);
    if p_note is not null
       or p_response_text is null
       or pg_catalog.char_length(p_response_text) < 1
       or pg_catalog.char_length(p_response_text) > 12000
       or pg_catalog.char_length(pg_catalog.btrim(p_response_text, E' \t\r\n')) < 1
       or pg_catalog.jsonb_typeof(v_response_data) <> 'object'
       or pg_catalog.pg_column_size(v_response_data) > 65536 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  else
    if p_response_text is not null or p_response_data is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('accept', 'claim') and p_note is not null then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('ask_input', 'provide_input', 'return')
       and (p_note is null or pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
    if p_action in ('decline', 'complete', 'fail', 'cancel', 'release')
       and p_note is not null
       and (pg_catalog.char_length(p_note) < 1 or pg_catalog.char_length(p_note) > 2000 or pg_catalog.char_length(pg_catalog.btrim(p_note, E' \t\r\n')) < 1) then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  v_payload_obj := pg_catalog.jsonb_build_object(
    'v', 1,
    'viaAdmin', false,
    'action', p_action,
    'note', p_note,
    'responseText', p_response_text,
    'responseData', case when p_action = 'respond' then v_response_data else null end,
    'expiresInSeconds', p_expires_in_seconds
  );

  if p_lease_token is not null then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object('leaseToken', p_lease_token);
  end if;

  if p_lease_seconds is not null then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object('leaseSeconds', p_lease_seconds);
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload_obj::text, 'UTF8')),
    'hex'
  );

  select
    r.conversation_id,
    r.requester_participant_id,
    r.assignee_participant_id
    into v_req_meta
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_request_visible_to_principal(v_workspace_id, r.conversation_id, r.id));

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_contact_pids
    from pg_catalog.unnest(array[v_caller_id, v_req_meta.requester_participant_id, v_req_meta.assignee_participant_id]) as pid
   where pid is not null;

  perform 1
    from public.contacts ct
   where ct.workspace_id = v_workspace_id
     and (
       (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
       or ct.participant_id = any(v_lock_contact_pids)
     )
   order by ct.id::text asc
   for share;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_participant_ids
    from pg_catalog.unnest(array[v_caller_id, v_req_meta.requester_participant_id, v_req_meta.assignee_participant_id]) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select p.id, p.revoked_at, p.capabilities
    into v_caller_row
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id;

  if not found or v_caller_row.revoked_at is not null then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  if v_req_meta.conversation_id is null then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select c.id, c.kind, c.archived_at
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = v_req_meta.conversation_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_req_meta.conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = v_req_meta.conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_req
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.id = p_request_id
   for no key update;

  if not found then
    return query select 'request_unavailable'::text, null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::text, null::text, null::boolean, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, null::integer, null::uuid, null::uuid, null::uuid, false, null::text, false, '{}'::text[], 0, 900, null::timestamptz, null::integer, null::timestamptz;
    return;
  end if;

  v_now := pg_catalog.clock_timestamp();

  if v_req.claimable
     and v_req.claim_lease_expires_at is not null
     and v_req.claim_lease_expires_at <= v_now
     and v_req.expires_at > v_now
     and (v_req.status = 'accepted' or (v_req.status = 'needs_input' and v_req.awaiting = 'assignee')) then
    v_prev_status := v_req.status;
    v_prev_lease_token := v_req.claim_lease_token;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'requested',
           assignee_participant_id = null,
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'lease_expire',
      v_prev_status,
      'requested',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      v_prev_lease_token
    );
  end if;

  if not v_req.claimable
     and v_caller_id <> v_req.requester_participant_id
     and v_caller_id is distinct from v_req.assignee_participant_id then
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_existing_tr
    from public.request_transitions rt
   where rt.workspace_id = v_workspace_id
     and rt.request_id = v_req.id
     and rt.actor_participant_id = v_caller_id
     and rt.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing_tr.via_admin is true
       and v_caller_id <> v_req.requester_participant_id
       and v_caller_id is distinct from v_req.assignee_participant_id
       and p_action <> 'claim' then
      return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    if v_existing_tr.via_admin is distinct from false
       or v_existing_tr.payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    return query
      select
        'ok'::text,
        v_req.id,
        v_req.conversation_id,
        v_req.requester_participant_id,
        v_req.assignee_participant_id,
        v_req.title,
        v_req.status,
        v_req.awaiting,
        v_req.requires_review,
        v_req.expires_at,
        v_req.created_at,
        v_req.updated_at,
        v_req.terminal_at,
        v_req.correlation_id,
        v_req.transition_count,
        v_existing_tr.seq,
        v_existing_tr.message_id,
        null::uuid,
        v_existing_tr.response_id,
        true,
        v_req.status,
        v_req.claimable,
        v_req.required_capabilities,
        v_req.claim_lease_token,
        v_req.claim_lease_seconds,
        v_req.claim_lease_expires_at,
        case when v_existing_tr.action = 'claim' then v_existing_tr.lease_token else null::integer end,
        case when v_existing_tr.action = 'claim' and v_req.claim_lease_token = v_existing_tr.lease_token and v_req.assignee_participant_id = v_caller_id then v_req.claim_lease_expires_at else null::timestamptz end;
    return;
  end if;

  if v_caller_id = v_req.requester_participant_id then
    v_actor_role := 'requester';
    v_counterpart_id := v_req.assignee_participant_id;
  elsif v_req.assignee_participant_id is not null and v_caller_id = v_req.assignee_participant_id then
    v_actor_role := 'assignee';
    v_counterpart_id := v_req.requester_participant_id;
  elsif v_req.claimable and v_principal_kind <> 'external-contact' then
    v_actor_role := 'candidate';
    v_counterpart_id := v_req.requester_participant_id;
  else
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if (p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail', 'release', 'claim') and v_actor_role = 'requester')
     or (p_action in ('provide_input', 'complete', 'return', 'cancel') and v_actor_role <> 'requester')
     or (not v_req.claimable and p_action in ('accept', 'decline', 'ask_input', 'respond', 'fail') and v_actor_role <> 'assignee') then
    return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.status = 'expired' then
    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.status in ('requested', 'accepted', 'needs_input') and v_req.expires_at <= v_now then
    v_prev_status := v_req.status;
    v_next_seq := v_req.transition_count + 1;

    update public.requests r
       set status = 'expired',
           awaiting = null,
           claim_lease_expires_at = null,
           transition_count = v_next_seq,
           terminal_at = v_now,
           updated_at = v_now
     where r.workspace_id = v_workspace_id
       and r.id = v_req.id
    returning * into v_req;

    insert into public.request_transitions (
      workspace_id,
      conversation_id,
      request_id,
      seq,
      action,
      from_status,
      to_status,
      awaiting_after,
      actor_kind,
      actor_participant_id,
      via_admin,
      expiry_trigger,
      message_id,
      response_id,
      note,
      idempotency_key,
      payload_hash,
      occurred_at,
      lease_token
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_next_seq,
      'expire',
      v_prev_status,
      'expired',
      null,
      'system_worker',
      null,
      false,
      'lazy',
      null,
      null,
      null,
      null,
      null,
      v_now,
      null
    );

    return query select 'request_expired'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, v_next_seq, null::uuid, null::uuid, null::uuid, false, 'expired'::text, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if not v_req.claimable and p_lease_token is not null then
    return query select 'invalid_input'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.claimable and p_action in ('respond', 'ask_input', 'fail', 'release') then
    if p_lease_token is null then
      if v_actor_role = 'assignee' then
        return query select 'invalid_input'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      else
        return query select 'forbidden_actor'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      end if;
      return;
    end if;

    if v_actor_role = 'candidate' then
      return query select 'stale_lease'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;

    if v_actor_role = 'assignee' and p_lease_token <> v_req.claim_lease_token then
      return query select 'stale_lease'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  select *
    into v_next
    from private.request_next_status(
      v_req.status,
      p_action,
      v_actor_role,
      v_req.requires_review,
      v_req.awaiting,
      v_req.claimable
    );

  if v_req.edit_held and v_req.status = 'needs_input' then
    if p_action = 'provide_input' then
      v_next.to_status := 'requested';
      v_next.needs_counterpart_active := not v_req.claimable;
    elsif p_action <> 'cancel' then
      v_next.allowed := false;
      v_next.error_code := 'invalid_transition';
    end if;
  end if;

  if not v_next.allowed then
    return query select v_next.error_code, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  if v_req.status = 'requested' and p_action in ('accept','claim','respond') then
    perform 1 from public.request_dependencies d
      join public.requests p on p.workspace_id = d.workspace_id and p.id = d.depends_on_request_id
      where d.workspace_id = v_workspace_id and d.request_id = v_req.id and p.status <> 'completed'
      order by p.id for share of p;
    if found then
      outcome := 'waiting';
      return next;
      return;
    end if;
  end if;

  if p_action = 'claim' then
    if not (v_req.required_capabilities <@ v_caller_row.capabilities) then
      return query select 'claim_capability_missing'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  v_new_expires_at := v_req.expires_at;
  if p_action = 'return' then
    if p_expires_in_seconds is not null then
      v_new_expires_at := v_now + pg_catalog.make_interval(secs => p_expires_in_seconds);
    elsif v_req.expires_at <= v_now + interval '60 seconds' then
      return query select 'deadline_required'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
      return;
    end if;
  end if;

  if v_counterpart_id is not null then
    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = v_req.conversation_id
         and cm.participant_id = v_counterpart_id
         and cm.revoked_at is null
         and p.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.status = 'active' and ct.revoked_at is null
           )
         )
    ) into v_counterpart_active;
  end if;

  if v_next.needs_counterpart_active and not v_counterpart_active then
    return query select 'counterparty_inactive'::text, v_req.id, v_req.conversation_id, v_req.requester_participant_id, v_req.assignee_participant_id, v_req.title, v_req.status, v_req.awaiting, v_req.requires_review, v_req.expires_at, v_req.created_at, v_req.updated_at, v_req.terminal_at, v_req.correlation_id, v_req.transition_count, null::integer, null::uuid, null::uuid, null::uuid, false, v_req.status, v_req.claimable, v_req.required_capabilities, v_req.claim_lease_token, v_req.claim_lease_seconds, v_req.claim_lease_expires_at, null::integer, null::timestamptz;
    return;
  end if;

  v_mention_ids := case when v_counterpart_active and v_counterpart_id is not null then array[v_counterpart_id] else '{}'::uuid[] end;

  select m.id, m.thread_root_message_id, m.deleted_at
    into v_origin
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.request_id = v_req.id
     and m.kind = 'request'
   limit 1;

  select rt.message_id
    into v_last_msg_id
    from public.request_transitions rt
   where rt.workspace_id = v_workspace_id
     and rt.request_id = v_req.id
     and rt.message_id is not null
   order by rt.seq desc
   limit 1;

  v_causation_id := coalesce(v_last_msg_id, v_origin.id);
  v_candidate_root_id := coalesce(v_origin.thread_root_message_id, v_origin.id);

  select pg_catalog.array_agg(distinct mid order by mid asc)
    into v_lock_message_ids
    from pg_catalog.unnest(array[v_candidate_root_id, v_causation_id]) as mid
   where mid is not null;

  if v_lock_message_ids is not null then
    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_req.conversation_id
       and m.id = any(v_lock_message_ids)
     order by m.id::text asc
     for share;
  end if;

  if v_candidate_root_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_candidate_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = v_req.conversation_id
       and m.id = v_candidate_root_id;

    if found and v_candidate_root.deleted_at is null and v_candidate_root.thread_root_message_id is null then
      v_thread_root_id := v_candidate_root.id;
    elsif v_origin.id is not null and v_origin.thread_root_message_id is null and v_origin.deleted_at is null then
      v_thread_root_id := v_origin.id;
    else
      v_thread_root_id := null;
    end if;
  else
    v_thread_root_id := null;
  end if;

  if p_action = 'respond' then
    select coalesce(max(rr.attempt), 0) + 1
      into v_attempt
      from public.request_responses rr
     where rr.workspace_id = v_workspace_id
       and rr.request_id = v_req.id;

    insert into public.request_responses (
      workspace_id,
      conversation_id,
      request_id,
      responder_participant_id,
      attempt,
      text,
      data,
      created_at
    ) values (
      v_workspace_id,
      v_req.conversation_id,
      v_req.id,
      v_caller_id,
      v_attempt,
      p_response_text,
      v_response_data,
      v_now
    )
    returning id into v_response_id;
  end if;

  v_prev_status := v_req.status;
  v_next_seq := v_req.transition_count + 1;
  v_new_terminal_at := case
    when v_next.to_status in ('completed', 'declined', 'failed', 'cancelled', 'expired') then v_now
    else null
  end;
  v_new_assignee := case
    when p_action = 'claim' then v_caller_id
    when p_action = 'release' then null
    else v_req.assignee_participant_id
  end;
  v_new_lease_token := case
    when p_action = 'claim' then v_req.claim_lease_token + 1
    else v_req.claim_lease_token
  end;
  v_new_lease_seconds := case
    when p_action = 'claim' then coalesce(p_lease_seconds, 900)
    else v_req.claim_lease_seconds
  end;
  v_new_lease_expires_at := case
    when v_req.claimable
         and (v_next.to_status = 'accepted' or (v_next.to_status = 'needs_input' and v_next.awaiting_after = 'assignee'))
      then v_now + pg_catalog.make_interval(secs => v_new_lease_seconds)
    else null
  end;
  v_tx_lease_token := case
    when v_req.claimable and p_action in ('claim', 'release', 'respond', 'ask_input', 'fail') then v_new_lease_token
    else null
  end;

  update public.requests r
     set status = v_next.to_status,
         edit_held = false,
         assignee_participant_id = v_new_assignee,
         awaiting = v_next.awaiting_after,
         expires_at = v_new_expires_at,
         claim_lease_token = v_new_lease_token,
         claim_lease_seconds = v_new_lease_seconds,
         claim_lease_expires_at = v_new_lease_expires_at,
         transition_count = v_next_seq,
         terminal_at = v_new_terminal_at,
         updated_at = v_now
   where r.workspace_id = v_workspace_id
     and r.id = v_req.id
  returning * into v_req;

  v_transition_id := pg_catalog.gen_random_uuid();
  v_free_text := case when p_action = 'respond' then p_response_text else p_note end;
  v_msg_text := private.request_message_text(p_action, v_req.title, v_free_text);
  v_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'request_ref',
      'requestId', v_req.id::text,
      'action', p_action,
      'status', v_next.to_status
    )
  );
  v_msg_key := 'request-transition:' || v_transition_id::text;
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_blocks::text, 'UTF8')),
    'hex'
  );

  select *
    into v_core
    from private.append_message_core_in_tx(
      v_req.conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      v_msg_key,
      v_msg_hash,
      v_blocks,
      v_next.message_kind,
      v_req.id,
      v_req.correlation_id,
      v_causation_id,
      v_thread_root_id,
      false,
      v_mention_ids
    );

  insert into public.request_transitions (
    id,
    workspace_id,
    conversation_id,
    request_id,
    seq,
    action,
    from_status,
    to_status,
    awaiting_after,
    actor_kind,
    actor_participant_id,
    via_admin,
    expiry_trigger,
    message_id,
    response_id,
    note,
    idempotency_key,
    payload_hash,
    occurred_at,
    lease_token,
    ready_request_ids
  ) values (
    v_transition_id,
    v_workspace_id,
    v_req.conversation_id,
    v_req.id,
    v_next_seq,
    p_action,
    v_prev_status,
    v_next.to_status,
    v_next.awaiting_after,
    'participant',
    v_caller_id,
    false,
    null,
    v_core.message_id,
    v_response_id,
    p_note,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_tx_lease_token,
    case when v_next.to_status = 'completed' then array(
      select r.id from public.request_dependencies d
      join public.requests r on r.workspace_id = d.workspace_id and r.id = d.request_id
      where d.workspace_id = v_workspace_id and d.depends_on_request_id = v_req.id and r.status = 'requested'
        and not exists (
          select 1 from public.request_dependencies e
          join public.requests p on p.workspace_id = e.workspace_id and p.id = e.depends_on_request_id
          where e.workspace_id = d.workspace_id and e.request_id = d.request_id and p.status <> 'completed'
        )
    ) end
  );

  return query
    select
      'ok'::text,
      v_req.id,
      v_req.conversation_id,
      v_req.requester_participant_id,
      v_req.assignee_participant_id,
      v_req.title,
      v_req.status,
      v_req.awaiting,
      v_req.requires_review,
      v_req.expires_at,
      v_req.created_at,
      v_req.updated_at,
      v_req.terminal_at,
      v_req.correlation_id,
      v_req.transition_count,
      v_next_seq,
      v_core.message_id,
      v_core.outbox_id,
      v_response_id,
      false,
      v_req.status,
      v_req.claimable,
      v_req.required_capabilities,
      v_req.claim_lease_token,
      v_req.claim_lease_seconds,
      v_req.claim_lease_expires_at,
      case when p_action = 'claim' then v_req.claim_lease_token else null::integer end,
      case when p_action = 'claim' then v_req.claim_lease_expires_at else null::timestamptz end;
end;
$$;

alter table private.mcp_event_subscriptions
  drop constraint if exists mcp_event_subscriptions_event_name_check,
  add constraint mcp_event_subscriptions_event_name_check check (
    event_name in ('message.mentioned', 'message.created', 'request.assigned', 'request.ready', 'handoff.assigned',
                   'knowledge_request.received', 'knowledge_request.answered', 'approval.decided')
  ) not valid;

alter table private.mcp_event_deliveries
  drop constraint if exists mcp_event_deliveries_dedup_key,
  add constraint mcp_event_deliveries_dedup_key unique nulls not distinct (workspace_id,outbox_event_id,subscription_id,request_id),
  drop constraint if exists mcp_event_deliveries_event_name_check,
  add constraint mcp_event_deliveries_event_name_check check (
    event_name in ('message.mentioned', 'message.created', 'request.assigned', 'request.ready', 'handoff.assigned',
                   'knowledge_request.received', 'knowledge_request.answered', 'approval.decided')
    and (event_name in ('knowledge_request.received', 'knowledge_request.answered')) = (knowledge_request_id is not null)
    and (event_name = 'approval.decided') = (approval_id is not null)
  ) not valid;


create or replace function private.mcp_event_scope(p_event_name text)
returns text language sql immutable set search_path = '' as $$
  select case p_event_name
    when 'message.mentioned' then 'messages:read'
    when 'message.created' then 'messages:read'
    when 'request.ready' then 'requests:read'
    when 'request.assigned' then 'requests:read'
    when 'handoff.assigned' then 'handoffs:read'
    when 'knowledge_request.received' then 'knowledge:read'
    when 'knowledge_request.answered' then 'knowledge:read'
    when 'approval.decided' then 'approvals:read'
  end
$$;

create or replace function private.expand_mcp_events_outbox_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  inserted_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_outbox public.outbox_events%rowtype;
  v_msg record;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_inserted integer := 0;
  v_added integer;
  v_deleting boolean := false;
  v_sub record;
  v_handoff_id uuid;
  v_matched_request_id uuid;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox then
    return query select 'forbidden'::text, 0;
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_ws
     and oe.id = p_outbox_id
   for no key update skip locked;

  if not found then
    if exists (select 1 from public.outbox_events oe where oe.workspace_id = v_ws and oe.id = p_outbox_id) then
      return query select 'busy'::text, 0;
      return;
    end if;
    return query select 'not_found'::text, 0;
    return;
  end if;

  if v_outbox.mcp_events_expanded_at is not null then
    return query select 'already_expanded'::text, 0;
    return;
  end if;

  if v_outbox.payload_mode_override is not null then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'skipped_override'::text, 0;
    return;
  end if;

  select (w.deletion_due_at is not null and w.deletion_due_at <= v_now)
    into v_deleting
    from public.workspaces w
   where w.id = v_ws;

  if coalesce(v_deleting, true) then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'workspace_deleting'::text, 0;
    return;
  end if;

  select m.id, m.sender_participant_id, m.conversation_id, m.deleted_at, m.redacted_at, m.request_id,
         m.thread_root_message_id, m.knowledge_request_id, m.approval_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_ws
     and m.id = v_outbox.message_id;

  if not found or v_msg.deleted_at is not null or v_msg.redacted_at is not null then
    update public.outbox_events oe
       set mcp_events_expanded_at = v_now
     where oe.workspace_id = v_ws
       and oe.id = p_outbox_id;
    return query select 'skipped_tombstone'::text, 0;
    return;
  end if;

  for v_sub in
    with matched as materialized (
    select s.id, s.generation, s.event_name, s.owner_participant_id,
           s.principal_kind, s.connection_id, s.contact_id, s.credential_id, s.bound_scopes
      from private.mcp_event_subscriptions s
      join public.participants p
        on p.workspace_id = s.workspace_id
       and p.id = s.owner_participant_id
       and p.revoked_at is null
      join public.conversation_members cm
        on cm.workspace_id = s.workspace_id
       and cm.conversation_id = v_outbox.conversation_id
       and cm.participant_id = s.owner_participant_id
       and cm.revoked_at is null
      left join public.connections c
        on c.workspace_id = s.workspace_id
       and c.id = s.connection_id
     where s.workspace_id = v_ws
       and s.revoked_at is null
       and s.expires_at > v_now
       and s.created_at <= v_outbox.created_at
       and (s.conversation_id is null or s.conversation_id = v_outbox.conversation_id)
       and (not s.roots_only or v_msg.thread_root_message_id is null)
       and (s.thread_root_message_id is null or s.thread_root_message_id = v_msg.thread_root_message_id
            or s.thread_root_message_id = v_msg.id)
       and s.owner_participant_id <> v_msg.sender_participant_id
       and (s.connection_id is null or (c.status = 'active' and c.revoked_at is null))
    ), ended as materialized (
      select t.credential_id
        from (select distinct m.credential_id from matched m) t
       where not private.subscription_access_continues(v_ws, t.credential_id)
    )
    select m.*
      from matched m
     where not exists (select 1 from ended e where e.credential_id = m.credential_id)
     order by m.id asc
  loop
    if not private.mcp_event_message_accessible(
      v_ws, v_outbox.conversation_id, v_sub.owner_participant_id, v_msg.id,
      v_sub.principal_kind, v_sub.contact_id,
      private.mcp_subscription_scopes(v_ws, v_sub.credential_id, v_sub.bound_scopes), v_sub.event_name
    ) then
      continue;
    end if;

    v_matched_request_id := null;
    v_handoff_id := null;

    if v_sub.event_name = 'message.mentioned' then
      if not exists (
        select 1
          from public.message_mentions mm
         where mm.workspace_id = v_ws
           and mm.message_id = v_msg.id
           and mm.mentioned_participant_id = v_sub.owner_participant_id
      ) then
        continue;
      end if;
    elsif v_sub.event_name in ('knowledge_request.received', 'knowledge_request.answered') then
      if v_msg.knowledge_request_id is null or v_sub.owner_participant_id is distinct from
        private.mcp_knowledge_event_target(v_msg.conversation_id, v_msg.knowledge_request_id, v_msg.id, v_sub.event_name) then
        continue;
      end if;
    elsif v_sub.event_name = 'approval.decided' then
      if v_msg.approval_id is null or v_sub.owner_participant_id is distinct from
        private.mcp_approval_event_target(v_msg.conversation_id, v_msg.approval_id, v_msg.id) then
        continue;
      end if;
    elsif v_sub.event_name = 'request.ready' then
      insert into private.mcp_event_deliveries(
        event_id, workspace_id, outbox_event_id, subscription_id, subscription_generation,
        conversation_id, message_id, event_name, request_id, next_attempt_at, expires_at, created_at, updated_at
      )
      select 'evt_' || gen_random_uuid()::text, v_ws, v_outbox.id, v_sub.id, v_sub.generation,
        v_msg.conversation_id, v_msg.id, v_sub.event_name, r.id, v_now, v_outbox.created_at + interval '24 hours', v_now, v_now
      from public.request_transitions rt
      cross join lateral unnest(rt.ready_request_ids) as ready(id)
      join public.requests r on r.workspace_id = v_ws and r.id = ready.id
      join public.participants p on p.workspace_id = v_ws and p.id = v_sub.owner_participant_id
      join public.messages origin on origin.workspace_id = v_ws and origin.request_id = r.id and origin.kind = 'request'
      where rt.workspace_id = v_ws and rt.request_id = v_msg.request_id and rt.message_id = v_msg.id
        and origin.deleted_at is null and origin.redacted_at is null
        and (r.assignee_participant_id = p.id or
          (r.claimable and r.assignee_participant_id is null and r.requester_participant_id <> p.id
            and v_sub.principal_kind <> 'external-contact' and r.required_capabilities <@ p.capabilities))
        and private.mcp_event_message_accessible(v_ws, v_msg.conversation_id, p.id, origin.id,
          v_sub.principal_kind, v_sub.contact_id,
          private.mcp_subscription_scopes(v_ws,v_sub.credential_id,v_sub.bound_scopes),v_sub.event_name)
      on conflict do nothing;
      get diagnostics v_added = row_count;
      v_inserted := v_inserted + v_added;
      continue;
    elsif v_sub.event_name = 'request.assigned' then
      if v_msg.request_id is null then
        continue;
      end if;
      select r.id
        into v_matched_request_id
        from public.requests r
        join public.request_transitions rt
          on rt.workspace_id = r.workspace_id
         and rt.request_id = r.id
         and rt.message_id = v_msg.id
       where r.workspace_id = v_ws
         and r.id = v_msg.request_id
         and r.assignee_participant_id = v_sub.owner_participant_id
         and rt.action in ('create', 'claim')
       limit 1;
      if v_matched_request_id is null then
        continue;
      end if;
    elsif v_sub.event_name = 'handoff.assigned' then
      select h.id
        into v_handoff_id
        from public.handoffs h
       where h.workspace_id = v_ws
         and h.origin_message_id = v_msg.id
         and h.recipient_participant_id = v_sub.owner_participant_id
       limit 1;
      if v_handoff_id is null then
        continue;
      end if;
    end if;

    insert into private.mcp_event_deliveries (
      event_id, workspace_id, outbox_event_id, subscription_id, subscription_generation,
      conversation_id, message_id, event_name, request_id, handoff_id, knowledge_request_id, approval_id,
      next_attempt_at, expires_at, created_at, updated_at
    ) values (
      'evt_' || pg_catalog.gen_random_uuid()::text,
      v_ws, v_outbox.id, v_sub.id, v_sub.generation,
      v_outbox.conversation_id, v_msg.id, v_sub.event_name, v_matched_request_id, v_handoff_id,
      case when v_sub.event_name in ('knowledge_request.received', 'knowledge_request.answered') then v_msg.knowledge_request_id end,
      case when v_sub.event_name = 'approval.decided' then v_msg.approval_id end,
      v_now, v_outbox.created_at + interval '24 hours', v_now, v_now
    )
    on conflict do nothing;

    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  update public.outbox_events oe
     set mcp_events_expanded_at = v_now
   where oe.workspace_id = v_ws
     and oe.id = p_outbox_id;

  return query select 'expanded'::text, v_inserted;
end;
$$;

create or replace function private.claim_mcp_event_delivery_in_tx_v2(
  p_delivery_id uuid,
  p_lease_seconds integer,
  p_include_lifecycle boolean
)
returns table (
  outcome text,
  delivery_id uuid,
  event_id text,
  subscription_id text,
  subscription_generation integer,
  lease_token bigint,
  attempt_count integer,
  expires_at timestamptz,
  event_name text,
  payload_mode text,
  callback_url text,
  secret_key_id text,
  secret_iv bytea,
  secret_ciphertext bytea,
  secret_auth_tag bytea,
  prev_secret_key_id text,
  prev_secret_iv bytea,
  prev_secret_ciphertext bytea,
  prev_secret_auth_tag bytea,
  prev_overlap_until timestamptz,
  conversation_id uuid,
  message_id uuid,
  message_sequence bigint,
  thread_root_message_id uuid,
  sender_participant_id uuid,
  message_posted_at timestamptz,
  message_blocks jsonb,
  request_id uuid,
  handoff_id uuid,
  knowledge_request_id uuid,
  approval_id uuid,
  dead_letter_reason text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_ws uuid := private.current_workspace_id();
  v_auth_outbox uuid := private.current_outbox_id();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_lease_secs integer := least(greatest(coalesce(p_lease_seconds, 60), 10), 300);
  v_del private.mcp_event_deliveries%rowtype;
  v_sub private.mcp_event_subscriptions%rowtype;
  v_msg record;
  v_conn_mode text;
  v_effective_payload_mode text;
  v_bucket_subject uuid;
  v_request_ids uuid[];
  v_rules record;
  v_gate record;
  v_wf_count integer := 0;
  v_dlq_reason text := null;
  v_next_epoch bigint;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_ws is null
     or v_auth_outbox is null
     or p_delivery_id is null then
    return query select 'forbidden'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::uuid, null::uuid, null::text;
    return;
  end if;

  select *
    into v_del
    from private.mcp_event_deliveries d
   where d.workspace_id = v_ws
     and d.outbox_event_id = v_auth_outbox
     and d.id = p_delivery_id
     and (p_include_lifecycle or (d.knowledge_request_id is null and d.approval_id is null and d.event_name <> 'request.ready'))
   for update skip locked;

  if not found then
    return query select 'unavailable'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::uuid, null::uuid, null::text;
    return;
  end if;

  if not (
    (v_del.status = 'pending' and v_del.next_attempt_at <= v_now)
    or (v_del.status = 'leased' and v_del.lease_expires_at <= v_now)
  ) then
    return query select 'not_due'::text, null::uuid, null::text, null::text, null::integer, null::bigint, null::integer, null::timestamptz, null::text, null::text, null::text, null::text, null::bytea, null::bytea, null::bytea, null::text, null::bytea, null::bytea, null::bytea, null::timestamptz, null::uuid, null::uuid, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb, null::uuid, null::uuid, null::uuid, null::uuid, null::text;
    return;
  end if;

  if v_del.expires_at <= v_now or v_del.attempt_count >= 8 then
    v_dlq_reason := case when v_del.expires_at <= v_now then 'ttl_expired' else 'max_attempts' end;
  end if;

  if v_dlq_reason is null and exists (
    select 1 from public.workspaces w
     where w.id = v_ws and w.deletion_due_at is not null and w.deletion_due_at <= v_now
  ) then
    v_dlq_reason := 'workspace_deleting';
  end if;

  select coalesce(s.connection_id, s.contact_id, s.owner_participant_id)
    into v_bucket_subject
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = v_del.subscription_id;
  perform pg_catalog.pg_advisory_xact_lock(9195, pg_catalog.hashtext(v_bucket_subject::text));
  v_now := pg_catalog.clock_timestamp();

  select *
    into v_sub
    from private.mcp_event_subscriptions s
   where s.workspace_id = v_ws
     and s.id = v_del.subscription_id;

  if v_dlq_reason is null and (not found or v_sub.revoked_at is not null or v_sub.expires_at <= v_now) then
    v_dlq_reason := 'subscription_inactive';
  end if;

  if v_dlq_reason is null and not private.subscription_access_continues(v_ws, v_sub.credential_id) then
    v_dlq_reason := 'access_ended';
  end if;

  if v_dlq_reason is null then
    if not exists (
      select 1
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_ws
         and p.id = v_sub.owner_participant_id
         and p.revoked_at is null
         and cm.conversation_id = v_del.conversation_id
         and cm.revoked_at is null
    ) then
      v_dlq_reason := 'participant_inactive';
    end if;
  end if;

  v_effective_payload_mode := coalesce(v_sub.payload_mode, 'pointer');

  if v_dlq_reason is null and v_sub.connection_id is not null then
    select c.delivery_payload_mode
      into v_conn_mode
      from public.connections c
     where c.workspace_id = v_ws
       and c.id = v_sub.connection_id
       and c.status = 'active'
       and c.revoked_at is null;
    if not found then
      v_dlq_reason := 'connection_inactive';
    elsif v_conn_mode = 'pointer' then
      v_effective_payload_mode := 'pointer';
    end if;
  end if;

  if v_sub.principal_kind = 'external-contact' then
    v_effective_payload_mode := 'pointer';
  end if;

  select m.id, m.sequence, m.thread_root_message_id, m.sender_participant_id,
         m.posted_at, m.blocks, m.deleted_at, m.redacted_at,
         m.hop_depth, m.workflow_key, m.correlation_id, m.causation_id, m.request_id, m.policy_request_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_ws
     and m.conversation_id = v_del.conversation_id
     and m.id = v_del.message_id;

  if v_dlq_reason is null and (not found or v_msg.deleted_at is not null or v_msg.redacted_at is not null) then
    v_dlq_reason := 'message_removed_or_redacted';
  end if;

  if v_dlq_reason is null and not private.mcp_event_message_accessible(
    v_ws, v_del.conversation_id, v_sub.owner_participant_id, v_del.message_id,
    v_sub.principal_kind, v_sub.contact_id,
    private.mcp_subscription_scopes(v_ws, v_sub.credential_id, v_sub.bound_scopes), v_del.event_name
  ) then
    v_dlq_reason := 'unauthorized';
  end if;

  if v_dlq_reason is null and v_del.event_name = 'request.ready' and not exists (
    select 1 from public.messages origin
    where origin.workspace_id = v_ws and origin.conversation_id = v_del.conversation_id
      and origin.request_id = v_del.request_id and origin.kind = 'request'
      and origin.deleted_at is null and origin.redacted_at is null
      and private.mcp_event_message_accessible(v_ws,v_del.conversation_id,v_sub.owner_participant_id,origin.id,
        v_sub.principal_kind,v_sub.contact_id,
        private.mcp_subscription_scopes(v_ws,v_sub.credential_id,v_sub.bound_scopes),v_del.event_name)
  ) then
    v_dlq_reason := 'unauthorized';
  end if;

  if v_dlq_reason is null then
    v_request_ids := private.collect_chain_request_ids(
      v_ws, v_del.conversation_id, v_msg.causation_id, v_msg.request_id, v_msg.policy_request_id
    );
    select * into strict v_rules
      from private.resolve_effective_policy(v_ws, v_del.conversation_id, v_sub.owner_participant_id, v_request_ids);

    if v_msg.hop_depth > v_rules.max_hop_depth then
      v_dlq_reason := 'policy_max_hops';
    else
      select wb.automatic_count
        into v_wf_count
        from private.workflow_budgets wb
       where wb.workspace_id = v_ws
         and wb.correlation_key = coalesce(v_msg.workflow_key, v_msg.correlation_id, v_msg.id);
      if coalesce(v_wf_count, 0) > v_rules.max_workflow_messages then
        v_dlq_reason := 'policy_workflow_budget';
      else
        select * into strict v_gate
          from private.wake_gate(v_ws, v_bucket_subject, v_rules.paused, v_rules.quiet_windows, v_rules.wake_rate_per_minute, v_now);
        if v_gate.hold_reason is not null then
          v_dlq_reason := 'policy_' || v_gate.hold_reason;
        end if;
      end if;
    end if;
  end if;

  if v_dlq_reason is not null then
    update private.mcp_event_deliveries d
       set status = 'dead_letter',
           dead_lettered_at = v_now,
           lease_token = null,
           lease_expires_at = null,
           last_error = v_dlq_reason,
           updated_at = v_now
     where d.workspace_id = v_ws
       and d.id = v_del.id;

    return query select
      'dead_lettered'::text, v_del.id, v_del.event_id, v_del.subscription_id, v_del.subscription_generation,
      null::bigint, v_del.attempt_count, v_del.expires_at, v_del.event_name, null::text, null::text,
      null::text, null::bytea, null::bytea, null::bytea,
      null::text, null::bytea, null::bytea, null::bytea, null::timestamptz,
      v_del.conversation_id, v_del.message_id, null::bigint, null::uuid, null::uuid, null::timestamptz, null::jsonb,
      v_del.request_id, v_del.handoff_id, v_del.knowledge_request_id, v_del.approval_id, v_dlq_reason;
    return;
  end if;

  v_next_epoch := v_del.claim_epoch + 1;

  update private.mcp_event_deliveries d
     set status = 'leased',
         attempt_count = d.attempt_count + 1,
         claim_epoch = v_next_epoch,
         lease_token = v_next_epoch,
         lease_expires_at = v_now + pg_catalog.make_interval(secs => v_lease_secs),
         subscription_generation = v_sub.generation,
         updated_at = v_now
   where d.workspace_id = v_ws
     and d.id = v_del.id
  returning * into v_del;

  return query select
    'claimed'::text,
    v_del.id,
    v_del.event_id,
    v_sub.id,
    v_sub.generation,
    v_del.lease_token,
    v_del.attempt_count,
    v_del.expires_at,
    v_del.event_name,
    v_effective_payload_mode,
    v_sub.callback_url,
    v_sub.secret_key_id,
    v_sub.secret_iv,
    v_sub.secret_ciphertext,
    v_sub.secret_auth_tag,
    v_sub.prev_secret_key_id,
    v_sub.prev_secret_iv,
    v_sub.prev_secret_ciphertext,
    v_sub.prev_secret_auth_tag,
    v_sub.prev_overlap_until,
    v_del.conversation_id,
    v_del.message_id,
    v_msg.sequence,
    v_msg.thread_root_message_id,
    v_msg.sender_participant_id,
    v_msg.posted_at,
    case when v_effective_payload_mode = 'pointer' then null::jsonb else v_msg.blocks end,
    v_del.request_id,
    v_del.handoff_id,
    v_del.knowledge_request_id,
    v_del.approval_id,
    null::text;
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
    'public.request_dependencies', 'public.thread_labels', 'public.message_reactions', 'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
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


grant select on table public.request_dependencies to nech_oversight_reader;
drop policy if exists request_dependencies_oversight on public.request_dependencies;
create policy request_dependencies_oversight on public.request_dependencies for select to nech_oversight_reader
  using (workspace_id = private.current_workspace_id() and private.current_principal_kind() = 'oversight-reader');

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

    with page as materialized (
      select r.* from public.requests r
      where r.workspace_id = v_workspace_id and r.conversation_id = p_conversation_id
      order by r.created_at desc, r.id asc
      limit v_limit
    ), links as (
      select d.request_id, array_agg(p.id order by p.id) as prerequisites,
        array_agg(p.id order by p.id) filter (where p.status <> 'completed') as waiting
      from page r
      join public.request_dependencies d on d.workspace_id = r.workspace_id and d.request_id = r.id
      join public.requests p on p.workspace_id = d.workspace_id and p.id = d.depends_on_request_id
      group by d.request_id
    )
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
            'dependsOnRequestIds', coalesce(l.prerequisites, '{}'::uuid[]),
            'waitingOnRequestIds', coalesce(l.waiting, '{}'::uuid[]),
            'ready', r.status = 'requested' and l.waiting is null,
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
        from page r left join links l on l.request_id = r.id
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
            'status', case when reply.message_id is null then kr.status else 'responded' end,
            'expiryTrigger', case when reply.message_id is null then kr.expiry_trigger end,
            'originMessageId', kr.origin_message_id,
            'correlationId', kr.correlation_id,
            'expiresAt', kr.expires_at,
            'overdue', kr.status = 'open' and kr.expires_at <= v_now and reply.message_id is null,
            'createdAt', kr.created_at,
            'updatedAt', kr.updated_at,
            'terminalAt', coalesce(reply.posted_at, kr.terminal_at),
            'responseOutcome', case when reply.message_id is null then kresp.outcome else 'answered' end
          ) as item
        from public.knowledge_requests kr
        left join public.knowledge_responses kresp
          on kresp.workspace_id = kr.workspace_id
         and kresp.knowledge_request_id = kr.id
        left join lateral private.find_reply_to_question(
          kr.conversation_id,
          case when kr.status in ('open', 'expired') and kresp.id is null then kr.origin_message_id end,
          kr.requester_participant_id, kr.recipient_participant_id, kr.expires_at) reply on true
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

reset lock_timeout;
