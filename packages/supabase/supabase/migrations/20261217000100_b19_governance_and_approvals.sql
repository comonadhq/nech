do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'nech_governance_writer') then
    create role nech_governance_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end $$;

revoke nech_governance_writer from nech_runtime;
revoke nech_governance_writer from nech_worker_runtime;
grant nech_governance_writer to postgres with inherit true, set true;
grant usage on schema public, private, util to nech_governance_writer;

create table if not exists public.policies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  scope text not null check (scope in ('workspace','channel','participant','request')),
  conversation_id uuid,
  participant_id uuid,
  request_id uuid,
  version integer not null default 1 check (version >= 1),
  wake_mode text check (wake_mode in ('manual','mentions_and_requests','all_messages')),
  max_hop_depth smallint check (max_hop_depth between 0 and 10),
  max_workflow_messages smallint check (max_workflow_messages between 1 and 200),
  burst_per_minute smallint check (burst_per_minute between 1 and 120),
  wake_rate_per_minute smallint check (wake_rate_per_minute between 1 and 600),
  quiet_start_minute smallint,
  quiet_end_minute smallint,
  paused boolean not null default false,
  blocked_actions text[] not null default '{}',
  approval_required_actions text[] not null default '{}',
  max_approval_ttl_seconds integer check (max_approval_ttl_seconds between 300 and 604800),
  updated_by_participant_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint policies_workspace_fkey foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  constraint policies_channel_fkey foreign key (workspace_id, conversation_id) references public.channels (workspace_id, conversation_id) on delete cascade,
  constraint policies_participant_fkey foreign key (workspace_id, participant_id) references public.participants (workspace_id, id) on delete cascade,
  constraint policies_request_fkey foreign key (workspace_id, request_id) references public.requests (workspace_id, id) on delete cascade,
  constraint policies_updated_by_fkey foreign key (workspace_id, updated_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint policies_scope_shape_check check (
    (scope = 'channel') = (conversation_id is not null)
    and (scope = 'participant') = (participant_id is not null)
    and (scope = 'request') = (request_id is not null)
  ),
  constraint policies_quiet_check check (
    (quiet_start_minute is null) = (quiet_end_minute is null)
    and quiet_start_minute between 0 and 1439 and quiet_end_minute between 0 and 1439
    and quiet_start_minute <> quiet_end_minute
  ),
  constraint policies_actions_check check (
    cardinality(blocked_actions) <= 32 and cardinality(approval_required_actions) <= 32
    and not jsonb_path_exists(to_jsonb(blocked_actions || approval_required_actions),
      '$[*] ? (@ == null || !(@ like_regex "^[a-z][a-z0-9_.:-]{0,63}$"))')
    and coalesce(array_ndims(blocked_actions),1) = 1 and coalesce(array_ndims(approval_required_actions),1) = 1
  )
);

create unique index if not exists policies_workspace_key on public.policies (workspace_id) where scope = 'workspace';
create unique index if not exists policies_channel_key on public.policies (workspace_id, conversation_id) where scope = 'channel';
create unique index if not exists policies_participant_key on public.policies (workspace_id, participant_id) where scope = 'participant';
create unique index if not exists policies_request_key on public.policies (workspace_id, request_id) where scope = 'request';
create index if not exists policies_workspace_scope_idx on public.policies (workspace_id, scope, conversation_id);

