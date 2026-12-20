alter table public.invitations
  add column if not exists access_mode text not null default 'api',
  add column if not exists pinned_thread_root_id uuid null,
  add column if not exists authorized_by_participant_id uuid null,
  add column if not exists hard_expires_at timestamptz null;

update public.invitations
   set authorized_by_participant_id = created_by_participant_id
 where authorized_by_participant_id is null;

alter table public.invitations
  alter column authorized_by_participant_id set not null;

alter table public.invitations
  drop constraint if exists invitations_history_mode_check,
  drop constraint if exists invitations_credential_ttl_check,
  drop constraint if exists invitations_access_mode_check,
  drop constraint if exists invitations_web_view_ttl_check,
  drop constraint if exists invitations_hard_expiry_check,
  drop constraint if exists invitations_thread_only_root_check,
  drop constraint if exists invitations_authorizer_fkey,
  drop constraint if exists invitations_pinned_root_fkey;

alter table public.invitations
  add constraint invitations_history_mode_check
    check (history_mode in ('none', 'selected', 'authorised', 'thread_only')),
  add constraint invitations_credential_ttl_check
    check (credential_ttl_seconds is null or credential_ttl_seconds between 3600 and 31536000),
  add constraint invitations_access_mode_check
    check (access_mode in ('api', 'web_view')),
  add constraint invitations_web_view_ttl_check
    check (access_mode <> 'web_view'
      or (credential_ttl_seconds is not null and credential_ttl_seconds between 3600 and 604800)),
  add constraint invitations_hard_expiry_check
    check ((access_mode = 'web_view') = (hard_expires_at is not null)
      and (hard_expires_at is null
        or (hard_expires_at = expires_at and hard_expires_at <= created_at + interval '7 days'))),
  add constraint invitations_thread_only_root_check
    check ((history_mode = 'thread_only') = (pinned_thread_root_id is not null)
      and (history_mode <> 'thread_only' or cardinality(selected_root_message_ids) = 0)),
  add constraint invitations_authorizer_fkey
    foreign key (workspace_id, authorized_by_participant_id)
    references public.participants (workspace_id, id) on delete restrict,
  add constraint invitations_pinned_root_fkey
    foreign key (workspace_id, conversation_id, pinned_thread_root_id)
    references public.messages (workspace_id, conversation_id, id) on delete restrict;

alter table public.contacts
  add column if not exists hard_expires_at timestamptz null;

create or replace function private.guard_contact_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if current_user <> 'postgres' and new.status not in ('pending_approval', 'active') then
      raise exception 'invalid initial contact status' using errcode = '23514';
    end if;
    return new;
  end if;
  if (old.status = 'revoked' and to_jsonb(old) - 'updated_at' <> to_jsonb(new) - 'updated_at')
     or (old.id, old.workspace_id, old.participant_id, old.invitation_id, old.conversation_id,
         old.external_identifier, old.created_by_participant_id, old.hard_expires_at) is distinct from
        (new.id, new.workspace_id, new.participant_id, new.invitation_id, new.conversation_id,
         new.external_identifier, new.created_by_participant_id, new.hard_expires_at) then
    raise exception 'immutable contact' using errcode = '23514';
  end if;
  if old.revoked_at is null and new.revoked_at is not null then
    new.status := 'revoked';
  end if;
  if old.status is distinct from new.status then
    if (old.status, new.status) not in (('pending_approval', 'active'), ('active', 'blocked'),
        ('blocked', 'active'), ('pending_approval', 'revoked'), ('active', 'revoked'), ('blocked', 'revoked')) then
      raise exception 'invalid contact transition' using errcode = '23514';
    end if;
    if new.status = 'revoked' or old.status = 'blocked' then
      new.blocked_at := null;
      new.blocked_by_participant_id := null;
    end if;
  end if;
  return new;
end $$;

alter table public.conversation_members
  add column if not exists pinned_thread_root_id uuid null;

alter table public.conversation_members
  drop constraint if exists conversation_members_history_mode_check,
  drop constraint if exists conversation_members_thread_only_root_check,
  drop constraint if exists conversation_members_pinned_root_fkey;

alter table public.conversation_members
  add constraint conversation_members_history_mode_check
    check (history_mode in ('none', 'selected', 'authorised', 'thread_only')),
  add constraint conversation_members_thread_only_root_check
    check ((history_mode = 'thread_only') = (pinned_thread_root_id is not null)),
  add constraint conversation_members_pinned_root_fkey
    foreign key (workspace_id, conversation_id, pinned_thread_root_id)
    references public.messages (workspace_id, conversation_id, id) on delete restrict;

create or replace function private.default_member_history_window()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.role <> 'guest' then
    new.history_mode := 'authorised';
    new.history_floor_sequence := 0;
    new.pinned_thread_root_id := null;
    return new;
  end if;
  if current_user in ('nech_connect_writer', 'postgres') then
    if new.history_mode is null or new.history_floor_sequence is null then
      raise exception 'guest window needs explicit values' using errcode = '22023';
    end if;
    if (new.history_mode = 'thread_only') <> (new.pinned_thread_root_id is not null) then
      raise exception 'thread_only membership requires pinned_thread_root_id' using errcode = '22023';
    end if;
    return new;
  end if;
  perform private.lock_active_guest_contact(new.workspace_id, new.participant_id);
  new.history_mode := 'none';
  new.pinned_thread_root_id := null;
  new.history_floor_sequence := private.lock_guest_window_head(new.workspace_id, new.conversation_id);
  return new;
end $$;

grant select (access_mode, pinned_thread_root_id, authorized_by_participant_id, hard_expires_at)
  on table public.invitations to nech_tenant;
grant select (pinned_thread_root_id)
  on table public.conversation_members to nech_tenant;
grant select (hard_expires_at)
  on table public.contacts to nech_tenant;

create or replace function private.participant_scopes()
returns text[] language sql immutable security invoker set search_path = '' as $$
  select array[
    'messages:send','messages:read','channels:write','conversations:write',
    'requests:read','requests:write','artefacts:read','artefacts:write',
    'handoffs:read','handoffs:write','knowledge:read','knowledge:write',
    'memory:read','memory:write','approvals:read','approvals:write',
    'invitations:write'
  ]::text[]
$$;

