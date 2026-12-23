set lock_timeout = '5s';

create or replace function private.is_valid_sender_harness(
  p_value text
)
returns boolean
language plpgsql
immutable
security invoker
set search_path = ''
as $$
begin
  if p_value is null then
    return false;
  end if;

  if pg_catalog.char_length(p_value) < 1
     or pg_catalog.char_length(p_value) > 40 then
    return false;
  end if;

  if p_value <> pg_catalog.btrim(p_value, ' ')
     or pg_catalog.strpos(p_value, '  ') > 0 then
    return false;
  end if;

  if p_value ~ U&'[\0001-\001F\007F-\009F\00A0\061C\1680\2000-\200F\2028-\202E\202F\205F\2066-\2069\3000\FEFF]' then
    return false;
  end if;

  if pg_catalog.regexp_replace(
    p_value,
    U&'[ \00AD\034F\0600-\0605\06DD\070F\0890-\0891\08E2\115F\1160\17B4\17B5\180B-\180F\2060-\206F\2800\3164\FE00-\FE0F\FFA0\FFF0-\FFFB\+0110BD\+0110CD\+013430-\+01343F\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]+',
    '',
    'g'
  ) = '' then
    return false;
  end if;

  return true;
end;
$$;

alter table public.messages
  add column if not exists sender_harness text null;

alter table public.messages
  drop constraint if exists messages_sender_harness_check;
alter table public.messages
  add constraint messages_sender_harness_check
  check (
    sender_harness is null
    or (kind = 'message' and private.is_valid_sender_harness(sender_harness))
  ) not valid;

alter table public.messages
  drop constraint if exists messages_sender_harness_purged_check;
alter table public.messages
  add constraint messages_sender_harness_purged_check
  check (metadata_purged_at is null or sender_harness is null) not valid;

revoke select (sender_harness) on table public.messages from public, anon, authenticated, nech_tenant;
grant update (sender_harness) on table public.messages to nech_compliance_writer;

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
     or new.sender_harness is distinct from old.sender_harness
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

create or replace function private.purge_deleted_message_metadata_in_tx(p_workspace_id uuid, p_limit integer)
returns table (outcome text, purged_messages integer, purged_revisions integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_days integer;
  v_ids uuid[];
  v_msgs integer := 0;
  v_revs integer := 0;
begin
  select e.deleted_message_days into v_days from private.effective_retention(p_workspace_id) e;
  select pg_catalog.array_agg(q.id order by q.id) into v_ids
    from (
      select m.id
        from public.messages m
       where m.workspace_id = p_workspace_id
         and m.deleted_at is not null
         and m.metadata_purged_at is null
         and m.deleted_at <= pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => v_days)
       order by m.id
       limit least(greatest(coalesce(p_limit, 200), 1), 1000)
         for no key update skip locked
    ) q;
  if v_ids is null then
    return query select 'idle'::text, 0, 0;
    return;
  end if;
  perform private.begin_compliance_op('purge', p_workspace_id);
  delete from public.message_revisions r where r.workspace_id = p_workspace_id and r.message_id = any (v_ids);
  get diagnostics v_revs = row_count;
  update public.adapter_deliveries ad set frozen_email_body = null
   where ad.workspace_id = p_workspace_id and ad.message_id = any (v_ids) and ad.frozen_email_body is not null;
  update public.messages m
     set idempotency_key = 'purged:' || m.id::text,
         payload_hash = pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('purged:' || m.id::text, 'UTF8')), 'hex'),
         sender_harness = null,
         metadata_purged_at = pg_catalog.clock_timestamp()
   where m.workspace_id = p_workspace_id and m.id = any (v_ids);
  get diagnostics v_msgs = row_count;
  perform private.end_compliance_op('purge', p_workspace_id);
  perform private.record_compliance_audit(p_workspace_id, null, 'retention.messages_purged', 'workspace', p_workspace_id,
    pg_catalog.jsonb_build_object('message_count', v_msgs, 'revision_count', v_revs, 'retention_days', v_days));
  return query select 'purged'::text, v_msgs, v_revs;
