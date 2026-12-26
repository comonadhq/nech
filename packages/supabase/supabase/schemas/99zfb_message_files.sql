set lock_timeout = '5s';

do $$ begin
  perform pg_catalog.set_config('lock_timeout', '100ms', true);
  for attempt in 1..60 loop
    begin
      lock table private.pending_answers in access exclusive mode;
      lock table public.knowledge_responses, public.memory_versions, public.handoff_items, public.approvals
        in share row exclusive mode;
      perform pg_catalog.set_config('lock_timeout', '5s', true);
      return;
    exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
    end;
  end loop;
  raise exception 'the tables are in use' using errcode = '55P03';
end $$;

alter table private.pending_answers
  drop constraint if exists pending_answers_text_check;
alter table private.pending_answers
  add constraint pending_answers_text_check check (
    (status = 'waiting' and answer is not null and char_length(answer) <= 12000
      and (answer <> '' or (knowledge_request_id is null and pg_catalog.cardinality(artefact_version_ids) > 0)))
    or (status <> 'waiting' and answer is null and note is null
      and sources = '[]'::jsonb and uncertainties = '{}'::text[])
  );

create index if not exists knowledge_responses_sources_idx
  on public.knowledge_responses using gin (sources jsonb_path_ops);
create index if not exists memory_versions_sources_idx
  on public.memory_versions using gin (sources jsonb_path_ops);
create index if not exists handoff_items_artefact_idx
  on public.handoff_items (workspace_id, artefact_id) where artefact_id is not null;
create index if not exists approvals_open_artefact_version_idx
  on public.approvals (workspace_id, artefact_version_id)
  where artefact_version_id is not null and status in ('pending', 'clarification_requested', 'approved');

create or replace function util.are_valid_live_message_blocks(p_blocks jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_elem jsonb;
  v_key_count integer;
  v_text text;
  v_text_count integer := 0;
  v_ref_count integer := 0;
  v_seen_ref boolean := false;
begin
  if p_blocks is null or pg_catalog.jsonb_typeof(p_blocks) <> 'array' then
    return false;
  end if;

  if pg_catalog.jsonb_array_length(p_blocks) < 1 or pg_catalog.jsonb_array_length(p_blocks) > 74 then
    return false;
  end if;

  for v_elem in select value from pg_catalog.jsonb_array_elements(p_blocks)
  loop
    if pg_catalog.jsonb_typeof(v_elem) <> 'object' then
      return false;
    end if;

    if pg_catalog.jsonb_typeof(v_elem->'type') is distinct from 'string' then
      return false;
    end if;

    if (v_elem->>'type') = 'text' then
      if v_seen_ref then
        return false;
      end if;

      select pg_catalog.count(*)::integer
        into v_key_count
        from pg_catalog.jsonb_object_keys(v_elem);

      if v_key_count <> 2 or pg_catalog.jsonb_typeof(v_elem->'text') is distinct from 'string' then
        return false;
      end if;

      v_text := v_elem->>'text';
      if v_text is null or pg_catalog.char_length(v_text) < 1 or pg_catalog.char_length(v_text) > 16000 then
        return false;
      end if;

      v_text_count := v_text_count + 1;
      if v_text_count > 64 then
        return false;
      end if;
    elsif (v_elem->>'type') = 'artefact_ref' then
      if not util.is_valid_artefact_ref_block(v_elem) then
        return false;
      end if;
      v_seen_ref := true;
      v_ref_count := v_ref_count + 1;
      if v_ref_count > 10 then
        return false;
      end if;
    else
      return false;
    end if;
  end loop;

  return v_text_count + v_ref_count >= 1;
end;
$$;

create or replace function util.extract_message_blocks_text(p_blocks jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    (
      select pg_catalog.string_agg(elem->>'text', ' ' order by ord)
        from pg_catalog.jsonb_array_elements(
          case
            when p_blocks is not null and pg_catalog.jsonb_typeof(p_blocks) = 'array' then p_blocks
            else '[]'::jsonb
          end
        ) with ordinality as items(elem, ord)
       where pg_catalog.jsonb_typeof(elem) = 'object'
         and elem->>'type' = 'text'
         and pg_catalog.jsonb_typeof(elem->'text') = 'string'
    ),
    (
      select pg_catalog.string_agg(elem->>'filename', ', ' order by ord)
        from pg_catalog.jsonb_array_elements(
          case
            when p_blocks is not null and pg_catalog.jsonb_typeof(p_blocks) = 'array' then p_blocks
            else '[]'::jsonb
          end
        ) with ordinality as items(elem, ord)
       where pg_catalog.jsonb_typeof(elem) = 'object'
         and elem->>'type' = 'artefact_ref'
    ),
    ''
  )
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

  if not util.are_valid_client_text_blocks(p_blocks)
     and (p_blocks = '[]'::jsonb and pg_catalog.cardinality(p_artefact_version_ids) > 0) is not true then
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

create or replace function private.hash_message_content(p_blocks jsonb, p_artefact_version_ids uuid[])
returns text
language sql
immutable
set search_path = ''
as $$
  select case when coalesce(private.text_of_message(p_blocks), '') <> '' then private.hash_message_text(p_blocks)
    else pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('files:' || coalesce((
      select pg_catalog.string_agg(distinct f.id::text, ',' order by f.id::text)
        from pg_catalog.unnest(p_artefact_version_ids) as f(id)
    ), ''), 'UTF8')), 'hex') end
$$;

create or replace function private.refuse_message_in_place_of_answer()
returns trigger
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_message public.messages%rowtype;
  v_mentioned uuid[];
  v_scope text;
  v_question record;
  v_outsider record;