create or replace function private.can_participant_manage_channel(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_participant_id uuid
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_conv_kind text;
  v_actor_kind text;
  v_actor_role text;
begin
  if p_workspace_id is null
     or p_conversation_id is null
     or p_participant_id is null
     or p_workspace_id is distinct from private.current_workspace_id() then
    return false;
  end if;

  select p.kind, p.role
    into v_actor_kind, v_actor_role
    from public.participants p
   where p.workspace_id = p_workspace_id
     and p.id = p_participant_id
     and p.revoked_at is null;

  if not found or v_actor_kind <> 'human' then
    return false;
  end if;

  select c.kind
    into v_conv_kind
    from public.conversations c
   where c.workspace_id = p_workspace_id
     and c.id = p_conversation_id;

  if not found or v_conv_kind not in ('public_channel', 'private_channel') then
    return false;
  end if;

  if exists (
    select 1
      from public.conversation_members cm
     where cm.workspace_id = p_workspace_id
       and cm.conversation_id = p_conversation_id
       and cm.participant_id = p_participant_id
       and cm.role = 'owner'
       and cm.revoked_at is null
  ) then
    return true;
  end if;

  return v_conv_kind = 'public_channel' and v_actor_role in ('owner', 'admin');
end;
$$;

create or replace function private.agent_can_manage_share_link(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_agent_participant_id uuid,
  p_authorized_by_participant_id uuid
)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select p_workspace_id is not null
     and p_conversation_id is not null
     and p_agent_participant_id is not null
     and p_authorized_by_participant_id is not null
     and p_workspace_id = private.current_workspace_id()
     and exists (
       select 1
         from public.participants a
        where a.workspace_id = p_workspace_id
          and a.id = p_agent_participant_id
          and a.kind = 'agent'
          and a.revoked_at is null
          and a.owner_participant_id = p_authorized_by_participant_id
     )
     and exists (
       select 1
         from public.conversation_members cm
        where cm.workspace_id = p_workspace_id
          and cm.conversation_id = p_conversation_id
          and cm.participant_id = p_agent_participant_id
          and cm.revoked_at is null
     )
     and private.can_participant_manage_channel(
       p_workspace_id,
       p_conversation_id,
       p_authorized_by_participant_id
     )
$$;

drop policy if exists invitations_select_manager on public.invitations;
create policy invitations_select_manager on public.invitations for select to nech_tenant
  using (
    workspace_id = private.current_workspace_id()
    and (
      (
        private.current_principal_kind() = 'human'
        and private.can_manage_channel(workspace_id, conversation_id)
      )
      or (
        private.current_principal_kind() = 'machine'
        and private.has_scope('invitations:write')
        and access_mode = 'web_view'
        and created_by_participant_id = private.current_participant_id()
        and private.agent_can_manage_share_link(
          workspace_id,
          conversation_id,
          created_by_participant_id,
          authorized_by_participant_id
        )
      )
    )
  );

create or replace function private.is_approval_in_member_window(
  p_workspace_id uuid,
  p_participant_id uuid,
  p_approval_id uuid
)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.approvals a
      join public.conversation_members cm on cm.workspace_id = a.workspace_id and cm.conversation_id = a.conversation_id
       and cm.participant_id = p_participant_id and cm.revoked_at is null
     where a.workspace_id = p_workspace_id and a.id = p_approval_id
       and not exists (
         select 1 from (values
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.approval_id = a.id and m.kind = 'approval_request'), true),
           ((select m.id from public.messages m where m.workspace_id = a.workspace_id and m.request_id = a.request_id and m.kind = 'request'), a.request_id is not null),
           ((select h.origin_message_id from public.handoffs h where h.workspace_id = a.workspace_id and h.id = a.handoff_id), a.handoff_id is not null)
         ) as anchor(id, required)
         where anchor.required and not exists (
           select 1 from public.messages origin
             join public.messages root on root.workspace_id = origin.workspace_id and root.conversation_id = origin.conversation_id
              and root.id = coalesce(origin.thread_root_message_id, origin.id)
            where origin.workspace_id = a.workspace_id and origin.conversation_id = a.conversation_id and origin.id = anchor.id
              and (
                case when cm.history_mode = 'thread_only' then
                  root.id = cm.pinned_thread_root_id
                else
                  (root.sequence > cm.history_floor_sequence or exists (
                    select 1 from private.contact_history_selections s where s.workspace_id = a.workspace_id
                      and s.conversation_id = a.conversation_id and s.participant_id = p_participant_id and s.root_message_id = root.id))
                end
              )))
       and (a.artefact_version_id is null or exists (
         select 1 from public.artefact_versions v join public.artefacts ar on ar.workspace_id = v.workspace_id and ar.id = v.artefact_id
          where v.workspace_id = a.workspace_id and v.id = a.artefact_version_id and ar.conversation_id = a.conversation_id
            and private.is_artefact_in_member_window(p_workspace_id, ar.conversation_id, p_participant_id, ar.id))))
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
       and (m.approval_id is null or private.is_approval_in_member_window(m.workspace_id, p_participant_id, m.approval_id))
       and (
         case when cm.history_mode = 'thread_only' then
           r.id = cm.pinned_thread_root_id
         else
           (r.sequence > cm.history_floor_sequence
            or exists (select 1 from private.contact_history_selections s
                        where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                          and s.participant_id = cm.participant_id and s.root_message_id = r.id))
         end
       )
       and (m.request_id is null or m.kind = 'request' or exists (
             select 1 from public.messages om
               join public.messages origin_root
                 on origin_root.workspace_id = om.workspace_id and origin_root.conversation_id = om.conversation_id
                and origin_root.id = coalesce(om.thread_root_message_id, om.id)
              where om.workspace_id = m.workspace_id and om.conversation_id = m.conversation_id
                and om.request_id = m.request_id and om.kind = 'request'
                and (
                  case when cm.history_mode = 'thread_only' then
                    origin_root.id = cm.pinned_thread_root_id
                  else
                    (origin_root.sequence > cm.history_floor_sequence or exists (
                      select 1 from private.contact_history_selections s
                       where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                         and s.participant_id = cm.participant_id and s.root_message_id = origin_root.id))
                  end
                )))
       and (m.kind not in ('knowledge_request', 'knowledge_response') or m.causation_id is null or exists (
             select 1 from public.messages om
               join public.messages origin_root
                 on origin_root.workspace_id = om.workspace_id and origin_root.conversation_id = om.conversation_id
                and origin_root.id = coalesce(om.thread_root_message_id, om.id)
              where om.workspace_id = m.workspace_id and om.conversation_id = m.conversation_id
                and om.id = m.causation_id
                and (
                  case when cm.history_mode = 'thread_only' then
                    origin_root.id = cm.pinned_thread_root_id
                  else
                    (origin_root.sequence > cm.history_floor_sequence or exists (
                      select 1 from private.contact_history_selections s
                       where s.workspace_id = cm.workspace_id and s.conversation_id = cm.conversation_id
                         and s.participant_id = cm.participant_id and s.root_message_id = origin_root.id))
                  end
                ))));
$$;

create or replace function private.is_artefact_in_member_window(p_ws uuid, p_conv uuid, p_member uuid, p_id uuid)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.artefacts a
      join public.conversation_members cm on cm.workspace_id = a.workspace_id
        and cm.conversation_id = a.conversation_id and cm.participant_id = p_member and cm.revoked_at is null
     where a.workspace_id = p_ws and a.conversation_id = p_conv and a.id = p_id
       and (a.restricted_to_participant_id is null or a.restricted_to_participant_id = p_member)
       and (
         case when cm.history_mode = 'thread_only' then
           (
             (a.created_by_participant_id = p_member
               and a.source_message_id is null
               and a.request_id is null
               and not exists (
                 select 1 from private.message_artefact_refs r
                  where r.workspace_id = p_ws and r.artefact_id = a.id
                    and not private.is_message_in_member_window(p_ws, r.conversation_id, p_member, r.message_id)))
             or private.is_message_in_member_window(p_ws, p_conv, p_member, a.source_message_id)
             or exists (select 1 from public.messages m where m.workspace_id = p_ws and m.conversation_id = p_conv
               and m.request_id = a.request_id and m.kind = 'request'
               and private.is_message_in_member_window(p_ws, p_conv, p_member, m.id))
             or exists (select 1 from private.message_artefact_refs r
               where r.workspace_id = p_ws and r.artefact_id = a.id
                 and private.is_message_in_member_window(p_ws, r.conversation_id, p_member, r.message_id))
           )
         else
           (a.restricted_to_participant_id = p_member or a.created_by_participant_id = p_member
             or cm.history_mode = 'authorised'
             or private.is_message_in_member_window(p_ws, p_conv, p_member, a.source_message_id)
             or exists (select 1 from public.messages m where m.workspace_id = p_ws and m.conversation_id = p_conv
               and m.request_id = a.request_id and m.kind = 'request'
               and private.is_message_in_member_window(p_ws, p_conv, p_member, m.id))
             or exists (select 1 from private.message_artefact_refs r
               where r.workspace_id = p_ws and r.artefact_id = a.id
                 and private.is_message_in_member_window(p_ws, r.conversation_id, p_member, r.message_id)))
         end
       ))