end;
$$;

drop function if exists private.append_message_core_with_refs_in_tx(
  uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid
);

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
  p_policy_request_id uuid default null,
  p_sender_harness text default null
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

  if private.current_principal_kind() = 'external-contact' then
    if exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = p_sender_participant_id
         and cm.revoked_at is null
         and cm.history_mode = 'thread_only'
         and (p_thread_root_message_id is null
              or p_thread_root_message_id is distinct from cm.pinned_thread_root_id)
    ) then
      raise exception 'thread_only contact must reply in pinned thread' using errcode = '42501';
    end if;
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
    p_causation_id, p_correlation_id, coalesce(p_request_id, p_policy_request_id), clock_timestamp());

  insert into public.messages (
    id,
    workspace_id,
    conversation_id,
    sender_participant_id,
    sender_harness,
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
    p_sender_harness,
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
            and private.contact_has_message_scopes(v_workspace_id, p_conversation_id, p.id, p_message_id)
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

drop function if exists private.append_message_in_tx(
  uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid
);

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
  p_correlation_id uuid,
  p_sender_harness text default null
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
  v_caller_kind text;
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

  if p_sender_harness is not null then
    if v_principal_kind <> 'machine'
       or not private.is_valid_sender_harness(p_sender_harness) then
      return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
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

  select p.kind
    into v_caller_kind
    from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id = v_caller_id
     and p.revoked_at is null;

  if v_caller_kind is null then
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;

  if p_sender_harness is not null and v_caller_kind not in ('agent', 'service') then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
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

  if v_principal_kind = 'external-contact' then
    if exists (
      select 1
        from public.conversation_members cm
       where cm.workspace_id = v_workspace_id
         and cm.conversation_id = p_conversation_id
         and cm.participant_id = v_caller_id
         and cm.revoked_at is null
         and cm.history_mode = 'thread_only'
         and (p_thread_root_message_id is null
              or p_thread_root_message_id is distinct from cm.pinned_thread_root_id)
    ) then
      return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
      return;
    end if;
  end if;

  if p_causation_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = v_workspace_id and m.conversation_id = p_conversation_id
      and m.id = p_causation_id and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id)
      and (p_correlation_id is null or p_correlation_id = coalesce(m.correlation_id, m.id))
  ) then
    return query select 'invalid_causation_message'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, 0, false, null::uuid, false, '{}'::uuid[];
    return;
  end if;
  if p_correlation_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = v_workspace_id
      and ((p_causation_id is null and coalesce(m.workflow_key, m.correlation_id, m.id) = p_correlation_id)
        or (p_causation_id is not null and m.id = p_causation_id))
      and private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id)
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
      v_inline_only_mentions,
      null,
      null,
      p_sender_harness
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