create table if not exists public.approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  requester_participant_id uuid not null,
  required_approver_participant_id uuid not null,
  action text not null check (action ~ '^[a-z][a-z0-9_.:-]{0,63}$'),
  parameters jsonb not null check (jsonb_typeof(parameters) = 'object' and octet_length(parameters::text) <= 32768),
  parameters_sha256 text not null check (parameters_sha256 ~ '^[0-9a-f]{64}$'),
  artefact_version_id uuid,
  artefact_sha256 text check (artefact_sha256 ~ '^[0-9a-f]{64}$'),
  request_id uuid,
  handoff_id uuid,
  reason text not null check (char_length(reason) between 1 and 2000),
  consequences text not null check (char_length(consequences) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','clarification_requested','approved','declined','expired','consumed','cancelled')),
  expires_at timestamptz not null,
  decided_at timestamptz,
  consumed_at timestamptz,
  terminal_at timestamptz,
  create_idempotency_key text not null,
  create_payload_hash text not null,
  consume_idempotency_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint approvals_workspace_id_id_key unique (workspace_id, id),
  constraint approvals_workspace_conversation_id_key unique (workspace_id, conversation_id, id),
  constraint approvals_create_key unique (workspace_id, conversation_id, requester_participant_id, create_idempotency_key),
  constraint approvals_conversation_fkey foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  constraint approvals_requester_fkey foreign key (workspace_id, requester_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint approvals_approver_fkey foreign key (workspace_id, required_approver_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint approvals_version_fkey foreign key (workspace_id, artefact_version_id) references public.artefact_versions (workspace_id, id) on delete restrict,
  constraint approvals_request_fkey foreign key (workspace_id, conversation_id, request_id) references public.requests (workspace_id, conversation_id, id) on delete no action,
  constraint approvals_handoff_fkey foreign key (workspace_id, conversation_id, handoff_id) references public.handoffs (workspace_id, conversation_id, id) on delete no action,
  constraint approvals_not_self_check check (requester_participant_id <> required_approver_participant_id),
  constraint approvals_version_pair_check check ((artefact_version_id is null) = (artefact_sha256 is null)),
  constraint approvals_link_check check (request_id is null or handoff_id is null),
  constraint approvals_lifetime_check check (extract(epoch from expires_at - created_at) between 300 and 604800),
  constraint approvals_terminal_pair_check check ((terminal_at is not null) = (status in ('declined','expired','consumed','cancelled'))),
  constraint approvals_consumed_check check ((status = 'consumed') = (consume_idempotency_key is not null)
    and (status = 'consumed') = (consumed_at is not null))
);

create index if not exists approvals_due_idx on public.approvals (expires_at, id)
  where status in ('pending','clarification_requested','approved');

create table if not exists public.approval_decisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  approval_id uuid not null,
  seq integer not null check (seq >= 1),
  decision text not null check (decision in ('approve','decline','request_clarification')),
  decided_by_participant_id uuid not null,
  note text check (char_length(note) <= 2000),
  message_id uuid not null,
  idempotency_key text not null,
  payload_hash text not null,
  created_at timestamptz not null default now(),
  constraint approval_decisions_seq_key unique (workspace_id, approval_id, seq),
  constraint approval_decisions_idempotency_key unique (workspace_id, approval_id, idempotency_key),
  constraint approval_decisions_approval_fkey foreign key (workspace_id, approval_id) references public.approvals (workspace_id, id) on delete cascade,
  constraint approval_decisions_decider_fkey foreign key (workspace_id, decided_by_participant_id) references public.participants (workspace_id, id) on delete restrict,
  constraint approval_decisions_message_fkey foreign key (workspace_id, message_id) references public.messages (workspace_id, id) on delete no action
);

create table if not exists private.workflow_budgets (
  workspace_id uuid not null,
  correlation_key uuid not null,
  automatic_count integer not null check (automatic_count between 1 and 200),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  primary key (workspace_id, correlation_key)
);

create table if not exists private.held_wakes (
  id uuid not null unique default gen_random_uuid(),
  workspace_id uuid not null,
  connection_id uuid not null,
  conversation_id uuid not null,
  latest_message_id uuid not null,
  latest_sequence bigint not null check (latest_sequence >= 1),
  held_count integer not null check (held_count >= 1),
  hold_reason text not null check (hold_reason in ('paused','quiet','rate')),
  first_held_at timestamptz not null,
  last_held_at timestamptz not null,
  release_after timestamptz,
  policy_fingerprint text not null default '',
  primary key (workspace_id, connection_id, conversation_id),
  foreign key (workspace_id, connection_id) references public.connections (workspace_id, id) on delete cascade,
  foreign key (workspace_id, conversation_id) references public.conversations (workspace_id, id) on delete cascade,
  foreign key (workspace_id, conversation_id, latest_message_id) references public.messages (workspace_id, conversation_id, id) on delete cascade
);

alter table private.held_wakes add column if not exists policy_fingerprint text not null default '';
create index if not exists held_wakes_due_idx on private.held_wakes (release_after, id);

create table if not exists private.policy_buckets (
  workspace_id uuid not null,
  bucket text not null check (bucket in ('burst','wake')),
  subject_id uuid not null,
  conversation_key uuid not null,
  tat timestamptz not null,
  foreign key (workspace_id) references public.workspaces (id) on delete cascade,
  primary key (workspace_id, bucket, subject_id, conversation_key),
  constraint policy_buckets_key_check check ((bucket = 'wake') = (conversation_key = '00000000-0000-0000-0000-000000000000'::uuid))
);

alter table public.policies enable row level security;
alter table public.policies force row level security;
alter table public.approvals enable row level security;
alter table public.approvals force row level security;
alter table public.approval_decisions enable row level security;
alter table public.approval_decisions force row level security;
alter table private.workflow_budgets enable row level security;
alter table private.workflow_budgets force row level security;
alter table private.held_wakes enable row level security;
alter table private.held_wakes force row level security;
alter table private.policy_buckets enable row level security;
alter table private.policy_buckets force row level security;

alter table public.messages add column if not exists hop_depth smallint not null default 0;
alter table public.messages add column if not exists workflow_key uuid;
alter table public.messages add column if not exists approval_id uuid;
alter table public.messages add column if not exists policy_request_id uuid;
alter table public.messages drop constraint if exists messages_hop_depth_check;
alter table public.messages add constraint messages_hop_depth_check check (hop_depth between 0 and 64) not valid;
alter table public.messages drop constraint if exists messages_approval_fkey;
alter table public.messages add constraint messages_approval_fkey
  foreign key (workspace_id, conversation_id, approval_id)
  references public.approvals (workspace_id, conversation_id, id) on delete cascade not valid;
alter table public.messages drop constraint if exists messages_policy_request_fkey;
alter table public.messages add constraint messages_policy_request_fkey
  foreign key (workspace_id, policy_request_id)
  references public.requests (workspace_id, id) on delete no action not valid;
alter table public.outbox_events add column if not exists payload_mode_override text;
alter table public.outbox_events drop constraint if exists outbox_events_payload_mode_override_check;
alter table public.outbox_events add constraint outbox_events_payload_mode_override_check
  check (payload_mode_override is null or payload_mode_override = 'pointer') not valid;

alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check check (
  kind in ('message','request','response','event','handoff','knowledge_request','knowledge_response','approval_request','approval_response')
) not valid;
alter table public.messages drop constraint if exists messages_kind_request_pair_check;
alter table public.messages add constraint messages_kind_request_pair_check check (
  (approval_id is null and (
    (kind = 'message' and request_id is null and handoff_id is null and knowledge_request_id is null)
    or (kind in ('request','response','event') and request_id is not null and handoff_id is null and knowledge_request_id is null and correlation_id is not null)
    or (kind = 'handoff' and handoff_id is not null and request_id is null and knowledge_request_id is null and correlation_id is not null)
    or (kind in ('knowledge_request','knowledge_response') and knowledge_request_id is not null and request_id is null and handoff_id is null and correlation_id is not null)
  ))
  or (kind in ('approval_request','approval_response') and approval_id is not null and correlation_id is not null
      and correlation_id = approval_id and request_id is null and handoff_id is null and knowledge_request_id is null)
) not valid;
alter table public.messages drop constraint if exists messages_blocks_live_or_tombstone_check;
alter table public.messages add constraint messages_blocks_live_or_tombstone_check check (
  (deleted_at is null and kind = 'message' and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is null and kind in ('request','response','event') and util.are_valid_request_message_blocks(blocks, request_id))
  or (deleted_at is null and kind = 'handoff' and util.are_valid_handoff_message_blocks(blocks, handoff_id))
  or (deleted_at is null and kind in ('knowledge_request','knowledge_response') and util.are_valid_knowledge_message_blocks(blocks, knowledge_request_id, kind))
  or (deleted_at is null and kind in ('approval_request','approval_response') and jsonb_typeof(blocks) = 'array'
      and jsonb_array_length(blocks) >= 1 and not jsonb_path_exists(blocks, '$[*] ? (@.type != "text")')
      and util.are_valid_live_message_blocks(blocks))
  or (deleted_at is not null and kind = 'message' and blocks = '[]'::jsonb)
) not valid;

alter table public.messages validate constraint messages_hop_depth_check;
alter table public.messages validate constraint messages_approval_fkey;
alter table public.messages validate constraint messages_policy_request_fkey;
alter table public.messages validate constraint messages_kind_check;
alter table public.messages validate constraint messages_kind_request_pair_check;
alter table public.messages validate constraint messages_blocks_live_or_tombstone_check;
alter table public.outbox_events validate constraint outbox_events_payload_mode_override_check;

create unique index if not exists messages_approval_origin_key on public.messages (workspace_id, approval_id) where kind = 'approval_request';
create index if not exists messages_workspace_workflow_key_idx on public.messages (workspace_id, workflow_key) where workflow_key is not null;

alter table public.invitations drop constraint if exists invitations_scopes_check;
alter table public.invitations add constraint invitations_scopes_check check (
  cardinality(scopes) between 1 and 12 and 'messages:read' = any(scopes)
  and scopes <@ array['messages:read','messages:send','requests:read','requests:write','artefacts:read','artefacts:write',
    'handoffs:read','handoffs:write','knowledge:read','knowledge:write','approvals:read','approvals:write']::text[]
) not valid;
alter table public.invitations validate constraint invitations_scopes_check;

create or replace function private.current_approval_id()
returns uuid language sql stable set search_path = '' as $$
  select private.read_uuid_claim('nech.approval_id')
$$;

create or replace function private.current_held_wake_id()
returns uuid language sql stable set search_path = '' as $$
  select private.read_uuid_claim('nech.held_wake_id')
$$;

create or replace function private.guard_message_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_old_refs jsonb;
  v_new_refs jsonb;
begin
  if current_user <> 'nech_message_writer' then
    return new;
  end if;

  if new.id is distinct from old.id
     or new.workspace_id is distinct from old.workspace_id
     or new.conversation_id is distinct from old.conversation_id
     or new.sender_participant_id is distinct from old.sender_participant_id
     or new.sequence is distinct from old.sequence
     or new.idempotency_key is distinct from old.idempotency_key
     or new.payload_hash is distinct from old.payload_hash
     or new.thread_root_message_id is distinct from old.thread_root_message_id
     or new.broadcast_to_channel is distinct from old.broadcast_to_channel
     or new.posted_at is distinct from old.posted_at
     or new.kind is distinct from old.kind
     or new.request_id is distinct from old.request_id
     or new.handoff_id is distinct from old.handoff_id
     or new.knowledge_request_id is distinct from old.knowledge_request_id
     or new.correlation_id is distinct from old.correlation_id
     or new.hop_depth is distinct from old.hop_depth
     or new.workflow_key is distinct from old.workflow_key
     or new.approval_id is distinct from old.approval_id
     or new.policy_request_id is distinct from old.policy_request_id
     or new.causation_id is distinct from old.causation_id then
    raise exception 'immutable message envelope column cannot change' using errcode = '42501';
  end if;

  if old.kind <> 'message' then
    if new.blocks is distinct from old.blocks
       or new.deleted_at is distinct from old.deleted_at
       or new.deleted_by_participant_id is distinct from old.deleted_by_participant_id
       or new.revision_count is distinct from old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'correlated message is immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  if old.deleted_at is not null then
    raise exception 'soft-deleted message tombstone is immutable' using errcode = '42501';
  end if;

  if new.deleted_at is null then
    if new.deleted_by_participant_id is not null then
      raise exception 'deleted_by_participant_id must be null on live message' using errcode = '23514';
    end if;
    if not util.are_valid_live_message_blocks(new.blocks) then
      raise exception 'invalid live message blocks' using errcode = '23514';
    end if;
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_old_refs
      from pg_catalog.jsonb_array_elements(old.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    select coalesce(pg_catalog.jsonb_agg(elem order by ord), '[]'::jsonb)
      into v_new_refs
      from pg_catalog.jsonb_array_elements(new.blocks) with ordinality as items(elem, ord)
     where elem->>'type' = 'artefact_ref';
    if v_new_refs is distinct from v_old_refs then
      raise exception 'message artefact_ref attachments are immutable' using errcode = '42501';
    end if;
    if new.blocks is distinct from old.blocks then
      if new.revision_count <> old.revision_count + 1 or new.edited_at is null then
        raise exception 'body edit must increment revision_count by 1 and set edited_at' using errcode = '23514';
      end if;
    else
      if new.revision_count <> old.revision_count or new.edited_at is distinct from old.edited_at then
        raise exception 'no-op body edit cannot increment revision_count' using errcode = '23514';
      end if;
    end if;
  else
    if new.deleted_by_participant_id is null
       or new.blocks <> '[]'::jsonb
       or new.revision_count <> old.revision_count
       or new.edited_at is distinct from old.edited_at then
      raise exception 'invalid soft-delete message transition' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function private.participant_scopes()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'messages:send',
    'messages:read',
    'channels:write',
    'conversations:write',
    'requests:read',
    'requests:write',
    'artefacts:read',
    'artefacts:write',
    'handoffs:read',
    'handoffs:write',
    'knowledge:read',
    'knowledge:write',
    'memory:read',
    'memory:write',
    'approvals:read',
    'approvals:write'
  ]::text[]
$$;

create or replace function private.contact_scopes()
returns text[] language sql immutable security definer set search_path = '' as $$
  select array['messages:read','messages:send','requests:read','requests:write','artefacts:read',
    'artefacts:write','handoffs:read','handoffs:write','knowledge:read','knowledge:write','approvals:read','approvals:write']::text[]
$$;

create or replace function private.create_invitation_in_tx(
  p_conversation_id uuid, p_token_hash text, p_scopes text[], p_history_mode text,
  p_selected_root_message_ids uuid[], p_require_approval boolean, p_credential_ttl_seconds integer,
  p_expires_in_seconds integer, p_note text)
returns table (outcome text, invitation_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  v_now timestamptz;
  roots uuid[] := coalesce(p_selected_root_message_ids, '{}');
begin
  if w is null or private.current_principal_kind() is distinct from 'human' then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' or p_scopes is null
     or cardinality(p_scopes) not between 1 and 12 or not ('messages:read' = any(p_scopes))
     or not p_scopes <@ private.contact_scopes() or p_require_approval is null
     or p_history_mode is null or p_history_mode not in ('none','selected','authorised')
     or (p_history_mode = 'selected') <> (cardinality(roots) > 0) or cardinality(roots) > 50
     or p_credential_ttl_seconds not between 86400 and 31536000
     or p_expires_in_seconds is null or p_expires_in_seconds not between 1 and 604800
     or char_length(btrim(p_note)) not between 1 and 500 then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform pg_advisory_xact_lock(9170, hashtext(w::text));
  perform 1 from public.participants p where p.workspace_id = w and p.id = actor for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = p_conversation_id
    and c.kind in ('public_channel','private_channel') and c.archived_at is null for share;
  if not found then outcome := 'conversation_unavailable'; return next; return; end if;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = p_conversation_id
    and cm.participant_id = actor for share;
  if not private.can_manage_channel(w,p_conversation_id) then outcome := 'forbidden'; return next; return; end if;
  if cardinality(roots) <> (select count(*) from public.messages m where m.workspace_id = w
       and m.conversation_id = p_conversation_id and m.id = any(roots) and m.thread_root_message_id is null) then
    outcome := 'root_unavailable'; return next; return;
  end if;
  v_now := clock_timestamp();
  if (select count(*) from public.invitations i where i.workspace_id = w
        and i.revoked_at is null and i.redeemed_at is null and i.expires_at > v_now)
     >= (select l.max_pending_invitations from private.connect_limits(w) l) then
    outcome := 'quota_exceeded'; return next; return;
  end if;
  insert into public.invitations (workspace_id,conversation_id,created_by_participant_id,token_hash,scopes,
    history_mode,selected_root_message_ids,require_approval,credential_ttl_seconds,note,expires_at,created_at,updated_at)
    values (w,p_conversation_id,actor,p_token_hash,p_scopes,p_history_mode,roots,p_require_approval,
      p_credential_ttl_seconds,btrim(p_note),v_now + make_interval(secs => p_expires_in_seconds),v_now,v_now)
    returning id into invitation_id;
  perform private.record_connect_audit(w,actor,'invitation.created','invitation',invitation_id,'{}');
  outcome := 'created'; return next;
end $$;

revoke all on table public.policies from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select on table public.policies to nech_tenant;
grant select, insert on table public.policies to nech_governance_writer;
drop policy if exists policies_select_governance_writer on public.policies;
create policy policies_select_governance_writer on public.policies for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists policies_insert_governance_writer on public.policies;
create policy policies_insert_governance_writer on public.policies for insert to nech_governance_writer
  with check (workspace_id = private.current_workspace_id());

grant update on table public.policies to nech_governance_writer;
drop policy if exists policies_update_governance_writer on public.policies;
create policy policies_update_governance_writer on public.policies for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, scope, conversation_id, version) on table public.policies to nech_delivery_writer;
drop policy if exists policies_select_delivery_writer on public.policies;
create policy policies_select_delivery_writer on public.policies for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

revoke all on table public.approvals from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select on table public.approvals to nech_tenant;
grant select, insert on table public.approvals to nech_governance_writer;
drop policy if exists approvals_select_governance_writer on public.approvals;
create policy approvals_select_governance_writer on public.approvals for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists approvals_insert_governance_writer on public.approvals;
create policy approvals_insert_governance_writer on public.approvals for insert to nech_governance_writer
  with check (workspace_id = private.current_workspace_id());

grant update on table public.approvals to nech_governance_writer;
drop policy if exists approvals_update_governance_writer on public.approvals;
create policy approvals_update_governance_writer on public.approvals for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table public.approval_decisions from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select on table public.approval_decisions to nech_tenant;
grant select, insert on table public.approval_decisions to nech_governance_writer;
drop policy if exists approval_decisions_select_governance_writer on public.approval_decisions;
create policy approval_decisions_select_governance_writer on public.approval_decisions for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists approval_decisions_insert_governance_writer on public.approval_decisions;
create policy approval_decisions_insert_governance_writer on public.approval_decisions for insert to nech_governance_writer
  with check (workspace_id = private.current_workspace_id());

revoke all on table private.workflow_budgets from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.workflow_budgets to nech_governance_writer;
drop policy if exists workflow_budgets_select_governance_writer on private.workflow_budgets;
create policy workflow_budgets_select_governance_writer on private.workflow_budgets for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists workflow_budgets_insert_governance_writer on private.workflow_budgets;
create policy workflow_budgets_insert_governance_writer on private.workflow_budgets for insert to nech_governance_writer
  with check (workspace_id = private.current_workspace_id());

grant update (automatic_count, updated_at) on table private.workflow_budgets to nech_governance_writer;
drop policy if exists workflow_budgets_update_governance_writer on private.workflow_budgets;
create policy workflow_budgets_update_governance_writer on private.workflow_budgets for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

revoke all on table private.held_wakes from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.held_wakes to nech_delivery_writer;
drop policy if exists held_wakes_select_delivery_writer on private.held_wakes;
create policy held_wakes_select_delivery_writer on private.held_wakes for select to nech_delivery_writer
  using (workspace_id = private.current_workspace_id() or private.current_workspace_id() is null);

drop policy if exists held_wakes_insert_delivery_writer on private.held_wakes;
create policy held_wakes_insert_delivery_writer on private.held_wakes for insert to nech_delivery_writer
  with check (workspace_id = private.current_workspace_id());

grant update on table private.held_wakes to nech_delivery_writer;
drop policy if exists held_wakes_update_delivery_writer on private.held_wakes;
create policy held_wakes_update_delivery_writer on private.held_wakes for update to nech_delivery_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

grant delete on table private.held_wakes to nech_delivery_writer;
drop policy if exists held_wakes_delete_delivery_writer on private.held_wakes;
create policy held_wakes_delete_delivery_writer on private.held_wakes for delete to nech_delivery_writer
  using (workspace_id = private.current_workspace_id());

revoke all on table private.policy_buckets from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker;
grant select, insert on table private.policy_buckets to nech_governance_writer;
drop policy if exists policy_buckets_select_governance_writer on private.policy_buckets;
create policy policy_buckets_select_governance_writer on private.policy_buckets for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

drop policy if exists policy_buckets_insert_governance_writer on private.policy_buckets;
create policy policy_buckets_insert_governance_writer on private.policy_buckets for insert to nech_governance_writer
  with check (workspace_id = private.current_workspace_id());

grant update (tat) on table private.policy_buckets to nech_governance_writer;
drop policy if exists policy_buckets_update_governance_writer on private.policy_buckets;
create policy policy_buckets_update_governance_writer on private.policy_buckets for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (workspace_id = private.current_workspace_id());

grant select on table public.workspaces to nech_governance_writer;
drop policy if exists workspaces_select_governance_writer on public.workspaces;
create policy workspaces_select_governance_writer on public.workspaces for select to nech_governance_writer
  using (id = private.current_workspace_id());

grant select on table public.channels to nech_governance_writer;
drop policy if exists channels_select_governance_writer on public.channels;
create policy channels_select_governance_writer on public.channels for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select (id, workspace_id, conversation_id, sender_participant_id, sequence, blocks, posted_at, thread_root_message_id, broadcast_to_channel, revision_count, edited_at, deleted_at, deleted_by_participant_id, search_vector, search_vector_overflow, kind, request_id, correlation_id, causation_id, handoff_id, knowledge_request_id, hop_depth, workflow_key, approval_id, policy_request_id) on table public.messages to nech_governance_writer;
drop policy if exists messages_select_governance_writer on public.messages;
create policy messages_select_governance_writer on public.messages for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select on table public.message_mentions to nech_governance_writer;
drop policy if exists message_mentions_select_governance_writer on public.message_mentions;
create policy message_mentions_select_governance_writer on public.message_mentions for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select on table public.knowledge_requests to nech_governance_writer;
drop policy if exists knowledge_requests_select_governance_writer on public.knowledge_requests;
create policy knowledge_requests_select_governance_writer on public.knowledge_requests for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select on table private.contact_history_selections to nech_governance_writer;
drop policy if exists contact_history_selections_select_governance_writer on private.contact_history_selections;
create policy contact_history_selections_select_governance_writer on private.contact_history_selections for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select on table private.message_artefact_refs to nech_governance_writer;
drop policy if exists message_artefact_refs_select_governance_writer on private.message_artefact_refs;
create policy message_artefact_refs_select_governance_writer on private.message_artefact_refs for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant select on table public.conversations to nech_governance_writer;
drop policy if exists conversations_select_governance_writer on public.conversations;
create policy conversations_select_governance_writer on public.conversations for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.conversations to nech_governance_writer;
drop policy if exists conversations_lock_governance_writer on public.conversations;
create policy conversations_lock_governance_writer on public.conversations for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.conversation_members to nech_governance_writer;
drop policy if exists conversation_members_select_governance_writer on public.conversation_members;
create policy conversation_members_select_governance_writer on public.conversation_members for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.conversation_members to nech_governance_writer;
drop policy if exists conversation_members_lock_governance_writer on public.conversation_members;
create policy conversation_members_lock_governance_writer on public.conversation_members for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.requests to nech_governance_writer;
drop policy if exists requests_select_governance_writer on public.requests;
create policy requests_select_governance_writer on public.requests for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.requests to nech_governance_writer;
drop policy if exists requests_lock_governance_writer on public.requests;
create policy requests_lock_governance_writer on public.requests for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.artefacts to nech_governance_writer;
drop policy if exists artefacts_select_governance_writer on public.artefacts;
create policy artefacts_select_governance_writer on public.artefacts for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.artefacts to nech_governance_writer;
drop policy if exists artefacts_lock_governance_writer on public.artefacts;
create policy artefacts_lock_governance_writer on public.artefacts for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.artefact_versions to nech_governance_writer;
drop policy if exists artefact_versions_select_governance_writer on public.artefact_versions;
create policy artefact_versions_select_governance_writer on public.artefact_versions for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.artefact_versions to nech_governance_writer;
drop policy if exists artefact_versions_lock_governance_writer on public.artefact_versions;
create policy artefact_versions_lock_governance_writer on public.artefact_versions for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.handoffs to nech_governance_writer;
drop policy if exists handoffs_select_governance_writer on public.handoffs;
create policy handoffs_select_governance_writer on public.handoffs for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.handoffs to nech_governance_writer;
drop policy if exists handoffs_lock_governance_writer on public.handoffs;
create policy handoffs_lock_governance_writer on public.handoffs for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.participants to nech_governance_writer;
drop policy if exists participants_select_governance_writer on public.participants;
create policy participants_select_governance_writer on public.participants for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.participants to nech_governance_writer;
drop policy if exists participants_lock_governance_writer on public.participants;
create policy participants_lock_governance_writer on public.participants for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.connections to nech_governance_writer;
drop policy if exists connections_select_governance_writer on public.connections;
create policy connections_select_governance_writer on public.connections for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.connections to nech_governance_writer;
drop policy if exists connections_lock_governance_writer on public.connections;
create policy connections_lock_governance_writer on public.connections for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant select on table public.contacts to nech_governance_writer;
drop policy if exists contacts_select_governance_writer on public.contacts;
create policy contacts_select_governance_writer on public.contacts for select to nech_governance_writer
  using (workspace_id = private.current_workspace_id());

grant update (updated_at) on table public.contacts to nech_governance_writer;
drop policy if exists contacts_lock_governance_writer on public.contacts;
create policy contacts_lock_governance_writer on public.contacts for update to nech_governance_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant update (updated_at) on table public.connections to nech_delivery_writer;
drop policy if exists connections_lock_delivery_writer on public.connections;
create policy connections_lock_delivery_writer on public.connections for update to nech_delivery_writer
  using (workspace_id = private.current_workspace_id()) with check (false);

grant insert on table public.outbox_events to nech_delivery_writer;
drop policy if exists outbox_events_insert_delivery_writer on public.outbox_events;
create policy outbox_events_insert_delivery_writer on public.outbox_events for insert to nech_delivery_writer
  with check (workspace_id = private.current_workspace_id());

grant select (policy_request_id, approval_id) on table public.messages to nech_delivery_writer;
grant select (hop_depth, workflow_key, approval_id, policy_request_id) on table public.messages to nech_tenant;

grant execute on function private.read_uuid_claim(text) to nech_governance_writer;
grant execute on function private.current_workspace_id() to nech_governance_writer;
grant execute on function private.current_participant_id() to nech_governance_writer;
grant execute on function private.current_user_id() to nech_governance_writer;
grant execute on function private.current_credential_id() to nech_governance_writer;
grant execute on function private.current_connection_id() to nech_governance_writer;
grant execute on function private.current_contact_id() to nech_governance_writer;
grant execute on function private.current_principal_kind() to nech_governance_writer;
grant execute on function private.is_active_principal() to nech_governance_writer;
grant execute on function private.has_scope(text) to nech_governance_writer;
grant execute on function private.is_workspace_admin() to nech_governance_writer;
grant execute on function private.is_conversation_member(uuid, uuid) to nech_governance_writer;
grant execute on function private.can_manage_channel(uuid, uuid) to nech_governance_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_governance_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_governance_writer;
grant execute on function private.lock_active_guest_contact(uuid, uuid) to nech_governance_writer;
grant execute on function private.is_request_visible_to_principal(uuid, uuid, uuid) to nech_governance_writer;
grant execute on function private.is_handoff_visible_to_principal(uuid, uuid, uuid) to nech_governance_writer;
grant execute on function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) to nech_governance_writer;
grant execute on function private.is_artefact_visible_to_principal(uuid, uuid, uuid) to nech_governance_writer;

create or replace function private.guard_approval_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status in ('declined','expired','consumed','cancelled') or
     (new.id, new.workspace_id, new.conversation_id, new.requester_participant_id, new.required_approver_participant_id,
      new.action, new.parameters, new.parameters_sha256, new.artefact_version_id, new.artefact_sha256,
      new.request_id, new.handoff_id, new.reason, new.consequences, new.expires_at,
      new.create_idempotency_key, new.create_payload_hash, new.created_at)
     is distinct from
     (old.id, old.workspace_id, old.conversation_id, old.requester_participant_id, old.required_approver_participant_id,
      old.action, old.parameters, old.parameters_sha256, old.artefact_version_id, old.artefact_sha256,
      old.request_id, old.handoff_id, old.reason, old.consequences, old.expires_at,
      old.create_idempotency_key, old.create_payload_hash, old.created_at) then
    raise exception 'immutable approval' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function private.approval_decisions_prevent_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'approval decisions are immutable' using errcode = '42501';
end $$;

create or replace function private.record_governance_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := nullif(current_setting('nech.participant_id',true),'')::uuid;
  entity text;
  event text;
  meta jsonb;
begin
  if tg_table_name = 'policies' then
    entity := 'policy';
    event := 'policy.updated';
    meta := jsonb_build_object('scope',new.scope,'version',new.version);
  else
    entity := 'approval';
    event := case when tg_op = 'INSERT' then 'approval.requested' else 'approval.' || new.status end;
    meta := jsonb_build_object('status',new.status);
  end if;
  insert into public.audit_events(workspace_id, actor_participant_id, actor_kind, event_type, entity_type, entity_id, metadata)
    values (new.workspace_id, actor, case when actor is null then 'system_worker' else 'participant' end, event, entity, new.id, meta);
  return new;
end $$;

create or replace function private.notify_realtime_governance_row()
returns trigger language plpgsql set search_path = '' as $$
declare
  payload jsonb;
  conv uuid;
begin
  if tg_table_name = 'approvals' then
    payload := jsonb_build_object('t','approval.updated','w',new.workspace_id,'c',new.conversation_id,'v',new.id);
  else
    conv := new.conversation_id;
    if new.scope = 'request' then
      select r.conversation_id into strict conv from public.requests r
        where r.workspace_id = new.workspace_id and r.id = new.request_id;
    end if;
    payload := jsonb_strip_nulls(jsonb_build_object('t','policy.updated','w',new.workspace_id,'s',left(new.scope,1),
      'c',conv,'q',new.request_id,'p',new.participant_id));
  end if;
  perform pg_notify('nech_realtime', payload::text);
  return new;
end $$;

drop trigger if exists approvals_guard_update on public.approvals;
create trigger approvals_guard_update before update on public.approvals for each row execute function private.guard_approval_update();
drop trigger if exists approval_decisions_prevent_mutation on public.approval_decisions;
create trigger approval_decisions_prevent_mutation before update or delete on public.approval_decisions
  for each row execute function private.approval_decisions_prevent_mutation();