$$;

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

drop function if exists private.prepare_invitation_in_tx(
  uuid, text, text[], text, uuid[], uuid, boolean, boolean, integer, integer, text
);

create or replace function private.prepare_invitation_in_tx(
  p_conversation_id uuid,
  p_access_mode text,
  p_scopes text[],
  p_history_mode text,
  p_selected_root_message_ids uuid[],
  p_pinned_thread_root_id uuid,
  p_topic text,
  p_require_approval boolean,
  p_credential_ttl_seconds integer,
  p_expires_in_seconds integer,
  p_note text
)
returns table (
  outcome text,
  authorized_by_participant_id uuid,
  actor_display_name text,
  owner_display_name text,
  is_agent_caller boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  pkind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  roots uuid[] := coalesce(p_selected_root_message_ids, '{}');
  v_mode text := coalesce(p_access_mode, 'api');
  v_has_topic boolean := (p_topic is not null);
  v_actor public.participants%rowtype;
  v_owner public.participants%rowtype;
  v_locked_owner_id uuid;
  v_preview_actor_name text;
  v_preview_owner_name text;
  v_topic_blocks jsonb := '[]'::jsonb;
  v_notice_blocks jsonb := '[]'::jsonb;
  v_inline_candidate_ids uuid[] := '{}'::uuid[];
  v_lock_pids uuid[];
  v_now timestamptz;
begin
  if w is null or actor is null or pkind not in ('human', 'machine') or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;

  if v_mode not in ('api', 'web_view')
     or p_scopes is null or cardinality(p_scopes) not between 1 and 12
     or not ('messages:read' = any(p_scopes)) or not p_scopes <@ private.contact_scopes()
     or p_require_approval is null
     or (p_topic is not null and btrim(p_topic) = '')
     or p_history_mode is null or p_history_mode not in ('none', 'selected', 'authorised', 'thread_only')
     or (p_history_mode = 'selected') <> (cardinality(roots) > 0) or cardinality(roots) > 50
     or (v_has_topic and (p_history_mode <> 'thread_only' or p_pinned_thread_root_id is not null or cardinality(roots) > 0))
     or (not v_has_topic and (p_history_mode = 'thread_only') <> (p_pinned_thread_root_id is not null))
     or (p_history_mode = 'thread_only' and cardinality(roots) > 0)
     or (v_mode = 'web_view' and (p_credential_ttl_seconds is null or p_credential_ttl_seconds not between 3600 and 604800
          or p_expires_in_seconds is null or p_expires_in_seconds <> p_credential_ttl_seconds))
     or (v_mode = 'api' and ((p_credential_ttl_seconds is not null and p_credential_ttl_seconds not between 3600 and 31536000)
          or p_expires_in_seconds is null or p_expires_in_seconds not between 1 and 604800))
     or char_length(btrim(p_note)) not between 1 and 500 then
    outcome := 'invalid_input'; return next; return;
  end if;

  if pkind = 'machine' then
    if not private.has_scope('invitations:write') or v_mode <> 'web_view' then
      outcome := 'forbidden'; return next; return;
    end if;
    if not p_require_approval then
      outcome := 'agent_approval_required'; return next; return;
    end if;
    if p_history_mode not in ('thread_only', 'none') then
      outcome := 'invalid_input'; return next; return;
    end if;
  end if;

  perform pg_advisory_xact_lock(9170, hashtext(w::text));

  if pkind = 'machine' then
    if v_credential_id is null or not private.lock_active_credential(w, v_credential_id) then
      outcome := 'forbidden'; return next; return;
    end if;
    if v_connection_id is null or not private.lock_active_connection(w, v_connection_id) then
      outcome := 'forbidden'; return next; return;
    end if;
    if not private.has_scope('invitations:write') then
      outcome := 'forbidden'; return next; return;
    end if;
  end if;

  select * into v_actor from public.participants p where p.workspace_id = w and p.id = actor;
  if not found or v_actor.revoked_at is not null then
    outcome := 'forbidden'; return next; return;
  end if;
  v_preview_actor_name := v_actor.display_name;

  if pkind = 'machine' then
    if v_actor.kind <> 'agent' or v_actor.owner_participant_id is null then
      outcome := 'forbidden'; return next; return;
    end if;
    v_locked_owner_id := v_actor.owner_participant_id;
    select * into v_owner from public.participants p
     where p.workspace_id = w and p.id = v_locked_owner_id
       and p.kind = 'human' and p.revoked_at is null;
    if not found then outcome := 'forbidden'; return next; return; end if;
    v_preview_owner_name := v_owner.display_name;
  else
    v_locked_owner_id := actor;
    v_owner := v_actor;
    v_preview_owner_name := v_actor.display_name;
  end if;

  if v_has_topic then
    v_topic_blocks := jsonb_build_array(
      jsonb_build_object('type', 'text', 'text', btrim(p_topic))
    );
  end if;
  if pkind = 'machine' then
    v_notice_blocks := jsonb_build_array(
      jsonb_build_object(
        'type', 'text',
        'text',
        'Risky external Share Link created by '
          || coalesce(v_preview_actor_name, 'Agent')
          || ' (authorized by '
          || coalesce(v_preview_owner_name, 'Owner')
          || ').'
      )
    );
  end if;

  if jsonb_array_length(v_topic_blocks) > 0 or jsonb_array_length(v_notice_blocks) > 0 then
    select coalesce(pg_catalog.array_agg(distinct cid order by cid asc), '{}'::uuid[])
      into v_inline_candidate_ids
      from (
        with extracted as (
          select t.token_kind, t.handle, t.participant_id
            from private.extract_inline_mention_tokens(v_topic_blocks, 50) as t
           where jsonb_array_length(v_topic_blocks) > 0
          union all
          select t.token_kind, t.handle, t.participant_id
            from private.extract_inline_mention_tokens(v_notice_blocks, 50) as t
           where jsonb_array_length(v_notice_blocks) > 0
        )
        select p.id as cid
          from extracted as tok
          join public.participants p
            on p.workspace_id = w
           and tok.token_kind = 'handle'
           and p.handle = tok.handle
        union
        select tok.participant_id as cid
          from extracted as tok
         where tok.token_kind = 'id'
           and tok.participant_id is not null
      ) as cands;

    if coalesce(cardinality(v_inline_candidate_ids), 0) > 0 then
      perform 1
        from public.contacts ct
       where ct.workspace_id = w
         and ct.participant_id = any(v_inline_candidate_ids)
       order by ct.id::text asc
       for share;
    end if;
  end if;

  select pg_catalog.array_agg(distinct pid order by pid asc)
    into v_lock_pids
    from pg_catalog.unnest(
      array[actor, v_locked_owner_id] || v_inline_candidate_ids
    ) as pid
   where pid is not null;

  perform 1 from public.participants p where p.workspace_id = w and p.id = any(v_lock_pids) order by p.id::text asc for share;

  select * into v_actor from public.participants p where p.workspace_id = w and p.id = actor and p.revoked_at is null;
  if not found then outcome := 'forbidden'; return next; return; end if;

  if pkind = 'machine' then
    if v_actor.kind <> 'agent'
       or v_actor.owner_participant_id is null
       or v_actor.owner_participant_id is distinct from v_locked_owner_id then
      outcome := 'forbidden'; return next; return;
    end if;
    select * into v_owner from public.participants p where p.workspace_id = w and p.id = v_locked_owner_id
       and p.kind = 'human' and p.revoked_at is null;
    if not found then outcome := 'forbidden'; return next; return; end if;
    if v_actor.display_name is distinct from v_preview_actor_name
       or v_owner.display_name is distinct from v_preview_owner_name then
      raise exception 'participant changed concurrently' using errcode = '40001';
    end if;
  else
    v_owner := v_actor;
  end if;

  if v_has_topic or pkind = 'machine' then
    perform 1 from public.conversations c where c.workspace_id = w and c.id = p_conversation_id
      and c.kind in ('public_channel', 'private_channel') and c.archived_at is null for no key update;
  else
    perform 1 from public.conversations c where c.workspace_id = w and c.id = p_conversation_id
      and c.kind in ('public_channel', 'private_channel') and c.archived_at is null for share;
  end if;
  if not found then outcome := 'conversation_unavailable'; return next; return; end if;

  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = p_conversation_id
    and cm.participant_id = any(v_lock_pids) order by cm.participant_id::text asc for share;

  if pkind = 'machine' then
    if not private.agent_can_manage_share_link(w, p_conversation_id, actor, v_owner.id) then
      outcome := 'forbidden'; return next; return;
    end if;
  else
    if not private.can_manage_channel(w, p_conversation_id) then
      outcome := 'forbidden'; return next; return;
    end if;
  end if;

  if cardinality(roots) <> (select count(*) from public.messages m where m.workspace_id = w
       and m.conversation_id = p_conversation_id and m.id = any(roots) and m.thread_root_message_id is null) then
    outcome := 'root_unavailable'; return next; return;
  end if;

  if p_pinned_thread_root_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = w and m.conversation_id = p_conversation_id
      and m.id = p_pinned_thread_root_id and m.thread_root_message_id is null
  ) then
    outcome := 'root_unavailable'; return next; return;
  end if;

  v_now := clock_timestamp();
  if (select count(*) from public.invitations i where i.workspace_id = w
        and i.revoked_at is null and i.redeemed_at is null and i.expires_at > v_now)
     >= (select l.max_pending_invitations from private.connect_limits(w) l) then
    outcome := 'quota_exceeded'; return next; return;
  end if;

  outcome := 'ready';
  authorized_by_participant_id := v_owner.id;
  actor_display_name := v_actor.display_name;
  owner_display_name := v_owner.display_name;
  is_agent_caller := (pkind = 'machine');
  return next;