create or replace function private.read_message_sender_harnesses_in_tx(
  p_workspace_id uuid,
  p_message_ids uuid[]
)
returns table (
  message_id uuid,
  sender_harness text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid := private.current_workspace_id();
begin
  if v_workspace_id is null
     or p_workspace_id is distinct from v_workspace_id
     or p_message_ids is null
     or coalesce(pg_catalog.array_length(p_message_ids, 1), 0) = 0
     or (private.current_principal_kind() is distinct from 'human'
         and private.current_principal_kind() is distinct from 'machine')
     or not private.is_active_principal()
     or not private.has_scope('messages:read') then
    return;
  end if;

  return query
    select m.id, m.sender_harness
      from public.messages m
     where m.workspace_id = v_workspace_id
       and m.id = any(p_message_ids)
       and m.deleted_at is null
       and m.sender_harness is not null
       and private.is_conversation_member(m.workspace_id, m.conversation_id)
       and (m.approval_id is null or private.principal_can_read_message_approval(m.workspace_id, m.conversation_id, m.id))
     order by m.id::text asc;
end;
$$;

create or replace function private.oversight_list_messages_in_tx(
  p_conversation_id uuid,
  p_before_sequence bigint default null,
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
  v_has_more boolean := false;
  v_next_before bigint := null;
  v_messages jsonb := '[]'::jsonb;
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

    with matched as (
      select
        m.*,
        sp.display_name as sender_display_name,
        sp.handle as sender_handle,
        sp.kind as sender_kind,
        spc.provider as sender_primary_provider
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        left join lateral (
          select c.provider
            from public.connections c
           where sp.kind in ('agent', 'service')
             and c.workspace_id = m.workspace_id
             and c.participant_id = m.sender_participant_id
             and c.status = 'active'
             and c.revoked_at is null
           order by c.created_at desc, c.id desc
           limit 1
        ) spc on true
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and (m.thread_root_message_id is null or m.broadcast_to_channel)
         and (p_before_sequence is null or m.sequence < p_before_sequence)
       order by m.sequence desc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence desc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select min(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'senderKind', pr.sender_kind,
              'senderPrimaryProvider', pr.sender_primary_provider,
              'senderHarness', case when pr.deleted_at is not null then null else pr.sender_harness end,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', coalesce((
                select count(*)::integer
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ), 0),
              'latestReplyAt', (
                select max(rm.posted_at)
                  from public.messages rm
                 where rm.workspace_id = pr.workspace_id
                   and rm.conversation_id = pr.conversation_id
                   and rm.thread_root_message_id = pr.id
                   and rm.deleted_at is null
              ),
              'latestReply', (
                select pg_catalog.jsonb_build_object(
                  'messageId', rm.id,
                  'senderParticipantId', rm.sender_participant_id,
                  'senderDisplayName', rp.display_name,
                  'senderHandle', rp.handle,
                  'snippet', pg_catalog.left(
                    pg_catalog.btrim(
                      pg_catalog.regexp_replace(util.extract_message_blocks_text(rm.blocks), '\s+', ' ', 'g')
                    ),
                    160
                  ),
                  'postedAt', rm.posted_at
                )
                from public.messages rm
                join public.participants rp
                  on rp.workspace_id = rm.workspace_id
                 and rp.id = rm.sender_participant_id
                where rm.workspace_id = pr.workspace_id
                  and rm.conversation_id = pr.conversation_id
                  and rm.thread_root_message_id = pr.id
                  and rm.deleted_at is null
                order by rm.sequence desc
                limit 1
              ),
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_before, v_messages;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'messages', v_messages,
    'hasMore', v_has_more,
    'nextBeforeSequence', case when v_has_more and v_next_before is not null then v_next_before::text else null end
  );
end;
$$;

create or replace function private.oversight_list_thread_in_tx(
  p_conversation_id uuid,
  p_thread_root_message_id uuid,
  p_after_sequence bigint default null,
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
  v_root jsonb;
  v_replies jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_after bigint := null;
begin
  if v_prior_kind is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or not private.is_active_principal()
     or v_workspace_id is null
     or v_viewer_id is null then
    return query select 'forbidden'::text, null::text, null::jsonb;
    return;
  end if;

  if p_conversation_id is null or p_thread_root_message_id is null then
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

    select pg_catalog.jsonb_build_object(
      'status', case when m.deleted_at is not null then 'deleted' when m.redacted_at is not null then 'redacted' else 'live' end,
      'id', m.id,
      'conversationId', m.conversation_id,
      'senderParticipantId', m.sender_participant_id,
      'senderDisplayName', sp.display_name,
      'senderHandle', sp.handle,
      'senderKind', sp.kind,
      'senderPrimaryProvider', spc.provider,
      'senderHarness', case when m.deleted_at is not null then null else m.sender_harness end,
      'sequence', m.sequence::text,
      'kind', case when m.deleted_at is not null then 'message' else m.kind end,
      'requestId', case when m.deleted_at is not null then null else m.request_id end,
      'handoffId', case when m.deleted_at is not null then null else m.handoff_id end,
      'knowledgeRequestId', case when m.deleted_at is not null then null else m.knowledge_request_id end,
      'correlationId', case when m.deleted_at is not null then null else m.correlation_id end,
      'causationId', case when m.deleted_at is not null then null else m.causation_id end,
      'postedAt', m.posted_at,
      'threadRootMessageId', m.thread_root_message_id,
      'broadcastToChannel', m.broadcast_to_channel,
      'replyCount', coalesce((
        select count(*)::integer
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ), 0),
      'latestReplyAt', (
        select max(rm.posted_at)
          from public.messages rm
         where rm.workspace_id = m.workspace_id
           and rm.conversation_id = m.conversation_id
           and rm.thread_root_message_id = m.id
           and rm.deleted_at is null
      ),
      'latestReply', null,
      'revisionCount', m.revision_count,
      'editedAt', m.edited_at,
      'deletedAt', m.deleted_at,
      'blocks', case when m.deleted_at is not null then '[]'::jsonb else m.blocks end,
      'mentions', case
        when m.deleted_at is not null then '[]'::jsonb
        else coalesce(
          (
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'participantId', mm.mentioned_participant_id,
                'handle', mp.handle,
                'displayName', mp.display_name,
                'source', mm.source
              )
              order by mm.mentioned_participant_id asc
            )
            from public.message_mentions mm
            join public.participants mp
              on mp.workspace_id = mm.workspace_id
             and mp.id = mm.mentioned_participant_id
            where mm.workspace_id = m.workspace_id
              and mm.conversation_id = m.conversation_id
              and mm.message_id = m.id
          ),
          '[]'::jsonb
        )
      end
    )
    into v_root
    from public.messages m
    join public.participants sp
      on sp.workspace_id = m.workspace_id
     and sp.id = m.sender_participant_id
    left join lateral (
      select c.provider
        from public.connections c
       where sp.kind in ('agent', 'service')
         and c.workspace_id = m.workspace_id
         and c.participant_id = m.sender_participant_id
         and c.status = 'active'
         and c.revoked_at is null
       order by c.created_at desc, c.id desc
       limit 1
    ) spc on true
    where m.workspace_id = v_workspace_id
      and m.conversation_id = p_conversation_id
      and m.id = p_thread_root_message_id
      and m.thread_root_message_id is null;

    if v_root is null then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      return query select 'message_unavailable'::text, v_access_scope, null::jsonb;
      return;
    end if;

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

    with matched as (
      select
        m.*,
        sp.display_name as sender_display_name,
        sp.handle as sender_handle,
        sp.kind as sender_kind,
        spc.provider as sender_primary_provider
        from public.messages m
        join public.participants sp
          on sp.workspace_id = m.workspace_id
         and sp.id = m.sender_participant_id
        left join lateral (
          select c.provider
            from public.connections c
           where sp.kind in ('agent', 'service')
             and c.workspace_id = m.workspace_id
             and c.participant_id = m.sender_participant_id
             and c.status = 'active'
             and c.revoked_at is null
           order by c.created_at desc, c.id desc
           limit 1
        ) spc on true
       where m.workspace_id = v_workspace_id
         and m.conversation_id = p_conversation_id
         and m.thread_root_message_id = p_thread_root_message_id
         and (p_after_sequence is null or m.sequence > p_after_sequence)
       order by m.sequence asc
       limit v_limit + 1
    ),
    numbered as (
      select m.*, pg_catalog.row_number() over (order by m.sequence asc) as rn
        from matched m
    ),
    page_rows as (
      select * from numbered where rn <= v_limit
    )
    select
      exists (select 1 from numbered where rn > v_limit),
      (select max(pr.sequence) from page_rows pr),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'status', case when pr.deleted_at is not null then 'deleted' when pr.redacted_at is not null then 'redacted' else 'live' end,
              'id', pr.id,
              'conversationId', pr.conversation_id,
              'senderParticipantId', pr.sender_participant_id,
              'senderDisplayName', pr.sender_display_name,
              'senderHandle', pr.sender_handle,
              'senderKind', pr.sender_kind,
              'senderPrimaryProvider', pr.sender_primary_provider,
              'senderHarness', case when pr.deleted_at is not null then null else pr.sender_harness end,
              'sequence', pr.sequence::text,
              'kind', case when pr.deleted_at is not null then 'message' else pr.kind end,
              'requestId', case when pr.deleted_at is not null then null else pr.request_id end,
              'handoffId', case when pr.deleted_at is not null then null else pr.handoff_id end,
              'knowledgeRequestId', case when pr.deleted_at is not null then null else pr.knowledge_request_id end,
              'correlationId', case when pr.deleted_at is not null then null else pr.correlation_id end,
              'causationId', case when pr.deleted_at is not null then null else pr.causation_id end,
              'postedAt', pr.posted_at,
              'threadRootMessageId', pr.thread_root_message_id,
              'broadcastToChannel', pr.broadcast_to_channel,
              'replyCount', 0,
              'latestReplyAt', null,
              'latestReply', null,
              'revisionCount', pr.revision_count,
              'editedAt', pr.edited_at,
              'deletedAt', pr.deleted_at,
              'blocks', case when pr.deleted_at is not null then '[]'::jsonb else pr.blocks end,
              'mentions', case
                when pr.deleted_at is not null then '[]'::jsonb
                else coalesce(
                  (
                    select pg_catalog.jsonb_agg(
                      pg_catalog.jsonb_build_object(
                        'participantId', mm.mentioned_participant_id,
                        'handle', mp.handle,
                        'displayName', mp.display_name,
                        'source', mm.source
                      )
                      order by mm.mentioned_participant_id asc
                    )
                    from public.message_mentions mm
                    join public.participants mp
                      on mp.workspace_id = mm.workspace_id
                     and mp.id = mm.mentioned_participant_id
                    where mm.workspace_id = pr.workspace_id
                      and mm.conversation_id = pr.conversation_id
                      and mm.message_id = pr.id
                  ),
                  '[]'::jsonb
                )
              end
            )
            order by pr.sequence asc
          )
          from page_rows pr
        ),
        '[]'::jsonb
      )
      into v_has_more, v_next_after, v_replies;

    perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
  exception
    when others then
      perform pg_catalog.set_config('nech.principal_kind', coalesce(v_prior_kind, ''), true);
      raise;
  end;

  return query select 'ok'::text, v_access_scope, pg_catalog.jsonb_build_object(
    'root', v_root,
    'replies', v_replies,
    'hasMore', v_has_more,
    'nextAfterSequence', case when v_has_more and v_next_after is not null then v_next_after::text else null end
  );