drop trigger if exists policies_record_governance_audit on public.policies;
create trigger policies_record_governance_audit after insert or update on public.policies
  for each row execute function private.record_governance_audit();
drop trigger if exists policies_notify_realtime_governance_row on public.policies;
create trigger policies_notify_realtime_governance_row after insert or update on public.policies
  for each row execute function private.notify_realtime_governance_row();
drop trigger if exists approvals_record_governance_audit on public.approvals;
create trigger approvals_record_governance_audit after insert or update on public.approvals
  for each row execute function private.record_governance_audit();
drop trigger if exists approvals_notify_realtime_governance_row on public.approvals;
create trigger approvals_notify_realtime_governance_row after insert or update on public.approvals
  for each row execute function private.notify_realtime_governance_row();

create or replace function private.is_approval_in_member_window(p_workspace_id uuid, p_participant_id uuid, p_approval_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.approvals a
      join public.conversation_members cm on cm.workspace_id = a.workspace_id and cm.conversation_id = a.conversation_id
       and cm.participant_id = p_participant_id and cm.revoked_at is null
     where a.workspace_id = p_workspace_id and a.id = p_approval_id
       and not exists (
         select 1 from (values
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.approval_id = a.id and m.kind = 'approval_request'),true),
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.request_id = a.request_id and m.kind = 'request'),a.request_id is not null),
           ((select h.origin_message_id from public.handoffs h where h.workspace_id = a.workspace_id and h.id = a.handoff_id),a.handoff_id is not null)
         ) as anchor(id,required)
         where anchor.required and not exists (
           select 1 from public.messages origin
             join public.messages root on root.workspace_id = origin.workspace_id and root.conversation_id = origin.conversation_id
              and root.id = coalesce(origin.thread_root_message_id, origin.id)
            where origin.workspace_id = a.workspace_id and origin.conversation_id = a.conversation_id and origin.id = anchor.id
              and (root.sequence > cm.history_floor_sequence or exists (
                select 1 from private.contact_history_selections s where s.workspace_id = a.workspace_id
                  and s.conversation_id = a.conversation_id and s.participant_id = p_participant_id and s.root_message_id = root.id))))
       and (a.artefact_version_id is null or exists (
         select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
          where v.workspace_id = a.workspace_id and v.id = a.artefact_version_id and ar.conversation_id = a.conversation_id
            and private.is_artefact_in_member_window(p_workspace_id,ar.conversation_id,p_participant_id,ar.id))))
$$;

create or replace function private.is_approval_visible_to_principal(p_workspace_id uuid, p_approval_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.approvals a
     where a.workspace_id = p_workspace_id and a.id = p_approval_id
       and private.is_conversation_member(a.workspace_id,a.conversation_id)
       and private.has_scope('approvals:read')
       and (a.request_id is null or private.has_scope('requests:read'))
       and (a.handoff_id is null or private.has_scope('handoffs:read'))
       and (a.artefact_version_id is null or (private.has_scope('artefacts:read') and exists (
         select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
          where v.workspace_id = a.workspace_id and v.id = a.artefact_version_id and ar.conversation_id = a.conversation_id
            and (ar.restricted_to_participant_id is null or ar.restricted_to_participant_id = private.current_participant_id()))))
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_approval_in_member_window(a.workspace_id, private.current_participant_id(), a.id)))
$$;

create or replace function private.principal_can_read_message_approval(p_workspace_id uuid, p_conversation_id uuid, p_message_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from public.messages m
    where m.workspace_id = p_workspace_id and m.conversation_id = p_conversation_id and m.id = p_message_id
      and (m.approval_id is null or private.is_approval_visible_to_principal(m.workspace_id,m.approval_id)))
$$;

create or replace function private.contact_scopes_allow_message(p_ws uuid, p_conv uuid, p_member uuid, p_msg uuid, p_contact_scopes text[], p_cred_scopes text[])
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.messages m
      left join public.approvals a on a.workspace_id = m.workspace_id and a.id = m.approval_id
     where m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = p_msg
       and (m.approval_id is null or (a.id is not null
         and 'approvals:read' = any(p_contact_scopes) and 'approvals:read' = any(p_cred_scopes)
         and (a.request_id is null or ('requests:read' = any(p_contact_scopes) and 'requests:read' = any(p_cred_scopes)))
         and (a.handoff_id is null or ('handoffs:read' = any(p_contact_scopes) and 'handoffs:read' = any(p_cred_scopes)))
         and (a.artefact_version_id is null or ('artefacts:read' = any(p_contact_scopes) and 'artefacts:read' = any(p_cred_scopes) and exists (
           select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
            where v.workspace_id = p_ws and v.id = a.artefact_version_id and ar.conversation_id = p_conv
              and (ar.restricted_to_participant_id is null or ar.restricted_to_participant_id = p_member)))))))
$$;

create or replace function private.contact_has_message_scopes(p_ws uuid, p_conv uuid, p_member uuid, p_msg uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from public.contacts ct where ct.workspace_id = p_ws and ct.participant_id = p_member
    and ct.status = 'active' and ct.revoked_at is null and 'messages:read' = any(ct.scopes)
    and private.contact_scopes_allow_message(p_ws,p_conv,p_member,p_msg,ct.scopes,ct.scopes))
$$;

create or replace function private.is_message_in_member_window(
  p_workspace_id uuid, p_conversation_id uuid, p_participant_id uuid, p_message_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1
      from public.messages m
      join public.messages r
        on r.workspace_id = m.workspace_id and r.conversation_id = m.conversation_id
       and r.id = coalesce(m.thread_root_message_id, m.id)
      join public.conversation_members cm
        on cm.workspace_id = m.workspace_id and cm.conversation_id = m.conversation_id
       and cm.participant_id = p_participant_id and cm.revoked_at is null
     where m.workspace_id = p_workspace_id and m.conversation_id = p_conversation_id
       and m.id = p_message_id
       and (m.approval_id is null or private.is_approval_in_member_window(m.workspace_id,p_participant_id,m.approval_id))
       and (r.sequence > cm.history_floor_sequence
            or exists (select 1 from private.contact_history_selections s
                        where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                          and s.participant_id = cm.participant_id and s.root_message_id = r.id))
       and (m.request_id is null or m.kind = 'request' or exists (
             select 1 from public.messages om
               join public.messages origin_root
                 on origin_root.workspace_id = om.workspace_id and origin_root.conversation_id = om.conversation_id
                and origin_root.id = coalesce(om.thread_root_message_id, om.id)
              where om.workspace_id = m.workspace_id and om.conversation_id = m.conversation_id
                and om.request_id = m.request_id and om.kind = 'request'
                and (origin_root.sequence > cm.history_floor_sequence or exists (
                  select 1 from private.contact_history_selections s
                   where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                     and s.participant_id = cm.participant_id and s.root_message_id = origin_root.id))))
       and (m.kind not in ('knowledge_request', 'knowledge_response') or m.causation_id is null or exists (
             select 1 from public.messages om
               join public.messages origin_root
                 on origin_root.workspace_id = om.workspace_id and origin_root.conversation_id = om.conversation_id
                and origin_root.id = coalesce(om.thread_root_message_id, om.id)
              where om.workspace_id = m.workspace_id and om.conversation_id = m.conversation_id
                and om.id = m.causation_id
                and (origin_root.sequence > cm.history_floor_sequence or exists (
                  select 1 from private.contact_history_selections s
                   where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                     and s.participant_id = cm.participant_id and s.root_message_id = origin_root.id)))));
$$;

create or replace function private.is_message_visible_to_principal(
  p_workspace_id uuid, p_conversation_id uuid, p_message_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select private.is_conversation_member(p_workspace_id, p_conversation_id)
     and private.has_scope('messages:read')
     and private.principal_can_read_message_approval(p_workspace_id,p_conversation_id,p_message_id)
     and (private.current_principal_kind() is distinct from 'external-contact'
          or private.is_message_in_member_window(p_workspace_id, p_conversation_id,
                                                 private.current_participant_id(), p_message_id));
$$;

create or replace function private.contact_can_receive_wake(p_ws uuid, p_conv uuid, p_member uuid, p_message uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.contacts ct join private.credentials c
      on c.workspace_id = ct.workspace_id and c.contact_id = ct.id and c.participant_id = ct.participant_id
     where ct.workspace_id = p_ws and ct.participant_id = p_member and ct.status = 'active'
       and 'messages:read' = any(ct.scopes) and 'messages:read' = any(c.scopes)
       and c.usage = 'bearer' and c.revoked_at is null
       and (c.expires_at is null or c.expires_at > clock_timestamp())
       and private.contact_scopes_allow_message(p_ws,p_conv,p_member,p_message,ct.scopes,c.scopes)
       and private.is_message_in_member_window(p_ws, p_conv, p_member, p_message))
$$;

drop policy if exists messages_select_member on public.messages;
create policy messages_select_member on public.messages for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.has_scope('messages:read')
    and (approval_id is null or private.is_approval_visible_to_principal(workspace_id, approval_id))
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), id))
  );

drop policy if exists messages_select_worker on public.messages;
create policy messages_select_worker on public.messages for select to nech_worker
  using (workspace_id = private.current_workspace_id() and private.worker_can_read_message(workspace_id, conversation_id, id));

drop policy if exists outbox_events_select_worker on public.outbox_events;
create policy outbox_events_select_worker on public.outbox_events for select to nech_worker
  using (workspace_id = private.current_workspace_id() and id = private.current_outbox_id() and private.worker_owns_outbox(workspace_id, id));

drop policy if exists deliveries_select_worker on public.deliveries;
create policy deliveries_select_worker on public.deliveries for select to nech_worker
  using (workspace_id = private.current_workspace_id() and outbox_id = private.current_outbox_id() and private.worker_owns_outbox(workspace_id, outbox_id));

drop policy if exists inbox_items_select_recipient on public.inbox_items;
create policy inbox_items_select_recipient on public.inbox_items for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and private.is_active_principal()
    and private.has_scope('messages:read')
    and recipient_participant_id = private.current_participant_id()
    and private.is_conversation_member(workspace_id, conversation_id)
    and private.principal_can_read_message_approval(workspace_id, conversation_id, message_id)
    and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_in_member_window(workspace_id, conversation_id, private.current_participant_id(), message_id))
  );

drop policy if exists approvals_select_member on public.approvals;
create policy approvals_select_member on public.approvals for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_approval_visible_to_principal(workspace_id, id));

drop policy if exists approval_decisions_select_member on public.approval_decisions;
create policy approval_decisions_select_member on public.approval_decisions for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_approval_visible_to_principal(workspace_id, approval_id));

drop policy if exists policies_select_member on public.policies;
create policy policies_select_member on public.policies for select to nech_tenant
  using (workspace_id = private.current_workspace_id() and private.is_active_principal() and (
    (scope = 'workspace' and private.current_principal_kind() <> 'external-contact')
    or (scope = 'channel' and private.is_conversation_member(workspace_id,conversation_id))
    or (scope = 'participant' and (participant_id = private.current_participant_id() or private.is_workspace_admin()))
    or (scope = 'request' and private.has_scope('requests:read') and exists (
      select 1 from public.requests r where r.workspace_id = policies.workspace_id and r.id = policies.request_id
        and private.is_request_visible_to_principal(r.workspace_id, r.conversation_id, r.id)))
  ));

create or replace function private.collect_chain_request_ids(
  p_ws uuid, p_conv uuid, p_causation uuid, p_request uuid, p_policy_request uuid)
returns uuid[] language plpgsql volatile security definer set search_path = '' as $$
declare
  ids uuid[];
  visited integer;
begin
  with recursive chain(id) as (
    select seed.id from (
      select p_causation as id
      union select m.id from public.messages m where m.workspace_id = p_ws and m.conversation_id = p_conv
        and m.kind = 'request' and m.request_id in (p_request,p_policy_request)
    ) seed where seed.id is not null
    union
    select edge.id from chain c
      join public.messages m on m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = c.id
      join public.participants p on p.workspace_id = p_ws and p.id = m.sender_participant_id
      cross join lateral (
        select m.causation_id as id where p.kind <> 'human' and m.causation_id is not null
        union all
        select origin.id from public.messages origin where origin.workspace_id = p_ws and origin.conversation_id = p_conv
          and origin.kind = 'request' and origin.request_id in (m.request_id,m.policy_request_id)
      ) edge
  ), bounded as materialized (select id from chain limit 257)
  select count(distinct b.id), array_agg(distinct q.id order by q.id)
    into visited, ids from bounded b
    join public.messages m on m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = b.id
    cross join lateral (values (m.request_id),(m.policy_request_id)) q(id);
  if visited > 256 then
    raise exception 'message ancestry exceeds 256 nodes' using errcode = '54000';
  end if;
  return array(select distinct x from unnest(coalesce(ids,'{}') || array[p_request,p_policy_request]) x where x is not null order by x);
end $$;

create or replace function private.resolve_effective_policy(p_ws uuid, p_conv uuid, p_participant uuid, p_request_ids uuid[])
returns table (wake_mode text, max_hop_depth integer, max_workflow_messages integer, burst_per_minute integer,
  wake_rate_per_minute integer, quiet_windows jsonb, paused boolean, blocked_actions text[],
  approval_required_actions text[], max_approval_ttl_seconds integer)
language sql volatile security definer set search_path = '' as $$
  with targets(scope) as (
    select 'workspace'
    union all select 'channel' where exists (select 1 from public.channels c where c.workspace_id = p_ws and c.conversation_id = p_conv)
    union all select 'participant'
    union all select 'request'
  ), layers as (
    select t.scope as layer, p.* from targets t left join public.policies p on p.workspace_id = p_ws and p.scope = t.scope
      and (p.scope = 'workspace' or p.conversation_id = p_conv or p.participant_id = p_participant or p.request_id = any(p_request_ids))
  )
  select (array['manual','mentions_and_requests','all_messages'])[min(case l.wake_mode
      when 'manual' then 1 when 'mentions_and_requests' then 2 when 'all_messages' then 3
      else case when l.layer = 'channel' then 2 else 3 end end)],
    min(coalesce(l.max_hop_depth, case when l.layer = 'workspace' then 3 else 10 end)),
    min(coalesce(l.max_workflow_messages, case when l.layer = 'workspace' then 20 else 200 end)),
    min(coalesce(l.burst_per_minute, case when l.layer = 'workspace' then 30 else 120 end)),
    min(l.wake_rate_per_minute)::integer,
    coalesce((select jsonb_agg(jsonb_build_object('startMinute',q.s,'endMinute',q.e) order by q.s,q.e)
      from (select distinct quiet_start_minute s, quiet_end_minute e from layers where quiet_start_minute is not null) q),'[]'::jsonb),
    coalesce(bool_or(l.paused),false),
    array(select distinct x from layers a, unnest(a.blocked_actions) x order by x),
    array(select distinct x from layers a, unnest(a.approval_required_actions) x order by x),
    coalesce(min(l.max_approval_ttl_seconds),604800)
  from layers l
$$;