end;
$$;

create or replace function private.create_invitation_in_tx(
  p_conversation_id uuid, p_token_hash text, p_scopes text[], p_history_mode text,
  p_selected_root_message_ids uuid[], p_require_approval boolean, p_credential_ttl_seconds integer,
  p_expires_in_seconds integer, p_note text, p_access_mode text,
  p_pinned_thread_root_id uuid)
returns table (outcome text, invitation_id uuid)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  pkind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  v_mode text := coalesce(p_access_mode, 'api');
  v_now timestamptz;
  v_hard_expires timestamptz;
  v_expires_at timestamptz;
  roots uuid[] := coalesce(p_selected_root_message_ids, '{}');
  v_actor public.participants%rowtype;
  v_owner public.participants%rowtype;
  v_locked_owner_id uuid;
  v_lock_pids uuid[];
begin
  if w is null or actor is null or pkind not in ('human', 'machine') or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or v_mode not in ('api', 'web_view')
     or p_scopes is null or cardinality(p_scopes) not between 1 and 12
     or not ('messages:read' = any(p_scopes)) or not p_scopes <@ private.contact_scopes()
     or p_require_approval is null
     or p_history_mode is null or p_history_mode not in ('none', 'selected', 'authorised', 'thread_only')
     or (p_history_mode = 'selected') <> (cardinality(roots) > 0) or cardinality(roots) > 50
     or (p_history_mode = 'thread_only') <> (p_pinned_thread_root_id is not null)
     or (p_history_mode = 'thread_only' and cardinality(roots) > 0)
     or (v_mode = 'web_view' and (p_credential_ttl_seconds is null or p_credential_ttl_seconds not between 3600 and 604800
          or p_expires_in_seconds is null or p_expires_in_seconds <> p_credential_ttl_seconds))
     or (v_mode = 'api' and ((p_credential_ttl_seconds is not null and p_credential_ttl_seconds not between 3600 and 31536000)
          or p_expires_in_seconds is null or p_expires_in_seconds not between 1 and 604800))
     or char_length(btrim(p_note)) not between 1 and 500 then
    outcome := 'invalid_input'; return next; return;
  end if;

  if pkind = 'machine' then
    if not private.has_scope('invitations:write') or v_mode <> 'web_view' then
      outcome := 'forbidden'; return next; return;
    end if;
    if not p_require_approval then
      outcome := 'agent_approval_required'; return next; return;
    end if;
    if p_history_mode not in ('thread_only', 'none') then
      outcome := 'invalid_input'; return next; return;
    end if;
  end if;

  perform pg_advisory_xact_lock(9170, hashtext(w::text));

  if pkind = 'machine' then
    if v_credential_id is null or not private.lock_active_credential(w, v_credential_id) then
      outcome := 'forbidden'; return next; return;
    end if;
    if v_connection_id is null or not private.lock_active_connection(w, v_connection_id) then
      outcome := 'forbidden'; return next; return;
    end if;
    if not private.has_scope('invitations:write') then
      outcome := 'forbidden'; return next; return;
    end if;
  end if;

  select * into v_actor from public.participants p where p.workspace_id = w and p.id = actor;
  if not found or v_actor.revoked_at is not null then
    outcome := 'forbidden'; return next; return;
  end if;

  if pkind = 'machine' then
    if v_actor.kind <> 'agent' or v_actor.owner_participant_id is null then
      outcome := 'forbidden'; return next; return;
    end if;
    v_locked_owner_id := v_actor.owner_participant_id;
    select array_agg(distinct pid order by pid asc) into v_lock_pids
      from unnest(array[actor, v_locked_owner_id]) as pid;
  else
    v_locked_owner_id := actor;
    v_lock_pids := array[actor];
  end if;

  perform 1 from public.participants p where p.workspace_id = w and p.id = any(v_lock_pids) order by p.id::text asc for share;

  select * into v_actor from public.participants p where p.workspace_id = w and p.id = actor and p.revoked_at is null;
  if not found then outcome := 'forbidden'; return next; return; end if;

  if pkind = 'machine' then
    if v_actor.kind <> 'agent'
       or v_actor.owner_participant_id is null
       or v_actor.owner_participant_id is distinct from v_locked_owner_id then
      outcome := 'forbidden'; return next; return;
    end if;
    select * into v_owner from public.participants p where p.workspace_id = w and p.id = v_locked_owner_id
       and p.kind = 'human' and p.revoked_at is null;
    if not found then outcome := 'forbidden'; return next; return; end if;
  else
    v_owner := v_actor;
  end if;

  perform 1 from public.conversations c where c.workspace_id = w and c.id = p_conversation_id
    and c.kind in ('public_channel', 'private_channel') and c.archived_at is null for share;
  if not found then outcome := 'conversation_unavailable'; return next; return; end if;

  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = p_conversation_id
    and cm.participant_id = any(v_lock_pids) order by cm.participant_id::text asc for share;

  if pkind = 'machine' then
    if not private.agent_can_manage_share_link(w, p_conversation_id, actor, v_owner.id) then
      outcome := 'forbidden'; return next; return;
    end if;
  else
    if not private.can_manage_channel(w, p_conversation_id) then
      outcome := 'forbidden'; return next; return;
    end if;
  end if;

  if cardinality(roots) <> (select count(*) from public.messages m where m.workspace_id = w
       and m.conversation_id = p_conversation_id and m.id = any(roots) and m.thread_root_message_id is null) then
    outcome := 'root_unavailable'; return next; return;
  end if;

  if p_pinned_thread_root_id is not null and not exists (
    select 1 from public.messages m where m.workspace_id = w and m.conversation_id = p_conversation_id
      and m.id = p_pinned_thread_root_id and m.thread_root_message_id is null
  ) then
    outcome := 'root_unavailable'; return next; return;
  end if;

  v_now := clock_timestamp();
  if (select count(*) from public.invitations i where i.workspace_id = w
        and i.revoked_at is null and i.redeemed_at is null and i.expires_at > v_now)
     >= (select l.max_pending_invitations from private.connect_limits(w) l) then
    outcome := 'quota_exceeded'; return next; return;
  end if;

  v_hard_expires := case
    when v_mode = 'web_view' then v_now + make_interval(secs => p_credential_ttl_seconds)
    else null
  end;
  v_expires_at := coalesce(v_hard_expires, v_now + make_interval(secs => p_expires_in_seconds));

  insert into public.invitations (
    workspace_id, conversation_id, created_by_participant_id, authorized_by_participant_id,
    access_mode, token_hash, scopes, history_mode, selected_root_message_ids,
    pinned_thread_root_id, require_approval, credential_ttl_seconds, hard_expires_at,
    note, expires_at, created_at, updated_at
  ) values (
    w, p_conversation_id, actor, v_owner.id,
    v_mode, p_token_hash, p_scopes, p_history_mode, roots,
    p_pinned_thread_root_id, p_require_approval, p_credential_ttl_seconds, v_hard_expires,
    btrim(p_note), v_expires_at, v_now, v_now
  ) returning id into invitation_id;

  perform private.record_connect_audit(
    w, actor, 'invitation.created', 'invitation', invitation_id,
    jsonb_build_object(
      'accessMode', v_mode,
      'historyMode', p_history_mode,
      'authorizedByParticipantId', v_owner.id
    )
  );
  outcome := 'created'; return next;