begin
  if tg_table_name = 'message_mentions' then
    select * into v_message
      from public.messages m
     where m.workspace_id = new.workspace_id
       and m.id = new.message_id;
    v_mentioned := array[(pg_catalog.to_jsonb(new) ->> 'mentioned_participant_id')::uuid];
    v_scope := 'mention';
  else
    v_message := new;
    v_scope := case when tg_op = 'UPDATE' then 'edit' else 'new' end;
  end if;

  if v_message.kind <> 'message' or v_message.deleted_at is not null or not exists (
    select 1 from public.participants p
     where p.workspace_id = v_message.workspace_id
       and p.id = v_message.sender_participant_id
       and p.kind in ('agent', 'service')
  ) or (coalesce(v_message.revision_count, 0) = 0 and exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.message_id = v_message.id
       and pa.status in ('sent', 'changed')
  )) or private.is_share_notice(
    v_message.conversation_id, v_message.sender_participant_id, v_message.idempotency_key) then
    return new;
  end if;

  if v_scope = 'edit' then
    v_mentioned := array(
      select mm.mentioned_participant_id
        from public.message_mentions mm
       where mm.workspace_id = v_message.workspace_id
         and mm.message_id = v_message.id
      union
      select pg_catalog.split_part(removed.pair, '/', 2)::uuid
        from pg_catalog.unnest(pg_catalog.string_to_array(
          pg_catalog.current_setting('nech.removed_mentions', true), ',')) as removed(pair)
       where pg_catalog.split_part(removed.pair, '/', 1) = v_message.id::text
    );
  end if;
  v_mentioned := coalesce(v_mentioned, '{}'::uuid[]);

  for v_question in
    select kr.id,
        case when kr.waiting_for_person_since is not null then 'waiting' else 'open' end as state
      from public.knowledge_requests kr
      join public.conversations c
        on c.workspace_id = kr.workspace_id
       and c.id = kr.conversation_id
     where kr.workspace_id = v_message.workspace_id
       and kr.conversation_id = v_message.conversation_id
       and kr.recipient_participant_id = v_message.sender_participant_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
       and (
         c.kind = 'dm'
         or kr.requester_participant_id = any(v_mentioned)
         or exists (
           select 1 from public.messages place
            where place.workspace_id = v_message.workspace_id
              and place.id in (v_message.thread_root_message_id, v_message.causation_id)
              and place.knowledge_request_id = kr.id
         )
       )
     order by kr.created_at desc
  loop
    if exists (select 1 from private.unpermitted_answer_audience(v_question.id)) then
      raise exception 'answer_waits_for_person:%:%', v_question.id, v_question.state using errcode = 'NB403';
    end if;
  end loop;

  if exists (
    select 1 from private.pending_answers pa
     where pa.workspace_id = v_message.workspace_id
       and pa.conversation_id = v_message.conversation_id
       and private.participant_side(v_message.sender_participant_id, pa.agent_participant_id) = 'mine'
       and pa.status = 'refused'
       and pa.decided_at > pg_catalog.clock_timestamp() - interval '7 days'
       and pa.answer_hash = private.hash_message_content(v_message.blocks, array(
         select (b.value ->> 'versionId')::uuid
           from pg_catalog.jsonb_array_elements(v_message.blocks) as b
          where b.value ->> 'type' = 'artefact_ref'
       ))
  ) then
    raise exception 'message_was_refused' using errcode = 'NB403';
  end if;

  for v_outsider in
    select o.participant_id, o.message_id, o.reason
      from private.find_outsiders_of_message(
        v_message.id, v_message.conversation_id, v_message.sender_participant_id, v_message.sequence,
        v_message.thread_root_message_id, v_message.causation_id, v_message.broadcast_to_channel,
        v_mentioned, v_scope) o
  loop
    if exists (
      select 1 from private.unpermitted_message_audience(
        v_message.sender_participant_id, v_message.conversation_id,
        case when v_scope = 'edit' then coalesce(v_message.thread_root_message_id, v_message.id)
          else v_message.thread_root_message_id end,
        v_outsider.participant_id)
    ) then
      raise exception 'message_waits_for_person:%:%:%', v_outsider.participant_id, v_outsider.reason,
        coalesce(v_outsider.message_id::text, '') using errcode = 'NB403';
    end if;
  end loop;
  return new;
end;
$$;