create or replace function private.in_quiet_window(p_start integer, p_end integer, p_at timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select case when p_start < p_end then minute >= p_start and minute < p_end
    else minute >= p_start or minute < p_end end
  from (select extract(hour from p_at at time zone 'UTC') * 60 + extract(minute from p_at at time zone 'UTC') as minute) t
$$;

create or replace function private.message_wakes_participant(p_ws uuid, p_conv uuid, p_message uuid, p_participant uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from public.messages m join public.conversations c on c.workspace_id = m.workspace_id and c.id = m.conversation_id
    where m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = p_message and m.sender_participant_id <> p_participant
      and (c.kind in ('dm','group_dm')
        or exists (select 1 from public.message_mentions mm where mm.workspace_id = p_ws and mm.message_id = m.id and mm.mentioned_participant_id = p_participant)
        or exists (select 1 from public.requests r join public.participants p on p.workspace_id = r.workspace_id and p.id = p_participant
          where r.workspace_id = p_ws and r.id = m.request_id and (p_participant in (r.requester_participant_id,r.assignee_participant_id)
            or (r.claimable and r.assignee_participant_id is null and r.status = 'requested' and r.required_capabilities <@ p.capabilities)))
        or exists (select 1 from public.handoffs h where h.workspace_id = p_ws and h.id = m.handoff_id
          and p_participant in (h.sender_participant_id,h.recipient_participant_id))
        or exists (select 1 from public.knowledge_requests k where k.workspace_id = p_ws and k.id = m.knowledge_request_id
          and p_participant in (k.requester_participant_id,k.recipient_participant_id))
        or exists (select 1 from public.approvals a where a.workspace_id = p_ws and a.id = m.approval_id
          and p_participant in (a.requester_participant_id,a.required_approver_participant_id))
        or exists (select 1 from public.messages parent where parent.workspace_id = p_ws and parent.conversation_id = p_conv
          and parent.id in (m.causation_id,m.thread_root_message_id) and parent.sender_participant_id = p_participant)))
$$;

create or replace function private.consume_policy_bucket(
  p_ws uuid, p_bucket text, p_subject uuid, p_conversation uuid, p_per_minute integer, p_at timestamptz)
returns table (allowed boolean, retry_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  step interval := interval '60 seconds' / p_per_minute;
  next_tat timestamptz;
begin
  insert into private.policy_buckets(workspace_id,bucket,subject_id,conversation_key,tat)
    values(p_ws,p_bucket,p_subject,p_conversation,p_at) on conflict do nothing;
  select greatest(b.tat,p_at) + step into strict next_tat from private.policy_buckets b
   where (b.workspace_id,b.bucket,b.subject_id,b.conversation_key) = (p_ws,p_bucket,p_subject,p_conversation) for update;
  allowed := next_tat <= p_at + step * p_per_minute;
  if allowed then
    update private.policy_buckets b set tat = next_tat
     where (b.workspace_id,b.bucket,b.subject_id,b.conversation_key) = (p_ws,p_bucket,p_subject,p_conversation);
  else
    retry_at := next_tat - step * p_per_minute;
  end if;
  return next;
end $$;

create or replace function private.enforce_send_policy(
  p_ws uuid, p_conv uuid, p_sender uuid, p_message uuid, p_kind text, p_causation uuid,
  p_key uuid, p_request uuid, p_at timestamptz)
returns table (hop_depth smallint, workflow_key uuid, policy_request_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  automatic boolean;
  starts_work boolean := p_kind in ('message','request','approval_request')
    or (p_kind in ('handoff','knowledge_request') and p_causation is null);
  parent_hop smallint;
  parent_key uuid;
  parent_request uuid;
  rules record;
  charged integer;
begin
  select p.kind <> 'human' into strict automatic from public.participants p where p.workspace_id = p_ws and p.id = p_sender;
  if p_causation is not null then
    select m.hop_depth, coalesce(m.workflow_key,m.correlation_id,m.id), coalesce(m.request_id,m.policy_request_id)
      into strict parent_hop,parent_key,parent_request from public.messages m
      where m.workspace_id = p_ws and m.conversation_id = p_conv and m.id = p_causation;
  end if;
  policy_request_id := coalesce(p_request,parent_request);
  if not automatic then
    hop_depth := 0;
    workflow_key := p_message;
    return next;
    return;
  end if;
  workflow_key := coalesce(parent_key,p_key,p_message);
  hop_depth := coalesce(parent_hop,0) + starts_work::integer;
  select * into strict rules from private.resolve_effective_policy(p_ws,p_conv,p_sender,
    private.collect_chain_request_ids(p_ws,p_conv,p_causation,p_request,policy_request_id));
  if starts_work and hop_depth > rules.max_hop_depth then
    raise exception 'policy_budget_exceeded:hop_depth:%:%',hop_depth,rules.max_hop_depth using errcode = 'NB409';
  end if;
  insert into private.workflow_budgets as wb (workspace_id,correlation_key,automatic_count,updated_at)
    values (p_ws,workflow_key,1,p_at)
    on conflict (workspace_id,correlation_key) do update set automatic_count = wb.automatic_count + 1, updated_at = p_at
      where wb.automatic_count < rules.max_workflow_messages
    returning wb.automatic_count into charged;
  if charged is null then
    raise exception 'policy_budget_exceeded:workflow_budget:%:%',rules.max_workflow_messages+1,rules.max_workflow_messages using errcode = 'NB409';
  end if;
  if starts_work and p_causation is null and not (select allowed from private.consume_policy_bucket(
    p_ws,'burst',p_sender,p_conv,rules.burst_per_minute,p_at)) then
    raise exception 'policy_budget_exceeded:burst:%:%',rules.burst_per_minute+1,rules.burst_per_minute using errcode = 'NB409';
  end if;
  return next;
end $$;

drop function if exists private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[]);

create or replace function private.append_message_core_with_refs_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_handoff_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[],
  p_knowledge_request_id uuid default null,
  p_inline_mention_participant_ids uuid[] default '{}'::uuid[],
  p_approval_id uuid default null,
  p_policy_request_id uuid default null
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_policy record;
  v_next_sequence bigint;
  v_posted_at timestamptz;
  v_inbox_count integer := 0;
  v_new_outbox_id uuid;
  v_explicit_ids uuid[] := coalesce(p_mention_participant_ids, '{}'::uuid[]);
  v_inline_ids uuid[] := coalesce(p_inline_mention_participant_ids, '{}'::uuid[]);
begin
  if v_workspace_id is null
     or p_conversation_id is null
     or p_sender_participant_id is null
     or p_message_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_blocks is null
     or p_kind is null
     or p_broadcast_to_channel is null then
    raise exception 'invalid append_message_core_with_refs_in_tx arguments' using errcode = '22023';
  end if;

  update public.conversations c
     set last_sequence = c.last_sequence + 1,
         updated_at = now()
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
  returning c.last_sequence into v_next_sequence;

  if not found then
    raise exception 'conversation unavailable in append_message_core_with_refs_in_tx' using errcode = '22023';
  end if;

  v_posted_at := now();
  select * into strict v_policy from private.enforce_send_policy(
    v_workspace_id, p_conversation_id, p_sender_participant_id, p_message_id, p_kind,
    p_causation_id, p_correlation_id, coalesce(p_request_id,p_policy_request_id), clock_timestamp());

  insert into public.messages (
    id,
    workspace_id,
    conversation_id,
    sender_participant_id,
    sequence,
    idempotency_key,
    payload_hash,
    blocks,
    kind,
    request_id,
    handoff_id,
    knowledge_request_id,
    approval_id,
    hop_depth,
    workflow_key,
    policy_request_id,
    correlation_id,
    causation_id,
    posted_at,
    thread_root_message_id,
    broadcast_to_channel,
    revision_count,
    edited_at,
    deleted_at,
    deleted_by_participant_id
  ) values (
    p_message_id,
    v_workspace_id,
    p_conversation_id,
    p_sender_participant_id,
    v_next_sequence,
    p_idempotency_key,
    p_payload_hash,
    p_blocks,
    p_kind,
    p_request_id,
    p_handoff_id,
    p_knowledge_request_id,
    p_approval_id,
    v_policy.hop_depth,
    v_policy.workflow_key,
    v_policy.policy_request_id,
    p_correlation_id,
    p_causation_id,
    v_posted_at,
    p_thread_root_message_id,
    p_broadcast_to_channel,
    0,
    null,
    null,
    null
  );

  insert into private.message_artefact_refs (workspace_id, conversation_id, message_id, artefact_id)
  select distinct v_workspace_id, p_conversation_id, p_message_id, (b->>'artefactId')::uuid
    from jsonb_array_elements(p_blocks) b where b->>'type' = 'artefact_ref'
  on conflict do nothing;

  if coalesce(pg_catalog.array_length(v_explicit_ids, 1), 0) > 0
     or coalesce(pg_catalog.array_length(v_inline_ids, 1), 0) > 0 then
    insert into public.message_mentions (
      workspace_id,
      conversation_id,
      message_id,
      mentioned_participant_id,
      source
    )
    select
      v_workspace_id,
      p_conversation_id,
      p_message_id,
      combined.pid,
      combined.src
      from (
        select distinct pid, 'explicit'::text as src
          from pg_catalog.unnest(v_explicit_ids) as pid
         where pid is not null
        union all
        select distinct pid, 'inline'::text as src
          from pg_catalog.unnest(v_inline_ids) as pid
         where pid is not null
           and not (pid = any(v_explicit_ids))
      ) as combined
     order by combined.pid::text asc;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(9090, pg_catalog.hashtext(v_workspace_id::text));

  insert into public.inbox_items (
    workspace_id,
    conversation_id,
    message_id,
    recipient_participant_id
  )
  select
    v_workspace_id,
    p_conversation_id,
    p_message_id,
    cm.participant_id
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.revoked_at is null
     and p.revoked_at is null
     and cm.participant_id <> p_sender_participant_id
     and (
       p.kind <> 'external_contact'
       or exists (
         select 1
           from public.contacts ct
          where ct.workspace_id = p.workspace_id
            and ct.participant_id = p.id
            and private.contact_has_message_scopes(v_workspace_id,p_conversation_id,p.id,p_message_id)
            and private.is_message_in_member_window(v_workspace_id, p_conversation_id, p.id, p_message_id)
            and ct.status = 'active' and ct.revoked_at is null
       )
     );

  get diagnostics v_inbox_count = row_count;

  v_new_outbox_id := pg_catalog.gen_random_uuid();
  insert into public.outbox_events (
    id,
    workspace_id,
    conversation_id,
    message_id,
    event_type,
    status
  ) values (
    v_new_outbox_id,
    v_workspace_id,
    p_conversation_id,
    p_message_id,
    'message.appended',
    'pending'
  );

  return query
    select
      p_message_id,
      v_next_sequence,
      v_posted_at,
      v_new_outbox_id,
      v_inbox_count;
end;
$$;

create or replace function private.append_message_core_in_tx(
  p_conversation_id uuid,
  p_sender_participant_id uuid,
  p_message_id uuid,
  p_idempotency_key text,
  p_payload_hash text,
  p_blocks jsonb,
  p_kind text,
  p_request_id uuid,
  p_correlation_id uuid,
  p_causation_id uuid,
  p_thread_root_message_id uuid,
  p_broadcast_to_channel boolean,
  p_mention_participant_ids uuid[]
)
returns table (
  message_id uuid,
  sequence bigint,
  posted_at timestamptz,
  outbox_id uuid,
  inbox_count integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  return query
    select *
      from private.append_message_core_with_refs_in_tx(
        p_conversation_id,
        p_sender_participant_id,
        p_message_id,
        p_idempotency_key,
        p_payload_hash,
        p_blocks,
        p_kind,
        p_request_id,
        null,
        p_correlation_id,
        p_causation_id,
        p_thread_root_message_id,
        p_broadcast_to_channel,
        p_mention_participant_ids,
        null,
        '{}'::uuid[]
      );
end;
$$;

create or replace function private.append_message_in_tx(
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
  p_correlation_id uuid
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
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_explicit_mentions uuid[] := '{}'::uuid[];
  v_inline_budget integer := 50;
  v_inline_tokens jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_inline_only_mentions uuid[] := '{}'::uuid[];
  v_final_mentions uuid[] := '{}'::uuid[];
  v_stored_mentions uuid[] := '{}'::uuid[];
  v_artefact_version_ids uuid[] := '{}'::uuid[];
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_claim_outcome text;
  v_existing record;
  v_root record;
  v_target_id uuid;
  v_target_ok boolean;
  v_tok jsonb;
  v_resolved_pid uuid;
  v_artefact_blocks jsonb := '[]'::jsonb;
  v_verified_artefact_count integer := 0;
  v_final_blocks jsonb;
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_idempotency_key is null
     or p_payload_hash is null
     or p_broadcast_to_channel is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not util.are_valid_client_text_blocks(p_blocks) then
    return query select 'invalid_blocks'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if p_mention_participant_ids is not null then
    if pg_catalog.array_position(p_mention_participant_ids, null::uuid) is not null then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
      into v_explicit_mentions
      from pg_catalog.unnest(p_mention_participant_ids) as pid;
    if coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0) > 50 then
      return query select 'mention_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_artefact_version_ids is not null then
    if pg_catalog.array_position(p_artefact_version_ids, null::uuid) is not null then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    select coalesce(pg_catalog.array_agg(vid order by first_ord asc), '{}'::uuid[])
      into v_artefact_version_ids
      from (
        select u.vid, pg_catalog.min(u.ord) as first_ord
          from pg_catalog.unnest(p_artefact_version_ids) with ordinality as u(vid, ord)
         group by u.vid
      ) dedup;
    if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 10 then
      return query select 'artefact_limit_exceeded'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if v_principal_kind = 'external-contact' then
    if not exists (
      select 1
        from public.contacts ct
       where ct.workspace_id = v_workspace_id
         and ct.id = v_contact_id
         and ct.status = 'active' and ct.revoked_at is null
    ) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0
     and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  v_inline_budget := 50 - coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0);
  if v_inline_budget > 0 then
    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'kind', t.token_kind,
          'handle', t.handle,
          'participantId', t.participant_id
        )
        order by t.ord asc
      ),
      '[]'::jsonb
    )
      into v_inline_tokens
      from private.extract_inline_mention_tokens(p_blocks, v_inline_budget) as t;

    select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
      into v_inline_candidate_ids
      from (
        select p.id as cid
          from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
          join public.participants p
            on p.workspace_id = v_workspace_id
           and tok->>'kind' = 'handle'
           and p.handle = tok->>'handle'
        union
        select (tok->>'participantId')::uuid as cid
          from pg_catalog.jsonb_array_elements(v_inline_tokens) as tok
         where tok->>'kind' = 'id'
           and tok->>'participantId' is not null
      ) as cands;
  end if;

  if v_principal_kind = 'external-contact'
     or coalesce(pg_catalog.array_length(v_explicit_mentions, 1), 0) > 0
     or coalesce(pg_catalog.array_length(v_inline_candidate_ids, 1), 0) > 0 then
    perform 1
      from public.contacts ct
     where ct.workspace_id = v_workspace_id
       and (
         (v_principal_kind = 'external-contact' and ct.id = v_contact_id)
         or ct.participant_id = any(v_explicit_mentions || v_inline_candidate_ids)
       )
     order by ct.id::text asc
     for share;
  end if;

  if v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0
     and not private.has_scope('artefacts:read') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
     and c.kind = 'dm';

  if v_dm_pair_key is not null then
    if pg_catalog.split_part(v_dm_pair_key, ':', 1) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 2)::uuid;
    elsif pg_catalog.split_part(v_dm_pair_key, ':', 2) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 1)::uuid;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_participant_ids
    from pg_catalog.unnest(
      array[v_caller_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
      || v_explicit_mentions
      || v_inline_candidate_ids
    ) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key, c.last_sequence
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if p_causation_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = v_workspace_id and m.conversation_id = p_conversation_id
      and m.id = p_causation_id and private.is_message_visible_to_principal(v_workspace_id,m.conversation_id,m.id)
      and (p_correlation_id is null or p_correlation_id = coalesce(m.correlation_id,m.id))
  ) then
    return query select 'invalid_causation_message'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;
  if p_correlation_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = v_workspace_id
      and ((p_causation_id is null and coalesce(m.workflow_key,m.correlation_id,m.id) = p_correlation_id)
        or (p_causation_id is not null and m.id = p_causation_id))
      and private.is_message_visible_to_principal(v_workspace_id,m.conversation_id,m.id)
  ) then
    return query select 'invalid_correlation_message'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if v_conv.kind = 'dm' then
    if v_dm_peer_id is null
       or v_dm_peer_id = v_caller_id
       or not exists (
         select 1
           from public.participants p
           join public.conversation_members cm
             on cm.workspace_id = p.workspace_id
            and cm.participant_id = p.id
          where p.workspace_id = v_workspace_id
            and p.id = v_dm_peer_id
            and p.revoked_at is null
            and cm.conversation_id = p_conversation_id
            and cm.revoked_at is null
       ) then
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_broadcast_to_channel then
    if p_thread_root_message_id is null or v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_broadcast'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  select
    m.id,
    m.sequence,
    m.payload_hash,
    m.posted_at,
    m.thread_root_message_id,
    m.broadcast_to_channel
    into v_existing
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.sender_participant_id = v_caller_id
     and m.idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if p_webhook_event_id is not null or v_existing.payload_hash <> p_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;

    select coalesce(pg_catalog.array_agg(mm.mentioned_participant_id order by mm.mentioned_participant_id asc), '{}'::uuid[])
      into v_stored_mentions
      from public.message_mentions mm
     where mm.workspace_id = v_workspace_id
       and mm.conversation_id = p_conversation_id
       and mm.message_id = v_existing.id;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_existing.sequence,
        v_existing.posted_at,
        null::uuid,
        0,
        true,
        v_existing.thread_root_message_id,
        v_existing.broadcast_to_channel,
        v_stored_mentions;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) > 0 then
    select
      pg_catalog.count(*)::integer,
      coalesce(
        pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'type', 'artefact_ref',
            'artefactId', v.artefact_id,
            'versionId', v.version_id,
            'versionNumber', v.version_number,
            'filename', v.filename,
            'detectedMimeType', v.detected_mime_type,
            'sizeBytes', v.size_bytes,
            'sha256', v.sha256
          )
          order by pg_catalog.array_position(v_artefact_version_ids, v.version_id) asc
        ),
        '[]'::jsonb
      )
      into v_verified_artefact_count, v_artefact_blocks
      from private.lock_and_verify_clean_artefact_versions_in_tx(v_artefact_version_ids, p_conversation_id) as v
     where v_principal_kind <> 'external-contact'
        or private.is_artefact_visible_to_principal(v_workspace_id, p_conversation_id, v.artefact_id);

    if v_verified_artefact_count <> coalesce(pg_catalog.array_length(v_artefact_version_ids, 1), 0) then
      return query select 'artefact_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
     for share;

    if not found then
      return query select 'invalid_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  foreach v_target_id in array v_explicit_mentions
  loop
    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = v_target_id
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
    ) into v_target_ok;

    if not v_target_ok then
      return query select 'invalid_mention_target'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end loop;

  for v_tok in select value from pg_catalog.jsonb_array_elements(v_inline_tokens)
  loop
    v_resolved_pid := null;
    if (v_tok->>'kind') = 'handle' then
      select p.id
        into v_resolved_pid
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_workspace_id
         and p.handle = v_tok->>'handle'
         and p.id = any(v_lock_participant_ids)
         and p.revoked_at is null
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.status = 'active' and ct.revoked_at is null
           )
         );
    elsif (v_tok->>'kind') = 'id' then
      select p.id
        into v_resolved_pid
        from public.participants p
        join public.conversation_members cm
          on cm.workspace_id = p.workspace_id
         and cm.participant_id = p.id
       where p.workspace_id = v_workspace_id
         and p.id = (v_tok->>'participantId')::uuid
         and p.revoked_at is null
         and cm.conversation_id = p_conversation_id
         and cm.revoked_at is null
         and (
           p.kind <> 'external_contact'
           or exists (
             select 1
               from public.contacts ct
              where ct.workspace_id = p.workspace_id
                and ct.participant_id = p.id
                and ct.status = 'active' and ct.revoked_at is null
           )
         );
    end if;

    if v_resolved_pid is not null
       and not (v_resolved_pid = any(v_explicit_mentions))
       and not (v_resolved_pid = any(v_inline_only_mentions)) then
      v_inline_only_mentions := v_inline_only_mentions || v_resolved_pid;
    end if;
  end loop;

  if p_webhook_event_id is not null then
    if v_principal_kind <> 'machine' or v_connection_id is distinct from p_webhook_connection_id then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;

    v_claim_outcome := private.claim_webhook_event(
      v_workspace_id,
      p_webhook_connection_id,
      p_webhook_provider,
      p_webhook_event_id,
      p_conversation_id
    );

    if v_claim_outcome = 'duplicate' then
      return query select 'idempotency_conflict'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
    if v_claim_outcome <> 'claimed' then
      return query select 'forbidden_webhook'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  v_final_blocks := p_blocks || v_artefact_blocks;

  select *
    into v_core
    from private.append_message_core_with_refs_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      p_idempotency_key,
      p_payload_hash,
      v_final_blocks,
      'message',
      null,
      null,
      p_correlation_id,
      p_causation_id,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_explicit_mentions,
      null,
      v_inline_only_mentions
    );

  select coalesce(pg_catalog.array_agg(distinct pid order by pid asc), '{}'::uuid[])
    into v_final_mentions
    from pg_catalog.unnest(v_explicit_mentions || v_inline_only_mentions) as pid
   where pid is not null;

  return query
    select
      'ok'::text,
      v_core.message_id,
      v_core.sequence,
      v_core.posted_at,
      v_core.outbox_id,
      v_core.inbox_count,
      false,
      p_thread_root_message_id,
      p_broadcast_to_channel,
      v_final_mentions;