end $$;

create or replace function private.create_invitation_in_tx(
  p_conversation_id uuid, p_token_hash text, p_scopes text[], p_history_mode text,
  p_selected_root_message_ids uuid[], p_require_approval boolean, p_credential_ttl_seconds integer,
  p_expires_in_seconds integer, p_note text)
returns table (outcome text, invitation_id uuid)
language sql volatile security definer set search_path = '' as $$
  select * from private.create_invitation_in_tx(
    p_conversation_id, p_token_hash, p_scopes, p_history_mode,
    p_selected_root_message_ids, p_require_approval, p_credential_ttl_seconds,
    p_expires_in_seconds, p_note, 'api', null
  )
$$;

create or replace function private.revoke_invitation_in_tx(p_invitation_id uuid)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  pkind text := private.current_principal_kind();
  v_credential_id uuid := private.current_credential_id();
  v_connection_id uuid := private.current_connection_id();
  inv public.invitations%rowtype;
  v_lock_pids uuid[];
begin
  if w is null or actor is null or pkind not in ('human', 'machine') or not private.is_active_principal() then
    return query select 'forbidden'::text; return;
  end if;
  if pkind = 'machine' then
    if v_credential_id is null or not private.lock_active_credential(w, v_credential_id) then
      return query select 'forbidden'::text; return;
    end if;
    if v_connection_id is null or not private.lock_active_connection(w, v_connection_id) then
      return query select 'forbidden'::text; return;
    end if;
    if not private.has_scope('invitations:write') then
      return query select 'forbidden'::text; return;
    end if;
  end if;
  select * into inv from public.invitations i where i.workspace_id = w and i.id = p_invitation_id for update;
  if not found then return query select 'not_found'::text; return; end if;

  if pkind = 'machine' then
    if inv.access_mode <> 'web_view' or inv.created_by_participant_id <> actor then
      return query select 'forbidden'::text; return;
    end if;
    select array_agg(distinct pid order by pid asc) into v_lock_pids
      from unnest(array[actor, inv.authorized_by_participant_id]) as pid;
  else
    v_lock_pids := array[actor];
  end if;

  perform 1 from public.participants p where p.workspace_id = w and p.id = any(v_lock_pids) order by p.id::text asc for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = inv.conversation_id
    and cm.participant_id = any(v_lock_pids) order by cm.participant_id::text asc for share;

  if pkind = 'machine' then
    if not private.agent_can_manage_share_link(w, inv.conversation_id, actor, inv.authorized_by_participant_id) then
      return query select 'forbidden'::text; return;
    end if;
  else
    if not private.can_manage_channel(w, inv.conversation_id) then
      return query select 'forbidden'::text; return;
    end if;
  end if;

  if inv.redeemed_at is not null then return query select 'already_redeemed'::text; return; end if;
  if inv.revoked_at is null then
    update public.invitations set revoked_at = clock_timestamp(), revoked_by_participant_id = actor,
      updated_at = clock_timestamp() where id = inv.id;
    perform private.record_connect_audit(w, actor, 'invitation.revoked', 'invitation', inv.id, '{}');
  end if;
  return query select 'revoked'::text;
end $$;

drop function if exists private.preview_invitation(text);
create function private.preview_invitation(p_token_hash text)
returns table (
  inviter_display_name text, inviter_handle text, workspace_name text, conversation_kind text,
  conversation_name text, scopes text[], history_mode text, require_approval boolean, expires_at timestamptz,
  access_mode text, pinned_thread_root_id uuid, hard_expires_at timestamptz
)
language plpgsql volatile security definer set search_path = '' as $$
declare w uuid;
begin
  select i.workspace_id into w from public.invitations i where i.token_hash = p_token_hash;
  if not found then return; end if;
  perform set_config('nech.workspace_id', w::text, true);
  return query select p.display_name, p.handle, ws.name, c.kind, ch.name, i.scopes,
    i.history_mode, i.require_approval, i.expires_at,
    i.access_mode, i.pinned_thread_root_id, i.hard_expires_at
    from public.invitations i
    join public.workspaces ws on ws.id = i.workspace_id
    join public.participants p on p.workspace_id = i.workspace_id and p.id = i.authorized_by_participant_id
    join public.conversations c on c.workspace_id = i.workspace_id and c.id = i.conversation_id
    join public.channels ch on ch.workspace_id = c.workspace_id and ch.conversation_id = c.id
    where i.workspace_id = w and i.token_hash = p_token_hash and i.revoked_at is null
      and i.redeemed_at is null and i.expires_at > clock_timestamp()
      and (i.hard_expires_at is null or i.hard_expires_at > clock_timestamp())
      and c.archived_at is null
      and p.kind = 'human' and p.revoked_at is null
      and ((c.kind = 'public_channel' and p.role in ('owner', 'admin')) or exists (
        select 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = c.id
          and cm.participant_id = p.id and cm.role = 'owner' and cm.revoked_at is null))
      and (
        i.created_by_participant_id = i.authorized_by_participant_id
        or private.agent_can_manage_share_link(w, c.id, i.created_by_participant_id, i.authorized_by_participant_id)
      );