create or replace function private.append_or_hold_message_in_tx(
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
  p_sender_harness text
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
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_agent_id uuid := private.current_participant_id();
  v_reason text;
  v_why text;
  v_reply_to uuid;
  v_mentioned uuid[];
  v_open_question text;
  v_text text;
  v_answer_hash text;
  v_earlier private.pending_answers%rowtype;
  v_now timestamptz;
begin
  if private.current_principal_kind() is distinct from 'machine'
     or private.is_active_principal() is not true
     or not private.has_scope('messages:send') then
    return query
      select a.* from private.append_message_in_tx(
        p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
        p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
        p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
    return;
  end if;

  replayed := false;
  inbox_count := 0;
  thread_root_message_id := p_thread_root_message_id;
  broadcast_to_channel := p_broadcast_to_channel;
  mention_participant_ids := coalesce(p_mention_participant_ids, '{}'::uuid[]);

  for v_round in 1..2 loop
    select * into v_earlier
      from private.pending_answers pa
     where pa.workspace_id = v_workspace_id
       and pa.conversation_id = p_conversation_id
       and pa.agent_participant_id = v_agent_id
       and pa.knowledge_request_id is null
       and pa.idempotency_key = p_idempotency_key
       and pa.status <> 'ended'
       and (pa.status <> 'waiting' or pa.expires_at > pg_catalog.clock_timestamp())
     order by pa.created_at desc
     limit 1;
    if found then
      if v_earlier.payload_hash <> p_payload_hash then
        outcome := 'idempotency_conflict';
        return next;
        return;
      end if;
      replayed := true;
      posted_at := v_earlier.created_at;
      message_id := v_earlier.message_id;
      outcome := case v_earlier.status
        when 'waiting' then 'waits_for_person'
        when 'refused' then 'message_was_refused'
        when 'changed' then 'person_changed'
        else 'ok'
      end;
      if message_id is not null then
        select m.sequence, m.posted_at into sequence, posted_at
          from public.messages m
         where m.workspace_id = v_workspace_id
           and m.id = v_earlier.message_id;
      end if;
      return next;
      return;
    end if;
    exit when v_round = 2;

    begin
      return query
        select a.* from private.append_message_in_tx(
          p_conversation_id, p_idempotency_key, p_payload_hash, p_blocks, p_thread_root_message_id,
          p_broadcast_to_channel, p_mention_participant_ids, p_webhook_provider, p_webhook_connection_id,
          p_webhook_event_id, p_artefact_version_ids, p_causation_id, p_correlation_id, p_sender_harness) a;
      return;
    exception when sqlstate 'NB403' then
      get stacked diagnostics v_reason = message_text;
    end;
    if v_reason = 'message_was_refused' then
      outcome := 'message_was_refused';
      return next;
      return;
    end if;
    if v_reason not like 'message_waits_for_person:%' then
      raise exception using message = v_reason, errcode = 'NB403';
    end if;
    v_reply_to := pg_catalog.split_part(v_reason, ':', 2)::uuid;
    v_why := pg_catalog.split_part(v_reason, ':', 3);
    v_mentioned := mention_participant_ids || private.find_inline_mentions(p_conversation_id, p_blocks);
    if v_why = 'next' and v_reply_to = any(v_mentioned) then
      v_why := 'mentions';
    end if;
    v_answer_hash := private.hash_message_content(p_blocks, p_artefact_version_ids);
    select 'answer_waits_for_person:' || kr.id::text || ':'
        || case when kr.waiting_for_person_since is null then 'open' else 'waiting' end
      into v_open_question
      from public.knowledge_requests kr
     where kr.workspace_id = v_workspace_id
       and kr.conversation_id = p_conversation_id
       and kr.recipient_participant_id = v_agent_id
       and kr.status = 'open'
       and kr.expires_at > pg_catalog.clock_timestamp()
       and (
         kr.requester_participant_id = any(v_mentioned)
         or exists (
           select 1 from private.pending_answers same
            where same.workspace_id = kr.workspace_id
              and same.knowledge_request_id = kr.id
              and same.status = 'waiting'
              and same.answer_hash = v_answer_hash
         )
       )
       and exists (select 1 from private.unpermitted_answer_audience(kr.id))
     order by kr.created_at desc
     limit 1;
    if found then
      raise exception using message = v_open_question, errcode = 'NB403';
    end if;

    perform 1
      from public.participants p
     where p.workspace_id = v_workspace_id
       and p.id in (v_agent_id, v_reply_to)
     order by p.id::text asc
     for share;
    if not exists (
      select 1 from public.participants p
       where p.workspace_id = v_workspace_id and p.id = v_agent_id and p.revoked_at is null
    ) then
      outcome := 'forbidden_participant';
      return next;
      return;
    end if;
    perform 1
      from public.conversations c
     where c.workspace_id = v_workspace_id
       and c.id = p_conversation_id
     for no key update;
  end loop;

  v_text := coalesce(private.text_of_message(p_blocks), '');
  if pg_catalog.char_length(v_text) > 12000
     or (v_text = '' and coalesce(pg_catalog.cardinality(p_artefact_version_ids), 0) = 0) then
    outcome := 'message_too_long_to_wait';
    return next;
    return;
  end if;
  if pg_catalog.cardinality(p_artefact_version_ids) > 0 and not exists (
    select 1 from private.lock_and_verify_clean_artefact_versions_in_tx(p_artefact_version_ids, p_conversation_id)
  ) then
    outcome := 'artefact_unavailable';
    return next;
    return;
  end if;
  v_now := pg_catalog.clock_timestamp();

  update private.pending_answers pa
     set status = 'ended', answer = null, decided_at = v_now
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
     and pa.expires_at <= v_now;

  update private.pending_answers pa
     set newer_text_at = case when pa.payload_hash = p_payload_hash then pa.newer_text_at else v_now end
   where pa.workspace_id = v_workspace_id
     and pa.conversation_id = p_conversation_id
     and pa.agent_participant_id = v_agent_id
     and pa.thread_root_message_id is not distinct from p_thread_root_message_id
     and pa.reply_to_participant_id = v_reply_to
     and pa.knowledge_request_id is null
     and pa.status = 'waiting'
  returning pa.payload_hash = p_payload_hash into replayed;
  if found then
    outcome := case when replayed then 'waits_for_person' else 'message_already_waits' end;
    return next;
    return;
  end if;
  replayed := false;

  insert into private.pending_answers (
    workspace_id, conversation_id, agent_participant_id, outcome, answer, as_of_at,
    idempotency_key, payload_hash, answer_hash, created_at, expires_at,
    reply_to_participant_id, reply_reason, reply_to_message_id, thread_root_message_id, broadcast_to_channel,
    causation_id, correlation_id, mention_participant_ids, artefact_version_ids, sender_harness
  ) values (
    v_workspace_id, p_conversation_id, v_agent_id, 'answered', v_text, v_now,
    p_idempotency_key, p_payload_hash, v_answer_hash, v_now, v_now + interval '7 days',
    v_reply_to, v_why, nullif(pg_catalog.split_part(v_reason, ':', 4), '')::uuid,
    p_thread_root_message_id, p_broadcast_to_channel,
    p_causation_id, p_correlation_id, mention_participant_ids, coalesce(p_artefact_version_ids, '{}'::uuid[]),
    p_sender_harness
  );
  outcome := 'waits_for_person';
  posted_at := v_now;
  return next;
end;
$$;

create or replace function private.list_pending_messages_in_tx(p_limit integer)
returns table (
  pending_answer_id uuid,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  agent_participant_id uuid,
  asker_participant_id uuid,
  asker_side text,
  reply_reason text,
  asker_text text,
  asker_text_at timestamptz,
  answer text,
  filenames text[],
  expires_at timestamptz,
  newer_text_at timestamptz,
  reader_participant_ids uuid[],
  may_permit_workspace boolean,
  blocked_by text,
  seen_key text,
  waits_since timestamptz
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_pending private.pending_answers%rowtype;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
begin
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    return;
  end if;
  for v_pending in
    select pa.*
      from public.participants viewer
      join public.participants ai
        on ai.workspace_id = viewer.workspace_id
       and ai.kind in ('agent', 'service')
       and ai.revoked_at is null
       and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
      join private.pending_answers pa
        on pa.workspace_id = ai.workspace_id
       and pa.agent_participant_id = ai.id
       and pa.status = 'waiting'
       and pa.knowledge_request_id is null
       and pa.expires_at > pg_catalog.clock_timestamp()
     where viewer.workspace_id = private.current_workspace_id()
       and viewer.id = private.current_participant_id()
     order by pa.created_at asc, pa.id asc
     limit least(greatest(coalesce(p_limit, 50), 1), 100)
  loop
    select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
        coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
      into v_is_member_reader, v_guest_ids
      from private.message_audience(v_pending.agent_participant_id, v_pending.conversation_id,
        v_pending.thread_root_message_id, v_pending.reply_to_participant_id) q;
    return query
      select v_pending.id, c.id, c.kind, ch.slug, ch.name,
          v_pending.agent_participant_id, v_pending.reply_to_participant_id,
          private.participant_side(v_pending.agent_participant_id, v_pending.reply_to_participant_id),
          v_pending.reply_reason, said.text, said.posted_at, v_pending.answer,
          array(select f.filename from private.describe_artefact_versions(v_pending.artefact_version_ids, '{}'::uuid[]) f),
          v_pending.expires_at, v_pending.newer_text_at,
          v_guest_ids || array(
            select cm.participant_id
              from public.conversation_members cm
              join public.participants p
                on p.workspace_id = cm.workspace_id
               and p.id = cm.participant_id
               and p.revoked_at is null
               and p.kind <> 'external_contact'
             where cm.workspace_id = v_pending.workspace_id
               and cm.conversation_id = v_pending.conversation_id
               and cm.revoked_at is null
               and private.participant_side(v_pending.agent_participant_id, p.id) = 'member'
             order by (p.id = v_pending.reply_to_participant_id) desc, p.display_name, p.id
          ),
          v_is_member_reader and v_guest_ids = '{}'::uuid[],
          private.pending_message_blocker(v_pending.id),
          private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids),
          v_pending.created_at
        from public.conversations c
        left join public.channels ch
          on ch.workspace_id = c.workspace_id
         and ch.conversation_id = c.id
        left join lateral (
          select pg_catalog.left(coalesce(
              (select asked.question from public.knowledge_requests asked
                where asked.workspace_id = m.workspace_id
                  and asked.id = m.knowledge_request_id
                  and asked.origin_message_id = m.id),
              pg_catalog.string_agg(b.value ->> 'text', E'\n') filter (where b.value ->> 'type' = 'text'),
              pg_catalog.string_agg(b.value ->> 'filename', ', ' order by b.ordinality)
                filter (where b.value ->> 'type' = 'artefact_ref')
            ), 2000) as text, m.posted_at
            from public.messages m
            cross join lateral pg_catalog.jsonb_array_elements(m.blocks) with ordinality b
           where m.workspace_id = c.workspace_id
             and m.id = v_pending.reply_to_message_id
             and m.deleted_at is null
           group by m.id
        ) said on true
       where c.workspace_id = v_pending.workspace_id
         and c.id = v_pending.conversation_id;
  end loop;
end;
$$;

create or replace function private.list_held_texts_in_tx(p_limit integer)
returns table (
  held_text_id uuid,
  form text,
  conversation_id uuid,
  conversation_kind text,
  channel_slug text,
  channel_name text,
  is_archived boolean,
  agent_participant_id uuid,
  asker_participant_id uuid,
  title text,
  origin_message_id uuid,
  waits_since timestamptz,
  closes_at timestamptz
)
language sql
volatile
security definer
set search_path = ''
as $$
  select pa.id, case when pa.knowledge_request_id is null then 'message' else 'answer' end,
      c.id, c.kind, ch.slug, ch.name, c.archived_at is not null,
      pa.agent_participant_id, coalesce(kr.requester_participant_id, pa.reply_to_participant_id),
      pg_catalog.left(coalesce(kr.question, asked.question, private.text_of_message(said.blocks),
        nullif(util.extract_message_blocks_text(said.blocks), '')), 121),
      coalesce(kr.origin_message_id, pa.thread_root_message_id, said.thread_root_message_id, said.id),
      pa.created_at, coalesce(kr.expires_at, pa.expires_at)
    from public.participants viewer
    join public.participants ai
      on ai.workspace_id = viewer.workspace_id
     and ai.kind in ('agent', 'service')
     and ai.revoked_at is null
     and private.may_act_as_participant(viewer.id, viewer.role, ai.kind, ai.owner_participant_id)
    join private.pending_answers pa
      on pa.workspace_id = ai.workspace_id
     and pa.agent_participant_id = ai.id
     and pa.status = 'waiting'
    join public.conversations c
      on c.workspace_id = pa.workspace_id
     and c.id = pa.conversation_id
    left join public.channels ch
      on ch.workspace_id = c.workspace_id
     and ch.conversation_id = c.id
    left join public.knowledge_requests kr
      on kr.workspace_id = pa.workspace_id
     and kr.id = pa.knowledge_request_id
    left join public.messages said
      on said.workspace_id = pa.workspace_id
     and said.id = pa.reply_to_message_id
     and said.deleted_at is null
    left join public.knowledge_requests asked
      on asked.workspace_id = said.workspace_id
     and asked.id = said.knowledge_request_id
     and asked.origin_message_id = said.id
   where private.current_principal_kind() = 'human'
     and private.current_auth_mode() = 'jwt'
     and private.is_active_principal()
     and viewer.workspace_id = private.current_workspace_id()
     and viewer.id = private.current_participant_id()
     and coalesce(kr.status, 'open') = 'open'
     and coalesce(kr.expires_at, pa.expires_at) > pg_catalog.clock_timestamp()
   order by pa.created_at desc, pa.id
   limit least(greatest(coalesce(p_limit, 1), 1), 501)
$$;

create or replace function private.decide_pending_message_in_tx(
  p_pending_answer_id uuid,
  p_decision text,
  p_answer text,
  p_always text,
  p_seen_key text,
  p_idempotency_key text
)
returns table (
  outcome text,
  knowledge_request_id uuid,
  status text,
  message_id uuid,
  sequence bigint,
  outbox_id uuid,
  decided_at timestamptz,
  replayed boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_workspace_id uuid := private.current_workspace_id();
  v_caller_id uuid := private.current_participant_id();
  v_answer text := pg_catalog.btrim(p_answer, E' \t\r\n');
  v_hash text;
  v_now timestamptz;
  v_peek record;
  v_caller public.participants%rowtype;
  v_agent public.participants%rowtype;
  v_pending private.pending_answers%rowtype;
  v_status text;
  v_blocker text;
  v_is_member_reader boolean;
  v_guest_ids uuid[];
  v_files jsonb := '[]'::jsonb;
  v_blocks jsonb;
  v_core record;
begin
  replayed := false;
  if private.current_principal_kind() is distinct from 'human'
     or private.current_auth_mode() is distinct from 'jwt'
     or private.is_active_principal() is not true then
    outcome := 'forbidden';
    return next;
    return;
  end if;
  if p_pending_answer_id is null
     or p_decision is null or p_decision not in ('send', 'refuse')
     or (p_always is not null and p_always not in ('chat', 'workspace'))
     or p_seen_key is null
     or p_idempotency_key is null or pg_catalog.char_length(p_idempotency_key) not between 1 and 256
     or (p_answer is not null and pg_catalog.char_length(v_answer) not between 1 and 12000)
     or (p_decision = 'refuse' and (p_answer is not null or p_always is not null)) then
    outcome := 'invalid_input';
    return next;
    return;
  end if;
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object(
      'v', 1, 'id', p_pending_answer_id, 'decision', p_decision,
      'answer', v_answer, 'always', p_always, 'seenKey', p_seen_key
    )::text, 'UTF8')), 'hex');

  select pa.conversation_id, pa.agent_participant_id, pa.reply_to_participant_id into v_peek
    from private.pending_answers pa
   where pa.workspace_id = v_workspace_id
     and pa.id = p_pending_answer_id
     and pa.knowledge_request_id is null;
  if not found then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;

  perform 1 from public.contacts ct
   where ct.workspace_id = v_workspace_id and ct.participant_id = v_peek.reply_to_participant_id
   order by ct.id::text asc for share;
  perform 1 from public.participants p
   where p.workspace_id = v_workspace_id
     and p.id in (v_caller_id, v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by p.id::text asc for share;
  select * into v_caller from public.participants p where p.workspace_id = v_workspace_id and p.id = v_caller_id;
  select * into v_agent from public.participants p
   where p.workspace_id = v_workspace_id and p.id = v_peek.agent_participant_id;
  if v_caller.revoked_at is not null
     or private.may_act_as_participant(v_caller.id, v_caller.role, v_agent.kind, v_agent.owner_participant_id) is not true then
    outcome := 'pending_answer_unavailable';
    return next;
    return;
  end if;
  perform 1 from public.conversations c
   where c.workspace_id = v_workspace_id and c.id = v_peek.conversation_id for no key update;
  perform 1 from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = v_peek.conversation_id
     and cm.participant_id in (v_peek.agent_participant_id, v_peek.reply_to_participant_id)
   order by cm.participant_id::text asc for share;
  select * into v_pending from private.pending_answers pa
   where pa.workspace_id = v_workspace_id and pa.id = p_pending_answer_id for update;

  status := v_pending.status;
  decided_at := v_pending.decided_at;
  if v_pending.decision_key = p_idempotency_key and v_pending.decided_by_participant_id = v_caller_id then
    if v_pending.decision_hash <> v_hash then
      outcome := 'idempotency_conflict';
      return next;
      return;
    end if;
    outcome := 'ok';
    replayed := true;
    message_id := v_pending.message_id;
    return next;
    return;
  end if;

  select coalesce(pg_catalog.bool_or(q.audience = 'members'), false),
      coalesce(pg_catalog.array_agg(q.guest_participant_id) filter (where q.audience = 'guest'), '{}'::uuid[])
    into v_is_member_reader, v_guest_ids
    from private.message_audience(v_pending.agent_participant_id, v_pending.conversation_id,
      v_pending.thread_root_message_id, v_pending.reply_to_participant_id) q;
  if pg_catalog.cardinality(v_pending.artefact_version_ids) > 0 then
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'type', 'artefact_ref', 'artefactId', v.artefact_id, 'versionId', v.version_id,
          'versionNumber', v.version_number, 'filename', v.filename,
          'detectedMimeType', v.detected_mime_type, 'sizeBytes', v.size_bytes, 'sha256', v.sha256)
        order by pg_catalog.array_position(v_pending.artefact_version_ids, v.version_id)), '[]'::jsonb)
      into v_files
      from private.lock_and_verify_clean_artefact_versions_in_tx(
        v_pending.artefact_version_ids, v_pending.conversation_id) v;
  end if;
  v_blocker := coalesce(private.pending_message_blocker(v_pending.id),
    case when pg_catalog.jsonb_array_length(v_files) <> pg_catalog.cardinality(v_pending.artefact_version_ids)
      then 'file_gone' end);
  v_now := pg_catalog.clock_timestamp();
  outcome := case
    when v_pending.status in ('sent', 'changed', 'refused') then 'already_decided'
    when v_pending.status = 'ended' or v_pending.expires_at <= v_now then 'question_ended'
    when v_blocker is not null then v_blocker
    when private.pending_answer_seen_key(v_pending.id, v_pending.payload_hash, v_is_member_reader, v_guest_ids)
      <> p_seen_key then 'stale_view'
    when p_always = 'workspace' and not (v_is_member_reader and v_guest_ids = '{}'::uuid[]) then 'invalid_input'
    else 'ok'
  end;
  if outcome <> 'ok' and not (p_decision = 'refuse' and outcome is not distinct from v_blocker) then
    return next;
    return;
  end if;

  if p_always is not null then
    insert into private.answer_permissions (
      workspace_id, agent_participant_id, audience, conversation_id, guest_participant_id,
      granted_by_participant_id, granted_at
    )
    select v_workspace_id, v_agent.id, q.audience,
        case when p_always = 'chat' then v_pending.conversation_id end, q.guest_participant_id, v_caller_id, v_now
      from (
        select 'members'::text as audience, null::uuid as guest_participant_id where v_is_member_reader
        union all
        select 'guest'::text, g from pg_catalog.unnest(v_guest_ids) as g
      ) q
    on conflict do nothing;
  end if;

  v_status := case when p_decision = 'refuse' then 'refused' when v_answer is null then 'sent' else 'changed' end;
  if v_status <> 'refused' then
    message_id := pg_catalog.gen_random_uuid();
  end if;
  update private.pending_answers pa
     set status = v_status, answer = null, message_id = decide_pending_message_in_tx.message_id,
         answer_hash = case when v_blocker = 'file_gone'
           then pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pa.id::text, 'UTF8')), 'hex')
           else pa.answer_hash end,
         decided_by_participant_id = v_caller_id, decided_at = v_now,
         decision_key = p_idempotency_key, decision_hash = v_hash
   where pa.workspace_id = v_workspace_id
     and pa.id = v_pending.id;

  if v_status <> 'refused' then
    v_blocks := case when coalesce(v_answer, v_pending.answer) = '' then '[]'::jsonb
      else pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('type', 'text', 'text', coalesce(v_answer, v_pending.answer))) end
      || v_files;
    select * into strict v_core
      from private.append_message_core_with_refs_in_tx(
        v_pending.conversation_id, v_pending.agent_participant_id, message_id,
        v_pending.idempotency_key, v_pending.payload_hash, v_blocks, 'message',
        null, null, v_pending.correlation_id, v_pending.causation_id, v_pending.thread_root_message_id,
        v_pending.broadcast_to_channel, array(
          select cm.participant_id
            from public.conversation_members cm
            join public.participants p
              on p.workspace_id = cm.workspace_id
             and p.id = cm.participant_id
             and p.revoked_at is null
           where cm.workspace_id = v_workspace_id
             and cm.conversation_id = v_pending.conversation_id
             and cm.participant_id = any(v_pending.mention_participant_ids)
             and cm.revoked_at is null
             and (p.kind <> 'external_contact' or p.id in (select private.guests_in_chat(v_pending.conversation_id)))
        ), null,
        private.find_inline_mentions(v_pending.conversation_id, v_blocks), null, null, v_pending.sender_harness);
    sequence := v_core.sequence;
    outbox_id := v_core.outbox_id;
  end if;
  outcome := 'ok';
  status := v_status;
  decided_at := v_now;
  return next;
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