end;
$$;

create or replace function private.append_message_in_tx(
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
  p_artefact_version_ids uuid[] default null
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
language sql volatile security definer set search_path = '' as $$
  select * from private.append_message_in_tx(p_conversation_id,p_idempotency_key,p_payload_hash,p_blocks,
    p_thread_root_message_id,p_broadcast_to_channel,p_mention_participant_ids,p_webhook_provider,
    p_webhook_connection_id,p_webhook_event_id,p_artefact_version_ids,null,null)
$$;

create or replace function private.create_request_in_tx(
  p_conversation_id uuid,
  p_assignee_participant_id uuid,
  p_title text,
  p_body text,
  p_input jsonb,
  p_requires_review boolean,
  p_expires_in_seconds integer,
  p_thread_root_message_id uuid,
  p_causation_message_id uuid,
  p_idempotency_key text,
  p_claimable boolean default false,
  p_required_capabilities text[] default '{}'::text[]
)
returns table (
  outcome text,
  request_id uuid,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  status text,
  awaiting text,
  expires_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz,
  terminal_at timestamptz,
  correlation_id uuid,
  transition_count integer,
  replayed boolean,
  assignee_participant_id uuid,
  claimable boolean,
  required_capabilities text[],
  claim_lease_token integer,
  claim_lease_seconds integer,
  claim_lease_expires_at timestamptz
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
  v_title text;
  v_input jsonb;
  v_expires_in_seconds integer;
  v_claimable boolean := coalesce(p_claimable, false);
  v_raw_caps text[] := coalesce(p_required_capabilities, '{}'::text[]);
  v_required_caps text[] := '{}'::text[];
  v_cap text;
  v_payload_obj jsonb;
  v_payload_hash text;
  v_dm_pair_key text;
  v_dm_peer_id uuid;
  v_lock_contact_pids uuid[];
  v_lock_participant_ids uuid[];
  v_caller_active boolean;
  v_conv record;
  v_existing public.requests%rowtype;
  v_origin record;
  v_assignee_ok boolean;
  v_lock_message_ids uuid[];
  v_root record;
  v_causation record;
  v_causation_correlation_id uuid;
  v_now timestamptz;
  v_request_id uuid;
  v_correlation_id uuid;
  v_expires_at timestamptz;
  v_msg_text text;
  v_blocks jsonb;
  v_msg_key text;
  v_msg_hash text;
  v_mention_ids uuid[];
  v_core record;
begin
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_title is null
     or p_body is null
     or p_requires_review is null
     or p_idempotency_key is null
     or p_claimable is null
     or (v_claimable <> (p_assignee_participant_id is null)) then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if pg_catalog.array_position(v_raw_caps, null::text) is not null then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if not v_claimable and coalesce(pg_catalog.array_length(v_raw_caps, 1), 0) > 0 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if coalesce(pg_catalog.array_length(v_raw_caps, 1), 0) > 0 then
    foreach v_cap in array v_raw_caps
    loop
      v_cap := pg_catalog.lower(pg_catalog.btrim(v_cap, E' \t\r\n'));
      if v_cap !~ '^[a-z0-9]([a-z0-9._:-]{0,62}[a-z0-9])?$' then
        return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
        return;
      end if;
    end loop;

    select coalesce(pg_catalog.array_agg(distinct c collate "C" order by c collate "C" asc), '{}'::text[])
      into v_required_caps
      from (
        select pg_catalog.lower(pg_catalog.btrim(raw_c, E' \t\r\n')) as c
          from pg_catalog.unnest(v_raw_caps) as raw_c
      ) norm;

    if pg_catalog.cardinality(v_required_caps) > 16 then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  v_title := pg_catalog.btrim(p_title, E' \t\r\n');
  v_input := coalesce(p_input, '{}'::jsonb);
  v_expires_in_seconds := coalesce(p_expires_in_seconds, 259200);

  if pg_catalog.char_length(v_title) < 1
     or pg_catalog.char_length(v_title) > 200
     or pg_catalog.char_length(p_body) < 1
     or pg_catalog.char_length(p_body) > 12000
     or pg_catalog.char_length(pg_catalog.btrim(p_body, E' \t\r\n')) < 1
     or pg_catalog.jsonb_typeof(v_input) <> 'object'
     or pg_catalog.pg_column_size(v_input) > 32768
     or v_expires_in_seconds < 60
     or v_expires_in_seconds > 2592000
     or pg_catalog.char_length(p_idempotency_key) < 1
     or pg_catalog.char_length(p_idempotency_key) > 256 then
    return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  v_payload_obj := pg_catalog.jsonb_build_object(
    'v', 1,
    'conversationId', p_conversation_id,
    'assigneeParticipantId', p_assignee_participant_id,
    'title', v_title,
    'body', p_body,
    'input', v_input,
    'requiresReview', p_requires_review,
    'expiresInSeconds', v_expires_in_seconds,
    'threadRootMessageId', p_thread_root_message_id,
    'causationMessageId', p_causation_message_id
  );

  if v_claimable then
    v_payload_obj := v_payload_obj || pg_catalog.jsonb_build_object(
      'claimable', true,
      'requiredCapabilities', v_required_caps
    );
  end if;

  v_payload_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_payload_obj::text, 'UTF8')),
    'hex'
  );

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_contact_pids
    from pg_catalog.unnest(array[v_caller_id, p_assignee_participant_id]) as pid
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
      return query select 'forbidden_contact'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  if not private.has_scope('requests:write') then
    return query select 'forbidden_scope'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  select c.dm_pair_key
    into v_dm_pair_key
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
     and c.kind = 'dm';

  if v_dm_pair_key is not null then
    if pg_catalog.split_part(v_dm_pair_key, ':', 1) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 2)::uuid;
    elsif pg_catalog.split_part(v_dm_pair_key, ':', 2) = v_caller_id::text then
      v_dm_peer_id := pg_catalog.split_part(v_dm_pair_key, ':', 1)::uuid;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_participant_ids
    from pg_catalog.unnest(
      array[v_caller_id, p_assignee_participant_id]
      || case when v_dm_peer_id is not null then array[v_dm_peer_id] else '{}'::uuid[] end
    ) as pid
   where pid is not null;

  perform 1
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = any(v_lock_participant_ids)
   order by p.id::text asc
   for share;

  select exists (
    select 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id = v_caller_id
       and p.revoked_at is null
  ) into v_caller_active;

  if not v_caller_active then
    return query select 'forbidden_participant'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for no key update;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  if not exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = v_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = v_caller_id
       and cm.revoked_at is null
  ) then
    return query select 'forbidden_membership'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if p_thread_root_message_id is not null or p_causation_message_id is not null then
    select pg_catalog.array_agg(distinct mid order by mid asc)
      into v_lock_message_ids
      from pg_catalog.unnest(array[p_thread_root_message_id, p_causation_message_id]) as mid
     where mid is not null;

    perform 1
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = any(v_lock_message_ids)
     order by m.id::text asc
     for share;
  end if;

  if p_causation_message_id is not null then
    select m.id, m.correlation_id
      into v_causation
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_causation_message_id
       and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id);

    if not found then
      return query select 'invalid_causation_message'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    v_causation_correlation_id := v_causation.correlation_id;
  end if;

  select *
    into v_existing
    from public.requests r
   where r.workspace_id = v_workspace_id
     and r.conversation_id = p_conversation_id
     and r.requester_participant_id = v_caller_id
     and r.create_idempotency_key = p_idempotency_key
   limit 1;

  if found then
    if v_existing.create_payload_hash <> v_payload_hash then
      return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    select m.id, m.sequence
      into v_origin
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.request_id = v_existing.id
       and m.kind = 'request'
     limit 1;

    return query
      select
        'ok'::text,
        v_existing.id,
        v_origin.id,
        v_origin.sequence,
        null::uuid,
        v_existing.status,
        v_existing.awaiting,
        v_existing.expires_at,
        v_existing.created_at,
        v_existing.updated_at,
        v_existing.terminal_at,
        v_existing.correlation_id,
        v_existing.transition_count,
        true,
        v_existing.assignee_participant_id,
        v_existing.claimable,
        v_existing.required_capabilities,
        v_existing.claim_lease_token,
        v_existing.claim_lease_seconds,
        v_existing.claim_lease_expires_at;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
    return;
  end if;

  if v_claimable then
    if v_conv.kind not in ('public_channel', 'private_channel') then
      return query select 'invalid_input'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  else
    if p_assignee_participant_id = v_caller_id then
      return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    select exists (
      select 1
        from public.conversation_members cm
        join public.participants p
          on p.workspace_id = cm.workspace_id
         and p.id = cm.participant_id
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = p_assignee_participant_id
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
                and (p_thread_root_message_id is null or private.is_message_in_member_window(
                  v_workspace_id, p_conversation_id, p.id, p_thread_root_message_id))
           )
         )
    ) into v_assignee_ok;

    if not v_assignee_ok then
      return query select 'invalid_assignee'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;

    if v_conv.kind = 'dm' then
      if v_dm_peer_id is null
         or v_dm_peer_id = v_caller_id
         or not exists (
           select 1
             from public.participants p
             join public.conversation_members cm
               on cm.workspace_id = p.workspace_id
              and cm.participant_id = p.id
            where p.workspace_id = v_workspace_id
              and p.id = v_dm_peer_id
              and p.revoked_at is null
              and cm.conversation_id = p_conversation_id
              and cm.revoked_at is null
         ) then
        return query select 'dm_peer_revoked'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
        return;
      end if;
    end if;
  end if;

  if p_thread_root_message_id is not null then
    select m.id, m.thread_root_message_id, m.deleted_at
      into v_root
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.conversation_id = p_conversation_id
       and m.id = p_thread_root_message_id
       and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id);

    if not found then
      return query select 'invalid_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    if v_root.thread_root_message_id is not null then
      return query select 'nested_thread_forbidden'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
    if v_root.deleted_at is not null then
      return query select 'deleted_thread_root'::text, null::uuid, null::uuid, null::bigint, null::uuid, null::text, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::text[], 0, 900, null::timestamptz;
      return;
    end if;
  end if;

  v_now := pg_catalog.clock_timestamp();
  v_request_id := pg_catalog.gen_random_uuid();
  v_correlation_id := coalesce(v_causation_correlation_id, v_request_id);
  v_expires_at := v_now + pg_catalog.make_interval(secs => v_expires_in_seconds);

  insert into public.requests (
    id,
    workspace_id,
    conversation_id,
    requester_participant_id,
    assignee_participant_id,
    title,
    body,
    input,
    requires_review,
    status,
    awaiting,
    correlation_id,
    expires_at,
    transition_count,
    create_idempotency_key,
    create_payload_hash,
    created_at,
    updated_at,
    terminal_at,
    claimable,
    required_capabilities,
    claim_lease_token,
    claim_lease_seconds,
    claim_lease_expires_at
  ) values (
    v_request_id,
    v_workspace_id,
    p_conversation_id,
    v_caller_id,
    p_assignee_participant_id,
    v_title,
    p_body,
    v_input,
    p_requires_review,
    'requested',
    null,
    v_correlation_id,
    v_expires_at,
    0,
    p_idempotency_key,
    v_payload_hash,
    v_now,
    v_now,
    null,
    v_claimable,
    v_required_caps,
    0,
    900,
    null
  );

  v_msg_text := private.request_message_text('create', v_title, p_body);
  v_blocks := pg_catalog.jsonb_build_array(
    pg_catalog.jsonb_build_object('type', 'text', 'text', v_msg_text),
    pg_catalog.jsonb_build_object(
      'type', 'request_ref',
      'requestId', v_request_id::text,
      'action', 'create',
      'status', 'requested'
    )
  );
  v_msg_key := 'request-create:' || v_request_id::text;
  v_msg_hash := pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(v_blocks::text, 'UTF8')),
    'hex'
  );
  v_mention_ids := case when p_assignee_participant_id is null then '{}'::uuid[] else array[p_assignee_participant_id] end;

  select *
    into v_core
    from private.append_message_core_in_tx(
      p_conversation_id,
      v_caller_id,
      pg_catalog.gen_random_uuid(),
      v_msg_key,
      v_msg_hash,
      v_blocks,
      'request',
      v_request_id,
      v_correlation_id,
      p_causation_message_id,
      p_thread_root_message_id,
      false,
      v_mention_ids
    );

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
    p_conversation_id,
    v_request_id,
    0,
    'create',
    null,
    'requested',
    null,
    'participant',
    v_caller_id,
    false,
    null,
    v_core.message_id,
    null,
    null,
    null,
    null,
    v_now,
    null
  );

  return query
    select
      'ok'::text,
      v_request_id,
      v_core.message_id,
      v_core.sequence,
      v_core.outbox_id,
      'requested'::text,
      null::text,
      v_expires_at,
      v_now,
      v_now,
      null::timestamptz,
      v_correlation_id,
      0,
      false,
      p_assignee_participant_id,
      v_claimable,
      v_required_caps,
      0,
      900,
      null::timestamptz;
end;
$$;