end $$;

create or replace function private.activate_contact_membership_in_tx(p_workspace_id uuid, p_contact_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare grant_row record;
begin
  select ct.participant_id, c.id, i.history_mode, i.selected_root_message_ids, i.pinned_thread_root_id,
    case when i.history_mode = 'authorised' then 0 else c.last_sequence end as floor_sequence
    into strict grant_row from public.contacts ct
    join public.invitations i on i.workspace_id = ct.workspace_id and i.id = ct.invitation_id
    join public.conversations c on c.workspace_id = ct.workspace_id and c.id = ct.conversation_id
   where ct.workspace_id = p_workspace_id and ct.id = p_contact_id and ct.status = 'active';
  if grant_row.history_mode = 'thread_only' then
    if grant_row.pinned_thread_root_id is null or not exists (
      select 1 from public.messages m where m.workspace_id = p_workspace_id
        and m.conversation_id = grant_row.id and m.id = grant_row.pinned_thread_root_id
        and m.thread_root_message_id is null
    ) then
      raise exception 'pinned thread root unavailable' using errcode = '22023';
    end if;
  end if;
  insert into public.conversation_members (
    workspace_id, conversation_id, participant_id, role,
    history_mode, history_floor_sequence, pinned_thread_root_id, last_read_sequence
  ) values (
    p_workspace_id, grant_row.id, grant_row.participant_id, 'guest',
    grant_row.history_mode, grant_row.floor_sequence, grant_row.pinned_thread_root_id, grant_row.floor_sequence
  );
  insert into private.contact_history_selections (workspace_id, conversation_id, participant_id, root_message_id)
    select p_workspace_id, grant_row.id, grant_row.participant_id, r from unnest(grant_row.selected_root_message_ids) r;
end $$;

drop function if exists private.redeem_invitation_in_tx(text, text, text, text, text, text, text, text, text, text, text);
create function private.redeem_invitation_in_tx(
  p_token_hash text, p_idempotency_key text, p_payload_hash text, p_display_name text,
  p_handle text, p_external_identifier text, p_description text, p_domain text, p_domain_challenge text,
  p_credential_token_hash text, p_credential_token_hint text)
returns table (
  outcome text, contact_status text, contact_id uuid, participant_id uuid, handle text,
  workspace_id uuid, conversation_id uuid, scopes text[], history_mode text, credential_expires_at timestamptz,
  access_mode text, pinned_thread_root_id uuid, hard_expires_at timestamptz
)
language plpgsql volatile security definer set search_path = '' as $$
declare
  inv public.invitations%rowtype;
  authorizer public.participants%rowtype;
  conv public.conversations%rowtype;
  v_now timestamptz;
  v_lock_pids uuid[];
  manager boolean;
  requested text;
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_payload_hash is null or p_payload_hash !~ '^[a-f0-9]{64}$'
     or p_credential_token_hash is null or p_credential_token_hash !~ '^[a-f0-9]{64}$'
     or p_credential_token_hint is null or p_credential_token_hint !~ '^[A-Za-z0-9_-]{4}$'
     or p_idempotency_key is null or p_idempotency_key !~ '^[A-Za-z0-9._:-]{16,128}$'
     or p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 80
     or p_external_identifier is null or char_length(btrim(p_external_identifier)) not between 1 and 200
     or char_length(p_description) > 500 or (p_domain is null) <> (p_domain_challenge is null)
     or char_length(p_domain) not between 4 and 253 or p_domain_challenge !~ '^[A-Za-z0-9_-]{43}$'
     or p_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then
    outcome := 'invalid_input'; return next; return;
  end if;
  select * into inv from public.invitations i where i.token_hash = p_token_hash for update;
  if not found then outcome := 'unavailable'; return next; return; end if;
  perform set_config('nech.workspace_id', inv.workspace_id::text, true);
  perform pg_advisory_xact_lock(9170, hashtext(inv.workspace_id::text));
  select * into strict inv from public.invitations i where i.token_hash = p_token_hash;
  v_now := clock_timestamp();
  if inv.redeemed_at is not null then
    outcome := 'unavailable';
    if inv.redeem_idempotency_key = p_idempotency_key and inv.redeem_payload_hash = p_payload_hash then
      select c.status into contact_status from public.contacts c
        where c.workspace_id = inv.workspace_id and c.invitation_id = inv.id;
      if found then outcome := 'already_redeemed'; end if;
    end if;
    return next; return;
  end if;
  if inv.revoked_at is not null or inv.expires_at <= v_now
     or (inv.hard_expires_at is not null and inv.hard_expires_at <= v_now) then
    outcome := 'unavailable'; return next; return;
  end if;

  select array_agg(distinct pid order by pid asc) into v_lock_pids
    from unnest(array[inv.created_by_participant_id, inv.authorized_by_participant_id]) as pid;
  perform 1 from public.participants p where p.workspace_id = inv.workspace_id
    and p.id = any(v_lock_pids) order by p.id for share;

  select * into authorizer from public.participants p where p.workspace_id = inv.workspace_id
     and p.id = inv.authorized_by_participant_id and p.kind = 'human' and p.revoked_at is null;
  if not found then outcome := 'unavailable'; return next; return; end if;

  perform pg_advisory_xact_lock(9092, hashtext(inv.workspace_id::text));
  if inv.require_approval then
    select * into conv from public.conversations c where c.workspace_id = inv.workspace_id and c.id = inv.conversation_id for share;
  else
    select * into conv from public.conversations c where c.workspace_id = inv.workspace_id and c.id = inv.conversation_id for no key update;
  end if;
  if not found or conv.archived_at is not null or conv.kind not in ('public_channel', 'private_channel') then
    outcome := 'unavailable'; return next; return;
  end if;

  perform 1 from public.conversation_members cm where cm.workspace_id = inv.workspace_id
    and cm.conversation_id = conv.id and cm.participant_id = any(v_lock_pids) order by cm.participant_id for share;

  select cm.role = 'owner' and cm.revoked_at is null into manager from public.conversation_members cm
    where cm.workspace_id = inv.workspace_id and cm.conversation_id = conv.id and cm.participant_id = authorizer.id;
  if not coalesce(manager, false) and not (conv.kind = 'public_channel' and authorizer.role in ('owner', 'admin')) then
    outcome := 'unavailable'; return next; return;
  end if;

  if inv.created_by_participant_id <> inv.authorized_by_participant_id then
    if not private.agent_can_manage_share_link(
      inv.workspace_id, conv.id, inv.created_by_participant_id, inv.authorized_by_participant_id
    ) then
      outcome := 'unavailable'; return next; return;
    end if;
  end if;

  if (select count(*) from public.contacts ct where ct.workspace_id = inv.workspace_id and ct.status <> 'revoked')
     >= (select l.max_contacts from private.connect_limits(inv.workspace_id) l) then
    outcome := 'quota_exceeded'; return next; return;
  end if;

  if p_handle ~ '^[a-z0-9][a-z0-9_-]{0,30}[a-z0-9]$'
     and p_handle not in ('all', 'channel', 'everyone', 'here', 'nech', 'system')
     and not exists (select 1 from public.participants p where p.workspace_id = inv.workspace_id and p.handle = p_handle) then
    requested := p_handle;
  end if;

  workspace_id := inv.workspace_id;
  conversation_id := conv.id;
  history_mode := inv.history_mode;
  access_mode := inv.access_mode;
  pinned_thread_root_id := inv.pinned_thread_root_id;
  hard_expires_at := inv.hard_expires_at;
  scopes := inv.scopes;
  contact_status := case when inv.require_approval then 'pending_approval' else 'active' end;
  credential_expires_at := case
    when inv.hard_expires_at is not null then inv.hard_expires_at
    when inv.credential_ttl_seconds is not null then v_now + make_interval(secs => inv.credential_ttl_seconds)
    else null
  end;

  insert into public.participants as p (workspace_id, kind, role, display_name, handle)
    values (inv.workspace_id, 'external_contact', 'contact', btrim(p_display_name), requested)
    returning p.id, p.handle into participant_id, handle;
  insert into public.contacts (workspace_id, participant_id, external_identifier, scopes, status, invitation_id,
    conversation_id, description, domain, domain_challenge, created_by_participant_id, hard_expires_at)
    values (inv.workspace_id, participant_id, btrim(p_external_identifier), inv.scopes, contact_status, inv.id,
      conv.id, p_description, p_domain, p_domain_challenge, authorizer.id, inv.hard_expires_at)
    returning id into contact_id;
  insert into private.credentials (workspace_id, participant_id, contact_id, principal_kind, scopes,
    token_hash, token_prefix, token_hint, expires_at, created_by_participant_id)
    values (inv.workspace_id, participant_id, contact_id, 'external-contact', inv.scopes, p_credential_token_hash,
      'nech_ext_', p_credential_token_hint, credential_expires_at, authorizer.id);
  if not inv.require_approval then perform private.activate_contact_membership_in_tx(inv.workspace_id, contact_id); end if;
  update public.invitations set redeemed_at = v_now, redeem_idempotency_key = p_idempotency_key,
    redeem_payload_hash = p_payload_hash, updated_at = v_now where id = inv.id;
  perform private.record_connect_audit(inv.workspace_id, authorizer.id, 'invitation.redeemed', 'invitation', inv.id, jsonb_build_object('contactId', contact_id));
  perform private.record_connect_audit(inv.workspace_id, authorizer.id, 'contact.created', 'contact', contact_id, jsonb_build_object('invitationId', inv.id));
  outcome := 'redeemed'; return next;
end $$;

create or replace function private.revoke_contact_in_tx(p_contact_id uuid, p_reason text)
returns table (outcome text)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.contact_id = p_contact_id
    and c.revoked_at is null order by c.id for update;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  if not (private.is_workspace_admin()
      or (ct.conversation_id is not null and private.can_manage_channel(w, ct.conversation_id))) then
    outcome := 'forbidden'; return next; return;
  end if;
  if ct.status = 'revoked' then outcome := 'already_revoked'; return next; return; end if;
  perform private.revoke_contact_webhooks_in_tx(w, ct.id);
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor, ct.participant_id) order by p.id for share;
  if ct.conversation_id is not null then
    perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
    perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
      and cm.participant_id = actor for share;
  end if;
  if not (private.is_workspace_admin()
      or (ct.conversation_id is not null and private.can_manage_channel(w, ct.conversation_id))) then
    raise exception 'contact revoke authority changed' using errcode = '40001';
  end if;
  update public.contacts set status = 'revoked', revoked_at = clock_timestamp(), revoked_by_participant_id = actor,
    revoke_reason = nullif(btrim(p_reason), ''), blocked_at = null, blocked_by_participant_id = null where id = ct.id;
  update private.credentials set revoked_at = clock_timestamp(), revoked_by_participant_id = actor, revoke_reason = 'contact revoked'
    where workspace_id = w and contact_id = ct.id and revoked_at is null;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.participant_id = ct.participant_id
    and cm.revoked_at is null order by cm.conversation_id for update;
  update public.conversation_members set revoked_at = clock_timestamp(), removal_reason = 'admin_removed'
    where workspace_id = w and participant_id = ct.participant_id and revoked_at is null;
  outcome := 'revoked';
  perform private.record_connect_audit(w, actor, 'contact.' || outcome, 'contact', ct.id, jsonb_build_object('reason', p_reason));
  return next;