create or replace function private.delete_message_in_tx(
  p_conversation_id uuid,
  p_message_id uuid
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  deleted_at timestamptz,
  deleted_by_participant_id uuid,
  already_deleted boolean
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
  v_lock_participant_ids uuid[];
  v_conv record;
  v_caller_active boolean;
  v_caller_cm_role text;
  v_msg record;
  v_can_delete boolean;
  v_deleted_at timestamptz;
begin
  if private.current_auth_mode() = 'adapter' then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;
  if v_workspace_id is null
     or v_caller_id is null
     or v_principal_kind is null
     or p_conversation_id is null
     or p_message_id is null then
    return query select 'invalid_input'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_credential_id is not null then
    if not private.lock_active_credential(v_workspace_id, v_credential_id) then
      return query select 'forbidden_credential'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  if v_principal_kind = 'machine' then
    if not private.lock_active_connection(v_workspace_id, v_connection_id) then
      return query select 'forbidden_connection'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  elsif v_principal_kind = 'external-contact' then
    if not private.lock_active_contact(v_workspace_id, v_contact_id) then
      return query select 'forbidden_contact'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  if not private.has_scope('messages:send') then
    return query select 'forbidden_scope'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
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
    return query select 'forbidden_participant'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  select c.id, c.kind, c.archived_at, c.dm_pair_key
    into v_conv
    from public.conversations c
   where c.workspace_id = v_workspace_id
     and c.id = p_conversation_id
   for share;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  perform 1
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = any(v_lock_participant_ids)
   order by cm.participant_id::text asc
   for share;

  select cm.role
    into v_caller_cm_role
    from public.conversation_members cm
   where cm.workspace_id = v_workspace_id
     and cm.conversation_id = p_conversation_id
     and cm.participant_id = v_caller_id
     and cm.revoked_at is null;

  if not found then
    return query select 'forbidden_membership'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_conv.archived_at is not null then
    return query select 'conversation_archived'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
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
      return query select 'dm_peer_revoked'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
      return;
    end if;
  end if;

  perform private.lock_files_of_message_in_tx(p_conversation_id, p_message_id);

  select
    m.id,
    m.sender_participant_id,
    m.sequence,
    m.kind,
    m.deleted_at,
    m.deleted_by_participant_id
    into v_msg
    from public.messages m
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
       and (private.current_principal_kind() is distinct from 'external-contact'
         or private.is_message_visible_to_principal(v_workspace_id, m.conversation_id, m.id))
   for no key update;

  if not found then
    return query select 'message_unavailable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  v_can_delete :=
    v_msg.sender_participant_id = v_caller_id
    or private.is_workspace_admin()
    or (v_conv.kind in ('public_channel', 'private_channel') and v_caller_cm_role = 'owner');

  if not v_can_delete then
    return query select 'forbidden_moderator'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_msg.kind <> 'message' then
    return query select 'message_immutable'::text, null::uuid, null::bigint, null::timestamptz, null::uuid, false;
    return;
  end if;

  if v_msg.deleted_at is not null then
    return query
      select
        'ok'::text,
        v_msg.id,
        v_msg.sequence,
        v_msg.deleted_at,
        v_msg.deleted_by_participant_id,
        true;
    return;
  end if;

  delete from private.message_artefact_refs r
   where r.workspace_id = v_workspace_id and r.message_id = p_message_id;

  delete from public.message_mentions mm
   where mm.workspace_id = v_workspace_id
     and mm.conversation_id = p_conversation_id
     and mm.message_id = p_message_id;

  v_deleted_at := now();
  update public.messages m
     set blocks = '[]'::jsonb,
         deleted_at = v_deleted_at,
         deleted_by_participant_id = v_caller_id
   where m.workspace_id = v_workspace_id
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id;

  return query
    select
      'ok'::text,
      v_msg.id,
      v_msg.sequence,
      v_deleted_at,
      v_caller_id,
      false;
end;
$$;

create or replace function private.find_file_fates(p_message_id uuid, p_version_ids uuid[])
returns table (
  place bigint,
  artefact_id uuid,
  filename text,
  stays_because text,
  uploaded_by_participant_id uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  with attached as (
    select f.place, a.workspace_id, a.id as artefact_id, av.filename, a.request_id, own.version_ids, own.other_uploader_id,
        own.has_newer_version, a.revoked_at is not null or av.revoked_at is not null as is_closed
      from pg_catalog.unnest(p_version_ids) with ordinality as f(version_id, place)
      join public.artefact_versions av
        on av.workspace_id = private.current_workspace_id()
       and av.id = f.version_id
      join public.artefacts a
        on a.workspace_id = av.workspace_id
       and a.id = av.artefact_id
      cross join lateral (
        select pg_catalog.array_agg(v.id) as version_ids,
            (pg_catalog.array_agg(v.uploaded_by_participant_id order by v.id <> av.id, v.version_number desc)
              filter (where v.uploaded_by_participant_id <> private.current_participant_id()))[1] as other_uploader_id,
            pg_catalog.bool_or(v.version_number > av.version_number and v.revoked_at is null
              and v.id <> all(p_version_ids)) as has_newer_version
          from public.artefact_versions v
         where v.workspace_id = a.workspace_id
           and v.artefact_id = a.id
      ) own
  ), used as (
    select att.*, case
        when att.is_closed then 'closed'
        when att.other_uploader_id is not null then 'other_person'
        when att.request_id is not null then 'task'
        when exists (
          select 1 from private.message_artefact_refs r
           where r.workspace_id = att.workspace_id
             and r.artefact_id = att.artefact_id
             and r.message_id <> p_message_id
        ) then 'message'
        when exists (
          select 1 from public.approvals ap
           where ap.workspace_id = att.workspace_id
             and ap.artefact_version_id = any(att.version_ids)
             and ap.status in ('pending', 'clarification_requested', 'approved')
             and ap.expires_at > pg_catalog.clock_timestamp()
        ) then 'approval'
        when exists (
          select 1 from public.handoff_items hi
           where hi.workspace_id = att.workspace_id
             and hi.artefact_id = att.artefact_id
        ) or exists (
          select 1
            from pg_catalog.unnest(att.version_ids) as v(id)
            cross join lateral (
              select pg_catalog.jsonb_build_array(
                pg_catalog.jsonb_build_object('kind', 'artefact_version', 'artefactVersionId', v.id)) as source
            ) cited
           where exists (
             select 1 from public.knowledge_responses kr
              where kr.workspace_id = att.workspace_id
                and kr.sources @> cited.source
           ) or exists (
             select 1
               from public.memory_versions mv
               join public.memory_records mr
                 on mr.workspace_id = mv.workspace_id
                and mr.id = mv.memory_id
              where mv.workspace_id = att.workspace_id
                and mv.sources @> cited.source
                and ((mr.current_version = mv.version and mr.status in ('proposed', 'active', 'disputed'))
                  or exists (
                    select 1 from public.handoff_memories hm
                     where hm.workspace_id = mv.workspace_id
                       and hm.memory_id = mv.memory_id
                       and hm.pinned_version = mv.version
                  ))
           ) or exists (
             select 1 from private.pending_answers pa
              where pa.workspace_id = att.workspace_id
                and pa.status = 'waiting'
                and (v.id = any(pa.artefact_version_ids) or pa.sources @> cited.source)
           )
        ) then 'elsewhere'
        when att.has_newer_version then 'newer_version'
      end as reason
      from attached att
  )
  select u.place, u.artefact_id, u.filename,
      case when private.current_principal_kind() = 'external-contact' and u.reason in ('task', 'message', 'approval')
        then 'elsewhere' else u.reason end,
      case when u.reason = 'other_person' then u.other_uploader_id end
    from used u
   order by u.place
$$;

create or replace function private.close_files_of_message_in_tx(
  p_message_id uuid,
  p_version_ids uuid[],
  p_keep_because text,
  p_only_artefact_ids uuid[]
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_files jsonb;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  with fates as materialized (
    select f.place, f.artefact_id, f.filename, coalesce(f.stays_because, p_keep_because,
        case when f.artefact_id <> all(p_only_artefact_ids) then 'kept' end) as stays_because
      from private.find_file_fates(p_message_id, p_version_ids) f
  ), closed as (
    update public.artefacts a
       set revoked_at = v_now,
           revoked_by_participant_id = private.current_participant_id(),
           revoke_reason = 'The message with this file was deleted',
           updated_at = v_now
     where a.workspace_id = private.current_workspace_id()
       and a.id in (select f.artefact_id from fates f where f.stays_because is null)
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'artefactId', f.artefact_id, 'filename', f.filename, 'staysBecause', f.stays_because) order by f.place), '[]'::jsonb)
    into v_files
    from fates f;
  return v_files;
end;
$$;

create or replace function private.delete_message_with_files_in_tx(
  p_conversation_id uuid,
  p_message_id uuid,
  p_delete_files boolean,
  p_only_artefact_ids uuid[]
)
returns table (
  outcome text,
  message_id uuid,
  sequence bigint,
  deleted_at timestamptz,
  deleted_by_participant_id uuid,
  already_deleted boolean,
  files jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_version_ids uuid[];
begin
  v_version_ids := array(
    select (b.value ->> 'versionId')::uuid
      from public.messages m
      cross join lateral pg_catalog.jsonb_array_elements(m.blocks) with ordinality b
     where m.workspace_id = private.current_workspace_id()
       and m.conversation_id = p_conversation_id
       and m.id = p_message_id
       and m.kind = 'message'
       and b.value ->> 'type' = 'artefact_ref'
     order by b.ordinality
  );
  select d.outcome, d.message_id, d.sequence, d.deleted_at, d.deleted_by_participant_id, d.already_deleted
    into outcome, message_id, sequence, deleted_at, deleted_by_participant_id, already_deleted
    from private.delete_message_in_tx(p_conversation_id, p_message_id) d;
  files := '[]'::jsonb;
  if outcome = 'ok' and not already_deleted and v_version_ids <> '{}'::uuid[] then
    files := private.close_files_of_message_in_tx(p_message_id, v_version_ids, case
      when p_delete_files is not true then 'kept'
      when private.has_scope('artefacts:write') is not true then 'no_right'
    end, p_only_artefact_ids);
  end if;
  return next;
end;
$$;

create or replace function private.preview_message_deletion_in_tx(p_conversation_id uuid, p_message_id uuid)
returns table (artefact_id uuid, filename text, stays_because text, uploaded_by_participant_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select f.artefact_id, f.filename, f.stays_because, f.uploaded_by_participant_id
    from public.messages m
    cross join lateral private.find_file_fates(m.id, array(
      select (b.value ->> 'versionId')::uuid
        from pg_catalog.jsonb_array_elements(m.blocks) with ordinality b
       where b.value ->> 'type' = 'artefact_ref'
       order by b.ordinality
    )) f
   where private.is_active_principal()
     and private.has_scope('messages:read')
     and private.is_conversation_member(private.current_workspace_id(), p_conversation_id)
     and m.workspace_id = private.current_workspace_id()
     and m.conversation_id = p_conversation_id
     and m.id = p_message_id
     and m.deleted_at is null
     and (private.current_principal_kind() is distinct from 'external-contact'
       or private.is_message_visible_to_principal(m.workspace_id, m.conversation_id, m.id))
   order by f.place
$$;

grant create on schema private to nech_knowledge_writer, nech_compliance_writer, nech_message_writer;
alter function private.hash_message_content(jsonb, uuid[]) owner to nech_knowledge_writer;
alter function private.lock_files_of_message_in_tx(uuid, uuid) owner to nech_compliance_writer;
alter function private.find_file_fates(uuid, uuid[]) owner to nech_compliance_writer;
alter function private.close_files_of_message_in_tx(uuid, uuid[], text, uuid[]) owner to nech_compliance_writer;
alter function private.delete_message_with_files_in_tx(uuid, uuid, boolean, uuid[]) owner to nech_message_writer;
alter function private.preview_message_deletion_in_tx(uuid, uuid) owner to nech_message_writer;
revoke create on schema private from nech_knowledge_writer, nech_compliance_writer, nech_message_writer;

revoke all on function
  private.hash_message_content(jsonb, uuid[]),
  private.lock_files_of_message_in_tx(uuid, uuid),
  private.find_file_fates(uuid, uuid[]),
  private.close_files_of_message_in_tx(uuid, uuid[], text, uuid[]),
  private.delete_message_with_files_in_tx(uuid, uuid, boolean, uuid[]),
  private.preview_message_deletion_in_tx(uuid, uuid)
  from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime;

grant execute on function util.extract_message_blocks_text(jsonb) to nech_knowledge_writer;
grant execute on function private.lock_files_of_message_in_tx(uuid, uuid) to nech_message_writer;
grant execute on function private.find_file_fates(uuid, uuid[]) to nech_message_writer;
grant execute on function private.close_files_of_message_in_tx(uuid, uuid[], text, uuid[]) to nech_message_writer;
grant execute on function private.delete_message_with_files_in_tx(uuid, uuid, boolean, uuid[]) to nech_tenant;
grant execute on function private.preview_message_deletion_in_tx(uuid, uuid) to nech_tenant;

reset lock_timeout;