create or replace function private.lock_governance_principal(p_other uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  kind text := private.current_principal_kind();
begin
  if kind in ('machine','external-contact') and not private.lock_active_credential(w,private.current_credential_id()) then
    return false;
  end if;
  if kind = 'machine' and not private.lock_active_connection(w,private.current_connection_id()) then
    return false;
  end if;
  if kind = 'external-contact' then
    perform 1 from public.contacts c where c.workspace_id = w and c.id = private.current_contact_id()
      and c.participant_id = actor and c.status = 'active' and c.revoked_at is null for share;
    if not found then return false; end if;
  end if;
  perform 1 from public.participants p where p.workspace_id = w and p.id in (actor,p_other) order by p.id for share;
  return private.is_active_principal();
end $$;

create or replace function private.set_policy_in_tx(
  p_scope text, p_conv uuid, p_participant uuid, p_request uuid, p_expected_version integer, p_rules jsonb)
returns table (outcome text, policy_id uuid, version integer)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  prior public.policies%rowtype;
  target uuid := p_conv;
  quiet jsonb := coalesce(p_rules->'quietWindow',p_rules->'quietWindows'->0);
  r public.policies%rowtype;
begin
  if private.current_principal_kind() is distinct from 'human' or not private.lock_governance_principal(null) then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_scope is null or p_scope not in ('workspace','channel','participant','request')
    or (p_scope = 'channel') <> (p_conv is not null) or (p_scope = 'participant') <> (p_participant is not null)
    or (p_scope = 'request') <> (p_request is not null) or p_expected_version is null or p_expected_version < 0
    or jsonb_typeof(p_rules) is distinct from 'object'
    or p_rules - array['wakeMode','maxHopDepth','maxWorkflowMessages','burstPerMinute','wakeRatePerMinute',
      'paused','quietWindow','quietWindows','blockedActions','approvalRequiredActions','maxApprovalTtlSeconds'] <> '{}'
    or jsonb_array_length(p_rules->'quietWindows') > 1 then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform pg_advisory_xact_lock(9194,hashtext(w::text));
  select * into prior from public.policies p where p.workspace_id = w and p.scope = p_scope
    and p.conversation_id is not distinct from p_conv and p.participant_id is not distinct from p_participant
    and p.request_id is not distinct from p_request for no key update;
  if p_request is not null then
    select q.conversation_id into target from public.requests q where q.workspace_id = w and q.id = p_request for share;
    if not found then outcome := 'not_found'; return next; return; end if;
  end if;
  if not private.is_workspace_admin() and not (target is not null
    and exists (select 1 from public.channels c where c.workspace_id = w and c.conversation_id = target)
    and private.can_manage_channel(w,target)) then
    outcome := 'forbidden'; return next; return;
  end if;
  if coalesce(prior.version,0) <> p_expected_version then outcome := 'conflict'; return next; return; end if;

  r.wake_mode := p_rules->>'wakeMode';
  r.max_hop_depth := (p_rules->>'maxHopDepth')::smallint;
  r.max_workflow_messages := (p_rules->>'maxWorkflowMessages')::smallint;
  r.burst_per_minute := (p_rules->>'burstPerMinute')::smallint;
  r.wake_rate_per_minute := (p_rules->>'wakeRatePerMinute')::smallint;
  r.quiet_start_minute := (quiet->>'startMinute')::smallint;
  r.quiet_end_minute := (quiet->>'endMinute')::smallint;
  r.paused := coalesce((p_rules->>'paused')::boolean,false);
  r.blocked_actions := array(select jsonb_array_elements_text(p_rules->'blockedActions'));
  r.approval_required_actions := array(select jsonb_array_elements_text(p_rules->'approvalRequiredActions'));
  r.max_approval_ttl_seconds := (p_rules->>'maxApprovalTtlSeconds')::integer;
  if prior.id is null then
    insert into public.policies as p(workspace_id,scope,conversation_id,participant_id,request_id,updated_by_participant_id,
      wake_mode,max_hop_depth,max_workflow_messages,burst_per_minute,wake_rate_per_minute,quiet_start_minute,
      quiet_end_minute,paused,blocked_actions,approval_required_actions,max_approval_ttl_seconds)
    values(w,p_scope,p_conv,p_participant,p_request,actor,r.wake_mode,r.max_hop_depth,r.max_workflow_messages,
      r.burst_per_minute,r.wake_rate_per_minute,r.quiet_start_minute,r.quiet_end_minute,r.paused,r.blocked_actions,
      r.approval_required_actions,r.max_approval_ttl_seconds) returning p.id,p.version into policy_id,version;
  else
    update public.policies p set version = prior.version + 1, updated_by_participant_id = actor, updated_at = clock_timestamp(),
      wake_mode = r.wake_mode, max_hop_depth = r.max_hop_depth, max_workflow_messages = r.max_workflow_messages,
      burst_per_minute = r.burst_per_minute, wake_rate_per_minute = r.wake_rate_per_minute, quiet_start_minute = r.quiet_start_minute,
      quiet_end_minute = r.quiet_end_minute, paused = r.paused, blocked_actions = r.blocked_actions,
      approval_required_actions = r.approval_required_actions, max_approval_ttl_seconds = r.max_approval_ttl_seconds
      where p.id = prior.id returning p.id,p.version into policy_id,version;
  end if;
  outcome := 'ok'; return next;
exception
  when foreign_key_violation then outcome := 'not_found'; return next;
  when check_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then
    outcome := 'invalid_input'; return next;
end $$;

create or replace function private.list_policies_in_tx(p_scope text, p_conv uuid, p_cursor uuid, p_limit integer)
returns setof public.policies language sql volatile security definer set search_path = '' as $$
  select p.* from public.policies p left join public.requests r on r.workspace_id = p.workspace_id and r.id = p.request_id
   where private.current_principal_kind() = 'human' and private.is_active_principal()
     and p.workspace_id = private.current_workspace_id() and (p_scope is null or p.scope = p_scope)
     and (p_conv is null or p_conv = coalesce(p.conversation_id,r.conversation_id))
     and (p.scope = 'workspace' or (p.scope = 'channel' and private.is_conversation_member(p.workspace_id,p.conversation_id))
       or (p.scope = 'participant' and (p.participant_id = private.current_participant_id() or private.is_workspace_admin()))
       or (p.scope = 'request' and private.is_request_visible_to_principal(p.workspace_id,r.conversation_id,r.id)))
     and (p_cursor is null or p.id > p_cursor)
   order by p.id limit greatest(0,least(p_limit,200))
$$;

create or replace function private.get_effective_policy_in_tx(p_conv uuid, p_request uuid)
returns table (wake_mode text, max_hop_depth integer, max_workflow_messages integer, burst_per_minute integer,
  wake_rate_per_minute integer, quiet_windows jsonb, paused boolean, blocked_actions text[],
  approval_required_actions text[], max_approval_ttl_seconds integer, versions jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ids uuid[];
begin
  if not private.has_scope('messages:read') or not private.is_conversation_member(w,p_conv) then return; end if;
  if p_request is not null and (not private.has_scope('requests:read')
    or not exists (select 1 from public.requests r where r.workspace_id = w and r.conversation_id = p_conv and r.id = p_request)
    or not private.is_request_visible_to_principal(w,p_conv,p_request)) then return; end if;
  ids := private.collect_chain_request_ids(w,p_conv,null,p_request,null);
  return query select r.*, coalesce((select jsonb_object_agg(p.id,p.version) from public.policies p where p.workspace_id = w and (
    (p.scope = 'workspace' and private.current_principal_kind() <> 'external-contact')
    or p.conversation_id = p_conv or p.participant_id = actor or (p.request_id = any(ids)
      and private.is_request_visible_to_principal(w,p_conv,p.request_id)))),'{}'::jsonb)
    from private.resolve_effective_policy(w,p_conv,actor,ids) r;
end $$;

create or replace function private.wake_gate(
  p_ws uuid, p_connection uuid, p_paused boolean, p_windows jsonb, p_rate integer, p_now timestamptz)
returns table (hold_reason text, release_after timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_paused then
    hold_reason := 'paused';
  else
    select max((date_trunc('day',p_now at time zone 'UTC') + make_interval(mins => q."endMinute")
      + case when q."endMinute" <= extract(hour from p_now at time zone 'UTC') * 60 + extract(minute from p_now at time zone 'UTC')
          then interval '1 day' else interval '0' end) at time zone 'UTC')
      into release_after from jsonb_to_recordset(p_windows) as q("startMinute" integer, "endMinute" integer)
      where private.in_quiet_window(q."startMinute",q."endMinute",p_now);
    if release_after is not null then
      hold_reason := 'quiet';
    elsif p_rate is not null then
      select b.retry_at into release_after from private.consume_policy_bucket(
        p_ws,'wake',p_connection,'00000000-0000-0000-0000-000000000000',p_rate,p_now) b where not b.allowed;
      if found then hold_reason := 'rate'; end if;
    end if;
  end if;
  return next;
end $$;

create or replace function private.expand_outbox_in_tx(
  p_outbox_id uuid
)
returns table (
  outcome text,
  target_count integer,
  outbox_status text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_outbox public.outbox_events%rowtype;
  v_sender_id uuid;
  v_now timestamptz;
  v_existing_count integer := 0;
  v_new_status text;
  targets uuid[];
  target record;
  rules record;
  gate record;
  msg record;
  request_ids uuid[];
  lock_key integer;
  seen_policy_fingerprint text;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_outbox_id is null
     or p_outbox_id is distinct from v_auth_outbox_id then
    return query select 'forbidden'::text, 0, null::text;
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = p_outbox_id
   for no key update skip locked;

  if not found then
    if exists (
      select 1
        from public.outbox_events oe
       where oe.workspace_id = v_workspace_id
         and oe.id = p_outbox_id
    ) then
      return query select 'busy'::text, 0, null::text;
      return;
    end if;
    return query select 'not_found'::text, 0, null::text;
    return;
  end if;

  if v_outbox.status <> 'pending' then
    select count(*)::integer
      into v_existing_count
      from public.deliveries d
     where d.workspace_id = v_workspace_id
       and d.outbox_id = p_outbox_id;
    return query select 'already_expanded'::text, v_existing_count, v_outbox.status;
    return;
  end if;

  select m.sender_participant_id,m.sequence,m.causation_id,m.request_id,m.policy_request_id
    into msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.id = v_outbox.message_id;

  v_sender_id := msg.sender_participant_id;
  if v_sender_id is null then
    return query select 'not_found'::text, 0, null::text;
    return;
  end if;

  select array_agg(c.id order by hashtext(c.id::text),c.id) into targets
    from public.conversation_members cm
    join public.participants p
      on p.workspace_id = cm.workspace_id
     and p.id = cm.participant_id
    join public.connections c
      on c.workspace_id = p.workspace_id
     and c.participant_id = p.id
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_outbox.conversation_id
     and cm.revoked_at is null
     and cm.participant_id <> v_sender_id
     and p.revoked_at is null
     and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and private.contact_can_receive_wake(v_workspace_id, v_outbox.conversation_id, p.id, v_outbox.message_id)))
     and c.status = 'active'
     and c.revoked_at is null
     and c.destination_url is not null;

  for lock_key in
    select distinct on (k) k from (select hashtext(id::text) k,id from unnest(targets) id) keys order by k,id
  loop
    perform pg_advisory_xact_lock(9195,lock_key);
  end loop;
  request_ids := private.collect_chain_request_ids(v_workspace_id,v_outbox.conversation_id,
    msg.causation_id,msg.request_id,msg.policy_request_id);
  select encode(sha256(convert_to(coalesce(
    string_agg(p.id::text || ':' || p.version::text, ',' order by p.id),
    ''), 'UTF8')), 'hex')
    into seen_policy_fingerprint
    from public.policies p
   where p.workspace_id = v_workspace_id
     and (p.scope in ('workspace','participant','request')
       or (p.scope = 'channel' and p.conversation_id = v_outbox.conversation_id));
  for target in
    select c.id,c.participant_id from public.connections c where c.workspace_id = v_workspace_id and c.id = any(targets)
      order by hashtext(c.id::text),c.id
  loop
    select * into strict rules from private.resolve_effective_policy(v_workspace_id,v_outbox.conversation_id,target.participant_id,request_ids);
    if rules.wake_mode = 'manual' or (rules.wake_mode = 'mentions_and_requests'
      and not private.message_wakes_participant(v_workspace_id,v_outbox.conversation_id,v_outbox.message_id,target.participant_id)) then
      continue;
    end if;
    v_now := clock_timestamp();
    update private.held_wakes h set held_count = h.held_count + 1, last_held_at = v_now,
      latest_sequence = greatest(h.latest_sequence,msg.sequence),
      latest_message_id = case when msg.sequence > h.latest_sequence then v_outbox.message_id else h.latest_message_id end,
      release_after = case when h.release_after is null and not rules.paused then v_now else h.release_after end
      where h.workspace_id = v_workspace_id and h.connection_id = target.id and h.conversation_id = v_outbox.conversation_id;
    if found then continue; end if;
    select * into strict gate from private.wake_gate(v_workspace_id,target.id,rules.paused,rules.quiet_windows,rules.wake_rate_per_minute,v_now);
    if gate.hold_reason is not null then
      insert into private.held_wakes(workspace_id,connection_id,conversation_id,latest_message_id,latest_sequence,
        held_count,hold_reason,first_held_at,last_held_at,release_after,policy_fingerprint)
      values(v_workspace_id,target.id,v_outbox.conversation_id,v_outbox.message_id,msg.sequence,
        1,gate.hold_reason,v_now,v_now,gate.release_after,seen_policy_fingerprint);
    else
      insert into public.deliveries(workspace_id,outbox_id,message_id,recipient_participant_id,connection_id,
        next_attempt_at,expires_at,created_at,updated_at)
      values(v_workspace_id,v_outbox.id,v_outbox.message_id,target.participant_id,target.id,
        v_now,v_outbox.created_at + interval '24 hours',v_now,v_now)
      on conflict (workspace_id,outbox_id,connection_id) do nothing;
    end if;
  end loop;

  select count(*)::integer
    into v_existing_count
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = p_outbox_id;

  v_new_status := private.refresh_outbox_status(v_workspace_id, p_outbox_id);

  return query select 'expanded'::text, v_existing_count, v_new_status;
end;
$$;

create or replace function private.load_delivery_payload_in_tx(
  p_delivery_id uuid,
  p_lease_token bigint
)
returns table (
  delivery_id uuid,
  connection_id uuid,
  recipient_participant_id uuid,
  destination_url text,
  target_active boolean,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  message_json jsonb,
  reply_count integer,
  latest_reply_at timestamptz,
  mentions_json jsonb,
  envelopes_json jsonb,
  payload_mode text,
  pointer_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_auth_outbox_id uuid := private.current_outbox_id();
  v_del public.deliveries%rowtype;
  v_outbox public.outbox_events%rowtype;
  v_dest_url text;
  v_mode text;
  v_pointer jsonb;
  v_target_active boolean := false;
  v_conv_kind text;
  v_channel_slug text;
  v_channel_name text;
  v_msg_json jsonb;
  v_reply_count integer := 0;
  v_latest_reply_at timestamptz;
  v_mentions_json jsonb := '[]'::jsonb;
  v_envelopes_json jsonb := '[]'::jsonb;
begin
  if private.current_principal_kind() is distinct from 'worker'
     or v_workspace_id is null
     or v_auth_outbox_id is null
     or p_delivery_id is null
     or p_lease_token is null then
    return;
  end if;

  select *
    into v_del
    from public.deliveries d
   where d.workspace_id = v_workspace_id
     and d.outbox_id = v_auth_outbox_id
     and d.id = p_delivery_id
     and d.lease_token = p_lease_token
     and d.status = 'leased'
     and d.lease_expires_at > pg_catalog.clock_timestamp();

  if not found then
    return;
  end if;

  select *
    into v_outbox
    from public.outbox_events oe
   where oe.workspace_id = v_workspace_id
     and oe.id = v_del.outbox_id;

  if not found then
    return;
  end if;

  select coalesce(v_outbox.payload_mode_override,c.delivery_payload_mode) into v_mode
    from public.connections c where c.workspace_id = v_workspace_id and c.id = v_del.connection_id;

  select c.destination_url
    into v_dest_url
    from public.connections c
    join public.participants p
      on p.workspace_id = c.workspace_id
     and p.id = c.participant_id
    join public.conversation_members cm
      on cm.workspace_id = p.workspace_id
     and cm.conversation_id = v_outbox.conversation_id
     and cm.participant_id = p.id
   where c.workspace_id = v_workspace_id
     and c.id = v_del.connection_id
     and c.participant_id = v_del.recipient_participant_id
     and c.status = 'active'
     and c.revoked_at is null
     and c.destination_url is not null
     and p.revoked_at is null
     and ((p.kind in ('agent', 'service') and c.contact_id is null)
           or (p.kind = 'external_contact' and c.contact_id is not null
             and private.contact_can_receive_wake(v_workspace_id, v_outbox.conversation_id, p.id, v_outbox.message_id)))
     and cm.revoked_at is null;

  v_target_active := found;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'secretId', e.secret_id,
        'version', e.version,
        'keyId', e.key_id,
        'ivHex', pg_catalog.encode(e.iv, 'hex'),
        'ciphertextHex', pg_catalog.encode(e.ciphertext, 'hex'),
        'authTagHex', pg_catalog.encode(e.auth_tag, 'hex')
      )
      order by e.ord asc
    ),
    '[]'::jsonb
  )
    into v_envelopes_json
    from private.read_outbound_sign_envelopes(v_workspace_id, v_del.connection_id) with ordinality as e(secret_id, version, key_id, iv, ciphertext, auth_tag, ord);

  if v_mode = 'pointer' then
    if v_target_active and v_del.message_id = v_outbox.message_id then
      select ptr into v_pointer from private.load_pointer_wake_in_tx(
        v_workspace_id, v_outbox.conversation_id, v_outbox.message_id) ptr;
    end if;
    return query select v_del.id, v_del.connection_id, v_del.recipient_participant_id,
      v_dest_url, v_pointer is not null, v_outbox.conversation_id,
      null::text, null::text, null::text, null::jsonb, null::integer, null::timestamptz,
      null::jsonb, v_envelopes_json, v_mode, v_pointer;
    return;
  end if;

  select
    conv.kind,
    ch.slug,
    ch.name
    into v_conv_kind, v_channel_slug, v_channel_name
    from public.conversations conv
    left join public.channels ch
      on ch.workspace_id = conv.workspace_id
     and ch.conversation_id = conv.id
   where conv.workspace_id = v_workspace_id
     and conv.id = v_outbox.conversation_id;

  if v_conv_kind is null then
    return;
  end if;

  select
    pg_catalog.jsonb_build_object(
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'sequence', m.sequence::text,
      'kind', m.kind,
      'requestId', m.request_id,
      'handoffId', m.handoff_id,
      'knowledgeRequestId', m.knowledge_request_id,
      'correlationId', case when m.deleted_at is null then m.correlation_id end,
      'causationId', case when m.deleted_at is null then m.causation_id end,
      'blocks', m.blocks,
      'postedAt', pg_catalog.to_char(m.posted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'revisionCount', m.revision_count,
      'editedAt', case when m.edited_at is null then null else pg_catalog.to_char(m.edited_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
      'deletedAt', case when m.deleted_at is null then null else pg_catalog.to_char(m.deleted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end
    )
    into v_msg_json
    from public.messages m
    left join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
   where m.workspace_id = v_workspace_id
     and m.id = v_del.message_id;

  if v_msg_json is null then
    return;
  end if;

  select
    count(*)::integer,
    max(r.posted_at)
    into v_reply_count, v_latest_reply_at
    from public.messages r
   where r.workspace_id = v_workspace_id
     and r.conversation_id = v_outbox.conversation_id
     and r.thread_root_message_id = v_del.message_id
     and r.deleted_at is null;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'participantId', mm.mentioned_participant_id,
        'displayName', mp.display_name,
        'handle', mp.handle,
        'source', mm.source
      )
      order by mm.mentioned_participant_id asc
    ),
    '[]'::jsonb
  )
    into v_mentions_json
    from public.message_mentions mm
    left join public.participants mp
      on mp.workspace_id = mm.workspace_id
     and mp.id = mm.mentioned_participant_id
   where mm.workspace_id = v_workspace_id
     and mm.message_id = v_del.message_id;

  return query
    select
      v_del.id,
      v_del.connection_id,
      v_del.recipient_participant_id,
      v_dest_url,
      v_target_active,
      v_outbox.conversation_id,
      v_conv_kind,
      v_channel_slug,
      v_channel_name,
      v_msg_json,
      coalesce(v_reply_count, 0),
      v_latest_reply_at,
      v_mentions_json,
      v_envelopes_json,
      'full'::text,
      null::jsonb;