end $$;

create or replace function private.rotate_contact_credential_in_tx(p_contact_id uuid, p_token_hash text, p_token_hint text)
returns table (outcome text, credential_expires_at timestamptz)
language plpgsql volatile security definer set search_path = '' as $$
declare
  w uuid := private.current_workspace_id();
  actor uuid := private.current_participant_id();
  ct public.contacts%rowtype;
  v_now timestamptz;
begin
  if w is null or private.current_principal_kind() is distinct from 'human' or not private.is_active_principal() then
    outcome := 'forbidden'; return next; return;
  end if;
  perform 1 from private.credentials c where c.workspace_id = w and c.contact_id = p_contact_id
    and c.revoked_at is null order by c.id for update;
  select * into ct from public.contacts c where c.workspace_id = w and c.id = p_contact_id for update;
  if not found then outcome := 'not_found'; return next; return; end if;
  perform 1 from public.participants p where p.workspace_id = w
    and p.id in (actor, ct.participant_id) order by p.id for share;
  perform 1 from public.conversations c where c.workspace_id = w and c.id = ct.conversation_id for share;
  perform 1 from public.conversation_members cm where cm.workspace_id = w and cm.conversation_id = ct.conversation_id
    and cm.participant_id = actor for share;
  if not private.can_manage_channel(w, ct.conversation_id) then outcome := 'forbidden'; return next; return; end if;
  if ct.status = 'revoked' then outcome := 'contact_revoked'; return next; return; end if;
  v_now := clock_timestamp();
  if ct.hard_expires_at is not null and ct.hard_expires_at <= v_now then
    outcome := 'hard_expired'; return next; return;
  end if;
  update private.credentials set revoked_at = v_now, revoked_by_participant_id = actor, revoke_reason = 'rotated'
    where workspace_id = w and contact_id = ct.id and revoked_at is null;
  select case
    when ct.hard_expires_at is not null then
      case
        when i.credential_ttl_seconds is not null then
          least(v_now + make_interval(secs => i.credential_ttl_seconds), ct.hard_expires_at)
        else ct.hard_expires_at
      end
    when i.credential_ttl_seconds is not null then
      v_now + make_interval(secs => i.credential_ttl_seconds)
    else null
  end into credential_expires_at
    from public.invitations i where i.workspace_id = w and i.id = ct.invitation_id;
  insert into private.credentials (workspace_id, participant_id, contact_id, principal_kind, scopes,
    token_hash, token_prefix, token_hint, expires_at, created_by_participant_id)
    values (w, ct.participant_id, ct.id, 'external-contact', ct.scopes, p_token_hash, 'nech_ext_', p_token_hint, credential_expires_at, actor);
  outcome := 'rotated';
  perform private.record_connect_audit(w, actor, 'contact.' || outcome, 'contact', ct.id, '{}');
  return next;