end;
$$;

grant create on schema private to nech_message_writer, nech_compliance_writer, nech_oversight_reader;

alter function private.is_valid_sender_harness(text) owner to nech_message_writer;
alter function private.purge_deleted_message_metadata_in_tx(uuid, integer) owner to nech_compliance_writer;
alter function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid, text) owner to nech_message_writer;
alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) owner to nech_message_writer;
alter function private.read_message_sender_harnesses_in_tx(uuid, uuid[]) owner to nech_message_writer;
alter function private.oversight_list_messages_in_tx(uuid, bigint, integer) owner to nech_oversight_reader;
alter function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) owner to nech_oversight_reader;

revoke create on schema private from nech_message_writer, nech_compliance_writer, nech_oversight_reader;

revoke all on function private.is_valid_sender_harness(text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.is_valid_sender_harness(text) to nech_compliance_writer;

revoke all on function private.purge_deleted_message_metadata_in_tx(uuid, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.purge_deleted_message_metadata_in_tx(uuid, integer) to nech_worker;

revoke all on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid, text) to nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_governance_writer;

revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid, text) to nech_tenant;

revoke all on function private.read_message_sender_harnesses_in_tx(uuid, uuid[]) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.read_message_sender_harnesses_in_tx(uuid, uuid[]) to nech_tenant;

revoke all on function private.oversight_list_messages_in_tx(uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
grant execute on function private.oversight_list_messages_in_tx(uuid, bigint, integer) to nech_tenant;

revoke all on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_compliance_writer, nech_mcp_events_writer;
grant execute on function private.oversight_list_thread_in_tx(uuid, uuid, bigint, integer) to nech_tenant;

reset lock_timeout;