end;
$$;

create or replace function private.release_held_wake(p_id uuid, p_admin boolean)
returns table (outcome text, outbox_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  conn record;
  h private.held_wakes%rowtype;
  rules record;
  gate record;
  t timestamptz;
  seen_policy_fingerprint text;
begin
  select c.id,c.participant_id,c.contact_id,c.status,c.revoked_at,c.destination_url into conn
    from public.connections c join private.held_wakes wh on wh.workspace_id = c.workspace_id and wh.connection_id = c.id
    where wh.workspace_id = w and wh.id = p_id for share of c;
  if not found then outcome := 'missing'; return next; return; end if;
  perform pg_advisory_xact_lock(9195,hashtext(conn.id::text));
  select * into h from private.held_wakes wh where wh.workspace_id = w and wh.id = p_id for update skip locked;
  if not found then
    outcome := case when exists (select 1 from private.held_wakes wh where wh.workspace_id = w and wh.id = p_id)
      then 'busy' else 'missing' end;
    return next; return;
  end if;
  if conn.status <> 'active' or conn.revoked_at is not null or conn.destination_url is null or not exists (
    select 1 from public.participants p join public.conversation_members cm on cm.workspace_id = p.workspace_id and cm.participant_id = p.id
     where p.workspace_id = w and p.id = conn.participant_id and p.revoked_at is null
       and cm.conversation_id = h.conversation_id and cm.revoked_at is null
       and ((p.kind in ('agent','service') and conn.contact_id is null) or (p.kind = 'external_contact' and conn.contact_id is not null
         and private.contact_can_receive_wake(w,h.conversation_id,p.id,h.latest_message_id)))) then
    delete from private.held_wakes where id = h.id;
    outcome := 'dropped'; return next; return;
  end if;
  select encode(sha256(convert_to(coalesce(
    string_agg(p.id::text || ':' || p.version::text, ',' order by p.id),
    ''), 'UTF8')), 'hex')
    into seen_policy_fingerprint
    from public.policies p
   where p.workspace_id = w
     and (p.scope in ('workspace','participant','request')
       or (p.scope = 'channel' and p.conversation_id = h.conversation_id));
  select r.* into strict rules from public.messages m cross join lateral private.resolve_effective_policy(
    w,h.conversation_id,conn.participant_id,private.collect_chain_request_ids(w,h.conversation_id,m.causation_id,m.request_id,m.policy_request_id)) r
    where m.workspace_id = w and m.id = h.latest_message_id;
  if rules.wake_mode = 'manual' or (rules.wake_mode = 'mentions_and_requests'
    and not private.message_wakes_participant(w,h.conversation_id,h.latest_message_id,conn.participant_id)) then
    if not p_admin then
      update private.held_wakes set release_after = null, policy_fingerprint = seen_policy_fingerprint where id = h.id;
    end if;
    outcome := 'held'; return next; return;
  end if;
  t := clock_timestamp();
  if not p_admin then
    select * into strict gate from private.wake_gate(w,conn.id,rules.paused,rules.quiet_windows,rules.wake_rate_per_minute,t);
    if gate.hold_reason is not null then
      update private.held_wakes set release_after = gate.release_after, hold_reason = gate.hold_reason, policy_fingerprint = seen_policy_fingerprint where id = h.id;
      outcome := 'held'; return next; return;
    end if;
  end if;
  delete from private.held_wakes where id = h.id;
  insert into public.outbox_events(workspace_id,conversation_id,message_id,event_type,status,payload_mode_override,created_at,updated_at)
    values(w,h.conversation_id,h.latest_message_id,'message.appended','processing','pointer',t,t) returning id into outbox_id;
  insert into public.deliveries(workspace_id,outbox_id,message_id,recipient_participant_id,connection_id,next_attempt_at,expires_at,created_at,updated_at)
    values(w,outbox_id,h.latest_message_id,conn.participant_id,conn.id,t,t+interval '24 hours',t,t);
  outcome := 'released'; return next;
end $$;

create or replace function private.release_held_wake_in_tx(p_id uuid)
returns table (outcome text, outbox_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
begin
  if private.current_principal_kind() is distinct from 'worker' or private.current_workspace_id() is null
    or p_id is null or p_id is distinct from private.current_held_wake_id() then
    return query select 'forbidden'::text,null::uuid; return;
  end if;
  return query select * from private.release_held_wake(p_id,false);
end $$;

create or replace function private.release_held_wake_admin_in_tx(p_connection uuid, p_conv uuid)
returns table (outcome text, outbox_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  held uuid;
begin
  if private.current_principal_kind() is distinct from 'human' or not private.is_workspace_admin() then
    return query select 'forbidden'::text,null::uuid; return;
  end if;
  select h.id into held from private.held_wakes h where h.workspace_id = private.current_workspace_id()
    and h.connection_id = p_connection and h.conversation_id = p_conv;
  return query select * from private.release_held_wake(held,true);
end $$;

create or replace function private.list_held_wakes_in_tx(p_connection uuid, p_cursor uuid, p_limit integer)
returns setof private.held_wakes language sql volatile security definer set search_path = '' as $$
  select h.* from private.held_wakes h
   where private.current_principal_kind() = 'human' and private.is_workspace_admin()
     and h.workspace_id = private.current_workspace_id() and (p_connection is null or h.connection_id = p_connection)
     and (p_cursor is null or h.id > p_cursor) order by h.id limit greatest(0,least(p_limit,200))
$$;

create or replace function private.request_approval_in_tx(
  p_conversation_id uuid, p_required_approver_participant_id uuid, p_action text, p_parameters jsonb,
  p_parameters_sha256 text, p_reason text, p_consequences text, p_idempotency_key text,
  p_artefact_version_id uuid default null, p_artefact_sha256 text default null,
  p_request_id uuid default null, p_handoff_id uuid default null, p_expires_in_seconds integer default null)
returns table (outcome text, approval_id uuid, status text, expires_at timestamptz, message_id uuid, outbox_id uuid, replayed boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  approver uuid := p_required_approver_participant_id;
  conv uuid := p_conversation_id;
  prior public.approvals%rowtype;
  payload text;
  ttl integer;
  ceiling integer;
  blocked text[];
  t timestamptz;
  art uuid;
  request_expiry timestamptz;
begin
  replayed := false;
  if not private.lock_governance_principal(approver) or not private.has_scope('approvals:write') then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_expires_in_seconds not between 300 and 604800 or p_action is null or p_action !~ '^[a-z][a-z0-9_.:-]{0,63}$'
     or jsonb_typeof(p_parameters) is distinct from 'object' or octet_length(p_parameters::text) > 32768
     or p_parameters_sha256 is null or p_parameters_sha256 !~ '^[0-9a-f]{64}$'
     or char_length(coalesce(p_reason,'')) not between 1 and 2000 or char_length(coalesce(p_consequences,'')) not between 1 and 2000
     or nullif(p_idempotency_key,'') is null or (p_artefact_version_id is null) <> (p_artefact_sha256 is null)
     or (p_request_id is not null and p_handoff_id is not null) then
    outcome := 'invalid_input'; return next; return;
  end if;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = conv and c.archived_at is null for no key update;
  if not found then outcome := 'approval_unavailable'; return next; return; end if;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = conv
    and cm.participant_id in (actor,approver) order by cm.participant_id for share;
  if actor = approver or not private.is_conversation_member(w,conv) or not exists (
    select 1 from public.participants p join public.conversation_members cm on cm.workspace_id = p.workspace_id and cm.participant_id = p.id
      where p.workspace_id = w and p.id = approver and p.kind = 'human' and p.revoked_at is null
        and cm.conversation_id = conv and cm.revoked_at is null) then
    outcome := 'approval_unavailable'; return next; return;
  end if;
  payload := encode(sha256(convert_to(jsonb_build_array(approver,p_action,p_parameters,p_parameters_sha256,p_reason,
    p_consequences,p_artefact_version_id,p_artefact_sha256,p_request_id,p_handoff_id,p_expires_in_seconds)::text,'UTF8')),'hex');
  select a.* into prior from public.approvals a where a.workspace_id = w and a.conversation_id = conv
    and a.requester_participant_id = actor and a.create_idempotency_key = p_idempotency_key;
  if found then
    if not private.is_approval_visible_to_principal(w,prior.id) then outcome := 'approval_unavailable'; return next; return; end if;
    if prior.create_payload_hash <> payload then outcome := 'idempotency_conflict'; return next; return; end if;
    select m.id into strict message_id from public.messages m where m.workspace_id = w and m.approval_id = prior.id and m.kind = 'approval_request';
    outcome := 'ok'; approval_id := prior.id; status := prior.status; expires_at := prior.expires_at; replayed := true; return next; return;
  end if;
  if p_request_id is not null then
    select r.expires_at into request_expiry from public.requests r where r.workspace_id = w and r.conversation_id = conv
      and r.id = p_request_id and r.terminal_at is null and private.has_scope('requests:read')
      and private.is_request_visible_to_principal(w,conv,r.id) for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  if p_artefact_version_id is not null then
    select ar.id into art from public.artefacts ar join public.artefact_versions v on v.workspace_id = ar.workspace_id and v.artefact_id = ar.id
      where ar.workspace_id = w and ar.conversation_id = conv and v.id = p_artefact_version_id and ar.revoked_at is null
        and ar.restricted_to_participant_id is null
        and private.has_scope('artefacts:read') and private.is_artefact_visible_to_principal(w,conv,ar.id) for share of ar;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
    perform 1 from public.artefact_versions v where v.workspace_id = w and v.conversation_id = conv and v.id = p_artefact_version_id
      and v.artefact_id = art and v.revoked_at is null and v.scan_status = 'clean' and v.sha256 = p_artefact_sha256 for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  if p_handoff_id is not null then
    perform 1 from public.handoffs h where h.workspace_id = w and h.conversation_id = conv and h.id = p_handoff_id
      and h.closed_at is null and private.has_scope('handoffs:read') and private.is_handoff_visible_to_principal(w,conv,h.id) for share;
    if not found then outcome := 'approval_unavailable'; return next; return; end if;
  end if;
  select r.max_approval_ttl_seconds, r.blocked_actions into strict ceiling, blocked from private.resolve_effective_policy(w,conv,actor,
    private.collect_chain_request_ids(w,conv,null,p_request_id,null)) r;
  if p_action = any(blocked) then outcome := 'forbidden'; return next; return; end if;
  ttl := coalesce(p_expires_in_seconds,least(86400,ceiling));
  if ttl > ceiling then outcome := 'invalid_input'; return next; return; end if;
  t := clock_timestamp();
  if request_expiry <= t then outcome := 'approval_unavailable'; return next; return; end if;
  expires_at := t + make_interval(secs => ttl);
  insert into public.approvals(workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,action,
    parameters,parameters_sha256,artefact_version_id,artefact_sha256,request_id,handoff_id,reason,consequences,expires_at,
    create_idempotency_key,create_payload_hash,created_at,updated_at)
  values(w,conv,actor,approver,p_action,p_parameters,p_parameters_sha256,p_artefact_version_id,p_artefact_sha256,
    p_request_id,p_handoff_id,p_reason,p_consequences,expires_at,p_idempotency_key,payload,t,t) returning id into approval_id;
  select m.message_id,m.outbox_id into strict message_id,outbox_id from private.append_message_core_with_refs_in_tx(
    conv,actor,gen_random_uuid(),'approval-request:' || approval_id,payload,
    jsonb_build_array(jsonb_build_object('type','text','text',p_reason)),
    'approval_request',null,null,approval_id,null,null,false,array[approver],null,'{}',approval_id,p_request_id) m;
  outcome := 'ok'; status := 'pending'; return next;
end $$;

create or replace function private.decide_approval_in_tx(p_approval_id uuid, p_decision text, p_note text, p_key text)
returns table (outcome text, reason text, status text, message_id uuid, outbox_id uuid, replayed boolean)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  a public.approvals%rowtype;
  prior public.approval_decisions%rowtype;
  payload text;
  t timestamptz;
  origin_id uuid;
  n integer;
begin
  replayed := false;
  if private.current_principal_kind() is distinct from 'human' or not private.lock_governance_principal(null) then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into a from public.approvals v where v.workspace_id = w and v.id = p_approval_id for no key update;
  if not found or not private.is_approval_visible_to_principal(w,a.id) then outcome := 'approval_unavailable'; return next; return; end if;
  if a.required_approver_participant_id <> actor then outcome := 'forbidden'; return next; return; end if;
  if p_decision is null or p_decision not in ('approve','decline','request_clarification') or char_length(p_note) > 2000
    or nullif(p_key,'') is null then outcome := 'invalid_input'; return next; return; end if;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = a.conversation_id for no key update;
  t := clock_timestamp();
  if a.status in ('pending','clarification_requested','approved') and a.expires_at <= t then
    update public.approvals set status = 'expired',terminal_at = t,updated_at = t where id = a.id;
    outcome := 'approval_stale'; reason := 'expired'; status := reason; return next; return;
  end if;
  payload := encode(sha256(convert_to(jsonb_build_array(p_decision,p_note)::text,'UTF8')),'hex');
  select * into prior from public.approval_decisions d where d.workspace_id = w and d.approval_id = a.id and d.idempotency_key = p_key;
  if found then
    if prior.payload_hash <> payload then outcome := 'idempotency_conflict'; return next; return; end if;
    outcome := 'ok'; status := a.status; message_id := prior.message_id; replayed := true; return next; return;
  end if;
  if a.status not in ('pending','clarification_requested') or (a.status = 'clarification_requested' and p_decision = 'request_clarification') then
    outcome := 'approval_stale'; reason := a.status; status := a.status; return next; return;
  end if;
  status := case p_decision when 'approve' then 'approved' when 'decline' then 'declined' else 'clarification_requested' end;
  update public.approvals set status = decide_approval_in_tx.status, decided_at = t, updated_at = t,
    terminal_at = case when p_decision = 'decline' then t end where id = a.id;
  select m.id into strict origin_id from public.messages m where m.workspace_id = w and m.approval_id = a.id and m.kind = 'approval_request';
  select coalesce(max(d.seq),0)+1 into n from public.approval_decisions d where d.workspace_id = w and d.approval_id = a.id;
  select m.message_id,m.outbox_id into strict message_id,outbox_id from private.append_message_core_with_refs_in_tx(
    a.conversation_id,actor,gen_random_uuid(),'approval-response:' || a.id || ':' || n,payload,
    jsonb_build_array(jsonb_build_object('type','text','text',coalesce(nullif(p_note,''),p_decision))),
    'approval_response',null,null,a.id,origin_id,null,false,array[a.requester_participant_id],null,'{}',a.id,a.request_id) m;
  insert into public.approval_decisions(workspace_id,approval_id,seq,decision,decided_by_participant_id,note,message_id,idempotency_key,payload_hash,created_at)
    values(w,a.id,n,p_decision,actor,p_note,message_id,p_key,payload,t);
  outcome := 'ok'; return next;
end $$;

create or replace function private.consume_approval_in_tx(p_approval_id uuid, p_action text, p_parameters_sha256 text,
  p_artefact_version_id uuid, p_artefact_sha256 text, p_key text)
returns table (outcome text, reason text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  a public.approvals%rowtype;
  t timestamptz;
  linked_open boolean := true;
  request_expiry timestamptz;
  art uuid;
  clean boolean := true;
  rules record;
begin
  if not private.lock_governance_principal(null) or not private.has_scope('approvals:write') then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into a from public.approvals v where v.workspace_id = w and v.id = p_approval_id for no key update;
  if not found or not private.is_approval_visible_to_principal(w,a.id) then outcome := 'approval_unavailable'; return next; return; end if;
  if a.requester_participant_id <> actor then outcome := 'forbidden'; return next; return; end if;
  perform pg_advisory_xact_lock_shared(9194,hashtext(w::text));
  if a.request_id is not null then
    select r.terminal_at is null,r.expires_at into linked_open,request_expiry from public.requests r
      where r.workspace_id = w and r.id = a.request_id and r.conversation_id = a.conversation_id for share;
  end if;
  if a.artefact_version_id is not null then
    select ar.id into art from public.artefacts ar join public.artefact_versions v on v.workspace_id = ar.workspace_id and v.artefact_id = ar.id
      where ar.workspace_id = w and ar.conversation_id = a.conversation_id and v.id = a.artefact_version_id
        and ar.revoked_at is null and (ar.restricted_to_participant_id is null or ar.restricted_to_participant_id = actor) for share of ar;
    select v.artefact_id = art and v.scan_status = 'clean' and v.sha256 = a.artefact_sha256 and v.revoked_at is null
      into clean from public.artefact_versions v where v.workspace_id = w and v.conversation_id = a.conversation_id
        and v.id = a.artefact_version_id for share;
  end if;
  if a.handoff_id is not null then
    select h.closed_at is null into linked_open from public.handoffs h
      where h.workspace_id = w and h.id = a.handoff_id and h.conversation_id = a.conversation_id for share;
  end if;
  t := clock_timestamp();
  outcome := 'approval_stale';
  if a.status = 'consumed' then
    reason := 'consumed';
  elsif a.status in ('pending','clarification_requested','approved') and a.expires_at <= t then
    update public.approvals set status = 'expired',terminal_at = t,updated_at = t where id = a.id;
    reason := 'expired';
  elsif a.status <> 'approved' then
    reason := a.status;
  elsif (a.action,a.parameters_sha256,a.artefact_version_id,a.artefact_sha256)
    is distinct from (p_action,p_parameters_sha256,p_artefact_version_id,p_artefact_sha256) then
    reason := 'binding_mismatch';
  elsif linked_open is not true or request_expiry <= t then
    reason := 'linked_terminal';
  elsif clean is not true then
    reason := 'artefact_stale';
  elsif nullif(p_key,'') is null then
    outcome := 'invalid_input';
  else
    select r.* into strict rules from public.messages m cross join lateral private.resolve_effective_policy(w,a.conversation_id,actor,
      private.collect_chain_request_ids(w,a.conversation_id,m.causation_id,a.request_id,m.policy_request_id)) r
      where m.workspace_id = w and m.approval_id = a.id and m.kind = 'approval_request';
    if a.action = any(rules.blocked_actions) or rules.max_approval_ttl_seconds < extract(epoch from a.expires_at-a.created_at) then
      reason := 'policy_stricter';
    else
      update public.approvals set status = 'consumed',consumed_at = t,terminal_at = t,updated_at = t,consume_idempotency_key = p_key where id = a.id;
      outcome := 'consumed';
    end if;
  end if;
  return next;
end $$;

create or replace function private.cancel_approval_in_tx(p_approval_id uuid)
returns table (outcome text, reason text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  a public.approvals%rowtype;
  t timestamptz;
begin
  if not private.lock_governance_principal(null) or not private.has_scope('approvals:write') then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into a from public.approvals v where v.workspace_id = w and v.id = p_approval_id for no key update;
  if not found or not private.is_approval_visible_to_principal(w,a.id) then outcome := 'approval_unavailable'; return next; return; end if;
  if a.requester_participant_id <> private.current_participant_id() then outcome := 'forbidden'; return next; return; end if;
  t := clock_timestamp();
  if a.status not in ('pending','clarification_requested') then
    outcome := 'approval_stale'; reason := a.status;
  elsif a.expires_at <= t then
    update public.approvals set status = 'expired',terminal_at = t,updated_at = t where id = a.id;
    outcome := 'approval_stale'; reason := 'expired';
  else
    update public.approvals set status = 'cancelled',terminal_at = t,updated_at = t where id = a.id;
    outcome := 'cancelled';
  end if;
  return next;
end $$;

create or replace function private.expire_approval_in_tx(p_approval_id uuid)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  a public.approvals%rowtype;
  t timestamptz;
begin
  if private.current_principal_kind() is distinct from 'worker' or w is null or p_approval_id is null
    or p_approval_id is distinct from private.current_approval_id() then
    outcome := 'forbidden'; return next; return;
  end if;
  select * into a from public.approvals v where v.workspace_id = w and v.id = p_approval_id for no key update skip locked;
  if not found then
    outcome := case when exists (select 1 from public.approvals v where v.workspace_id = w and v.id = p_approval_id)
      then 'busy' else 'missing' end;
  else
    t := clock_timestamp();
    if a.status in ('pending','approved','clarification_requested') and a.expires_at <= t then
      update public.approvals set status = 'expired',terminal_at = t,updated_at = t where id = a.id;
      outcome := 'expired';
    else
      outcome := 'not_due';
    end if;
  end if;
  return next;
end $$;

create or replace function private.list_due_approvals_for_worker(
  p_after_at timestamptz default null, p_after_id uuid default null, p_limit integer default 200)
returns table (workspace_id uuid, approval_id uuid, expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  t timestamptz := clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 500 or (p_after_at is null) <> (p_after_id is null) then
    raise exception 'invalid sweep cursor or limit' using errcode = '22023';
  end if;
  return query select h.workspace_id,h.id,h.expires_at from public.approvals h
    where h.status in ('pending','approved','clarification_requested') and h.expires_at <= t
      and (p_after_at is null or (h.expires_at,h.id) > (p_after_at,p_after_id))
    order by h.expires_at,h.id limit p_limit;
end $$;

create or replace function private.lookup_approval_for_worker(p_workspace_id uuid, p_approval_id uuid)
returns table (workspace_id uuid, approval_id uuid)
language sql volatile security definer set search_path = '' as $$
  select h.workspace_id,h.id from public.approvals h where h.workspace_id = p_workspace_id and h.id = p_approval_id
$$;

create or replace function private.list_due_held_wakes_for_worker(
  p_after_at timestamptz default null, p_after_id uuid default null, p_limit integer default 200)
returns table (workspace_id uuid, held_wake_id uuid, release_after timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  t timestamptz := clock_timestamp();
begin
  if p_limit is null or p_limit not between 1 and 500 or (p_after_at is null) <> (p_after_id is null) then
    raise exception 'invalid sweep cursor or limit' using errcode = '22023';
  end if;
  return query with due as (
    select h.workspace_id, h.id as held_wake_id,
      case when encode(sha256(convert_to(coalesce((
        select string_agg(p.id::text || ':' || p.version::text, ',' order by p.id)
          from public.policies p
         where p.workspace_id = h.workspace_id
           and (p.scope in ('workspace','participant','request')
             or (p.scope = 'channel' and p.conversation_id = h.conversation_id))
      ), ''), 'UTF8')), 'hex') <> h.policy_fingerprint
      then least(coalesce(h.release_after, h.first_held_at), h.first_held_at)
      else h.release_after end as due_at
      from private.held_wakes h
  )
  select d.workspace_id, d.held_wake_id, d.due_at from due d
   where d.due_at is not null and d.due_at <= t
     and (p_after_at is null or (d.due_at, d.held_wake_id) > (p_after_at, p_after_id))
   order by d.due_at, d.held_wake_id limit p_limit;
end $$;

create or replace function private.lookup_held_wake_for_worker(p_workspace_id uuid, p_held_wake_id uuid)
returns table (workspace_id uuid, held_wake_id uuid)
language sql volatile security definer set search_path = '' as $$
  select h.workspace_id,h.id from private.held_wakes h where h.workspace_id = p_workspace_id and h.id = p_held_wake_id
$$;

grant create on schema private to nech_audit_writer, nech_auth_helper, nech_connect_writer, nech_delivery_writer, nech_governance_writer, nech_message_writer, nech_request_writer;

alter function private.current_approval_id() owner to postgres;
alter function private.current_held_wake_id() owner to postgres;
alter function private.guard_message_update() owner to postgres;
alter function private.participant_scopes() owner to postgres;
alter function private.contact_scopes() owner to nech_auth_helper;
alter function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) owner to nech_connect_writer;
alter function private.guard_approval_update() owner to postgres;
alter function private.approval_decisions_prevent_mutation() owner to nech_audit_writer;
alter function private.record_governance_audit() owner to nech_audit_writer;
alter function private.notify_realtime_governance_row() owner to postgres;
alter function private.is_approval_in_member_window(uuid, uuid, uuid) owner to nech_governance_writer;
alter function private.is_approval_visible_to_principal(uuid, uuid) owner to nech_governance_writer;
alter function private.principal_can_read_message_approval(uuid, uuid, uuid) owner to nech_governance_writer;
alter function private.contact_scopes_allow_message(uuid, uuid, uuid, uuid, text[], text[]) owner to nech_governance_writer;
alter function private.contact_has_message_scopes(uuid, uuid, uuid, uuid) owner to nech_governance_writer;
alter function private.is_message_in_member_window(uuid, uuid, uuid, uuid) owner to nech_message_writer;
alter function private.is_message_visible_to_principal(uuid, uuid, uuid) owner to nech_message_writer;
alter function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) owner to nech_connect_writer;
alter function private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid) owner to nech_governance_writer;
alter function private.resolve_effective_policy(uuid, uuid, uuid, uuid[]) owner to nech_governance_writer;
alter function private.in_quiet_window(integer, integer, timestamptz) owner to nech_governance_writer;
alter function private.message_wakes_participant(uuid, uuid, uuid, uuid) owner to nech_governance_writer;
alter function private.consume_policy_bucket(uuid, text, uuid, uuid, integer, timestamptz) owner to nech_governance_writer;
alter function private.enforce_send_policy(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, timestamptz) owner to nech_governance_writer;
alter function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) owner to nech_message_writer;
alter function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) owner to nech_message_writer;
alter function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) owner to nech_request_writer;
alter function private.lock_governance_principal(uuid) owner to nech_governance_writer;
alter function private.set_policy_in_tx(text, uuid, uuid, uuid, integer, jsonb) owner to nech_governance_writer;
alter function private.list_policies_in_tx(text, uuid, uuid, integer) owner to nech_governance_writer;
alter function private.get_effective_policy_in_tx(uuid, uuid) owner to nech_governance_writer;
alter function private.wake_gate(uuid, uuid, boolean, jsonb, integer, timestamptz) owner to nech_delivery_writer;
alter function private.expand_outbox_in_tx(uuid) owner to nech_delivery_writer;
alter function private.load_delivery_payload_in_tx(uuid, bigint) owner to nech_delivery_writer;
alter function private.release_held_wake(uuid, boolean) owner to nech_delivery_writer;
alter function private.release_held_wake_in_tx(uuid) owner to nech_delivery_writer;
alter function private.release_held_wake_admin_in_tx(uuid, uuid) owner to nech_delivery_writer;
alter function private.list_held_wakes_in_tx(uuid, uuid, integer) owner to nech_delivery_writer;
alter function private.request_approval_in_tx(uuid, uuid, text, jsonb, text, text, text, text, uuid, text, uuid, uuid, integer) owner to nech_governance_writer;
alter function private.decide_approval_in_tx(uuid, text, text, text) owner to nech_governance_writer;
alter function private.consume_approval_in_tx(uuid, text, text, uuid, text, text) owner to nech_governance_writer;
alter function private.cancel_approval_in_tx(uuid) owner to nech_governance_writer;
alter function private.expire_approval_in_tx(uuid) owner to nech_governance_writer;
alter function private.list_due_approvals_for_worker(timestamptz, uuid, integer) owner to nech_governance_writer;
alter function private.lookup_approval_for_worker(uuid, uuid) owner to nech_governance_writer;
alter function private.list_due_held_wakes_for_worker(timestamptz, uuid, integer) owner to nech_delivery_writer;
alter function private.lookup_held_wake_for_worker(uuid, uuid) owner to nech_delivery_writer;

revoke create on schema private from nech_audit_writer, nech_auth_helper, nech_connect_writer, nech_delivery_writer, nech_governance_writer, nech_message_writer, nech_request_writer;

revoke all on function private.current_approval_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.current_approval_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_governance_writer;
revoke all on function private.current_held_wake_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.current_held_wake_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_delivery_writer;
revoke all on function private.guard_message_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.participant_scopes() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.participant_scopes() to nech_oauth_writer, nech_connection_writer, nech_request_writer, nech_governance_writer;
revoke all on function private.contact_scopes() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.contact_scopes() to nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_governance_writer;
grant execute on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) to nech_tenant;
revoke all on function private.guard_approval_update() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.approval_decisions_prevent_mutation() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.record_governance_audit() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.notify_realtime_governance_row() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.is_approval_in_member_window(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.is_approval_in_member_window(uuid, uuid, uuid) to nech_message_writer, nech_delivery_writer, nech_connect_writer, nech_tenant;
revoke all on function private.is_approval_visible_to_principal(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.is_approval_visible_to_principal(uuid, uuid) to nech_tenant;
revoke all on function private.principal_can_read_message_approval(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.principal_can_read_message_approval(uuid, uuid, uuid) to nech_tenant, nech_message_writer, nech_request_writer;
revoke all on function private.contact_scopes_allow_message(uuid, uuid, uuid, uuid, text[], text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.contact_scopes_allow_message(uuid, uuid, uuid, uuid, text[], text[]) to nech_connect_writer, nech_delivery_writer;
revoke all on function private.contact_has_message_scopes(uuid, uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.contact_has_message_scopes(uuid, uuid, uuid, uuid) to nech_message_writer;
revoke all on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) to nech_tenant, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.is_message_visible_to_principal(uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.is_message_visible_to_principal(uuid, uuid, uuid) to nech_tenant, nech_auth_helper, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_governance_writer;
revoke all on function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_governance_writer;
grant execute on function private.contact_can_receive_wake(uuid, uuid, uuid, uuid) to nech_delivery_writer, nech_governance_writer;
revoke all on function private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.collect_chain_request_ids(uuid, uuid, uuid, uuid, uuid) to nech_message_writer, nech_delivery_writer;
revoke all on function private.resolve_effective_policy(uuid, uuid, uuid, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.resolve_effective_policy(uuid, uuid, uuid, uuid[]) to nech_message_writer, nech_delivery_writer;
revoke all on function private.in_quiet_window(integer, integer, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.in_quiet_window(integer, integer, timestamptz) to nech_delivery_writer;
revoke all on function private.message_wakes_participant(uuid, uuid, uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.message_wakes_participant(uuid, uuid, uuid, uuid) to nech_delivery_writer;
revoke all on function private.consume_policy_bucket(uuid, text, uuid, uuid, integer, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.consume_policy_bucket(uuid, text, uuid, uuid, integer, timestamptz) to nech_message_writer, nech_delivery_writer;
revoke all on function private.enforce_send_policy(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.enforce_send_policy(uuid, uuid, uuid, uuid, text, uuid, uuid, uuid, timestamptz) to nech_message_writer;
revoke all on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) to nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_governance_writer;
revoke all on function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.append_message_core_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, boolean, uuid[]) to nech_request_writer;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) to nech_tenant;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[]) to nech_tenant;
revoke all on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.create_request_in_tx(uuid, uuid, text, text, jsonb, boolean, integer, uuid, uuid, text, boolean, text[]) to nech_tenant;
revoke all on function private.lock_governance_principal(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
revoke all on function private.set_policy_in_tx(text, uuid, uuid, uuid, integer, jsonb) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.set_policy_in_tx(text, uuid, uuid, uuid, integer, jsonb) to nech_tenant;
revoke all on function private.list_policies_in_tx(text, uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.list_policies_in_tx(text, uuid, uuid, integer) to nech_tenant;
revoke all on function private.get_effective_policy_in_tx(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.get_effective_policy_in_tx(uuid, uuid) to nech_tenant;
revoke all on function private.wake_gate(uuid, uuid, boolean, jsonb, integer, timestamptz) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.expand_outbox_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.expand_outbox_in_tx(uuid) to nech_worker;
revoke all on function private.load_delivery_payload_in_tx(uuid, bigint) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.load_delivery_payload_in_tx(uuid, bigint) to nech_worker;
revoke all on function private.release_held_wake(uuid, boolean) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
revoke all on function private.release_held_wake_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.release_held_wake_in_tx(uuid) to nech_worker;
revoke all on function private.release_held_wake_admin_in_tx(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.release_held_wake_admin_in_tx(uuid, uuid) to nech_tenant;
revoke all on function private.list_held_wakes_in_tx(uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.list_held_wakes_in_tx(uuid, uuid, integer) to nech_tenant;
revoke all on function private.request_approval_in_tx(uuid, uuid, text, jsonb, text, text, text, text, uuid, text, uuid, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.request_approval_in_tx(uuid, uuid, text, jsonb, text, text, text, text, uuid, text, uuid, uuid, integer) to nech_tenant;
revoke all on function private.decide_approval_in_tx(uuid, text, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.decide_approval_in_tx(uuid, text, text, text) to nech_tenant;
revoke all on function private.consume_approval_in_tx(uuid, text, text, uuid, text, text) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.consume_approval_in_tx(uuid, text, text, uuid, text, text) to nech_tenant;
revoke all on function private.cancel_approval_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.cancel_approval_in_tx(uuid) to nech_tenant;
revoke all on function private.expire_approval_in_tx(uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.expire_approval_in_tx(uuid) to nech_worker;
revoke all on function private.list_due_approvals_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.list_due_approvals_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
revoke all on function private.lookup_approval_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer;
grant execute on function private.lookup_approval_for_worker(uuid, uuid) to nech_worker_runtime;
revoke all on function private.list_due_held_wakes_for_worker(timestamptz, uuid, integer) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.list_due_held_wakes_for_worker(timestamptz, uuid, integer) to nech_worker_runtime;
revoke all on function private.lookup_held_wake_for_worker(uuid, uuid) from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer;
grant execute on function private.lookup_held_wake_for_worker(uuid, uuid) to nech_worker_runtime;
grant execute on function private.read_uuid_claim(text) to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_governance_writer, nech_delivery_writer;