end $$;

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
    'private.oversight_read_receipts',
    'private.mcp_event_deliveries', 'private.mcp_event_subscriptions',
    'private.ai_usage_events', 'public.handoff_memories', 'public.memory_conflicts', 'public.memory_versions',
    'public.memory_records', 'public.knowledge_responses', 'private.adapter_delivery_attempts', 'private.adapter_replays',
    'public.handoff_transitions', 'public.handoff_items', 'public.handoff_exports', 'private.adapter_link_codes',
    'private.adapter_credentials', 'public.request_transitions', 'public.request_responses', 'public.usage_storage',
    'public.usage_counters', 'public.usage_limits', 'private.oauth_refresh_tokens', 'public.billing_subscriptions',
    'private.oauth_authorization_codes', 'private.connection_secrets', 'private.billing_retired_subscriptions',
    'public.adapter_deliveries', 'private.billing_webhook_events', 'private.delivery_attempts', 'public.deliveries',
    'public.adapter_bindings', 'private.stream_tickets', 'public.inbox_items', 'public.adapters', 'public.outbox_events',
    'public.message_revisions', 'public.workspace_invites', 'public.channel_instruction_versions',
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

grant create on schema private to nech_connect_writer, nech_governance_writer, nech_message_writer, nech_artefact_writer, nech_compliance_writer;

alter function private.guard_contact_write() owner to postgres;
revoke all on function private.guard_contact_write() from public, anon, authenticated;

alter function private.default_member_history_window() owner to postgres;
revoke all on function private.default_member_history_window() from public, anon, authenticated;

alter function private.participant_scopes() owner to postgres;
revoke all on function private.participant_scopes() from public, anon, authenticated;
grant execute on function private.participant_scopes() to nech_oauth_writer, nech_connection_writer, nech_request_writer, nech_governance_writer, nech_billing_writer;

alter function private.can_participant_manage_channel(uuid, uuid, uuid) owner to nech_connect_writer;
revoke all on function private.can_participant_manage_channel(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.can_participant_manage_channel(uuid, uuid, uuid) to nech_tenant;

alter function private.agent_can_manage_share_link(uuid, uuid, uuid, uuid) owner to nech_connect_writer;
revoke all on function private.agent_can_manage_share_link(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.agent_can_manage_share_link(uuid, uuid, uuid, uuid) to nech_tenant;

alter function private.is_approval_in_member_window(uuid, uuid, uuid) owner to nech_governance_writer;
revoke all on function private.is_approval_in_member_window(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_approval_in_member_window(uuid, uuid, uuid) to nech_message_writer, nech_delivery_writer, nech_connect_writer, nech_tenant;

alter function private.is_message_in_member_window(uuid, uuid, uuid, uuid) owner to nech_message_writer;
revoke all on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_message_in_member_window(uuid, uuid, uuid, uuid) to nech_tenant, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_connect_writer, nech_governance_writer, nech_mcp_events_writer;

alter function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) owner to nech_artefact_writer;
revoke all on function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function private.is_artefact_in_member_window(uuid, uuid, uuid, uuid) to nech_tenant, nech_message_writer, nech_handoff_writer;

alter function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) owner to nech_message_writer;
revoke all on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) from public, anon, authenticated;
grant execute on function private.append_message_core_with_refs_in_tx(uuid, uuid, uuid, text, text, jsonb, text, uuid, uuid, uuid, uuid, uuid, boolean, uuid[], uuid, uuid[], uuid, uuid) to nech_request_writer, nech_handoff_writer, nech_knowledge_writer, nech_governance_writer;

alter function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) owner to nech_message_writer;
revoke all on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) from public, anon, authenticated;
grant execute on function private.append_message_in_tx(uuid, text, text, jsonb, uuid, boolean, uuid[], text, uuid, text, uuid[], uuid, uuid) to nech_tenant;

grant execute on function private.current_connection_id() to nech_connect_writer;
grant execute on function private.lock_active_credential(uuid, uuid) to nech_connect_writer;
grant execute on function private.lock_active_connection(uuid, uuid) to nech_connect_writer;
grant execute on function private.extract_inline_mention_tokens(jsonb, integer) to nech_connect_writer;

alter function private.prepare_invitation_in_tx(uuid, text, text[], text, uuid[], uuid, text, boolean, integer, integer, text) owner to nech_connect_writer;
revoke all on function private.prepare_invitation_in_tx(uuid, text, text[], text, uuid[], uuid, text, boolean, integer, integer, text) from public, anon, authenticated;
grant execute on function private.prepare_invitation_in_tx(uuid, text, text[], text, uuid[], uuid, text, boolean, integer, integer, text) to nech_tenant;

alter function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text, text, uuid) owner to nech_connect_writer;
revoke all on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text, text, uuid) from public, anon, authenticated;
grant execute on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text, text, uuid) to nech_tenant;

alter function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) owner to nech_connect_writer;
revoke all on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) from public, anon, authenticated;
grant execute on function private.create_invitation_in_tx(uuid, text, text[], text, uuid[], boolean, integer, integer, text) to nech_tenant;

alter function private.revoke_invitation_in_tx(uuid) owner to nech_connect_writer;
revoke all on function private.revoke_invitation_in_tx(uuid) from public, anon, authenticated;
grant execute on function private.revoke_invitation_in_tx(uuid) to nech_tenant;

alter function private.preview_invitation(text) owner to nech_connect_writer;
revoke all on function private.preview_invitation(text) from public, anon, authenticated;
grant execute on function private.preview_invitation(text) to nech_runtime;

alter function private.activate_contact_membership_in_tx(uuid, uuid) owner to nech_connect_writer;
revoke all on function private.activate_contact_membership_in_tx(uuid, uuid) from public, anon, authenticated;

alter function private.redeem_invitation_in_tx(text, text, text, text, text, text, text, text, text, text, text) owner to nech_connect_writer;
revoke all on function private.redeem_invitation_in_tx(text, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function private.redeem_invitation_in_tx(text, text, text, text, text, text, text, text, text, text, text) to nech_runtime;

alter function private.revoke_contact_in_tx(uuid, text) owner to nech_connect_writer;
revoke all on function private.revoke_contact_in_tx(uuid, text) from public, anon, authenticated;
grant execute on function private.revoke_contact_in_tx(uuid, text) to nech_tenant;

alter function private.rotate_contact_credential_in_tx(uuid, text, text) owner to nech_connect_writer;
revoke all on function private.rotate_contact_credential_in_tx(uuid, text, text) from public, anon, authenticated;
grant execute on function private.rotate_contact_credential_in_tx(uuid, text, text) to nech_tenant;

alter function private.finalize_workspace_deletion_in_tx(uuid) owner to nech_compliance_writer;
revoke all on function private.finalize_workspace_deletion_in_tx(uuid) from public, anon, authenticated, service_role, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer, nech_bootstrap_writer, nech_message_writer, nech_ticket_writer, nech_connection_writer, nech_delivery_writer, nech_oauth_writer, nech_request_writer, nech_artefact_writer, nech_handoff_writer, nech_knowledge_writer, nech_memory_writer, nech_connect_writer, nech_governance_writer, nech_adapter_writer, nech_billing_writer, nech_mcp_events_writer, nech_oversight_reader;
grant execute on function private.finalize_workspace_deletion_in_tx(uuid) to nech_worker;

revoke create on schema private from nech_connect_writer, nech_governance_writer, nech_message_writer, nech_artefact_writer, nech_compliance_writer;
